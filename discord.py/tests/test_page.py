import asyncio
import ipaddress
import time
import unittest
from urllib.parse import urlsplit

import aiohttp
import discord.http
from aiohttp import web
from aiohttp.test_utils import TestServer
from internetdata.aio import AsyncInternetData

from page import create_app
from verify import NamedTransport, make_link

MEMBER = 123456789012345678
SETTINGS = {
    "guild_id": 111111111111111111, "role_id": 222222222222222222, "mod_channel_id": 333333333333333333,
    "secret": "test-secret", "public_url": "http://page", "refuse": ("vpn", "tor", "proxy"),
}

# Answers by address, as the API would, each holding every member either brand's client requires.
BASE = {
    "is_bogon": False, "is_vpn": False, "is_tor": False, "is_relay": False, "is_anycast": False,
    "tor": {}, "relay": {}, "hostname": "",
    "location": {
        "continent": "NA", "continent_name": "North America", "country": "US", "country_name": "United States",
        "timezone": "America/Chicago", "currency_code": "USD", "currency_name": "US Dollar",
        "currency_symbol": "$", "flag_emoji": "", "flag_unicode": "",
    },
    "asn": {
        "asn": 64500, "name": "Example", "domain": "example.com", "prefix": "192.0.2.0/24", "country": "US",
        "rpki_status": "valid",
    },
}
ANSWERS = {
    "45.83.91.1": {"is_vpn": True, "vpn": {"provider": "nordvpn"}},
    "185.220.101.1": {"is_tor": True},
    "172.225.0.1": {"is_relay": True},
    "8.8.8.8": {},
}


class PageTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.calls = []
        self.api_down = False
        # A stand-in for Discord's REST API, recording each call. It answers a role grant 204 with no
        # body, as Discord does, and a message with the message.
        discord_app = web.Application()
        discord_app.router.add_route("*", "/{tail:.*}", self.discord)
        self.discord_server = TestServer(discord_app, host="127.0.0.1")
        await self.discord_server.start_server()
        api_app = web.Application()
        api_app.router.add_get("/{tail:.*}", self.api)
        self.api_server = TestServer(api_app, host="127.0.0.1")
        await self.api_server.start_server()

        discord.http.Route.BASE = f"http://127.0.0.1:{self.discord_server.port}/api/v10"
        self.http = discord.http.HTTPClient(asyncio.get_running_loop())
        await self.http.static_login("test")
        self.calls.clear()
        self.lookups = AsyncInternetData(
            "test", base_url=f"http://127.0.0.1:{self.api_server.port}", cache=False, retries=0,
            transport=NamedTransport(),
        )
        settings = {**SETTINGS, "trust_proxy": [ipaddress.ip_network("127.0.0.0/8")]}
        self.page = TestServer(create_app(settings, self.http, self.lookups), host="127.0.0.1")
        await self.page.start_server()
        self.client = aiohttp.ClientSession()

    async def asyncTearDown(self):
        await self.client.close()
        await self.http.close()
        await self.lookups.aclose()
        for server in (self.page, self.api_server, self.discord_server):
            await server.close()

    async def discord(self, request):
        body = await request.json() if request.can_read_body else None
        self.calls.append({"method": request.method, "path": request.path, "body": body})
        if request.path.endswith("/users/@me"):
            return web.json_response({"id": "1", "username": "bot", "discriminator": "0", "avatar": None})
        if request.method == "PUT":
            return web.Response(status=204)
        return web.json_response({"id": "1"})

    async def api(self, request):
        ip = request.path.rsplit("/", 1)[-1]
        self.calls.append({"method": "LOOKUP", "ip": ip, "agent": request.headers.get("User-Agent")})
        if self.api_down:
            return web.Response(status=500)
        return web.json_response({**BASE, "ip": ip, **ANSWERS.get(ip, {})})

    async def open(self, ip, link=None):
        url = urlsplit(link or make_link(SETTINGS, MEMBER))
        target = f"http://127.0.0.1:{self.page.port}{url.path}?{url.query}"
        async with self.client.get(target, headers={"X-Forwarded-For": ip}) as res:
            return res.status, await res.text()

    def role_call(self):
        return next((c for c in self.calls if c["method"] == "PUT"), None)

    def mod_post(self):
        path = f"/api/v10/channels/{SETTINGS['mod_channel_id']}/messages"
        return next((c for c in self.calls if c["method"] == "POST" and c["path"] == path), None)

    async def test_clean_address_gets_the_role_and_the_mod_channel_hears_it(self):
        status, text = await self.open("8.8.8.8")
        self.assertEqual(status, 200)
        self.assertIn("verified", text)
        want = f"/api/v10/guilds/{SETTINGS['guild_id']}/members/{MEMBER}/roles/{SETTINGS['role_id']}"
        self.assertEqual(self.role_call()["path"], want)
        self.assertEqual(self.mod_post()["body"]["content"], f"<@{MEMBER}> verified")
        self.assertEqual(self.mod_post()["body"]["allowed_mentions"]["parse"], [])
        agent = next(c for c in self.calls if c["method"] == "LOOKUP")["agent"]
        self.assertRegex(agent, r"^internetdata-discord/1\.0\.0 internetdata-python/")

    async def test_vpn_is_refused_and_the_mod_channel_names_its_provider_but_never_the_address(self):
        status, text = await self.open("45.83.91.1")
        self.assertEqual(status, 403)
        self.assertIn("a VPN", text)
        self.assertIsNone(self.role_call())
        want = f"<@{MEMBER}> refused: connected through a VPN (nordvpn)"
        self.assertEqual(self.mod_post()["body"]["content"], want)

    async def test_tor_is_refused(self):
        self.assertEqual((await self.open("185.220.101.1"))[0], 403)
        self.assertIsNone(self.role_call())
        self.assertTrue(self.mod_post()["body"]["content"].endswith("refused: connected through Tor"))

    async def test_privacy_relay_is_allowed_and_said_so(self):
        self.assertEqual((await self.open("172.225.0.1"))[0], 200)
        self.assertIsNotNone(self.role_call())
        self.assertTrue(self.mod_post()["body"]["content"].endswith("verified, through a privacy relay, which is allowed"))

    async def test_forged_someone_elses_or_expired_link_changes_nothing(self):
        link = make_link(SETTINGS, MEMBER).replace(f"u={MEMBER}", "u=987654321098765432")
        self.assertEqual((await self.open("8.8.8.8", link))[0], 403)
        self.assertEqual((await self.open("8.8.8.8", make_link(SETTINGS, MEMBER, time.time() - 16 * 60)))[0], 403)
        self.assertEqual((await self.open("8.8.8.8", "http://page/verify"))[0], 403)
        self.assertEqual(self.calls, [])

    async def test_failed_lookup_lets_the_member_in_and_says_it_went_unchecked(self):
        self.api_down = True
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.assertIsNotNone(self.role_call())
        self.assertRegex(self.mod_post()["body"]["content"], r"verified unchecked: the lookup failed \(server_error\)$")


if __name__ == "__main__":
    unittest.main()
