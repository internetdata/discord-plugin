import asyncio
import ipaddress
import itertools
import json
import time
import unittest
from contextlib import redirect_stdout
from io import StringIO
from urllib.parse import urlsplit

import aiohttp
import discord.http
from aiohttp import web
from aiohttp.test_utils import TestServer
from internetdata.aio import AsyncInternetData

from main import new_client
from page import create_app
from verify import VERSION, NamedTransport, _sign, client_address, make_link, read_link, read_settings

MEMBER = 123456789012345678
GIVEN_BACK = f"<@{MEMBER}> verified again by the same link: they had lost the role"
SETTINGS = {
    "guild_id": 111111111111111111, "role_id": 222222222222222222, "mod_channel_id": 333333333333333333,
    "secret": "test-secret", "public_url": "http://page", "refuse": ("vpn", "tor", "proxy"),
    "refuse_countries": [], "allow_countries": [], "refuse_networks": [], "refuse_companies": [],
}

# What the API answers a free key, with every member its client requires, and what a paid plan's answer adds to it.
FREE = {
    "is_bogon": False, "is_tor": False, "is_relay": False, "is_anycast": False, "tor": {}, "relay": {}, "hostname": "",
    "location": {
        "continent": "NA", "continent_name": "North America", "country": "US", "country_name": "United States",
        "timezone": "America/Chicago", "currency_code": "USD", "currency_name": "US Dollar",
        "currency_symbol": "$", "flag_emoji": "", "flag_unicode": "",
    },
    "asn": {
        "asn": 7922, "name": "Comcast", "domain": "comcast.com", "prefix": "73.0.0.0/8", "country": "US",
        "rpki_status": "valid",
    },
}
PAID = {
    **FREE, "is_vpn": False, "is_hosting": False, "is_smtp": False, "is_bot": False, "is_resproxy": False,
    "is_dcproxy": False, "is_ispproxy": False, "is_mobproxy": False, "is_pubproxy": False, "is_carrier": False,
    "vpn": {}, "bot": {},
    "company": {"name": "Comcast Cable, LLC", "domain": "comcast.com", "type": "isp", "country": "US"},
}
SWEDEN = {**FREE["location"], "continent": "EU", "continent_name": "Europe", "country": "SE", "country_name": "Sweden"}
NOWHERE = {**FREE["location"], "country": "", "country_name": ""}
GOOGLE = {**FREE["asn"], "asn": 15169, "name": "Google LLC", "domain": "google.com"}
NO_CARRIER = {flag: said for flag, said in PAID.items() if flag != "is_carrier"}
ANSWERS = {
    "8.8.8.8": PAID,
    "45.83.91.1": {**PAID, "is_vpn": True, "vpn": {"provider": "nordvpn"}},
    "185.220.101.1": {**PAID, "is_tor": True},
    "172.225.0.1": {**PAID, "is_relay": True, "is_hosting": True, "is_resproxy": True},
    "45.86.200.1": {**PAID, "is_ispproxy": True},
    "172.58.0.1": {**PAID, "is_carrier": True, "is_resproxy": True, "is_mobproxy": True},
    "172.58.0.2": {**PAID, "is_carrier": True, "is_mobproxy": True, "is_dcproxy": True},
    "172.58.0.3": {**NO_CARRIER, "is_resproxy": True},
    "172.58.0.4": NO_CARRIER,
    "172.58.0.5": {**PAID, "is_carrier": True, "is_pubproxy": True},
    "81.88.36.1": {**PAID, "is_hosting": True, "is_smtp": True},
    "66.249.66.1": {
        **PAID, "is_hosting": True, "is_bot": True, "asn": GOOGLE, "bot": {"provider": "google", "verified": True},
    },
    "194.71.11.1": {**PAID, "location": SWEDEN},
    "1.0.0.1": {**PAID, "location": NOWHERE},
    "73.15.1.2": FREE,
}


class PageTest(unittest.IsolatedAsyncioTestCase):
    # A link of its own for each test, since the page remembers what each came to.
    links = itertools.count()

    async def asyncSetUp(self):
        self.calls = []
        self.api_down = False
        self.roles = []
        self.role_fails = False
        self.post_fails = False
        # Whether Discord won't say what the member holds, as for one who left.
        self.member_fails = False
        self.link = make_link(SETTINGS, MEMBER, time.time() + next(self.links))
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
        self.settings = {**SETTINGS, "trust_proxy": [ipaddress.ip_network("127.0.0.0/8")]}
        self.page = TestServer(create_app(self.settings, self.http, self.lookups), host="127.0.0.1")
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
        if request.method == "GET":
            # discord.py reads a body as JSON only under this very type, which Discord sends, and never with a charset after it.
            return web.Response(body=json.dumps({"roles": self.roles}), status=404 if self.member_fails else 200,
                                headers={"Content-Type": "application/json"})
        if request.method == "PUT":
            # "applied": Discord gives the role and still answers with an error.
            if not self.role_fails or self.role_fails == "applied":
                self.roles = [str(SETTINGS["role_id"])]
            status = 403 if self.role_fails else 204
            self.role_fails = self.role_fails is True
            return web.Response(status=status)
        status = 403 if self.post_fails else 200
        self.post_fails = self.post_fails is True
        return web.json_response({"id": "1"}, status=status)

    async def api(self, request):
        ip = request.path.rsplit("/", 1)[-1]
        self.calls.append({"method": "LOOKUP", "ip": ip, "agent": request.headers.get("User-Agent")})
        if self.api_down:
            return web.Response(status=500)
        return web.json_response({"ip": ip, **ANSWERS[ip]})

    async def open(self, *forwarded, link=None):
        """Opens a link as the page's proxy passes it on, with a line of X-Forwarded-For for each of `forwarded`."""
        url = urlsplit(link or self.link)
        target = f"http://127.0.0.1:{self.page.port}{url.path}?{url.query}"
        async with self.client.get(target, headers=[("X-Forwarded-For", line) for line in forwarded]) as res:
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
        self.assertTrue(agent.startswith(f"internetdata-discord/{VERSION} internetdata-python/"), agent)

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

    async def test_isp_proxy_is_a_proxy(self):
        self.assertEqual((await self.open("45.86.200.1"))[0], 403)
        self.assertTrue(self.mod_post()["body"]["content"].endswith("refused: connected through a proxy"))

    async def test_a_phone_networks_proxy_is_refused_only_as_phoneproxy_a_proxy_server_there_by_default(self):
        self.assertEqual((await self.open("172.58.0.1"))[0], 200)
        allowed = "verified, through a proxy on a phone network, which is allowed"
        self.assertTrue(self.mod_post()["body"]["content"].endswith(allowed))
        self.assertEqual((await self.open("172.58.0.5"))[0], 200)
        self.assertEqual((await self.open("172.58.0.2"))[0], 403)
        self.settings["refuse"] = ("phoneproxy",)
        self.assertEqual((await self.open("172.58.0.5"))[0], 403)
        self.calls.clear()
        self.assertEqual((await self.open("172.58.0.1"))[0], 403)
        self.assertTrue(self.mod_post()["body"]["content"].endswith("connected through a proxy on a phone network"))

    async def test_hosting_and_mail_servers_are_refused_only_when_a_server_says_so_and_never_a_relay_with_them(self):
        self.assertEqual((await self.open("81.88.36.1"))[0], 200)
        want = "verified, through a hosting network and a mail server, which is allowed"
        self.assertTrue(self.mod_post()["body"]["content"].endswith(want))
        self.settings["refuse"] = ("hosting", "smtp")
        status, text = await self.open("81.88.36.1")
        self.assertEqual(status, 403)
        self.assertIn("through a hosting network. Connect another way, then", text)
        self.assertEqual((await self.open("172.225.0.1"))[0], 200)

    async def test_refused_country_turns_a_member_away_and_the_mod_channel_hears_why_but_not_which(self):
        self.settings["refuse_countries"] = ["NO", "SE"]
        status, text = await self.open("194.71.11.1")
        self.assertEqual(status, 403)
        self.assertIn("This server doesn't take members from your country.", text)
        self.assertIsNone(self.role_call())
        want = f"<@{MEMBER}> refused: connected from a country this server doesn't take"
        self.assertEqual(self.mod_post()["body"]["content"], want)
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)

    async def test_allowed_countries_turn_away_every_other_one_but_nobody_whose_country_is_unknown(self):
        self.settings["allow_countries"] = ["US"]
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.assertEqual((await self.open("194.71.11.1"))[0], 403)
        self.assertEqual((await self.open("1.0.0.1"))[0], 200)

    async def test_refused_network_or_company_turns_a_member_away_and_the_mod_channel_names_it(self):
        self.settings["refuse_networks"] = [7922]
        self.assertIn("from your network. Connect another way", (await self.open("8.8.8.8"))[1])
        want = "refused: connected from a network this server doesn't take (AS7922 Comcast)"
        self.assertTrue(self.mod_post()["body"]["content"].endswith(want))
        self.settings["refuse_networks"] = []
        for company, status in (("comcast.com", 403), ("example.com", 200)):
            self.settings["refuse_companies"] = [company]
            self.assertEqual((await self.open("8.8.8.8"))[0], status, company)

    async def test_bot_its_operator_vouches_for_is_never_refused(self):
        self.settings.update(refuse=("hosting",), refuse_networks=[15169])
        self.assertEqual((await self.open("66.249.66.1"))[0], 200)

    async def test_what_the_key_is_not_answered_refuses_nobody_and_the_log_says_so_once(self):
        self.settings["refuse_companies"] = ["comcast.com"]
        with redirect_stdout(StringIO()) as log:
            for _ in range(2):
                self.assertEqual((await self.open("73.15.1.2"))[0], 200)
        said = [line.split(",")[0] for line in log.getvalue().splitlines()]
        self.assertEqual(said, ["a VPN refuses nobody", "a proxy refuses nobody", "a company refuses nobody"])
        self.settings["refuse_networks"] = [7922]
        self.assertEqual((await self.open("73.15.1.2"))[0], 403)

    async def test_phoneproxy_refuses_nobody_where_the_key_is_not_told_which_networks_are_phones(self):
        self.settings["refuse"] = ("phoneproxy",)
        with redirect_stdout(StringIO()) as log:
            self.assertEqual((await self.open("172.58.0.3"))[0], 200)
        self.assertTrue(log.getvalue().startswith("a proxy on a phone network refuses nobody"))
        with redirect_stdout(StringIO()) as log:
            self.assertEqual((await self.open("172.58.0.4"))[0], 200)
        self.assertEqual(log.getvalue(), "", "nor needs to, with no such proxy seen")

    async def test_address_a_member_writes_is_never_the_one_checked(self):
        self.assertEqual((await self.open("8.8.8.8, 45.83.91.1"))[0], 403)
        self.assertEqual((await self.open("8.8.8.8", "45.83.91.1"))[0], 403)

    async def test_private_address_is_not_checked_and_the_mod_channel_hears_what_to_set(self):
        self.assertEqual((await self.open("172.17.0.1"))[0], 200)
        want = "verified unchecked: the page saw a private address, so set TRUST_PROXY"
        self.assertIn(want, self.mod_post()["body"]["content"])

    async def test_reloading_a_link_tells_discord_nothing_new_until_the_verdict_changes(self):
        await asyncio.gather(*(self.open("45.83.91.1") for _ in range(3)))
        self.assertEqual((await self.open("45.83.91.1"))[0], 403)
        self.assertEqual(len([c for c in self.calls if c["method"] == "POST"]), 1)
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.assertEqual(len([c for c in self.calls if c["method"] == "POST"]), 2)
        self.assertIsNotNone(self.role_call())

    async def test_member_who_lost_the_role_gets_it_back_from_the_same_link_and_the_mod_channel_hears_it(self):
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        writes = [c["method"] for c in self.calls if c["method"] in ("PUT", "POST")]
        self.assertEqual(writes, ["PUT", "POST"], "a reload changes nothing")
        self.roles = []
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        notes = [c["body"]["content"] for c in self.calls if c["method"] == "POST"]
        again = f"<@{MEMBER}> verified again by the same link: they had lost the role"
        self.assertEqual(notes, [f"<@{MEMBER}> verified", again])

    async def test_the_mod_channel_hears_of_a_role_given_back_though_discord_did_not_take_the_first_message_of_it(self):
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.roles = []
        self.post_fails = "once"
        with redirect_stdout(StringIO()):
            for _ in range(3):
                self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        posts = [c["body"]["content"] for c in self.calls if c["method"] == "POST"]
        self.assertEqual(len(posts), 3)
        self.assertTrue(posts[-1].endswith("again by the same link: they had lost the role"), posts[-1])

    def notes(self):
        return [c["body"]["content"] for c in self.calls if c["method"] == "POST"]

    async def test_a_role_given_back_by_a_call_that_answered_with_an_error_is_still_told(self):
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.roles = []
        self.role_fails = "applied"
        with redirect_stdout(StringIO()):
            self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.assertEqual(self.notes(), [f"<@{MEMBER}> verified", GIVEN_BACK])

    async def test_an_untold_role_given_back_is_told_at_the_next_open_whatever_that_one_comes_to(self):
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.roles = []
        self.post_fails = "once"
        with redirect_stdout(StringIO()):
            self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        for _ in range(2):
            self.assertEqual((await self.open("45.83.91.1"))[0], 403)
        self.assertEqual(self.notes()[:3], [f"<@{MEMBER}> verified", GIVEN_BACK, GIVEN_BACK])
        self.assertEqual(len(self.notes()), 4, "the refusal is told once, after it")

    async def test_a_role_discord_goes_on_refusing_is_never_told_as_given_back(self):
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.roles = []
        self.role_fails = True
        with redirect_stdout(StringIO()):
            for _ in range(2):
                self.assertEqual((await self.open("8.8.8.8"))[0], 502)
        self.assertEqual((await self.open("45.83.91.1"))[0], 403)
        self.assertNotIn(GIVEN_BACK, self.notes())

    async def test_a_role_given_back_and_a_refusal_are_both_told_though_discord_will_not_say_what_the_member_holds(self):
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.roles = []
        self.post_fails = "once"
        with redirect_stdout(StringIO()):
            self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.member_fails = True
        self.assertEqual((await self.open("45.83.91.1"))[0], 403)
        self.assertEqual(self.notes()[:3], [f"<@{MEMBER}> verified", GIVEN_BACK, GIVEN_BACK])
        self.assertIn("refused: connected through a VPN", self.notes()[-1])

    async def test_a_role_the_link_did_not_give_is_never_told_as_given_back(self):
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.roles = []
        self.role_fails = "once"
        with redirect_stdout(StringIO()):
            self.assertEqual((await self.open("8.8.8.8"))[0], 502)
        self.roles = [str(SETTINGS["role_id"])]
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.assertEqual(self.notes(), [f"<@{MEMBER}> verified"])

    async def test_of_two_opens_at_once_a_refused_role_never_hides_the_other_from_the_moderators(self):
        self.role_fails = "once"
        with redirect_stdout(StringIO()):
            opened = await asyncio.gather(self.open("8.8.8.8"), self.open("8.8.8.8"))
        self.assertEqual(any(status == 200 for status, _ in opened), self.mod_post() is not None)
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.assertEqual(len([c for c in self.calls if c["method"] == "POST"]), 1)

    async def test_a_message_the_mod_channel_did_not_take_is_sent_again_at_the_next_open(self):
        self.post_fails = True
        with redirect_stdout(StringIO()):
            self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.post_fails = False
        for _ in range(2):
            self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.assertEqual(len([c for c in self.calls if c["method"] == "POST"]), 2)

    async def test_of_opens_at_once_the_next_sends_the_message_discord_did_not_take_and_only_that_one(self):
        self.post_fails = "once"
        with redirect_stdout(StringIO()):
            opened = await asyncio.gather(*(self.open("8.8.8.8") for _ in range(3)))
        self.assertEqual([status for status, _ in opened], [200, 200, 200])
        self.assertEqual(len([c for c in self.calls if c["method"] == "POST"]), 2)
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.assertEqual(len([c for c in self.calls if c["method"] == "POST"]), 2)

    async def test_role_discord_refuses_to_grant_can_be_tried_again(self):
        self.role_fails = True
        with redirect_stdout(StringIO()):
            self.assertEqual((await self.open("8.8.8.8"))[0], 502)
        self.role_fails = False
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)

    async def test_forged_someone_elses_or_expired_link_changes_nothing(self):
        forged = self.link.replace(f"u={MEMBER}", "u=987654321098765432")
        expired = make_link(SETTINGS, MEMBER, time.time() - 16 * 60)
        for link in (forged, expired, "http://page/verify"):
            self.assertEqual((await self.open("8.8.8.8", link=link))[0], 403, link)
        self.assertEqual(self.calls, [])

    async def test_failed_lookup_lets_the_member_in_and_says_it_went_unchecked(self):
        self.api_down = True
        self.assertEqual((await self.open("8.8.8.8"))[0], 200)
        self.assertIsNotNone(self.role_call())
        self.assertRegex(self.mod_post()["body"]["content"], r"verified unchecked: the lookup failed \(server_error\)$")


class SettingsTest(unittest.TestCase):
    ENV = {
        "DISCORD_TOKEN": "x", "GUILD_ID": "1", "VERIFIED_ROLE_ID": "2", "MOD_CHANNEL_ID": "3", "LINK_SECRET": "s",
        "PUBLIC_URL": "http://page",
    }

    def test_settings_are_read_as_written(self):
        read = read_settings(self.ENV)
        self.assertEqual(read["refuse"], ("vpn", "tor", "proxy"))
        self.assertIn(ipaddress.ip_network("127.0.0.0/8"), read["trust_proxy"])
        read = read_settings({
            **self.ENV, "INTERNETDATA_REFUSE": "", "INTERNETDATA_REFUSE_COUNTRIES": "cu, IR",
            "INTERNETDATA_REFUSE_NETWORKS": "AS9009,212238", "INTERNETDATA_REFUSE_COMPANIES": "Example.com",
        })
        self.assertEqual(read["refuse"], [])
        self.assertEqual(read["refuse_countries"], ["CU", "IR"])
        self.assertEqual(read["refuse_networks"], [9009, 212238])
        self.assertEqual(read["refuse_companies"], ["example.com"])

    def test_blank_port_and_common_country_codes_are_taken(self):
        self.assertEqual(read_settings({**self.ENV, "PORT": ""})["port"], 3000)
        self.assertEqual(read_settings({**self.ENV, "INTERNETDATA_ALLOW_COUNTRIES": "UK"})["allow_countries"], ["GB"])

    def test_a_proxys_range_is_read_as_express_does(self):
        read = read_settings({**self.ENV, "TRUST_PROXY": "loopback, 172.17.0.1/16, ::ffff:10.0.0.5, 2001:db8::1/64"})
        for name in ("127.0.0.0/8", "172.17.0.0/16", "10.0.0.5/32", "2001:db8::/64"):
            self.assertIn(ipaddress.ip_network(name), read["trust_proxy"])

    def test_one_that_cannot_be_used_stops_the_start(self):
        for more, message in (
            ({"PORT": "http"}, "PORT is http"),
            ({"TRUST_PROXY": "localhost"}, "TRUST_PROXY takes loopback, addresses and ranges"),
            ({"TRUST_PROXY": "172.17.0.1/0"}, "172.17.0.1/0 is every address"),
            ({"TRUST_PROXY": "::ffff:10.0.0.5/96"}, "is every address"),
            ({"TRUST_PROXY": "0.0.0.0/1, 128.0.0.0/1"}, "is every address"),
            ({"TRUST_PROXY": "loopback, 2000::/3"}, "is every address"),
            ({"INTERNETDATA_REFUSE": "vpns"}, "INTERNETDATA_REFUSE names vpns; it takes vpn, tor"),
            ({"INTERNETDATA_REFUSE_COUNTRIES": "Cuba"}, "INTERNETDATA_REFUSE_COUNTRIES names Cuba"),
            ({"INTERNETDATA_REFUSE_NETWORKS": "M247"}, "INTERNETDATA_REFUSE_NETWORKS names M247"),
            ({"INTERNETDATA_REFUSE_COUNTRIES": "CU", "INTERNETDATA_ALLOW_COUNTRIES": "US"}, "both set"),
        ):
            with self.assertRaisesRegex(SystemExit, message):
                read_settings({**self.ENV, **more})


class BotTest(unittest.TestCase):
    def test_the_bot_can_be_made(self):
        self.assertTrue(new_client().intents.guilds)

    def test_a_proxy_named_as_ipv4_in_ipv6_is_trusted_as_the_ipv4(self):
        trusted = [ipaddress.ip_network("127.0.0.0/8"), ipaddress.ip_network("10.0.0.0/8")]
        self.assertEqual(client_address("127.0.0.1", "8.8.8.8, ::ffff:10.0.0.5", trusted), "8.8.8.8")
        self.assertEqual(client_address("127.0.0.1", "::ffff:8.8.8.8", trusted), "8.8.8.8")
        self.assertEqual(client_address("::ffff:127.0.0.1", "", trusted), "127.0.0.1")
        self.assertEqual(client_address("127.0.0.1", "8.8.8.8:52110, 10.0.0.5:443", trusted), "8.8.8.8")
        self.assertIsNone(client_address("127.0.0.1", "8.8.8.8, []:0", trusted))
        self.assertEqual(client_address("127.0.0.1", "[2001:db8::1]:52110", trusted), "2001:db8::1")
        self.assertIsNone(client_address("127.0.0.1", "[]", trusted))

    def test_a_link_the_node_version_signed_is_no_link_here(self):
        for unit, reads in ((1, MEMBER), (1000, None)):
            expires = int(time.time() + 600) * unit
            query = {"u": str(MEMBER), "e": str(expires), "s": _sign("s", MEMBER, expires)}
            self.assertEqual(read_link("s", query), reads)


if __name__ == "__main__":
    unittest.main()
