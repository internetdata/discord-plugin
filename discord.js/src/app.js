import express from 'express';
import { internetdata } from 'internetdata-express';
import { grant, holdsRole, judge, LINK_TTL_MS, readLink, settle, tell, withoutPort } from './verify.js';

const FAR_APART = [['8.8.8.8', '203.0.113.1'], ['2001:4860::1', '2600::1', '2a00::1']];

// The verification page. Discord never shows a bot a member's address, so the member opens this page,
// which sees it, looks it up, and has the bot grant the role or withhold it.
export function createApp({ settings, rest, client }) {
    const app = express();
    // Only the proxies settings.trustProxy names may say where a member connects from, through
    // X-Forwarded-For: a member's own copy of that header is never read.
    app.set('trust proxy', settings.trustProxy ?? 'loopback');
    // Addresses far apart, which only ranges of the whole internet hold together: Express refuses 0.0.0.0/0 and takes
    // ::ffff:0.0.0.0/96, the same in IPv6's spelling, and two halves.
    const trusts = app.get('trust proxy fn');
    if (FAR_APART.some((addresses) => addresses.every((address) => trusts(address, 0)))) {
        throw new Error('TRUST_PROXY is every address, so a member could choose the one looked up');
    }
    app.use((req, res, next) => {
        const forwarded = req.headers['x-forwarded-for'];
        if (forwarded) req.headers['x-forwarded-for'] = forwarded.split(',').map(withoutPort).join(', ');
        next();
    });

    // What each link has told the mod channel and still owes it, and its opens in a line, so that reloading one doesn't
    // flood the channel and two opens at once don't lose its message.
    const links = new Map();
    const settleLink = (link, userId, verdict) => {
        let state = links.get(link);
        if (!state) {
            state = { last: Promise.resolve() };
            links.set(link, state);
            setTimeout(() => links.delete(link), LINK_TTL_MS).unref();
        }
        state.last = state.last.catch(() => {}).then(() => settleInTurn(state, userId, verdict));
        return state.last;
    };
    const settleInTurn = async (state, userId, verdict) => {
        const again = state.told === verdict.note && !verdict.refuse;
        const holds = () => holdsRole(rest, settings, userId);
        // An open that comes to another verdict goes on without knowing: its own message is the one that matters.
        const held = again ? await holds() : state.owed !== undefined && await holds().catch(() => false);
        if (again && !held) {
            const failed = await grant(rest, settings, userId, verdict.note).then(() => undefined, (err) => err);
            // Discord may give the role and still answer with an error, so then the member is asked after.
            if (!failed || await holds().catch(() => false)) {
                state.owed = `${verdict.note} again by the same link: they had lost the role`;
            }
            if (failed) throw failed;
        }
        // Told whatever this open comes to, but never of a role the member didn't get.
        if (state.owed !== undefined && (held || again) && await tell(rest, settings, userId, state.owed)) {
            state.owed = undefined;
        }
        if (state.told !== verdict.note) {
            // A message Discord didn't take is sent again at the next open.
            state.told = undefined;
            if (await settle(rest, settings, userId, verdict)) state.told = verdict.note;
        }
    };

    const check = internetdata({ client });
    app.get('/verify', (req, res, next) => {
        const userId = readLink(settings.secret, req.query);
        if (!userId) {
            res.status(403).type('html').send(page('This link has expired or isn\'t yours. Ask the bot for a new one.'));
            return;
        }
        req.memberId = userId;
        next();
    }, check, async (req, res) => {
        const verdict = judge(settings, req.internetdata);
        try {
            await settleLink(req.query.s, req.memberId, verdict);
            res.status(verdict.refuse ? 403 : 200).type('html').send(page(verdict.member
                ?? 'You\'re verified. You can close this page and go back to Discord.'));
        } catch (err) {
            console.error(`couldn't settle ${req.memberId}: ${err.message}`);
            res.status(502).type('html').send(page('Discord didn\'t take the change. Try your link again in a minute.'));
        }
    });
    return app;
}

function page(message) {
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">`
        + `<title>Verification</title><p style="font:18px system-ui;max-width:32em;margin:4em auto">${message}</p>`;
}
