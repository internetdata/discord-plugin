# [<img src="https://s3.internetdata.io/internetdata-public/brand/mark.svg" alt="InternetData" height="28"/>](https://internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=discord-plugin) InternetData for Discord

[![license](https://img.shields.io/github/license/internetdata/discord-plugin)](LICENSE)

Give a [Discord](https://discord.com) member a role only once you know where they connect from. You choose what turns them away: a VPN, a proxy or Tor, a country, or a network or company you name. A bot never sees a member's address, so the bot hands each member a link to a verification page, which looks up the address it's opened from with the [InternetData](https://internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=discord-plugin) API, then grants your verified role or withholds it and tells your moderators which.

## Getting Started

Get a key at [app.internetdata.io](https://app.internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=discord-plugin): a free key, with no card, checks countries, networks, Tor and privacy relays. The rest takes [a paid plan](https://internetdata.io/pricing?utm_source=readme&utm_medium=referral&utm_campaign=discord-plugin), at the volume you need.

In the [Discord Developer Portal](https://discord.com/developers/applications), create an application, copy its bot's token, and invite the bot with the `bot` scope and the View Channels, Send Messages and Manage Roles permissions. Its own role must sit above the role it grants, and a private mod channel has to let it in. Then run the example in [discord.js](discord.js), with Node.js 22 or newer:

```console
git clone --depth 1 https://github.com/internetdata/discord-plugin
cd discord-plugin/discord.js
npm install
cp .env.example .env
npm run post-button -- <channel ID>
npm start
```

Or the one in [discord.py](discord.py), with Python 3.11 or newer:

```console
git clone --depth 1 https://github.com/internetdata/discord-plugin
cd discord-plugin/discord.py
pip install -r requirements.txt
cp .env.example .env
python main.py post-button <channel ID>
python main.py
```

Fill in `.env` before the last two lines of either. `post-button` posts the Verify button once, to the channel new members can see. The page listens on `PORT` and has to be reachable at `PUBLIC_URL`, behind your reverse proxy.

## Settings

Each is a line in `.env`.

| Setting | What it does |
|---|---|
| `INTERNETDATA_API_KEY` | Your InternetData key. |
| `DISCORD_TOKEN` | The bot's token. |
| `GUILD_ID` | Your server. |
| `VERIFIED_ROLE_ID` | The role a member gets once verified. |
| `MOD_CHANNEL_ID` | Where each verdict is posted. |
| `PUBLIC_URL` | Where members reach the page, such as `https://verify.example.com`. |
| `LINK_SECRET` | A long random string that signs each member's link. |
| `PORT` | The page's port, `3000` when unset. |
| `TRUST_PROXY` | The proxies that may say where a member connects from: addresses and ranges, comma-separated, or `loopback`, a proxy on the same machine, which is the default. |
| `INTERNETDATA_REFUSE` | How a member may not connect, comma-separated: `vpn`, `tor`, `relay`, `proxy`, `phoneproxy`, `hosting` and `smtp`, a mail server. `vpn,tor,proxy` when unset. |
| `INTERNETDATA_REFUSE_COUNTRIES` | Countries whose members are refused, as two-letter codes, such as `CU,IR,KP`. |
| `INTERNETDATA_ALLOW_COUNTRIES` | The only countries whose members aren't. Set this or `INTERNETDATA_REFUSE_COUNTRIES`. |
| `INTERNETDATA_REFUSE_NETWORKS` | Networks refused, by AS number, such as `AS9009,AS212238`. |
| `INTERNETDATA_REFUSE_COMPANIES` | Companies refused, each by its domain, such as `example.com`, or by its whole name when that has no comma. |

## How it decides

- A member presses Verify and gets a link only they can see. It works for them alone, for 15 minutes.
- A refused member sees why, such as "You're connected through a VPN. Turn it off, then open your link again."
- A relay, like iCloud Private Relay or a browser's built-in one, is a privacy feature rather than a way around a ban, so it's allowed unless you add `relay`, even where its address is also seen in a proxy pool. So are hosting networks, where cloud desktops connect from, unless you add `hosting`.
- A carrier puts thousands of phones behind one address, and a single one running a proxy app, or a public proxy, marks it for all of them. So there, a residential, mobile or public proxy verifies the member and tells the mod channel. Add `phoneproxy` to refuse those too, ordinary people on that carrier included. Datacenter and ISP proxies are servers and stay refused.
- The mod channel gets each verdict and what it rests on: a VPN's provider, or the network or company on your list. It never gets the member's address or their country.
- What your key isn't answered refuses nobody, and the log says so once. Nor is anyone refused for a country that isn't known.
- When the InternetData API doesn't answer within 2.5 seconds, or answers with an error, the member is verified and the mod channel says the check didn't run: a lookup never locks people out.
- The page reads a member's address from `X-Forwarded-For` only as written by a proxy `TRUST_PROXY` names, so a member can't claim another address.

## What it sends

For each member who opens their link, the address it's opened from, with your key, to https://api.internetdata.io, naming `internetdata-discord/<version>` in the User-Agent. Nothing about the member, such as their Discord account, leaves your server. Our privacy policy is at [internetdata.io/privacy](https://internetdata.io/privacy?utm_source=readme&utm_medium=referral&utm_campaign=discord-plugin), and questions go to support@internetdata.io.

## Other Libraries

There are official InternetData client libraries available for many languages including PHP, Python, Go, Java, and Ruby. See our GitHub at https://github.com/internetdata for more.

## About InternetData

Geolocation, anonymity, ownership, network, service and domain data for any IP address, AS or domain, by API or as databases you download.

[<picture><source media="(prefers-color-scheme: dark)" srcset="https://s3.internetdata.io/internetdata-public/brand/logo-dark.svg"><img src="https://s3.internetdata.io/internetdata-public/brand/logo.svg" alt="InternetData" height="40"/></picture>](https://internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=discord-plugin)

## License

This project is licensed under the [MIT License](LICENSE).
