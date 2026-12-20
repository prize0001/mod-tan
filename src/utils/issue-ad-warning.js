import { EmbedBuilder, PermissionFlagsBits } from 'discord.js';
import { addAdWarning, removeAdWarning } from '../store/ad-warnings.js';
import { recordAdDeletion } from '../store/ad-deletions.js';
import { createAdWarningEmbed } from './ad-warning-embed.js';

const warningChannelsByGuild = {
  '852771975730298880': ['1291609464478105661'],
  '771235990664118272': ['772414258961055764'],
};

const fallbackWarningChannelIds = (process.env.AD_WARNING_CHANNEL_IDS
  ?? '1556740179216302090,1556750500706132080')
  .split(',')
  .map((channelId) => channelId.trim())
  .filter(Boolean);

const deletionArchiveChannelByGuild = {
  '852771975730298880': '1584329936209190983',
  '771235990664118272': '1584330518047101102',
};

async function archiveAdDeletion({ client, guild, targetMessage, moderatorId, reason, warning }) {
  const archiveChannelId = deletionArchiveChannelByGuild[guild.id];
  if (!archiveChannelId) return;

  const archiveChannel = await client.channels.fetch(archiveChannelId);
  if (!archiveChannel?.isTextBased() || typeof archiveChannel.send !== 'function' || archiveChannel.guildId !== guild.id) {
    throw new Error('Ad-deletion archive destination ' + archiveChannelId + ' is unavailable in this server.');
  }

  const attachmentLines = [...targetMessage.attachments.values()]
    .map((attachment) => '[' + (attachment.name || 'Attachment') + '](' + attachment.url + ')')
    .join('\n');
  const embed = new EmbedBuilder()
    .setColor(0x2CA8C2)
    .setTitle('Advertisement Deletion Log')
    .setDescription(targetMessage.content || '*No text content*')
    .addFields([
      { name: 'Ad Code', value: warning.code, inline: true },
      { name: 'Moderator', value: '<@' + moderatorId + '> (' + moderatorId + ')', inline: true },
      { name: 'User', value: '<@' + targetMessage.author.id + '> (' + targetMessage.author.id + ')', inline: true },
      { name: 'Channel', value: '<#' + targetMessage.channelId + '>', inline: true },
      { name: 'Reason', value: reason.slice(0, 1024), inline: false },
      { name: 'Original Message', value: '[Open message](' + targetMessage.url + ')', inline: false },
      ...(attachmentLines ? [{ name: 'Attachments', value: attachmentLines.slice(0, 1024), inline: false }] : []),
    ])
    .setFooter({ text: 'Message ID ' + targetMessage.id })
    .setTimestamp(targetMessage.createdAt);

  await archiveChannel.send({ embeds: [embed], allowedMentions: { parse: [] } });
}
export async function issueAdWarning({ client, guild, targetMessage, moderatorId, reason, trackAdDeletion = true, archiveDeletion = false }) {
  if (targetMessage.guildId !== guild.id) {
    throw new Error('The message must belong to the current server.');
  }

  const botMember = guild.members.me;
  if (!botMember?.permissionsIn(targetMessage.channel).has(PermissionFlagsBits.ManageMessages)) {
    throw new Error('I need Manage Messages permission in the message channel.');
  }

  const warning = await addAdWarning({
    guildId: guild.id,
    userId: targetMessage.author.id,
    moderatorId,
    channelId: targetMessage.channelId,
    reason,
  });

  if (archiveDeletion) {
    try {
      await archiveAdDeletion({ client, guild, targetMessage, moderatorId, reason, warning });
    } catch (error) {
      await removeAdWarning(warning.code, guild.id).catch((removeError) => {
        console.error('Could not roll back ad warning ' + warning.code + ' after archive failure:', removeError);
      });
      throw error;
    }
  }

  await targetMessage.delete();

  if (trackAdDeletion) {
    try {
      await recordAdDeletion(guild.id, moderatorId);
    } catch (error) {
      console.error(`Could not record ad deletion by moderator ${moderatorId}:`, error);
    }
  }

  const warningChannelIds = warningChannelsByGuild[guild.id] ?? fallbackWarningChannelIds;
  const deliveries = await Promise.allSettled(warningChannelIds.map(async (channelId) => {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased() || typeof channel.send !== 'function') {
      throw new Error(`Warning destination ${channelId} is not a text channel.`);
    }

    const content = warning.cooldownActive
      ? `⚠️ Cooldown Active | <@${warning.moderatorId}>`
      : `<@${warning.userId}> | <@${warning.moderatorId}>`;
    const usersToNotify = warning.cooldownActive
      ? [warning.moderatorId]
      : [warning.userId, warning.moderatorId];

    return channel.send({
      content,
      embeds: [createAdWarningEmbed(warning)],
      allowedMentions: { parse: [], users: [...new Set(usersToNotify)] },
    });
  }));

  const deliveredCount = deliveries.filter((delivery) => delivery.status === 'fulfilled').length;
  for (const delivery of deliveries.filter((result) => result.status === 'rejected')) {
    console.error('Could not deliver an advertisement warning:', delivery.reason);
  }

  if (deliveredCount !== warningChannelIds.length) {
    console.error(`Warning case ${warning.code} reached ${deliveredCount} of ${warningChannelIds.length} log channels.`);
  }

  return { warning, deliveredCount, totalChannels: warningChannelIds.length };
}

