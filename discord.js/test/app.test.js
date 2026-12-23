import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { REST } from 'discord.js';
import { InternetData } from '@internetdata/internetdata';
import { createApp } from '../src/app.js';
import { makeLink, namedFetch } from '../src/verify.js';

const MEMBER = '123456789012345678';
const settings = {
    guildId: '111111111111111111', roleId: '222222222222222222', modChannelId: '333333333333333333',
    secret: 'test-secret', publicUrl: 'http://page', refuse: ['vpn', 'tor', 'proxy'],
};

// Answers by address, as the API would, each holding every member either brand's client requires.
const BASE = {
    is_bogon: false, is_vpn: false, is_tor: false, is_relay: false, is_anycast: false, tor: {}, relay: {}, hostname: '',
    location: {
        continent: 'NA', continent_name: 'North America', country: 'US', country_name: 'United States',
        timezone: 'America/Chicago', currency_code: 'USD', currency_name: 'US Dollar', currency_symbol: '$',
        flag_emoji: '', flag_unicode: '',
    },
    asn: {
        asn: 64500, name: 'Example', domain: 'example.com', prefix: '192.0.2.0/24', country: 'US', rpki_status: 'valid',
    },
};
const ANSWERS = {
    '45.83.91.1': { is_vpn: true, vpn: { provider: 'nordvpn' } },
    '185.220.101.1': { is_vpn: false, is_tor: true },
    '172.225.0.1': { is_vpn: false, is_relay: true },
    '8.8.8.8': { is_vpn: false },
};

let discord;
let api;
let apiDown = false;
let calls = [];
let page;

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
            if (req.method === 'PUT') return void res.writeHead(204).end();
            res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"id":"1"}');
        });
    });
    api = await listen((req, res) => {
        const ip = decodeURIComponent(req.url.split('?')[0].split('/').pop());
        calls.push({ method: 'LOOKUP', ip, agent: req.headers['user-agent'] });
        if (apiDown) return void res.writeHead(500).end();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ...BASE, ip, ...ANSWERS[ip] }));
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
beforeEach(() => { calls = []; apiDown = false; });

async function open(ip, link = makeLink(settings, MEMBER)) {
    const url = new URL(link);
    const res = await fetch(`http://127.0.0.1:${page.address().port}${url.pathname}${url.search}`, {
        headers: { 'X-Forwarded-For': ip },
    });
    return { status: res.status, text: await res.text() };
}

const roleCall = () => calls.find((c) => c.method === 'PUT');
const modPath = `/api/v10/channels/${settings.modChannelId}/messages`;
const modPost = () => calls.find((c) => c.method === 'POST' && c.path === modPath);

test('a clean address gets the role, and the mod channel hears it', async () => {
    const { status, text } = await open('8.8.8.8');
    assert.equal(status, 200);
    assert.match(text, /verified/);
    assert.equal(roleCall().path, `/api/v10/guilds/${settings.guildId}/members/${MEMBER}/roles/${settings.roleId}`);
    assert.equal(modPost().body.content, `<@${MEMBER}> verified`);
    assert.deepEqual(modPost().body.allowed_mentions, { parse: [] });
    assert.match(calls.find((c) => c.method === 'LOOKUP').agent, /^internetdata-discord\/1\.0\.0 internetdata-nodejs\//);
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

test('a link that is forged, someone else\'s or expired changes nothing', async () => {
    const link = new URL(makeLink(settings, MEMBER));
    link.searchParams.set('u', '987654321098765432');
    assert.equal((await open('8.8.8.8', link.href)).status, 403);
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
