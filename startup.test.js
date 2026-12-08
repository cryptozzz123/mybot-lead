const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createStartup, retryDelay } = require('../startup');

function response(status, body, headers = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
}
const success = () => response(200, { url: 'wss://gateway.discord.gg', session_start_limit: { remaining: 1 } });
function setup(replies, extras = {}) {
  let clock = 1800000000000, calls = 0, logins = 0;
  const logs = [], waits = [];
  const client = new EventEmitter(); let ready = false;
  client.isReady = () => ready;
  client.login = async token => { assert.equal(token, 'PRIVATE_TOKEN'); logins++; ready = true; client.emit('clientReady'); };
  const logger = Object.fromEntries(['log', 'warn', 'error'].map(level => [level, line => logs.push(line)]));
  const controller = createStartup({ client, token: ' PRIVATE_TOKEN ', logger, now: () => clock,
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(url, 'https://discord.com/api/v10/gateway/bot');
      assert.equal(options.headers.Authorization, 'Bot PRIVATE_TOKEN');
      assert.equal(options.redirect, 'error');
      const next = replies.shift(); if (next instanceof Error) throw next;
      if (!next) throw new Error('Unexpected request');
      return next;
    },
    sleep: async ms => { waits.push(ms); clock += ms; }, ...extras,
  });
  return { client, controller, logs, waits, calls: () => calls, logins: () => logins, disconnect: () => { ready = false; } };
}

test('retry delays follow fractional headers, JSON and dates without retrying early', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  assert.equal(retryDelay(new Headers({ 'retry-after': '1.5' }), null, now), 1500);
  assert.equal(retryDelay(new Headers({ 'retry-after': '2' }), { retry_after: 3.2 }, now), 3200);
  assert.equal(retryDelay(new Headers({ 'retry-after': 'Tue, 08 Dec 2026 12:02:00 GMT' }), null, now), 120000);
  assert.equal(retryDelay(new Headers(), { retry_after: 75 }), 75000);
  assert.equal(retryDelay(new Headers({ 'retry-after': 'invalid' }), null), null);
  assert.equal(retryDelay(new Headers(), null), null);
});

test('HTTP 429 waits for Discord before retrying and logging in once', async () => {
  const h = setup([response(429, { retry_after: 90 }, { 'retry-after': '120', 'x-ratelimit-scope': 'global' }), success()]);
  assert.equal(await h.controller.start(), true);
  assert.deepEqual(h.waits, [120000]); assert.equal(h.calls(), 2); assert.equal(h.logins(), 1);
  assert.equal(h.controller.status.phase, 'online');
  assert.match(h.logs.join('\n'), /Discord retry instruction/);
  assert.doesNotMatch(h.logs.join('\n'), /PRIVATE_TOKEN/);
});

test('HTML and JSON 429 responses without instructions use increasing local backoff', async () => {
  const h = setup([response(429, '<html>temporary restriction</html>'), response(429, { message: 'limited' }), success()]);
  await h.controller.start();
  assert.deepEqual(h.waits, [60000, 120000]);
  assert.match(h.logs.join('\n'), /non-JSON/);
  assert.match(h.logs.join('\n'), /not an expiry estimate/);
});

test('network failures and HTTP 5xx are retried with backoff', async () => {
  const h = setup([new Error('secret network details'), response(502, 'upstream unavailable'), success()]);
  assert.equal(await h.controller.start(), true);
  assert.deepEqual(h.waits, [60000, 120000]);
  assert.doesNotMatch(h.logs.join('\n'), /secret network details/);
});

test('invalid authentication and forbidden API access stop requests instead of looping', async () => {
  for (const status of [401, 403]) {
    const h = setup([response(status, { message: 'PRIVATE_TOKEN' })]);
    assert.equal(await h.controller.start(), false);
    assert.equal(h.calls(), 1); assert.equal(h.logins(), 0); assert.equal(h.waits.length, 0);
    assert.equal(h.controller.status.phase, 'configuration_error');
    assert.doesNotMatch(h.logs.join('\n'), /PRIVATE_TOKEN/);
  }
});

test('missing, quoted and multiline token settings send no HTTP requests', async () => {
  for (const token of [undefined, '', ' ', '"bad"', "'bad'", 'bad\nvalue']) {
    const h = setup([], { token }); await h.controller.start();
    assert.equal(h.calls(), 0); assert.equal(h.logins(), 0);
    assert.equal(h.controller.status.reason, 'invalid_token_setting');
  }
});

test('unexpected 4xx stops while malformed successful responses back off', async () => {
  const rejected = setup([response(404, {})]);
  assert.equal(await rejected.controller.start(), false); assert.equal(rejected.calls(), 1);
  const h = setup([response(200, '<html>Not the gateway</html>'), success()]);
  assert.equal(await h.controller.start(), true); assert.deepEqual(h.waits, [60000]);
});

test('exhausted gateway sessions respect reset_after before checking again', async () => {
  const h = setup([response(200, { url: 'wss://gateway.discord.gg', session_start_limit: { remaining: 0, reset_after: 180000 } }), success()]);
  await h.controller.start(); assert.deepEqual(h.waits, [180000]); assert.equal(h.logins(), 1);
});

test('a successful probe with no remaining route quota waits before SDK login', async () => {
  const h = setup([response(200, { url: 'wss://gateway.discord.gg' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '3.5' })]);
  await h.controller.start(); assert.deepEqual(h.waits, [3500]); assert.equal(h.logins(), 1);
});

test('repeated start calls share one startup operation and status reflects disconnects', async () => {
  const h = setup([success()]);
  const first = h.controller.start(); assert.equal(h.controller.start(), first); await first;
  assert.equal(h.calls(), 1); h.disconnect(); assert.equal(h.controller.status.phase, 'reconnecting');
});

test('gateway login failure is reported safely without repeated logins', async () => {
  const h = setup([success()]);
  h.client.login = async () => { throw new Error('PRIVATE_TOKEN'); };
  assert.equal(await h.controller.start(), false);
  assert.equal(h.controller.status.reason, 'gateway_login_failed');
  assert.doesNotMatch(h.logs.join('\n'), /PRIVATE_TOKEN/);
});

test('stopping during a rate-limit wait cancels startup without another request', async () => {
  let entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const h = setup([response(429, { retry_after: 120 })], {
    sleep: (ms, signal) => new Promise((resolve, reject) => {
      entered(); signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }),
  });
  const work = h.controller.start(); await waiting;
  assert.equal(h.controller.status.phase, 'rate_limited');
  h.controller.stop(); assert.equal(await work, false);
  assert.equal(h.calls(), 1); assert.equal(h.controller.status.phase, 'stopped');
});
