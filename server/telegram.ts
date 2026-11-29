// Minimal Telegram Bot API client. The token lives only in the URL path; every error string is scrubbed.
export class TgError extends Error {
  uncertain: boolean;
  constructor(msg: string, uncertain: boolean) { super(msg); this.uncertain = uncertain; }
}

export function apiBase(): string {
  const b = process.env.TELEGRAM_API_BASE; // test-only override, must be a local fake
  if (b) {
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(b)) throw new Error('TELEGRAM_API_BASE must be http://127.0.0.1:<port>');
    return b;
  }
  return 'https://api.telegram.org';
}

export function scrub(s: unknown, token: string): string {
  let t = String(s);
  if (token) t = t.split(token).join('***');
  return t.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot***');
}

export async function call(token: string, method: string, params: object, timeoutMs = 40000): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    // No response: for sendMessage the message may or may not have arrived.
    throw new TgError(scrub(`${method}: network error (${(e as Error).name})`, token), true);
  }
  let body: any;
  try { body = await res.json(); } catch { throw new TgError(`${method}: unreadable response (HTTP ${res.status})`, res.ok); }
  if (!body?.ok) {
    const retry = body?.parameters?.retry_after ? ` (retry after ${Number(body.parameters.retry_after)}s)` : '';
    throw new TgError(scrub(`${method}: Telegram error ${body?.error_code ?? res.status} ${body?.description ?? ''}${retry}`, token).slice(0, 200), false);
  }
  return body.result;
}
