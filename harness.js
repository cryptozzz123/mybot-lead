const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const discord = require('discord.js');

const root = path.resolve(__dirname, '..');
function loadBot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mybot-test-'));
  let fetcher = async () => { throw new Error('No network in tests'); };
  class OfflineClient extends discord.Client {
    login() { return Promise.resolve('offline'); }
  }
  const localRequire = createRequire(path.join(root, 'index.js'));
  const timer = () => ({ unref() { return this; } });
  const sandbox = {
    console, Buffer, URLSearchParams, AbortSignal, structuredClone,
    process: { env: { DATA_DIR: dir }, version: process.version, pid: process.pid,
      memoryUsage: () => process.memoryUsage(), on() {}, once() {}, exit(code) { throw new Error(`Unexpected process exit: ${code}`); } },
    setTimeout: timer, setInterval: timer, clearTimeout() {},
    fetch: (...args) => fetcher(...args),
  };
  const load = (file, extra = '') => {
    const mod = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8') + extra,
      { ...sandbox, module: mod, exports: mod.exports, require: resolve, __dirname: root }, { filename: file });
    return mod.exports;
  };
  const resolve = name => {
    if (name === 'dotenv') return { config() {} };
    if (name === 'discord.js') return { ...discord, Client: OfflineClient };
    if (name === './watchers') return load('watchers.js');
    if (name === './connection') return { installConnectionDiagnostics() {} };
    if (name === './startup') return { createStartup: () => ({ status: { phase: 'starting' }, start: async () => true, stop() {} }) };
    return localRequire(name);
  };
  const bot = load('index.js', `\nmodule.exports = {
    commands, HELP, client, send, onButton, parseDuration, latency, confirm,
    buildHelp, buildBotInfo, buildWarnings, buildCheck,
    buildRobloxVersion, buildExploits, buildAnimal, buildCompare, buildScriptCard,
    buildVerifyPanel, buildHoneypotWarning, renderPoll, renderPollResults,
    renderGiveaway, sendWelcome, polls, giveaways, warnings, watchers,
    vfSessions, vfByUser, verification, vfSubmit, vfAsk
  };`);
  bot.client.user = { id: '100000000000000001', username: 'Lunyx', displayAvatarURL: () => 'https://example.com/avatar.png' };
  return { bot, dir, setFetch(fn) { fetcher = fn; }, cleanup() { bot.client.destroy(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function walk(component, visit) {
  visit(component);
  for (const child of component.components ?? []) walk(child, visit);
}
function content(card) {
  const lines = [];
  walk(card.toJSON ? card.toJSON() : card, c => { if (c.content) lines.push(c.content); });
  return lines.join('\n');
}
module.exports = { loadBot, walk, content, root };
