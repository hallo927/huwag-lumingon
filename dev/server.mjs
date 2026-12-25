// Runs the real Worker code on this computer, with small stand-ins for the parts Cloudflare provides.
// For development and tests only:  node dev/server.mjs [port] [folder with the game files]
import http from 'node:http'; import zlib from 'node:zlib'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const req_ = createRequire(import.meta.url); let ws; try { ws = req_('ws'); } catch { ws = req_('/opt/npm-tools/node_modules/ws'); }
const PORT = Number(process.argv[2] || 8787), DIR = path.resolve(process.argv[3] || new URL('../public', import.meta.url).pathname);
const Base = globalThis.Response;
globalThis.Response = class extends Base { constructor(b, i = {}) { const up = i.status === 101; super(b, up ? { ...i, status: 200 } : i); if (up) { this.webSocket = i.webSocket; Object.defineProperty(this, 'status', { value: 101 }); } } };
globalThis.WebSocketRequestResponsePair = class { constructor(a, b) { this.request = a; this.response = b; } };
class Half { constructor() { this.q = []; this.open = true; } send(d) { if (!this.open) throw new Error('closed'); this.real ? this.real.send(d) : this.q.push(d); } serializeAttachment(t) { this.note = structuredClone(t); } deserializeAttachment() { return this.note; } close(c, r) { this.open = false; this.real ? this.real.close(c >= 3000 || c === 1000 ? c : 1000, r) : (this.shut = [c, r]); } }
globalThis.WebSocketPair = function () { const s = new Half(); return { 0: { server: s }, 1: s }; };
const { default: worker, GameRoom } = await import('../src/index.js');
const rooms = new Map(), disks = new Map();
class State {
  constructor(id) {
    this.id = id; this.socks = new Set(); if (!disks.has(id)) disks.set(id, new Map()); const d = disks.get(id);
    this.storage = { get: async k => d.has(k) ? structuredClone(d.get(k)) : undefined, put: async (k, v) => { d.set(k, structuredClone(v)); }, delete: async k => d.delete(k), deleteAll: async () => d.clear(),
      setAlarm: t => { clearTimeout(this.tm); this.tm = setTimeout(() => rooms.get(id)?.o.alarm(), Math.max(0, t - Date.now())); } };
  }
  blockConcurrencyWhile(f) { this.ready = f(); return this.ready; }
  acceptWebSocket(s) { this.socks.add(s); s.state = this; } getWebSockets() { return [...this.socks].filter(s => s.open); }
  setWebSocketAutoResponse(p) { this.auto = p; } getWebSocketAutoResponseTimestamp(s) { return s.pinged || null; }
}
const up = id => { if (!rooms.has(id)) { const st = new State(id); rooms.set(id, { st, o: new GameRoom(st, env) }); } return rooms.get(id); };
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', wasm: 'application/wasm', jpg: 'image/jpeg', png: 'image/png', txt: 'text/plain', json: 'application/json', webp: 'image/webp', woff2: 'font/woff2' };
const HD = (() => { const o = []; let c; try { for (const l of fs.readFileSync(path.join(DIR, '_headers'), 'utf8').split('\n')) { if (/^\S/.test(l)) o.push(c = [l.trim().replace('*', ''), {}]); else if (l.includes(':')) c[1][l.slice(0, l.indexOf(':')).trim()] = l.slice(l.indexOf(':') + 1).trim(); } } catch { /* none */ } return o; })();
const env = { ...process.env, ROOMS: { idFromName: n => n, get: id => ({ fetch: async (r, i) => { const x = up(id); await x.st.ready; return x.o.fetch(r instanceof Request ? r : new Request(r, i)); } }) },
  ASSETS: { fetch: async r => { let p = decodeURIComponent(new URL(r.url).pathname); if (p.endsWith('/')) p += 'index.html'; const f = path.join(DIR, path.normalize(p)); if (!f.startsWith(DIR) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return new Response('Not found', { status: 404 }); return new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[f.split('.').pop()] || 'application/octet-stream', ...Object.assign({}, ...HD.filter(([k]) => p.startsWith(k)).map(([, v]) => v)) } }); } } };
const request = q => new Request(`http://${q.headers.host}${q.url}`, { method: q.method, headers: Object.entries(q.headers).filter(([k]) => !['connection', 'upgrade', 'host'].includes(k) && !k.startsWith('sec-')) });
const srv = http.createServer(async (q, a) => {
  if (q.url === '/__restart' && process.env.HL_TEST) { // pretend Cloudflare moved every room to another machine
    for (const [id, x] of rooms) { clearTimeout(x.st.tm); for (const s of x.st.getWebSockets()) s.close(1012, 'restart'); rooms.delete(id); } a.end('ok'); return; }
  if (q.url === '/__sleep' && process.env.HL_TEST) { for (const x of rooms.values()) x.o = new GameRoom(x.st, env); await Promise.all([...rooms.values()].map(x => x.st.ready)); a.end('ok'); return; } // what Cloudflare does to a quiet room
  if (q.url === '/__stats' && process.env.HL_TEST) { a.end(JSON.stringify([...rooms].map(([id, x]) => ({ id, ...x.o.room?.stats, players: Object.keys(x.o.room?.R?.players || {}).length })))); return; }
  try { const r = await worker.fetch(request(q), env); const h = Object.fromEntries(r.headers); let b = Buffer.from(await r.arrayBuffer()); if (h['content-encoding'] === 'br' && !/\bbr\b/.test(q.headers['accept-encoding'] || '')) { b = zlib.brotliDecompressSync(b); delete h['content-encoding']; } a.writeHead(r.status, h); a.end(b); } catch (e) { console.error(e); a.writeHead(500); a.end(); }
});
const wss = new ws.WebSocketServer({ noServer: true, maxPayload: 32 << 20 });
srv.on('upgrade', async (q, sock, head) => {
  const h = new Request(request(q)), hd = new Headers(h.headers); hd.set('upgrade', 'websocket'); const r = await worker.fetch(new Request(h.url, { headers: hd }), env);
  if (r.status !== 101) { sock.end(`HTTP/1.1 ${r.status} No\r\nconnection: close\r\n\r\n`); return; }
  wss.handleUpgrade(q, sock, head, real => {
    const s = r.webSocket.server, o = () => rooms.get(s.state.id)?.o; s.real = real; for (const d of s.q) real.send(d); if (s.shut) real.close(...s.shut);
    real.on('message', (d, bin) => { const t = bin ? d.buffer.slice(d.byteOffset, d.byteOffset + d.length) : d.toString(); if (t === s.state.auto?.request) { s.pinged = new Date(); return real.send(s.state.auto.response); } if (rooms.get(s.state.id)?.st === s.state) o()?.webSocketMessage(s, t); });
    real.on('close', (c, y) => { s.open = false; s.state.socks.delete(s); if (rooms.get(s.state.id)?.st === s.state) o()?.webSocketClose(s, c, String(y), true); }); real.on('error', () => {});
  });
});
srv.listen(PORT, '127.0.0.1', () => console.log(`http://127.0.0.1:${PORT}  serving ${DIR}`));
