import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { hasStaffHubRole } from '../utils/command-role-access.js';
import { createResponseEmbed } from '../utils/response-embed.js';

const prefix = process.env.BOT_PREFIX ?? '=';
const accessGroup = 'help';
const requiredStaffHubRoleId = '884251376274767891';

function buildHelpEmbed() {
  return new EmbedBuilder()
    .setColor(0x4169E1)
    .setTitle('AYS Moderation — Command Help')
    .setDescription('Prefix and slash commands available to staff.')
    .addFields(
      {
        name: 'Moderation',
        value: [
          '`=ban <user ID> <reason>` bans and deletes the last 7 days of messages.',
          '`=left <user ID>` bans, deletes the last 7 days of messages, then unbans.',
          '`=kick <user ID> <reason>` or `/kick user reason` kicks a member.',
          '`=warn <user ID> <reason>` or `/warn user reason` warns a member; prefix warns DM the reason.',
          '`=warns <user ID>` lists prefix warnings; `=warnremove <case ID>` removes one.',
          '`=mute <user ID> <duration> [reason]` or `/mute user duration reason` applies a Discord timeout.',
          '`/timeout user minutes reason` times out a member; `/clear amount [user]` clears recent messages.',
        ].join('\n'),
      },
      {
        name: 'Advertisements and warnings',
        value: [
          '`=ad <reason>` — reply to an ad to delete it and issue an ad warning.',
          '**Ad Warning** in a message’s **Apps** menu issues a warning for that message.',
          '`/adlookup <code>` looks up a saved warning; `=adwarningremove <code>` or `/adwarningremove <code>` removes one.',
          '`=adwarns <user ID>` or `/adwarns user:<user>` lists that user’s ad warnings.',
          '`/autoad create|list|remove` manages recurring ads; `/stickyad create|list|remove` manages sticky ads.',
        ].join('\n'),
      },
      {
        name: 'Bumps and staff statistics',
        value: [
          '`=bump` records a bump; `=bumps [user ID]` looks up bump totals for this server.',
          '`=bumpsadd <user ID> <number>` manually adds bumps.',
          '`=lb <user ID>` looks up ad-deletion stats; in Staff Hub it also shows AYS and AYC totals separately.',
          '`=warnsad <user ID> <number>` manually adds ad deletions.',
          '`=messages <user ID>` shows weekly message counts in the configured AYS channels.',
          '`=checks` or `/checks` lists weekly bump and ad-deletion counts for Staff Checks role members.',
        ].join('\n'),
      },
      {
        name: 'Reactions and autoresponders',
        value: [
          '`=reaction <user ID> <emoji>` reacts to that user’s new messages; `=reactionremove <user ID>` removes the rule.',
          '`=autoresponder ``trigger phrase`` response` saves a reply for messages containing the trigger.',
          '`=autoresponderremove ``trigger phrase``` removes a reply; `=autoresponderlist` lists saved replies.',
          'These settings are stored separately in each server.',
        ].join('\n'),
      },
      {
        name: 'Utilities',
        value: [
          '`=remind <duration> <message>` or `/remind` sets a personal reminder; I’ll DM you when it is due.',
          '`=ping` or `/ping` checks the bot. `=help` or `/help` displays this list.',
        ].join('\n'),
      },
    )
    .setFooter({ text: `Help requires Staff Hub role ${requiredStaffHubRoleId}.` });
}

function hasPrefix(message) {
  return message.content.startsWith(prefix);
}

async function denyPrefixHelp(message) {
  await message.channel.send({
    embeds: [createResponseEmbed('Permission required', `This help list is restricted to Staff Hub role ${requiredStaffHubRoleId}.`, 'error')],
    allowedMentions: { parse: [] },
  });
}

export default {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Show the full command list to authorized staff.'),
  async execute(interaction) {
    if (!interaction.inGuild() || !(await hasStaffHubRole(interaction.client, interaction.user.id, accessGroup))) {
      return interaction.reply({
        embeds: [createResponseEmbed('Permission required', `This help list is restricted to Staff Hub role ${requiredStaffHubRoleId}.`, 'error')],
        allowedMentions: { parse: [] },
        ephemeral: true,
      });
    }
    return interaction.reply({ embeds: [buildHelpEmbed()], ephemeral: true, allowedMentions: { parse: [] } });
  },
  async onMessage(message) {
    if (message.author.bot || !message.guild || !hasPrefix(message)) return;
    const [commandName, ...extra] = message.content.slice(prefix.length).trim().split(/\s+/);
    if (commandName?.toLowerCase() !== 'help') return;
    if (!(await hasStaffHubRole(message.client, message.author.id, accessGroup))) {
      await denyPrefixHelp(message);
      return;
    }
    if (extra.length > 0) {
      await message.channel.send({
        embeds: [createResponseEmbed('Usage', `Use \`${prefix}help\` with no extra arguments.`, 'error')],
      });
      return;
    }
    await message.channel.send({ embeds: [buildHelpEmbed()], allowedMentions: { parse: [] } });
  },
};

