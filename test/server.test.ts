// Backend tests against a fake Telegram on 127.0.0.1. Also exercises the Vite dev server guard on its real port.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';

const TOKEN = '123456789:FAKEtokenFAKEtokenFAKEtokenFAKE_abc';
const CHAT = '555';
const KEY = 'k'.repeat(32);
const ORIGIN = 'http://127.0.0.1:5173';

type Mode = 'ok' | 'error' | 'drop' | 'garbage';
const tg = { calls: [] as { path: string; method: string; body: any }[], updates: [] as any[], send: 'ok' as Mode, sendDelay: 0 };
const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', c => (raw += c));
  req.on('end', async () => {
    const method = (req.url ?? '').split('/').pop()!;
    const body = JSON.parse(raw || '{}');
    tg.calls.push({ path: req.url ?? '', method, body });
    const reply = (code: number, o: object) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (method === 'getUpdates') return reply(200, { ok: true, result: tg.updates.filter(u => u.update_id >= (body.offset ?? 0)) });
    if (method === 'sendMessage') {
      if (tg.sendDelay) await new Promise(r => setTimeout(r, tg.sendDelay));
      if (tg.send === 'drop') return req.socket.destroy();
      if (tg.send === 'garbage') { res.writeHead(200); return res.end('not json'); }
      // the description echoes the URL path (with token) to prove it is scrubbed
      if (tg.send === 'error') return reply(400, { ok: false, error_code: 400, description: `Bad Request: message to be replied not found ${req.url}` });
      return reply(200, { ok: true, result: { message_id: 999 } });
    }
    reply(404, { ok: false, error_code: 404, description: 'Not Found' });
  });
});

let app: any, port = 0;
const logs: string[] = [];
const origLog = console.log;

before(async () => {
  await new Promise<void>(r => fake.listen(0, '127.0.0.1', r));
  process.env.TELEGRAM_API_BASE = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  console.log = (...a: unknown[]) => { logs.push(a.join(' ')); };
  const { createApp } = await import('../server/server.ts');
  app = createApp({ token: TOKEN, chatId: CHAT, key: KEY });
  await new Promise<void>(r => app.server.listen(0, '127.0.0.1', r));
  port = (app.server.address() as AddressInfo).port;
});
after(() => { console.log = origLog; app.stop(); fake.close(); });

const msg = (update_id: number, message_id: number, chat = CHAT, text: any = 'hi') =>
  ({ update_id, message: { message_id, date: 1, text, chat: { id: Number(chat), type: 'private' }, from: { id: 1, first_name: 'Ana' } } });

function req(method: string, path: string, opts: { headers?: Record<string, string>; body?: string; port?: number } = {}) {
  return new Promise<{ status: number; body: any; text: string }>((resolve, reject) => {
    const p = opts.port ?? port;
    const r = http.request({ host: '127.0.0.1', port: p, method, path,
      headers: { host: `127.0.0.1:${p}`, ...(opts.headers ?? {}) } }, res => {
      let t = ''; res.on('data', c => (t += c));
      res.on('end', () => { let b: any; try { b = JSON.parse(t); } catch { b = null; } resolve({ status: res.statusCode!, body: b, text: t }); });
    });
    r.on('error', reject);
    if (opts.body) r.write(opts.body);
    r.end();
  });
}
const get = (h: Record<string, string> = { 'x-session-key': KEY }) => req('GET', '/api/messages', { headers: h });
const post = (body: object, h: Record<string, string> = {}) =>
  req('POST', '/api/reply', { headers: { 'x-session-key': KEY, origin: ORIGIN, 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });

test('new message, repeated update, other chats and non-text are handled', async () => {
  tg.updates = [msg(1, 100), msg(1, 100), msg(2, 101, '777'), msg(3, 102, CHAT, null), msg(4, 103, CHAT, 'long '.repeat(500) + '\u{1F600}')];
  await app.pollOnce(0);
  await app.pollOnce(0); // same updates again (e.g. confirmation lost): no duplicates
  const r = await get();
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.messages.map((m: any) => m.id), [100, 103]);
  assert.equal(r.body.messages[0].from, 'Ana');
  assert.equal(tg.calls.filter(c => c.method === 'getUpdates').at(-1)!.body.offset, 5);
});

test('requests without the key, with a wrong key, foreign Origin/Host or non-JSON are rejected', async () => {
  assert.equal((await get({})).status, 401);
  assert.equal((await get({ 'x-session-key': 'x'.repeat(32) })).status, 401);
  assert.equal((await get({ 'x-session-key': KEY, origin: 'https://evil.example' })).status, 403);
  assert.equal((await get({ 'x-session-key': KEY, 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await req('GET', '/api/messages', { headers: { host: 'evil.example', 'x-session-key': KEY } })).status, 403);
  assert.equal((await post({ message_id: 100, reply: 'Seen' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await req('POST', '/api/reply', { headers: { 'x-session-key': KEY, 'content-type': 'application/json' }, body: '{}' })).status, 403); // no Origin
  assert.equal((await post({ message_id: 100, reply: 'Seen' }, { 'content-type': 'text/plain' })).status, 403);
  assert.equal((await post({ message_id: 100, reply: 'Anything else' })).status, 400);
  assert.equal(tg.calls.filter(c => c.method === 'sendMessage').length, 0);
});

test('chat cannot be chosen: extra fields are ignored, reply goes to the authorized chat as a reply', async () => {
  const r = await post({ message_id: 100, reply: 'Seen', chat_id: 777 });
  assert.equal(r.body.state, 'sent');
  const s = tg.calls.filter(c => c.method === 'sendMessage');
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].body, { chat_id: CHAT, text: 'Seen', reply_parameters: { message_id: 100 } });
  assert.deepEqual((await get()).body.messages.map((m: any) => m.id), [103]); // sent one leaves the queue
});

test('double send: concurrent and repeated requests produce one sendMessage', async () => {
  tg.updates = [msg(10, 200)]; await app.pollOnce(0);
  tg.sendDelay = 200;
  const before = tg.calls.filter(c => c.method === 'sendMessage').length;
  const rs = await Promise.all([post({ message_id: 200, reply: 'Seen' }), post({ message_id: 200, reply: 'Seen' }), post({ message_id: 200, reply: "I'll check later" })]);
  tg.sendDelay = 0;
  assert.equal(tg.calls.filter(c => c.method === 'sendMessage').length - before, 1);
  assert.deepEqual(rs.map(r => r.status).sort(), [200, 409, 409]);
  assert.equal(rs.filter(r => r.status === 200 && r.body.state === 'sent').length, 1);
  assert.ok((await post({ message_id: 200, reply: 'Seen' })).status >= 400); // after it was sent
  assert.equal(tg.calls.filter(c => c.method === 'sendMessage').length - before, 1);
});

test('Telegram error -> failed (no retry), token scrubbed; manual retry allowed', async () => {
  tg.updates = [msg(20, 300)]; await app.pollOnce(0);
  tg.send = 'error';
  const r = await post({ message_id: 300, reply: 'Seen' });
  assert.equal(r.body.state, 'failed');
  assert.ok(!r.text.includes(TOKEN) && !r.text.includes(TOKEN.split(':')[1]));
  tg.send = 'ok';
  assert.equal((await post({ message_id: 300, reply: 'Seen' })).body.state, 'sent'); // user chose to try again
});

test('network cut during send -> unknown, never retried', async () => {
  tg.updates = [msg(30, 400)]; await app.pollOnce(0);
  for (const mode of ['drop', 'garbage'] as Mode[]) {
    tg.send = mode;
    const id = mode === 'drop' ? 400 : 401;
    if (id === 401) { tg.updates = [msg(31, 401)]; await app.pollOnce(0); }
    const n = tg.calls.filter(c => c.method === 'sendMessage').length;
    assert.equal((await post({ message_id: id, reply: 'Seen' })).body.state, 'unknown');
    tg.send = 'ok';
    const again = await post({ message_id: id, reply: 'Seen' });
    assert.equal(again.status, 409); assert.equal(again.body.state, 'unknown');
    assert.equal(tg.calls.filter(c => c.method === 'sendMessage').length - n, 1);
  }
});

test('restart: a fresh backend has no memory of old messages (documented: pending messages can be lost)', async () => {
  const { createApp } = await import('../server/server.ts');
  const app2 = createApp({ token: TOKEN, chatId: CHAT, key: KEY });
  await new Promise<void>(r => app2.server.listen(0, '127.0.0.1', r));
  const p = (app2.server.address() as AddressInfo).port;
  const r = await req('GET', '/api/messages', { port: p, headers: { 'x-session-key': KEY } });
  assert.deepEqual(r.body.messages, []);
  app2.stop();
});

test('no secret reaches logs, responses or the request body to Telegram', () => {
  const all = logs.join('\n');
  assert.ok(!all.includes(TOKEN) && !all.includes(TOKEN.split(':')[1]) && !all.includes(KEY), all);
  assert.ok(tg.calls.every(c => !JSON.stringify(c.body).includes(TOKEN)));
  assert.ok(tg.calls.every(c => c.path.startsWith(`/bot${TOKEN}/`)));
});

test('frontend source never reads secrets or VITE_ env vars', () => {
  for (const f of ['src/main.ts', 'src/ui.ts', 'index.html']) {
    const s = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.ok(!/import\.meta\.env|VITE_|TELEGRAM_|SESSION_KEY|innerHTML/.test(s), f);
  }
});

// --- Vite dev server on its fixed port (127.0.0.1:5173) with the guard + proxy ---
let vite: ChildProcess | undefined;
async function viteUp() {
  for (let i = 0; i < 60; i++) {
    try { await req('GET', '/', { port: 5173 }); return true; } catch { await new Promise(r => setTimeout(r, 250)); }
  }
  return false;
}

test('Vite port: foreign Host/Origin rejected before the proxy; key added server-side; key not in the bundle', async t => {
  // backend on its fixed port, so the real proxy target is used
  const { createApp } = await import('../server/server.ts');
  const b = createApp({ token: TOKEN, chatId: CHAT, key: KEY });
  try { await new Promise<void>((r, j) => { b.server.once('error', j); b.server.listen(8787, '127.0.0.1', r); }); }
  catch { t.skip('port 8787 busy'); return; }
  try {
    try { await req('GET', '/', { port: 5173 }); } catch {
      vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, HEADSUP_SESSION_KEY: KEY }, stdio: 'ignore' });
    }
    assert.ok(await viteUp(), 'vite did not start');
    if (!vite) { t.diagnostic('an already-running Vite was used; it must have HEADSUP_SESSION_KEY set for the 200 checks'); }
    const v = (method: string, path: string, headers: Record<string, string> = {}, body?: string) => req(method, path, { port: 5173, headers, body });
    b.ingest([msg(50, 500)]);
    const ok = await v('GET', '/api/messages');
    if (vite) { assert.equal(ok.status, 200); assert.equal(ok.body.messages[0].id, 500); }
    assert.equal((await v('GET', '/api/messages', { host: 'evil.example:5173' })).status, 403);
    assert.equal((await v('GET', '/api/messages', { origin: 'https://evil.example' })).status, 403);
    assert.equal((await v('POST', '/api/reply', { origin: 'https://evil.example', 'content-type': 'application/json' }, '{"message_id":500,"reply":"Seen"}')).status, 403);
    assert.equal((await v('POST', '/api/reply', { 'content-type': 'application/json' }, '{"message_id":500,"reply":"Seen"}')).status, 403);
    assert.equal((await v('POST', '/api/reply', { origin: ORIGIN, 'content-type': 'text/plain' }, '{"message_id":500,"reply":"Seen"}')).status, 403);
    const sends = tg.calls.filter(c => c.method === 'sendMessage').length;
    if (vite) {
      const r = await v('POST', '/api/reply', { origin: ORIGIN, 'content-type': 'application/json', 'x-session-key': 'attacker' }, '{"message_id":500,"reply":"Seen"}');
      assert.equal(r.body.state, 'sent'); // client-sent key is dropped, proxy adds the real one
      assert.equal(tg.calls.filter(c => c.method === 'sendMessage').length, sends + 1);
    }
    const page = await v('GET', '/src/main.ts');
    assert.ok(!page.text.includes(KEY) && !page.text.includes(TOKEN));
    const cfg = await v('GET', '/@vite/env');
    assert.ok(!cfg.text.includes(KEY) && !cfg.text.includes(TOKEN));
  } finally {
    b.stop(); vite?.kill();
  }
});
