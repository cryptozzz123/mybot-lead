const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const discord = require('discord.js');
const { supportedListCard, updateLogCard } = require('../publishing');
const { loadBot, walk, content, root } = require('./harness');

function inspect(card) {
  const data = card.toJSON(), buttons = []; let chars = 0;
  walk(data, c => {
    assert.equal(c.accent_color, undefined);
    if (c.content) chars += c.content.length;
    if (c.type === 2) { assert.ok([2, 5].includes(c.style)); buttons.push(c); }
  });
  assert.ok(chars <= 4000);
  return { data, buttons };
}

test('new slash command options and permissions match the requested interface', () => {
  let commands;
  class REST { setToken() { return this; } async put(route, p) { commands = p.body; } }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'deploy.js'), 'utf8'), {
    require: n => n === 'dotenv' ? { config() {} } : n === './status-board' ? require('../status-board') : { ...discord, REST },
    process: { env: {} }, console: { log() {}, error(e) { throw e; } },
  });
  const supported = commands.find(c => c.name === 'supported-list');
  const update = commands.find(c => c.name === 'update-log');
  assert.equal(supported.default_member_permissions, discord.PermissionFlagsBits.ManageMessages.toString());
  assert.equal(update.default_member_permissions, supported.default_member_permissions);
  assert.deepEqual(Array.from(supported.options, o => [o.name, o.required]), [['channel', true]]);
  assert.deepEqual(Array.from(supported.options[0].channel_types), [0, 5]);
  assert.deepEqual(Array.from(update.options, o => [o.name, !!o.required]), [['version', true], ['game', true], ['changelogs', true], ['fixes', false]]);
});

test('supported directory preserves all ten supplied destinations and special notes', () => {
  const { buttons } = inspect(supportedListCard());
  assert.deepEqual(buttons.map(b => [b.label, b.url]), [
    ['Real', 'https://projectreal.gg/'], ['Madium', 'https://getmadium.net/'],
    ['Velocity', 'https://getvelocity.llc/'], ['Lucid · Some games only', 'https://getlucid.gg/'],
    ['Volt', 'https://volt.rs/'], ['Potassium', 'https://potassium.pro/'],
    ['Synapse Z', 'https://z.synapse.do/'], ['Wave', 'https://getwave.gg/'],
    ['Lynx · Best', 'https://getlynx.gg/'], ['Delta', 'https://deltaexploits.gg/'],
  ]);
});

test('update logs format entries, preserve versions and omit the optional fixes section', () => {
  const base = { version: '2.4.0', game: 'Hide and Seek', changelogs: 'Added a menu | Faster loading\\n- New settings', author: 'Alex', now: 1800000000000 };
  const text = content(updateLogCard(base)); inspect(updateLogCard(base));
  assert.match(text, /\*\*v2\.4\.0\*\*/); assert.match(text, /Hide and Seek/);
  assert.match(text, /- Added a menu\n- Faster loading\n- New settings/);
  assert.doesNotMatch(text, /\*\*Fixes\*\*/);
  const fixed = content(updateLogCard({ ...base, version: 'v2.4.1', fixes: 'Fixed teleporting\nFixed saving' }));
  assert.match(fixed, /\*\*v2\.4\.1\*\*/); assert.doesNotMatch(fixed, /vv2/);
  assert.match(fixed, /\*\*Fixes\*\*\n- Fixed teleporting\n- Fixed saving/);
  assert.throws(() => updateLogCard({ ...base, changelogs: ' | ' }), /at least one/);
  assert.throws(() => updateLogCard({ ...base, version: ' ' }), /cannot be blank/);
  assert.throws(() => updateLogCard({ ...base, changelogs: Array(26).fill('change').join('|') }), /25 entries/);
  const longest = updateLogCard({ ...base, game: 'g'.repeat(100), version: '1'.repeat(40), changelogs: 'x'.repeat(1800), fixes: 'z'.repeat(1000) });
  inspect(longest); assert.ok(content(longest).includes('z'.repeat(1000)));
});

function interaction(h, opts = {}) {
  const published = [], replies = [];
  const channel = { id: 'target', guildId: 'guild', type: discord.ChannelType.GuildText,
    toString: () => '<#target>', permissionsFor: () => new discord.PermissionsBitField(opts.botPermissions ?? [discord.PermissionFlagsBits.ViewChannel, discord.PermissionFlagsBits.SendMessages]),
    send: async p => { published.push(p); if (opts.sendError) throw new Error('Unavailable'); return { url: 'https://discord.com/channels/1/2/3' }; },
  };
  const i = { guildId: 'guild', channel, user: { username: 'Alex' }, inGuild: () => true,
    memberPermissions: new discord.PermissionsBitField(opts.authorPermissions ?? [discord.PermissionFlagsBits.ManageMessages]),
    guild: { members: { fetchMe: async () => ({ id: 'bot' }) } },
    options: { getChannel: () => channel, getString: n => ({ version: '1.2', game: 'Example game', changelogs: 'New feature|Faster loading', fixes: null, ...opts.strings })[n] },
    deferReply: async p => { i.deferred = true; assert.ok(p.flags & discord.MessageFlags.Ephemeral); },
    reply: async p => replies.push(p), editReply: async p => replies.push(p),
  };
  return { i, channel, published, replies };
}

test('supported-list posts in the chosen channel and returns a private jump link', async t => {
  const h = loadBot(); t.after(h.cleanup); const x = interaction(h);
  x.i.channel = { id: 'invocation-channel' };
  await h.bot.commands['supported-list'](x.i);
  assert.equal(x.published.length, 1); assert.equal(x.replies.length, 1);
  assert.equal(inspect(x.published[0].components[0]).buttons.length, 10);
  assert.deepEqual(Array.from(x.published[0].allowedMentions.parse), []);
  assert.equal(inspect(x.replies[0].components[0]).buttons[0].url, 'https://discord.com/channels/1/2/3');
});

test('update-log posts in its invocation channel without pinging mentions', async t => {
  const h = loadBot(); t.after(h.cleanup); const x = interaction(h, { strings: { changelogs: 'A fix for @everyone', fixes: 'Solved a crash' } });
  await h.bot.commands['update-log'](x.i);
  assert.equal(x.published.length, 1);
  const text = content(x.published[0].components[0]);
  assert.match(text, /A fix for @everyone/); assert.match(text, /Solved a crash/);
  assert.deepEqual(Array.from(x.published[0].allowedMentions.parse), []);
});

test('publishing rejects missing permissions, wrong channels, blank notes and reports send failures', async t => {
  const h = loadBot(); t.after(h.cleanup);
  for (const config of [{ authorPermissions: [] }, { botPermissions: [] }, { strings: { changelogs: ' ' } }]) {
    const x = interaction(h, config); await h.bot.commands['update-log'](x.i);
    assert.equal(x.published.length, 0); assert.equal(x.replies.length, 1);
  }
  const wrong = interaction(h); wrong.channel.type = discord.ChannelType.GuildVoice;
  await h.bot.commands['supported-list'](wrong.i); assert.equal(wrong.published.length, 0);
  const failure = interaction(h, { sendError: true }); await h.bot.commands['update-log'](failure.i);
  assert.match(content(failure.replies[0].components[0]), /couldn’t post/);
});
