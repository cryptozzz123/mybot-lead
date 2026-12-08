const { setTimeout: delay } = require('node:timers/promises');

function seconds(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n * 1000) && n >= 0 ? n * 1000 : null;
}

function retryDelay(headers, body, now = Date.now()) {
  const header = headers.get('retry-after');
  const numeric = seconds(header);
  const date = header && numeric === null ? Date.parse(header) : NaN;
  const values = [numeric, Number.isFinite(date) ? Math.max(0, date - now) : null,
    seconds(body?.retry_after), seconds(headers.get('x-ratelimit-reset-after'))].filter(v => v !== null);
  return values.length ? Math.max(1000, ...values) : null;
}

async function wait(ms, signal) {
  // Node timers overflow above about 24.8 days. Never shorten a server's delay.
  while (ms > 0) {
    const chunk = Math.min(ms, 2147483647);
    await delay(chunk, undefined, { signal });
    ms -= chunk;
  }
}

function createStartup({ client, token, fetchImpl = fetch, logger = console, sleep = wait, now = Date.now }) {
  const abort = new AbortController();
  const state = { phase: 'starting', reason: null, attempt: 0, lastHttpStatus: null, retryAt: null };
  let running;
  const update = (phase, reason = null) => Object.assign(state, { phase, reason, retryAt: null });
  const pause = async (ms, phase, reason, source) => {
    update(phase, reason);
    state.retryAt = now() + ms;
    logger.warn(`[Startup] ${reason}; retrying in ${Math.ceil(ms / 1000)} seconds (${source}).`);
    await sleep(ms, abort.signal);
  };
  client.once('clientReady', () => update('online'));
  async function run() {
    token = typeof token === 'string' ? token.trim().replace(/^Bot\s+/i, '') : '';
    if (!token || /[\r\n]/.test(token) || /^["']|["']$/.test(token)) {
      update('configuration_error', 'invalid_token_setting');
      logger.error('[Startup] TOKEN is missing, quoted or contains a line break. Set the raw bot token in Render Environment. No login request was sent.');
      return false;
    }
    let failures = 0;
    while (!abort.signal.aborted) {
      update('checking_api'); state.attempt++;
      logger.log(`[Startup] Checking Discord API, attempt ${state.attempt}.`);
      let response;
      try {
        response = await fetchImpl('https://discord.com/api/v10/gateway/bot', {
          headers: { Authorization: `Bot ${token}` }, redirect: 'error',
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
        });
      } catch {
        if (abort.signal.aborted) return false;
        await pause(Math.min(60000 * 2 ** Math.min(failures++, 4), 900000), 'retrying', 'network_or_request_timeout', 'local backoff');
        continue;
      }
      state.lastHttpStatus = response.status;
      const body = await response.json().catch(() => null);
      logger.log(`[Startup] Discord API returned HTTP ${response.status}${body ? ' (JSON)' : ' (non-JSON)'}.`);
      if (response.status === 401 || response.status === 403) {
        const reason = response.status === 401 ? 'authentication_rejected' : 'api_access_forbidden';
        update('configuration_error', reason);
        logger.error(`[Startup] ${reason}. Automatic startup requests stopped to avoid repeating invalid requests. Check Render TOKEN or host API access.`);
        return false;
      }
      if (response.status === 429) {
        const instructed = retryDelay(response.headers, body, now());
        const fallback = Math.min(60000 * 2 ** Math.min(failures++, 4), 900000);
        const scope = response.headers.get('x-ratelimit-scope');
        if (['user', 'shared', 'global'].includes(scope)) logger.warn(`[Startup] Rate-limit scope reported by Discord: ${scope}.`);
        await pause(instructed ?? fallback, 'rate_limited', 'discord_http_429', instructed === null ? 'no retry delay supplied; local backoff, not an expiry estimate' : 'Discord retry instruction');
        continue;
      }
      if (response.status !== 200 || !body || typeof body.url !== 'string' || !body.url.startsWith('wss://')) {
        if (response.status >= 400 && response.status < 500) {
          update('configuration_error', 'unexpected_api_response');
          logger.error('[Startup] Unexpected API rejection. Startup stopped; inspect the HTTP status above.');
          return false;
        }
        await pause(Math.min(60000 * 2 ** Math.min(failures++, 4), 900000), 'retrying', 'unexpected_api_response', 'local backoff');
        continue;
      }
      const sessions = body.session_start_limit;
      if (sessions?.remaining === 0) {
        const reset = Number(sessions.reset_after);
        await pause(Number.isFinite(reset) && reset > 0 ? reset : 60000, 'retrying', 'gateway_session_limit', 'gateway session reset');
        continue;
      }
      // A successful probe still counts against the same route's quota.
      if (response.headers.get('x-ratelimit-remaining') === '0') {
        const instructed = retryDelay(response.headers, null, now());
        await pause(instructed ?? 60000, 'retrying', 'gateway_route_quota', instructed === null ? 'local backoff' : 'Discord retry instruction');
      }
      if (abort.signal.aborted) return false;
      update('connecting');
      logger.log('[Startup] Discord API reachable. Connecting to the gateway.');
      try { await client.login(token); }
      catch (error) {
        update('configuration_error', error?.code === 'TokenInvalid' ? 'authentication_rejected' : 'gateway_login_failed');
        logger.error(`[Startup] ${state.reason}. Check the Discord connection messages above. The process remains available for diagnostics; login is not retried in a tight loop.`);
        return false;
      }
      if (client.isReady()) update('online');
      return true;
    }
    return false;
  }
  return {
    get status() {
      const result = { ...state };
      if (client.isReady()) Object.assign(result, { phase: 'online', reason: null, retryAt: null });
      else if (result.phase === 'online') Object.assign(result, { phase: 'reconnecting', reason: 'discord_disconnected' });
      return result;
    },
    start() {
      return running ??= run().catch(() => {
        if (abort.signal.aborted) { update('stopped'); return false; }
        update('configuration_error', 'startup_failed');
        logger.error('[Startup] Startup failed. Check the preceding status messages; no credentials were logged.');
        return false;
      });
    },
    stop() { abort.abort(); update('stopped'); },
  };
}

module.exports = { createStartup, retryDelay };
