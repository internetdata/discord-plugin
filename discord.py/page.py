"""The verification page. Discord never shows a bot a member's address, so the member opens this page,
which sees it, looks it up, and has the bot grant the role or withhold it."""

import asyncio

from aiohttp import web

from verify import LINK_TTL_S, client_address, judge, read_link, restore, settle

REFUSED_LINK = "This link has expired or isn't yours. Ask the bot for a new one."


def create_app(settings, http, lookups):
    # What each link last came to, and the settling of it, so that reloading one doesn't flood the mod channel and two
    # opens at once don't lose its message.
    settled = {}

    def forget(link, entry):
        if settled.get(link) is entry:
            del settled[link]

    async def settle_link(link, user_id, verdict):
        before = settled.get(link)
        # Shielded: a member who closes the page has still been verified.
        if before is not None and before["note"] == verdict["note"]:
            if await asyncio.shield(before["done"]):
                # One Discord didn't take, of a role given back, is sent again at the next open.
                owed, before["owed"] = before["owed"], False
                if not verdict["refuse"] and not await asyncio.shield(restore(http, settings, user_id, verdict, owed)):
                    before["owed"] = True
                return
            # Discord didn't take that open's message, so the first open to get here sends it, and any other waits on it.
            forget(link, before)
            await settle_link(link, user_id, verdict)
            return
        done = asyncio.ensure_future(settle(http, settings, user_id, verdict))
        entry = {"note": verdict["note"], "done": done, "owed": False}
        settled[link] = entry
        asyncio.get_running_loop().call_later(LINK_TTL_S, settled.pop, link, None)
        # A message Discord didn't take is sent again at the next open.
        if not await asyncio.shield(done):
            forget(link, entry)

    async def verify(request):
        user_id = read_link(settings["secret"], request.query)
        if user_id is None:
            return page(REFUSED_LINK, 403)
        # A proxy may add a line of its own beside the one a member sent, so every line is read, in order.
        forwarded = ", ".join(request.headers.getall("X-Forwarded-For", []))
        ip = client_address(request.remote, forwarded, settings["trust_proxy"])
        result, error = None, None
        if ip is not None:
            try:
                result = await lookups.lookup(ip)
            except Exception as err:  # A lookup never locks a member out: judge says it went unchecked.
                error = err
        verdict = judge(settings, result, error)
        try:
            await settle_link(request.query["s"], user_id, verdict)
        except Exception as err:
            settled.pop(request.query["s"], None)
            print(f"couldn't settle {user_id}: {err}")
            return page("Discord didn't take the change. Try your link again in a minute.", 502)
        if verdict["refuse"]:
            return page(verdict["member"], 403)
        return page("You're verified. You can close this page and go back to Discord.", 200)

    app = web.Application()
    app.router.add_get("/verify", verify)
    return app


def page(message, status):
    body = (
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
        f'<title>Verification</title><p style="font:18px system-ui;max-width:32em;margin:4em auto">{message}</p>'
    )
    return web.Response(text=body, status=status, content_type="text/html")
