# [<img src="https://s3.internetdata.io/internetdata-public/brand/mark.svg" alt="InternetData" height="28"/>](https://internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=discord-plugin) InternetData for Discord

[![license](https://img.shields.io/github/license/internetdata/discord-plugin)](LICENSE)

Keep members who connect through a VPN, Tor or a proxy out of your [Discord](https://discord.com) server until they turn it off. A bot never sees a member's address, so the bot hands each member a link to a verification page, which looks up the address it's opened from with the [InternetData](https://internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=discord-plugin) API, then grants your verified role or withholds it and tells your moderators which.

## Getting Started

Get a key at [app.internetdata.io](https://app.internetdata.io/?utm_source=readme&utm_medium=referral&utm_campaign=discord-plugin). In the [Discord Developer Portal](https://discord.com/developers/applications), create an application, copy its bot's token, and invite the bot with the `bot` scope and the Manage Roles permission. Its own role must sit above the role it grants. Then run the example in [discord.js](discord.js), with Node.js 22 or newer:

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
| `INTERNETDATA_API_KEY` | Your InternetData key. Without it, every member is verified unchecked. |
| `DISCORD_TOKEN` | The bot's token. |
| `GUILD_ID` | Your server. |
| `VERIFIED_ROLE_ID` | The role a member gets once verified. |
| `MOD_CHANNEL_ID` | Where each verdict is posted. |
| `PUBLIC_URL` | Where members reach the page, such as `https://verify.example.com`. |
| `LINK_SECRET` | A long random string that signs each member's link. |
| `PORT` | The page's port, `3000` when unset. |
| `TRUST_PROXY` | The proxies that may say where a member connects from: addresses and ranges, comma-separated, or `loopback`, a proxy on the same machine, which is the default. |
| `INTERNETDATA_REFUSE` | What refuses a member, comma-separated: `vpn`, `tor`, `relay`, `proxy` and `hosting`. `vpn,tor,proxy` when unset. |

## How it decides

- A member presses Verify and gets a link only they can see. It works for them alone, for 15 minutes.
- A refused member sees what they're connected through, such as "You're connected through a VPN. Turn it off, then open your link again."
- A relay, like iCloud Private Relay or a browser's built-in one, is a privacy feature rather than a way around a ban, so it's allowed unless you add `relay`. So are hosting networks, where cloud desktops connect from, unless you add `hosting`.
- The mod channel gets each verdict and, for a VPN, its provider when your key answers it. It never gets the member's address.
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
