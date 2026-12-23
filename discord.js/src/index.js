import 'dotenv/config';
import { Client, Events, GatewayIntentBits, REST } from 'discord.js';
import { InternetData } from '@internetdata/internetdata';
import { createApp } from './app.js';
import { onInteraction } from './bot.js';
import { namedFetch, readSettings } from './verify.js';

const settings = readSettings(process.env);
if (!settings.apiKey) {
    console.error('INTERNETDATA_API_KEY is not set, so lookups can fail, which verifies the member unchecked');
}

const lookups = new InternetData({ apiKey: settings.apiKey, fetch: namedFetch() });

const rest = new REST().setToken(settings.token);
createApp({ settings, rest, client: lookups }).listen(settings.port, (err) => {
    if (err) throw err;
    console.log(`verification page on port ${settings.port}, linked as ${settings.publicUrl}/verify`);
});

// The bot needs no privileged intent: members ask for their link with the Verify button.
const bot = new Client({ intents: [GatewayIntentBits.Guilds] });
bot.on(Events.InteractionCreate, (interaction) => {
    onInteraction(interaction, settings).catch((err) => console.error(`couldn't hand out a link: ${err.message}`));
});
bot.on(Events.Error, (err) => console.error(`Discord: ${err.message}`));
bot.once(Events.ClientReady, (ready) => console.log(`signed in to Discord as ${ready.user.tag}`));
await bot.login(settings.token);
