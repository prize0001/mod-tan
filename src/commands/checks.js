import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { getAdDeletionStats } from '../store/ad-deletions.js';
import { getBumpStats } from '../store/bumps.js';
import { hasStaffHubRole } from '../utils/command-role-access.js';
import { createResponseEmbed } from '../utils/response-embed.js';

const prefix = process.env.BOT_PREFIX ?? '=';
const staffHubGuildId = '884251376157339718';
const staffRoleId = '884251376232841257';
const trackedStatsServers = [
  { id: '852771975730298880', name: 'AYS' },
  { id: '771235990664118272', name: 'AYC' },
];
const membersPerEmbed = 20;

async function buildChecksEmbeds(guild) {
  const members = await guild.members.fetch();
  const staff = [...members.values()]
    .filter((member) => member.roles.cache.has(staffRoleId))
    .sort((left, right) => displayName(left).localeCompare(displayName(right)));

  if (staff.length === 0) {
    return [new EmbedBuilder()
      .setColor(0x269EC1)
      .setTitle('Weekly Staff Checks')
      .setDescription(`No members with role <@&${staffRoleId}> were found in the Staff Hub.`)];
  }

  const staffStats = await Promise.all(staff.map(async (member) => {
    const servers = await Promise.all(trackedStatsServers.map(async (server) => {
      const [bumps, adDeletions] = await Promise.all([
        getBumpStats(member.id, server.id),
        getAdDeletionStats(server.id, member.id),
      ]);
      return { server, bumps: bumps.thisWeek, adDeletions: adDeletions.thisWeek };
    }));

    return {
      name: displayName(member),
      userId: member.id,
      servers,
      totalBumps: servers.reduce((total, server) => total + server.bumps, 0),
      totalAdDeletions: servers.reduce((total, server) => total + server.adDeletions, 0),
    };
  }));

  const embeds = [];
  for (let offset = 0; offset < staffStats.length; offset += membersPerEmbed) {
    const page = staffStats.slice(offset, offset + membersPerEmbed);
    const embed = new EmbedBuilder()
      .setColor(0x269EC1)
      .setTitle('Weekly Staff Checks')
      .setDescription([
        `Staff members ${offset + 1}–${offset + page.length} of ${staffStats.length}.`,
        'Current-week counts. Bumps reset Sunday (UTC); ad deletions reset Monday (UTC).',
      ].join('\n'));

    embed.addFields(page.map((entry) => ({
      name: `${entry.name} (ID ${entry.userId})`,
      value: [
        ...entry.servers.map((server) => `${server.server.name} — ${plural(server.bumps, 'bump')} | ${plural(server.adDeletions, 'ad deletion')}`),
        `Total — ${plural(entry.totalBumps, 'bump')} | ${plural(entry.totalAdDeletions, 'ad deletion')}`,
      ].join('\n'),
      inline: false,
    })));
    embeds.push(embed);
  }

  return embeds;
}

function displayName(member) {
  return (member.displayName || member.user.globalName || member.user.username || 'Unknown user')
    .replace(/[\r\n]/g, ' ')
    .slice(0, 100);
}

function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

async function sendChecks(messageOrInteraction, isInteraction) {
  const guild = isInteraction ? messageOrInteraction.guild : messageOrInteraction.guild;
  try {
    const embeds = await buildChecksEmbeds(guild);
    const payload = { embeds, allowedMentions: { parse: [] } };
    if (isInteraction) return messageOrInteraction.editReply(payload);
    return messageOrInteraction.channel.send(payload);
  } catch (error) {
    console.error('Could not build weekly staff checks:', error);
    const response = createResponseEmbed(
      'Checks unavailable',
      'I could not fetch the full Staff Hub member list. Check the bot’s Server Members Intent and its access to the Staff Hub.',
      'error',
    );
    if (isInteraction) return messageOrInteraction.editReply({ embeds: [response] });
    return messageOrInteraction.channel.send({ embeds: [response] });
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('checks')
    .setDescription('List staff weekly bump and ad-deletion counts.')
    .setDefaultMemberPermissions(null),
  async execute(interaction) {
    if (!interaction.inGuild() || interaction.guildId !== staffHubGuildId) {
      return interaction.reply({
        embeds: [createResponseEmbed('Use in Staff Hub', 'Run this command in the Staff Hub server.', 'error')],
        ephemeral: true,
      });
    }
    if (!(await hasStaffHubRole(interaction.client, interaction.user.id, 'checks'))) {
      return interaction.reply({
        embeds: [createResponseEmbed('Permission required', 'You need the Staff Checks role in Staff Hub to use this command.', 'error')],
        ephemeral: true,
      });
    }

    await interaction.deferReply({ ephemeral: true });
    return sendChecks(interaction, true);
  },
  async onMessage(message) {
    if (message.author.bot || !message.guild || !message.content.startsWith(prefix)) return;
    const [commandName, ...extra] = message.content.slice(prefix.length).trim().split(/\s+/);
    if (commandName?.toLowerCase() !== 'checks') return;

    if (message.guildId !== staffHubGuildId) {
      await message.channel.send({ embeds: [createResponseEmbed('Use in Staff Hub', 'Run this command in the Staff Hub server.', 'error')] });
      return;
    }
    if (!(await hasStaffHubRole(message.client, message.author.id, 'checks'))) {
      await message.channel.send({ embeds: [createResponseEmbed('Permission required', 'You need the Staff Checks role in Staff Hub to use this command.', 'error')] });
      return;
    }
    if (extra.length > 0) {
      await message.channel.send({ embeds: [createResponseEmbed('Usage', `Use \`${prefix}checks\` with no extra arguments.`, 'error')] });
      return;
    }

    await sendChecks(message, false);
  },
};

