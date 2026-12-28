"""The verification page. Discord never shows a bot a member's address, so the member opens this page,
which sees it, looks it up, and has the bot grant the role or withhold it."""

import asyncio

from aiohttp import web

from verify import LINK_TTL_S, client_address, grant, holds_role, judge, read_link, settle, tell

REFUSED_LINK = "This link has expired or isn't yours. Ask the bot for a new one."


def create_app(settings, http, lookups):
    # What each link has told the mod channel and still owes it, and a lock that takes its opens one at a time, so that
    # reloading one doesn't flood the channel and two opens at once don't lose its message.
    links = {}

    async def settle_link(link, user_id, verdict):
        state = links.get(link)
        if state is None:
            state = links[link] = {"lock": asyncio.Lock(), "told": None, "owed": None}
            asyncio.get_running_loop().call_later(LINK_TTL_S, links.pop, link, None)
        async with state["lock"]:
            await settle_in_turn(state, user_id, verdict)

    async def holds_if_known(user_id):
        try:
            return await holds_role(http, settings, user_id)
        except Exception:
            return False

    async def settle_in_turn(state, user_id, verdict):
        again = state["told"] == verdict["note"] and not verdict["refuse"]
        if again:
            held = await holds_role(http, settings, user_id)
        else:
            # This open goes on without knowing: its own message is the one that matters.
            held = state["owed"] is not None and await holds_if_known(user_id)
        if again and not held:
            owed = f"{verdict['note']} again by the same link: they had lost the role"
            try:
                await grant(http, settings, user_id, verdict["note"])
            except Exception:
                # Discord may give the role and still answer with an error, so then the member is asked after.
                if await holds_if_known(user_id):
                    state["owed"] = owed
                raise
            state["owed"] = owed
        # Told whatever this open comes to, but never of a role the member didn't get.
        if state["owed"] is not None and (held or again) and await tell(http, settings, user_id, state["owed"]):
            state["owed"] = None
        if state["told"] != verdict["note"]:
            # A message Discord didn't take is sent again at the next open.
            state["told"] = None
            if await settle(http, settings, user_id, verdict):
                state["told"] = verdict["note"]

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
            # Shielded: a member who closes the page has still been verified.
            await asyncio.shield(settle_link(request.query["s"], user_id, verdict))
        except Exception as err:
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
