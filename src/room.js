// One room. Pure logic with no platform calls, so the same code runs in the Durable Object and in the tests.
// The room is the authority on: who is in it, who they are, who is host, when a night starts, chat, saved progress.
// It never believes a sender about who they are: every game packet is stamped here.

export const PROTO = 'HL-0.3';
export const MAX = 4;
const CLIENT_GRACE = 120e3, HOST_GRACE = 30e3, STALE = 45e3, STALE_LOADING = 150e3, KEEP = 24 * 3600e3, IDLE_NIGHT = 10 * 60e3;
const OUT_CAP = 2 * 1024 * 1024, SAVE_CAP = 96 * 1024, HDR = 10;
const STORY = { parts: ['carbattery', 'gascan', 'toolkit'], rite: ['parol', 'veil', 'locket'] };

export const cleanText = (s, n) => String(s ?? '').normalize('NFC')
  .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff\ufff0-\ufffb]/g, ' ')
  .replace(/\p{M}{4,}/gu, m => m.slice(0, 3)).replace(/\s+/g, ' ').trim().slice(0, n);
export const cleanName = s => cleanText(s, 16).replace(/[[\]<>\\]/g, '') || 'Kaibigan';

class Bucket { // refills at `rate` a second up to `cap`
  constructor(rate, cap, now) { this.r = rate; this.c = cap; this.v = cap; this.t = now; }
  take(n, now) { this.v = Math.min(this.c, this.v + (now - this.t) / 1000 * this.r); this.t = now; this.v -= n; return this.v >= 0; }
}

/** Is this checkpoint something an honest night could have produced? Returns '' or the reason it is refused. */
export function checkSave(d, prev, cfg) {
  if (!d || typeof d !== 'object' || !d.s || typeof d.s !== 'object') return 'shape';
  const ch = Number(d.s.ch);
  if (!Number.isInteger(ch) || ch < 1 || ch > 5) return 'chapter';
  if (Number(d.seed) !== Number(cfg.seed) || Number(d.diff) !== Number(cfg.diff)) return 'other_night';
  if (ch > (prev ? Number(prev.s.ch) : 1) + 1) return 'skipped';
  if (prev && ch < Number(prev.s.ch)) return 'went_back';
  const list = a => Array.isArray(a) ? a : [];
  const sat = list(d.sat), rite = list(d.s.rite), parts = list(d.s.parts);
  for (const a of [sat, rite, parts]) if (new Set(a).size !== a.length) return 'duplicate';
  if (rite.some(x => !STORY.rite.includes(x) || sat.includes(x)) || parts.some(x => !STORY.parts.includes(x) || sat.includes(x))) return 'duplicate';
  if (rite.length && ch < 5) return 'skipped';
  if (!Array.isArray(d.inv) || d.inv.length > MAX) return 'inventory';
  for (const bag of d.inv) {
    if (!Array.isArray(bag) || bag.length > 5) return 'inventory';
    for (const e of bag) if (e !== null && !(Array.isArray(e) && e.length === 2 && /^[a-z0-9_]{2,24}$/.test(e[0]) && Number.isFinite(e[1]) && e[1] >= 0 && e[1] <= 1000)) return 'inventory';
  }
  return '';
}

export class Room {
  /** io: {now(), send(conn, data), close(conn, code, why), save(key, value), wipe(), alarm(ts), random(), ice()} */
  constructor(io, stored, awake = []) {
    this.io = io; this.boot = Math.floor(io.random() * 0xffffffff).toString(36); this.mem = new Map(); this.conns = new Map();
    this.R = stored?.room ?? null; this.saveData = stored?.save ?? null; this.hist = stored?.hist ?? [];
    this.stats = { frames: 0, bytesIn: 0, bytesOut: 0, dropped: 0 };
    // Cloudflare lets a quiet room sleep and wakes it with its sockets still open. each socket carries a note of whose it is
    if (this.R) for (const [conn, tag] of awake) {
      const p = this.R.players[tag?.u]; this.conns.set(conn, p ? tag.u : ''); if (!p) continue;
      const m = this.fresh(tag.u, conn); m.voice = !!tag.voice; m.loaded = this.R.started && tag.g === this.R.g; this.mem.set(tag.u, m); p.away = 0;
    }
    if (this.R) for (const u in this.R.players) if (!this.mem.has(u) && !this.R.players[u].away) this.R.players[u].away = io.now();
    if (this.R?.started) { // packet counts were forgotten, so both ends start counting again
      const h = this.mem.get(this.R.host); if (h?.loaded) this.tell(this.R.host, { t: 'keep' });
      for (const u of [...this.mem.keys()]) if (u !== this.R.host && this.mem.get(u).loaded) this.again(u, 'resync');
    }
  }
  create(code) { this.R = { code, made: this.io.now(), g: 0, started: false, startedAt: 0, host: '', next: 2, ord: 0, cfg: { seed: 0, diff: 1, cont: false }, players: {}, empty: this.io.now() }; this.keep(); this.plan(); }
  exists() { return !!this.R; }
  info() { const n = this.R ? Object.keys(this.R.players).length : 0; return { ok: !!this.R, players: n, max: MAX, started: !!this.R?.started }; }

  // ---------------------------------------------------------------- helpers
  keep() { this.io.save('room', this.R); }
  all() { return Object.entries(this.R.players); }
  here(u) { return !!this.mem.get(u)?.conn; }
  byPeer(id) { for (const [u, p] of this.all()) if (p.peer === id) return u; return ''; }
  tell(u, o) { const m = this.mem.get(u); if (m?.conn) this.io.send(m.conn, JSON.stringify(o)); }
  cast(o, but = '') { const s = JSON.stringify(o); for (const [u, m] of this.mem) if (m.conn && u !== but) this.io.send(m.conn, s); }
  rosterMsg() {
    return { t: 'roster', g: this.R.g, started: this.R.started, cfg: this.R.cfg, saved: this.saveData ? Number(this.saveData.s.ch) : 0,
      p: this.all().map(([u, p]) => ({ uid: u, voice: !!this.mem.get(u)?.voice, peer: p.peer, name: p.name, col: p.col, body: p.col % 2, ready: p.ready || u === this.R.host, away: !!p.away, host: u === this.R.host })) };
  }
  roster() { this.cast(this.rosterMsg()); }
  fresh(u, conn) { const n = this.io.now(), h = u === this.R.host; return { conn, loaded: false, seq: 0, out: [], outBytes: 0, recv: 0, lost: false, seen: n, talk: 0,
    fr: new Bucket(h ? 70 : 35, h ? 300 : 120, n), by: new Bucket(h ? 500e3 : 48e3, h ? 4e6 : 400e3, n), js: new Bucket(12, 90, n), ch: new Bucket(.6, 5, n), last: '', rep: 0 }; }

  // ---------------------------------------------------------------- coming in
  tag(u) { const m = this.mem.get(u); if (m?.conn) this.io.tag?.(m.conn, { u, voice: !!m.voice, g: m.loaded ? this.R.g : 0 }); }
  open(conn) { this.conns.set(conn, ''); }
  message(conn, data) {
    const u = this.conns.get(conn);
    if (typeof data !== 'string') { if (u) this.frame(u, data); return; }
    if (data === 'p') { if (u) this.mem.get(u).seen = this.io.now(); this.io.send(conn, 'q'); return; }
    if (data.length > SAVE_CAP + 2048) return this.io.close(conn, 1009, 'too_big');
    let o; try { o = JSON.parse(data); } catch { return this.io.close(conn, 1007, 'bad'); }
    if (!o || typeof o !== 'object') return;
    if (!u) { if (o.t === 'hello') this.hello(conn, o); return; }
    const m = this.mem.get(u); if (!m || m.conn !== conn) return;
    m.seen = this.io.now();
    if (!m.js.take(1, m.seen)) { if (m.js.v < -200) this.io.close(conn, 1008, 'flood'); return; }
    const f = this['on_' + o.t]; if (typeof f === 'function') f.call(this, u, this.R.players[u], o, m);
  }

  refuse(conn, e) { this.io.send(conn, JSON.stringify({ t: 'err', e, fatal: true })); this.conns.delete(conn); this.io.close(conn, 4000, e); }

  async hello(conn, o) {
    if (!this.R) return this.refuse(conn, 'no_room');
    if (o.v !== PROTO) return this.refuse(conn, 'version');
    let u = '';
    if (typeof o.tok === 'string' && o.tok.length > 20) for (const [k, p] of this.all()) if (p.tok === o.tok) u = k;
    const back = !!u;
    if (!back) {
      if (this.all().length >= MAX) return this.refuse(conn, 'full');
      const used = this.all().map(([, p]) => p.col); let c = 0; while (used.includes(c)) c++;
      u = 'u' + (++this.R.ord); const first = !this.R.host || !this.R.players[this.R.host];
      this.R.players[u] = { tok: this.token(), name: this.unique(cleanName(o.name)), col: c, peer: first ? 1 : this.R.next++, ready: false, away: 0, ord: this.R.ord };
      if (first) this.R.host = u;
    }
    const p = this.R.players[u], old = this.mem.get(u); this.R.empty = 0;
    if (old?.conn && old.conn !== conn) { this.conns.delete(old.conn); this.io.close(old.conn, 4001, 'replaced'); }
    this.conns.set(conn, u); const wasAway = !!p.away; p.away = 0;
    const same = this.R.started && o.alive === true && o.g === this.R.g;
    const resumed = !!(same && old && old.loaded && !old.lost && o.boot === this.boot);
    let m = old;
    if (resumed) { m.conn = conn; m.seen = this.io.now(); this.ack(m, o.ack >>> 0); }
    else { m = this.fresh(u, conn); if (old && o.alive) m.voice = old.voice; this.mem.set(u, m); }
    this.tag(u);
    this.io.send(conn, JSON.stringify({ t: 'welcome', code: this.R.code, tok: p.tok, uid: u, peer: p.peer, name: p.name, host: u === this.R.host, boot: this.boot, g: this.R.g, started: this.R.started, resumed, recv: resumed ? m.recv : 0, now: this.io.now(), hist: this.hist, ice: await this.io.ice() }));
    if (this.mem.get(u)?.conn !== conn) return; // left while the ice servers were being fetched
    if (resumed) { for (const f of m.out) this.io.send(conn, f.b); if (wasAway) this.cast({ t: 'here', peer: p.peer }, u); this.roster(); this.keep(); this.plan(); return; }
    this.roster(); this.keep();
    if (this.R.started) {
      if (u === this.R.host) {
        if (same) { m.loaded = true; this.tag(u); this.io.send(conn, JSON.stringify({ t: 'keep' })); for (const [k, q] of this.mem) if (k !== u && q.conn && q.loaded) this.again(k, 'resync'); } // the server restarted, the host's game did not
        else this.begin('host_back');
      } else { if (old?.loaded) this.cast({ t: 'gone', peer: p.peer }, u); this.tell(u, this.startMsg(u, back ? 'rejoin' : 'late')); }
    }
    this.plan();
  }
  unique(n) { const used = this.all().map(([, p]) => p.name.toLowerCase()); if (!used.includes(n.toLowerCase())) return n; for (let i = 2; i < 9; i++) { const x = `${n.slice(0, 14)} ${i}`; if (!used.includes(x.toLowerCase())) return x; } return n; }
  token() { let s = ''; for (let i = 0; i < 6; i++) s += Math.floor(this.io.random() * 0x100000000).toString(36).padStart(7, '0'); return s; }
  again(u, why) { const p = this.R.players[u], { conn, voice } = this.mem.get(u); this.cast({ t: 'gone', peer: p.peer }, u); this.mem.set(u, { ...this.fresh(u, conn), voice }); this.tag(u); this.tell(u, this.startMsg(u, why)); }

  closed(conn) {
    const u = this.conns.get(conn); this.conns.delete(conn); if (!u) return;
    const m = this.mem.get(u); if (!m || m.conn !== conn) return;
    m.conn = null; const p = this.R.players[u]; if (!p) return;
    p.away = this.io.now(); this.cast({ t: 'away', peer: p.peer }); // voice runs beside this connection, so whoever is mid-sentence is not cut off
    this.roster(); this.keep(); this.plan();
  }

  drop(u, why) { // gone for good
    const p = this.R.players[u], m = this.mem.get(u); if (!p) return;
    if (m?.conn) { this.conns.delete(m.conn); this.io.close(m.conn, 4002, why); }
    delete this.R.players[u]; this.mem.delete(u); this.cast({ t: 'left', peer: p.peer, name: p.name });
    const left = this.all();
    if (!left.length) { this.R.host = ''; this.R.started = false; this.R.empty = this.io.now(); this.R.next = 2; }
    else if (u === this.R.host) this.promote();
    if (left.length) this.roster();
    this.keep(); this.plan();
  }

  /** the host is gone: whoever has been here longest (and is connected) carries on from the last checkpoint */
  promote() {
    const old = this.R.players[this.R.host]; const c = this.all().filter(([u]) => u !== this.R.host).sort((a, b) => (this.here(b[0]) - this.here(a[0])) || a[1].ord - b[1].ord)[0];
    if (!c) return false;
    if (old) old.peer = this.R.next++;
    this.R.host = c[0]; c[1].peer = 1;
    const m = this.mem.get(c[0]); if (m) { const f = this.fresh(c[0], m.conn); m.fr = f.fr; m.by = f.by; }
    this.cast({ t: 'host', name: c[1].name });
    if (this.R.started) { if (this.here(c[0])) this.begin('host_left'); else this.R.started = false; }
    return true;
  }

  // ---------------------------------------------------------------- the night
  startMsg(u, why) { const h = u === this.R.host; return { ...this.rosterMsg(), t: 'start', why, peer: this.R.players[u].peer, host: h, save: h && this.R.cfg.cont ? this.saveData : null }; }
  begin(why) {
    this.R.g++; this.R.started = true; this.R.startedAt = this.io.now();
    if (why !== 'host') this.R.cfg.cont = !!this.saveData;
    if (!this.R.cfg.cont) { this.saveData = null; this.io.save('save', null); }
    for (const [u, m] of this.mem) this.mem.set(u, { ...this.fresh(u, m.conn), ch: m.ch, last: m.last, rep: m.rep, voice: m.voice });
    for (const [u] of this.all()) this.tell(u, this.startMsg(u, why));
    this.keep(); this.plan();
  }
  on_start(u, p0, o) {
    if (u !== this.R.host) return;
    if (o.again && this.saveData) { const c = this.R.cfg; c.cont = true; c.seed = Number(this.saveData.seed); c.diff = Number(this.saveData.diff); return this.begin('host'); }
    if (this.R.started || !this.all().every(([k, p]) => k === u || p.ready || p.away)) return;
    this.begin('host');
  }
  on_loaded(u, p, o, m) {
    if (!this.R.started || o.g !== this.R.g || m.loaded) return;
    m.loaded = true; this.tag(u); for (const [k, q] of this.mem) if (k !== u && q.loaded) this.tell(u, { t: 'loaded', peer: this.R.players[k].peer });
    for (const [k, q] of this.mem) if (k !== u && q.loaded) this.tell(k, { t: 'loaded', peer: p.peer });
  }
  on_over(u) { if (u !== this.R.host || !this.R.started) return; this.R.started = false; for (const [k, p] of this.all()) p.ready = false; this.roster(); this.keep(); this.plan(); }
  on_forget(u) { if (u === this.R.host) { this.saveData = null; this.R.cfg.cont = false; this.io.save('save', null); this.roster(); this.keep(); } }
  on_save(u, p, o) {
    if (u !== this.R.host || !this.R.started) return;
    const why = checkSave(o.d, this.R.cfg.cont || this.saveData ? this.saveData : null, this.R.cfg);
    if (why) return this.tell(u, { t: 'err', e: 'save_refused', why });
    this.saveData = o.d; this.io.save('save', o.d); this.cast({ t: 'saved', ch: Number(o.d.s.ch) });
  }

  // ---------------------------------------------------------------- lobby
  on_name(u, p, o) { if (this.R.started) return; const n = cleanName(o.name); if (n === p.name) return; p.name = ''; p.name = this.unique(n); this.roster(); this.keep(); }
  on_ready(u, p, o) { if (this.R.started) return; p.ready = !!o.r; this.roster(); this.keep(); }
  on_cfg(u, p, o) {
    if (u !== this.R.host || this.R.started) return; const c = this.R.cfg;
    if ([0, 1, 2].includes(o.diff)) c.diff = o.diff;
    if (Number.isInteger(o.seed) && o.seed >= 0 && o.seed < 1e6) c.seed = o.seed;
    if (typeof o.cont === 'boolean') c.cont = o.cont && !!this.saveData;
    if (c.cont) { c.seed = Number(this.saveData.seed); c.diff = Number(this.saveData.diff); }
    this.roster(); this.keep();
  }
  on_leave(u) { this.drop(u, 'left'); }

  // ---------------------------------------------------------------- talking
  on_chat(u, p, o, m) {
    const s = cleanText(o.s, 200); if (!s) return; const now = this.io.now();
    m.rep = s.toLowerCase() === m.last ? m.rep + 1 : 0; m.last = s.toLowerCase();
    if (m.rep >= 2) return this.tell(u, { t: 'err', e: 'chat_repeat' });
    if (!m.ch.take(1, now)) { m.ch.v = Math.max(m.ch.v, -2); return this.tell(u, { t: 'err', e: 'chat_slow' }); }
    const l = { t: 'chat', peer: p.peer, uid: u, name: p.name, col: p.col, s, ts: now }; this.hist.push(l); this.hist = this.hist.slice(-30); this.cast(l); this.io.save('hist', this.hist);
  }
  /** voice connections are set up browser to browser. the room only passes the notes along, and only inside itself */
  on_sig(u, p, o) { const to = typeof o.to === 'string' && this.R.players[o.to] ? o.to : ''; if (!to || to === u || JSON.stringify(o.d ?? null).length > 16384) return; this.tell(to, { t: 'sig', from: u, d: o.d }); }
  on_voice(u, p, o, m) { m.voice = !!o.on; this.tag(u); this.roster(); }
  on_talk(u, p, o, m) { this.talk(u, m, [0, 1, 2].includes(o.m) ? o.m : 0); }
  talk(u, m, v) { if (m.talk === v) return; m.talk = v; const p = this.R.players[u]; if (p) this.cast({ t: 'talk', uid: u, peer: p.peer, m: v }, u); }

  // ---------------------------------------------------------------- game packets
  // [1][g][u32 seq][u32 ack] then messages: [i32 peer][u8 mode | channel << 2][u32 length][bytes]
  // peer is the target on the way in (0 everyone, negative = everyone but) and the true sender on the way out.
  ack(m, n) { while (m.out.length && m.out[0].s <= n) m.outBytes -= m.out.shift().b.byteLength; }
  frame(u, buf) {
    const m = this.mem.get(u), p = this.R.players[u], now = this.io.now(); if (!m || !p) return;
    m.seen = now; const a = buf instanceof Uint8Array ? buf : new Uint8Array(buf); this.stats.frames++; this.stats.bytesIn += a.length;
    if (!this.R.started || !m.loaded || a.length < HDR || a[0] !== 1 || a[1] !== (this.R.g & 255)) return;
    const v = new DataView(a.buffer, a.byteOffset, a.length), seq = v.getUint32(2, true); this.ack(m, v.getUint32(6, true));
    const ok = m.fr.take(1, now) & m.by.take(a.length, now);
    if (!ok) { this.stats.dropped++; if (seq === 0 && m.fr.v > -400) return; if (m.fr.v < -400 || m.by.v < -m.by.c) return this.drop(u, 'flood'); }
    if (seq) { if (seq <= m.recv) return; if (seq !== m.recv + 1) { m.lost = true; return this.io.close(m.conn, 4003, 'gap'); } m.recv = seq; }
    const host = u === this.R.host, box = new Map(); let i = HDR;
    while (i + 9 <= a.length) {
      const to = v.getInt32(i, true), fl = a[i + 4], n = v.getUint32(i + 5, true), e = i + 9 + n; if (e > a.length) break;
      for (const [k, q] of this.mem) {
        if (k === u || !q.loaded) continue; const r = this.R.players[k];
        if (!(to === 0 || to === r.peer || (to < 0 && r.peer !== -to))) continue;
        if (!host && k !== this.R.host && n > 600) { this.stats.dropped++; continue; } // players only ever show each other where they stand
        if (!q.conn && (fl & 3) !== 2) continue;
        let b = box.get(k); if (!b) box.set(k, b = { l: [], n: 0, rel: false }); b.l.push([i, e]); b.n += e - i; if ((fl & 3) === 2) b.rel = true;
      }
      i = e;
    }
    for (const [k, b] of box) {
      const q = this.mem.get(k), f = new Uint8Array(HDR + b.n), w = new DataView(f.buffer); let j = HDR;
      f[0] = 1; f[1] = this.R.g & 255; if (b.rel) w.setUint32(2, ++q.seq, true); w.setUint32(6, q.recv, true);
      for (const [s, e] of b.l) { f.set(a.subarray(s, e), j); w.setInt32(j, p.peer, true); j += e - s; }
      if (b.rel) { q.out.push({ s: q.seq, b: f }); q.outBytes += f.length; if (q.outBytes > OUT_CAP) { q.lost = true; q.out = []; q.outBytes = 0; } }
      if (q.conn) { this.io.send(q.conn, f); this.stats.bytesOut += f.length; }
    }
  }

  // ---------------------------------------------------------------- time
  plan() {
    if (!this.R) return; let t = Infinity; const now = this.io.now(), host = this.R.players[this.R.host];
    if (!this.all().length) t = (this.R.empty || now) + KEEP;
    for (const [u, p] of this.all()) if (p.away) t = Math.min(t, p.away + (u === this.R.host && this.R.started ? HOST_GRACE : CLIENT_GRACE));
    if (this.R.started && [...this.mem.values()].some(m => m.conn)) t = Math.min(t, now + 20e3);
    if (t < Infinity) this.io.alarm(Math.max(t, now + 250));
  }
  tick() {
    if (!this.R) return; const now = this.io.now();
    if (!this.all().length) { if (now - this.R.empty >= KEEP - 1000) { this.R = null; this.saveData = null; this.io.wipe(); return; } return this.plan(); }
    if (this.R.started) for (const [u, m] of this.mem) if (m.conn && now - Math.max(m.seen, this.io.pinged?.(m.conn) || 0) > (m.loaded ? STALE : STALE_LOADING)) { const c = m.conn; this.io.close(c, 4004, 'stale'); this.closed(c); }
    const h = this.R.players[this.R.host];
    if (this.R.started && h?.away && now - h.away >= HOST_GRACE && this.all().some(([u]) => u !== this.R.host && this.here(u))) { this.promote(); this.roster(); this.keep(); }
    for (const [u, p] of this.all()) if (p.away && now - p.away >= CLIENT_GRACE) { // alone in the room: keep the seat a little longer so a refresh or a long tunnel does not end the night
      if (this.all().some(([k]) => this.here(k)) || now - p.away >= IDLE_NIGHT) this.drop(u, 'timeout'); }
    if (this.R && this.all().length && !this.all().some(([u]) => this.here(u))) return this.io.alarm(now + 60e3);
    this.plan();
  }
}
