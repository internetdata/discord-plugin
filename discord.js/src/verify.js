import { createHmac, timingSafeEqual } from 'node:crypto';
import { Routes } from 'discord.js';

// The example's own version, held to CHANGELOG.md's newest by check.sh. The User-Agent names it first.
export const VERSION = '1.0.0';
export const USER_AGENT = `internetdata-discord/${VERSION}`;

// Each signal a server can refuse, the flags that raise it, and how a message names it.
const SIGNALS = {
    vpn: { flags: ['isVpn'], label: 'a VPN' },
    tor: { flags: ['isTor'], label: 'Tor' },
    relay: { flags: ['isRelay'], label: 'a privacy relay' },
    proxy: { flags: ['isResproxy', 'isDcproxy', 'isIspproxy', 'isMobproxy', 'isPubproxy'], label: 'a proxy' },
    hosting: { flags: ['isHosting'], label: 'a hosting network' },
};

// A relay (iCloud Private Relay, a browser's built-in proxy) is a privacy feature, not a way round a ban,
// so it is allowed unless a server refuses it. So is hosting, where cloud desktops connect from.
const DEFAULT_REFUSE = ['vpn', 'tor', 'proxy'];

// A fetch for the SDK that names this example ahead of the SDK's own name, which it sets on the Request
// before this sees it.
export function namedFetch(fetchImpl = globalThis.fetch) {
    return (input, init) => {
        const request = new Request(input, init);
        request.headers.set('User-Agent', `${USER_AGENT} ${request.headers.get('User-Agent') ?? ''}`.trim());
        return fetchImpl(request);
    };
}

// How long a link works once the bot hands it out.
const LINK_TTL_MS = 15 * 60 * 1000;

export function readSettings(env) {
    const need = (name) => {
        const value = (env[name] ?? '').trim();
        if (!value) throw new Error(`${name} is not set`);
        return value;
    };
    const refuse = env.INTERNETDATA_REFUSE === undefined
        ? DEFAULT_REFUSE
        : env.INTERNETDATA_REFUSE.split(',').map((s) => s.trim()).filter(Boolean);
    const unknown = refuse.filter((s) => !(s in SIGNALS));
    if (unknown.length) {
        const known = Object.keys(SIGNALS).join(', ');
        throw new Error(`INTERNETDATA_REFUSE names ${unknown.join(', ')}; it takes ${known}`);
    }
    return {
        apiKey: (env.INTERNETDATA_API_KEY ?? '').trim(),
        token: need('DISCORD_TOKEN'),
        guildId: need('GUILD_ID'),
        roleId: need('VERIFIED_ROLE_ID'),
        modChannelId: need('MOD_CHANNEL_ID'),
        secret: need('LINK_SECRET'),
        publicUrl: need('PUBLIC_URL').replace(/\/+$/, ''),
        port: Number(env.PORT ?? 3000),
        trustProxy: (env.TRUST_PROXY ?? '').trim() || 'loopback',
        refuse,
    };
}

// A link names one member and expires, signed so that nobody verifies someone else.
export function makeLink({ publicUrl, secret }, userId, now = Date.now()) {
    const expires = now + LINK_TTL_MS;
    return `${publicUrl}/verify?u=${userId}&e=${expires}&s=${sign(secret, userId, expires)}`;
}

export function readLink(secret, query, now = Date.now()) {
    const { u, e, s } = query;
    if (typeof u !== 'string' || typeof e !== 'string' || typeof s !== 'string') return undefined;
    if (!/^\d{17,20}$/.test(u) || !/^\d+$/.test(e) || Number(e) < now) return undefined;
    const want = Buffer.from(sign(secret, u, e));
    const got = Buffer.from(s);
    return want.length === got.length && timingSafeEqual(want, got) ? u : undefined;
}

function sign(secret, userId, expires) {
    return createHmac('sha256', secret).update(`${userId}.${expires}`).digest('base64url');
}

// The first refused signal the answer raises. A flag the key doesn't answer is unknown, never clean,
// and refuses nothing.
export function decide(result, refuse) {
    const raised = (signal) => SIGNALS[signal].flags.some((flag) => result[flag] === true);
    const refused = refuse.find(raised);
    const allowed = Object.keys(SIGNALS).filter((s) => !refuse.includes(s) && raised(s));
    return refused ? { refuse: true, signal: refused, label: SIGNALS[refused].label } : { refuse: false, allowed };
}

// Grants the role or withholds it, and tells the mod channel either way. The address itself is never
// posted: moderators see the verdict and the provider, not where the member is.
export async function settle(rest, settings, userId, lookup) {
    const { result, error } = lookup ?? {};
    let verdict;
    let note;
    if (!result) {
        verdict = { refuse: false, allowed: [] };
        note = `verified unchecked: the lookup failed (${error?.kind ?? 'no address'})`;
    } else {
        verdict = decide(result, settings.refuse);
        const provider = result.vpn?.provider ? ` (${result.vpn.provider})` : '';
        note = verdict.refuse
            ? `refused: connected through ${verdict.label}${verdict.signal === 'vpn' ? provider : ''}`
            : verdict.allowed.length
                ? `verified, through ${verdict.allowed.map((s) => SIGNALS[s].label).join(' and ')}, which is allowed`
                : 'verified';
    }
    if (!verdict.refuse) {
        await rest.put(Routes.guildMemberRole(settings.guildId, userId, settings.roleId), {
            reason: `${USER_AGENT}: ${note}`,
        });
    }
    await rest.post(Routes.channelMessages(settings.modChannelId), {
        body: { content: `<@${userId}> ${note}`, allowed_mentions: { parse: [] } },
    }).catch((err) => console.error(`couldn't post to the mod channel: ${err.message}`));
    return { ...verdict, note };
}
