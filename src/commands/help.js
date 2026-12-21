import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Show available bot commands.'),
  async execute(interaction) {
    const embed = new EmbedBuilder()
      .setColor(0x4169E1)
      .setTitle('Bot Commands')
      .setDescription('Moderation and community tools available here.')
      .addFields({
        name: 'Commands',
        value: '`=ping` or `/ping` checks bot response.\n`=ban <user ID> <reason>`, `=left <user ID>`, `=kick <user ID> <reason>`, `/kick`, `/warn`, `/timeout`, and `/clear` are staff tools.\n`=mute <user ID> <duration> [reason]` or `/mute user duration reason` applies the Muted role and a timed mute. Use `30m`, `2d`, `30 minutes`, or `2 days` (up to 28 days).\n`=checks` or `/checks` lists weekly bumps and ad deletions for Staff Hub role 884251376232841257, separately for AYS and AYC.\n`=reaction <user ID> <emoji>` reacts to that user’s new messages in this server; `=reactionremove <user ID>` removes the rule. Both require Staff Hub role 884251376274767891.\n`=autoresponder ``trigger phrase`` response`, `=autoresponderremove ``trigger phrase```, and `=autoresponderlist` manage saved responses. They require Staff Hub role 884251376274767891 and are configured separately per server.\n`/adlookup`, `/adwarningremove`, `/adwarns`, `=adwarningremove`, `=warns`, and `=warnremove` manage warning records. `=ad` issues a warning to an ad message.\n`=bump` logs a bump; `=bumps` shows bump stats for this server. `=lb <user ID>` shows ad-deletion stats here, and shows separate ad-deletion and bump stats for AYS and AYC when run in Staff Hub (884251376157339718). `=bumpsadd` and `=warnsad` manually adjust stats.\n`/autoad` manages recurring ads; `/stickyad` manages sticky ads.\nStaff-command access is based on roles in Staff Hub (884251376157339718). The bot also needs its own Discord permissions to perform moderation actions.\n`=messages <user ID>` shows this week, last week, and weekly rank in the configured AYS channels.',
        inline: false,
      });

    return interaction.reply({ embeds: [embed], ephemeral: true });
  },
};
