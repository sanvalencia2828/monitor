// Run in YOUR terminal: prints the chats that recently messaged the bot. Does not confirm (consume) updates.
import { call } from './telegram.ts';

const token = process.env.TELEGRAM_BOT_TOKEN ?? '';
if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) { console.error('Set TELEGRAM_BOT_TOKEN first.'); process.exit(1); }
try {
  const ups: any[] = await call(token, 'getUpdates', { timeout: 0, allowed_updates: ['message'] });
  const seen = new Map<string, string>();
  for (const u of ups) {
    const c = u?.message?.chat;
    if (c) seen.set(String(c.id), `${c.type} ${c.first_name ?? c.title ?? ''} ${c.username ? '@' + c.username : ''}`.trim());
  }
  if (!seen.size) console.log('No messages yet. Send /start to your bot in a private chat, then run this again.');
  for (const [id, who] of seen) console.log(`${id}  ${who}`);
} catch (e) {
  console.error((e as Error).message); // already scrubbed by call()
  process.exit(1);
}
