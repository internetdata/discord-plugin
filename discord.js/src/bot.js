import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, Routes } from 'discord.js';
import { makeLink } from './verify.js';

export const VERIFY_BUTTON = 'verify';

// A member presses Verify and gets a link only they can see, which works for them alone.
export async function onInteraction(interaction, settings) {
    if (!interaction.isButton() || interaction.customId !== VERIFY_BUTTON) return;
    const link = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Open the verification page')
        .setURL(makeLink(settings, interaction.user.id));
    await interaction.reply({
        content: 'This link is yours and works for 15 minutes.',
        components: [new ActionRowBuilder().addComponents(link)],
        flags: MessageFlags.Ephemeral,
    });
}

// The message members find the Verify button on, posted once to the channel new members can see.
export async function postButton(rest, channelId) {
    const button = new ButtonBuilder().setStyle(ButtonStyle.Primary).setLabel('Verify').setCustomId(VERIFY_BUTTON);
    return rest.post(Routes.channelMessages(channelId), {
        body: {
            content: 'Press Verify to get access to the rest of the server.',
            components: [new ActionRowBuilder().addComponents(button).toJSON()],
        },
    });
}
