import { PermissionFlagsBits } from 'discord.js';
import { deleteMuteRecord, getMuteRecord, listMuteRecords, saveMuteRecord } from '../store/mutes.js';

const maxMuteDurationMs = 28 * 24 * 60 * 60 * 1000;
const pendingMuteKeys = new Set();
const blockedChannelPermissions = {
  SendMessages: false,
  SendMessagesInThreads: false,
  CreatePublicThreads: false,
  CreatePrivateThreads: false,
  AddReactions: false,
  UseApplicationCommands: false,
};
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

function getRecordKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

async function getOrCreateMutedRole(guild, botMember) {
  let role = guild.roles.cache.find((candidate) => candidate.name.toLowerCase() === 'muted');
  if (!role) {
    role = await guild.roles.create({
      name: 'Muted',
      color: 0x747F8D,
      permissions: [],
      reason: 'Create the role used by timed mute commands.',
    });
  } else if (role.permissions.bitfield !== 0n) {
    await role.setPermissions([], 'Keep the Muted role from granting server permissions.');
  }

  if (role.managed || role.position >= botMember.roles.highest.position) {
    throw new Error('Move the Muted role below the bot’s highest role so I can assign it.');
  }
  return role;
}

async function configureMutedRole(guild, role) {
  const channels = await guild.channels.fetch();
  for (const channel of channels.values()) {
    if (!channel?.permissionOverwrites) continue;
    if (channel.parentId && channel.permissionsLocked) continue;

    await channel.permissionOverwrites.edit(role, blockedChannelPermissions, {
      reason: 'Prevent members with the Muted role from sending messages or reactions.',
    });
  }
}

export async function applyTimedMute({ guild, target, moderatorId, durationMs, reason }) {
  if (!target.moderatable || !target.manageable) {
    throw new Error('I cannot mute that member. Check the bot’s permissions and role hierarchy.');
  }

  const botMember = guild.members.me ?? await guild.members.fetchMe();
  const requiredPermissions = [
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ModerateMembers,
  ];
  if (requiredPermissions.some((permission) => !botMember.permissions.has(permission))) {
    throw new Error('I need Manage Roles, Manage Channels, and Moderate Members permissions to mute members.');
  }

  const mutedRole = await getOrCreateMutedRole(guild, botMember);
  await configureMutedRole(guild, mutedRole);

  const key = getRecordKey(guild.id, target.id);
  const previousRecord = await getMuteRecord(guild.id, target.id);
  const hadMutedRole = target.roles.cache.has(mutedRole.id);
  const expiresAt = Date.now() + durationMs;
  const record = {
    guildId: guild.id,
    userId: target.id,
    roleId: mutedRole.id,
    expiresAt,
    moderatorId,
    reason,
  };

  pendingMuteKeys.add(key);
  try {
    await saveMuteRecord(record);
    if (!hadMutedRole) await target.roles.add(mutedRole, `Muted for ${formatMuteDuration(durationMs)}: ${reason}`);
    await target.timeout(durationMs, `Muted for ${formatMuteDuration(durationMs)}: ${reason}`);
  } catch (error) {
    if (previousRecord) await saveMuteRecord(previousRecord).catch(console.error);
    else await deleteMuteRecord(guild.id, target.id).catch(console.error);
    if (!hadMutedRole) await target.roles.remove(mutedRole, 'Mute could not be completed.').catch(console.error);
    throw error;
  } finally {
    pendingMuteKeys.delete(key);
  }

  return { mutedRole, expiresAt };
}

async function cleanUpTimedMutes(client) {
  const records = await listMuteRecords();
  const now = Date.now();

  for (const record of records) {
    if (pendingMuteKeys.has(getRecordKey(record.guildId, record.userId))) continue;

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
      const mutedRole = guild.roles.cache.get(record.roleId);
      if (mutedRole && !member.roles.cache.has(mutedRole.id)) {
        await member.roles.add(mutedRole, 'Restore the Muted role while the timed mute remains active.').catch((error) => {
          console.error(`Could not restore the Muted role for ${record.userId} in ${record.guildId}:`, error);
        });
      }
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

