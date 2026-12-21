import { SlashCommandBuilder } from 'discord.js';
import { logModerationAction } from '../utils/log-moderation-action.js';
import { parseUserId } from '../utils/parse-user-id.js';
import { createResponseEmbed } from '../utils/response-embed.js';
import { hasStaffHubRole } from '../utils/command-role-access.js';
import { applyTimedMute, formatMuteDuration, parseMuteDuration, startTimedMuteScheduler } from '../utils/timed-mute.js';

const prefix = process.env.BOT_PREFIX ?? '=';

async function muteMember({ guild, client, moderator, targetId, durationMs, reason }) {
  const target = await guild.members.fetch(targetId).catch(() => null);
  if (!target) throw new Error('That user is not a member of this server.');

  const result = await applyTimedMute({ guild, target, moderatorId: moderator.id, durationMs, reason });
  await logModerationAction({
    client,
    guild,
    action: 'Member timed out',
    moderator,
    targetUser: target.user,
    targetId: target.id,
    reason: `${reason} (${formatMuteDuration(durationMs)})`,
  });
  return { target, ...result };
}

export default {
  data: new SlashCommandBuilder()
    .setName('mute')
    .setDescription('Apply a Discord timeout to a member for a set time.')
    .setDefaultMemberPermissions(null)
    .addStringOption((option) => option.setName('user').setDescription('User ID or mention').setRequired(true))
    .addStringOption((option) => option.setName('duration').setDescription('For example 30m, 2d, 30 minutes, or 2 days').setRequired(true))
    .addStringOption((option) => option.setName('reason').setDescription('Reason for the mute').setMaxLength(400).setRequired(false)),
  async execute(interaction) {
    if (!interaction.inGuild() || !(await hasStaffHubRole(interaction.client, interaction.user.id, 'timeout'))) {
      return interaction.reply({
        embeds: [createResponseEmbed('Permission required', 'You need an authorized Staff Hub role to use this command.', 'error')],
        ephemeral: true,
      });
    }

    const targetId = parseUserId(interaction.options.getString('user', true));
    if (!targetId) {
      return interaction.reply({ embeds: [createResponseEmbed('Invalid user', 'Enter a valid user ID or mention.', 'error')], ephemeral: true });
    }

    let durationMs;
    try {
      durationMs = parseMuteDuration(interaction.options.getString('duration', true));
    } catch (error) {
      return interaction.reply({ embeds: [createResponseEmbed('Invalid duration', error.message, 'error')], ephemeral: true });
    }

    const reason = interaction.options.getString('reason')?.trim() || 'No reason provided';
    await interaction.deferReply({ ephemeral: true });
    try {
      const { target } = await muteMember({
        guild: interaction.guild,
        client: interaction.client,
        moderator: interaction.user,
        targetId,
        durationMs,
        reason,
      });
      return interaction.editReply({
        embeds: [createResponseEmbed('Member timed out', `${target.user.tag} was timed out for ${formatMuteDuration(durationMs)}.`, 'success')],
      });
    } catch (error) {
      console.error(`Could not mute member ${targetId} in ${interaction.guildId}:`, error);
      return interaction.editReply({ embeds: [createResponseEmbed('Mute failed', error.message || 'Check the bot permissions and role hierarchy.', 'error')] });
    }
  },
  async onMessage(message) {
    if (message.author.bot || !message.guild || !message.content.startsWith(prefix)) return;
    const [commandName, ...args] = message.content.slice(prefix.length).trim().split(/\s+/);
    if (commandName?.toLowerCase() !== 'mute') return;

    if (!(await hasStaffHubRole(message.client, message.author.id, 'timeout'))) {
      await message.channel.send({ embeds: [createResponseEmbed('Permission required', 'You need an authorized Staff Hub role to use this command.', 'error')] });
      return;
    }

    const targetId = parseUserId(args.shift() ?? '');
    let durationInput = args.shift() ?? '';
    if (/^\d+$/.test(durationInput) && /^(?:m|min|mins|minute|minutes|d|day|days)$/i.test(args[0] ?? '')) {
      durationInput += args.shift();
    }
    if (!targetId) {
      await message.channel.send({ embeds: [createResponseEmbed('Usage', `Use ${prefix}mute <user ID> <duration> [reason].`, 'error')] });
      return;
    }

    let durationMs;
    try {
      durationMs = parseMuteDuration(durationInput);
    } catch (error) {
      await message.channel.send({ embeds: [createResponseEmbed('Invalid duration', error.message, 'error')] });
      return;
    }

    const reason = args.join(' ').trim() || 'No reason provided';
    try {
      const { target } = await muteMember({
        guild: message.guild,
        client: message.client,
        moderator: message.author,
        targetId,
        durationMs,
        reason,
      });
      await message.channel.send({
        embeds: [createResponseEmbed('Member timed out', `${target.user.tag} was timed out for ${formatMuteDuration(durationMs)}.`, 'success')],
      });
    } catch (error) {
      console.error(`Prefix mute failed for ${targetId} in ${message.guildId}:`, error);
      await message.channel.send({ embeds: [createResponseEmbed('Mute failed', error.message || 'Check the bot permissions and role hierarchy.', 'error')] });
    }
  },
  onReady: startTimedMuteScheduler,
};

