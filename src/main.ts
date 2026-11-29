import {
  waitForEvenAppBridge, TextContainerProperty, CreateStartUpPageContainer, TextContainerUpgrade, OsEventTypeList,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk';
import { initial, step, render, setMessages, sendResult, REPLIES, ARM_MS, type Input, type Msg, type State } from './ui.ts';

const DEMO = new URLSearchParams(location.search).has('demo');
const DEMO_MSGS: Msg[] = [
  { id: 1, from: 'Alex (demo)', text: 'Are you still joining the 3pm call? Need a quick yes or no.' },
  { id: 2, from: 'Sam (demo)', text: 'Long update so you can test paging. '.repeat(3) +
      'The venue changed to the second floor, the badge desk opens at 9, and lunch moved to 12:30. ' +
      'Bring the adapter for the projector, we only have HDMI. Parking is free after 6pm but the gate closes at 10. ' +
      'If you are late, text me and I will keep a seat near the door. Thanks! \u{1f389}' },
  { id: 3, from: 'Kim (demo)', text: 'Deploy is green \u{1f44d}' },
];

let state: State = initial(DEMO);
let bridge: Awaited<ReturnType<typeof waitForEvenAppBridge>>;
let shown = '';
let armTimer: ReturnType<typeof setTimeout> | undefined;

async function paint() {
  const content = render(state);
  if (content === shown) return;
  shown = content;
  await bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'main', content }));
}

function apply(input: Input | 'commit') {
  const r = step(state, input, Date.now());
  state = r.s;
  clearTimeout(armTimer);
  if (state.mode === 'arming') armTimer = setTimeout(() => apply('commit'), ARM_MS);
  if (r.send) void send(r.send.id, r.send.reply);
  void paint();
}

async function send(id: number, reply: number) {
  let res: { state: 'sent' | 'failed' | 'unknown'; detail?: string };
  if (DEMO) {
    await new Promise(r => setTimeout(r, 700));
    res = { state: 'sent' };
  } else {
    try {
      const r = await fetch('/api/reply', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: id, reply: REPLIES[reply] }),
      });
      const body = await r.json().catch(() => ({}));
      res = body.state === 'sent' || body.state === 'failed' || body.state === 'unknown'
        ? { state: body.state, detail: typeof body.detail === 'string' ? body.detail : undefined }
        : { state: 'failed', detail: `Server error ${r.status}` };
    } catch {
      res = { state: 'unknown' }; // the request may have reached the server; never retry automatically
    }
  }
  state = sendResult(state, id, res.state, res.detail);
  if (DEMO && res.state === 'sent') state = setMessages({ ...state }, state.msgs.filter(m => m.id !== id));
  void paint();
}

async function poll() {
  if (DEMO) { if (state.conn === 'loading') state = setMessages(state, DEMO_MSGS); void paint(); return; }
  try {
    const r = await fetch('/api/messages');
    if (!r.ok) throw new Error(String(r.status));
    const body = await r.json();
    state = setMessages(state, Array.isArray(body.messages) ? body.messages : []);
  } catch {
    state = { ...state, conn: 'offline' };
  }
  void paint();
}

function toInput(e: EvenHubEvent): Input | undefined {
  const ev = e.textEvent ?? e.sysEvent ?? e.listEvent;
  if (!ev) return;
  switch (ev.eventType) {
    case OsEventTypeList.SCROLL_TOP_EVENT: return 'up';
    case OsEventTypeList.SCROLL_BOTTOM_EVENT: return 'down';
    case OsEventTypeList.DOUBLE_CLICK_EVENT: return 'double';
    case OsEventTypeList.CLICK_EVENT: case undefined: return 'tap'; // the SDK normalizes 0 (click) to undefined
  }
}

async function start() {
  bridge = await waitForEvenAppBridge();
  shown = render(state);
  await bridge.createStartUpPageContainer(new CreateStartUpPageContainer({
    containerTotalNum: 1,
    textObject: [new TextContainerProperty({
      xPosition: 0, yPosition: 0, width: 576, height: 288, borderWidth: 0, borderColor: 5, paddingLength: 6,
      containerID: 1, containerName: 'main', content: shown, isEventCapture: 1,
    })],
  }));
  bridge.onEvenHubEvent(e => { const i = toInput(e); if (i) apply(i); });
  await poll();
  setInterval(poll, 3000);
}

void start();
