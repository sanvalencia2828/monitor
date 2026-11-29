// Pure UI state machine and text layout for the 576x288 G2 display. No DOM, no network: unit-tested in test/ui.test.ts.

export type Msg = { id: number; from: string; text: string };
export type SendState = 'sending' | 'sent' | 'failed' | 'unknown';
export type Input = 'up' | 'down' | 'tap' | 'double';
export const REPLIES = ['Seen', "I'll check later"] as const;
export const PAGE_CHARS = 250; // shortcut: fixed char budget (font is not monospaced); tune after hardware test
export const CONFIRM_GUARD_MS = 600; // taps closer than this after entering confirm are ignored
export const ARM_MS = 450; // a confirming tap waits this long so a double tap can still cancel

export type State = {
  demo: boolean;
  conn: 'loading' | 'ok' | 'offline';
  msgs: Msg[];
  idx: number;
  page: number;
  mode: 'read' | 'choose' | 'confirm' | 'arming' | 'result';
  sel: number;
  enteredAt: number;
  result?: { id: number; state: SendState; detail?: string };
};

export const initial = (demo: boolean): State =>
  ({ demo, conn: 'loading', msgs: [], idx: 0, page: 0, mode: 'read', sel: 0, enteredAt: 0 });

/** Plain text only: drop control chars, show emoji as [emoji] (the firmware font silently drops unknown glyphs). */
export function clean(s: string): string {
  return s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\ufeff]/g, '')
    .replace(/(\p{Extended_Pictographic}|\p{Regional_Indicator})(\ufe0f|\u200d|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator})*/gu, '[emoji]')
    .replace(/[\ufe0f\u20e3]/g, '');
}

/** Split into pages of at most `n` chars, breaking at spaces/newlines when possible. */
export function paginate(text: string, n = PAGE_CHARS): string[] {
  const chars = [...clean(text).trim()];
  if (!chars.length) return ['(no text)'];
  const pages: string[] = [];
  let i = 0;
  while (i < chars.length) {
    let end = Math.min(i + n, chars.length);
    if (end < chars.length) {
      let j = end;
      while (j > i + n / 2 && !/\s/.test(chars[j])) j--;
      if (j > i + n / 2) end = j;
    }
    pages.push(chars.slice(i, end).join('').trim());
    i = end;
    while (i < chars.length && /\s/.test(chars[i])) i++;
  }
  return pages;
}

const cur = (s: State) => s.msgs[s.idx];

/** Replace the message list (from the backend or demo), keeping the current message if it still exists. */
export function setMessages(s: State, msgs: Msg[]): State {
  const id = cur(s)?.id;
  let idx = msgs.findIndex(m => m.id === id);
  const kept = idx >= 0;
  if (!kept) idx = Math.min(s.idx, Math.max(msgs.length - 1, 0));
  const busy = s.mode !== 'read' && s.mode !== 'result';
  return { ...s, conn: 'ok', msgs, idx, page: kept ? s.page : 0, ...(busy && !kept ? { mode: 'read' as const } : {}) };
}

/** Returns the new state and, when a reply is committed, the send action. */
export function step(s: State, input: Input | 'commit', now: number): { s: State; send?: { id: number; reply: number } } {
  const m = cur(s);
  switch (s.mode) {
    case 'read': {
      if (!m) return { s };
      const pages = paginate(m.text).length;
      if (input === 'down') {
        if (s.page < pages - 1) return { s: { ...s, page: s.page + 1 } };
        if (s.idx < s.msgs.length - 1) return { s: { ...s, idx: s.idx + 1, page: 0 } };
      } else if (input === 'up') {
        if (s.page > 0) return { s: { ...s, page: s.page - 1 } };
        if (s.idx > 0) return { s: { ...s, idx: s.idx - 1, page: 0 } };
      } else if (input === 'tap') {
        return { s: { ...s, mode: 'choose', sel: 0, enteredAt: now } };
      }
      return { s }; // double tap on the main view does nothing (never closes, never sends)
    }
    case 'choose':
      if (input === 'up' || input === 'down') return { s: { ...s, sel: (s.sel + 1) % REPLIES.length } };
      if (input === 'tap') return { s: { ...s, mode: 'confirm', enteredAt: now } };
      if (input === 'double') return { s: { ...s, mode: 'read' } };
      return { s };
    case 'confirm':
      if (input === 'double') return { s: { ...s, mode: 'read' } };
      if (input === 'tap' && now - s.enteredAt >= CONFIRM_GUARD_MS) return { s: { ...s, mode: 'arming', enteredAt: now } };
      return { s };
    case 'arming':
      if (input === 'double') return { s: { ...s, mode: 'read' } }; // second half of a double tap: cancel
      if (input === 'commit' && m) {
        return { s: { ...s, mode: 'result', result: { id: m.id, state: 'sending' } }, send: { id: m.id, reply: s.sel } };
      }
      return { s };
    case 'result':
      if (s.result?.state === 'sending') return { s }; // input is locked while sending
      if (input === 'tap' || input === 'double') return { s: { ...s, mode: 'read', result: undefined } };
      return { s };
  }
}

export function sendResult(s: State, id: number, state: SendState, detail?: string): State {
  return s.result?.id === id ? { ...s, result: { id, state, detail } } : s;
}

/** Text for the single full-screen text container (kept well under the 1000-char limit). */
export function render(s: State): string {
  const tag = s.demo ? 'DEMO | ' : '';
  if (s.conn === 'loading') return `${tag}Heads Up Alerts\n\nLoading...`;
  if (s.mode === 'result' && s.result) {
    const r = s.result;
    const line = r.state === 'sending' ? 'Sending...'
      : r.state === 'sent' ? (s.demo ? 'Sent (DEMO: nothing left this device).' : 'Sent. Telegram confirmed it.')
      : r.state === 'failed' ? `Failed. Not sent.${r.detail ? `\n${r.detail}` : ''}`
      : 'Unknown - check Telegram.\nIt may have arrived. Not retried.';
    return `${tag}Reply: ${REPLIES[s.sel]}\n\n${line}${r.state === 'sending' ? '' : '\n\nTap: back'}`;
  }
  const off = s.conn === 'offline' ? 'NO CONNECTION - retrying\n' : '';
  const m = cur(s);
  if (!m) return `${tag}Heads Up Alerts\n${off}\nNo new messages.`;
  const n = s.msgs.length;
  const head = `${tag}${clean(m.from).slice(0, 30)} | ${n} pending (${s.idx + 1}/${n})\n${off}`;
  if (s.mode === 'choose') {
    return `${head}\nChoose a reply:\n\n${REPLIES.map((r, i) => `${i === s.sel ? '>' : ' '} ${r}`).join('\n')}\n\nSwipe: change | Tap: select | Double tap: cancel`;
  }
  if (s.mode === 'confirm' || s.mode === 'arming') {
    return `${head}\nSend "${REPLIES[s.sel]}" as a reply?\n\nTap: send | Double tap: cancel`;
  }
  const pages = paginate(m.text);
  const p = Math.min(s.page, pages.length - 1);
  return `${head}------\n${pages[p]}\n------\nPage ${p + 1}/${pages.length} | Swipe: scroll | Tap: reply`;
}
