# How to Start Voice Claude Controller

## One Command
```bash
cd ~/repositories/voice-claude-controller
npm run go
```
The ngrok URL will appear in the terminal. Open it + `?token=dev` on your phone.

Ctrl+C to stop everything.

---

## Manual Start (2 terminals)

### Terminal 1 — App Server
```bash
cd ~/repositories/voice-claude-controller
AUTH_TOKEN=dev npm run dev
```

### Terminal 2 — Tunnel
```bash
/opt/homebrew/bin/ngrok http 3000
```

### Phone
Open the ngrok URL + `?token=dev` in Chrome, e.g.:
```
https://xxxx-xxxx.ngrok-free.app?token=dev
```

## Notes

- Both terminals must stay open
- The ngrok free URL changes each restart (check terminal 2 for the new URL)
- If the page doesn't load, make sure Terminal 1 shows "Voice Claude Controller" before starting Terminal 2
- Voice input uses OpenAI Whisper — requires `OPENAI_API_KEY` in `.env`
- To add a new project, tap + on the Projects screen and enter the absolute path
