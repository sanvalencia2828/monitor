# Heads Up Alerts - 60-second video script

Record the Even Hub simulator window. Before recording, close every window that shows a token, chat ID, phone number, private chats, or terminal environment variables. Use DEMO mode for the glasses shots (`http://127.0.0.1:5173/?demo`). For the Telegram shot, use a test chat where only the bot conversation is visible, and crop out the chat header if it shows an ID or a phone number.

| Time | On screen | Voice-over |
|---|---|---|
| 0:00-0:07 | Title card: "Heads Up Alerts - Even Realities G2" | "One message matters, but you can't take out your phone. Heads Up Alerts lets you answer it from your glasses." |
| 0:07-0:17 | Simulator, DEMO: first message with sender and "3 pending" | "It shows new text messages from one Telegram chat you choose: who sent it, the text, and how many are waiting." |
| 0:17-0:25 | Swipe down through the long DEMO message, "Page 1/2" -> "2/2" | "Long messages are split into readable pages. Swipe to scroll." |
| 0:25-0:38 | Tap -> "Choose a reply", swipe to "I'll check later", tap -> confirm screen, double tap -> back | "Tap to reply. Swipe to choose 'Seen' or 'I'll check later', tap to select. Nothing is sent until you confirm, and a double tap always cancels." |
| 0:38-0:46 | Repeat, tap to confirm -> "Sending" -> "Sent" | "Confirm, and it is sent as a reply to the original message. 'Sent' only appears when Telegram confirms it. If the result is unclear, it says so and never retries on its own." |
| 0:46-0:54 | Simple diagram or README architecture section | "It's a Telegram bot, so it only sees what Telegram gives the bot. A local backend keeps the token off the glasses and the browser, accepts one chat only, and keeps nothing on disk." |
| 0:54-1:00 | Title card + "Built with the Even Hub SDK and Claude Code" | "Heads Up Alerts. Read it, answer it, stay heads up." |

Honesty notes for the recording:
- Say or show "DEMO" whenever the demo data is on screen (the app shows it in the header).
- Show a real Telegram reply only if the real Telegram test passed. Otherwise add a caption: "Real Telegram sending: not yet verified".
- Do not show the glasses as tested hardware: this was tested in the simulator.
