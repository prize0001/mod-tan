import { EmbedBuilder } from 'discord.js';
import { findAutoResponder, listAutoResponders, removeAutoResponder, saveAutoResponder } from '../store/autoresponders.js';
import { hasStaffHubRole } from '../utils/command-role-access.js';
import { createResponseEmbed } from '../utils/response-embed.js';

const prefix = process.env.BOT_PREFIX ?? '=';
const accessGroup = 'autoresponder';
const maximumTriggerLength = 100;
const maximumResponseLength = 2000;

function parseManagementCommand(message) {
  if (!message.content.startsWith(prefix)) return null;
  const commandText = message.content.slice(prefix.length).trim();
  const commandName = commandText.split(/\s+/, 1)[0]?.toLowerCase();
  if (!['autoresponder', 'autoresponderremove', 'autoresponderlist'].includes(commandName)) return null;
  return { commandName, rest: commandText.slice(commandName.length).trim() };
}

function parseDelimitedTrigger(input) {
  const match = input.match(/^``([\s\S]+?)``(?:\s+([\s\S]*))?$/u);
  if (!match) return null;
  return { trigger: match[1].trim(), remainder: match[2]?.trim() ?? '' };
}

function getAllowedUserMentions(content) {
  return [...new Set([...content.matchAll(/<@!?(\\d{17,20})>/gu)].map((match) => match[1]))];
}

function renderListPages(responders) {
  const pages = [];
  let page = [];
  let length = 0;

  for (const responder of responders) {
    const entry = `**Trigger:** \`${responder.trigger}\`\n**Reply:** ${responder.response.slice(0, 300)}${responder.response.length > 300 ? '…' : ''}`;
    if (page.length && (page.length >= 12 || length + entry.length + 2 > 3800)) {
      pages.push(page);
      page = [];
      length = 0;
    }
    page.push(entry);
    length += entry.length + 2;
  }
  if (page.length) pages.push(page);
  return pages;
}

async function sendList(message) {
  const responders = await listAutoResponders(message.guildId);
  if (responders.length === 0) {
    await message.channel.send({
      embeds: [createResponseEmbed('Auto Responders', 'There are no autoresponders saved in this server.')],
    });
    return;
  }

  const pages = renderListPages(responders);
  for (let index = 0; index < pages.length; index += 1) {
    const embed = new EmbedBuilder()
      .setColor(0x4169E1)
      .setTitle(`Auto Responders (${index + 1}/${pages.length})`)
      .setDescription(pages[index].join('\n\n'));
    await message.channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  }
}

async function sendUsage(message, remove = false) {
  const usage = remove
    ? `Use ${prefix}autoresponderremove \`\`trigger phrase\`\` to remove one.`
    : `Use ${prefix}autoresponder \`\`trigger phrase\`\` response to save one. Example: ${prefix}autoresponder \`\`hello there\`\` Hi!`;
  await message.channel.send({ embeds: [createResponseEmbed('Usage', usage, 'error')] });
}

async function manageAutoresponders(message, parsed) {
  if (!(await hasStaffHubRole(message.client, message.author.id, accessGroup))) {
    await message.channel.send({
      embeds: [createResponseEmbed('Permission required', 'You need the authorized Staff Hub role to manage autoresponders.', 'error')],
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (parsed.commandName === 'autoresponderlist') {
    if (parsed.rest) return sendUsage(message);
    await sendList(message);
    return;
  }

  if (parsed.commandName === 'autoresponderremove') {
    const parsedTrigger = parseDelimitedTrigger(parsed.rest);
    if (!parsedTrigger || parsedTrigger.remainder || parsedTrigger.trigger.length > maximumTriggerLength) {
      await sendUsage(message, true);
      return;
    }
    const removed = await removeAutoResponder(message.guildId, parsedTrigger.trigger);
    await message.channel.send({
      embeds: [removed
        ? createResponseEmbed('Auto Responder Removed', `The trigger \`${removed.trigger}\` was removed from this server.`, 'success')
        : createResponseEmbed('Trigger Not Found', `There is no autoresponder for \`${parsedTrigger.trigger}\` in this server.`, 'error')],
      allowedMentions: { parse: [] },
    });
    return;
  }

  const firstToken = parsed.rest.split(/\s+/, 1)[0]?.toLowerCase();
  if (firstToken === 'list') {
    if (parsed.rest.slice(firstToken.length).trim()) return sendUsage(message);
    await sendList(message);
    return;
  }
  if (firstToken === 'remove') {
    const parsedTrigger = parseDelimitedTrigger(parsed.rest.slice(firstToken.length).trim());
    if (!parsedTrigger || parsedTrigger.remainder || parsedTrigger.trigger.length > maximumTriggerLength) {
      await sendUsage(message, true);
      return;
    }
    const removed = await removeAutoResponder(message.guildId, parsedTrigger.trigger);
    await message.channel.send({
      embeds: [removed
        ? createResponseEmbed('Auto Responder Removed', `The trigger \`${removed.trigger}\` was removed from this server.`, 'success')
        : createResponseEmbed('Trigger Not Found', `There is no autoresponder for \`${parsedTrigger.trigger}\` in this server.`, 'error')],
      allowedMentions: { parse: [] },
    });
    return;
  }

  const parsedResponder = parseDelimitedTrigger(parsed.rest);
  const trigger = parsedResponder?.trigger.trim();
  const response = parsedResponder?.remainder.trim();
  if (!trigger || !response || trigger.length > maximumTriggerLength || response.length > maximumResponseLength) {
    await sendUsage(message);
    return;
  }

  const responder = await saveAutoResponder(message.guildId, trigger, response, message.author.id);
  await message.channel.send({
    embeds: [createResponseEmbed('Auto Responder Saved', `Messages containing \`${responder.trigger}\` will receive the saved response in this server.`, 'success')],
    allowedMentions: { parse: [] },
  });
}

export default {
  async onMessage(message) {
    if (message.author.bot || !message.guild || message.deleted) return;

    if (!message.content.startsWith(prefix)) {
      try {
        const responder = await findAutoResponder(message.guildId, message.content);
        if (responder) {
          await message.channel.send({
            content: responder.response,
            allowedMentions: { parse: [], users: getAllowedUserMentions(responder.response) },
          });
        }
      } catch (error) {
        console.error(`Could not process autoresponders in ${message.guildId}:`, error);
      }
      return;
    }

    const parsed = parseManagementCommand(message);
    if (!parsed) return;
    try {
      await manageAutoresponders(message, parsed);
    } catch (error) {
      console.error(`Could not manage autoresponders in ${message.guildId}:`, error);
      await message.channel.send({
        embeds: [createResponseEmbed('Auto Responder Failed', 'I could not read or save the autoresponder. Check the bot console for the storage error.', 'error')],
      });
    }
  },
};

