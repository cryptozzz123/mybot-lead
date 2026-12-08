const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { installConnectionDiagnostics } = require('../connection');

test('diagnostics explain gateway and HTTP failures without exposing debug data', () => {
  const client = new EventEmitter(); client.rest = new EventEmitter(); client.isReady = () => false;
  const logs = []; let watchdog, cancelled = false;
  const logger = Object.fromEntries(['log', 'warn', 'error'].map(level => [level, line => logs.push(line)]));
  installConnectionDiagnostics(client, { logger, schedule: fn => { watchdog = fn; return { unref() {} }; }, cancel: () => { cancelled = true; } });
  client.emit('debug', 'Provided token: DO_NOT_PRINT_THIS');
  client.emit('debug', 'Fetched Gateway Information DO_NOT_PRINT_THIS');
  client.rest.emit('response', { path: '/gateway/bot', headers: { Authorization: 'DO_NOT_PRINT_THIS' } }, { status: 429 });
  client.rest.emit('rateLimited', { retryAfter: 120000, url: 'DO_NOT_PRINT_THIS' });
  client.rest.emit('response', {}, { status: 401 });
  client.emit('shardDisconnect', { code: 4014, reason: 'DO_NOT_PRINT_THIS' }, 0);
  client.emit('shardError', { code: 'ECONNRESET', message: 'DO_NOT_PRINT_THIS' });
  watchdog();
  client.emit('clientReady');
  const output = logs.join('\n');
  assert.doesNotMatch(output, /DO_NOT_PRINT_THIS/);
  assert.match(output, /Gateway configuration received/);
  assert.match(output, /Status 429/); assert.match(output, /120 seconds/);
  assert.match(output, /Server Members Intent/); assert.match(output, /ECONNRESET/);
  assert.match(output, /Still not connected/); assert.match(output, /Authentication rejected/);
  assert.equal(cancelled, true);
});
