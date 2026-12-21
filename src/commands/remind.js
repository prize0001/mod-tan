import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { createReminder, deleteReminder, listReminders } from '../store/reminders.js';
import { createResponseEmbed } from '../utils/response-embed.js';

const prefix = process.env.BOT_PREFIX ?? '=';
const minimumDurationMs = 60_000;
const maximumDurationMs = 365 * 24 * 60 * 60 * 1000;
const reminderIntervalMs = 15_000;
const reminderTextLimit = 1500;
const unitMilliseconds = {
  s: 1000,
  sec: 1000,
  second: 1000,
  seconds: 1000,
  m: 60_000,
  min: 60_000,
  mins: 60_000,
  minute: 60_000,
  minutes: 60_000,
  h: 60 * 60_000,
  hr: 60 * 60_000,
  hrs: 60 * 60_000,
  hour: 60 * 60_000,
  hours: 60 * 60_000,
  d: 24 * 60 * 60_000,
  day: 24 * 60 * 60_000,
  days: 24 * 60 * 60_000,
  w: 7 * 24 * 60 * 60_000,
  week: 7 * 24 * 60 * 60_000,
  weeks: 7 * 24 * 60 * 60_000,
};
let schedulerTimer;
let schedulerRunning = false;

function parseDuration(value) {
  const match = String(value ?? '').trim().match(/^(\d+)\s*(s|sec|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?)$/i);
  if (!match) {
    throw new Error('Use a duration such as `10m`, `2h`, `1 day`, or `1 week`.');
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const durationMs = amount * unitMilliseconds[unit];
  if (!Number.isSafeInteger(amount) || durationMs < minimumDurationMs || durationMs > maximumDurationMs) {
    throw new Error('Reminder duration must be at least 1 minute and no longer than 1 year.');
  }
  return durationMs;
}

function buildReminderEmbed(reminder, guildName, channelId) {
  return new EmbedBuilder()
    .setColor(0x4169E1)
    .setTitle('Reminder')
    .setDescription(reminder.text)
    .addFields({ name: 'Set in', value: `${guildName} • <#${channelId}>` })
    .setTimestamp(reminder.dueAt);
}

async function deliverReminder(client, reminder) {
  const user = await client.users.fetch(reminder.userId).catch(() => null);
  const guild = client.guilds.cache.get(reminder.guildId)
    ?? await client.guilds.fetch(reminder.guildId).catch(() => null);
  const channel = await client.channels.fetch(reminder.channelId).catch(() => null);
  const embed = buildReminderEmbed(reminder, guild?.name ?? 'Discord server', reminder.channelId);

  if (user) {
    let deliveredByDm = false;
    try {
      await user.send({ embeds: [embed], allowedMentions: { parse: [] } });
      deliveredByDm = true;
    } catch (error) {
      console.warn(`Could not DM reminder ${reminder.id} to ${reminder.userId}; trying its original channel.`, error);
    }
    if (deliveredByDm) {
      await deleteReminder(reminder.id);
      return;
    }
  }

  if (channel?.isTextBased() && typeof channel.send === 'function') {
    await channel.send({
      content: `<@${reminder.userId}>`,
      embeds: [embed],
      allowedMentions: { parse: [], users: [reminder.userId] },
    });
    await deleteReminder(reminder.id);
    return;
  }

  throw new Error(`No delivery route is available for reminder ${reminder.id}.`);
}

async function processDueReminders(client) {
  if (schedulerRunning) return;
  schedulerRunning = true;
  try {
    const reminders = await listReminders();
    const now = Date.now();
    for (const reminder of reminders) {
      if (reminder.dueAt > now) continue;
      try {
        await deliverReminder(client, reminder);
      } catch (error) {
        console.error(`Could not deliver reminder ${reminder.id}:`, error);
      }
    }
  } finally {
    schedulerRunning = false;
  }
}

function startReminderScheduler(client) {
  if (schedulerTimer) return;
  void processDueReminders(client);
  schedulerTimer = setInterval(() => {
    void processDueReminders(client);
  }, reminderIntervalMs);
  schedulerTimer.unref?.();
}

async function createUserReminder({ guildId, channelId, userId, durationInput, text }) {
  const durationMs = parseDuration(durationInput);
  const cleanText = String(text ?? '').trim();
  if (!cleanText || cleanText.length > reminderTextLimit) {
    throw new Error(`Reminder text must contain 1 to ${reminderTextLimit} characters.`);
  }
  return createReminder({ guildId, channelId, userId, text: cleanText, dueAt: Date.now() + durationMs });
}

function successResponse(reminder) {
  return {
    embeds: [createResponseEmbed('Reminder set', `I’ll DM you <t:${Math.floor(reminder.dueAt / 1000)}:R> with: ${reminder.text}`, 'success')],
    allowedMentions: { parse: [] },
  };
}

export default {
  data: new SlashCommandBuilder()
    .setName('remind')
    .setDescription('Set a personal reminder. The bot will DM you when it is due.')
    .setDMPermission(false)
    .addStringOption((option) => option
      .setName('duration')
      .setDescription('For example 10m, 2h, 1 day, or 1 week')
      .setRequired(true)
      .setMaxLength(20))
    .addStringOption((option) => option
      .setName('message')
      .setDescription('What you want to be reminded about')
      .setRequired(true)
      .setMaxLength(reminderTextLimit)),
  async execute(interaction) {
    if (!interaction.inGuild() || !interaction.channel) {
      return interaction.reply({
        embeds: [createResponseEmbed('Server required', 'Set reminders in a server channel so I know where the reminder came from.', 'error')],
        ephemeral: true,
      });
    }

    try {
      const reminder = await createUserReminder({
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        userId: interaction.user.id,
        durationInput: interaction.options.getString('duration', true),
        text: interaction.options.getString('message', true),
      });
      return interaction.reply({ ...successResponse(reminder), ephemeral: true });
    } catch (error) {
      return interaction.reply({
        embeds: [createResponseEmbed('Reminder not set', error.message, 'error')],
        ephemeral: true,
      });
    }
  },
  onReady: startReminderScheduler,
  async onMessage(message) {
    if (message.author.bot || !message.guild || !message.content.startsWith(prefix)) return;
    const content = message.content.slice(prefix.length).trim();
    const match = content.match(/^remind\s+(\d+\s*(?:s|sec|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?))\s+([\s\S]+)$/i);
    if (!match) {
      if (/^remind(?:\s|$)/i.test(content)) {
        await message.channel.send({
          embeds: [createResponseEmbed('Usage', `Use `${prefix}remind <duration> <message>`, for example `${prefix}remind 2h check the oven`.`, 'error')],
        });
      }
      return;
    }

    try {
      const reminder = await createUserReminder({
        guildId: message.guildId,
        channelId: message.channelId,
        userId: message.author.id,
        durationInput: match[1],
        text: match[2],
      });
      await message.channel.send(successResponse(reminder));
    } catch (error) {
      await message.channel.send({ embeds: [createResponseEmbed('Reminder not set', error.message, 'error')] });
    }
  },
};

