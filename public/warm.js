// Builds the game's shaders ahead of time, many at once, while the player is still in the menu.
// Without this the browser builds them one by one at the moment they are first drawn, and the game freezes.
// The list ships with the game. Whatever a particular graphics card still needs is remembered for the next visit.
(() => {
'use strict';
const W = window.WARM = { gl: null, hit: 0, miss: 0, made: 0, total: 0, blocked: 0, missing: [], stage: 0 };
const ATTR = { alpha: false, depth: true, stencil: false, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false };
const KEY = 'hl_warm', bank = new Map(), known = new Set(), queue = [], busy = []; let par = null, timer = 0, saveT = 0;
const hash = s => { let a = 0x811c9dc5, b = 0x1000193; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b + c, 0x5bd1e995) ^ (b >>> 13); } return (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36); };
const id = (v, f, t) => hash(v) + '|' + hash(f) + '|' + (t || '');

W.start = canvas => {
  const gl = W.gl = canvas.getContext('webgl2', ATTR); if (!gl) return null;
  for (const e of gl.getSupportedExtensions()) if (!/debug|lose_context/.test(e)) gl.getExtension(e); // shaders may rely on any of these being on
  par = gl.getExtension('KHR_parallel_shader_compile'); hook(gl); return gl;
};
/** list: {L: unique lines, S: [[line numbers]...], P: [[vertex, fragment, varyings, stage]...]} */
W.load = list => {
  const src = list.S.map(s => s.map(i => list.L[i]).join('\n'));
  for (const [v, f, t, g] of list.P) { queue.push({ v: src[v], f: src[f], t: t || '', g: g || 0 }); known.add(hash(src[v])); known.add(hash(src[f])); }
  W.total += list.P.length; queue.sort((a, b) => a.g - b.g); pump();
};
W.want = g => { if (g > 2 && !par) return; W.stage = Math.max(W.stage, g); pump(); };          // how far ahead to build
W.left = g => queue.filter(q => q.g <= g).length + busy.filter(q => q.g <= g).length;
const raw = {};
function make(q) {
  const gl = W.gl, p = gl.createProgram(), s = [];
  for (const [t, x] of [[gl.VERTEX_SHADER, q.v], [gl.FRAGMENT_SHADER, q.f]]) { const h = gl.createShader(t); raw.shaderSource.call(gl, h, x); raw.compileShader.call(gl, h); raw.attachShader.call(gl, p, h); s.push(h); }
  if (q.t) raw.transformFeedbackVaryings.call(gl, p, q.t.split(','), Number(q.t.split('/')[1] || gl.INTERLEAVED_ATTRIBS));
  raw.linkProgram.call(gl, p); for (const h of s) gl.deleteShader(h); q.p = p; const k = id(q.v, q.f, q.t); if (!bank.has(k)) bank.set(k, []); bank.get(k).push(q); W.made++;
}
function pump() {
  if (!W.gl || timer || W.gl.isContextLost()) return;
  const run = () => {
    timer = 0; if (par) for (let i = busy.length - 1; i >= 0; i--) if (raw.getProgramParameter.call(W.gl, busy[i].p, par.COMPLETION_STATUS_KHR)) { busy[i].done = true; busy.splice(i, 1); }
    const room = par ? W.stage > 2 ? 3 : 12 : 1; if (!par) busy.length = 0;
    const t0 = performance.now(); while (queue.length && queue[0].g <= W.stage && busy.length < room && performance.now() - t0 < 5) { const q = queue.shift(); make(q); busy.push(q); if (!par) raw.getProgramParameter.call(W.gl, q.p, W.gl.LINK_STATUS); }
    W.gl.flush(); if (busy.length || (queue.length && queue[0].g <= W.stage)) timer = setTimeout(run, par ? 12 : 30);
  };
  timer = setTimeout(run, 0);
}
function hook(gl) {
  for (const k of ['shaderSource', 'compileShader', 'getShaderParameter', 'attachShader', 'transformFeedbackVaryings', 'linkProgram', 'getProgramParameter']) raw[k] = gl[k];
  gl.shaderSource = (s, x) => { s._x = x; s._h = hash(x); s._w = 0; raw.shaderSource.call(gl, s, x); };
  gl.compileShader = s => { if (known.has(s._h)) { s._w = 1; return; } raw.compileShader.call(gl, s); };                    // decided when it is linked
  gl.getShaderParameter = (s, q) => s._w === 1 && q === gl.COMPILE_STATUS ? true : raw.getShaderParameter.call(gl, s, q);
  gl.attachShader = (p, s) => { (p._s = p._s || []).push(s); raw.attachShader.call(gl, p, s); };
  gl.transformFeedbackVaryings = (p, v, m) => { p._t = v.join(',') + (m === gl.INTERLEAVED_ATTRIBS ? '' : '/' + m); raw.transformFeedbackVaryings.call(gl, p, v, m); };
}
/** called by the engine in place of linkProgram: returns the program to use from now on */
W.link = (table, n, gl) => {
  const p = table[n], s = p._s || [], v = s.find(x => raw.getShaderParameter.call(gl, x, gl.SHADER_TYPE) === gl.VERTEX_SHADER), f = s.find(x => x !== v);
  if (v && f && gl === W.gl) {
    const k = v._h + '|' + f._h + '|' + (p._t || ''); let l = bank.get(k), q = l && l.shift();
    if (!q) { const i = queue.findIndex(x => id(x.v, x.f, x.t) === k); if (i >= 0) { q = queue.splice(i, 1)[0]; make(q); bank.get(k).shift(); } }
    if (q) {
      const t = performance.now(), ok = raw.getProgramParameter.call(gl, q.p, gl.LINK_STATUS); W.blocked += performance.now() - t; const b = busy.indexOf(q); if (b >= 0) busy.splice(b, 1);
      if (ok) { for (const a of ['name', 'maxUniformLength', 'maxAttributeLength', 'maxUniformBlockNameLength', 'uniformIdCounter']) q.p[a] = p[a]; gl.deleteProgram(p); table[n] = q.p; W.hit++; return q.p; }
    }
    W.miss++; W.missing.push([v._x, f._x, p._t || '']); remember();
  }
  for (const x of s) if (x._w === 1) { x._w = 2; raw.compileShader.call(gl, x); }
  const t = performance.now(); raw.linkProgram.call(gl, p); if (window.WARM_TIME) { raw.getProgramParameter.call(gl, p, gl.LINK_STATUS); } W.blocked += performance.now() - t; return p;
};
W.pack = l => { const L = [], li = new Map(), S = [], si = new Map(); const src = x => { if (!si.has(x)) { si.set(x, S.length); S.push(x.split('\n').map(y => { if (!li.has(y)) { li.set(y, L.length); L.push(y); } return li.get(y); })); } return si.get(x); }; const P = l.map(([v, f, t, g]) => [src(v), src(f), t, g || 0]); return { L, S, P }; };

// ------------------------------------------------------------------ remembered between visits, per graphics card and game version
const db = () => new Promise((ok, no) => { const r = indexedDB.open(KEY, 1); r.onupgradeneeded = () => r.result.createObjectStore('s'); r.onsuccess = () => ok(r.result); r.onerror = no; });
W.tag = '';
function remember() { clearTimeout(saveT); saveT = setTimeout(async () => { try { const d = await db(); d.transaction('s', 'readwrite').objectStore('s').put({ tag: W.tag, list: W.pack(W.old.concat(W.missing).slice(-400)) }, 'extra'); } catch { /* private window: it simply is not remembered */ } }, 4000); }
W.old = [];
W.recall = async tag => { W.tag = tag; try { const d = await db(); const r = await new Promise((ok, no) => { const q = d.transaction('s').objectStore('s').get('extra'); q.onsuccess = () => ok(q.result); q.onerror = no; }); if (r && r.tag === tag) { const l = r.list; W.old = l.P.map(([v, f, t]) => [l.S[v].map(i => l.L[i]).join('\n'), l.S[f].map(i => l.L[i]).join('\n'), t]); l.P.forEach(p => { p[3] = 1; }); W.load(l); } } catch { /* nothing remembered */ } };
})();
