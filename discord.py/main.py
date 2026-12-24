"""Runs the bot and its verification page in one process, on one event loop.

    python main.py                  run both
    python main.py post-button ID   post the Verify button once, to the channel new members can see
"""

import asyncio
import sys

import discord
from aiohttp import web
from dotenv import load_dotenv
from internetdata.aio import AsyncInternetData

from bot import VerifyView
from page import create_app
from verify import NamedTransport, read_settings


def new_client():
    # The bot needs no privileged intent: members ask for their link with the Verify button.
    return discord.Client(intents=discord.Intents(guilds=True))


async def main():
    load_dotenv()
    settings = read_settings()
    bot = new_client()
    if sys.argv[1:2] == ["post-button"]:
        await post_button(bot, settings, sys.argv[2:])
        return
    if not settings["api_key"]:
        print("INTERNETDATA_API_KEY is not set, so lookups can fail, which verifies the member unchecked")
    lookups = AsyncInternetData(settings["api_key"] or None, timeout=2.5, retries=0, transport=NamedTransport())

    @bot.event
    async def setup_hook():
        # The view is persistent, so the button keeps working after a restart.
        bot.add_view(VerifyView(settings))
        runner = web.AppRunner(create_app(settings, bot.http, lookups))
        await runner.setup()
        await web.TCPSite(runner, port=settings["port"]).start()
        print(f"verification page on port {settings['port']}, linked as {settings['public_url']}/verify")

    async with bot:
        await bot.start(settings["token"])


async def post_button(bot, settings, args):
    if len(args) != 1 or not args[0].isdigit():
        raise SystemExit("usage: python main.py post-button <channel ID>")
    await bot.login(settings["token"])
    channel = await bot.fetch_channel(int(args[0]))
    await channel.send("Press Verify to get access to the rest of the server.", view=VerifyView(settings))
    await bot.close()
    print(f"posted the Verify button to {args[0]}")


if __name__ == "__main__":
    asyncio.run(main())
