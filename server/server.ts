// Local backend: polls Telegram for ONE authorized chat, keeps messages in memory only, sends fixed replies.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { guard, BACKEND_PORT } from './guard.ts';
import { call, scrub, TgError } from './telegram.ts';

const REPLIES = new Set(['Seen', "I'll check later"]);
type Msg = { id: number; from: string; text: string };
type Reply = { state: 'sending' | 'sent' | 'failed' | 'unknown'; detail?: string };

export function createApp(env: { token: string; chatId: string; key: string }) {
  const { token, chatId, key } = env;
  const pending: Msg[] = [];
  const replies = new Map<number, Reply>();
  let offset = 0;
  let stopped = false;
  const log = (s: string) => console.log(scrub(s, token));

  function ingest(updates: any[]) {
    for (const u of updates) {
      if (Number.isInteger(u?.update_id)) offset = Math.max(offset, u.update_id + 1); // confirmed on the next call
      const m = u?.message;
      if (!m || String(m.chat?.id) !== chatId || typeof m.text !== 'string' || m.text.startsWith('/') || !Number.isInteger(m.message_id)) continue; // bot commands such as /start are not messages to answer
      if (pending.some(p => p.id === m.message_id) || replies.has(m.message_id)) continue; // repeated update
      const f = m.from ?? {};
      pending.push({ id: m.message_id, from: String(f.first_name ?? f.username ?? 'Unknown').slice(0, 64), text: m.text.slice(0, 4096) });
      if (pending.length > 50) pending.shift();
    }
  }

  async function pollOnce(timeout = 25) {
    ingest(await call(token, 'getUpdates', { offset, timeout, allowed_updates: ['message'] }, (timeout + 15) * 1000));
  }

  async function loop() {
    while (!stopped) {
      try { await pollOnce(); } catch (e) { log(`poll failed: ${(e as Error).message}`); await new Promise(r => setTimeout(r, 3000)); }
    }
  }

  async function reply(id: number, text: string): Promise<{ code: number; body: object }> {
    const prev = replies.get(id);
    if (prev && prev.state !== 'failed') return { code: 409, body: prev }; // sending/sent/unknown: never a second send
    if (!pending.some(p => p.id === id)) return { code: 404, body: { state: 'failed', detail: 'Message not found' } };
    replies.set(id, { state: 'sending' });
    let r: Reply;
    try {
      await call(token, 'sendMessage', { chat_id: chatId, text, reply_parameters: { message_id: id } }, 20000);
      r = { state: 'sent' };
      pending.splice(pending.findIndex(p => p.id === id), 1);
    } catch (e) {
      const err = e as TgError;
      r = err.uncertain ? { state: 'unknown' } : { state: 'failed', detail: err.message.slice(0, 120) };
      log(`reply ${r.state}: ${err.message}`);
    }
    replies.set(id, r);
    return { code: 200, body: r };
  }

  function keyOk(h: http.IncomingHttpHeaders) {
    const got = Buffer.from(String(h['x-session-key'] ?? '')), want = Buffer.from(key);
    return got.length === want.length && timingSafeEqual(got, want);
  }

  const server = http.createServer(async (req, res) => {
    const send = (code: number, body: object) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify(body));
    };
    try {
      const why = guard(req.method, req.headers, `127.0.0.1:${(server.address() as any).port}`);
      if (why) return send(403, { error: why });
      if (!keyOk(req.headers)) return send(401, { error: 'session key required' });
      const path = (req.url ?? '').split('?')[0];
      if (req.method === 'GET' && path === '/api/messages') {
        return send(200, { messages: pending.filter(p => replies.get(p.id)?.state !== 'sending') });
      }
      if (req.method === 'POST' && path === '/api/reply') {
        let raw = '';
        for await (const c of req) { raw += c; if (raw.length > 2000) return send(413, { error: 'too large' }); }
        let b: any;
        try { b = JSON.parse(raw); } catch { return send(400, { error: 'bad json' }); }
        if (!Number.isInteger(b?.message_id) || !REPLIES.has(b?.reply)) return send(400, { error: 'bad request' });
        const r = await reply(b.message_id, b.reply); // no chat field accepted: always the authorized chat
        return send(r.code, r.body);
      }
      send(404, { error: 'not found' });
    } catch (e) {
      log(`request error: ${(e as Error).message}`);
      if (!res.headersSent) send(500, { error: 'server error' });
    }
  });

  return { server, pollOnce, loop, ingest, stop: () => { stopped = true; server.close(); } };
}

if (import.meta.main) {
  const token = process.env.TELEGRAM_BOT_TOKEN ?? '', chatId = process.env.TELEGRAM_CHAT_ID ?? '', key = process.env.HEADSUP_SESSION_KEY ?? '';
  const missing = [!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token) && 'TELEGRAM_BOT_TOKEN', !/^-?\d+$/.test(chatId) && 'TELEGRAM_CHAT_ID',
    key.length < 24 && 'HEADSUP_SESSION_KEY (24+ chars)'].filter(Boolean);
  if (missing.length) { console.error(`Missing or invalid: ${missing.join(', ')}`); process.exit(1); }
  const app = createApp({ token, chatId, key });
  app.server.listen(BACKEND_PORT, '127.0.0.1', () => console.log(`Heads Up backend on http://127.0.0.1:${BACKEND_PORT} (authorized chat set)`));
  void app.loop();
}
