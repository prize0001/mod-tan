import { PermissionFlagsBits } from 'discord.js';
import { deleteMuteRecord, listMuteRecords, saveMuteRecord } from '../store/mutes.js';

const maxMuteDurationMs = 28 * 24 * 60 * 60 * 1000;
let schedulerStarted = false;

export function parseMuteDuration(value) {
  const match = String(value ?? '').trim().match(/^(\d+)\s*(m|min|mins|minute|minutes|d|day|days)?$/i);
  if (!match) {
    throw new Error('Use a duration such as `30m`, `2d`, `30 minutes`, or `2 days`.');
  }

  const amount = Number(match[1]);
  const unit = (match[2] ?? 'm').toLowerCase();
  const durationMs = amount * (unit.startsWith('d') ? 24 * 60 * 60 * 1000 : 60 * 1000);
  if (!Number.isSafeInteger(amount) || amount < 1 || durationMs > maxMuteDurationMs) {
    throw new Error('Mute duration must be at least 1 minute and no longer than 28 days.');
  }
  return durationMs;
}

export function formatMuteDuration(durationMs) {
  const totalMinutes = Math.round(durationMs / 60_000);
  if (totalMinutes % (24 * 60) === 0) {
    const days = totalMinutes / (24 * 60);
    return `${days} day${days === 1 ? '' : 's'}`;
  }
  return `${totalMinutes} minute${totalMinutes === 1 ? '' : 's'}`;
}

export async function applyTimedMute({ guild, target, moderatorId, durationMs, reason }) {
  if (!target.moderatable) {
    throw new Error('I cannot timeout that member. Check the bot’s permissions and role hierarchy.');
  }

  const botMember = guild.members.me ?? await guild.members.fetchMe();
  if (!botMember.permissions.has(PermissionFlagsBits.ModerateMembers)) {
    throw new Error('I need the Moderate Members permission to apply a timeout.');
  }

  const expiresAt = Date.now() + durationMs;
  await target.timeout(durationMs, `Muted for ${formatMuteDuration(durationMs)}: ${reason}`);
  return { expiresAt, moderatorId };
}

async function cleanUpTimedMutes(client) {
  const records = await listMuteRecords();
  const now = Date.now();

  for (const record of records) {
    const guild = client.guilds.cache.get(record.guildId)
      ?? await client.guilds.fetch(record.guildId).catch(() => null);
    if (!guild) continue;

    const member = await guild.members.fetch(record.userId).catch(() => null);
    if (!member) {
      if (now >= record.expiresAt) await deleteMuteRecord(record.guildId, record.userId);
      continue;
    }

    const nativeExpiry = member.communicationDisabledUntilTimestamp;
    if (nativeExpiry && nativeExpiry > now) {
      if (nativeExpiry !== record.expiresAt) {
        await saveMuteRecord({ ...record, expiresAt: nativeExpiry });
      }
      continue;
    }

    try {
      if (member.roles.cache.has(record.roleId)) {
        await member.roles.remove(record.roleId, 'The timed mute has ended.');
      }
      await deleteMuteRecord(record.guildId, record.userId);
    } catch (error) {
      console.error(`Could not remove the expired Muted role from ${record.userId} in ${record.guildId}:`, error);
    }
  }
}

export function startTimedMuteScheduler(client) {
  if (schedulerStarted) return;
  schedulerStarted = true;

  const runCleanup = () => cleanUpTimedMutes(client).catch((error) => {
    console.error('Timed mute cleanup failed:', error);
  });
  void runCleanup();
  const timer = setInterval(runCleanup, 15_000);
  timer.unref?.();
}

