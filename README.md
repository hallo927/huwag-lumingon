# HUWAG LUMINGON

A Filipino first-person horror game for 1 to 4 players, played in the browser. Create a room, send the link, survive the night together.

Contains horror themes, flashing lightning and sudden scares. Needs a computer with a keyboard and mouse.

## Put it online (free)

1. In the Cloudflare dashboard open **Compute (Workers)**, then **Create**, then **Import a repository**, and choose this one.
2. Keep the settings it finds: no build command, deploy command `npx wrangler deploy`.
3. Press **Deploy**. The address ends in `workers.dev`. Every later push to `main` updates it.

It uses only what the Workers Free plan includes. If a day's free limit is reached, online rooms stop until it resets (00:00 UTC). It does not start charging.

## What is where

- `public/`: the built game. Made by `build.py` from the Godot project, which is not in this repository.
- `src/room.js`: one room. `src/index.js`: the Cloudflare entry point.
- `web/`: the page, and `comms.js` (chat, voice, walkie-talkie).
- `test/`: `npm test` for the room server. `browsers.py` and `voice.py` use real browsers.
- `npm run local`: run everything on your own computer at http://127.0.0.1:8787

## Voice on strict networks

Voice goes directly between players using free STUN servers. On some mobile and office networks a direct link is impossible, and those players use text chat. A TURN relay fixes that. Cloudflare's costs $0.05 per GB after 1,000 free GB a month. It is **off**. To turn it on, make a TURN key in Cloudflare and add two secrets to the Worker: `TURN_KEY_ID` and `TURN_KEY_API_TOKEN`. Never commit them.

## Licences

See `public/ASSET_LICENSES.md` and `public/licenses`.
