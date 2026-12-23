import { createHmac, timingSafeEqual } from 'node:crypto';
import { Routes } from 'discord.js';

// The example's own version, held to CHANGELOG.md's newest by check.sh. The User-Agent names it first.
export const VERSION = '1.0.0';
export const USER_AGENT = `internetdata-discord/${VERSION}`;

// Each signal a server can refuse, the flags that raise it, and how a message names it. A relay often runs on a
// hosting network, as iCloud Private Relay does, so one is judged as a relay alone.
const SIGNALS = {
    vpn: { flags: ['isVpn'], label: 'a VPN' },
    tor: { flags: ['isTor'], label: 'Tor' },
    relay: { flags: ['isRelay'], label: 'a privacy relay' },
    proxy: { flags: ['isResproxy', 'isDcproxy', 'isIspproxy', 'isMobproxy', 'isPubproxy'], label: 'a proxy' },
    hosting: { flags: ['isHosting'], label: 'a hosting network' },
    smtp: { flags: ['isSmtp'], label: 'a mail server' },
};
// The ones a member can switch off. From anywhere else they have to connect another way.
const SWITCHES_OFF = ['vpn', 'tor', 'relay', 'proxy'];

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
    // A setting's entries as `read` makes them, refusing to start on one it can't use rather than ignoring it.
    const list = (name, wants, read) => {
        const entries = (env[name] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        return entries.map((entry) => {
            const value = read(entry);
            if (value === undefined) throw new Error(`${name} names ${entry}; it takes ${wants}`);
            return value;
        });
    };
    const signals = Object.keys(SIGNALS);
    const refuse = list('INTERNETDATA_REFUSE', signals.join(', '), (s) => signals.find((signal) => signal === s));
    const country = (s) => (/^[a-z]{2}$/i.test(s) ? s.toUpperCase() : undefined);
    const refuseCountries = list('INTERNETDATA_REFUSE_COUNTRIES', 'two-letter country codes', country);
    const allowCountries = list('INTERNETDATA_ALLOW_COUNTRIES', 'two-letter country codes', country);
    if (refuseCountries.length && allowCountries.length) {
        throw new Error('INTERNETDATA_REFUSE_COUNTRIES and INTERNETDATA_ALLOW_COUNTRIES are both set: set one of them');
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
        refuse: env.INTERNETDATA_REFUSE === undefined ? DEFAULT_REFUSE : refuse,
        refuseCountries,
        allowCountries,
        refuseNetworks: list('INTERNETDATA_REFUSE_NETWORKS', 'AS numbers, such as AS9009', (s) => {
            const asn = /^(?:AS)?([1-9]\d{0,9})$/i.exec(s);
            return asn ? Number(asn[1]) : undefined;
        }),
        refuseCompanies: list('INTERNETDATA_REFUSE_COMPANIES', 'companies', (s) => s.toLowerCase()),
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

// What the answer comes to: refused for the first signal the server refuses, else for the member's country, network
// or company. `unanswered` holds what the server refuses but the key isn't answered: that is unknown, never clean,
// and refuses nobody. A bot whose operator vouches for the address, such as Googlebot, is never refused.
export function decide(result, settings) {
    const raised = (signal) => (signal !== 'hosting' || !result.isRelay)
        && SIGNALS[signal].flags.some((flag) => result[flag] === true);
    const unanswered = settings.refuse
        .filter((signal) => SIGNALS[signal].flags.every((flag) => result[flag] === undefined))
        .map((signal) => SIGNALS[signal].label);
    if (settings.refuseCompanies.length && result.company === undefined) unanswered.push('a company');

    const refusal = result.bot?.verified === true
        ? undefined
        : refusedSignal(settings.refuse.find(raised), result) ?? refusedList(result, settings);
    if (refusal) return { refuse: true, unanswered, ...refusal };
    const allowed = Object.keys(SIGNALS).filter((signal) => !settings.refuse.includes(signal) && raised(signal));
    return { refuse: false, unanswered, allowed };
}

// What the member and the moderators read about a refused signal.
function refusedSignal(signal, result) {
    if (!signal) return undefined;
    const { label } = SIGNALS[signal];
    const provider = signal === 'vpn' && result.vpn?.provider ? ` (${result.vpn.provider})` : '';
    return {
        member: `You're connected through ${label}. `
            + `${SWITCHES_OFF.includes(signal) ? 'Turn it off' : 'Connect another way'}, then open your link again.`,
        mods: `connected through ${label}${provider}`,
    };
}

// The same for the server's own lists. A country that isn't known is on neither kind of list, and one that is goes
// unnamed: moderators learn why a member was refused, not where they are.
function refusedList(result, { refuseCountries, allowCountries, refuseNetworks, refuseCompanies }) {
    const refused = (kind, advice, name) => ({
        member: `This server doesn't take members from your ${kind}.${advice}`,
        mods: `connected from a ${kind} this server doesn't take${name ? ` (${name})` : ''}`,
    });
    const elsewhere = ' Connect another way, then open your link again.';
    const country = result.location?.country;
    if (country && (allowCountries.length ? !allowCountries.includes(country) : refuseCountries.includes(country))) {
        return refused('country', '');
    }
    if (refuseNetworks.includes(result.asn?.asn)) {
        return refused('network', elsewhere, `AS${result.asn.asn} ${result.asn.name}`.trim());
    }
    const { name, domain } = result.company ?? {};
    if ([name, domain].some((s) => s && refuseCompanies.includes(s.toLowerCase()))) {
        return refused('company', elsewhere, name || domain);
    }
    return undefined;
}

const said = new Set();

// Says once what refuses nobody, since the key's answers leave it out.
function sayUnanswered(unanswered) {
    for (const label of unanswered.filter((one) => !said.has(one))) {
        said.add(label);
        console.warn(`${label} refuses nobody, since your key's answers leave it out.`
            + ' The plans that answer it: https://internetdata.io/pricing');
    }
}

// Grants the role or withholds it, and tells the mod channel either way. The address itself is never
// posted: moderators see the verdict and what it rests on, not where the member is.
export async function settle(rest, settings, userId, lookup) {
    const { result, error } = lookup ?? {};
    let verdict;
    let note;
    if (!result) {
        verdict = { refuse: false, allowed: [] };
        note = `verified unchecked: the lookup failed (${error?.kind ?? 'no address'})`;
    } else {
        verdict = decide(result, settings);
        sayUnanswered(verdict.unanswered);
        note = verdict.refuse
            ? `refused: ${verdict.mods}`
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
