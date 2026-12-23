"""The Verify button: a member presses it and gets a link only they can see, which works for them alone."""

import discord

from verify import make_link

VERIFY_BUTTON = "verify"


class VerifyView(discord.ui.View):
    def __init__(self, settings):
        super().__init__(timeout=None)
        self.settings = settings

    @discord.ui.button(label="Verify", style=discord.ButtonStyle.primary, custom_id=VERIFY_BUTTON)
    async def verify(self, interaction, button):
        url = make_link(self.settings, interaction.user.id)
        link = discord.ui.View()
        link.add_item(discord.ui.Button(label="Open the verification page", url=url))
        await interaction.response.send_message(
            "This link is yours and works for 15 minutes.", view=link, ephemeral=True,
        )
