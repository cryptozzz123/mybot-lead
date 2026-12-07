require('dotenv').config();
const { REST, Routes, SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');

const TEXT_CHANNELS = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

const commands = [
  // ----- Utility -----
  new SlashCommandBuilder().setName('help').setDescription('Browse every command by category'),
  new SlashCommandBuilder().setName('ping').setDescription('Check bot latency'),
  new SlashCommandBuilder().setName('server').setDescription('Shows server info'),
  new SlashCommandBuilder()
    .setName('userinfo')
    .setDescription('Shows info about a user')
    .addUserOption(o => o.setName('target').setDescription('User to look up').setRequired(false)),
  new SlashCommandBuilder()
    .setName('avatar')
    .setDescription('Get a user avatar')
    .addUserOption(o => o.setName('user').setDescription('User').setRequired(false)),
  new SlashCommandBuilder().setName('botinfo').setDescription('Shows info about the bot'),
  new SlashCommandBuilder().setName('uptime').setDescription('Shows how long the bot has been running'),
  new SlashCommandBuilder().setName('status').setDescription('Find the status channel for every script'),

  // ----- Roblox -----
  new SlashCommandBuilder().setName('roblox-version').setDescription('Shows current Roblox version hash via WEAO'),
  new SlashCommandBuilder()
    .setName('check')
    .setDescription('Check exploit status via WEAO API')
    .addStringOption(o =>
      o.setName('exploit').setDescription('Select an exploit').setRequired(true)
        .addChoices(
          { name: 'Velocity', value: 'Velocity' },
          { name: 'Madium', value: 'Madium' },
          { name: 'Volt', value: 'Volt' },
          { name: 'Potassium', value: 'Potassium' },
          { name: 'Real', value: 'Real' },
          { name: 'Synapse Z', value: 'Synapse Z' },
          { name: 'SirHurt', value: 'SirHurt' },
          { name: 'Opiumware', value: 'Opiumware' },
          { name: 'MacSploit', value: 'MacSploit' },
          { name: 'Lynx', value: 'Lynx' },
          { name: 'Solara', value: 'Solara' },
          { name: 'Xeno', value: 'Xeno' },
          { name: 'Delta', value: 'Delta' },
          { name: 'Codex', value: 'Codex' },
          { name: 'Vega X', value: 'Vega X' },
          { name: 'Wave', value: 'Wave' },
          { name: 'Volcano', value: 'Volcano' },
          { name: 'Isaeva', value: 'Isaeva' },
          { name: 'Lucid', value: 'Lucid' },
          { name: 'Athena', value: 'Athena' },
        )
    ),
  new SlashCommandBuilder()
    .setName('exploits')
    .setDescription('Status overview of every tracked exploit')
    .addStringOption(o =>
      o.setName('platform').setDescription('Filter by platform').setRequired(false)
        .addChoices(
          { name: 'All', value: 'all' },
          { name: 'Windows', value: 'Windows' },
          { name: 'Android', value: 'Android' },
          { name: 'iOS', value: 'iOS' },
          { name: 'macOS', value: 'macOS' },
        )
    ),

  new SlashCommandBuilder()
    .setName('roblox-channel')
    .setDescription('Auto-post Roblox updates, future builds and rollbacks per platform')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(o => o.setName('windows').setDescription('Channel for Windows updates').addChannelTypes(...TEXT_CHANNELS).setRequired(false))
    .addChannelOption(o => o.setName('macos').setDescription('Channel for macOS updates').addChannelTypes(...TEXT_CHANNELS).setRequired(false))
    .addChannelOption(o => o.setName('ios').setDescription('Channel for iOS updates').addChannelTypes(...TEXT_CHANNELS).setRequired(false))
    .addChannelOption(o => o.setName('android').setDescription('Channel for Android updates').addChannelTypes(...TEXT_CHANNELS).setRequired(false))
    .addBooleanOption(o => o.setName('off').setDescription('Turn off the platforms you picked (or all of them if you pick none)').setRequired(false)),

  new SlashCommandBuilder()
    .setName('exp-update')
    .setDescription('Auto-post executor updates with changelogs')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(o => o.setName('channel').setDescription('Channel for exploit updates').addChannelTypes(...TEXT_CHANNELS).setRequired(false))
    .addRoleOption(o => o.setName('role').setDescription('Role to ping on exploit updates').setRequired(false))
    .addBooleanOption(o => o.setName('off').setDescription('Turn exploit updates off').setRequired(false)),

  new SlashCommandBuilder()
    .setName('changelog')
    .setDescription('Read the changelog of any executor')
    .addStringOption(o => o.setName('exploit').setDescription('Executor name').setRequired(true).setAutocomplete(true))
    .addIntegerOption(o => o.setName('count').setDescription('How many entries to show (1-5)').setMinValue(1).setMaxValue(5).setRequired(false)),

  new SlashCommandBuilder()
    .setName('compare')
    .setDescription('Compare two executors side by side')
    .addStringOption(o => o.setName('exploit1').setDescription('First executor').setRequired(true).setAutocomplete(true))
    .addStringOption(o => o.setName('exploit2').setDescription('Second executor').setRequired(true).setAutocomplete(true)),

  new SlashCommandBuilder()
    .setName('script-search')
    .setDescription('Search ScriptBlox for scripts and flip through the results')
    .addStringOption(o => o.setName('game').setDescription('Game or script name, e.g. Hide and Seek Extreme').setRequired(true).setMaxLength(100))
    .addStringOption(o => o.setName('sort').setDescription('Sort order').setRequired(false)
      .addChoices(
        { name: 'Recently updated', value: 'updatedAt' },
        { name: 'Most viewed', value: 'views' },
        { name: 'Newest', value: 'createdAt' },
        { name: 'Most liked', value: 'likeCount' },
      ))
    .addBooleanOption(o => o.setName('no_key').setDescription('Only scripts without a key system').setRequired(false))
    .addBooleanOption(o => o.setName('verified').setDescription('Only verified scripts').setRequired(false)),

  // ----- Community -----
  new SlashCommandBuilder()
    .setName('poll')
    .setDescription('Create a timed poll with vote buttons')
    .addStringOption(o => o.setName('duration').setDescription('How long it runs, e.g. 30m, 2h, 1d').setRequired(true))
    .addStringOption(o => o.setName('question').setDescription('Poll question').setRequired(true).setMaxLength(200))
    .addChannelOption(o => o.setName('channel').setDescription('Channel to post the poll in (default: this one)').addChannelTypes(...TEXT_CHANNELS).setRequired(false))
    .addStringOption(o => o.setName('option1').setDescription('First option').setRequired(false).setMaxLength(80))
    .addStringOption(o => o.setName('option2').setDescription('Second option').setRequired(false).setMaxLength(80))
    .addStringOption(o => o.setName('option3').setDescription('Third option').setRequired(false).setMaxLength(80))
    .addStringOption(o => o.setName('option4').setDescription('Fourth option').setRequired(false).setMaxLength(80))
    .addStringOption(o => o.setName('option5').setDescription('Fifth option').setRequired(false).setMaxLength(80)),

  new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Start a giveaway with an Enter button')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(o => o.setName('channel').setDescription('Channel to host the giveaway').addChannelTypes(...TEXT_CHANNELS).setRequired(true))
    .addStringOption(o => o.setName('prize').setDescription('What are you giving away?').setRequired(true).setMaxLength(200))
    .addStringOption(o => o.setName('duration').setDescription('How long it runs, e.g. 30m, 2h, 1d').setRequired(true))
    .addIntegerOption(o => o.setName('winners').setDescription('Number of winners').setMinValue(1).setMaxValue(20).setRequired(false)),

  // ----- Moderation -----
  new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Warn a user')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName('user').setDescription('User to warn').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true).setMaxLength(500)),

  new SlashCommandBuilder()
    .setName('warnings')
    .setDescription('View warnings for a user')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName('user').setDescription('User to check').setRequired(true)),

  new SlashCommandBuilder()
    .setName('clearwarnings')
    .setDescription('Clear all warnings for a user')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName('user').setDescription('User to clear').setRequired(true)),

  new SlashCommandBuilder()
    .setName('purge')
    .setDescription('Bulk delete messages')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption(o => o.setName('amount').setDescription('Number of messages (1-100)').setMinValue(1).setMaxValue(100).setRequired(true))
    .addUserOption(o => o.setName('user').setDescription('Only delete messages from this user').setRequired(false)),

  new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Ban a user')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption(o => o.setName('user').setDescription('User to ban').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(false).setMaxLength(500))
    .addIntegerOption(o => o.setName('delete_days').setDescription('Days of their messages to delete (0-7)').setMinValue(0).setMaxValue(7).setRequired(false)),

  new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Unban a user by ID')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addStringOption(o => o.setName('userid').setDescription('User ID to unban').setRequired(true)),

  new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Kick a user')
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption(o => o.setName('user').setDescription('User to kick').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(false).setMaxLength(500)),

  new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Timeout a user')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName('user').setDescription('User to timeout').setRequired(true))
    .addStringOption(o => o.setName('duration').setDescription('e.g. 10m, 2h, 1d (max 28d)').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(false).setMaxLength(500)),

  new SlashCommandBuilder()
    .setName('ghost')
    .setDescription('Remove all roles from a user')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addUserOption(o => o.setName('user').setDescription('User to ghost').setRequired(true)),

  new SlashCommandBuilder()
    .setName('honeypot')
    .setDescription('Trap channel: anyone who sends a message in it gets kicked')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(o => o.setName('channel').setDescription('The honeypot channel').addChannelTypes(...TEXT_CHANNELS).setRequired(true))
    .addBooleanOption(o => o.setName('working').setDescription('true = honeypot active, false = stop it').setRequired(true)),

  new SlashCommandBuilder()
    .setName('welcomer')
    .setDescription('Welcome new members with a card and a welcome image')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(o => o.setName('channel').setDescription('Channel for welcome messages').addChannelTypes(...TEXT_CHANNELS).setRequired(false))
    .addBooleanOption(o => o.setName('off').setDescription('Turn the welcomer off').setRequired(false)),

  new SlashCommandBuilder()
    .setName('verification')
    .setDescription('Captcha verification: members verify in DMs and get a role')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption(o => o.setName('channel').setDescription('Channel where the Verify button gets posted').addChannelTypes(...TEXT_CHANNELS).setRequired(true))
    .addRoleOption(o => o.setName('role').setDescription('Role given after passing the captcha').setRequired(true))
    .addBooleanOption(o => o.setName('pause').setDescription('true = verification works, false = disable it').setRequired(true)),

  new SlashCommandBuilder()
    .setName('lock')
    .setDescription('Lock current channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

  new SlashCommandBuilder()
    .setName('unlock')
    .setDescription('Unlock current channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

  new SlashCommandBuilder()
    .setName('slowmode')
    .setDescription('Set slowmode in current channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addStringOption(o => o.setName('duration').setDescription('e.g. 5s, 2m, 1h, or off (max 6h)').setRequired(true)),

  new SlashCommandBuilder()
    .setName('announce')
    .setDescription('Send an announcement card')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addStringOption(o => o.setName('message').setDescription('Announcement content').setRequired(true).setMaxLength(2000))
    .addStringOption(o => o.setName('title').setDescription('Custom heading').setRequired(false).setMaxLength(100))
    .addChannelOption(o => o.setName('channel').setDescription('Channel to send to').addChannelTypes(...TEXT_CHANNELS).setRequired(false)),

  new SlashCommandBuilder()
    .setName('supported-list')
    .setDescription('Post the supported executor directory in a channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addChannelOption(o => o.setName('channel').setDescription('Where to post the supported list').addChannelTypes(...TEXT_CHANNELS).setRequired(true)),

  new SlashCommandBuilder()
    .setName('update-log')
    .setDescription('Publish a script update in this channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addStringOption(o => o.setName('version').setDescription('Release version, e.g. 2.4.0').setRequired(true).setMaxLength(40))
    .addStringOption(o => o.setName('game').setDescription('Game whose script was updated').setRequired(true).setMaxLength(100))
    .addStringOption(o => o.setName('changelogs').setDescription('What changed — separate entries with | or new lines').setRequired(true).setMaxLength(1800))
    .addStringOption(o => o.setName('fixes').setDescription('Bug fixes — separate entries with | or new lines').setRequired(false).setMaxLength(1000)),

  // ----- Animals -----
  new SlashCommandBuilder().setName('cat').setDescription('Shows a random cat image'),
  new SlashCommandBuilder().setName('dog').setDescription('Shows a random dog image'),
  new SlashCommandBuilder().setName('rat').setDescription('Shows a random rat image'),
].map(cmd => cmd.toJSON());

const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);

(async () => {
  try {
    console.log(`Registering ${commands.length} global slash commands...`);
    await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: commands });
    console.log('Done.');
  } catch (err) {
    console.error(err);
  }
})();
