// Real sockets against the real Worker code. Run: node test/room.test.mjs   (or BASE=https://your-site node test/room.test.mjs)
import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url'; import { checkSave, cleanText, cleanName, PROTO } from '../src/room.js';
const PORT = 18787, LOCAL = !process.env.BASE, BASE = process.env.BASE || `http://127.0.0.1:${PORT}`; let pass = 0, fail = 0, srv;
const ck = (n, ok, x = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}${ok ? '' : '  ' + JSON.stringify(x)}`); };
const sleep = t => new Promise(r => setTimeout(r, t));
if (LOCAL) { srv = spawn(process.execPath, [fileURLToPath(new URL('../dev/server.mjs', import.meta.url)), PORT, '/tmp'], { env: { ...process.env, HL_TEST: '1' }, stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise(r => srv.stdout.once('data', r)); }
const mk = async () => (await (await fetch(BASE + '/api/rooms', { method: 'POST' })).json()).code;
class P {
  constructor(code, name, extra = {}) { this.code = code; this.m = []; this.f = []; this.name = name; this.seq = 0; this.recv = 0; this.extra = extra; }
  async go() { this.ws = new WebSocket(BASE.replace('http', 'ws') + '/ws/' + this.code); this.ws.binaryType = 'arraybuffer'; this.shut = null;
    this.ws.onmessage = e => { if (typeof e.data === 'string') { if (e.data !== 'q') this.m.push(JSON.parse(e.data)); } else { const v = new DataView(e.data), s = v.getUint32(2, true); if (s) this.recv = s; let i = 10; while (i + 9 <= e.data.byteLength) { const n = v.getUint32(i + 5, true); this.f.push({ from: v.getInt32(i, true), fl: v.getUint8(i + 4), s: Buffer.from(e.data, i + 9, n).toString() }); i += 9 + n; } } };
    this.ws.onclose = e => { this.shut = [e.code, e.reason]; }; this.ws.onerror = () => {}; await new Promise(r => { this.ws.onopen = r; setTimeout(r, 4000); });
    this.say({ t: 'hello', v: PROTO, name: this.name, ...this.extra }); this.w = await this.want('welcome', 5000); if (this.w) { this.extra = { tok: this.w.tok }; } return this; }
  say(o) { this.ws.send(JSON.stringify(o)); }
  async want(t, ms = 2500, f = () => true) { const e = Date.now() + ms; while (Date.now() < e) { const i = this.m.findIndex(x => x.t === t && f(x)); if (i >= 0) return this.m.splice(i, 1)[0]; await sleep(10); } return null; }
  async wantF(s, ms = 2500) { const e = Date.now() + ms; while (Date.now() < e) { const i = this.f.findIndex(x => x.s === s); if (i >= 0) return this.f.splice(i, 1)[0]; await sleep(10); } return null; }
  pkt(to, s, rel = true) { const b = Buffer.from(s), a = Buffer.alloc(19 + b.length); a[0] = 1; a[1] = this.g & 255; a.writeUInt32LE(rel ? ++this.seq : 0, 2); a.writeUInt32LE(this.recv, 6); a.writeInt32LE(to, 10); a[14] = rel ? 2 : 0; a.writeUInt32LE(b.length, 15); b.copy(a, 19); return a; }
  send(to, s, rel) { this.ws.send(this.pkt(to, s, rel)); }
  async start() { const s = await this.want('start', 4000); if (!s) return null; this.g = s.g; this.seq = 0; this.recv = 0; this.peer = s.peer; return s; }
  load() { this.say({ t: 'loaded', g: this.g }); }
}
const save = (ch, o = {}) => ({ v: 2, seed: 7, diff: 1, s: { ch, parts: [], rite: [] }, sat: [], inv: [[['flashlight', 80], null]], ...o });
async function night(n) { const code = await mk(), ps = []; for (let i = 0; i < n; i++) ps.push(await new P(code, 'P' + i).go()); for (const p of ps.slice(1)) p.say({ t: 'ready', r: true }); ps[0].say({ t: 'cfg', seed: 7, diff: 1 }); await sleep(120); ps[0].say({ t: 'start' }); for (const p of ps) { await p.start(); p.load(); } await sleep(150); return [code, ...ps]; }

ck('health', (await (await fetch(BASE + '/api/health')).json()).ok);
{ // lobby
  const code = await mk(); ck('room code is six easy characters', /^[A-HJKMNP-Z2-9]{6}$/.test(code), code);
  const a = await new P(code, 'Ana').go(), b = await new P(code.toLowerCase(), 'ana').go(); ck('the first one in is host', a.w.host && a.w.peer === 1 && !b.w.host); ck('two people cannot have the same name', b.w.name === 'ana 2', b.w.name);
  const r = await a.want('roster', 1500, x => x.p.length === 2); ck('roster shows both, second not ready', r && r.p[1].ready === false);
  a.say({ t: 'start' }); ck('cannot start until everyone is ready', !(await a.want('start', 400))); b.say({ t: 'start' }); b.say({ t: 'cfg', diff: 2 }); b.say({ t: 'ready', r: true });
  const q = await a.want('roster', 1500, x => x.p[1]?.ready); ck('ready is shared; only the host changes settings or starts', q && q.cfg.diff === 1 && !(await a.want('start', 300)));
  const c = await new P(code, '<b>x</b>\u202E\u0000[evil]').go(), d = await new P(code, 'D').go(); ck('names are cleaned', !/[<>[\]\u202e\u0000]/.test(c.w.name), c.w.name); ck('colours are all different', new Set((await d.want('roster')).p.map(x => x.col)).size === 4);
  const e = new P(code, 'E'); await e.go(); ck('a fifth player is refused', (await e.want('err'))?.e === 'full'); const f = new P('ZZZZZ9', 'F'); await f.go(); ck('a wrong code is refused', (await f.want('err'))?.e === 'no_room');
  const g = new P(code, 'G', { v: 'old' }); await g.go(); ck('an old version is refused', (await g.want('err'))?.e === 'version'); ck('room info', (await (await fetch(`${BASE}/api/rooms/${code}`)).json()).players === 4);
  // chat
  a.say({ t: 'chat', s: '  hi <img src=x onerror=alert(1)>\u0007 \n there ' }); const h = await b.want('chat'); ck('chat arrives with name and time, control characters gone, nothing executed', h && h.name === 'Ana' && h.ts > 1e12 && h.s === 'hi <img src=x onerror=alert(1)> there', h);
  ck('long messages are cut', (d.say({ t: 'chat', s: 'x'.repeat(5000) }), (await a.want('chat', 2000, x => x.name === 'D'))?.s.length === 200));
  for (let i = 0; i < 14; i++) c.say({ t: 'chat', s: 'spam ' + i }); await sleep(400); const n = b.m.filter(x => x.t === 'chat' && x.name === c.w.name).length; ck(`spam is held back (${n} of 14 got through)`, n >= 3 && n <= 7); ck('the spammer is told', !!(await c.want('err', 500, x => x.e === 'chat_slow')));
  for (let i = 0; i < 4; i++) d.say({ t: 'chat', s: 'same' }); await sleep(300); ck('repeating yourself is held back', b.m.filter(x => x.t === 'chat' && x.s === 'same').length === 2);
  b.say({ t: 'chat', s: 'pretend', name: 'Ana', peer: 1 }); const z = await a.want('chat', 1500, x => x.s === 'pretend'); ck('nobody can chat as someone else', z?.name === 'ana 2' && z.peer !== 1);
  // Cloudflare puts a quiet room to sleep after about ten seconds. nobody should notice
  if (LOCAL) await fetch(BASE + '/__sleep'); else await sleep(14000);
  a.m = []; b.say({ t: 'chat', s: 'still here' }); ck('a sleeping lobby wakes up knowing everyone', (await a.want('chat', 3000, x => x.s === 'still here'))?.name === 'ana 2'); b.say({ t: 'ready', r: false }); b.say({ t: 'ready', r: true }); ck('and still takes orders', (await a.want('roster', 1500, x => x.p[1]?.ready))?.p.every(x => !x.away));
  // voice notes
  b.say({ t: 'sig', to: a.w.uid, d: { sdp: 'o' } }); ck('voice setup is passed to the right person only', (await a.want('sig'))?.from === b.w.uid && !(await c.want('sig', 200))); b.say({ t: 'talk', m: 2 }); ck('talking state is shared', (await a.want('talk'))?.m === 2);
  // isolation
  const y = await new P(await mk(), 'Other').go(); await sleep(100); y.m = []; a.m = []; a.say({ t: 'chat', s: 'secret' }); y.say({ t: 'chat', s: 'outside' }); y.say({ t: 'sig', to: a.w.uid, d: 1 }); await sleep(300); ck('rooms never hear each other', !y.m.some(x => x.s === 'secret') && !a.m.some(x => x.s === 'outside' || x.t === 'sig'), a.m);
  a.say({ t: 'leave' }); const nh = await b.want('host', 1500); const ro = await b.want('roster', 1500, x => x.p.length === 3); ck('when the host leaves the lobby someone else becomes host', nh && ro.p.find(x => x.host)?.peer === 1); for (const p of [b, c, d, y]) p.ws.close();
}
{ // packets
  const [code, a, b, c] = await night(3); ck('everyone starts the same night', a.g === b.g && b.g === c.g && a.peer === 1 && b.peer !== c.peer); ck('everyone hears who has loaded', a.m.filter(x => x.t === 'loaded').length === 2 && c.m.filter(x => x.t === 'loaded').length === 2);
  a.send(0, 'all'); ck('host to everyone', (await b.wantF('all'))?.from === 1 && !!(await c.wantF('all'))); a.send(b.peer, 'justb'); ck('host to one', !!(await b.wantF('justb')) && !(await c.wantF('justb', 200))); a.send(-b.peer, 'notb'); ck('host to all but one', !!(await c.wantF('notb')) && !(await b.wantF('notb', 200)));
  b.send(1, 'req'); ck('sender is stamped by the room', (await a.wantF('req'))?.from === b.peer); b.send(c.peer, 'y'.repeat(900)); b.send(c.peer, 'pos', false); ck('players can only send each other small things', !!(await c.wantF('pos')) && !c.f.some(x => x.s.length === 900));
  // a short drop: nothing is lost
  b.ws.close(); await c.want('away', 1500); for (let i = 0; i < 5; i++) a.send(0, 'while' + i); a.send(0, 'loose', false); await sleep(200); b.f = []; b.extra = { tok: b.w.tok, alive: true, g: b.g, boot: b.w.boot, ack: b.recv }; await b.go(); await sleep(300);
  ck('after a short drop the seat is kept', b.w.resumed === true && !!(await c.want('here', 1000))); ck('and every important packet arrives, once, in order', b.f.filter(x => x.s.startsWith('while')).map(x => x.s).join() === 'while0,while1,while2,while3,while4', b.f); const s0 = b.seq; b.send(1, 'again'); b.ws.send((b.seq = s0, b.pkt(1, 'again'))); await sleep(200); ck('a packet sent twice counts once (no duplicated pick-ups)', a.f.filter(x => x.s === 'again').length === 1);
  // a refresh: same person, clean start
  b.ws.close(); await sleep(100); b.extra = { tok: b.w.tok }; await b.go(); const rs = await b.start(); ck('after a page refresh the same seat comes back', rs?.why === 'rejoin' && rs.peer === b.peer && !b.w.resumed && !!(await a.want('gone', 1000))); b.load(); ck('and the host is told when they are ready', !!(await a.want('loaded', 1000, x => x.peer === b.peer)));
  const d = await new P(code, 'Late').go(); const ls = await d.start(); ck('a friend can join late', ls?.why === 'late' && ls.p.length === 4); d.load();
  // saves
  b.say({ t: 'save', d: save(1) }); ck('only the host saves', !(await b.want('saved', 300))); a.say({ t: 'save', d: save(1) }); ck('a fair checkpoint is kept', !!(await b.want('saved', 1000))); a.say({ t: 'save', d: save(4) }); ck('skipping chapters is refused', (await a.want('err', 1000))?.why === 'skipped'); a.say({ t: 'save', d: save(2) }); await b.want('saved', 1000); a.say({ t: 'save', d: save(1) }); ck('going backwards is refused', (await a.want('err', 1000))?.why === 'went_back');
  a.say({ t: 'save', d: save(2, { sat: ['veil', 'veil'] }) }); ck('a duplicated story item is refused', (await a.want('err', 1000))?.why === 'duplicate');
  // host leaves for good
  a.say({ t: 'leave' }); const bs = await b.start(), cs = await c.start(); ck('when the host leaves, a friend carries on from the checkpoint', bs?.why === 'host_left' && bs.host && bs.peer === 1 && bs.save?.s.ch === 2 && cs && !cs.host && !cs.save && cs.g === bs.g, bs);
  // host refreshes
  b.load(); c.load(); await sleep(100); b.ws.close(); b.extra = { tok: b.w.tok }; await b.go(); const hs = await b.start(); ck('when the host refreshes, the night restarts from the checkpoint', hs?.why === 'host_back' && hs.save?.s.ch === 2 && (await c.start())?.g === hs.g);
  if (LOCAL) { b.load(); c.load(); await sleep(150); await fetch(BASE + '/__restart'); await sleep(200); for (const p of [b, c]) { p.extra = { tok: p.w.tok, alive: true, g: p.g, boot: p.w.boot, ack: p.recv }; } b.m = []; await b.go(); ck('if Cloudflare restarts the room, the host keeps playing', !!(await b.want('keep', 1000)) && !(await b.want('start', 200))); await c.go(); ck('and the others are brought back in', (await c.start())?.why === 'rejoin'); }
  { // a night that goes quiet, then moves again
    const [, h, j] = await night(2); h.send(0, 'one'); await j.wantF('one'); h.m = []; if (LOCAL) await fetch(BASE + '/__sleep'); else await sleep(14000); j.say({ t: 'chat', s: 'wake' }); ck('a sleeping night wakes up', !!(await h.want('chat', 3000)) && !!(await h.want('keep', 1500))); h.seq = 0; h.recv = 0; ck('and friends are brought back in step', (await j.start())?.why === 'resync'); j.load(); await h.want('loaded', 1500); h.send(0, 'two'); ck('and packets flow again', !!(await j.wantF('two'))); h.ws.close(); j.ws.close(); }
  // flood
  c.load(); await sleep(100); for (let i = 0; i < 900; i++) c.send(1, 'f' + i, false); await sleep(500); ck('a flood is cut off', c.shut !== null || a.f.length < 600, c.shut); for (const p of [b, c, d]) p.ws.close();
}
{ ck('other websites cannot open a socket', (await fetch(BASE + '/api/rooms', { method: 'POST', headers: { origin: 'https://evil.example' } })).status === 403); ck('text cleaning', cleanText('a\u200b\u202eb', 9) === 'a b' && cleanName('') === 'Kaibigan'); ck('checkpoint rules', checkSave({}, null, {}) === 'shape' && checkSave(save(5, { s: { ch: 5, parts: ['toolkit'], rite: ['veil'] }, sat: ['veil'] }), save(5), { seed: 7, diff: 1 }) === 'duplicate'); }
console.log(`RESULT ${fail ? 'FAIL' : 'PASS'}  ${pass} passed, ${fail} failed`); srv?.kill(); process.exit(fail ? 1 : 0);
