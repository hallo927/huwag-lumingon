// Start-up. The menu needs little, so it comes first; the barangay follows in the background, a few files at a time.
(() => {
'use strict';
const $ = i => document.getElementById(i), go = $('go'), door = $('door'), note = $('note'), full = $('full'), canvas = $('canvas'), bar = $('bar').firstElementChild;
const T = { t0: performance.now(), marks: {} }, mark = k => { if (!(k in T.marks)) { T.marks[k] = Math.round(performance.now()); try { performance.mark(k); } catch { /* old browser */ } } };
const MAX = 4, state = {}, jobs = []; let F = null, engine = null, running = 0, clicked = false, menu = false, stage = 'Connecting';
const B = window.BOOT = { marks: T.marks, mark, state, tries: 0, failed: '', transferred: () => performance.getEntriesByType('resource').reduce((a, e) => a + (e.transferSize || 0), 0) };
const fail = m => { B.failed = m; note.textContent = m; go.disabled = false; go.textContent = 'Try again'; go.onclick = () => location.reload(); door.hidden = false; door.classList.remove('gone'); };

// ---------------------------------------------------------------- downloads: at most four at once, most urgent first, three tries each
function want(name) { const f = F.files[name], s = state[name] = { name, got: 0, size: f.size, done: false }; s.promise = new Promise((ok, no) => { jobs.push({ f, s, ok, no, n: 0 }); }); s.promise.catch(() => {}); next(); return s.promise; }
function next() { while (running < MAX && jobs.length) { jobs.sort((a, b) => a.f.order - b.f.order); const j = jobs.shift(); running++; pull(j).then(b => { running--; j.s.done = true; j.ok(b); next(); }, e => { running--; if (++j.n < 3) { B.tries++; setTimeout(() => { jobs.push(j); next(); }, 700 * j.n * j.n); } else j.no(e); next(); }); } }
async function pull({ f, s }) {
  s.got = 0; const c = new AbortController(); let dog = 0; const pet = () => { clearTimeout(dog); dog = setTimeout(() => c.abort(), 25000); }; pet(); // nothing at all for 25 s: drop it and ask again
  try {
    const r = await fetch(f.url, { signal: c.signal, priority: f.order < 2 ? 'high' : 'low' }); if (!r.ok) throw new Error(f.url + ' ' + r.status);
    let body = r.body; if (f.gz) body = body.pipeThrough(new DecompressionStream('gzip'));
    const rd = body.getReader(), out = new Uint8Array(f.size); let n = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; if (n + value.length > f.size) throw new Error('size'); out.set(value, n); n += value.length; s.got = n; pet(); show(); }
    if (n !== f.size) throw new Error('short'); return out;
  } finally { clearTimeout(dog); }
}
/** 0 to 1, by what each file weighs on the wire */
B.progress = names => { let a = 0, t = 0; for (const n of names) { const f = F?.files[n]; if (!f) continue; t += f.wire; a += f.wire * (state[n] ? state[n].done ? 1 : state[n].got / f.size : 0); } return t ? a / t : 1; };
function show() { if (menu || B.failed) return; const p = Math.floor(Math.min(.99, B.progress(['boot']) * .35 + wasm() * .65) * 100); bar.style.width = p + '%'; go.textContent = clicked ? 'Starting' : 'Play'; note.textContent = clicked || !B.ready ? `${stage} ${p}%` : ''; }
const wasm = () => state.wasm ? state.wasm.done ? 1 : state.wasm.got / state.wasm.size : 0;

// ---------------------------------------------------------------- the engine starts by itself, behind the title page
async function main() {
  const miss = []; if (!('WebAssembly' in window)) miss.push('WebAssembly'); if (!WARM.start(canvas)) miss.push('WebGL 2'); if (miss.length) { fail(`This browser cannot run the game. It is missing: ${miss.join(', ')}. Try the newest Chrome or Edge, with hardware acceleration on.`); return; }
  mark('page'); stage = 'Downloading the game';
  F = await (await fetch('files.json', { cache: 'no-cache' })).json(); mark('manifest');
  const sh = fetch(F.shaders).then(r => new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json()).then(l => { WARM.load(l); WARM.recall(F.version); }).catch(() => {});
  const js = new Promise((ok, no) => { const s = document.createElement('script'); s.src = F.engine; s.onload = ok; s.onerror = no; document.body.append(s); });
  // the engine itself: handed over while it is still arriving, so it compiles as it downloads and the browser can keep the result
  const w = state.wasm = { got: 0, size: F.files.wasm.size, done: false }; let over; w.over = new Promise(q => { over = q; });     // the big files wait for this, so they never slow it down
  // the first time, count the bytes for the progress bar. later the response is handed over untouched, because only then can the browser reuse its compiled copy
  let seen = false; try { seen = localStorage.getItem('hl_engine') === F.files.wasm.url; localStorage.setItem('hl_engine', F.files.wasm.url); } catch { /* private window */ }
  window.BOOT_WASM = async () => {
    for (let t = 0; ; t++) { try {
      const r = await fetch(F.files.wasm.url, { priority: 'high' }); if (!r.ok) throw new Error('engine ' + r.status); if (seen) { w.done = true; show(); return r; }     // everything is already on this computer, so the processor is the slow part: the rest waits until the engine is up
      const c = r.clone().body.getReader(); (async () => { for (;;) { const { done, value } = await c.read(); if (done) break; w.got += value.length; show(); } w.done = true; mark('engine_file'); over(); show(); })().catch(over); return r;
    } catch (e) { if (t > 1) throw e; B.tries++; await new Promise(q => setTimeout(q, 800 * (t + 1))); } }
  };
  const pack = want('boot'); go.disabled = false; go.textContent = 'Play'; show();
  await js; await sh; mark('engine_js'); Error.stackTraceLimit = 0;              // the engine makes thousands of small errors while looking for files
  engine = new Engine({ args: window.HL_ARGS || [], canvas, canvasResizePolicy: 2, executable: 'godot', mainPack: 'godot.pck', experimentalVK: false, focusCanvas: false, gdextensionLibs: [], persistentPaths: ['/userfs'], fileSizes: { 'godot.wasm': F.files.wasm.size } });
  B.engine = engine; const init = B.up = engine.init('godot'); const boot = await pack; mark('boot_pack'); w.over.then(rest); await init; over(); mark('engine_ready'); stage = 'Opening the menu'; show();
  engine.copyToFS('godot.pck', boot.buffer); await new Promise(r => setTimeout(r, 0)); await engine.start({ args: ['--main-pack', 'godot.pck', ...(window.HL_ARGS || [])] }); mark('engine_running'); Error.stackTraceLimit = 10;
}
/** everything the night needs, then the finer textures. each lands in the engine's own file system when it is complete */
function rest() { WARM.want(1); const of = t => Promise.all(Object.entries(F.files).filter(([, f]) => f.pack && t(f.order)).map(([n]) => land(n))); of(o => o === 2).then(() => of(o => o > 2)); }
const land = n => want(n).then(async b => { mark('got_' + n); await B.up; engine.copyToFS(`/tmp/${n}.pck`, b.buffer); state[n].path = `/tmp/${n}.pck`; }).catch(() => { state[n].failed = true; });
B.poll = () => { const o = {}; for (const [n, f] of Object.entries(F.files)) if (f.pack && n !== 'boot') { const s = state[n] || {}; o[n] = [f.order, +(s.done ? 1 : (s.got || 0) / f.size).toFixed(3), s.path || '', s.failed ? 1 : 0]; } return JSON.stringify(o); };
B.retry = n => { if (state[n]?.failed) land(n); };
B.free = n => { try { engine.rtenv?.FS?.unlink(`/tmp/${n}.pck`); } catch { /* it stays */ } };
B.online = () => HL.online;
B.menu = () => { menu = true; mark('menu'); if (clicked) open(); else { note.textContent = ''; bar.style.width = '100%'; } };
B.shaders = g => { WARM.want(g); return WARM.left(g); };
function open() { door.classList.add('gone'); setTimeout(() => { door.hidden = true; }, 520); full.hidden = !document.fullscreenEnabled; canvas.focus(); mark('entered'); }
go.onclick = () => { if (clicked) return; clicked = true; mark('click'); go.disabled = true; if (menu) open(); else show(); };
B.entered = () => door.hidden || door.classList.contains('gone');
HL.ready.then(() => { $('net').hidden = !HL.online; const q = HL.invited(); if (HL.online && q) note.dataset.room = q.split('|')[0]; });
full.onclick = () => document.documentElement.requestFullscreen().then(() => canvas.focus()).catch(() => {});
document.addEventListener('fullscreenchange', () => { full.hidden = !!document.fullscreenElement; });
document.addEventListener('pointerlockchange', () => { full.style.opacity = document.pointerLockElement ? '0' : '1'; });
main().catch(e => fail('The game could not start. ' + (navigator.onLine === false ? 'You seem to be offline.' : 'Check your connection and try again.') + ' (' + (e && e.message || e) + ')'));
})();
