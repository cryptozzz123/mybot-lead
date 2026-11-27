require('dotenv').config();
const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, Events, MessageFlags, ActivityType, ComponentType, PermissionFlagsBits,
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize,
  MediaGalleryBuilder, MediaGalleryItemBuilder, SectionBuilder, ThumbnailBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const banner = require('./banner');

// Guilds for slash commands and buttons. GuildMessages is only used by the honeypot to see
// that someone posted in the trap channel (it is not a privileged intent and the bot never reads message text).
// GuildMembers is a PRIVILEGED intent: it is only used by /welcomer to see new members join.
// Turn on "Server Members Intent" in the Developer Portal (Bot tab), otherwise login fails.
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildMembers] });

const startTime = Date.now();
const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const NO_PINGS = { parse: [] };
const UA = { 'User-Agent': 'WEAO-3PService' };

// ============================================================
//  Storage (JSON files next to this script)
// ============================================================

// Set DATA_DIR to your Railway volume's mount path (e.g. /data) once it's attached.
// Falls back to __dirname so this still runs with no volume — but then every
// redeploy/re-upload of the repo wipes or overwrites these files, which is the
// Delta spam bug: a stale state.json sitting in your local folder gets re-pushed
// and overwrites the live container's real state.
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || __dirname;
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch { /* already exists */ }

function store(file, fallback) {
  const p = path.join(DATA_DIR, file);
  const read = () => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } };
  const box = { data: read() };
  const save = () => {
    try { fs.writeFileSync(p, JSON.stringify(box.data, null, 2)); }
    catch (e) { console.error(`Could not save ${file}:`, e.message); }
  };
  // Re-reads the file into box.data and returns it. Use before a diff that must not
  // trust a stale in-memory copy (e.g. if the process restarted or a second instance
  // of the bot wrote to this file between ticks).
  const reload = () => { box.data = read(); return box.data; };
  return { get data() { return box.data; }, set data(v) { box.data = v; }, save, reload };
}

const warnings = store('warnings.json', {});
const giveaways = store('giveaways.json', {});
const polls = store('polls.json', {});
// { [guildId]: { kicks: number, channels: { [channelId]: warningMessageId | null } } }
const honeypot = store('honeypot.json', {});
// { [guildId]: { enabled, channelId, roleId, messageId, cooldowns: { [userId]: untilMs } } }
const verification = store('verification.json', {});
// { [guildId]: { channelId } }
const welcomeCfg = store('welcomer.json', {});

// Drop finished giveaways after a week and old polls after a month.
(function prune() {
  const now = Date.now();
  for (const [id, g] of Object.entries(giveaways.data)) if (g.ended && now - g.endsAt > 7 * 864e5) delete giveaways.data[id];
  for (const [id, p] of Object.entries(polls.data)) if (now - (p.createdAt ?? now) > 30 * 864e5) delete polls.data[id];
  giveaways.save(); polls.save();
})();

// ============================================================
//  UI kit
// ============================================================

const TAG_ICON = {
  Utility: '⚙️', 'Server info': '🏠', 'User info': '👤', Avatar: '🖼️', 'Bot info': '🤖',
  Roblox: '🎮', 'Exploit status': '📡', Exploits: '📡', Poll: '📊', Giveaway: '🎁',
  'Giveaway ended': '🏆', Moderation: '🛡️', Announcement: '📣', Animals: '🐾',
  Help: '📖', Error: '⚠️', Confirmation: '❓',
  'Roblox update': '🔄', Rollback: '⏪', 'Future build': '🧪', 'Exploit update': '⚡',
  Changelog: '📝', Setup: '🛠️', Honeypot: '🍯', Verification: '✅', Compare: '⚖️', Scripts: '📜', Welcome: '👋',
  'Script status': '📶',
};

const text = (s) => new TextDisplayBuilder().setContent(String(s || '\u200b'));
const sep = () => new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true);

function toButton(b) {
  const btn = new ButtonBuilder().setLabel(b.label);
  if (b.emoji) btn.setEmoji(b.emoji);
  if (b.url) return btn.setStyle(ButtonStyle.Link).setURL(b.url);
  return btn.setStyle(b.style ?? ButtonStyle.Secondary).setCustomId(b.id).setDisabled(!!b.disabled);
}

// No accent color is set on purpose, so containers render without a side stripe.
// Layout: tag, image, heading + description, blocks, fields, buttons, footer. Dividers between groups.
function card({ tag, title, body, thumb, image, blocks, fields, buttons, rows, footer }) {
  const c = new ContainerBuilder();
  if (tag) c.addTextDisplayComponents(text(`-# ${TAG_ICON[tag] ?? '•'} ${tag.toUpperCase()}`));
  if (image) {
    c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(image)));
    c.addSeparatorComponents(sep());
  }
  const head = [title && `## ${title}`, body].filter(Boolean).join('\n');
  if (thumb && head) {
    c.addSectionComponents(
      new SectionBuilder().addTextDisplayComponents(text(head)).setThumbnailAccessory(new ThumbnailBuilder().setURL(thumb))
    );
  } else if (head) {
    c.addTextDisplayComponents(text(head));
  }
  for (const b of blocks ?? []) {
    c.addSeparatorComponents(sep());
    c.addTextDisplayComponents(text(b));
  }
  if (fields?.length) {
    c.addSeparatorComponents(sep());
    c.addTextDisplayComponents(text(fields.map(([k, v]) => `▸ **${k}:** ${v ?? 'N/A'}`).join('\n')));
  }
  const allRows = (rows ?? (buttons ? [buttons] : [])).filter(r => r?.length).slice(0, 5);
  if (allRows.length) {
    c.addSeparatorComponents(sep());
    for (const r of allRows) {
      c.addActionRowComponents(new ActionRowBuilder().addComponents(r.slice(0, 5).map(toButton)));
    }
  }
  if (footer) {
    c.addSeparatorComponents(sep());
    c.addTextDisplayComponents(text(`-# ${footer}`));
  }
  return c;
}

const errCard = (msg) => card({ tag: 'Error', title: 'Something went wrong', body: msg });

// ============================================================
//  Helpers
// ============================================================

const ts = (ms, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const code = (s) => `\`${s}\``;
const clip = (s, max) => (String(s).length > max ? `${String(s).slice(0, max - 1)}…` : String(s));
const newId = () => Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
const bar = (value, total, size = 12) => {
  const filled = total ? Math.round((value / total) * size) : 0;
  return '▰'.repeat(filled) + '▱'.repeat(size - filled);
};
const latencyIcon = (ms) => (ms < 150 ? '🟢' : ms < 400 ? '🟡' : '🔴');

function fmtDuration(ms) {
  const s = Math.floor(ms / 1000) % 60;
  const m = Math.floor(ms / 60000) % 60;
  const h = Math.floor(ms / 3600000) % 24;
  const d = Math.floor(ms / 86400000);
  return [d && `${d}d`, (d || h) && `${h}h`, (d || h || m) && `${m}m`, `${s}s`].filter(Boolean).join(' ');
}

// "90", "30s", "10m", "2h", "1d", "1h30m" -> milliseconds (null if invalid).
function parseDuration(input) {
  if (input == null) return null;
  const s = String(input).trim().toLowerCase();
  if (s === 'off') return 0;
  if (/^\d+$/.test(s)) return Number(s) * 1000;
  const re = /(\d+)\s*(d|h|m|s)/g;
  const parts = [...s.matchAll(re)];
  if (!parts.length || s.replace(re, '').replace(/\s+/g, '')) return null;
  const unit = { d: 864e5, h: 36e5, m: 6e4, s: 1e3 };
  return parts.reduce((sum, p) => sum + Number(p[1]) * unit[p[2]], 0);
}

// Reply, edit or follow up depending on the interaction state.
function send(i, c, { ephemeral = false } = {}) {
  const base = { components: [c], allowedMentions: NO_PINGS };
  if (i.deferred && !i.replied) return i.editReply({ ...base, flags: V2 });
  const flags = ephemeral ? V2 | EPHEMERAL : V2;
  if (i.replied || i.deferred) return i.followUp({ ...base, flags });
  return i.reply({ ...base, flags });
}

const fail = (i, msg) => send(i, errCard(msg), { ephemeral: true });

async function getJSON(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (res.status === 429) { const e = new Error('rate_limited'); e.code = 429; throw e; }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// WEAO wrapper that only ever throws user-friendly messages.
async function weao(endpoint) {
  try { return await getJSON(`https://weao.xyz/api${endpoint}`, UA); }
  catch (e) { throw new Error(e.code === 429 ? 'Rate limited, try again in a bit.' : 'Could not reach the WEAO API.'); }
}

// Sanity and role-hierarchy checks shared by every moderation action on a member.
async function modGuard(i, member, { action }) {
  if (!member) return 'That user is not in this server.';
  if (member.id === i.user.id) return `You can't ${action} yourself.`;
  if (member.id === client.user.id) return `I can't ${action} myself.`;
  if (member.id === i.guild.ownerId) return `You can't ${action} the server owner.`;
  const me = await i.guild.members.fetchMe();
  if (member.roles.highest.position >= me.roles.highest.position) return `My highest role isn't above theirs, so I can't ${action} them.`;
  if (i.user.id !== i.guild.ownerId && member.roles.highest.position >= i.member.roles.highest.position) return 'Their highest role is equal to or above yours.';
  return null;
}

// Ephemeral Confirm / Cancel prompt. Resolves true only if the invoker confirms.
async function confirm(i, { title, body, label = 'Confirm' }) {
  await i.reply({
    components: [card({
      tag: 'Confirmation', title, body, footer: 'This prompt expires in 30 seconds',
      rows: [[
        { label, id: `c:${i.id}:y`, style: ButtonStyle.Danger },
        { label: 'Cancel', id: `c:${i.id}:n`, style: ButtonStyle.Secondary },
      ]],
    })],
    flags: V2 | EPHEMERAL,
    allowedMentions: NO_PINGS,
  });
  const msg = await i.fetchReply();
  try {
    const b = await msg.awaitMessageComponent({
      componentType: ComponentType.Button,
      filter: (x) => x.user.id === i.user.id && x.customId.startsWith(`c:${i.id}:`),
      time: 30000,
    });
    const yes = b.customId.endsWith(':y');
    await b.update({ components: [card({ tag: 'Confirmation', title: yes ? 'Confirmed' : 'Cancelled' })], flags: V2 });
    return yes;
  } catch {
    await i.editReply({ components: [card({ tag: 'Confirmation', title: 'Timed out', body: 'Nothing was changed.' })], flags: V2 }).catch(() => {});
    return false;
  }
}

// Best-effort DM to the affected user.
async function notify(user, guild, title, fields) {
  try {
    await user.send({
      components: [card({ tag: 'Moderation', title, body: `Server: **${guild.name}**`, thumb: guild.iconURL({ size: 128 }) ?? undefined, fields })],
      flags: V2,
    });
  } catch { /* DMs closed */ }
}

// ============================================================
//  Card builders (shared by commands and refresh buttons)
// ============================================================

function statusOf(d) {
  if (!d.updateStatus) return { icon: '🔴', label: 'Outdated' };
  if (d.detected) return { icon: '🟡', label: 'Updated, but detected' };
  return { icon: '🟢', label: 'Online and undetected' };
}

async function buildCheck(exploit) {
  const d = await weao(`/status/exploits/${encodeURIComponent(exploit)}`);
  if (!d || d.error) throw new Error(`No data found for **${exploit}**.`);
  const st = statusOf(d);
  const meter = (v) => (v !== undefined && v !== null ? `${bar(Number(v), 100, 10)} ${code(`${v}%`)}` : 'N/A');
  const yn = (v) => (v === true ? '✅ Yes' : v === false ? '❌ No' : 'N/A');
  return card({
    tag: 'Exploit status',
    title: d.title ?? exploit,
    body: `${st.icon} **${st.label}**\n${d.updateStatus ? 'Working on the latest Roblox version.' : 'Not updated for the latest Roblox version.'}`,
    fields: [
      ['Detection', d.detected ? '🟡 Detected' : '🟢 Undetected'],
      ['Pricing', d.free ? 'Free' : 'Paid'],
      ['sUNC', meter(d.suncPercentage)],
      ['UNC', meter(d.uncPercentage)],
      ['Raknet', yn(d.raknet)],
      ['Decompiler', yn(d.decompiler)],
      ['Version', code(d.version ?? 'N/A')],
      ['Platform', d.platform ?? 'N/A'],
    ],
    rows: [[
      { label: 'Refresh', emoji: '🔄', id: `r:check:${exploit}`, style: ButtonStyle.Primary },
      { label: 'WEAO', url: 'https://weao.xyz' },
    ]],
    footer: `Powered by WEAO · checked just now`,
  });
}

async function buildRobloxVersion() {
  const d = await weao('/robloxversion');
  return card({
    tag: 'Roblox',
    title: 'Current Roblox version',
    body: code(d.version ?? 'N/A'),
    fields: [['Updated', d.updatedDate ?? 'N/A']],
    rows: [[
      { label: 'Refresh', emoji: '🔄', id: 'r:rv', style: ButtonStyle.Primary },
      { label: 'WEAO', url: 'https://weao.xyz' },
    ]],
    footer: 'Powered by WEAO',
  });
}

async function buildExploits(platform = 'all') {
  const data = await weao('/status/exploits');
  const all = Array.isArray(data) ? data : Object.values(data ?? {});
  const list = all.filter(e => e?.title && (platform === 'all' || String(e.platform ?? '').toLowerCase().includes(platform.toLowerCase())));
  if (!list.length) throw new Error(`No exploits found for **${platform}**.`);
  const line = (e) => `**${e.title}** · ${e.free ? 'Free' : 'Paid'}${e.platform ? ` · ${e.platform}` : ''}`;
  const groups = [
    ['🟢 Online and undetected', list.filter(e => e.updateStatus && !e.detected)],
    ['🟡 Updated, but detected', list.filter(e => e.updateStatus && e.detected)],
    ['🔴 Outdated', list.filter(e => !e.updateStatus)],
  ].filter(([, l]) => l.length);
  return card({
    tag: 'Exploits',
    title: platform === 'all' ? 'All executors' : `${platform} executors`,
    body: `${list.length} tracked · ${groups.map(([h, l]) => `${h.split(' ')[0]} ${l.length}`).join('  ')}`,
    blocks: groups.map(([h, l]) => `**${h}** (${l.length})\n${clip(l.map(line).join('\n'), 1100)}`),
    rows: [[
      { label: 'Refresh', emoji: '🔄', id: `r:ex:${platform}`, style: ButtonStyle.Primary },
      { label: 'WEAO', url: 'https://weao.xyz' },
    ]],
    footer: 'Powered by WEAO · use /check for full details on one',
  });
}

const ANIMALS = {
  cat: { title: 'Random cat', footer: 'thecatapi.com', get: async () => (await getJSON('https://api.thecatapi.com/v1/images/search'))[0].url },
  dog: { title: 'Random dog', footer: 'dog.ceo', get: async () => (await getJSON('https://dog.ceo/api/breeds/image/random')).message },
  rat: { title: 'Random rat', footer: 'bigrat.monster', get: async () => `https://bigrat.monster${(await getJSON('https://bigrat.monster/media')).path}` },
};

async function buildAnimal(kind) {
  const a = ANIMALS[kind];
  let url;
  try { url = await a.get(); } catch { throw new Error(`Could not fetch a ${kind} right now.`); }
  return card({
    tag: 'Animals', title: a.title, image: url, footer: a.footer,
    rows: [[
      { label: 'Another one', emoji: '🔁', id: `r:an:${kind}`, style: ButtonStyle.Primary },
      { label: 'Open image', url },
    ]],
  });
}

function buildBotInfo() {
  return card({
    tag: 'Bot info',
    title: client.user.username,
    thumb: client.user.displayAvatarURL({ size: 256 }),
    body: 'Roblox executor status, moderation and community tools.',
    fields: [
      ['Servers', code(client.guilds.cache.size)],
      ['Commands', code(Object.keys(commands).length)],
      ['Uptime', code(fmtDuration(Date.now() - startTime))],
      ['Gateway ping', `${latencyIcon(client.ws.ping)} ${code(`${Math.round(client.ws.ping)}ms`)}`],
      ['Memory', code(`${(process.memoryUsage().rss / 1048576).toFixed(1)} MB`)],
      ['Runtime', `${code('discord.js v14')} on ${code(process.version)}`],
    ],
    rows: [[{ label: 'Refresh', emoji: '🔄', id: 'r:bot', style: ButtonStyle.Primary }]],
    footer: `ID: ${client.user.id}`,
  });
}

// ---------- script status ----------

const STATUS_CHANNELS = [
  ['🚀', 'Loader', '1574996178079055882'],
  ['🎯', 'One Tap', '1574995696317235211'],
  ['🙈', 'Hide and Seek', '1574996008910463056'],
  ['🗼', 'Troll is a pinning tower 2', '1574996135058341979'],
  ['🧠', 'Throw Food For Brainrots', '1575741262315913246'],
];

function buildStatus() {
  return card({
    tag: 'Script status',
    title: '📡 Status Center',
    body: 'Tap a channel below to check the latest status.',
    blocks: STATUS_CHANNELS.map(([icon, name, id]) => `${icon} **${name}**\n╰ <#${id}>`),
    footer: `${STATUS_CHANNELS.length} status channels`,
  });
}

// ---------- help ----------

const HELP = {
  utility: ['⚙️ Utility', [
    ['/ping', 'Bot and gateway latency'], ['/server', 'Server overview'], ['/userinfo', 'Profile of a member'],
    ['/avatar', 'Full-size avatar with download links'], ['/botinfo', 'Bot stats'], ['/uptime', 'How long the bot has been up'],
    ['/help', 'This menu'], ['/status', 'Status channels for every script'],
  ]],
  roblox: ['🎮 Roblox', [
    ['/check', 'Full status report for one exploit'], ['/exploits', 'Status overview of every tracked exploit'],
    ['/roblox-version', 'Current Roblox version hash'],
    ['/roblox-channel', 'Auto-post Roblox updates, future builds and rollbacks per platform'],
    ['/exp-update', 'Auto-post executor updates with changelogs'],
    ['/changelog', 'Read the changelog of any executor'],
    ['/compare', 'Two executors side by side: status, sUNC, UNC, price, platform'],
    ['/script-search', 'Search ScriptBlox, flip through results and copy scripts'],
  ]],
  community: ['🎉 Community', [
    ['/poll', 'Timed poll with vote buttons and auto results'], ['/giveaway', 'Giveaway with an Enter button'],
    ['/welcomer', 'Welcome new members with a card and image'],
    ['/cat', 'Random cat'], ['/dog', 'Random dog'], ['/rat', 'Random rat'],
  ]],
  moderation: ['🛡️ Moderation', [
    ['/warn', 'Warn a member (they get a DM)'], ['/warnings', 'Paged warning history'], ['/clearwarnings', 'Wipe a member\'s warnings'],
    ['/timeout', 'Timeout with durations like 10m or 2h'], ['/kick', 'Kick a member'], ['/ban', 'Ban with optional message cleanup'],
    ['/unban', 'Unban by user ID'], ['/ghost', 'Strip every role from a member'], ['/purge', 'Bulk delete, optionally from one user'],
    ['/honeypot', 'Trap channel that kicks accounts spamming exit scams'], ['/verification', 'Captcha verification that gives a role'], ['/lock', 'Lock this channel'], ['/unlock', 'Unlock this channel'], ['/slowmode', 'Set slowmode'], ['/announce', 'Post an announcement'],
  ]],
};

function buildHelp(cat = 'overview') {
  const blocks = cat === 'overview'
    ? Object.values(HELP).map(([name, cmds]) => `**${name}** · ${cmds.length} commands\n-# ${cmds.slice(0, 4).map(c => c[0]).join('  ')}${cmds.length > 4 ? '  …' : ''}`)
    : [HELP[cat][1].map(([c, d]) => `**${c}**  ${d}`).join('\n')];
  const buttons = [
    { label: 'Overview', id: 'help:overview', style: cat === 'overview' ? ButtonStyle.Primary : ButtonStyle.Secondary },
    ...Object.entries(HELP).map(([key, [name]]) => ({
      label: name.split(' ')[1], emoji: name.split(' ')[0], id: `help:${key}`,
      style: cat === key ? ButtonStyle.Primary : ButtonStyle.Secondary,
    })),
  ];
  return card({
    tag: 'Help',
    title: cat === 'overview' ? 'Command guide' : HELP[cat][0],
    body: cat === 'overview' ? 'Pick a category below to see what each command does.' : undefined,
    blocks,
    rows: [buttons],
    footer: 'Moderation commands only show for members with the right permissions',
  });
}

// ---------- warnings ----------

const warnKey = (guildId, userId) => `${guildId}:${userId}`;
const WARN_PER_PAGE = 5;

function buildWarnings(guildId, user, ownerId, page = 0) {
  const list = (warnings.data[warnKey(guildId, user.id)] ?? []).slice().reverse();
  if (!list.length) {
    return card({ tag: 'Moderation', title: `Warnings for ${user.username}`, body: '✨ Clean record. No warnings on file.', thumb: user.displayAvatarURL({ size: 128 }) });
  }
  const pages = Math.ceil(list.length / WARN_PER_PAGE);
  page = Math.min(Math.max(page, 0), pages - 1);
  const slice = list.slice(page * WARN_PER_PAGE, (page + 1) * WARN_PER_PAGE);
  const lines = slice.map((w, n) => `**#${list.length - (page * WARN_PER_PAGE + n)}** ${w.reason}\n-# by ${w.by} · ${ts(w.at)}`);
  return card({
    tag: 'Moderation',
    title: `Warnings for ${user.username}`,
    thumb: user.displayAvatarURL({ size: 128 }),
    body: `${code(list.length)} total, newest first`,
    blocks: [lines.join('\n\n')],
    rows: pages > 1 ? [[
      { label: 'Previous', emoji: '◀️', id: `wp:${user.id}:${page - 1}:${ownerId}`, disabled: page === 0 },
      { label: `Page ${page + 1} / ${pages}`, id: 'noop', disabled: true },
      { label: 'Next', emoji: '▶️', id: `wp:${user.id}:${page + 1}:${ownerId}`, disabled: page >= pages - 1 },
    ]] : undefined,
  });
}

// ---------- polls ----------

const pollTimers = new Map();
const pollUrl = (p) => (p.guildId && p.channelId && p.messageId ? `https://discord.com/channels/${p.guildId}/${p.channelId}/${p.messageId}` : null);

function pollTally(p) {
  const votes = Object.values(p.votes);
  const total = votes.length;
  const counts = p.options.map((_, n) => votes.filter(v => v === n).length);
  const top = Math.max(...counts);
  const winners = total ? counts.map((c, n) => (c === top ? n : -1)).filter(n => n >= 0) : [];
  return { total, counts, top, winners };
}

function renderPoll(p) {
  const { total, counts, winners } = pollTally(p);
  const lines = p.options.map((o, n) => {
    const lead = p.ended && winners.includes(n) ? '🏆 ' : '';
    return `${lead}**${n + 1}. ${o}**\n${bar(counts[n], total)} ${code(counts[n])} · ${total ? Math.round((counts[n] / total) * 100) : 0}%`;
  });
  return card({
    tag: 'Poll',
    title: p.question,
    body: p.ended
      ? '🔒 This poll is closed.'
      : `Tap an option to vote. Tap it again to remove your vote.${p.endsAt ? `\nEnds ${ts(p.endsAt)} (${ts(p.endsAt, 'f')})` : ''}`,
    blocks: [lines.join('\n\n')],
    rows: [
      p.options.map((o, n) => ({ label: `${n + 1}. ${clip(o, 24)}`, id: `poll:v:${p.id}:${n}`, disabled: p.ended })),
      p.ended ? [] : [{ label: 'End poll', emoji: '🔒', id: `poll:end:${p.id}`, style: ButtonStyle.Danger }],
    ],
    footer: `${total} vote${total === 1 ? '' : 's'} · started by ${p.authorName}`,
  });
}

function renderPollResults(p) {
  const { total, counts, winners } = pollTally(p);
  const order = p.options.map((o, n) => ({ o, n, c: counts[n] })).sort((a, b) => b.c - a.c);
  const lines = order.map(({ o, n, c }) => `${winners.includes(n) ? '🏆 ' : ''}**${o}**\n${bar(c, total)} ${code(c)} · ${total ? Math.round((c / total) * 100) : 0}%`);
  let headline;
  if (!total) headline = 'Nobody voted.';
  else if (winners.length === 1) headline = `**${p.options[winners[0]]}** wins with ${code(counts[winners[0]])} vote${counts[winners[0]] === 1 ? '' : 's'} (${Math.round((counts[winners[0]] / total) * 100)}%).`;
  else headline = `It's a tie between ${winners.map(n => `**${p.options[n]}**`).join(' and ')} with ${code(counts[winners[0]])} vote${counts[winners[0]] === 1 ? '' : 's'} each.`;
  const url = pollUrl(p);
  return card({
    tag: 'Poll',
    title: `📊 Results: ${p.question}`,
    body: headline,
    blocks: [lines.join('\n\n')],
    fields: [['Total votes', code(total)], ['Started by', p.authorId ? `<@${p.authorId}>` : p.authorName]],
    rows: url ? [[{ label: 'Jump to poll', url }]] : undefined,
    footer: p.endedBy ? `Ended early by ${p.endedBy}` : 'The poll ran its full duration',
  });
}

async function endPoll(id, { by = null, channel = null } = {}) {
  const p = polls.data[id];
  if (!p || p.ended) return;
  p.ended = true;
  if (by) p.endedBy = by;
  clearTimeout(pollTimers.get(id));
  pollTimers.delete(id);
  polls.save();
  try {
    const ch = channel ?? (p.channelId ? await client.channels.fetch(p.channelId) : null);
    if (!ch) return;
    if (p.messageId) {
      const msg = await ch.messages.fetch(p.messageId).catch(() => null);
      if (msg) await msg.edit({ components: [renderPoll(p)], flags: V2, allowedMentions: NO_PINGS });
    }
    await ch.send({ components: [renderPollResults(p)], flags: V2, allowedMentions: NO_PINGS });
  } catch (err) { console.error('Poll end error:', err); }
}

function schedulePoll(id) {
  const p = polls.data[id];
  if (!p || p.ended || !p.endsAt) return;
  const left = p.endsAt - Date.now();
  if (left <= 0) return void endPoll(id);
  clearTimeout(pollTimers.get(id));
  pollTimers.set(id, setTimeout(() => schedulePoll(id), Math.min(left, 2 ** 31 - 1)));
}

// ---------- giveaways ----------

const timers = new Map();

function renderGiveaway(g) {
  if (g.ended) {
    const won = g.winnerIds?.length ? g.winnerIds.map(id => `<@${id}>`).join(', ') : 'No valid entries';
    return card({
      tag: 'Giveaway ended',
      title: `🏆 ${g.prize}`,
      fields: [[g.winnerIds?.length > 1 ? 'Winners' : 'Winner', won], ['Entries', code(g.entries.length)], ['Hosted by', `<@${g.hostId}>`]],
      rows: [[{ label: 'Giveaway ended', id: 'noop', disabled: true }]],
    });
  }
  return card({
    tag: 'Giveaway',
    title: `🎁 ${g.prize}`,
    body: 'Press the button below to enter. Press it again to leave.',
    fields: [
      ['Ends', `${ts(g.endsAt)} (${ts(g.endsAt, 'f')})`],
      ['Winners', code(g.winners)],
      ['Entries', code(g.entries.length)],
      ['Hosted by', `<@${g.hostId}>`],
    ],
    rows: [[{ label: `Enter (${g.entries.length})`, emoji: '🎉', id: `gw:${g.id}`, style: ButtonStyle.Success }]],
  });
}

function schedule(id) {
  const g = giveaways.data[id];
  if (!g || g.ended) return;
  const left = g.endsAt - Date.now();
  if (left <= 0) return void endGiveaway(id);
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => schedule(id), Math.min(left, 2 ** 31 - 1)));
}

async function endGiveaway(id) {
  const g = giveaways.data[id];
  if (!g || g.ended) return;
  const pool = [...g.entries];
  for (let n = pool.length - 1; n > 0; n--) { const k = Math.floor(Math.random() * (n + 1)); [pool[n], pool[k]] = [pool[k], pool[n]]; }
  g.winnerIds = pool.slice(0, g.winners);
  g.ended = true;
  timers.delete(id);
  giveaways.save();
  try {
    const channel = await client.channels.fetch(g.channelId);
    const msg = await channel.messages.fetch(g.messageId);
    await msg.edit({ components: [renderGiveaway(g)], flags: V2, allowedMentions: NO_PINGS });
    const list = g.winnerIds.map(u => `<@${u}>`).join(', ');
    await channel.send({
      components: [card({
        tag: 'Giveaway ended',
        title: g.winnerIds.length ? '🎉 We have a winner' : 'No winner',
        body: g.winnerIds.length ? `Congrats ${list}, you won **${g.prize}**.` : `Nobody entered the giveaway for **${g.prize}**.`,
        rows: [[{ label: 'Jump to giveaway', url: msg.url }]],
      })],
      flags: V2,
      allowedMentions: { users: g.winnerIds },
    });
  } catch (err) { console.error('Giveaway end error:', err); }
}

// ============================================================
//  Presence
// ============================================================

let statusIndex = 0;
const rotatePresence = () => {
  const n = client.guilds.cache.size;
  const list = [
    { type: ActivityType.Playing, name: `/check | ${n} servers` },
    { type: ActivityType.Watching, name: 'Roblox updates | /roblox-version' },
    { type: ActivityType.Listening, name: '/help' },
  ];
  client.user.setActivity(list[statusIndex++ % list.length]);
};

client.once(Events.ClientReady, (c) => {
  console.log(`Online as ${c.user.tag} | ${c.guilds.cache.size} servers`);
  rotatePresence();
  setInterval(rotatePresence, 30000);
  for (const id of Object.keys(giveaways.data)) schedule(id);
  for (const id of Object.keys(polls.data)) schedulePoll(id);
  // Registers the slash commands with Discord on every boot, so pushing to GitHub is enough.
  try { require('./deploy'); } catch (e) { console.error('Command registration failed:', e.message); }
  watchers.start();
});

// ============================================================
//  Commands
// ============================================================

const commands = {
  // ===== Utility =====
  async ping(i) {
    const t0 = Date.now();
    await i.deferReply();
    const rt = Date.now() - t0;
    const gw = Math.round(client.ws.ping);
    return send(i, card({
      tag: 'Utility',
      title: '🏓 Pong',
      fields: [
        ['Round trip', `${latencyIcon(rt)} ${code(`${rt}ms`)}`],
        ['Gateway', `${latencyIcon(gw)} ${code(`${gw}ms`)}`],
      ],
    }));
  },

  async server(i) {
    const g = i.guild;
    const owner = await g.fetchOwner().catch(() => null);
    const ch = g.channels.cache;
    return send(i, card({
      tag: 'Server info',
      title: g.name,
      thumb: g.iconURL({ size: 256 }) ?? undefined,
      image: g.bannerURL({ size: 1024 }) ?? undefined,
      body: g.description ?? undefined,
      fields: [
        ['Owner', owner ? `${owner.user}` : `<@${g.ownerId}>`],
        ['Created', `${ts(g.createdTimestamp, 'D')} (${ts(g.createdTimestamp)})`],
        ['Members', code(g.memberCount)],
        ['Roles', code(g.roles.cache.size - 1)],
        ['Channels', `${code(ch.filter(c => c.isTextBased() && !c.isThread() && !c.isVoiceBased()).size)} text · ${code(ch.filter(c => c.isVoiceBased()).size)} voice`],
        ['Emojis', code(g.emojis.cache.size)],
        ['Boosts', `${code(g.premiumSubscriptionCount ?? 0)} (tier ${g.premiumTier})`],
      ],
      footer: `ID: ${g.id}`,
    }));
  },

  async userinfo(i) {
    const user = i.options.getUser('target') ?? i.user;
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    const roles = member
      ? member.roles.cache.filter(r => r.id !== i.guild.id).sort((a, b) => b.position - a.position).map(r => `${r}`)
      : [];
    const shown = roles.slice(0, 15).join(' ') + (roles.length > 15 ? ` +${roles.length - 15} more` : '');
    const timedOut = member?.communicationDisabledUntilTimestamp > Date.now();
    return send(i, card({
      tag: 'User info',
      title: user.displayName ?? user.username,
      thumb: (member ?? user).displayAvatarURL({ size: 256 }),
      body: `${user}  ${code(user.username)}${user.bot ? '  ' + code('BOT') : ''}${member?.permissions.has(PermissionFlagsBits.Administrator) ? '  ' + code('ADMIN') : ''}`,
      fields: [
        ['Account created', `${ts(user.createdTimestamp, 'D')} (${ts(user.createdTimestamp)})`],
        ['Joined server', member?.joinedTimestamp ? `${ts(member.joinedTimestamp, 'D')} (${ts(member.joinedTimestamp)})` : 'Not in this server'],
        ...(member?.premiumSinceTimestamp ? [['Boosting since', ts(member.premiumSinceTimestamp, 'D')]] : []),
        ...(timedOut ? [['Timed out until', ts(member.communicationDisabledUntilTimestamp)]] : []),
        ...(member ? [['Top role', `${member.roles.highest}`]] : []),
        [`Roles (${roles.length})`, shown || 'None'],
      ],
      rows: [[{ label: 'Avatar', url: user.displayAvatarURL({ size: 1024 }) }]],
      footer: `ID: ${user.id}`,
    }));
  },

  async avatar(i) {
    const user = i.options.getUser('user') ?? i.user;
    const u = (extension) => user.displayAvatarURL({ size: 1024, extension });
    return send(i, card({
      tag: 'Avatar',
      title: `${user.username}'s avatar`,
      image: u('png'),
      buttons: [{ label: 'PNG', url: u('png') }, { label: 'JPG', url: u('jpg') }, { label: 'WEBP', url: u('webp') }],
    }));
  },

  async botinfo(i) { return send(i, buildBotInfo()); },

  async uptime(i) {
    return send(i, card({
      tag: 'Utility',
      title: '⏱️ Uptime',
      fields: [
        ['Running for', code(fmtDuration(Date.now() - startTime))],
        ['Online since', ts(startTime, 'F')],
      ],
    }));
  },

  async help(i) { return send(i, buildHelp('overview'), { ephemeral: true }); },

  async status(i) { return send(i, buildStatus()); },

  // ===== Roblox / WEAO =====
  async 'roblox-version'(i) {
    await i.deferReply();
    try { return send(i, await buildRobloxVersion()); } catch (e) { return fail(i, e.message); }
  },

  async check(i) {
    await i.deferReply();
    try { return send(i, await buildCheck(i.options.getString('exploit'))); } catch (e) { return fail(i, e.message); }
  },

  async exploits(i) {
    await i.deferReply();
    try { return send(i, await buildExploits(i.options.getString('platform') ?? 'all')); } catch (e) { return fail(i, e.message); }
  },

  // ===== Community =====
  async poll(i) {
    const question = i.options.getString('question');
    const channel = i.options.getChannel('channel') ?? i.channel;
    const ms = parseDuration(i.options.getString('duration'));
    const opts = [1, 2, 3, 4, 5].map(n => i.options.getString(`option${n}`)).filter(Boolean);
    if (opts.length === 1) return fail(i, 'Give at least two options, or none for a Yes / No poll.');
    if (i.options.getString('duration') == null) return fail(i, "Discord doesn't have the new `duration` option yet. Run `node deploy.js`, then refresh Discord with Ctrl+R.");
    if (ms === null || ms < 10000) return fail(i, 'Duration must be at least 10 seconds. Try `30m`, `2h` or `1d`.');
    if (ms > 30 * 864e5) return fail(i, 'Polls can run for 30 days at most.');
    if (!channel?.isTextBased()) return fail(i, 'Pick a text channel.');

    const p = {
      id: newId(), guildId: i.guild.id, channelId: channel.id, messageId: null,
      question, options: opts.length ? opts : ['Yes', 'No'], votes: {},
      authorId: i.user.id, authorName: i.user.username, ended: false,
      createdAt: Date.now(), endsAt: Date.now() + ms,
    };
    let msg;
    try {
      msg = await channel.send({ components: [renderPoll(p)], flags: V2, allowedMentions: NO_PINGS });
    } catch { return fail(i, 'I cannot send messages in that channel.'); }
    p.messageId = msg.id;
    polls.data[p.id] = p;
    polls.save();
    schedulePoll(p.id);
    return send(i, card({
      tag: 'Poll', title: 'Poll started',
      body: `Running in ${channel}. Ends ${ts(p.endsAt)}. Results get posted automatically.`,
      buttons: [{ label: 'Jump to poll', url: msg.url }],
    }), { ephemeral: true });
  },

  async giveaway(i) {
    const channel = i.options.getChannel('channel');
    const prize = i.options.getString('prize');
    const ms = parseDuration(i.options.getString('duration'));
    const winners = Math.max(1, i.options.getInteger('winners') ?? 1);
    if (ms === null || ms < 5000) return fail(i, 'Duration must be at least 5 seconds. Try `30s`, `10m`, `2h` or `1d`.');
    if (ms > 30 * 864e5) return fail(i, 'Giveaways can run for 30 days at most.');
    if (!channel.isTextBased()) return fail(i, 'Pick a text channel.');

    const g = {
      id: newId(), guildId: i.guild.id, channelId: channel.id, messageId: null, prize, winners,
      endsAt: Date.now() + ms, hostId: i.user.id, entries: [], ended: false,
    };
    let msg;
    try {
      msg = await channel.send({ components: [renderGiveaway(g)], flags: V2, allowedMentions: NO_PINGS });
    } catch { return fail(i, 'I cannot send messages in that channel.'); }
    g.messageId = msg.id;
    giveaways.data[g.id] = g;
    giveaways.save();
    schedule(g.id);
    return send(i, card({
      tag: 'Giveaway', title: 'Giveaway started',
      body: `Running in ${channel}. Ends ${ts(g.endsAt)}.`,
      buttons: [{ label: 'Jump to giveaway', url: msg.url }],
    }), { ephemeral: true });
  },

  // ===== Moderation =====
  async warn(i) {
    const user = i.options.getUser('user');
    const reason = i.options.getString('reason');
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    const problem = await modGuard(i, member, { action: 'warn' });
    if (problem) return fail(i, problem);

    const key = warnKey(i.guild.id, user.id);
    (warnings.data[key] ??= []).push({ reason, by: i.user.tag, byId: i.user.id, at: Date.now() });
    warnings.save();
    await notify(user, i.guild, 'You received a warning', [['Reason', reason], ['Total warnings', code(warnings.data[key].length)]]);
    return send(i, card({
      tag: 'Moderation',
      title: '⚠️ User warned',
      thumb: user.displayAvatarURL({ size: 128 }),
      fields: [['User', `${user}`], ['Reason', reason], ['Total warnings', code(warnings.data[key].length)], ['By', `${i.user}`]],
      buttons: [{ label: 'View history', id: `wp:${user.id}:0:${i.user.id}`, emoji: '📜' }],
    }));
  },

  async warnings(i) {
    const user = i.options.getUser('user');
    return send(i, buildWarnings(i.guild.id, user, i.user.id, 0));
  },

  async clearwarnings(i) {
    const user = i.options.getUser('user');
    const key = warnKey(i.guild.id, user.id);
    const count = warnings.data[key]?.length ?? 0;
    if (!count) return fail(i, `${user.username} has no warnings to clear.`);
    if (!(await confirm(i, { title: `Clear ${count} warning${count === 1 ? '' : 's'}?`, body: `This wipes the whole record for ${user}.`, label: 'Clear them' }))) return;
    delete warnings.data[key];
    warnings.save();
    return send(i, card({
      tag: 'Moderation', title: '🧹 Warnings cleared',
      fields: [['User', `${user}`], ['Removed', code(count)], ['By', `${i.user}`]],
    }));
  },

  async purge(i) {
    const amount = i.options.getInteger('amount');
    const target = i.options.getUser('user');
    if (amount < 1 || amount > 100) return fail(i, 'Amount must be between 1 and 100.');
    await i.deferReply({ flags: EPHEMERAL });
    try {
      let deleted;
      if (target) {
        const batch = await i.channel.messages.fetch({ limit: 100 });
        const picked = [...batch.filter(m => m.author.id === target.id).values()].slice(0, amount);
        deleted = await i.channel.bulkDelete(picked, true);
      } else {
        deleted = await i.channel.bulkDelete(amount, true);
      }
      return send(i, card({
        tag: 'Moderation', title: '🗑️ Purge complete',
        fields: [['Deleted', code(deleted.size)], ['Requested', code(amount)], ...(target ? [['Filtered to', `${target}`]] : [])],
        footer: "Messages older than 14 days can't be bulk deleted" + (target ? ' · only the latest 100 messages are scanned' : ''),
      }));
    } catch { return fail(i, 'Could not delete messages here. I need Manage Messages, View Channel and Read Message History in this channel.'); }
  },

  async ban(i) {
    const user = i.options.getUser('user');
    const reason = i.options.getString('reason') ?? 'No reason provided';
    const days = i.options.getInteger('delete_days') ?? 0;
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    if (member) {
      const problem = await modGuard(i, member, { action: 'ban' });
      if (problem) return fail(i, problem);
    }
    if (!(await confirm(i, { title: `Ban ${user.username}?`, body: `Reason: ${reason}${days ? `\nTheir last ${days} day(s) of messages will be deleted.` : ''}`, label: 'Ban' }))) return;
    try {
      if (member) await notify(user, i.guild, 'You were banned', [['Reason', reason]]);
      await i.guild.members.ban(user, { reason: `${reason} | by ${i.user.tag}`, deleteMessageSeconds: days * 86400 });
      return send(i, card({
        tag: 'Moderation', title: '🔨 User banned',
        thumb: user.displayAvatarURL({ size: 128 }),
        fields: [['User', `${user.tag}`], ['Reason', reason], ...(days ? [['Messages deleted', `${code(days)} day(s)`]] : []), ['By', `${i.user}`]],
      }));
    } catch { return fail(i, 'Could not ban that user.'); }
  },

  async unban(i) {
    const id = i.options.getString('userid').trim();
    if (!/^\d{15,22}$/.test(id)) return fail(i, 'That is not a valid user ID.');
    try {
      await i.guild.members.unban(id);
      return send(i, card({
        tag: 'Moderation', title: '🔓 User unbanned',
        fields: [['User ID', code(id)], ['By', `${i.user}`]],
      }));
    } catch { return fail(i, 'That user is not banned, or I cannot unban them.'); }
  },

  async kick(i) {
    const member = i.options.getMember('user');
    const reason = i.options.getString('reason') ?? 'No reason provided';
    const problem = await modGuard(i, member, { action: 'kick' });
    if (problem) return fail(i, problem);
    try {
      await notify(member.user, i.guild, 'You were kicked', [['Reason', reason]]);
      await member.kick(`${reason} | by ${i.user.tag}`);
      return send(i, card({
        tag: 'Moderation', title: '👢 User kicked',
        thumb: member.user.displayAvatarURL({ size: 128 }),
        fields: [['User', `${member.user.tag}`], ['Reason', reason], ['By', `${i.user}`]],
      }));
    } catch { return fail(i, 'Could not kick that user.'); }
  },

  async timeout(i) {
    const member = i.options.getMember('user');
    const ms = parseDuration(i.options.getString('duration'));
    const reason = i.options.getString('reason') ?? 'No reason provided';
    if (ms === null || ms < 1000 || ms > 2419200000) return fail(i, 'Duration must be between 1 second and 28 days. Try `10m`, `2h` or `1d`.');
    const problem = await modGuard(i, member, { action: 'timeout' });
    if (problem) return fail(i, problem);
    try {
      await member.timeout(ms, `${reason} | by ${i.user.tag}`);
      await notify(member.user, i.guild, 'You were timed out', [['Reason', reason], ['Ends', ts(Date.now() + ms)]]);
      return send(i, card({
        tag: 'Moderation', title: '🔇 User timed out',
        thumb: member.user.displayAvatarURL({ size: 128 }),
        fields: [
          ['User', `${member.user}`], ['Duration', code(fmtDuration(ms))], ['Ends', ts(Date.now() + ms)],
          ['Reason', reason], ['By', `${i.user}`],
        ],
      }));
    } catch { return fail(i, 'Could not timeout that user.'); }
  },

  async ghost(i) {
    const member = i.options.getMember('user');
    const problem = await modGuard(i, member, { action: 'ghost' });
    if (problem) return fail(i, problem);
    const removable = member.roles.cache.filter(r => r.id !== i.guild.id && r.editable);
    if (!removable.size) return fail(i, 'There are no roles I can remove from that user.');
    if (!(await confirm(i, { title: `Ghost ${member.user.username}?`, body: `This removes ${removable.size} role(s) from ${member}.`, label: 'Ghost them' }))) return;
    try {
      await member.roles.remove(removable, `Ghosted by ${i.user.tag}`);
      return send(i, card({
        tag: 'Moderation', title: '👻 User ghosted',
        thumb: member.user.displayAvatarURL({ size: 128 }),
        fields: [['User', `${member.user}`], ['Roles removed', code(removable.size)], ['By', `${i.user}`]],
      }));
    } catch { return fail(i, 'Could not remove roles from that user.'); }
  },

  async lock(i) {
    try {
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false });
      return send(i, card({ tag: 'Moderation', title: '🔒 Channel locked', body: `${i.channel} is now locked.`, fields: [['By', `${i.user}`]] }));
    } catch { return fail(i, 'Could not lock this channel.'); }
  },

  async unlock(i) {
    try {
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null });
      return send(i, card({ tag: 'Moderation', title: '🔓 Channel unlocked', body: `${i.channel} is now unlocked.`, fields: [['By', `${i.user}`]] }));
    } catch { return fail(i, 'Could not unlock this channel.'); }
  },

  async slowmode(i) {
    const ms = parseDuration(i.options.getString('duration'));
    if (ms === null || ms > 21600000) return fail(i, 'Slowmode must be between 0 and 6 hours. Try `5s`, `2m`, `1h` or `off`.');
    try {
      await i.channel.setRateLimitPerUser(Math.round(ms / 1000));
      return send(i, card({
        tag: 'Moderation', title: '🐌 Slowmode',
        body: ms === 0 ? `Slowmode disabled in ${i.channel}.` : `Set to ${code(fmtDuration(ms))} in ${i.channel}.`,
        fields: [['By', `${i.user}`]],
      }));
    } catch { return fail(i, 'Could not set slowmode here.'); }
  },

  async announce(i) {
    const message = i.options.getString('message');
    const title = i.options.getString('title') ?? 'Announcement';
    const channel = i.options.getChannel('channel') ?? i.channel;
    try {
      await channel.send({
        components: [card({ tag: 'Announcement', title, body: message, footer: `Posted by ${i.user.username}` })],
        flags: V2,
        allowedMentions: NO_PINGS,
      });
      return send(i, card({ tag: 'Announcement', title: 'Sent', body: `Announcement posted in ${channel}.` }), { ephemeral: true });
    } catch { return fail(i, 'Could not send the announcement there.'); }
  },

  async honeypot(i) {
    const channel = i.options.getChannel('channel');
    const working = i.options.getBoolean('working');
    const g = (honeypot.data[i.guild.id] ??= { kicks: 0, channels: {} });
    await i.deferReply({ flags: EPHEMERAL });

    if (!working) {
      if (!(channel.id in g.channels)) return fail(i, `${channel} isn't a honeypot channel.`);
      const warnId = g.channels[channel.id];
      delete g.channels[channel.id];
      honeypot.save();
      if (warnId) await channel.messages.delete(warnId).catch(() => {});
      return send(i, card({
        tag: 'Honeypot', title: '🍯 Honeypot disabled',
        fields: [['Channel', `${channel}`], ['Total kicked', code(g.kicks)], ['By', `${i.user}`]],
      }));
    }

    const me = await i.guild.members.fetchMe();
    const perms = channel.permissionsFor(me);
    const missing = [];
    if (!perms?.has(PermissionFlagsBits.ViewChannel)) missing.push('View Channel');
    if (!perms?.has(PermissionFlagsBits.SendMessages)) missing.push('Send Messages');
    if (!perms?.has(PermissionFlagsBits.ManageMessages)) missing.push('Manage Messages');
    if (!me.permissions.has(PermissionFlagsBits.KickMembers)) missing.push('Kick Members');
    if (missing.length) return fail(i, `I'm missing permissions for the honeypot: **${missing.join(', ')}**.`);

    // Replace the old warning if this channel was already a honeypot.
    const oldId = g.channels[channel.id];
    if (oldId) await channel.messages.delete(oldId).catch(() => {});
    let msg;
    try {
      msg = await channel.send({ components: [buildHoneypotWarning(g.kicks)], flags: V2, allowedMentions: NO_PINGS });
    } catch { return fail(i, 'I cannot send messages in that channel.'); }
    g.channels[channel.id] = msg.id;
    honeypot.save();
    return send(i, card({
      tag: 'Honeypot', title: '🍯 Honeypot enabled',
      body: 'Anyone who sends a message in that channel gets a DM and is kicked (not banned) 1-3 seconds later.\nOwner, Administrator, Manage Server, Kick Members and Manage Messages members are exempt, so test with a normal alt account.',
      fields: [['Channel', `${channel}`], ['Total kicked', code(g.kicks)], ['By', `${i.user}`]],
      buttons: [{ label: 'Jump to warning', url: msg.url }],
    }));
  },

  async verification(i) {
    const channel = i.options.getChannel('channel');
    const role = i.options.getRole('role');
    const on = i.options.getBoolean('pause'); // true = verification works
    const v = (verification.data[i.guild.id] ??= { cooldowns: {} });
    await i.deferReply({ flags: EPHEMERAL });

    if (!on) {
      if (!v.enabled) return fail(i, 'Verification is not turned on here.');
      v.enabled = false;
      if (v.messageId && v.channelId) {
        const ch = await i.guild.channels.fetch(v.channelId).catch(() => null);
        await ch?.messages.delete(v.messageId).catch(() => {});
      }
      v.messageId = null;
      verification.save();
      return send(i, card({ tag: 'Verification', title: 'Verification disabled', body: 'The Verify message was removed and the button no longer works.', fields: [['By', `${i.user}`]] }));
    }

    if (!banner.available()) return fail(i, 'Captcha images need `@napi-rs/canvas`, which is not installed on this host.');
    if (role.managed || role.id === i.guild.id) return fail(i, `${role} can't be handed out (managed or @everyone role).`);
    const me = await i.guild.members.fetchMe();
    if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) return fail(i, 'I need the **Manage Roles** permission.');
    if (role.position >= me.roles.highest.position) return fail(i, `${role} is above my highest role. Move my role above it in Server Settings > Roles.`);
    const perms = channel.permissionsFor(me);
    const missing = [['View Channel', PermissionFlagsBits.ViewChannel], ['Send Messages', PermissionFlagsBits.SendMessages]].filter(([, f]) => !perms?.has(f)).map(([n]) => n);
    if (missing.length) return fail(i, `I'm missing **${missing.join(', ')}** in ${channel}.`);

    if (v.messageId && v.channelId) {
      const old = await i.guild.channels.fetch(v.channelId).catch(() => null);
      await old?.messages.delete(v.messageId).catch(() => {});
    }
    let msg;
    try { msg = await channel.send({ components: [buildVerifyPanel()], flags: V2, allowedMentions: NO_PINGS }); }
    catch { return fail(i, 'I cannot send messages in that channel.'); }
    Object.assign(v, { enabled: true, channelId: channel.id, roleId: role.id, messageId: msg.id });
    verification.save();
    return send(i, card({
      tag: 'Verification', title: 'Verification enabled',
      fields: [['Channel', `${channel}`], ['Role', `${role}`], ['By', `${i.user}`]],
      buttons: [{ label: 'Jump to panel', url: msg.url }],
    }));
  },

  // ===== Compare / ScriptBlox / Welcomer =====
  async compare(i) {
    const a = i.options.getString('exploit1').trim();
    const b = i.options.getString('exploit2').trim();
    if (a.toLowerCase() === b.toLowerCase()) return fail(i, 'Pick two different executors.');
    await i.deferReply();
    try {
      const { c, buf } = await buildCompare(a, b);
      return i.editReply({
        components: [c], files: buf ? [new AttachmentBuilder(buf, { name: 'compare.png' })] : [],
        flags: V2, allowedMentions: NO_PINGS,
      });
    } catch (e) { return fail(i, e.message); }
  },

  async 'script-search'(i) {
    const q = i.options.getString('game').trim();
    const opts = { strict: 'false' };
    const sort = i.options.getString('sort');
    if (sort) opts.sortBy = sort;
    if (i.options.getBoolean('no_key')) opts.key = '0';
    if (i.options.getBoolean('verified')) opts.verified = '1';
    await i.deferReply();
    let items;
    try { items = await sbSearch(q, opts); } catch (e) { return fail(i, e.message); }
    if (!items.length) return fail(i, `No scripts found for **${clip(q, 80)}**. Try a shorter or different name.`);
    const sid = newId();
    const s = { userId: i.user.id, query: q, items, i: 0, expires: Date.now() + SS_TTL };
    ssSessions.set(sid, s);
    return send(i, buildScriptCard(sid, s));
  },

  async welcomer(i) {
    const channel = i.options.getChannel('channel');
    const off = i.options.getBoolean('off');
    const cfg = welcomeCfg.data[i.guild.id];

    if (off) {
      if (!cfg) return fail(i, 'The welcomer is not turned on here.');
      delete welcomeCfg.data[i.guild.id];
      welcomeCfg.save();
      return send(i, card({ tag: 'Welcome', title: 'Welcomer turned off', body: 'New members will no longer get a welcome message.' }), { ephemeral: true });
    }
    if (!channel) {
      return send(i, card({
        tag: 'Welcome', title: 'Welcomer',
        body: 'Pick a channel to greet every new member with a card and a welcome image.',
        fields: [['Channel', cfg?.channelId ? `<#${cfg.channelId}>` : '`not set`']],
        footer: 'Example: /welcomer channel:#welcome',
      }), { ephemeral: true });
    }

    await i.deferReply({ flags: EPHEMERAL });
    const me = await i.guild.members.fetchMe();
    const perms = channel.permissionsFor(me);
    const missing = [['View Channel', PermissionFlagsBits.ViewChannel], ['Send Messages', PermissionFlagsBits.SendMessages], ['Attach Files', PermissionFlagsBits.AttachFiles]]
      .filter(([, f]) => !perms?.has(f)).map(([n]) => n);
    if (missing.length) return fail(i, `I'm missing **${missing.join(', ')}** in ${channel}.`);
    try { await sendWelcome(channel, i.guild, i.user, { ping: false }); }
    catch { return fail(i, `I could not post in ${channel}. Nothing was saved.`); }
    welcomeCfg.data[i.guild.id] = { channelId: channel.id };
    welcomeCfg.save();
    return send(i, card({
      tag: 'Welcome', title: 'Welcomer is live',
      body: `New members will be welcomed in ${channel}. I posted a preview with your profile so you can see how it looks.`,
      fields: [['Channel', `${channel}`], ['By', `${i.user}`]],
    }));
  },

  // ===== Animals =====
  async cat(i) { await i.deferReply(); try { return send(i, await buildAnimal('cat')); } catch (e) { return fail(i, e.message); } },
  async dog(i) { await i.deferReply(); try { return send(i, await buildAnimal('dog')); } catch (e) { return fail(i, e.message); } },
  async rat(i) { await i.deferReply(); try { return send(i, await buildAnimal('rat')); } catch (e) { return fail(i, e.message); } },
};

// Roblox / exploit watchers (their own file: watchers.js + banner.js)
const watchers = require('./watchers')({
  client, card, send, fail, store, code, ts, clip, bar,
  V2, EPHEMERAL, NO_PINGS, UA, PermissionFlagsBits, ButtonStyle, AttachmentBuilder, TextDisplayBuilder,
});
Object.assign(commands, watchers.commands);

// ============================================================
//  Honeypot
// ============================================================

function buildHoneypotWarning(kicks) {
  return card({
    tag: 'Honeypot',
    body: [
      '# ⚠️ WARNING',
      'This channel is to catch people that are infected with the **MrBeast Exit Scams / Check my Bi0** and other Exit Scams.',
      '**If you send a message, you will automatically get kicked.**',
      "Don't joke around and send a useless message unless you want to get kicked for no reason.",
      '**This is not a joke.**',
    ].join('\n\n'),
    footer: `Accounts kicked so far: ${kicks}`,
  });
}

const honeypotBusy = new Set(); // users already being handled, so a burst of triggers kicks once
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function isHoneypotStaff(member) {
  return member.id === member.guild.ownerId
    || [PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.KickMembers, PermissionFlagsBits.ManageMessages]
      .some(p => member.permissions.has(p));
}

// Kicks one member caught by the trap. `delayMs` waits first so it looks like the bot "noticed".
async function honeypotCatch(guild, member, channelId, via, delayMs = 0) {
  const g = honeypot.data[guild.id];
  if (!g || !(channelId in g.channels)) return;
  if (isHoneypotStaff(member)) { console.log(`Honeypot: ignored ${member.user.tag} (staff/owner) via ${via}`); return; }
  if (honeypotBusy.has(member.id)) return;
  honeypotBusy.add(member.id);
  try {
    if (delayMs) await sleep(delayMs);
    if (!member.kickable) { console.error(`Honeypot: cannot kick ${member.user.tag} in ${guild.name} (my role must be above theirs).`); return; }
    await notify(member.user, guild, 'Dont get ratted again.', [['Why', 'You sent a message in the honeypot channel']]);
    await member.kick(`Honeypot: ${via} in channel ${channelId}`);
    g.kicks = (g.kicks ?? 0) + 1;
    honeypot.save();
    const ch = guild.channels.cache.get(channelId);
    const warnId = g.channels[channelId];
    if (ch && warnId) {
      await ch.messages.edit(warnId, { components: [buildHoneypotWarning(g.kicks)], flags: V2, allowedMentions: NO_PINGS }).catch(() => {});
    }
    console.log(`Honeypot: kicked ${member.user.tag} (${via}) in ${guild.name}`);
  } catch (e) { console.error('Honeypot kick failed:', e.message); }
  finally { setTimeout(() => honeypotBusy.delete(member.id), 15000); }
}

// Any message in a honeypot channel gets the sender kicked.
client.on(Events.MessageCreate, async (m) => {
  try {
    if (!m.inGuild() || m.author.bot || m.webhookId || m.system) return;
    const g = honeypot.data[m.guildId];
    if (!g || !(m.channelId in g.channels)) return;
    const member = m.member ?? await m.guild.members.fetch(m.author.id).catch(() => null);
    if (!member || isHoneypotStaff(member)) return;
    m.delete().catch(() => {});
    await honeypotCatch(m.guild, member, m.channelId, 'message', 1000 + Math.floor(Math.random() * 2000));
  } catch (e) { console.error('Honeypot message error:', e.message); }
});

// ============================================================
//  Verification (captcha in DMs)
// ============================================================

const VF_TRIES = 3;
const VF_COOLDOWN_MS = 2 * 60 * 1000;
const VF_SESSION_MS = 10 * 60 * 1000;
const vfSessions = new Map(); // sessionId -> { guildId, userId, code, tries, expires }
const vfByUser = new Map();   // `${guildId}:${userId}` -> sessionId

function buildVerifyPanel() {
  return card({
    tag: 'Verification',
    title: 'Verification Required',
    body: [
      'Hello! This Server uses verification. Please Verify using the captchas! you have 3 tries.',
      'If you fail them 3 tries, you will have to wait 2 mins and try again.',
      'if you succeeded, you can continue on this server! Thanks!',
    ].join('\n'),
    rows: [[{ label: 'Verify', emoji: '✅', id: 'vf:go', style: ButtonStyle.Success }]],
  });
}

function dropSession(sid) {
  const s = vfSessions.get(sid);
  if (!s) return;
  vfSessions.delete(sid);
  const k = `${s.guildId}:${s.userId}`;
  if (vfByUser.get(k) === sid) vfByUser.delete(k);
}

setInterval(() => { const now = Date.now(); for (const [sid, s] of vfSessions) if (s.expires <= now) dropSession(sid); }, 60000).unref();

async function vfStart(i) {
  const v = verification.data[i.guildId];
  if (!v?.enabled) return fail(i, 'Verification is turned off right now.');
  const role = await i.guild.roles.fetch(v.roleId).catch(() => null);
  if (!role) return fail(i, 'The verification role no longer exists. Ask an admin to run /verification again.');
  const member = i.member ?? await i.guild.members.fetch(i.user.id).catch(() => null);
  if (member?.roles.cache.has(role.id)) return fail(i, 'You are already verified.');

  const until = v.cooldowns?.[i.user.id] ?? 0;
  if (until > Date.now()) return fail(i, `Too many failed tries. You can try again ${ts(until)}.`);
  if (until) { delete v.cooldowns[i.user.id]; verification.save(); }

  await i.deferReply({ flags: EPHEMERAL });
  const code = banner.captchaText(5);
  const img = await banner.captcha(code);
  if (!img) return fail(i, 'Could not generate a captcha right now.');

  dropSession(vfByUser.get(`${i.guildId}:${i.user.id}`));
  const sid = newId();
  try {
    await i.user.send({
      components: [card({
        tag: 'Verification',
        title: `Verify for ${i.guild.name}`,
        image: 'attachment://captcha.png',
        body: `Type the characters in the image (not case sensitive).\nYou have **${VF_TRIES} tries**.`,
        rows: [[{ label: 'Enter code', emoji: '⌨️', id: `vf:ans:${sid}`, style: ButtonStyle.Primary }]],
        footer: 'This captcha expires in 10 minutes',
      })],
      files: [new AttachmentBuilder(img, { name: 'captcha.png' })],
      flags: V2,
    });
  } catch {
    return fail(i, 'I could not DM you. Enable DMs from server members (Privacy Settings) and press Verify again.');
  }
  vfSessions.set(sid, { guildId: i.guildId, userId: i.user.id, code, tries: VF_TRIES, expires: Date.now() + VF_SESSION_MS });
  vfByUser.set(`${i.guildId}:${i.user.id}`, sid);
  return send(i, card({ tag: 'Verification', title: 'Check your DMs', body: 'I sent you a captcha in a direct message.' }), { ephemeral: true });
}

async function vfAsk(i, sid) {
  const s = vfSessions.get(sid);
  if (!s || s.userId !== i.user.id || s.expires <= Date.now()) { dropSession(sid); return fail(i, 'This captcha expired. Press Verify in the server again.'); }
  const modal = new ModalBuilder().setCustomId(`vf:m:${sid}`).setTitle('Captcha').addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('code').setLabel('Characters in the image').setStyle(TextInputStyle.Short).setMinLength(1).setMaxLength(10).setRequired(true),
    ),
  );
  return i.showModal(modal);
}

async function vfSubmit(i, sid) {
  const s = vfSessions.get(sid);
  if (!s || s.userId !== i.user.id || s.expires <= Date.now()) { dropSession(sid); return fail(i, 'This captcha expired. Press Verify in the server again.'); }
  const v = verification.data[s.guildId];
  const guild = client.guilds.cache.get(s.guildId);
  const answer = i.fields.getTextInputValue('code').trim().toUpperCase();

  if (answer === s.code) {
    dropSession(sid);
    try {
      if (!v?.enabled || !guild) throw new Error('disabled');
      const member = await guild.members.fetch(s.userId);
      await member.roles.add(v.roleId, 'Passed captcha verification');
    } catch (e) {
      return i.update({ components: [card({ tag: 'Verification', title: 'Could not give the role', body: 'You passed, but I could not assign the role. Tell a server admin.' })], flags: V2, attachments: [] });
    }
    return i.update({ components: [card({ tag: 'Verification', title: '✅ Verified', body: `Thanks! You're a proven person!\nYou can continue in **${guild.name}**.` })], flags: V2, attachments: [] });
  }

  s.tries--;
  if (s.tries > 0) {
    return send(i, card({ tag: 'Verification', title: 'Wrong code', body: `That's not it. **${s.tries}** ${s.tries === 1 ? 'try' : 'tries'} left. Press **Enter code** to try again.` }), { ephemeral: true });
  }
  dropSession(sid);
  if (v) {
    const until = Date.now() + VF_COOLDOWN_MS;
    (v.cooldowns ??= {})[s.userId] = until;
    verification.save();
    return i.update({ components: [card({ tag: 'Verification', title: 'Verification failed', body: `You used all ${VF_TRIES} tries. Wait 2 minutes, then press Verify in the server again.\nYou can retry ${ts(until)}.` })], flags: V2, attachments: [] });
  }
  return i.update({ components: [card({ tag: 'Verification', title: 'Verification failed', body: 'Verification is no longer active.' })], flags: V2, attachments: [] });
}

// ============================================================
//  Compare (two executors side by side)
// ============================================================

const shortStatus = (d) => (!d.updateStatus ? 'Outdated' : d.detected ? 'Detected' : 'Online');
const statusColor = (d) => (!d.updateStatus ? '#ff6b81' : d.detected ? '#ffd24d' : '#3ddc84');

async function buildCompare(nameA, nameB) {
  const load = async (n) => {
    const d = await weao(`/status/exploits/${encodeURIComponent(n)}`);
    if (!d || d.error) throw new Error(`No data found for **${n}**.`);
    return d;
  };
  const [A, B] = await Promise.all([load(nameA), load(nameB)]);
  const na = String(A.title ?? nameA);
  const nb = String(B.title ?? nameB);

  const num = (v) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const better = (x, y) => (x === null || y === null || x === y ? null : x > y ? 'a' : 'b');
  const flag = (v) => (v === true ? 1 : v === false ? 0 : null);
  const yn = (v) => (v === true ? '✅ Yes' : v === false ? '❌ No' : 'N/A');
  const score = (d) => (d.updateStatus ? (d.detected ? 1 : 2) : 0);
  const trophy = (w, side) => (w === side ? ' 🏆' : '');
  const meter = (v) => (v === null ? '`N/A`' : `${bar(v, 100, 10)} ${code(`${v}%`)}`);

  const info = [
    ['Status', `${statusOf(A).icon} ${shortStatus(A)}`, `${statusOf(B).icon} ${shortStatus(B)}`, better(score(A), score(B))],
    ['Detection', A.detected ? '🟡 Detected' : '🟢 Undetected', B.detected ? '🟡 Detected' : '🟢 Undetected', better(A.detected ? 0 : 1, B.detected ? 0 : 1)],
    ['Pricing', A.free ? 'Free' : 'Paid', B.free ? 'Free' : 'Paid', null],
    ['Platform', A.platform ?? 'N/A', B.platform ?? 'N/A', null],
    ['Version', code(A.version ?? 'N/A'), code(B.version ?? 'N/A'), null],
  ];
  const metrics = [
    ['sUNC', num(A.suncPercentage), num(B.suncPercentage)],
    ['UNC', num(A.uncPercentage), num(B.uncPercentage)],
  ].map(([l, x, y]) => [l, x, y, better(x, y)]);
  const feats = [
    ['Raknet', yn(A.raknet), yn(B.raknet), better(flag(A.raknet), flag(B.raknet))],
    ['Decompiler', yn(A.decompiler), yn(B.decompiler), better(flag(A.decompiler), flag(B.decompiler))],
  ];

  const infoBlock = info.map(([l, x, y, w]) => `**${l}**\n▸ ${na}: ${x}${trophy(w, 'a')}\n▸ ${nb}: ${y}${trophy(w, 'b')}`).join('\n\n');
  const metricBlock = metrics.map(([l, x, y, w]) => `**${l}**\n${na}  ${meter(x)}${trophy(w, 'a')}\n${nb}  ${meter(y)}${trophy(w, 'b')}`).join('\n\n');
  const featBlock = feats.map(([l, x, y, w]) => `**${l}**  ${na}: ${x}${trophy(w, 'a')}  ·  ${nb}: ${y}${trophy(w, 'b')}`).join('\n');

  const all = [...info, ...metrics, ...feats].map(r => r[3]).filter(Boolean);
  const wa = all.filter(w => w === 'a').length;
  const wb = all.filter(w => w === 'b').length;
  const verdict = wa === wb
    ? `🤝 Dead even on the categories that can be compared (${wa} wins each).`
    : `🏆 **${wa > wb ? na : nb}** leads, winning ${Math.max(wa, wb)} of ${wa + wb} categories.`;

  const buf = await banner.versus({
    nameA: na, nameB: nb, statusA: shortStatus(A), statusB: shortStatus(B),
    colorA: statusColor(A), colorB: statusColor(B),
  });
  const link = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
  const buttons = [];
  const sa = link(A.websitelink ?? A.website);
  const sb = link(B.websitelink ?? B.website);
  if (sa) buttons.push({ label: clip(`${na} website`, 60), url: sa });
  if (sb) buttons.push({ label: clip(`${nb} website`, 60), url: sb });
  buttons.push({ label: 'WEAO', url: 'https://weao.xyz' });

  return {
    buf,
    c: card({
      tag: 'Compare', title: `${na} vs ${nb}`, body: verdict,
      image: buf ? 'attachment://compare.png' : undefined,
      blocks: [infoBlock, metricBlock, featBlock],
      buttons, footer: 'Powered by WEAO · use /check for full details on one',
    }),
  };
}

// ============================================================
//  ScriptBlox search (flip through results, copy the script)
// ============================================================

const SB = 'https://scriptblox.com';
const SS_TTL = 15 * 60 * 1000;
const ssSessions = new Map(); // sessionId -> { userId, query, items, i, expires }
setInterval(() => { const now = Date.now(); for (const [k, s] of ssSessions) if (s.expires <= now) ssSessions.delete(k); }, 60000).unref();

const sbImage = (u) => (!u ? null : /^https?:\/\//i.test(u) ? u : `${SB}${String(u).startsWith('/') ? '' : '/'}${u}`);

async function sbGet(pathAndQuery) {
  let res;
  try {
    res = await fetch(`${SB}${pathAndQuery}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DiscordBot)', Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
  } catch { throw new Error('Could not reach ScriptBlox right now.'); }
  if (res.status === 429) throw new Error('ScriptBlox is rate limiting me, try again in a bit.');
  if (!res.ok) throw new Error(`ScriptBlox returned an error (${res.status}).`);
  return res.json().catch(() => null);
}

async function sbSearch(query, opts = {}) {
  const params = new URLSearchParams({ q: query, max: '20', ...opts });
  const j = await sbGet(`/api/script/search?${params}`);
  const list = Array.isArray(j?.result?.scripts) ? j.result.scripts : [];
  // Patched scripts sink to the bottom, everything else keeps ScriptBlox's order.
  return list.filter(s => s?.title && s?.slug).sort((a, b) => Number(!!a.isPatched) - Number(!!b.isPatched));
}

function buildScriptCard(sid, s) {
  const it = s.items[s.i];
  const total = s.items.length;
  const paid = String(it.scriptType ?? '').toLowerCase() === 'paid';
  const tags = [
    it.verified ? '✅ Verified' : null,
    it.key ? '🔑 Key system' : '🔓 No key',
    paid ? '💸 Paid' : '🆓 Free',
    it.isUniversal ? '🌍 Universal' : null,
    it.isPatched ? '⚠️ Patched' : null,
  ].filter(Boolean).join('  ·  ');
  const updated = Date.parse(it.updatedAt ?? it.createdAt ?? '');
  const preview = it.script
    ? `**Preview**\n\`\`\`lua\n${clip(String(it.script).replace(/`/g, "'"), 360)}\n\`\`\``
    : null;
  const id = (act) => `ss:${sid}:${act}`;
  const last = total - 1;
  return card({
    tag: 'Scripts',
    title: clip(it.title, 120),
    body: tags,
    image: sbImage(it.image) ?? sbImage(it.game?.imageUrl) ?? undefined,
    blocks: preview ? [preview] : undefined,
    fields: [
      ['Game', it.isUniversal ? 'Universal (any game)' : (it.game?.name ?? 'Unknown')],
      ['Views', code(Number(it.views ?? 0).toLocaleString('en-US'))],
      ...(Number.isFinite(updated) ? [['Updated', ts(updated)]] : []),
    ],
    rows: [
      [
        { label: 'First', emoji: '⏮️', id: id('f'), disabled: s.i === 0 },
        { label: 'Prev', emoji: '◀️', id: id('p'), disabled: s.i === 0 },
        { label: `${s.i + 1} / ${total}`, id: 'noop', disabled: true },
        { label: 'Next', emoji: '▶️', id: id('n'), disabled: s.i >= last },
        { label: 'Last', emoji: '⏭️', id: id('l'), disabled: s.i >= last },
      ],
      [
        { label: 'Copy script', emoji: '📋', id: id('c'), style: ButtonStyle.Success },
        { label: 'View on ScriptBlox', url: `${SB}/script/${encodeURIComponent(it.slug)}` },
      ],
    ],
    footer: `Powered by ScriptBlox.com · results for "${clip(s.query, 40)}"`,
  });
}

async function ssButton(i, sid, act) {
  const s = ssSessions.get(sid);
  if (!s || s.expires <= Date.now()) { ssSessions.delete(sid); return fail(i, 'This search expired. Run /script-search again.'); }
  if (i.user.id !== s.userId) return fail(i, 'Only the person who ran the search can use these buttons. Run /script-search yourself.');
  const it = s.items[s.i];

  if (act === 'c') {
    await i.deferReply({ flags: EPHEMERAL });
    let src = typeof it.script === 'string' ? it.script : null;
    if (!src) {
      try { src = (await sbGet(`/api/script/${encodeURIComponent(it.slug)}`))?.script?.script ?? null; } catch { /* handled below */ }
    }
    if (!src) return fail(i, 'Could not load the script from ScriptBlox. Use the View button instead.');
    if (src.length <= 1850 && !src.includes('```')) return i.editReply({ content: `\`\`\`lua\n${src}\n\`\`\`` });
    return i.editReply({
      content: 'That script is long, so it is attached as a file.',
      files: [new AttachmentBuilder(Buffer.from(src, 'utf8'), { name: `${String(it.slug).slice(0, 60)}.lua` })],
    });
  }

  const last = s.items.length - 1;
  if (act === 'f') s.i = 0;
  else if (act === 'p') s.i = Math.max(0, s.i - 1);
  else if (act === 'n') s.i = Math.min(last, s.i + 1);
  else if (act === 'l') s.i = last;
  else return;
  s.expires = Date.now() + SS_TTL;
  return i.update({ components: [buildScriptCard(sid, s)], flags: V2, allowedMentions: NO_PINGS });
}

// ============================================================
//  Welcomer
// ============================================================

async function sendWelcome(channel, guild, user, { ping = true } = {}) {
  const name = user.displayName ?? user.username;
  const avatar = user.displayAvatarURL({ size: 256, extension: 'png' });
  const buf = await banner.welcome({ userName: name, serverName: guild.name, avatarUrl: avatar, count: guild.memberCount });
  const c = card({
    tag: 'Welcome',
    title: clip(`Welcome to ${guild.name}, ${name}`, 150),
    body: `Hey ${user}, glad you're here. You are member **#${guild.memberCount}**.`,
    image: buf ? 'attachment://welcome.png' : undefined,
    thumb: buf ? undefined : avatar,
    fields: [['Account created', `${ts(user.createdTimestamp, 'D')} (${ts(user.createdTimestamp)})`]],
    footer: `ID: ${user.id}`,
  });
  return channel.send({
    components: [c],
    files: buf ? [new AttachmentBuilder(buf, { name: 'welcome.png' })] : [],
    flags: V2,
    allowedMentions: ping ? { users: [user.id] } : NO_PINGS,
  });
}

client.on(Events.GuildMemberAdd, async (member) => {
  try {
    if (member.user.bot) return;
    const cfg = welcomeCfg.data[member.guild.id];
    if (!cfg?.channelId) return;
    const channel = await member.guild.channels.fetch(cfg.channelId).catch(() => null);
    if (!channel) return;
    await sendWelcome(channel, member.guild, member.user);
  } catch (e) { console.error('Welcomer error:', e.message); }
});

// ============================================================
//  Button router
// ============================================================

async function onButton(i) {
  const [kind, ...a] = i.customId.split(':');

  switch (kind) {
    case 'poll': {
      const p = polls.data[a[1]];
      if (!p) return fail(i, 'That poll is no longer available.');
      if (a[0] === 'end') {
        const allowed = i.user.id === p.authorId || i.memberPermissions?.has(PermissionFlagsBits.ManageMessages);
        if (!allowed) return fail(i, 'Only the poll creator or a moderator can end this poll.');
        await i.deferUpdate();
        // Polls made before timed polls existed don't know where their message lives.
        p.messageId ??= i.message.id;
        p.channelId ??= i.channelId;
        p.guildId ??= i.guildId;
        return endPoll(p.id, { by: i.user.username, channel: i.channel });
      }
      if (p.ended) return fail(i, 'This poll is closed.');
      if (p.endsAt && p.endsAt <= Date.now()) { endPoll(p.id); return fail(i, 'This poll just ended.'); }
      const idx = Number(a[2]);
      if (p.votes[i.user.id] === idx) delete p.votes[i.user.id];
      else p.votes[i.user.id] = idx;
      polls.save();
      return i.update({ components: [renderPoll(p)], flags: V2, allowedMentions: NO_PINGS });
    }

    case 'gw': {
      const g = giveaways.data[a[0]];
      if (!g) return fail(i, 'That giveaway is no longer available.');
      if (g.ended || g.endsAt <= Date.now()) return fail(i, 'This giveaway has already ended.');
      const joined = !g.entries.includes(i.user.id);
      g.entries = joined ? [...g.entries, i.user.id] : g.entries.filter(id => id !== i.user.id);
      giveaways.save();
      await i.update({ components: [renderGiveaway(g)], flags: V2, allowedMentions: NO_PINGS });
      return send(i, card({
        tag: 'Giveaway',
        title: joined ? "You're in" : 'You left',
        body: joined ? `Good luck winning **${g.prize}**.` : `You are no longer entered for **${g.prize}**.`,
      }), { ephemeral: true });
    }

    case 'wp': {
      if (i.user.id !== a[2]) return fail(i, 'Only the person who ran the command can flip pages. Run /warnings yourself.');
      const user = await client.users.fetch(a[0]).catch(() => null);
      if (!user) return fail(i, 'Could not load that user.');
      return i.update({ components: [buildWarnings(i.guildId, user, a[2], Number(a[1]))], flags: V2, allowedMentions: NO_PINGS });
    }

    case 'ss': return ssButton(i, a[0], a[1]);

    case 'vf': {
      if (a[0] === 'go') return i.inGuild() ? vfStart(i) : fail(i, 'Press Verify inside the server.');
      if (a[0] === 'ans') return vfAsk(i, a[1]);
      return;
    }

    case 'help': {
      const cat = HELP[a[0]] ? a[0] : 'overview';
      return i.update({ components: [buildHelp(cat)], flags: V2 });
    }

    case 'r': {
      await i.deferUpdate();
      let c;
      try {
        if (a[0] === 'check') c = await buildCheck(a.slice(1).join(':'));
        else if (a[0] === 'rv') c = await buildRobloxVersion();
        else if (a[0] === 'ex') c = await buildExploits(a[1]);
        else if (a[0] === 'bot') c = buildBotInfo();
        else if (a[0] === 'an' && ANIMALS[a[1]]) c = await buildAnimal(a[1]);
        else return;
      } catch (e) { c = errCard(e.message); }
      return i.editReply({ components: [c], flags: V2, allowedMentions: NO_PINGS });
    }

    default:
      return; // confirm prompts ("c:") are handled by their own collectors
  }
}

// ============================================================
//  Command router
// ============================================================

const DM_SAFE = new Set(['ping', 'botinfo', 'uptime', 'help', 'roblox-version', 'check', 'exploits', 'avatar', 'cat', 'dog', 'rat', 'compare', 'script-search']);

async function onCommand(i) {
  const handler = commands[i.commandName];
  if (!handler) return;
  if (!DM_SAFE.has(i.commandName) && !i.inGuild()) {
    return send(i, card({ tag: 'Error', title: 'Server only', body: 'This command only works in a server.' }), { ephemeral: true });
  }
  await handler(i);
}

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) return await onCommand(interaction);
    if (interaction.isButton()) return await onButton(interaction);
    if (interaction.isModalSubmit() && interaction.customId.startsWith('vf:m:')) return await vfSubmit(interaction, interaction.customId.slice(5));
    if (interaction.isAutocomplete()) return await watchers.autocomplete(interaction);
  } catch (err) {
    console.error(`Interaction failed (${interaction.commandName ?? interaction.customId}):`, err);
    if (interaction.isAutocomplete()) return;
    try { await fail(interaction, 'Something went wrong running that.'); } catch {}
  }
});

process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', e));
process.on('uncaughtException', (e) => console.error('Uncaught exception:', e));

client.login(process.env.TOKEN);