"""The verification page. Discord never shows a bot a member's address, so the member opens this page,
which sees it, looks it up, and has the bot grant the role or withhold it."""

from aiohttp import web

from verify import client_address, read_link, settle

REFUSED_LINK = "This link has expired or isn't yours. Ask the bot for a new one."


def create_app(settings, http, lookups):
    async def verify(request):
        user_id = read_link(settings["secret"], request.query)
        if user_id is None:
            return page(REFUSED_LINK, 403)
        ip = client_address(request.remote, request.headers.get("X-Forwarded-For"), settings["trust_proxy"])
        result, error = None, None
        if ip is not None:
            try:
                result = await lookups.lookup(ip)
            except Exception as err:  # A lookup never locks a member out: settle says it went unchecked.
                error = err
        try:
            verdict = await settle(http, settings, user_id, result, error)
        except Exception as err:
            print(f"couldn't settle {user_id}: {err}")
            return page("Discord didn't take the change. Try your link again in a minute.", 502)
        if verdict["refuse"]:
            return page(f"You're connected through {verdict['label']}. Turn it off, then open your link again.", 403)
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
