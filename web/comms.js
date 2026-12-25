// Chat, voice, walkie-talkie. Runs beside the game; the game says who stands where, this makes it audible.
// Voice goes straight from browser to browser (WebRTC). Nothing is recorded or stored anywhere.
(() => {
'use strict';
const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const TX = {
  title: ['Talk', 'Usapan'], mic_on: ['Turn on voice', 'Buksan ang boses'], mic_off: ['Turn off voice', 'Isara ang boses'], say: ['Message everyone in the room', 'Mensahe sa buong room'], send: ['Send', 'Ipadala'], hide: ['Hide', 'Itago'], show: ['Chat', 'Chat'],
  mic: ['Microphone', 'Mikropono'], gain: ['Microphone level', 'Lakas ng mikropono'], vol: ['Voice volume', 'Lakas ng mga boses'], mute: ['Mute', 'I-mute'], unmute: ['Unmute', 'I-unmute'], you: ['you', 'ikaw'], keys: ['Hold V to talk to people near you, B for the walkie-talkie. Enter to chat.', 'Diinan ang V para marinig ng malapit, B para sa walkie-talkie. Enter para mag-chat.'],
  denied: ['The microphone is blocked. Allow it in the address bar, then try again. You can still hear others and use chat.', 'Naka-block ang mikropono. Payagan ito sa address bar, saka subukan ulit. Makakarinig at makakapag-chat ka pa rin.'], nomic: ['No microphone was found. You can still hear others and use chat.', 'Walang nakitang mikropono. Makakarinig at makakapag-chat ka pa rin.'],
  chat_slow: ['Slow down a little.', 'Dahan-dahan lang.'], chat_repeat: ['You already said that.', 'Nasabi mo na iyan.'],
  linking: ['connecting', 'kumokonekta'], failed: ['no voice link, use chat', 'walang boses, gamitin ang chat'], away: ['reconnecting', 'kumokonekta ulit'], novoice: ['chat only', 'chat lang'], priv: ['Voice goes directly between players and is never recorded.', 'Diretso sa mga manlalaro ang boses at hindi nire-record.'],
};
const st = { on: false, uid: '', code: '', night: false, people: new Map(), ice: [], muted: new Set(), vols: {}, mic: null, gain: 1, talk: 0, vol: 1, lang: 0, open: true, typing: false, jam: 0, hist: 0 };
const T = k => TX[k][st.lang === 1 ? 1 : 0], out = [], push = o => out.push(o), post = d => push({ t: 'send', d });
const store = { get(k) { try { return sessionStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v ? sessionStorage.setItem(k, v) : sessionStorage.removeItem(k); } catch { /* private window */ } } };
const quiet = p => { try { p?.catch?.(() => {}); } catch { /* nothing to do */ } };

// ------------------------------------------------------------------ sound graph
let ax = null, master, noise, noiseGain, lim;
function audio() {
  if (ax) { if (ax.state === 'suspended') quiet(ax.resume()); return ax; }
  ax = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  lim = ax.createDynamicsCompressor(); lim.threshold.value = -8; lim.ratio.value = 8; lim.connect(ax.destination);
  master = ax.createGain(); master.gain.value = st.vol; master.connect(lim);
  const b = ax.createBuffer(1, ax.sampleRate * 2, ax.sampleRate), d = b.getChannelData(0); let l = 0; // radio hiss with the odd crackle, made here
  for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; l = l * .55 + w * .45; d[i] = l * .7 + (Math.random() < .0006 ? w * 2.2 : 0); }
  noise = ax.createBufferSource(); noise.buffer = b; noise.loop = true; const f = ax.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = .6;
  noiseGain = ax.createGain(); noiseGain.gain.value = 0; noise.connect(f).connect(noiseGain).connect(master); noise.start();
  for (const p of st.people.values()) if (p.stream && !p.nodes) listen(p);
  return ax;
}
for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { if (st.on || ax) audio(); }, true);
const curve = (() => { const c = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; c[i] = Math.tanh(x * 5) * .75; } return c; })();

function listen(p) { // one person's voice: a path through the air, and a path through the radio
  if (!ax || p.nodes || !p.stream) return;
  p.el = new Audio(); p.el.srcObject = p.stream; p.el.muted = true; quiet(p.el.play()); // Chrome only feeds remote sound onward if an element is playing it
  const n = p.nodes = { src: ax.createMediaStreamSource(p.stream), pre: ax.createGain(), an: ax.createAnalyser(), wall: ax.createBiquadFilter(), pan: ax.createPanner(), air: ax.createGain(), bp: ax.createBiquadFilter(), hp: ax.createBiquadFilter(), sh: ax.createWaveShaper(), rad: ax.createGain() };
  n.an.fftSize = 512; n.wall.type = 'lowpass'; n.wall.frequency.value = 18000; n.pan.panningModel = 'HRTF'; n.pan.rolloffFactor = 0; n.air.gain.value = 0; n.rad.gain.value = 0;
  n.hp.type = 'highpass'; n.hp.frequency.value = 420; n.bp.type = 'lowpass'; n.bp.frequency.value = 2700; n.sh.curve = curve;
  n.src.connect(n.pre); n.pre.connect(n.an); n.pre.connect(n.wall); n.wall.connect(n.pan); n.pan.connect(n.air); n.air.connect(master);
  n.pre.connect(n.hp); n.hp.connect(n.bp); n.bp.connect(n.sh); n.sh.connect(n.rad); n.rad.connect(master); mix();
}
/** loud and clear within arm's reach, fading to nothing at 22 m */
const reach = d => d <= 2.5 ? 1 : d >= 22 ? 0 : Math.pow(1 - (d - 2.5) / 19.5, 1.7);
function mix() {
  if (!ax) return; const now = ax.currentTime, go = (a, v, t = .06) => a.setTargetAtTime(v, now, t); let onAir = 0; go(master.gain, st.vol);
  for (const p of st.people.values()) {
    const n = p.nodes, w = p.w; let air = 0, rad = 0;
    if (p.talk && !st.muted.has(p.uid)) {
      if (!st.night) air = 1; else if (w) { air = reach(w.d) * (w.wall ? .55 : 1); if (p.talk === 2 && w.radio) rad = .55; }
      if (rad) { const j = Math.max(st.jam, w.jam || 0); if (j > .3 && Math.random() < j * .55) rad *= Math.random() * .35; onAir = Math.max(onAir, .035 + j * .16); } // she leans on the signal. the link itself stays up
    }
    p.air = air; p.rad = rad; if (!n) continue;
    go(n.pre.gain, st.vols[p.uid] ?? 1); go(n.air.gain, air); go(n.rad.gain, rad, .02);
    if (st.night && w) { go(n.wall.frequency, w.wall ? 900 : 18000); const m = Math.max(.4, Math.hypot(w.x, w.z)); go(n.pan.positionX, w.x / m); go(n.pan.positionY, 0); go(n.pan.positionZ, w.z / m); }
    else { go(n.wall.frequency, 18000); go(n.pan.positionX, 0); go(n.pan.positionZ, -1); }
  }
  if (st.talk === 2 && st.jam > .3) onAir = Math.max(onAir, st.jam * .08);
  go(noiseGain.gain, onAir, .03);
}
const buf = new Float32Array(512);
const level = n => { n.an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; return Math.sqrt(s / buf.length); };

// ------------------------------------------------------------------ microphone
async function micOn(id) {
  audio(); const c = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }; if (id) c.deviceId = { exact: id };
  let s; try { s = await navigator.mediaDevices.getUserMedia({ audio: c }); } catch (e) { note(e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') ? 'nomic' : 'denied'); return false; }
  const old = st.mic, src = ax.createMediaStreamSource(s), g = ax.createGain(), an = ax.createAnalyser(), dst = ax.createMediaStreamDestination(); g.gain.value = st.gain; an.fftSize = 512; src.connect(g); g.connect(an); g.connect(dst);
  st.mic = { s, g, an, src, id: s.getAudioTracks()[0]?.getSettings?.().deviceId || id || '', track: dst.stream.getAudioTracks()[0] }; st.mic.track.enabled = st.talk > 0;
  s.getAudioTracks()[0].addEventListener('ended', () => { if (st.mic?.s === s) micOff(); }); if (old) stopMic(old); else push({ t: 'mic', on: true });
  note(''); for (const p of st.people.values()) { link(p); feed(p); } devices(); draw(); return true;
}
const stopMic = m => { m.s.getTracks().forEach(t => t.stop()); try { m.src.disconnect(); } catch { /* already */ } };
function micOff() { if (!st.mic) return; stopMic(st.mic); st.mic = null; push({ t: 'mic', on: false }); for (const p of st.people.values()) feed(p); draw(); }
async function devices() { try { const l = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'); ui.dev.replaceChildren(...l.map((d, i) => { const o = $('option', '', d.label || `${T('mic')} ${i + 1}`); o.value = d.deviceId; o.selected = d.deviceId === st.mic?.id; return o; })); } catch { /* the default one stays */ } }
navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (st.mic) devices(); });

// ------------------------------------------------------------------ browser-to-browser links
const PAGE = Math.random().toString(36).slice(2);
const lower = (a, b) => Number(a.slice(1)) < Number(b.slice(1));
function link(p) { // whichever of the two has been in the room longer makes the call
  if (p.pc || !st.uid || p.uid === st.uid) return p.pc;
  const pc = p.pc = new RTCPeerConnection({ iceServers: st.ice, bundlePolicy: 'max-bundle' }); p.polite = !lower(st.uid, p.uid); p.wait = []; p.making = false; p.state = 'linking';
  pc.onicecandidate = e => { if (e.candidate && p.pc === pc) sig(p, { ice: e.candidate.toJSON() }); };
  pc.ontrack = e => { p.stream = e.streams[0] || new MediaStream([e.track]); drop(p); audio(); listen(p); };
  pc.onnegotiationneeded = async () => { if (p.polite && !pc.remoteDescription) return; try { p.making = true; await pc.setLocalDescription(); if (p.pc === pc) sig(p, { sdp: slim(pc.localDescription) }); } catch { /* the next try will do it */ } finally { p.making = false; } };
  pc.onconnectionstatechange = () => {
    if (p.pc !== pc) return; const s = pc.connectionState; if (s === 'connected') { p.state = 'ok'; p.tries = 0; feed(p); } if (s === 'disconnected') p.state = 'linking';
    if (s === 'failed') { p.tries = (p.tries || 0) + 1; if (p.tries <= 3) { p.state = 'linking'; if (!p.polite) pc.restartIce(); } else p.state = 'failed'; } draw(); };
  if (!p.polite) { p.tx = pc.addTransceiver('audio', { direction: 'sendrecv', streams: [new MediaStream()] }); feed(p); } else sig(p, { call: 1 });
  p.t0 = Date.now(); draw(); return pc;
}
const slim = d => ({ type: d.type, sdp: d.sdp.replace(/(a=fmtp:111 [^\r\n]*)/, (m, a) => a.includes('usedtx') ? a : a + ';usedtx=1;maxaveragebitrate=24000;stereo=0') });
const sig = (p, d) => post({ t: 'sig', to: p.uid, d: { ...d, page: PAGE } });
function hang(p) { if (p.pc) { const c = p.pc; p.pc = null; c.close(); } drop(p); p.stream = null; p.tx = null; p.state = ''; p.sending = null; p.capped = false; }
function drop(p) { if (p.nodes) { for (const n of Object.values(p.nodes)) { try { n.disconnect(); } catch { /* fine */ } } p.nodes = null; } if (p.el) { p.el.srcObject = null; p.el = null; } }
async function heardSig(from, d) {
  const p = st.people.get(from); if (!p || !d) return;
  if (p.page && d.page && p.page !== d.page) hang(p); p.page = d.page; // they refreshed: the old link is dead
  if (d.call) { if (!p.pc) link(p); else if (!p.polite && p.pc.connectionState !== 'connected') { hang(p); link(p); } return; }
  if (!p.pc) link(p); const pc = p.pc;
  try {
    if (d.sdp) {
      const clash = d.sdp.type === 'offer' && (p.making || pc.signalingState !== 'stable'); if (clash && !p.polite) return;
      await pc.setRemoteDescription(d.sdp); for (const c of p.wait.splice(0)) quiet(pc.addIceCandidate(c));
      if (d.sdp.type === 'offer') { p.tx = pc.getTransceivers()[0]; if (p.tx) p.tx.direction = 'sendrecv'; await feed(p); await pc.setLocalDescription(); sig(p, { sdp: slim(pc.localDescription) }); }
    } else if (d.ice) { if (pc.remoteDescription) quiet(pc.addIceCandidate(d.ice)); else p.wait.push(d.ice); }
  } catch { /* a stale note from an old call */ }
}
/** the microphone is only sent to people who could hear it. everyone else gets nothing at all, not even silence */
async function feed(p) {
  if (!p.tx) return; const can = !!st.mic && st.talk > 0 && (!st.night || !!p.w?.hear), t = can ? st.mic.track : null;
  if (t && !p.capped) try { const q = p.tx.sender.getParameters(); if (q.encodings?.length) { q.encodings[0].maxBitrate = 24000; await p.tx.sender.setParameters(q); p.capped = true; } } catch { /* the default rate is fine too */ }
  if (p.sending === t) return; p.sending = t; try { await p.tx.sender.replaceTrack(t); } catch { p.sending = undefined; }
}

// ------------------------------------------------------------------ the panel
const css = `#talk{position:fixed;right:14px;bottom:14px;width:min(330px,calc(100vw - 28px));font:16px/1.4 "Barlow Condensed",sans-serif;color:#e0d9c7;z-index:20;display:flex;flex-direction:column;gap:6px;pointer-events:none}
#talk[hidden],#talk [hidden]{display:none!important}#talk>*{pointer-events:auto}#talk .box{background:rgba(8,9,11,.86);border-radius:4px;padding:10px 12px;display:flex;flex-direction:column;gap:8px}
#talk .log{overflow-y:auto;max-height:min(190px,28vh);display:flex;flex-direction:column;gap:4px;overflow-wrap:anywhere}#talk time{color:#9d9686;font-size:13px;margin-right:6px}#talk b{font-weight:500}
#talk .row{display:flex;gap:8px;align-items:center}#talk .row>.grow{flex:1;min-width:0}#talk .who{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#talk .who small,#talk .fine{color:#a9a190;font-size:14px}
#talk button{font:inherit;margin:0;min-height:32px;padding:3px 12px;background:#2b2723;color:#e0d9c7;border:0;border-radius:3px;cursor:pointer;align-self:auto}#talk button.main{background:#f0a357;color:#140c05}#talk button:focus-visible,#talk input:focus-visible,#talk select:focus-visible{outline:2px solid #f0a357;outline-offset:1px}
#talk input[type=text],#talk select{font:inherit;width:100%;background:#15161a;color:#e0d9c7;border:1px solid #4a453d;border-radius:3px;padding:6px 8px;min-width:0}#talk input[type=range]{width:100%;accent-color:#f0a357}#talk .dot{width:9px;height:9px;border-radius:50%;background:#3c3934;flex:none}#talk .dot.on{background:#f0a357}
#talk .bar{height:4px;background:#2b2723}#talk .bar i{display:block;height:100%;width:0;background:#f0a357}#talk.play{right:auto;left:14px;bottom:100px;pointer-events:none}#talk.play>*{pointer-events:none}#talk.play .set,#talk.play .top{display:none}#talk.play .box{background:none;padding:0 4px}#talk.play .log{max-height:150px;overflow:hidden;justify-content:flex-end;text-shadow:0 0 4px #000,0 0 2px #000}#talk.play .log .old{display:none}#talk.play form{display:none}#talk.play.type form{display:flex}#talk.play.type .box{background:rgba(8,9,11,.86);padding:10px 12px}#talk.play.type .log .old{display:block}#talk.play.type .log{max-height:200px}`;
const ui = {}; let warn = '';
function build() {
  document.head.append(Object.assign($('style'), { textContent: css })); const r = ui.root = $('section'); r.id = 'talk'; r.hidden = true; r.setAttribute('aria-label', 'Talk');
  ui.top = $('div', 'row top'); ui.fold = $('button'); ui.fold.type = 'button'; ui.fold.onclick = () => { st.open = !st.open; draw(); }; ui.top.append($('span', 'grow'), ui.fold); ui.box = $('div', 'box');
  ui.set = $('div', 'set'); ui.set.style.cssText = 'display:flex;flex-direction:column;gap:8px'; ui.people = $('div'); ui.people.style.cssText = 'display:flex;flex-direction:column;gap:4px';
  ui.mic = $('button', 'main'); ui.mic.type = 'button'; ui.mic.onclick = async () => { ui.mic.disabled = true; st.mic ? micOff() : await micOn(); ui.mic.disabled = false; canvas(); };
  ui.dev = $('select'); ui.dev.onchange = () => micOn(ui.dev.value); ui.bar = $('div', 'bar'); ui.lv = $('i'); ui.bar.append(ui.lv);
  const range = (k, a, b, v, f) => { const l = $('label', 'row fine'), s = $('span', 'grow'), i = $('input'); i.type = 'range'; i.min = a; i.max = b; i.step = .05; i.value = v; i.style.width = '52%'; i.oninput = () => f(+i.value); s.dataset.k = k; l.append(s, i); return l; };
  ui.gain = range('gain', 0, 3, 1, v => { st.gain = v; if (st.mic) st.mic.g.gain.value = v; }); ui.keys = $('div', 'fine'); ui.warn = $('div', 'fine'); ui.warn.setAttribute('role', 'status'); ui.warn.style.color = '#f0a357';
  ui.set.append(ui.people, ui.mic, ui.dev, ui.bar, ui.gain, ui.warn, ui.keys); ui.log = $('div', 'log'); ui.log.setAttribute('role', 'log');
  ui.form = $('form', 'row'); ui.in = $('input'); ui.in.type = 'text'; ui.in.maxLength = 200; ui.in.autocomplete = 'off'; ui.go = $('button', 'main'); const g = $('div', 'grow'); g.append(ui.in); ui.form.append(g, ui.go);
  ui.form.onsubmit = e => { e.preventDefault(); const s = ui.in.value.trim(); if (s) post({ t: 'chat', s }); ui.in.value = ''; if (st.night) closeChat(); };
  ui.in.onfocus = () => typing(true); ui.in.onblur = () => typing(false); for (const e of ['keydown', 'keyup', 'keypress']) r.addEventListener(e, x => { x.stopPropagation(); if (e === 'keydown' && x.key === 'Escape') { x.preventDefault(); closeChat(); } });
  ui.box.append(ui.set, ui.log, ui.form); r.append(ui.top, ui.box); document.body.append(r); labels();
}
const canvas = () => document.getElementById('canvas')?.focus({ preventScroll: true });
function labels() { ui.in.placeholder = T('say'); ui.in.setAttribute('aria-label', T('say')); ui.go.textContent = T('send'); ui.keys.textContent = `${T('keys')} ${T('priv')}`; ui.gain.firstChild.textContent = T('gain'); ui.dev.setAttribute('aria-label', T('mic')); }
function typing(v) { if (st.typing === v) return; st.typing = v; push({ t: 'typing', on: v }); ui.root.classList.toggle('type', v); }
function closeChat() { ui.in.blur(); typing(false); canvas(); }
function note(k) { warn = k; draw(); }
function draw() {
  if (!ui.root) return; const play = st.night && !st.panel; ui.root.hidden = !st.on; ui.root.classList.toggle('play', play); ui.box.hidden = !play && !st.open; ui.fold.textContent = st.open ? T('hide') : T('show');
  ui.mic.textContent = st.mic ? T('mic_off') : T('mic_on'); ui.mic.className = st.mic ? '' : 'main'; ui.dev.hidden = ui.bar.hidden = ui.gain.hidden = !st.mic; ui.warn.hidden = !warn; ui.warn.textContent = warn ? T(warn) : '';
  const key = JSON.stringify([...st.people.values()].map(p => [p.uid, p.name, p.away, p.voice, p.state, st.muted.has(p.uid), !!st.mic, st.lang])); if (key === ui.key) return; ui.key = key;
  ui.people.replaceChildren(...[...st.people.values()].map(p => {
    const me = p.uid === st.uid, r = $('div', 'row'), w = $('div', 'grow who'), n = $('b', '', p.name); n.style.color = p.col; p.dot = $('span', 'dot'); w.append(n, ' ', $('small', '', me ? `(${T('you')})` : p.away ? T('away') : !p.voice && !st.mic ? '' : p.state === 'failed' ? T('failed') : p.state === 'linking' ? T('linking') : !p.voice ? T('novoice') : '')); r.append(p.dot, w);
    if (!me) { const v = $('input'); v.type = 'range'; v.min = 0; v.max = 2; v.step = .05; v.value = st.vols[p.uid] ?? 1; v.style.width = '64px'; v.setAttribute('aria-label', `${T('vol')}: ${p.name}`); v.oninput = () => { st.vols[p.uid] = +v.value; mix(); };
      const b = $('button', '', st.muted.has(p.uid) ? T('unmute') : T('mute')); b.type = 'button'; b.setAttribute('aria-pressed', st.muted.has(p.uid)); b.onclick = () => { const on = !st.muted.has(p.uid); on ? st.muted.add(p.uid) : st.muted.delete(p.uid); push({ t: 'mute', peer: p.peer, on }); for (const l of ui.log.children) if (l.dataset.uid === p.uid) l.hidden = on; mix(); draw(); }; r.append(v, b); }
    return r; }));
}
function line(c, old) {
  const d = $('div'), t = $('time', '', new Date(c.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })), b = $('b', '', c.name); b.style.color = st.people.get(c.uid)?.col || '#e0d9c7'; d.dataset.uid = c.uid; d.append(t, b, ': ' + c.s); d.hidden = st.muted.has(c.uid);
  ui.log.append(d); while (ui.log.children.length > 60) ui.log.firstChild.remove(); ui.log.scrollTop = 1e6; if (old) d.classList.add('old'); else setTimeout(() => d.classList.add('old'), 14000);
}

// ------------------------------------------------------------------ what the game tells us
function room(o) {
  if (o.lang !== st.lang) { st.lang = o.lang; ui.key = ''; labels(); }
  const was = st.on; st.on = o.on; st.uid = o.uid || st.uid; st.code = o.code;
  if (!o.on) { for (const p of st.people.values()) hang(p); st.people.clear(); micOff(); ui.log.replaceChildren(); st.hist = 0; st.uid = ''; st.muted.clear(); draw(); if (was) try { history.replaceState(null, '', location.pathname); } catch { /* framed */ } return; }
  if (o.code) try { history.replaceState(null, '', '?room=' + o.code); } catch { /* framed */ }
  const seen = new Set(); for (const q of o.p) { seen.add(q.uid); const p = st.people.get(q.uid); if (p) Object.assign(p, q); else st.people.set(q.uid, { ...q, talk: 0, state: '', w: null }); }
  for (const [u, p] of st.people) if (!seen.has(u)) { hang(p); st.people.delete(u); }
  for (const p of st.people.values()) if (p.uid !== st.uid && !p.pc && !p.away && (p.voice || st.mic)) link(p);
  draw(); mix();
}
const byPeer = k => { for (const p of st.people.values()) if (p.peer === k) return p; return null; };
const HL = window.HL = {
  online: false, st, _t: 0,
  recv(s) {
    const o = JSON.parse(s);
    if (o.t === 'room') room(o);
    else if (o.t === 'welcome') { st.uid = o.uid; st.ice = o.ice; const last = st.hist; for (const c of o.hist) if (c.ts > last) { line(c, Date.now() - c.ts > 14000); st.hist = Math.max(st.hist, c.ts); } }
    else if (o.t === 'chat') { line(o); st.hist = Math.max(st.hist, o.ts); }
    else if (o.t === 'sig') heardSig(o.from, o.d);
    else if (o.t === 'pos') { st.night = o.night; st.jam = o.jam; st.vol = o.vol; for (const p of st.people.values()) { p.w = o.p[p.peer] || null; if (p.uid !== st.uid) feed(p); } if (st.wasNight !== st.night) { st.wasNight = st.night; draw(); } mix(); }
    else if (o.t === 'talk') { const p = st.people.get(o.uid); if (p) { p.talk = o.m; mix(); } }
    else if (o.t === 'panel') { st.panel = o.on; draw(); }
    else if (o.t === 'err' && o.e.startsWith('chat_')) { ui.warn.hidden = false; ui.warn.textContent = TX[o.e] ? T(o.e) : ''; setTimeout(() => { ui.warn.textContent = warn ? T(warn) : ''; }, 3000); }
  },
  poll() {
    const now = performance.now();
    if (now - this._t > 110) { this._t = now; const lv = {}; let any = false;
      if (st.mic) ui.lv.style.width = Math.min(100, level(st.mic) * 420) + '%';
      for (const p of st.people.values()) { let v = 0; if (p.uid === st.uid) v = st.mic && st.talk ? level(st.mic) : 0; else if (p.nodes && p.talk && (p.air > .01 || p.rad > .01)) { v = level(p.nodes); lv[p.peer] = +v.toFixed(3); any = true; } p.dot?.classList.toggle('on', v > .012); }
      if (any || this._any) push({ t: 'lv', p: lv }); this._any = any; if (st.jam > .3) mix(); }
    if (!out.length) return ''; return JSON.stringify(out.splice(0));
  },
  talk(m) { st.talk = m; if (st.mic) st.mic.track.enabled = m > 0; for (const p of st.people.values()) if (p.uid !== st.uid) feed(p); mix(); },
  openChat() { if (!st.on) return; st.open = true; draw(); typing(true); ui.root.classList.add('type'); ui.in.focus({ preventScroll: true }); },
  copy(s) { const old = () => { const a = $('textarea'); a.value = s; document.body.append(a); a.select(); try { document.execCommand('copy'); } catch { /* shown on screen anyway */ } a.remove(); canvas(); }; if (navigator.clipboard?.writeText) navigator.clipboard.writeText(s).catch(old); else old(); },
  seat(code, tok) { store.set('hl_seat', tok ? code + '|' + tok : ''); },
  invited() { const q = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6), s = (store.get('hl_seat') || '').split('|'); return q ? (s[0] === q && s[1] ? `${q}|${s[1]}` : `${q}|`) : ''; },
  micOn, micOff, reach,
};

// ------------------------------------------------------------------ a hidden tab must not freeze the night for everyone else
// Browsers stop drawing in background tabs. While you are in a room, a small timer keeps the game ticking instead.
const raf = window.requestAnimationFrame.bind(window), caf = window.cancelAnimationFrame.bind(window); let wait = new Map(), id = 1e9, w = null, drawn = performance.now();
const flush = () => { const l = [...wait.values()]; wait = new Map(); const n = performance.now(); for (const e of l) { if (e.r) caf(e.r); e.f(n); } };
window.requestAnimationFrame = f => { const k = ++id, e = { f, r: 0 }; wait.set(k, e); if (!document.hidden) e.r = raf(n => { drawn = performance.now(); if (wait.delete(k)) f(n); }); return k; };
window.cancelAnimationFrame = k => { const e = wait.get(k); if (e) { caf(e.r); wait.delete(k); } else caf(k); };
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (!st.on) return; if (!w) try { w = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),40)'], { type: 'text/javascript' }))); w.onmessage = () => { if (document.hidden && st.on) flush(); }; } catch { setInterval(() => { if (document.hidden && st.on) flush(); }, 50); } }
  else for (const [k, e] of wait) if (!e.r) e.r = raf(n => { if (wait.delete(k)) e.f(n); });
});
setInterval(() => { if (document.hidden || !st.on || !wait.size) { drawn = performance.now(); return; } if (performance.now() - drawn > 400) flush(); }, 60); // the window is covered: no frames come, but friends are still playing
window.addEventListener('pagehide', () => { for (const p of st.people.values()) hang(p); });

const health = n => { const c = new AbortController(), t = setTimeout(() => c.abort(), 5000); return fetch('api/health', { cache: 'no-store', signal: c.signal }).then(r => r.ok ? r.json() : null).then(j => { HL.online = j?.game === 'huwag-lumingon'; }).catch(() => n > 1 ? health(n - 1) : null).finally(() => clearTimeout(t)); };
HL.ready = health(3);
build();
})();
