const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const discord = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { card, bar, toButton } = require('../ui');
const { createStore } = require('../storage');
const banner = require('../banner');
const { loadBot, walk, content, root } = require('./harness');

function checkCard(c) {
  const data = c.toJSON();
  let count = 0, chars = 0;
  walk(data, item => {
    count++;
    assert.equal(item.accent_color, undefined);
    if (item.content) { chars += item.content.length; assert.ok(item.content.length <= 4000); }
    if (item.type === 2) {
      assert.ok([2, 5].includes(item.style), `Non-neutral button: ${item.label}`);
      assert.ok(item.label.length > 0 && item.label.length <= 80);
      assert.equal(item.emoji, undefined);
    }
    if (item.type === 1) assert.ok(item.components.length <= 5);
  });
  assert.ok(count <= 40, `${count} components`);
  assert.ok(chars <= 4000, `${chars} characters`);
  assert.doesNotMatch(JSON.stringify(data), /undefined|NaN/);
  return data;
}

test('all unchanged command schemas are preserved and all 39 handlers are registered', async t => {
  const h = loadBot(); t.after(h.cleanup);
  let registered;
  class REST { setToken() { return this; } async put(route, payload) { registered = payload.body; } }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'deploy.js'), 'utf8'), {
    require: name => name === 'dotenv' ? { config() {} } : name === './status-board' ? require('../status-board') : { ...discord, REST },
    process: { env: {} }, console: { log() {}, error(e) { throw e; } },
  });
  const expected = require('./commands.json');
  const actual = JSON.parse(JSON.stringify(registered));
  assert.deepEqual(actual.filter(c => c.name !== 'status' && expected.some(e => e.name === c.name)), expected.filter(c => c.name !== 'status'));
  assert.equal(expected.length, 37);
  assert.equal(actual.length, 39);
  assert.deepEqual(Object.keys(h.bot.commands).sort(), actual.map(c => c.name).sort());
  const helpNames = Object.values(h.bot.HELP).flatMap(([, cmds]) => cmds.map(([cmd]) => cmd.slice(1)));
  assert.deepEqual(helpNames.sort(), Object.keys(h.bot.commands).sort());
});

test('every help page has readable neutral navigation', t => {
  const h = loadBot(); t.after(h.cleanup);
  for (const cat of ['overview', ...Object.keys(h.bot.HELP)]) {
    const data = checkCard(h.bot.buildHelp(cat));
    const nav = data.components.find(c => c.type === 1).components;
    assert.deepEqual(nav.map(b => b.label.replace(' ·', '')), ['Overview', 'Utility', 'Roblox', 'Community', 'Moderation']);
    assert.equal(nav.filter(b => b.label.endsWith(' ·')).length, 1);
  }
});

test('shared cards respect Discord limits and preserve user content', () => {
  const userText = 'Hello **everyone** — 🎉 @here';
  assert.ok(content(card({ title: 'Announcement', body: userText })).includes(userText));
  checkCard(card({ title: 'Long reply', blocks: ['```lua\n' + 'x'.repeat(8000)], footer: 'Source',
    rows: [[{ id: 'go', label: 'Continue', style: discord.ButtonStyle.Success }]] }));
  const c = content(card({ blocks: ['```lua\n' + 'x'.repeat(8000)] }));
  assert.equal((c.match(/```/g) ?? []).length % 2, 0);
  checkCard(card({}));
  assert.equal(toButton({ id: 'delete', label: 'Delete', style: discord.ButtonStyle.Danger }).toJSON().style, 2);
});

test('progress and latency handle bad API values', t => {
  const h = loadBot(); t.after(h.cleanup);
  for (const value of [-500, 0, 100, 200, NaN, Infinity, 'invalid', undefined]) {
    assert.equal(bar(value, 100).length, 10);
  }
  assert.equal(bar(200, 100), '▰'.repeat(10));
  assert.equal(bar(-1, 100), '▱'.repeat(10));
  assert.equal(h.bot.latency(-1), 'Connecting…');
  assert.equal(h.bot.parseDuration('1h30m'), 5400000);
  assert.equal(h.bot.parseDuration('10m junk'), null);
});

const samplePoll = { id: 'poll1', question: 'What should we play?', options: ['First game', 'Second game'],
  votes: { one: 0, two: 0, three: 1 }, authorId: '1', authorName: 'Alex', endsAt: Date.now() + 600000 };
test('polls, results, giveaways and static cards serialize correctly', t => {
  const h = loadBot(); t.after(h.cleanup); const b = h.bot;
  for (const ended of [false, true]) {
    checkCard(b.renderPoll({ ...samplePoll, ended }));
    checkCard(b.renderPollResults({ ...samplePoll, ended }));
    checkCard(b.renderGiveaway({ id: 'g1', prize: 'A prize', entries: ['1', '2'], hostId: '3', winners: 1,
      endsAt: Date.now() + 300000, ended, winnerIds: ended ? ['1'] : [] }));
  }
  assert.match(content(b.renderPoll({ ...samplePoll, ended: true })), /Winner/);
  assert.match(content(b.renderPollResults({ ...samplePoll, votes: {} })), /Nobody voted/);
  assert.match(content(b.renderPollResults({ ...samplePoll, votes: { one: 0, two: 1 } })), /tie/);
  for (const builder of ['buildBotInfo', 'buildVerifyPanel']) checkCard(b[builder]());
  checkCard(b.buildHoneypotWarning(10));
  const user = { id: '1', username: 'Alex', displayAvatarURL: () => 'https://example.com/avatar.png' };
  checkCard(b.buildWarnings('g', user, 'owner'));
  b.warnings.data['g:1'] = Array.from({ length: 8 }, (_, i) => ({ reason: 'Reason '.repeat(70), by: 'moderator', at: Date.now() - i * 1000 }));
  checkCard(b.buildWarnings('g', user, 'owner', 1));
});

test('API-backed cards retain statuses and comparison details', async t => {
  const h = loadBot(); t.after(h.cleanup);
  const entries = [
    { title: 'Alpha', version: '1.0', updateStatus: true, detected: false, free: true, platform: 'Windows', suncPercentage: 100, uncPercentage: 99, raknet: true, decompiler: false },
    { title: 'Beta', version: '2.0', updateStatus: true, detected: true, free: false, platform: 'Windows', suncPercentage: -2, uncPercentage: 200 },
    { title: 'Gamma', version: '3.0', updateStatus: false, detected: false },
  ];
  h.setFetch(async url => ({ ok: true, json: async () => url.endsWith('/status/exploits') ? entries
    : url.endsWith('/robloxversion') ? { version: 'version-abc', updatedDate: 'Today' }
      : url.endsWith('Alpha') ? entries[0] : entries[1] }));
  checkCard(await h.bot.buildCheck('Alpha'));
  const overview = await h.bot.buildExploits(); checkCard(overview);
  assert.match(content(overview), /outdated/i); assert.match(content(overview), /detected/i);
  checkCard(await h.bot.buildRobloxVersion());
  const comparison = await h.bot.buildCompare('Alpha', 'Beta'); checkCard(comparison.c);
  assert.ok(Buffer.isBuffer(comparison.buf));
  const search = h.bot.buildScriptCard('search1', { i: 0, query: 'Example', items: [{ title: 'Example script', slug: 'example', script: 'print("hello")', views: 1000, verified: true, game: { name: 'Example game' } }] });
  checkCard(search); assert.match(content(search), /Verified/);
});

test('poll buttons add, change and remove votes; reject invalid options', async t => {
  const h = loadBot(); t.after(h.cleanup);
  h.bot.polls.data.poll1 = { ...samplePoll, votes: {} };
  const i = { user: { id: 'voter' }, customId: 'poll:v:poll1:0', update: async payload => checkCard(payload.components[0]), reply: async payload => checkCard(payload.components[0]) };
  await h.bot.onButton(i); assert.equal(h.bot.polls.data.poll1.votes.voter, 0);
  i.customId = 'poll:v:poll1:1'; await h.bot.onButton(i); assert.equal(h.bot.polls.data.poll1.votes.voter, 1);
  await h.bot.onButton(i); assert.equal(h.bot.polls.data.poll1.votes.voter, undefined);
  i.customId = 'poll:v:poll1:99'; await h.bot.onButton(i);
  assert.equal(h.bot.polls.data.poll1.votes.voter, undefined);
});

test('reply routing uses the right interaction response', async t => {
  const h = loadBot(); t.after(h.cleanup);
  for (const [state, expected] of [[{}, 'reply'], [{ deferred: true }, 'editReply'], [{ replied: true }, 'followUp']]) {
    let called;
    const i = { ...state, reply: async () => { called = 'reply'; }, editReply: async () => { called = 'editReply'; }, followUp: async () => { called = 'followUp'; } };
    await h.bot.send(i, card({ title: 'Reply' })); assert.equal(called, expected);
  }
});

test('confirmation supports initial and deferred replies, cancellation and expiry', async t => {
  const h = loadBot(); t.after(h.cleanup);
  for (const deferred of [false, true]) {
    for (const choice of ['y', 'n', 'expired']) {
      let first;
      const i = { id: 'confirm1', user: { id: 'owner' }, deferred,
        reply: async p => { first = 'reply'; checkCard(p.components[0]); },
        editReply: async p => { first ??= 'editReply'; checkCard(p.components[0]); },
        fetchReply: async () => ({ awaitMessageComponent: async ({ filter }) => {
          if (choice === 'expired') throw new Error('timeout');
          const button = { user: { id: 'owner' }, customId: `c:confirm1:${choice}`, update: async p => checkCard(p.components[0]) };
          assert.equal(filter(button), true);
          assert.equal(filter({ user: { id: 'stranger' }, customId: button.customId }), false);
          return button;
        } }),
      };
      assert.equal(await h.bot.confirm(i, { title: 'Remove roles?', body: 'This removes 3 roles.', label: 'Remove roles' }), choice === 'y');
      assert.equal(first, deferred ? 'editReply' : 'reply');
    }
  }
});

test('giveaway entry buttons toggle entries and report the result privately', async t => {
  const h = loadBot(); t.after(h.cleanup);
  const g = { id: 'giveaway1', prize: 'A prize', entries: [], hostId: 'host', winners: 1, endsAt: Date.now() + 60000 };
  h.bot.giveaways.data.giveaway1 = g;
  const replies = [];
  const i = { user: { id: 'entrant' }, customId: 'gw:giveaway1',
    update: async p => { i.replied = true; checkCard(p.components[0]); },
    followUp: async p => { checkCard(p.components[0]); assert.ok(p.flags & discord.MessageFlags.Ephemeral); replies.push(content(p.components[0])); },
  };
  await h.bot.onButton(i); assert.deepEqual(Array.from(g.entries), ['entrant']);
  await h.bot.onButton(i); assert.equal(g.entries.length, 0);
  assert.match(replies[0], /You're in/); assert.match(replies[1], /You left/);
});

test('verification acknowledges before role assignment and clears captcha attachments', async t => {
  const h = loadBot(); t.after(h.cleanup);
  const b = h.bot, order = [];
  b.verification.data.guild1 = { enabled: true, roleId: 'role' };
  b.vfSessions.set('session', { guildId: 'guild1', userId: 'user', code: 'ABCDE', expires: Date.now() + 10000 });
  b.client.guilds.cache.set('guild1', { name: 'Our server', members: { fetch: async () => ({ roles: { add: async () => { order.push('role'); } } }) } });
  await b.vfSubmit({ user: { id: 'user' }, fields: { getTextInputValue: () => 'abcde' },
    deferUpdate: async () => { order.push('ack'); }, editReply: async payload => { checkCard(payload.components[0]); assert.equal(payload.attachments.length, 0); order.push('edit'); } }, 'session');
  assert.deepEqual(order, ['ack', 'role', 'edit']); assert.equal(b.vfSessions.size, 0);
});

test('watcher cards, debounce and duplicate suppression still work', async t => {
  const h = loadBot(); t.after(h.cleanup); const w = h.bot.watchers.internals;
  const e = w.normExploit({ title: 'Example', platform: 'Windows', version: '1', updateStatus: true, raknet: true, decompiler: false });
  for (const rendered of [await w.exploitCard(e, null, 'Fixed a bug.'), await w.exploitOverviewCard([e]),
    await w.statusCard({ outdated: [e], online: [], detected: [], undetected: [] }),
    await w.robloxCard({ platform: 'Windows', kind: 'live', now: { version: 'version-abc' }, previous: { version: 'version-old' } }),
    await w.overviewCard('Windows', { current: { Windows: { version: 'version-abc' } } })]) {
    checkCard(rendered.card); assert.ok(Buffer.isBuffer(rendered.buf));
  }
  assert.match(content((await w.exploitCard(e, null, null)).card), /Raknet\*\*  Yes/);
  assert.match(content((await w.exploitCard(e, null, null)).card), /Decompiler\*\*  No/);
  w.seedExploits([e]);
  const changed = { ...e, version: '2' };
  assert.equal(w.processExploits([changed]).updates.length, 0);
  assert.equal(w.processExploits([changed]).updates.length, 1);
  assert.equal(w.processExploits([changed]).updates.length, 0);
});

test('all generated graphics are achromatic, including supplied avatars', async () => {
  const avatar = createCanvas(20, 20), ctx = avatar.getContext('2d');
  ctx.fillStyle = '#e831a2'; ctx.fillRect(0, 0, 20, 20);
  const avatarUrl = 'data:image/png;base64,' + avatar.toBuffer('image/png').toString('base64');
  const images = [
    await banner.welcome({ userName: 'w1lqz', serverName: 'Lunyx | Christmas', count: 14, avatarUrl }),
    await banner.welcome({ userName: 'A'.repeat(300), serverName: 'Long server '.repeat(50), count: 999 }),
    await banner.roblox({ platform: 'Windows', version: 'version-123abc', previous: 'version-123aaa' }),
    await banner.exploit({ name: 'Example', version: 'v1.2', chips: [{ text: 'Online', color: '#ff0000' }] }),
    await banner.versus({ nameA: 'First', nameB: 'Second', colorA: '#00ff00', colorB: '#ff0000' }),
    await banner.captcha('AB7K9'),
  ];
  for (const buffer of images) {
    assert.ok(Buffer.isBuffer(buffer));
    const image = await loadImage(buffer), c = createCanvas(image.width, image.height), cx = c.getContext('2d');
    cx.drawImage(image, 0, 0); const pixels = cx.getImageData(0, 0, image.width, image.height).data;
    for (let i = 0; i < pixels.length; i += 4) {
      assert.equal(pixels[i], pixels[i + 1], `Color at pixel ${i / 4}`);
      assert.equal(pixels[i + 1], pixels[i + 2]);
    }
  }
  assert.match(banner.captchaText(), /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5}$/);
});

test('JSON saves are atomic and recover a valid backup without erasing corrupt data', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mybot-storage-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createStore(dir, 'data.json', {}); store.data.count = 1; store.save();
  store.data.count = 2; store.save();
  assert.equal(createStore(dir, 'data.json', {}).data.count, 2);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'data.json.bak'))).count, 1);
  fs.writeFileSync(path.join(dir, 'data.json'), '{broken');
  const recovered = createStore(dir, 'data.json', {}); assert.equal(recovered.data.count, 1); recovered.save();
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'data.json'))).count, 1);
  fs.writeFileSync(path.join(dir, 'bad.json'), '{broken');
  assert.throws(() => createStore(dir, 'bad.json', {}), /repair the JSON/);
  assert.equal(fs.readFileSync(path.join(dir, 'bad.json'), 'utf8'), '{broken');
  assert.equal(fs.readdirSync(dir).some(f => f.endsWith('.tmp')), false);
});
