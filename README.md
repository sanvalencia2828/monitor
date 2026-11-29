# Heads Up Alerts

Read an important Telegram message and send a quick, confirmed reply from Even Realities G2 glasses, without taking out your phone.

Track: **Messaging & News**.

## Problem

You are in a meeting, walking, or carrying something, and one message matters. Getting the phone out to answer "Seen" is slow and rude. Heads Up Alerts shows new text messages from **one chosen Telegram chat** on the glasses and lets you answer with a fixed reply. Nothing is sent until you confirm.

## What it does

- Shows new text messages from **one authorized chat**: sender, message text, and how many messages are pending.
- Long messages are split into pages (about 250 characters, broken at word boundaries).
- Two fixed replies: **"Seen"** and **"I'll check later"**.
- Reply flow: tap to open replies, swipe to choose, tap to select, tap again to confirm. A double tap cancels at every step.
- The reply is sent **as a reply to the original message**.
- Status on the glasses: **Sending**, **Sent** (only when Telegram confirms), **Failed**, or **Unknown - check Telegram** (when it can't tell whether Telegram received it; it is never retried automatically).
- Screen states: loading, no new messages, no connection, and a **DEMO** mode with made-up messages.
- Emoji are shown as `[emoji]`, because the glasses font drops glyphs it does not have.

What it does **not** do: no AI, no voice, no free-text replies. It does not read your personal Telegram account. It is a **bot**, so it only sees what Telegram delivers to that bot. In a private chat with the bot, that means the messages you send to the bot. Messages from other chats are ignored.

## Gestures

| Screen | Swipe up/down | Tap | Double tap |
|---|---|---|---|
| Message | Previous/next page, then previous/next message | Open replies | Nothing (does not close the app, never sends) |
| Choose reply | Change reply | Select | Cancel |
| Confirm | - | Send | Cancel |
| Result | - | Back | Back |

A confirming tap waits 450 ms before sending, so a double tap that starts with a tap still cancels. Taps in the first 600 ms after the confirm screen opens are ignored. Input is locked while sending.

Note: the Even Hub guidelines ask that a double tap on the root page open the exit dialog. This app deliberately does nothing on double tap there, so a cancel gesture can never close the app by accident.

## Architecture

```
G2 glasses  <-BLE->  Even app WebView (on the phone, or the Even Hub simulator on the PC)
                       |  same-origin fetch /api/*
                       v
               Vite dev server 127.0.0.1:5173
               - rejects foreign Host / Origin, POST without the exact app Origin, non-JSON
               - drops any client-sent key, then the proxy adds the session key (read from env in Node)
                       |
                       v
               Backend 127.0.0.1:8787 (Node, no dependencies)
               - checks Host, Origin and session key (constant-time compare)
               - long-polls Telegram getUpdates; keeps messages in memory only
               - sendMessage to the authorized chat only, with reply_parameters
                       |
                       v
               Telegram Bot API (HTTPS)
```

- `src/ui.ts`: pure state machine, paging and screen text (unit tested).
- `src/main.ts`: Even Hub SDK glue: one full-screen text container, input events, polling.
- `server/server.ts`: backend. `server/guard.ts`: shared Host/Origin/JSON checks. `server/telegram.ts`: Bot API client that scrubs the token from every error.
- `server/chat-id.ts`: helper you run in your own terminal to find your chat ID.

### Security choices

- Both servers listen only on `127.0.0.1`, on fixed ports. No CORS headers are sent.
- The bot token and the session key exist only in environment variables of the Node processes. They are never in the frontend bundle (no `VITE_` variables), Git, logs, or error messages. The token only appears in the HTTPS request path to Telegram, which is never logged.
- The destination chat comes only from `TELEGRAM_CHAT_ID`. The API has no field to choose a chat.
- Message text is treated as data. It is shown as plain text on the glasses and never inserted into HTML.
- One send per original message. Concurrent or repeated requests get `409`. If the outcome is unknown (network cut, unreadable response), the state stays **Unknown** and is not retried.
- Messages are not written to disk.

## Setup

Requirements: Node 20 LTS or 22+ (tested with Node 26), Windows/macOS/Linux, a Telegram bot from @BotFather.

```bash
npm install
```

Environment variables (set them in your own terminal; never commit them):

| Variable | Used by | Meaning |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | backend, `chat-id` | Bot token from @BotFather |
| `TELEGRAM_CHAT_ID` | backend | The one chat the app reads and replies to |
| `HEADSUP_SESSION_KEY` | backend and Vite | Random string, 24+ characters, same value in both processes |

Find your chat ID: send `/start` to your bot in a private chat, then run `npm run chat-id`. It prints the chats that wrote to the bot, only in your terminal.

Run (three terminals, or start Vite from the backend's terminal so it inherits the key):

```bash
npm run server                                 # backend + Telegram
npx vite                                       # http://127.0.0.1:5173
npx evenhub-simulator http://127.0.0.1:5173    # simulator
```

Demo mode with made-up messages, no backend and no Telegram: `npx evenhub-simulator "http://127.0.0.1:5173/?demo"`.

Tests: `npm test`.

## What is real and what is simulated

| Part | Status |
|---|---|
| Glasses UI and gestures | Tested in the **official Even Hub simulator** (0.9.x) with screenshots. **Not tested on G2 hardware** (we do not have the glasses). |
| DEMO mode | Real app code with made-up messages. Nothing is sent. |
| Backend logic, security checks, double-send protection, error handling | Tested against a **simulated Telegram** server on 127.0.0.1. |
| Vite Host/Origin guard and proxy key | Tested on the real Vite dev server on port 5173. |
| Real Telegram Bot API | **PENDING** - result to be added after a manual test with a new bot. |
| On a phone (Even app) | **Not tested.** The app currently reaches the backend through the PC's `127.0.0.1`, which only works in the simulator on the same PC. See limits. |

## Tests

17 automated tests (`node:test`, `npm test`), all passing:

- new message, repeated update, messages from other chats, non-text messages, bot commands
- long text paging, emoji, HTML shown as plain text, control characters
- loading / no messages / offline / DEMO states
- swipe/tap/confirm sends exactly one reply; double tap never sends (main view, choose, confirm, and tap-then-double-tap)
- three concurrent reply requests -> one `sendMessage`
- requests without key, wrong key, foreign Host, foreign Origin, cross-site, POST without Origin, non-JSON
- chat cannot be chosen by the client; reply uses `reply_parameters`
- Telegram error -> Failed, no retry, token scrubbed
- network cut / unreadable response -> Unknown, never retried
- restart -> in-memory state is empty
- no token or key in logs, responses, frontend source or what Vite serves

Simulator checks (manual, with the simulator's automation API): paging, reply flow, DEMO send, double tap on each screen.

Not tested: G2 hardware, the Even app on a phone, real Telegram (pending), Telegram rate limit (429) against the real API, the real glasses font with non-Latin scripts.

## Limits

- **A restart can lose pending messages.** Updates are confirmed to Telegram as soon as they are read and kept only in memory, so after a restart old messages do not come back (this also prevents replying twice).
- Works with one chat. Use a private chat with the bot: in groups, bots run in privacy mode by default and do not see normal messages.
- Text messages only; photos, stickers, and edits are ignored.
- Pages use a fixed character budget because the font is not monospaced; very wide text may need the container's own scrolling.
- Running on a phone would need the backend reachable from the phone over HTTPS and listed in the `network` whitelist in `app.json`. Not done. There is no `app.json`/`.ehpk` package yet.
- Telegram stores undelivered updates for at most 24 hours.

## Prior work

Everything in this repository was written on **29 November 2026** during the hackathon, with the help of **Claude Code** (Anthropic's AI coding assistant), under my direction and review.

Existing before 23 November 2026 and used as-is (not written by me):

- [Vite](https://vitejs.dev) and [TypeScript](https://www.typescriptlang.org) (MIT / Apache-2.0)
- `@evenrealities/even_hub_sdk` 0.0.16 (MIT) and `@evenrealities/evenhub-simulator` (MIT), from Even Realities
- Node.js built-in modules (`http`, `crypto`, `node:test`)
- Telegram Bot API (Telegram's service)

No Even Hub template, starter kit, or earlier project code was used. The project was created from an empty folder.
