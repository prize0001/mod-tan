import { createResponseEmbed } from '../utils/response-embed.js';
import { hasStaffHubRole } from '../utils/command-role-access.js';
import { parseUserId } from '../utils/parse-user-id.js';
import { getReactionRule, removeReactionRule, saveReactionRule } from '../store/reaction-rules.js';

const prefix = process.env.BOT_PREFIX ?? '=';
const accessGroup = 'reaction';
const emojiMentionPattern = /^<(a?):([A-Za-z0-9_]{2,32}):(\d{17,20})>$/;
const unicodeEmojiPattern = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3/u;
const emojiSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const reactionFailureLog = new Set();

function normalizeEmoji(value) {
  const customEmoji = value.match(emojiMentionPattern);
  if (customEmoji) return `${customEmoji[2]}:${customEmoji[3]}`;

  if (!value || /\s/u.test(value)) return null;
  const graphemes = [...emojiSegmenter.segment(value)];
  if (graphemes.length !== 1 || !unicodeEmojiPattern.test(value)) return null;
  return value;
}

function parsePrefixCommand(message) {
  if (!message.content.startsWith(prefix)) return null;
  const [commandName, ...args] = message.content.slice(prefix.length).trim().split(/\s+/);
  const command = commandName?.toLowerCase();
  if (command !== 'reaction' && command !== 'reactionremove') return null;
  return { command, args };
}

async function sendPermissionError(message) {
  await message.channel.send({
    embeds: [createResponseEmbed('Permission required', 'Only members with the authorized Staff Hub role can manage message reactions.', 'error')],
  });
}

async function handleReactionCommand(message, args) {
  const targetId = parseUserId(args[0] ?? '');
  const emoji = normalizeEmoji(args.slice(1).join(''));
  if (!targetId || !emoji || args.length !== 2) {
    await message.channel.send({
      embeds: [createResponseEmbed('Usage', `Use \`${prefix}reaction <user ID> <emoji>\`, such as \`${prefix}reaction 123456789012345678 😎\`. Custom emoji mentions also work.`, 'error')],
    });
    return;
  }

  await saveReactionRule(message.guildId, targetId, emoji);
  await message.channel.send({
    embeds: [createResponseEmbed('Reaction saved', `I’ll react with ${args[1]} to each new message from <@${targetId}> in this server.`, 'success')],
    allowedMentions: { parse: [] },
  });
}

async function handleReactionRemoveCommand(message, args) {
  const targetId = parseUserId(args[0] ?? '');
  if (!targetId || args.length !== 1) {
    await message.channel.send({
      embeds: [createResponseEmbed('Usage', `Use \`${prefix}reactionremove <user ID>\` to remove that user’s reaction rule in this server.`, 'error')],
    });
    return;
  }

  const removedEmoji = await removeReactionRule(message.guildId, targetId);
  if (!removedEmoji) {
    await message.channel.send({
      embeds: [createResponseEmbed('No reaction rule', `There is no saved reaction rule for <@${targetId}> in this server.`, 'error')],
      allowedMentions: { parse: [] },
    });
    return;
  }

  await message.channel.send({
    embeds: [createResponseEmbed('Reaction removed', `I’ll stop reacting to new messages from <@${targetId}> in this server.`, 'success')],
    allowedMentions: { parse: [] },
  });
}

async function reactToTrackedUser(message) {
  const emoji = await getReactionRule(message.guildId, message.author.id);
  if (!emoji) return;

  try {
    await message.react(emoji);
  } catch (error) {
    const errorKey = `${message.guildId}:${message.channelId}:${error.code ?? error.message}`;
    if (!reactionFailureLog.has(errorKey)) {
      reactionFailureLog.add(errorKey);
      console.error(`Could not apply saved reaction in channel ${message.channelId}:`, error);
    }
  }
}

export default {
  async onMessage(message) {
    if (message.author.bot || !message.guild) return;

    try {
      await reactToTrackedUser(message);
    } catch (error) {
      console.error(`Could not read saved reaction rules in ${message.guildId}:`, error);
    }

    const parsed = parsePrefixCommand(message);
    if (!parsed) return;
    if (!(await hasStaffHubRole(message.client, message.author.id, accessGroup))) {
      await sendPermissionError(message);
      return;
    }

    if (parsed.command === 'reaction') {
      await handleReactionCommand(message, parsed.args);
      return;
    }
    await handleReactionRemoveCommand(message, parsed.args);
  },
};

