const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { card } = require('./ui');
const { SCRIPTS, buildStatus, statusBanner } = require('./status-board');

// Names, notes and destinations supplied by the server owner.
const SUPPORTED_EXECUTORS = [
  { name: 'Real', url: 'https://projectreal.gg/' },
  { name: 'Madium', url: 'https://getmadium.net/' },
  { name: 'Velocity', url: 'https://getvelocity.llc/' },
  { name: 'Lucid', note: 'Some games only', url: 'https://getlucid.gg/' },
  { name: 'Volt', url: 'https://volt.rs/' },
  { name: 'Potassium', url: 'https://potassium.pro/' },
  { name: 'Synapse Z', url: 'https://z.synapse.do/' },
  { name: 'Wave', url: 'https://getwave.gg/' },
  { name: 'Lynx', note: 'Best', url: 'https://getlynx.gg/' },
  { name: 'Delta', url: 'https://deltaexploits.gg/' },
];

function supportedListCard() {
  const buttons = SUPPORTED_EXECUTORS.map(e => ({ label: `${e.name}${e.note ? ` · ${e.note}` : ''}`, url: e.url }));
  const rows = [];
  for (let n = 0; n < buttons.length; n += 2) rows.push(buttons.slice(n, n + 2));
  return card({
    tag: 'Compatibility', title: 'Supported Executors',
    body: 'Choose an executor to open its website.', rows,
  });
}

function releaseNotes(input, label) {
  const lines = String(input ?? '').replace(/\\n/g, '\n').split(/\r?\n|\|/)
    .map(line => line.trim().replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, '').trim()).filter(Boolean);
  if (!lines.length) throw new Error(`Add at least one entry to ${label}.`);
  if (lines.length > 25) throw new Error(`Keep ${label} to 25 entries or fewer. Combine related changes and try again.`);
  return lines.map(line => `- ${line}`).join('\n');
}

function updateLogCard({ version, game, changelogs, fixes, author, now = Date.now() }) {
  version = version.trim(); game = game.trim();
  if (!version || !game) throw new Error('Version and game cannot be blank.');
  const label = /^\d/.test(version) ? `v${version}` : version;
  const blocks = [`**What’s new**\n${releaseNotes(changelogs, 'changelogs')}`];
  if (fixes != null) blocks.push(`**Fixes**\n${releaseNotes(fixes, 'fixes')}`);
  return card({
    tag: 'Script update', title: game,
    body: `**${label}** · <t:${Math.floor(now / 1000)}:D>`,
    blocks, footer: `Released by ${author}`,
  });
}

function createPublishingCommands({ send, fail, V2, EPHEMERAL, NO_PINGS }) {
  async function publish(i, channel, build, { withBanner = false } = {}) {
    if (!i.inGuild()) return fail(i, 'This command only works in a server.');
    if (!i.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) return fail(i, 'You need **Manage Messages** to publish server posts.');
    await i.deferReply({ flags: EPHEMERAL });
    if (!channel || channel.guildId !== i.guildId || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
      return fail(i, 'Choose a text or announcement channel in this server.');
    }
    const me = await i.guild.members.fetchMe();
    const permissions = channel.permissionsFor(me);
    const required = [[PermissionFlagsBits.ViewChannel, 'View Channel'], [PermissionFlagsBits.SendMessages, 'Send Messages']];
    if (withBanner) required.push([PermissionFlagsBits.AttachFiles, 'Attach Files']);
    const missing = required
      .filter(([flag]) => !permissions?.has(flag)).map(([, name]) => name);
    if (missing.length) return fail(i, `I need **${missing.join(' and ')}** in ${channel}.`);
    let post, files;
    try { post = build(); files = withBanner ? [statusBanner()] : []; }
    catch (error) { return fail(i, error.message); }
    let message;
    try { message = await channel.send({ components: [post], files, flags: V2, allowedMentions: NO_PINGS }); }
    catch { return fail(i, `I couldn’t post in ${channel}. Check my channel permissions and try again.`); }
    return send(i, card({ title: 'Posted', body: `Sent to ${channel}.`, buttons: [{ label: 'View post', url: message.url }] }), { ephemeral: true });
  }
  return {
    async status(i) {
      return publish(i, i.options.getChannel('channel'), () => buildStatus(
        Object.fromEntries(SCRIPTS.map(([key]) => [key, i.options.getString(key)])),
      ), { withBanner: true });
    },
    async 'supported-list'(i) { return publish(i, i.options.getChannel('channel'), supportedListCard); },
    async 'update-log'(i) {
      return publish(i, i.channel, () => updateLogCard({
        version: i.options.getString('version'), game: i.options.getString('game'),
        changelogs: i.options.getString('changelogs'), fixes: i.options.getString('fixes'), author: i.user.username,
      }));
    },
  };
}

module.exports = { createPublishingCommands, supportedListCard, updateLogCard, SUPPORTED_EXECUTORS };
