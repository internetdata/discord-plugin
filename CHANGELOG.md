# Changelog

What each release changed for you, newest first. Each line is a commit's summary, linked to its full description and diff.

## 1.1.1 - 2026-12-27

### Fixes

- Tell the mod channel when a member gets the role back by opening their link again. A role a moderator took away inside the link's 15 minutes used to come back with no message ([`4f24152`](https://github.com/internetdata/discord-plugin/commit/4f24152f8dcda2621eae734f50e5e5feb5a4b00a)), ([`5691b85`](https://github.com/internetdata/discord-plugin/commit/5691b85ea6b77eb6b29032b1d0579374794dc1a3))
- discord.js: refuse to start on a `TRUST_PROXY` range of every address in IPv6's spelling, such as `::ffff:10.0.0.5/96`, which let a member choose the address looked up ([`5691b85`](https://github.com/internetdata/discord-plugin/commit/5691b85ea6b77eb6b29032b1d0579374794dc1a3))
- Take the InternetData libraries' newest versions: `@internetdata/internetdata` 3.9.1 for Node.js and `internetdata` 3.7.1 for Python ([`4f24152`](https://github.com/internetdata/discord-plugin/commit/4f24152f8dcda2621eae734f50e5e5feb5a4b00a))

## 1.1.0 - 2026-12-26

### Features

- Verify a member whose carrier's address is marked as a residential or mobile proxy, which one phone running a proxy app does to everyone behind it, and tell the mod channel. `phoneproxy` in `INTERNETDATA_REFUSE` refuses them ([`a0c91aa`](https://github.com/internetdata/discord-plugin/commit/a0c91aa3f166636b3a83cc8df4b18197b85b4938)), ([`16e0793`](https://github.com/internetdata/discord-plugin/commit/16e07936cb788f9de35d6aada9d9b48f85ddd5f6))

### Fixes

- Check members behind a proxy that writes a port with each address in `X-Forwarded-For`, as Azure's Application Gateway does: they were verified unchecked ([`a0c91aa`](https://github.com/internetdata/discord-plugin/commit/a0c91aa3f166636b3a83cc8df4b18197b85b4938))
- Take the InternetData libraries' newest versions: `@internetdata/internetdata` 3.9.0 and `internetdata-express` 2.0.15 for Node.js, and `internetdata` 3.7.0 for Python ([`a0c91aa`](https://github.com/internetdata/discord-plugin/commit/a0c91aa3f166636b3a83cc8df4b18197b85b4938))

## 1.0.2 - 2026-12-24

### Fixes

- discord.py: start. Every start stopped with `'flag_value' object has no attribute 'value'` ([`55717e6`](https://github.com/internetdata/discord-plugin/commit/55717e6876db5b5ed82949ff2cbdc856b7509020))
- discord.py: take a `TRUST_PROXY` range such as `172.17.0.1/16`, and read a proxy's `::ffff:` address as the IPv4 one it is ([`55717e6`](https://github.com/internetdata/discord-plugin/commit/55717e6876db5b5ed82949ff2cbdc856b7509020)), ([`4bde8de`](https://github.com/internetdata/discord-plugin/commit/4bde8dedec6d918bcf9561b75da00a8142f372e4))
- discord.py: refuse to start on a `TRUST_PROXY` range of every address, such as `10.0.0.1/0`, which let a member choose the address looked up ([`4bde8de`](https://github.com/internetdata/discord-plugin/commit/4bde8dedec6d918bcf9561b75da00a8142f372e4))
- discord.py: refuse a link the Node.js version signed, which never ran out ([`55717e6`](https://github.com/internetdata/discord-plugin/commit/55717e6876db5b5ed82949ff2cbdc856b7509020))
- Send the moderators' note from the next open when a link is opened twice at once and Discord doesn't take the first ([`55717e6`](https://github.com/internetdata/discord-plugin/commit/55717e6876db5b5ed82949ff2cbdc856b7509020))

## 1.0.1 - 2026-12-24

### Fixes

- A member who leaves, rejoins and opens the same link gets the role again ([`bf8ac9d`](https://github.com/internetdata/discord-plugin/commit/bf8ac9d308968aa73c93bb495e0940a56ae9b643))
- Never refuse a member on iCloud Private Relay as a proxy: `relay` alone decides about them ([`bf8ac9d`](https://github.com/internetdata/discord-plugin/commit/bf8ac9d308968aa73c93bb495e0940a56ae9b643))
- Send the mod channel's message at the next open of a link, where Discord didn't take the first ([`e44f325`](https://github.com/internetdata/discord-plugin/commit/e44f325e7457028dff5bdd673f972a6245a119c6))

## 1.0.0 - 2026-12-23

### Features

- Check members' addresses before a Discord server lets them in ([`9e17b89`](https://github.com/internetdata/discord-plugin/commit/9e17b89c9caeadfb210ab473d22d3acfd79629fe))
