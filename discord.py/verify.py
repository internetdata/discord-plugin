"""The link signing, the decision and the Discord calls behind the verification page."""

import base64
import hashlib
import hmac
import ipaddress
import os
import re
import time

import discord
import httpx
from discord.http import handle_message_parameters

# The example's own version, held to CHANGELOG.md's newest by check.sh. The User-Agent names it first.
VERSION = "1.1.3"
USER_AGENT = f"internetdata-discord/{VERSION}"

# The two kinds of proxy that a phone running a proxy app is seen as. The rest are servers, on whatever network.
PHONE_FLAGS = ("is_resproxy", "is_mobproxy")

# Each signal a server can refuse, the flags that raise it, and how a message names it.
SIGNALS = {
    "vpn": (("is_vpn",), "a VPN"),
    "tor": (("is_tor",), "Tor"),
    "relay": (("is_relay",), "a privacy relay"),
    "proxy": (("is_dcproxy", "is_ispproxy", "is_pubproxy", *PHONE_FLAGS), "a proxy"),
    "phoneproxy": (PHONE_FLAGS, "a proxy on a phone network"),
    "hosting": (("is_hosting",), "a hosting network"),
    "smtp": (("is_smtp",), "a mail server"),
}
# Many addresses of iCloud Private Relay and company gateways are on hosting networks or seen in proxy pools as well, so
# neither counts against a relay: `relay` alone says what becomes of its people.
NOT_FOR_RELAYS = {"hosting", "proxy", "phoneproxy"}
# The ones a member can switch off. From anywhere else they have to connect another way.
SWITCHES_OFF = ("vpn", "tor", "relay", "proxy")

# A relay (iCloud Private Relay, a browser's built-in proxy) is a privacy feature, not a way round a ban,
# so it is allowed unless a server refuses it. So is hosting, where cloud desktops connect from.
DEFAULT_REFUSE = ("vpn", "tor", "proxy")

# TRUST_PROXY takes addresses and ranges, and "loopback" for a proxy on the same machine, as Express does.
LOOPBACK = {"loopback": [ipaddress.ip_network("127.0.0.0/8"), ipaddress.ip_network("::1/128")]}

# Codes people write for a country whose ISO one is another.
COUNTRY_ALIASES = {"UK": "GB", "EL": "GR"}

# How long a link works once the bot hands it out.
LINK_TTL_S = 15 * 60


def read_settings(env=os.environ):
    def need(name):
        value = env.get(name, "").strip()
        if not value:
            raise SystemExit(f"{name} is not set")
        return value

    def listed(name, wants, read):
        """A setting's entries as `read` makes them, refusing to start on one it can't use rather than ignoring it."""
        entries = [e.strip() for e in env.get(name, "").split(",") if e.strip()]
        values = [read(entry) for entry in entries]
        for entry, value in zip(entries, values):
            if value is None:
                raise SystemExit(f"{name} names {entry}; it takes {wants}")
        return values

    def country(entry):
        code = entry.upper()
        return COUNTRY_ALIASES.get(code, code) if re.fullmatch(r"[A-Z]{2}", code) else None

    def network(entry):
        asn = re.fullmatch(r"(?i:AS)?([1-9]\d{0,9})", entry, re.ASCII)
        return int(asn[1]) if asn else None

    refuse = listed("INTERNETDATA_REFUSE", ", ".join(SIGNALS), lambda entry: entry if entry in SIGNALS else None)
    refuse_countries = listed("INTERNETDATA_REFUSE_COUNTRIES", "two-letter country codes", country)
    allow_countries = listed("INTERNETDATA_ALLOW_COUNTRIES", "two-letter country codes", country)
    if refuse_countries and allow_countries:
        raise SystemExit("INTERNETDATA_REFUSE_COUNTRIES and INTERNETDATA_ALLOW_COUNTRIES are both set: set one of them")
    trust = [n.strip() for n in (env.get("TRUST_PROXY", "").strip() or "loopback").split(",") if n.strip()]
    try:
        trusted = [n for name in trust for n in LOOPBACK.get(name) or [proxy_range(name)]]
    except ValueError as err:
        raise SystemExit(f"TRUST_PROXY takes loopback, addresses and ranges: {err}") from None
    # Addresses far apart, which only ranges of the whole internet hold together.
    for addresses in ("8.8.8.8", "203.0.113.1"), ("2001:4860::1", "2600::1", "2a00::1"):
        if all(any(ipaddress.ip_address(address) in network for network in trusted) for address in addresses):
            raise SystemExit("TRUST_PROXY is every address, so a member could choose the one looked up")
    port = env.get("PORT", "").strip() or "3000"
    if not re.fullmatch(r"[0-9]{1,5}", port) or not 0 < int(port) < 65536:
        raise SystemExit(f"PORT is {port}, not a port")
    return {
        "api_key": env.get("INTERNETDATA_API_KEY", "").strip(),
        "token": need("DISCORD_TOKEN"),
        "guild_id": int(need("GUILD_ID")),
        "role_id": int(need("VERIFIED_ROLE_ID")),
        "mod_channel_id": int(need("MOD_CHANNEL_ID")),
        "secret": need("LINK_SECRET"),
        "public_url": need("PUBLIC_URL").rstrip("/"),
        "port": int(port),
        "trust_proxy": trusted,
        "refuse": DEFAULT_REFUSE if env.get("INTERNETDATA_REFUSE") is None else refuse,
        "refuse_countries": refuse_countries,
        "allow_countries": allow_countries,
        "refuse_networks": listed("INTERNETDATA_REFUSE_NETWORKS", "AS numbers, such as AS9009", network),
        "refuse_companies": listed("INTERNETDATA_REFUSE_COMPANIES", "companies", str.lower),
    }


def proxy_range(name):
    """One entry of TRUST_PROXY as Express reads it: a range may have host bits set, and never holds every address."""
    network = ipaddress.ip_network(name, strict=False)
    mapped = unmapped(network.network_address)
    if mapped is not network.network_address and network.prefixlen >= 96:
        network = ipaddress.ip_network((mapped, network.prefixlen - 96))
    if network.prefixlen == 0:
        raise ValueError(f"{name} is every address, so a member could choose the one looked up")
    return network


def unmapped(address):
    """The IPv4 address in one a dual-stack proxy writes as ::ffff:10.0.0.5, and any other as it is."""
    return getattr(address, "ipv4_mapped", None) or address


class NamedTransport(httpx.AsyncBaseTransport):
    """Names this example ahead of the SDK's own name, which the SDK sets before a transport sees it."""

    def __init__(self, inner=None):
        self._inner = inner or httpx.AsyncHTTPTransport()

    async def handle_async_request(self, request):
        request.headers["User-Agent"] = f"{USER_AGENT} {request.headers.get('User-Agent', '')}".strip()
        return await self._inner.handle_async_request(request)

    async def aclose(self):
        await self._inner.aclose()


def make_link(settings, user_id, now=None):
    """A link names one member and expires, signed so that nobody verifies someone else."""
    expires = int((now if now is not None else time.time()) + LINK_TTL_S)
    return f"{settings['public_url']}/verify?u={user_id}&e={expires}&s={_sign(settings['secret'], user_id, expires)}"


def read_link(secret, query, now=None):
    u, e, s = query.get("u", ""), query.get("e", ""), query.get("s", "")
    if not re.fullmatch(r"\d{17,20}", u) or not re.fullmatch(r"\d+", e):
        return None
    left = int(e) - (now if now is not None else time.time())
    # The Node.js version signs milliseconds, which would read here as a link that lasts for ages.
    if left < 0 or left > 2 * LINK_TTL_S:
        return None
    return int(u) if hmac.compare_digest(_sign(secret, u, e), s) else None


def _sign(secret, user_id, expires):
    digest = hmac.new(secret.encode(), f"{user_id}.{expires}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


def without_port(entry):
    """The address in one entry of X-Forwarded-For, which some proxies, Azure's Application Gateway among them, write
    with a port, and an IPv6 one in brackets."""
    written = re.fullmatch(r"\[([^\]\s]+)\](?::\d+)?|(\d+(?:\.\d+){3}):\d+", entry)
    return written.group(1) or written.group(2) if written else entry


def client_address(peer, forwarded, trusted):
    """The member's address: the peer, or, when the peer is a proxy TRUST_PROXY names, X-Forwarded-For
    walked from the right past each such proxy. A member's own copy of the header is never read."""
    hops = [peer] + [h.strip() for h in reversed((forwarded or "").split(",")) if h.strip()]
    for hop in hops:
        try:
            address = unmapped(ipaddress.ip_address(without_port(hop)))
        except ValueError:
            return None
        if not any(address in network for network in trusted):
            break
    return str(address)


def decide(result, settings):
    """What the answer comes to: refused for the first signal the server refuses, else for the member's country,
    network or company. `unanswered` holds what the server refuses but the key isn't answered: that is unknown,
    never clean, and refuses nobody. A bot whose operator vouches for the address, such as Googlebot, is never
    refused."""

    # A phone network puts thousands of people behind one address, and one phone with a proxy app marks it for all of
    # them, so there `proxy` leaves the two kinds a phone can be to `phoneproxy`.
    def raised(signal):
        if result.is_relay and signal in NOT_FOR_RELAYS:
            return False
        if signal == "phoneproxy" and not result.is_carrier:
            return False
        elsewhere = PHONE_FLAGS if signal == "proxy" and result.is_carrier else ()
        return any(getattr(result, flag) is True for flag in SIGNALS[signal][0] if flag not in elsewhere)

    refuse = settings["refuse"]
    def unknown(signal):
        flags = [getattr(result, flag) for flag in SIGNALS[signal][0]]
        # A phone's proxy needs the phone networks too, unless the answer says that no such proxy was seen.
        if signal == "phoneproxy" and result.is_carrier is None:
            return any(flag is not False for flag in flags)
        return all(flag is None for flag in flags)

    unanswered = [SIGNALS[s][1] for s in refuse if unknown(s)]
    if settings["refuse_companies"] and result.company is None:
        unanswered.append("a company")

    refusal = None
    if not (result.bot is not None and result.bot.verified):
        signal = next((s for s in refuse if raised(s)), None)
        refusal = refused_signal(signal, result) if signal else refused_list(result, settings)
    if refusal:
        return {"refuse": True, "unanswered": unanswered, **refusal}
    allowed = [s for s in SIGNALS if s not in refuse and raised(s)]
    return {"refuse": False, "unanswered": unanswered, "allowed": allowed}


def refused_signal(signal, result):
    """What the member and the moderators read about a refused signal."""
    label = SIGNALS[signal][1]
    provider = result.vpn.provider if signal == "vpn" and result.vpn is not None else None
    advice = "Turn it off" if signal in SWITCHES_OFF else "Connect another way"
    return {
        "member": f"You're connected through {label}. {advice}, then open your link again.",
        "mods": f"connected through {label}{f' ({provider})' if provider else ''}",
    }


def refused_list(result, settings):
    """The same for the server's own lists. A country that isn't known is on neither kind of list, and one that is
    goes unnamed: moderators learn why a member was refused, not where they are."""

    def refused(kind, advice="", name=None):
        return {
            "member": f"This server doesn't take members from your {kind}.{advice}",
            "mods": f"connected from a {kind} this server doesn't take{f' ({name})' if name else ''}",
        }

    elsewhere = " Connect another way, then open your link again."
    country, allowed = result.location.country, settings["allow_countries"]
    if country and (country not in allowed if allowed else country in settings["refuse_countries"]):
        return refused("country")
    if result.asn.asn in settings["refuse_networks"]:
        return refused("network", elsewhere, f"AS{result.asn.asn} {result.asn.name}".strip())
    names = [n for n in (result.company.name, result.company.domain) if n] if result.company is not None else []
    if any(name.lower() in settings["refuse_companies"] for name in names):
        return refused("company", elsewhere, names[0])
    return None


_said = set()


def say_unanswered(unanswered):
    """Says once what refuses nobody, since the key's answers leave it out."""
    for label in unanswered:
        if label not in _said:
            _said.add(label)
            print(f"{label} refuses nobody, since your key's answers leave it out."
                  " The plans that answer it: https://internetdata.io/pricing")


def judge(settings, result, error):
    """What one visit to the page comes to: whether the member is refused, what a refused one reads, and the note the
    moderators get. A lookup that didn't run verifies the member, and the note says so."""
    if result is None:
        kind = getattr(error, "kind", None) or "no address"
        return {"refuse": False, "note": f"verified unchecked: the lookup failed ({kind})"}
    # The address of a proxy TRUST_PROXY doesn't name, never a member's: it would pass every check.
    if result.is_bogon:
        note = "verified unchecked: the page saw a private address, so set TRUST_PROXY to your proxy"
        return {"refuse": False, "note": note}
    verdict = decide(result, settings)
    say_unanswered(verdict["unanswered"])
    if verdict["refuse"]:
        return {"refuse": True, "member": verdict["member"], "note": f"refused: {verdict['mods']}"}
    through = " and ".join(SIGNALS[s][1] for s in verdict["allowed"])
    return {"refuse": False, "note": f"verified, through {through}, which is allowed" if through else "verified"}


async def settle(http, settings, user_id, verdict):
    """Grants the role or withholds it, and tells the mod channel either way.
    Answers whether the channel knows. The address itself is never posted: moderators see the verdict and what it
    rests on, not where the member is."""
    note = verdict["note"]
    if not verdict["refuse"]:
        await http.add_role(settings["guild_id"], user_id, settings["role_id"], reason=f"{USER_AGENT}: {note}")
    try:
        message = handle_message_parameters(
            content=f"<@{user_id}> {note}", allowed_mentions=discord.AllowedMentions.none(),
        )
        with message as params:
            await http.send_message(settings["mod_channel_id"], params=params)
    except Exception as err:  # The member is already settled, whatever became of the note.
        print(f"couldn't post to the mod channel: {err}")
        return False
    return True


async def restore(http, settings, user_id, verdict, owed=False):
    """A link opened again after it verified the member. One who left and rejoined has lost the role and gets it back,
    and so does one a moderator took it from, so the mod channel hears of it. Answers whether it did, or had nothing to
    hear. `owed` is a message of an earlier open that Discord didn't take."""
    member = await http.get_member(settings["guild_id"], user_id)
    if not owed and str(settings["role_id"]) in member["roles"]:
        return True
    note = f"{verdict['note']} again by the same link: they had lost the role"
    return await settle(http, settings, user_id, {"refuse": False, "note": note})
