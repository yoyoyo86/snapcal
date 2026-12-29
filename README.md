# SnapCal

Snap a photo of your food → Claude estimates calories & macros → it's logged.

```
echo 'OPENROUTER_API_KEY=sk-or-...' > .env
node server.js
# open http://localhost:3000
```

- No dependencies (Node 18+).
- Logs and goal are stored in the browser's localStorage.
- On a phone: serve over HTTPS (e.g. `cloudflared tunnel --url http://localhost:3000`), open it, and "Add to Home Screen". The camera button opens the native camera.
- Uses OpenRouter; override the model with `MODEL` (any vision-capable model, default `anthropic/claude-sonnet-4.5`).
