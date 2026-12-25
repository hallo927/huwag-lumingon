// HUWAG LUMINGON online. Static game files plus one Durable Object per room. Free plan only: no paid bindings are used.
import { Room } from './room.js';
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0 O 1 I L
const CODE = /^[A-HJKMNP-Z2-9]{6}$/;
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
const rnd = () => crypto.getRandomValues(new Uint32Array(1))[0] / 0x100000000;

function allowed(req, env) { // other websites may not open sockets here. programs without an Origin (the Windows game) may
  const o = req.headers.get('origin'); if (!o) return true;
  let h; try { h = new URL(o).host; } catch { return false; }
  return h === new URL(req.url).host || String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean).includes(o);
}
const made = new Map(); // best effort, per server instance: at most 8 new rooms a minute from one address
function tooMany(ip) { const n = Date.now(); if (made.size > 5000) made.clear(); const l = (made.get(ip) || []).filter(t => n - t < 60e3); l.push(n); made.set(ip, l); return l.length > 8; }

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname;
    if (path === '/api/health') return json({ ok: true, game: 'huwag-lumingon' });
    if (path === '/api/rooms' && req.method === 'POST') {
      if (!allowed(req, env)) return json({ e: 'origin' }, 403);
      if (tooMany(req.headers.get('cf-connecting-ip') || '-')) return json({ e: 'slow' }, 429);
      for (let i = 0; i < 5; i++) {
        let code = ''; while (code.length < 6) code += ABC[Math.floor(rnd() * ABC.length)];
        const r = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(`https://room/create?code=${code}`, { method: 'POST' });
        if (r.status === 200) return json({ code });
      }
      return json({ e: 'busy' }, 503);
    }
    const m = path.match(/^\/(api\/rooms|ws)\/([A-Za-z0-9]{1,12})$/);
    if (m) {
      const code = m[2].toUpperCase(); if (!CODE.test(code)) return json({ ok: false, e: 'no_room' }, 404);
      const room = env.ROOMS.get(env.ROOMS.idFromName(code));
      if (m[1] === 'api/rooms') return room.fetch('https://room/info');
      if ((req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return json({ e: 'websocket' }, 426);
      if (!allowed(req, env)) return json({ e: 'origin' }, 403);
      return room.fetch(req);
    }
    // the big files are stored already compressed with brotli (a third smaller than on-the-fly). names carry a hash, so they are kept for a year
    if (/^\/data\/[\w-]+\.(wasm|pack)$/.test(path)) {
      const r = await env.ASSETS.fetch(new Request(url.origin + path, { method: req.method, headers: req.headers.has('if-none-match') ? { 'if-none-match': req.headers.get('if-none-match') } : {} })); if (!r.ok) return r;
      const h = new Headers({ 'content-type': path.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream', 'content-encoding': 'br', 'cache-control': 'public, max-age=31536000, immutable, no-transform', 'x-content-type-options': 'nosniff', vary: 'accept-encoding' });
      if (r.headers.get('etag')) h.set('etag', r.headers.get('etag')); return new Response(r.body, { headers: h, encodeBody: 'manual' });
    }
    if (path.startsWith('/api/') || path.startsWith('/ws/')) return json({ e: 'not_found' }, 404);
    return env.ASSETS.fetch(req);
  },
};

export class GameRoom {
  constructor(state, env) {
    this.state = state; this.env = env; this.room = null;
    state.setWebSocketAutoResponse?.(new WebSocketRequestResponsePair('p', 'q')); // keep-alives do not wake an idle lobby
    state.blockConcurrencyWhile(async () => {
      const st = state.storage, stored = { room: await st.get('room'), save: await st.get('save'), hist: await st.get('hist') };
      this.room = new Room({
        now: () => Date.now(), random: rnd, ice: () => this.ice(),
        send: (ws, d) => { try { ws.send(d); } catch { /* it is closing; closed() follows */ } },
        close: (ws, c, r) => { try { ws.close(c, r); } catch { /* already closed */ } },
        save: (k, v) => { if (v == null) st.delete(k); else st.put(k, v); }, wipe: () => st.deleteAll(), alarm: t => st.setAlarm(t),
        pinged: ws => state.getWebSocketAutoResponseTimestamp?.(ws)?.getTime() || 0,
        tag: (ws, t) => { try { ws.serializeAttachment(t); } catch { /* closing */ } },
      }, stored.room ? stored : null, state.getWebSockets().map(ws => [ws, ws.deserializeAttachment?.()]));
    });
  }
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/create') { if (this.room.exists()) return json({ e: 'taken' }, 409); this.room.create(url.searchParams.get('code')); return json({ ok: true }); }
    if (url.pathname === '/info') return json(this.room.info());
    const [client, server] = Object.values(new WebSocketPair());
    this.state.acceptWebSocket(server); this.room.open(server);
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, d) { if (!this.room.conns.has(ws)) this.room.open(ws); return this.room.message(ws, d); }
  webSocketClose(ws) { try { ws.close(); } catch { /* fine */ } this.room.closed(ws); }
  webSocketError(ws) { this.room.closed(ws); }
  alarm() { this.room.tick(); }

  /** STUN is free. TURN (for the strictest networks) is used only if the owner has added its two secrets. */
  async ice() {
    const list = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }], { TURN_KEY_ID: id, TURN_KEY_API_TOKEN: key } = this.env;
    if (!id || !key) return list;
    if (this.turn && this.turn.until > Date.now()) return this.turn.list;
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${id}/credentials/generate-ice-servers`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ ttl: 86400 }) });
      if (r.ok) { const j = await r.json(); this.turn = { until: Date.now() + 12 * 3600e3, list: list.concat(j.iceServers) }; return this.turn.list; }
    } catch { /* voice then works wherever STUN is enough */ }
    return list;
  }
}
