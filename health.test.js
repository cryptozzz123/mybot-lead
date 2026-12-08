const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createHealthServer, startHealthServer } = require('../health');

async function serve(t, isReady) {
  const server = createHealthServer({ isReady });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}`;
}

test('Render liveness stays up while Discord is disconnected', async t => {
  const url = await serve(t, () => false);
  for (const route of ['/', '/healthz', '/healthz?monitor=render']) {
    const response = await fetch(url + route);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

test('UptimeRobot readiness follows Discord connection state', async t => {
  let ready = false;
  const url = await serve(t, () => ready);
  let response = await fetch(url + '/readyz');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: 'discord_unavailable' });
  ready = true;
  response = await fetch(url + '/readyz');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'online' });
  ready = false;
  assert.equal((await fetch(url + '/readyz')).status, 503);
});

test('health endpoints support HEAD and reject other methods and routes', async t => {
  const url = await serve(t, () => true);
  const response = await fetch(url + '/readyz', { method: 'HEAD' });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '');
  assert.equal((await fetch(url + '/missing')).status, 404);
  const post = await fetch(url + '/healthz', { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});

test('health server handles unavailable clients and validates port configuration', async t => {
  const url = await serve(t, () => { throw new Error('Unavailable'); });
  assert.equal((await fetch(url + '/readyz')).status, 503);
  assert.equal(startHealthServer({ env: {}, isReady: () => true }), null);
  for (const PORT of ['wrong', '-1', '65536', '3.5']) {
    assert.throws(() => startHealthServer({ env: { PORT }, isReady: () => true }), /PORT must/);
  }
});

test('public startup status reports safe progress and strips arbitrary fields', async t => {
  const server = createHealthServer({ isReady: () => false, getStatus: () => ({ phase: 'rate_limited', reason: 'discord_http_429', lastHttpStatus: 429, retryAt: Date.now() + 120000, token: 'DO_NOT_EXPOSE', rawResponse: 'DO_NOT_EXPOSE' }) });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/statusz`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.phase, 'rate_limited'); assert.equal(body.last_http_status, 429);
  assert.ok(body.retry_in_seconds >= 119 && body.retry_in_seconds <= 120);
  assert.doesNotMatch(JSON.stringify(body), /DO_NOT_EXPOSE/);
});
