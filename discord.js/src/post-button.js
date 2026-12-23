import 'dotenv/config';
import { REST } from 'discord.js';
import { postButton } from './bot.js';

const channelId = process.argv[2];
if (!/^\d{17,20}$/.test(channelId ?? '')) {
    console.error('usage: npm run post-button -- <channel ID>');
    process.exit(1);
}
await postButton(new REST().setToken(process.env.DISCORD_TOKEN), channelId);
console.log(`posted the Verify button to ${channelId}`);
