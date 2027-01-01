# Changelog

What each release changed for you, newest first. Each line is a commit's summary, linked to its full description and diff.

## 1.1.7 - 2027-01-01

### Fixes

- Let in a public proxy on a mobile carrier's IP address by default, as a residential or mobile proxy there already was. Thousands of phones share the address, and one in nine public proxies is on one. The mod channel is told of each. To keep refusing them, add `phoneproxy` to `INTERNETDATA_REFUSE` ([`1fd7598`](https://github.com/internetdata/discord-plugin/commit/1fd759864613d698043d3f7dcd76810a8f423374))
- Take `ws` 8.23.4, which fixes two ways to stall the Node.js bot's connection to Discord ([`fb97e95`](https://github.com/internetdata/discord-plugin/commit/fb97e95dd90749d577aa674ad74cd11dd9671971))

## 1.1.6 - 2026-12-31

### Fixes

- Take the InternetData libraries' newest versions: `@internetdata/internetdata` 3.11.0 for Node.js and `internetdata` 3.8.2 for Python ([`fd49b3d`](https://github.com/internetdata/discord-plugin/commit/fd49b3dcc50ce81da76204f46e7d75ae55694754))

## 1.1.5 - 2026-12-29

### Fixes

- Let a member in at once when Discord gives the role back and still answers with an error. The page told them it had failed, though they had the role ([`240ac39`](https://github.com/internetdata/discord-plugin/commit/240ac398df3f0df66cef1972b3d57566b0227cea))
- Tell the mod channel of a role given back even when Discord won't say what the member holds. That message could go missing if their next try was refused ([`240ac39`](https://github.com/internetdata/discord-plugin/commit/240ac398df3f0df66cef1972b3d57566b0227cea))

## 1.1.4 - 2026-12-28

### Fixes

- Tell the mod channel when a link gives a role back, even if Discord answered with an error or the member's next try is refused. That message could go missing ([`20476f1`](https://github.com/internetdata/discord-plugin/commit/20476f1852a56c3e4184e193d8ee44aeabbedc63), [`302d9b1`](https://github.com/internetdata/discord-plugin/commit/302d9b1ea2b40b1c2dee611e0d82e16e9a1e2c03))
- Settle one try of a link at a time, so two at once can't tell the mod channel the same thing twice ([`20476f1`](https://github.com/internetdata/discord-plugin/commit/20476f1852a56c3e4184e193d8ee44aeabbedc63))

## 1.1.3 - 2026-12-28

### Fixes

- Take the InternetData libraries' newest versions: `@internetdata/internetdata` 3.10.0 for Node.js and `internetdata` 3.8.0 for Python ([`2dc22e2`](https://github.com/internetdata/discord-plugin/commit/2dc22e2a9e1a6bcc8dbbb4e9ee1b8772ab90e16b))

## 1.1.2 - 2026-12-28

### Fixes

- discord.js: never look up the address in front of an entry of `X-Forwarded-For` that names nobody, since a member can write that one ([`c64412c`](https://github.com/internetdata/discord-plugin/commit/c64412c287934bf1d7c2d56af6f161b2d5b5d6a4))
- Refuse to start on a `TRUST_PROXY` that adds up to all of IPv4 or IPv6, such as `0.0.0.0/1, 128.0.0.0/1` in discord.py. A member could then choose the address looked up ([`36d71a9`](https://github.com/internetdata/discord-plugin/commit/36d71a9981fd1e0418c71b61c16d18387a88538d))
- Stop saying that `phoneproxy` refuses nobody when the answer shows no such proxy ([`c64412c`](https://github.com/internetdata/discord-plugin/commit/c64412c287934bf1d7c2d56af6f161b2d5b5d6a4))
- Tell the mod channel that a member got a lost role back, when Discord didn't take that message the first time. The next one said "verified" alone ([`36d71a9`](https://github.com/internetdata/discord-plugin/commit/36d71a9981fd1e0418c71b61c16d18387a88538d))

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
