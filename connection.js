// Log connection milestones, never raw debug strings, HTTP headers or payloads.
function installConnectionDiagnostics(client, { logger = console, schedule = setTimeout, cancel = clearTimeout, getStatus = () => ({}) } = {}) {
  logger.log('[Discord] Starting connection.');
  const pending = schedule(() => {
    if (client.isReady()) return;
    let state = {};
    try { state = getStatus(); } catch { /* Keep diagnostics available. */ }
    const phase = /^[a-z_]{1,30}$/.test(state.phase ?? '') ? state.phase : 'starting';
    const remaining = Number.isFinite(state.retryAt) ? Math.max(0, Math.ceil((state.retryAt - Date.now()) / 1000)) : null;
    logger.warn(`[Discord] Connection pending; phase ${phase}${remaining === null ? '' : `, retry in ${remaining} seconds`}. Open /statusz for current progress.`);
  }, 60000);
  pending.unref?.();
  client.once('clientReady', () => cancel(pending));
  client.on('debug', message => {
    if (typeof message === 'string' && message.includes('Fetched Gateway Information')) logger.log('[Discord] Gateway configuration received.');
  });
  client.on('shardReady', id => logger.log(`[Discord] Gateway shard ${Number(id)} connected.`));
  client.on('shardReconnecting', id => logger.warn(`[Discord] Gateway shard ${Number(id)} reconnecting.`));
  client.on('shardDisconnect', (event, id) => {
    const code = Number(event?.code);
    logger.warn(`[Discord] Gateway shard ${Number(id)} disconnected; close code ${Number.isFinite(code) ? code : 'unknown'}.`);
    if (code === 4014) logger.warn('[Discord] Enable Server Members Intent in the Discord Developer Portal for this application.');
    if (code === 4004) logger.warn('[Discord] Discord rejected authentication. Check TOKEN in Render Environment.');
  });
  const logError = error => {
    const code = String(error?.code ?? 'unknown');
    logger.error(`[Discord] Connection error code: ${/^[A-Z_0-9]{2,50}$/.test(code) ? code : 'unknown'}.`);
  };
  client.on('error', logError);
  client.on('shardError', logError);
  client.rest.on('response', (request, response) => {
    const status = Number(response.status);
    if (request.path?.startsWith('/gateway/bot') || status >= 400) logger.log(`[Discord HTTP] Status ${status}.`);
    if (status === 401) logger.warn('[Discord] Authentication rejected. Check TOKEN; it must be the bot token, not CLIENT_ID or the client secret.');
    if (status === 403) logger.warn('[Discord] HTTP request forbidden. Check the API access error and host network status.');
    if (status === 429) logger.warn('[Discord] API rate limited this request. Let discord.js respect the retry delay; repeated redeploys will not fix a rate limit.');
  });
  client.rest.on('rateLimited', info => {
    const milliseconds = Number(info.retryAfter ?? info.timeToReset);
    logger.warn(`[Discord] Rate-limit wait: ${Number.isFinite(milliseconds) ? Math.ceil(milliseconds / 1000) + ' seconds' : 'reported by Discord'}.`);
  });
}

module.exports = { installConnectionDiagnostics };
