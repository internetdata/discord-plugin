import express from 'express';
import { internetdata } from 'internetdata-express';
import { readLink, settle } from './verify.js';

// The verification page. Discord never shows a bot a member's address, so the member opens this page,
// which sees it, looks it up, and has the bot grant the role or withhold it.
export function createApp({ settings, rest, client }) {
    const app = express();
    // Only the proxies settings.trustProxy names may say where a member connects from, through
    // X-Forwarded-For: a member's own copy of that header is never read.
    app.set('trust proxy', settings.trustProxy ?? 'loopback');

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
        try {
            const verdict = await settle(rest, settings, req.memberId, req.internetdata);
            res.status(verdict.refuse ? 403 : 200).type('html').send(page(verdict.refuse
                ? `You're connected through ${verdict.label}. Turn it off, then open your link again.`
                : 'You\'re verified. You can close this page and go back to Discord.'));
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
