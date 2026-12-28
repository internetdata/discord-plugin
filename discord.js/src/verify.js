import { createHmac, timingSafeEqual } from 'node:crypto';
import { Routes } from 'discord.js';

// The example's own version, held to CHANGELOG.md's newest by check.sh. The User-Agent names it first.
export const VERSION = '1.1.2';
export const USER_AGENT = `internetdata-discord/${VERSION}`;

// The two kinds of proxy that a phone running a proxy app is seen as. The rest are servers, on whatever network.
const PHONE_FLAGS = ['isResproxy', 'isMobproxy'];

// Each signal a server can refuse, the flags that raise it, and how a message names it.
const SIGNALS = {
    vpn: { flags: ['isVpn'], label: 'a VPN' },
    tor: { flags: ['isTor'], label: 'Tor' },
    relay: { flags: ['isRelay'], label: 'a privacy relay' },
    proxy: { flags: ['isDcproxy', 'isIspproxy', 'isPubproxy', ...PHONE_FLAGS], label: 'a proxy' },
    phoneproxy: { flags: PHONE_FLAGS, label: 'a proxy on a phone network' },
    hosting: { flags: ['isHosting'], label: 'a hosting network' },
    smtp: { flags: ['isSmtp'], label: 'a mail server' },
};
// Many addresses of iCloud Private Relay and company gateways are on hosting networks or seen in proxy pools as well, so
// neither counts against a relay: `relay` alone says what becomes of its people.
const NOT_FOR_RELAYS = new Set(['hosting', 'proxy', 'phoneproxy']);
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

// Codes people write for a country whose ISO one is another.
const COUNTRY_ALIASES = { UK: 'GB', EL: 'GR' };

// How long a link works once the bot hands it out.
export const LINK_TTL_MS = 15 * 60 * 1000;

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
    const country = (s) => {
        const code = s.toUpperCase();
        return /^[A-Z]{2}$/.test(code) ? COUNTRY_ALIASES[code] ?? code : undefined;
    };
    const refuseCountries = list('INTERNETDATA_REFUSE_COUNTRIES', 'two-letter country codes', country);
    const allowCountries = list('INTERNETDATA_ALLOW_COUNTRIES', 'two-letter country codes', country);
    if (refuseCountries.length && allowCountries.length) {
        throw new Error('INTERNETDATA_REFUSE_COUNTRIES and INTERNETDATA_ALLOW_COUNTRIES are both set: set one of them');
    }
    const port = Number(env.PORT?.trim() || 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PORT is ${env.PORT}, not a port`);
    return {
        apiKey: (env.INTERNETDATA_API_KEY ?? '').trim(),
        token: need('DISCORD_TOKEN'),
        guildId: need('GUILD_ID'),
        roleId: need('VERIFIED_ROLE_ID'),
        modChannelId: need('MOD_CHANNEL_ID'),
        secret: need('LINK_SECRET'),
        publicUrl: need('PUBLIC_URL').replace(/\/+$/, ''),
        port,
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

// The address in one entry of X-Forwarded-For, which some proxies, Azure's Application Gateway among them, write with a
// port, and an IPv6 one in brackets.
export function withoutPort(entry) {
    return entry.trim().replace(/^\[([^\]\s]+)\](?::\d+)?$/, '$1').replace(/^(\d+(?:\.\d+){3}):\d+$/, '$1');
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

// Whether the answer raises a signal. A phone network puts thousands of people behind one address, and one phone with a
// proxy app marks it for all of them, so there `proxy` leaves the two kinds a phone can be to `phoneproxy`.
function raises(signal, result) {
    if (result.isRelay && NOT_FOR_RELAYS.has(signal)) return false;
    if (signal === 'phoneproxy' && !result.isCarrier) return false;
    const elsewhere = signal === 'proxy' && result.isCarrier ? PHONE_FLAGS : [];
    return SIGNALS[signal].flags.some((flag) => result[flag] === true && !elsewhere.includes(flag));
}

// Whether the answer can't speak for a signal. A phone's proxy needs the phone networks too, unless the answer says that no
// such proxy was seen.
function isUnknown(signal, result) {
    const { flags } = SIGNALS[signal];
    return flags.every((flag) => result[flag] === undefined)
        || (signal === 'phoneproxy' && result.isCarrier === undefined && flags.some((flag) => result[flag] !== false));
}

// What the answer comes to: refused for the first signal the server refuses, else for the member's country, network
// or company. `unanswered` holds what the server refuses but the key isn't answered: that is unknown, never clean,
// and refuses nobody. A bot whose operator vouches for the address, such as Googlebot, is never refused.
export function decide(result, settings) {
    const raised = (signal) => raises(signal, result);
    const unanswered = settings.refuse
        .filter((signal) => isUnknown(signal, result))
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

// What one visit to the page comes to: whether the member is refused, what a refused one reads, and the note the
// moderators get. A lookup that didn't run verifies the member, and the note says so.
export function judge(settings, lookup) {
    const { result, error } = lookup ?? {};
    if (!result) {
        return { refuse: false, note: `verified unchecked: the lookup failed (${error?.kind ?? 'no address'})` };
    }
    // The address of a proxy TRUST_PROXY doesn't name, never a member's: it would pass every check.
    if (result.isBogon) {
        const note = 'verified unchecked: the page saw a private address, so set TRUST_PROXY to your proxy';
        return { refuse: false, note };
    }
    const verdict = decide(result, settings);
    sayUnanswered(verdict.unanswered);
    if (verdict.refuse) return { refuse: true, member: verdict.member, note: `refused: ${verdict.mods}` };
    const through = verdict.allowed.map((signal) => SIGNALS[signal].label).join(' and ');
    return { refuse: false, note: through ? `verified, through ${through}, which is allowed` : 'verified' };
}

// Grants the role or withholds it, and tells the mod channel either way.
// Answers whether the channel knows. The address itself is never posted: moderators see the verdict and what it
// rests on, not where the member is.
export async function settle(rest, settings, userId, { refuse, note }) {
    if (!refuse) {
        await rest.put(Routes.guildMemberRole(settings.guildId, userId, settings.roleId), {
            reason: `${USER_AGENT}: ${note}`,
        });
    }
    return rest.post(Routes.channelMessages(settings.modChannelId), {
        body: { content: `<@${userId}> ${note}`, allowed_mentions: { parse: [] } },
    }).then(() => true, (err) => {
        console.error(`couldn't post to the mod channel: ${err.message}`);
        return false;
    });
}

// A link opened again after it verified the member. One who left and rejoined has lost the role and gets it back, and so
// does one a moderator took it from, so the mod channel hears of it. Answers whether it did, or had nothing to hear. `owed`
// is a message of an earlier open that Discord didn't take.
export async function restore(rest, settings, userId, { note }, owed = false) {
    const member = await rest.get(Routes.guildMember(settings.guildId, userId));
    return (!owed && member.roles.includes(settings.roleId))
        || settle(rest, settings, userId, { refuse: false, note: `${note} again by the same link: they had lost the role` });
}
