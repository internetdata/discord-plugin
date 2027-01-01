import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { REST } from 'discord.js';
import { InternetData } from '@internetdata/internetdata';
import { createApp } from '../src/app.js';
import { makeLink, namedFetch, readSettings, VERSION } from '../src/verify.js';

const MEMBER = '123456789012345678';
const RULES = {
    refuse: ['vpn', 'tor', 'proxy'], refuseCountries: [], allowCountries: [], refuseNetworks: [], refuseCompanies: [],
};
const settings = {
    guildId: '111111111111111111', roleId: '222222222222222222', modChannelId: '333333333333333333',
    secret: 'test-secret', publicUrl: 'http://page', ...RULES,
};

// What the API answers a free key, with every member its client requires, and what a paid plan's answer adds to it.
const FREE = {
    is_bogon: false, is_tor: false, is_relay: false, is_anycast: false, tor: {}, relay: {}, hostname: '',
    location: {
        continent: 'NA', continent_name: 'North America', country: 'US', country_name: 'United States',
        timezone: 'America/Chicago', currency_code: 'USD', currency_name: 'US Dollar', currency_symbol: '$',
        flag_emoji: '', flag_unicode: '',
    },
    asn: {
        asn: 7922, name: 'Comcast', domain: 'comcast.com', prefix: '73.0.0.0/8', country: 'US', rpki_status: 'valid',
    },
};
const PAID = {
    ...FREE, is_vpn: false, is_hosting: false, is_smtp: false, is_bot: false, is_resproxy: false, is_dcproxy: false,
    is_ispproxy: false, is_mobproxy: false, is_pubproxy: false, is_carrier: false, vpn: {}, bot: {},
    company: { name: 'Comcast Cable, LLC', domain: 'comcast.com', type: 'isp', country: 'US' },
};
const sweden = { ...FREE.location, continent: 'EU', continent_name: 'Europe', country: 'SE', country_name: 'Sweden' };
const nowhere = { ...FREE.location, country: '', country_name: '' };
const google = { ...FREE.asn, asn: 15169, name: 'Google LLC', domain: 'google.com' };
const { is_carrier: _, ...NO_CARRIER } = PAID;
const ANSWERS = {
    '8.8.8.8': PAID,
    '45.83.91.1': { ...PAID, is_vpn: true, vpn: { provider: 'nordvpn' } },
    '185.220.101.1': { ...PAID, is_tor: true },
    '172.225.0.1': { ...PAID, is_relay: true, is_hosting: true, is_resproxy: true },
    '45.86.200.1': { ...PAID, is_ispproxy: true },
    '172.58.0.1': { ...PAID, is_carrier: true, is_resproxy: true, is_mobproxy: true },
    '172.58.0.2': { ...PAID, is_carrier: true, is_mobproxy: true, is_dcproxy: true },
    '172.58.0.3': { ...NO_CARRIER, is_resproxy: true },
    '172.58.0.4': NO_CARRIER,
    '172.58.0.5': { ...PAID, is_carrier: true, is_pubproxy: true },
    '81.88.36.1': { ...PAID, is_hosting: true, is_smtp: true },
    '66.249.66.1': { ...PAID, is_hosting: true, is_bot: true, asn: google, bot: { provider: 'google', verified: true } },
    '194.71.11.1': { ...PAID, location: sweden },
    '1.0.0.1': { ...PAID, location: nowhere },
    '73.15.1.2': FREE,
};

let roleFails = false;
// Whether Discord won't say what the member holds, as for one who left.
let memberFails = false;
// Who holds the role, as Discord keeps it.
let roles = [];
let postFails = false;
let discord;
let api;
let apiDown = false;
let calls = [];
let page;
// A link of its own for each test, since the page remembers what each came to.
let links = 0;
let link;

function listen(handler) {
    return new Promise((resolve) => {
        const server = createServer(handler);
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

before(async () => {
    // A stand-in for Discord's REST API, recording each call.
    discord = await listen((req, res) => {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
            calls.push({ method: req.method, path: req.url, body: body ? JSON.parse(body) : undefined });
            // Discord answers a role grant 204 with no body, and a message with the message.
            if (req.method === 'PUT') {
                // 'applied': Discord gives the role and still answers with an error.
                if (!roleFails || roleFails === 'applied') roles = [settings.roleId];
                res.writeHead(roleFails ? 403 : 204).end();
                roleFails = roleFails === 'once' || roleFails === 'applied' ? false : roleFails;
                return;
            }
            if (req.method === 'GET') {
                res.writeHead(memberFails ? 404 : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ roles }));
                return;
            }
            res.writeHead(postFails ? 403 : 200, { 'Content-Type': 'application/json' }).end('{"id":"1"}');
            postFails = postFails === 'once' ? false : postFails;
        });
    });
    api = await listen((req, res) => {
        const ip = decodeURIComponent(req.url.split('?')[0].split('/').pop());
        calls.push({ method: 'LOOKUP', ip, agent: req.headers['user-agent'] });
        if (apiDown) return void res.writeHead(500).end();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ip, ...ANSWERS[ip] }));
    });
    const rest = new REST({ api: `http://127.0.0.1:${discord.address().port}/api`, retries: 0 }).setToken('test');
    const client = new InternetData({
        apiKey: 'test',
        baseUrl: `http://127.0.0.1:${api.address().port}`,
        cache: false,
        fetch: namedFetch(),
    });
    page = await listen(createApp({ settings, rest, client }));
});

after(() => [discord, api, page].forEach((server) => server.close()));
beforeEach(() => {
    memberFails = false;
    calls = [];
    apiDown = false;
    roleFails = false;
    roles = [];
    Object.assign(settings, RULES);
    link = makeLink(settings, MEMBER, Date.now() + (links += 1));
});

// Opens a link as the page's proxy passes it on: `ip` is what X-Forwarded-For holds, a line each when it is a list.
function open(ip, opened = link) {
    const url = new URL(opened);
    return new Promise((resolve, reject) => {
        get({ port: page.address().port, path: url.pathname + url.search, headers: { 'X-Forwarded-For': ip } }, async (res) => {
            const chunks = await res.toArray();
            resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() });
        }).on('error', reject);
    });
}

const roleCall = () => calls.find((c) => c.method === 'PUT');
const modPath = `/api/v10/channels/${settings.modChannelId}/messages`;
const modPost = () => calls.find((c) => c.method === 'POST' && c.path === modPath);

const GIVEN_BACK = `<@${MEMBER}> verified again by the same link: they had lost the role`;
const notes = () => calls.filter((c) => c.path === modPath).map((c) => c.body.content);

test('a clean address gets the role, and the mod channel hears it', async () => {
    const { status, text } = await open('8.8.8.8');
    assert.equal(status, 200);
    assert.match(text, /verified/);
    assert.equal(roleCall().path, `/api/v10/guilds/${settings.guildId}/members/${MEMBER}/roles/${settings.roleId}`);
    assert.equal(modPost().body.content, `<@${MEMBER}> verified`);
    assert.deepEqual(modPost().body.allowed_mentions, { parse: [] });
    const { agent } = calls.find((c) => c.method === 'LOOKUP');
    assert.ok(agent.startsWith(`internetdata-discord/${VERSION} internetdata-nodejs/`), agent);
});

test('a VPN is refused, and the mod channel names its provider but never the address', async () => {
    const { status, text } = await open('45.83.91.1');
    assert.equal(status, 403);
    assert.match(text, /a VPN/);
    assert.equal(roleCall(), undefined);
    assert.equal(modPost().body.content, `<@${MEMBER}> refused: connected through a VPN (nordvpn)`);
    assert.doesNotMatch(modPost().body.content, /45\.83/);
});

test('Tor is refused', async () => {
    assert.equal((await open('185.220.101.1')).status, 403);
    assert.equal(roleCall(), undefined);
    assert.match(modPost().body.content, /refused: connected through Tor$/);
});

test('a privacy relay is allowed, and said so', async () => {
    assert.equal((await open('172.225.0.1')).status, 200);
    assert.ok(roleCall());
    assert.match(modPost().body.content, /verified, through a privacy relay, which is allowed$/);
});

test('an ISP proxy is a proxy', async () => {
    assert.equal((await open('45.86.200.1')).status, 403);
    assert.match(modPost().body.content, /refused: connected through a proxy$/);
});

test('a phone network\'s proxy is refused only as phoneproxy, a proxy server there by default', async () => {
    assert.equal((await open('172.58.0.1')).status, 200);
    assert.match(modPost().body.content, /verified, through a proxy on a phone network, which is allowed$/);
    assert.equal((await open('172.58.0.5')).status, 200, 'a public proxy there');
    assert.equal((await open('172.58.0.2')).status, 403);
    settings.refuse = ['phoneproxy'];
    assert.equal((await open('172.58.0.5')).status, 403);
    calls = [];
    assert.equal((await open('172.58.0.1')).status, 403);
    assert.match(modPost().body.content, /refused: connected through a proxy on a phone network$/);
});

test('an address that a proxy writes with its port is looked up without it', async () => {
    for (const written of ['45.83.91.1:52110', '[::ffff:45.83.91.1]:52110']) {
        calls = [];
        assert.equal((await open(written)).status, 403, written);
        assert.match(calls.find((c) => c.method === 'LOOKUP').ip, /^(::ffff:)?45\.83\.91\.1$/);
    }
    calls = [];
    await open('8.8.8.8, []:0');
    assert.match(modPost().body.content, /verified unchecked/, 'an entry with no address never gives way to the one before it');
});

test('hosting and mail servers are refused only when a server says so, and never a relay with them', async () => {
    assert.equal((await open('81.88.36.1')).status, 200);
    assert.match(modPost().body.content, /verified, through a hosting network and a mail server, which is allowed$/);
    settings.refuse = ['hosting', 'smtp'];
    const { status, text } = await open('81.88.36.1');
    assert.equal(status, 403);
    assert.match(text, /through a hosting network. Connect another way, then/);
    assert.equal((await open('172.225.0.1')).status, 200);
});

test('a refused country turns a member away, and the mod channel hears why but not which', async () => {
    settings.refuseCountries = ['NO', 'SE'];
    const { status, text } = await open('194.71.11.1');
    assert.equal(status, 403);
    assert.match(text, /This server doesn't take members from your country\./);
    assert.equal(roleCall(), undefined);
    assert.equal(modPost().body.content, `<@${MEMBER}> refused: connected from a country this server doesn't take`);
    assert.equal((await open('8.8.8.8')).status, 200);
});

test('allowed countries turn away every other one, but nobody whose country is unknown', async () => {
    settings.allowCountries = ['US'];
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.equal((await open('194.71.11.1')).status, 403);
    assert.equal((await open('1.0.0.1')).status, 200);
});

test('a refused network or company turns a member away, and the mod channel names it', async () => {
    settings.refuseNetworks = [7922];
    assert.match((await open('8.8.8.8')).text, /from your network\. Connect another way/);
    assert.match(modPost().body.content, /refused: connected from a network this server doesn't take \(AS7922 Comcast\)$/);
    settings.refuseNetworks = [];
    for (const company of ['comcast.com', 'example.com']) {
        settings.refuseCompanies = [company];
        assert.equal((await open('8.8.8.8')).status, company === 'comcast.com' ? 403 : 200, company);
    }
});

test('a bot its operator vouches for is never refused', async () => {
    Object.assign(settings, { refuse: ['hosting'], refuseNetworks: [15169] });
    assert.equal((await open('66.249.66.1')).status, 200);
});

test('what the key is not answered refuses nobody, and the log says so once', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    settings.refuseCompanies = ['comcast.com'];
    for (let i = 0; i < 2; i += 1) assert.equal((await open('73.15.1.2')).status, 200);
    const said = warn.mock.calls.map((call) => call.arguments[0].split(',')[0]);
    assert.deepEqual(said, ['a VPN refuses nobody', 'a proxy refuses nobody', 'a company refuses nobody']);
    settings.refuseNetworks = [7922];
    assert.equal((await open('73.15.1.2')).status, 403);
});

test('phoneproxy refuses nobody where the key is not told which networks are phones\'', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    settings.refuse = ['phoneproxy'];
    assert.equal((await open('172.58.0.3')).status, 200);
    assert.match(warn.mock.calls[0].arguments[0], /^a proxy on a phone network refuses nobody/);
    assert.equal((await open('172.58.0.4')).status, 200);
    assert.equal(warn.mock.callCount(), 1, 'nor needs to, with no such proxy seen');
});

test('settings are read as written, and one that can\'t be used stops the start', () => {
    const env = {
        DISCORD_TOKEN: 'x', GUILD_ID: '1', VERIFIED_ROLE_ID: '2', MOD_CHANNEL_ID: '3', LINK_SECRET: 's', PUBLIC_URL: 'http://page',
    };
    assert.deepEqual(readSettings(env).refuse, ['vpn', 'tor', 'proxy']);
    const read = readSettings({
        ...env, INTERNETDATA_REFUSE: '', INTERNETDATA_REFUSE_COUNTRIES: 'cu, IR', INTERNETDATA_REFUSE_NETWORKS: 'AS9009,212238',
        INTERNETDATA_REFUSE_COMPANIES: 'Example.com',
    });
    assert.deepEqual(
        [read.refuse, read.refuseCountries, read.refuseNetworks, read.refuseCompanies],
        [[], ['CU', 'IR'], [9009, 212238], ['example.com']],
    );
    assert.deepEqual(readSettings({ ...env, INTERNETDATA_ALLOW_COUNTRIES: 'UK' }).allowCountries, ['GB']);
    assert.deepEqual(['', undefined, '8080'].map((PORT) => readSettings({ ...env, PORT }).port), [3000, 3000, 8080]);
    const refuses = (more, message) => assert.throws(() => readSettings({ ...env, ...more }), message);
    refuses({ INTERNETDATA_REFUSE: 'vpns' }, /INTERNETDATA_REFUSE names vpns; it takes vpn, tor/);
    refuses({ INTERNETDATA_REFUSE_COUNTRIES: 'Cuba' }, /INTERNETDATA_REFUSE_COUNTRIES names Cuba/);
    refuses({ INTERNETDATA_REFUSE_NETWORKS: 'M247' }, /INTERNETDATA_REFUSE_NETWORKS names M247/);
    refuses({ INTERNETDATA_REFUSE_COUNTRIES: 'CU', INTERNETDATA_ALLOW_COUNTRIES: 'US' }, /both set/);
    refuses({ PORT: 'http' }, /PORT is http/);
});

test('an address a member writes is never the one checked', async () => {
    assert.equal((await open('8.8.8.8, 45.83.91.1')).status, 403);
    assert.equal((await open(['8.8.8.8', '45.83.91.1'])).status, 403);
});

test('a private address is not checked, and the mod channel hears what to set', async () => {
    assert.equal((await open('172.17.0.1')).status, 200);
    assert.match(modPost().body.content, /verified unchecked: the page saw a private address, so set TRUST_PROXY/);
});

test('reloading a link tells Discord nothing new, until the verdict changes', async () => {
    await Promise.all([open('45.83.91.1'), open('45.83.91.1'), open('45.83.91.1')]);
    assert.equal((await open('45.83.91.1')).status, 403);
    assert.equal(calls.filter((c) => c.path === modPath).length, 1);
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.equal(calls.filter((c) => c.path === modPath).length, 2);
    assert.ok(roleCall());
});

test('a member who lost the role gets it back from the same link, and the mod channel hears it', async () => {
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.equal(calls.filter((c) => c.method === 'PUT').length, 1, 'a reload changes nothing');
    roles = [];
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.equal(calls.filter((c) => c.method === 'PUT').length, 2);
    const notes = calls.filter((c) => c.path === modPath).map((c) => c.body.content);
    assert.deepEqual(notes, [`<@${MEMBER}> verified`, `<@${MEMBER}> verified again by the same link: they had lost the role`]);
});

test('of two opens at once, one whose role Discord refuses never hides the other from the moderators', async () => {
    roleFails = 'once';
    const opened = await Promise.all([open('8.8.8.8'), open('8.8.8.8')]);
    assert.equal(opened.some((o) => o.status === 200), modPost() !== undefined);
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.equal(calls.filter((c) => c.path === modPath).length, 1);
});

test('the mod channel hears of a role given back, though Discord didn\'t take the first message of it', async () => {
    assert.equal((await open('8.8.8.8')).status, 200);
    roles = [];
    postFails = 'once';
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.equal(calls.filter((c) => c.path === modPath).length, 3);
    assert.match(calls.filter((c) => c.path === modPath).at(-1).body.content, /verified again by the same link: they had lost the role$/);
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.equal(calls.filter((c) => c.path === modPath).length, 3);
});

test('a role given back by a call that answered with an error is still told', async () => {
    assert.equal((await open('8.8.8.8')).status, 200);
    roles = [];
    roleFails = 'applied';
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.deepEqual(notes(), [`<@${MEMBER}> verified`, GIVEN_BACK]);
});

test('an untold role given back is told at the next open, whatever that one comes to', async () => {
    assert.equal((await open('8.8.8.8')).status, 200);
    roles = [];
    postFails = 'once';
    assert.equal((await open('8.8.8.8')).status, 200);
    for (let i = 0; i < 2; i += 1) assert.equal((await open('45.83.91.1')).status, 403);
    assert.deepEqual(notes().slice(0, 3), [`<@${MEMBER}> verified`, GIVEN_BACK, GIVEN_BACK]);
    assert.equal(notes().length, 4, 'the refusal is told once, after it');
});

test('a role Discord goes on refusing is never told as given back', async () => {
    assert.equal((await open('8.8.8.8')).status, 200);
    roles = [];
    roleFails = true;
    for (let i = 0; i < 2; i += 1) assert.equal((await open('8.8.8.8')).status, 502);
    assert.equal((await open('45.83.91.1')).status, 403);
    assert.equal(notes().includes(GIVEN_BACK), false);
});

test('a role given back and a refusal are both told, though Discord won\'t say what the member holds', async () => {
    assert.equal((await open('8.8.8.8')).status, 200);
    roles = [];
    postFails = 'once';
    assert.equal((await open('8.8.8.8')).status, 200);
    memberFails = true;
    assert.equal((await open('45.83.91.1')).status, 403);
    assert.deepEqual(notes().slice(0, 3), [`<@${MEMBER}> verified`, GIVEN_BACK, GIVEN_BACK]);
    assert.match(notes().at(-1), /refused: connected through a VPN/);
});

test('a role the link didn\'t give is never told as given back', async () => {
    assert.equal((await open('8.8.8.8')).status, 200);
    roles = [];
    roleFails = 'once';
    assert.equal((await open('8.8.8.8')).status, 502);
    roles = [settings.roleId];
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.deepEqual(notes(), [`<@${MEMBER}> verified`]);
});

test('a TRUST_PROXY of every address stops the start, in IPv6\'s spelling too', () => {
    for (const trustProxy of ['::ffff:10.0.0.5/96', '0.0.0.0/1, 128.0.0.0/1', 'loopback, 2000::/3']) {
        assert.throws(() => createApp({ settings: { ...settings, trustProxy } }), /every address/, trustProxy);
    }
    createApp({ settings: { ...settings, trustProxy: 'loopback, 172.17.0.1/16, 2001:db8::1/64' }, client: new InternetData({ apiKey: 'test' }) });
});

test('a message the mod channel didn\'t take is sent again at the next open', async () => {
    postFails = true;
    assert.equal((await open('8.8.8.8')).status, 200);
    postFails = false;
    for (let i = 0; i < 2; i += 1) assert.equal((await open('8.8.8.8')).status, 200);
    assert.equal(calls.filter((c) => c.path === modPath).length, 2);
});

test('of opens at once, the next sends the message Discord didn\'t take from the first, and only that one', async () => {
    postFails = 'once';
    const opened = await Promise.all([open('8.8.8.8'), open('8.8.8.8'), open('8.8.8.8')]);
    assert.deepEqual(opened.map((o) => o.status), [200, 200, 200]);
    assert.equal(calls.filter((c) => c.path === modPath).length, 2);
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.equal(calls.filter((c) => c.path === modPath).length, 2);
});

test('a role Discord refuses to grant can be tried again', async () => {
    roleFails = true;
    assert.equal((await open('8.8.8.8')).status, 502);
    roleFails = false;
    assert.equal((await open('8.8.8.8')).status, 200);
});

test('a link that is forged, someone else\'s or expired changes nothing', async () => {
    const forged = new URL(link);
    forged.searchParams.set('u', '987654321098765432');
    assert.equal((await open('8.8.8.8', forged.href)).status, 403);
    assert.equal((await open('8.8.8.8', makeLink(settings, MEMBER, Date.now() - 16 * 60 * 1000))).status, 403);
    assert.equal((await open('8.8.8.8', 'http://page/verify')).status, 403);
    assert.deepEqual(calls, []);
});

test('a failed lookup lets the member in, and tells the moderators it went unchecked', async () => {
    apiDown = true;
    assert.equal((await open('8.8.8.8')).status, 200);
    assert.ok(roleCall());
    assert.match(modPost().body.content, /verified unchecked: the lookup failed \(server_error\)$/);
});
