const http = require('node:http');

// Public health responses deliberately contain no account, guild or token data.
function createHealthServer({ isReady }) {
  return http.createServer({ requestTimeout: 10000, headersTimeout: 10000 }, (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reply = (status, value) => {
      res.statusCode = status;
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ status: value }));
    };
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.setHeader('Allow', 'GET, HEAD');
      return reply(405, 'method_not_allowed');
    }
    const route = (req.url ?? '/').split('?')[0];
    if (route === '/' || route === '/healthz') return reply(200, 'ok');
    if (route === '/readyz') {
      let ready = false;
      try { ready = !!isReady(); } catch { /* Treat an unavailable client as down. */ }
      return reply(ready ? 200 : 503, ready ? 'online' : 'discord_unavailable');
    }
    return reply(404, 'not_found');
  });
}

function startHealthServer({ env, isReady }) {
  if (!env.PORT && !env.RENDER) return null;
  const port = Number(env.PORT || 10000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535.');
  const server = createHealthServer({ isReady });
  server.listen(port, '0.0.0.0', () => console.log(`Health server listening on port ${port}`));
  return server;
}

module.exports = { createHealthServer, startHealthServer };
