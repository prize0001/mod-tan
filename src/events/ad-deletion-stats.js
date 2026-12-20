import { EmbedBuilder } from 'discord.js';
import { addAdDeletions, getAdDeletionStats } from '../store/ad-deletions.js';
import { parseUserId } from '../utils/parse-user-id.js';
import { hasStaffHubRole } from '../utils/command-role-access.js';
import { getBumpStats } from '../store/bumps.js';

const prefix = process.env.BOT_PREFIX ?? '=';
const alternateBrandGuildId = '771235990664118272';
const staffHubGuildId = '884251376157339718';
const trackedStatsServers = [
  { id: '852771975730298880', name: 'AYS Server' },
  { id: '771235990664118272', name: 'AYC Server' },
];

export async function handleAdDeletionStatsMessage(message) {
  if (message.author.bot || !message.guild || !message.content.startsWith(prefix)) return;

  const [commandName, userInput, countInput, ...extra] = message.content.slice(prefix.length).trim().split(/\s+/);
  const command = commandName?.toLowerCase();

  if (command === 'warnsad') {
    if (!(await hasStaffHubRole(message.client, message.author.id, 'manualAds'))) {
      await message.channel.send('You need the authorized Staff Hub role to add ad-deletion stats.');
      return;
    }

    const userId = parseUserId(userInput ?? '');
    const count = Number(countInput);
    if (!userId || !Number.isSafeInteger(count) || count < 1 || extra.length > 0) {
      await message.channel.send(`Usage: \`${prefix}warnsad <user ID> <positive number>\``);
      return;
    }

    const stats = await addAdDeletions(message.guildId, userId, count);
    await message.channel.send({
      embeds: [new EmbedBuilder()
        .setColor(0x2D9C70)
        .setTitle('Ad-deletion stats updated')
        .setDescription(`Added **${count}** to <@${userId}> in this server. Their total is now **${stats.allTime}**, with **${stats.thisWeek}** this week.`)],
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (command !== 'lb') return;

  const userId = parseUserId(userInput ?? '');
  if (!userId || countInput || extra.length > 0) {
    await message.channel.send(`Usage: \`${prefix}lb <user ID or mention>\``);
    return;
  }

  if (message.guildId === staffHubGuildId) {
    const embed = await buildStaffHubStatsEmbed(userId);
    await message.channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    return;
  }

  const stats = await getAdDeletionStats(message.guildId, userId);
  const trend = stats.trend > 0
    ? `▲ +${stats.trend}`
    : stats.trend < 0
      ? `▼ ${stats.trend}`
      : '— no change';
  const rank = stats.rank === null ? 'Unranked' : `#${stats.rank} of ${stats.participants}`;
  const embed = new EmbedBuilder()
    .setColor(0x269EC1)
    .setTitle(`${message.guildId === alternateBrandGuildId ? 'AYC' : 'AYS'} Ad Deletion Stats`)
    .setDescription([
      `**User:** <@${userId}>`,
      `**Server:** ${message.guild.name}`,
      '',
      `**This Week (${formatWeek(stats.weekKeys.thisWeek)}):** \`${stats.thisWeek}\``,
      `**Last Week (${formatWeek(stats.weekKeys.lastWeek)}):** \`${stats.lastWeek}\``,
      `**Trend:** ${trend}`,
      `**Weekly Rank:** ${rank}`,
      '',
      `**This Month (${stats.weekKeys.month}):** \`${stats.thisMonth}\``,
      `**All-Time:** \`${stats.allTime}\``,
    ].join('\n'));

  await message.channel.send({ embeds: [embed] });
}

async function buildStaffHubStatsEmbed(userId) {
  const serverStats = await Promise.all(trackedStatsServers.map(async (server) => {
    const [adDeletions, bumps] = await Promise.all([
      getAdDeletionStats(server.id, userId),
      getBumpStats(userId, server.id),
    ]);
    return { server, adDeletions, bumps };
  }));

  const embed = new EmbedBuilder()
    .setColor(0x269EC1)
    .setTitle('AYS + AYC Staff Hub Stats')
    .setDescription('**User:** <@' + userId + '>\nAd-deletion and bump totals are shown separately for each server.');

  for (const { server, adDeletions, bumps } of serverStats) {
    const adTrend = formatTrend(adDeletions, '— no change');
    const bumpTrend = formatTrend(bumps, '→ 0');
    const adRank = formatRank(adDeletions);
    const bumpRank = formatRank(bumps);
    const value = [
      '**Ad Deletions**',
      'This Week (' + formatWeek(adDeletions.weekKeys.thisWeek) + '): `' + adDeletions.thisWeek + '`',
      'Last Week (' + formatWeek(adDeletions.weekKeys.lastWeek) + '): `' + adDeletions.lastWeek + '`',
      'Trend: ' + adTrend,
      'Weekly Rank: ' + adRank,
      'This Month (' + adDeletions.weekKeys.month + '): `' + adDeletions.thisMonth + '`',
      'All-Time: `' + adDeletions.allTime + '`',
      '',
      '**Bumps**',
      'This Week (' + formatWeek(bumps.weekKeys.thisWeek) + '): `' + bumps.thisWeek + '`',
      'Last Week (' + formatWeek(bumps.weekKeys.lastWeek) + '): `' + bumps.lastWeek + '`',
      'Trend: ' + bumpTrend,
      'Weekly Rank: ' + bumpRank,
      'This Month (' + bumps.weekKeys.month + '): `' + bumps.thisMonth + '`',
      'All-Time: `' + bumps.allTime + '`',
    ].join('\n');
    embed.addFields({ name: server.name, value, inline: false });
  }

  return embed;
}

function formatTrend(stats, noChangeText) {
  if (stats.trend > 0) return '▲ +' + stats.trend;
  if (stats.trend < 0) return '▼ ' + stats.trend;
  return noChangeText;
}

function formatRank(stats) {
  return stats.rank === null ? 'Unranked' : '#' + stats.rank + ' of ' + stats.participants;
}
function formatWeek(weekStart) {
  const start = new Date(`${weekStart}T00:00:00Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  const formatter = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `${formatter.format(start)} – ${formatter.format(end)}`;
}
