const http = require('node:http');

// Public health responses deliberately contain no account, guild or token data.
function createHealthServer({ isReady, getStatus }) {
  return http.createServer({ requestTimeout: 10000, headersTimeout: 10000 }, (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reply = (status, value, extra = {}) => {
      res.statusCode = status;
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ status: value, ...extra }));
    };
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.setHeader('Allow', 'GET, HEAD');
      return reply(405, 'method_not_allowed');
    }
    const route = (req.url ?? '/').split('?')[0];
    if (route === '/' || route === '/healthz') return reply(200, 'ok');
    if (route === '/statusz') {
      let state = {}, ready = false;
      try { state = getStatus?.() ?? {}; ready = !!isReady(); } catch { /* Return only safe defaults. */ }
      const phases = ['starting', 'checking_api', 'rate_limited', 'retrying', 'connecting', 'online', 'reconnecting', 'configuration_error', 'stopped'];
      const reasons = ['invalid_token_setting', 'network_or_request_timeout', 'authentication_rejected', 'api_access_forbidden', 'discord_http_429', 'unexpected_api_response', 'gateway_session_limit', 'gateway_route_quota', 'gateway_login_failed', 'startup_failed', 'discord_disconnected'];
      return reply(200, ready ? 'online' : 'offline', {
        phase: ready ? 'online' : phases.includes(state.phase) ? state.phase : 'starting',
        reason: ready ? null : reasons.includes(state.reason) ? state.reason : null,
        last_http_status: Number.isInteger(state.lastHttpStatus) && state.lastHttpStatus >= 100 && state.lastHttpStatus <= 599 ? state.lastHttpStatus : null,
        retry_in_seconds: Number.isFinite(state.retryAt) ? Math.max(0, Math.ceil((state.retryAt - Date.now()) / 1000)) : null,
      });
    }
    if (route === '/readyz') {
      let ready = false;
      try { ready = !!isReady(); } catch { /* Treat an unavailable client as down. */ }
      return reply(ready ? 200 : 503, ready ? 'online' : 'discord_unavailable');
    }
    return reply(404, 'not_found');
  });
}

function startHealthServer({ env, isReady, getStatus }) {
  if (!env.PORT && !env.RENDER) return null;
  const port = Number(env.PORT || 10000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535.');
  const server = createHealthServer({ isReady, getStatus });
  server.listen(port, '0.0.0.0', () => console.log(`Health server listening on port ${port}`));
  return server;
}

module.exports = { createHealthServer, startHealthServer };
