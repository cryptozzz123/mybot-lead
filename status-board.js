const fs = require('node:fs');
const path = require('node:path');
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, AttachmentBuilder } = require('discord.js');
const { card } = require('./ui');

const SCRIPTS = [
  ['loader', 'Loader'],
  ['has', 'Hide and Seek Extreme'],
  ['tiapt', 'Troll is a pinning tower 2'],
  ['onet', 'One Tap'],
  ['tffa', 'Throw Food For Animals'],
  ['snfa', 'Snipe For Animals'],
];
const STATES = {
  true: { label: 'Working', symbol: '●', summary: 'working' },
  false: { label: 'Down / Not Working', symbol: '×', summary: 'down' },
  soon: { label: 'Coming Soon', symbol: '◌', summary: 'coming soon' },
  main: { label: 'Maintenance / Releasing Soon', symbol: '—', summary: 'maintenance' },
};
const STATUS_BANNER_PATH = path.join(__dirname, 'assets', 'lunyx-status.png');

function buildStatusCommand() {
  const command = new SlashCommandBuilder().setName('status')
    .setDescription('Post the status of all six Lunyx Hub scripts in a channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addChannelOption(o => o.setName('channel').setDescription('Channel to publish the script status board')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true));
  for (const [key, name] of SCRIPTS) {
    command.addStringOption(o => o.setName(key).setDescription(`Status of ${name}`).setRequired(true)
      .addChoices(...Object.entries(STATES).map(([value, state]) => ({ name: `${value} — ${state.label}`, value }))));
  }
  return command;
}

function buildStatus(values, now = Date.now()) {
  const counts = Object.fromEntries(Object.keys(STATES).map(key => [key, 0]));
  const blocks = SCRIPTS.map(([key, name]) => {
    const state = Object.hasOwn(STATES, values?.[key]) ? STATES[values[key]] : null;
    if (!state) throw new Error(`Choose true, false, soon or main for ${name}.`);
    counts[values[key]]++;
    return `**${name}**\n${state.symbol} ${state.label}`;
  });
  const summary = Object.entries(STATES).filter(([key]) => counts[key])
    .map(([key, state]) => `${counts[key]} ${state.summary}`).join(' · ');
  return card({
    tag: 'Lunyx Hub', title: 'Script status', body: summary,
    image: 'attachment://lunyx-status.png', blocks,
    footer: `Updated <t:${Math.floor(now / 1000)}:f>`,
  });
}

function statusBanner() {
  let buffer;
  try { buffer = fs.readFileSync(STATUS_BANNER_PATH); }
  catch { throw new Error('The status banner is missing. Upload assets/lunyx-status.png with the bot and deploy again.'); }
  return new AttachmentBuilder(buffer, { name: 'lunyx-status.png', description: 'Lunyx Hub script status banner' });
}

module.exports = { SCRIPTS, STATES, STATUS_BANNER_PATH, buildStatusCommand, buildStatus, statusBanner };
