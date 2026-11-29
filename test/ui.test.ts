import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initial, step, setMessages, render, paginate, clean, sendResult, CONFIRM_GUARD_MS, type State } from '../src/ui.ts';

const msgs = [{ id: 10, from: 'Ana', text: 'hello' }, { id: 11, from: 'Bo', text: 'word '.repeat(200) }];
const ready = (): State => setMessages(initial(false), msgs);
const run = (s: State, inputs: [any, number][]) => {
  const sends: any[] = [];
  for (const [i, t] of inputs) { const r = step(s, i, t); s = r.s; if (r.send) sends.push(r.send); }
  return { s, sends };
};

test('long text is paged at word boundaries and under the container limit', () => {
  const pages = paginate('word '.repeat(200));
  assert.ok(pages.length > 1);
  for (const p of pages) { assert.ok(p.length <= 250); assert.ok(!p.startsWith(' ') && !p.endsWith('wor')); }
  assert.ok(render({ ...ready(), idx: 1 }).length < 1000);
});

test('emoji and control chars are made safe; HTML is shown as plain text', () => {
  assert.equal(clean('ok \u{1F44D}\u{1F3FD} \u{1F1E7}\u{1F1F7} a\u0007b'), 'ok [emoji] [emoji] ab');
  assert.ok(render(setMessages(initial(false), [{ id: 1, from: '<b>x</b>', text: '<script>alert(1)</script>' }])).includes('<script>alert(1)</script>'));
});

test('states: loading, no messages, offline, demo tag', () => {
  assert.match(render(initial(false)), /Loading/);
  assert.match(render(setMessages(initial(false), [])), /No new messages/);
  assert.match(render({ ...ready(), conn: 'offline' }), /NO CONNECTION/);
  assert.match(render(setMessages(initial(true), msgs)), /^DEMO/);
});

test('swipe chooses, tap selects, tap confirms -> exactly one send', () => {
  const { s, sends } = run(ready(), [['tap', 0], ['down', 10], ['tap', 20], ['tap', 20 + CONFIRM_GUARD_MS], ['commit', 2000]]);
  assert.deepEqual(sends, [{ id: 10, reply: 1 }]);
  assert.equal(s.result?.state, 'sending');
  // input is locked while sending: more taps send nothing
  assert.deepEqual(run(s, [['tap', 3000], ['tap', 3100], ['commit', 3200]]).sends, []);
});

test('double tap never sends: main view, choose, confirm, and while arming', () => {
  assert.deepEqual(run(ready(), [['double', 0], ['double', 1]]).sends, []);
  assert.equal(run(ready(), [['double', 0]]).s.mode, 'read'); // does not close or move
  const atConfirm = run(ready(), [['tap', 0], ['tap', 10]]).s;
  assert.deepEqual(run(atConfirm, [['double', 2000]]).sends, []);
  // double tap reported as click + double click: the click arms, the double cancels before commit
  const r = run(atConfirm, [['tap', 2000], ['double', 2100], ['commit', 2450]]);
  assert.deepEqual(r.sends, []); assert.equal(r.s.mode, 'read');
  // a fast double tap right after entering confirm is ignored by the guard
  assert.equal(run(atConfirm, [['tap', 15]]).s.mode, 'confirm');
});

test('cancel from choose returns to reading', () => {
  assert.equal(run(ready(), [['tap', 0], ['double', 5]]).s.mode, 'read');
});

test('result states and refresh keep the current message', () => {
  let { s } = run(ready(), [['tap', 0], ['tap', 10], ['tap', 1000], ['commit', 1500]]);
  s = sendResult(s, 10, 'unknown');
  assert.match(render(s), /Unknown - check Telegram/);
  assert.match(render(sendResult(s, 10, 'failed', 'Telegram error 400')), /Failed/);
  const moved = setMessages({ ...ready(), idx: 1, page: 2 }, [msgs[1], { id: 12, from: 'C', text: 'x' }]);
  assert.equal(moved.idx, 0); assert.equal(moved.page, 2);
});
