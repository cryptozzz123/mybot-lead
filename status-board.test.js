const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PermissionFlagsBits, PermissionsBitField, ChannelType, MessageFlags } = require('discord.js');
const { SCRIPTS, STATES, STATUS_BANNER_PATH, buildStatusCommand, buildStatus, statusBanner } = require('../status-board');
const { loadBot, content, walk } = require('./harness');

const values = { loader: 'true', has: 'false', tiapt: 'soon', onet: 'main', tffa: 'true', snfa: 'soon' };

test('/status requires a channel and six explicit four-choice script statuses', () => {
  const command = buildStatusCommand().toJSON();
  assert.equal(command.name, 'status');
  assert.equal(command.default_member_permissions, PermissionFlagsBits.ManageMessages.toString());
  assert.deepEqual(command.options.map(o => o.name), ['channel', 'loader', 'has', 'tiapt', 'onet', 'tffa', 'snfa']);
  assert.ok(command.options.every(o => o.required));
  assert.deepEqual(command.options[0].channel_types, [ChannelType.GuildText, ChannelType.GuildAnnouncement]);
  for (const option of command.options.slice(1)) assert.deepEqual(option.choices.map(c => c.value), ['true', 'false', 'soon', 'main']);
});

test('status board shows the six requested names, correct values and summary', () => {
  const c = buildStatus(values, 1800000000000), text = content(c);
  const names = ['Loader', 'Hide and Seek Extreme', 'Troll is a pinning tower 2', 'One Tap', 'Throw Food For Animals', 'Snipe For Animals'];
  assert.deepEqual(SCRIPTS.map(([, name]) => name), names);
  for (const [key, name] of SCRIPTS) assert.ok(text.includes(`**${name}**\n${STATES[values[key]].symbol} ${STATES[values[key]].label}`));
  assert.match(text, /2 working · 1 down · 2 coming soon · 1 maintenance/);
  assert.match(text, /<t:1800000000:f>/);
  let chars = 0, galleries = 0;
  walk(c.toJSON(), component => {
    assert.equal(component.accent_color, undefined);
    if (component.content) chars += component.content.length;
    if (component.type === 12) {
      galleries++;
      assert.equal(component.items[0].media.url, 'attachment://lunyx-status.png');
    }
  });
  assert.ok(chars < 4000); assert.equal(galleries, 1);
});

test('all four statuses work for every script; invalid or missing values fail explicitly', () => {
  for (const value of ['true', 'false', 'soon', 'main']) {
    const all = Object.fromEntries(SCRIPTS.map(([key]) => [key, value]));
    const text = content(buildStatus(all));
    assert.ok(text.includes(`6 ${STATES[value].summary}`));
    for (const [key] of SCRIPTS) {
      assert.throws(() => buildStatus({ ...all, [key]: 'invalid' }), /Choose true, false, soon or main/);
      assert.throws(() => buildStatus({ ...all, [key]: undefined }), /Choose true, false, soon or main/);
    }
  }
});

test('status attachment uses the packaged PNG bytes and matches its gallery name', () => {
  const file = statusBanner();
  assert.equal(file.name, 'lunyx-status.png');
  assert.deepEqual(file.attachment, fs.readFileSync(STATUS_BANNER_PATH));
  assert.equal(file.attachment.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
});

function mockInteraction(options = {}) {
  const posts = [], replies = [];
  const channel = { id: 'target', guildId: 'guild', type: ChannelType.GuildText,
    toString: () => '<#target>',
    permissionsFor: () => new PermissionsBitField(options.permissions ?? [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles]),
    send: async payload => { posts.push(payload); if (options.sendError) throw new Error('No access'); return { url: 'https://discord.com/channels/1/2/3' }; },
  };
  const i = { guildId: 'guild', channel: { id: 'invoked' }, inGuild: () => true,
    memberPermissions: new PermissionsBitField(options.authorPermissions ?? [PermissionFlagsBits.ManageMessages]),
    guild: { members: { fetchMe: async () => ({ id: 'bot' }) } }, user: { username: 'Alex' },
    options: { getChannel: () => channel, getString: key => ({ ...values, ...options.values })[key] },
    deferReply: async payload => { assert.ok(payload.flags & MessageFlags.Ephemeral); i.deferred = true; },
    reply: async payload => replies.push(payload), editReply: async payload => replies.push(payload),
  };
  return { i, channel, posts, replies };
}

test('/status sends a public board with its banner to the selected channel and confirms privately', async t => {
  const h = loadBot(); t.after(h.cleanup); const x = mockInteraction();
  await h.bot.commands.status(x.i);
  assert.equal(x.posts.length, 1); assert.equal(x.posts[0].files.length, 1);
  assert.equal(x.posts[0].files[0].name, 'lunyx-status.png');
  assert.equal(x.posts[0].flags, MessageFlags.IsComponentsV2);
  assert.deepEqual(Array.from(x.posts[0].allowedMentions.parse), []);
  assert.match(content(x.posts[0].components[0]), /Snipe For Animals/);
  assert.equal(x.replies.length, 1);
  assert.match(content(x.replies[0].components[0]), /Sent to <#target>/);
});

test('/status rejects missing attach permissions, unauthorized staff and invalid values before posting', async t => {
  const h = loadBot(); t.after(h.cleanup);
  for (const config of [
    { permissions: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
    { authorPermissions: [] }, { values: { snfa: undefined } },
  ]) {
    const x = mockInteraction(config); await h.bot.commands.status(x.i);
    assert.equal(x.posts.length, 0); assert.equal(x.replies.length, 1);
  }
  const x = mockInteraction({ permissions: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] });
  await h.bot.commands.status(x.i); assert.match(content(x.replies[0].components[0]), /Attach Files/);
});

test('/status rejects foreign or voice channels and reports Discord send errors', async t => {
  const h = loadBot(); t.after(h.cleanup);
  for (const change of [{ guildId: 'other-guild' }, { type: ChannelType.GuildVoice }]) {
    const x = mockInteraction(); Object.assign(x.channel, change); await h.bot.commands.status(x.i);
    assert.equal(x.posts.length, 0);
  }
  const x = mockInteraction({ sendError: true }); await h.bot.commands.status(x.i);
  assert.equal(x.replies.length, 1); assert.match(content(x.replies[0].components[0]), /couldn’t post/);
});
