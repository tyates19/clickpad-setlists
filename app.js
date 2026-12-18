// ClickPad SetLists: a ClickPad STOMP (or Nano) on a computer's USB cable, through Chrome's or Edge's Web MIDI.
// The page is the pedal's screen and buttons, like the app's pedal mode (PedalSync.swift): it keeps nothing of its
// own. Plugged in, it gathers the pedal's setlists, settings and imported sounds; every change goes to the pedal as
// it's made; custom sounds picked on the computer are converted here and sent to the pedal. Nothing is stored in the
// browser. Leaving with changes the pedal hasn't got yet asks first (the browser's own "Leave site?").
import { Link, MODEL, OP, ST, BUSY, C, MA, MemSource, parseList, readState, SETTINGS, SETLISTS, LIST } from './link.js';
import { DemoPedal } from './demo.js';
import * as S from './sound.js';

// ---------- small helpers ----------

const $ = id => document.getElementById(id);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el[k] = v;
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k[0] === '.') el[k.slice(1)] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}
const svg = (inner, size = 24) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', `0 0 ${size} ${size}`); s.innerHTML = inner; return s; };
const now = () => performance.now();
const nowSec = () => Math.floor(Date.now() / 1000);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16))).toUpperCase();
const text = bytes => new TextDecoder().decode(bytes);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const sameId = (a, b) => !!a && !!b && a.toUpperCase() === b.toUpperCase();

// ---------- music (Theme.swift's Music) ----------

const KEYS = S.KEYS;
const OLD_METERS = [[4, 4], [2, 4], [3, 4], [6, 4], [6, 8], [3, 8]];
const METER_PRESETS = [1, 2, 0, 5, 4];
function meterParts(m) {
  if (m >= 0 && m < OLD_METERS.length) return OLD_METERS[m];
  const b = Math.floor((m - 100) / 10), n = m % 10;
  return m > 100 && m < 200 && b >= 1 && b <= 9 && (n === 4 || n === 8) ? [b, n] : [4, 4];
}
function makeMeter(beats, note) {
  const i = OLD_METERS.findIndex(([b, n]) => b === beats && n === note);
  return i >= 0 ? i : 100 + 10 * beats + note;
}
const meterText = m => meterParts(m).join('/');
const keyText = k => KEYS[((k % 12) + 12) % 12];

// ---------- colors (Theme.swift) ----------

const COL = { red: '#f87171', pink: '#da6bc9', green: '#4ade80', amber: '#f5a524', teal: '#02d0c3', blue: '#5ccbff', text: '#e6edf5', dim: '#7d8fa6' };
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const css = ([r, g, b]) => `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
// Color Dim: 40% of the way from the plain ring's gray to the button's color
const dimRing = hex => css(mix([0x47, 0x4e, 0x57], rgb(hex), 0.40));
// the plain ring: Theme.off at 55% over the button's body
const OFF_RING = css(mix(rgb('#2e343b'), rgb('#5b636d'), 0.55));

// ---------- the background (MemphisBackground.swift: same seed, grid, shapes and colors) ----------

class SplitMix {
  constructor(seed) { this.s = BigInt(seed); }
  next() {
    const M = (1n << 64n) - 1n;
    this.s = (this.s + 0x9E3779B97F4A7C15n) & M;
    let z = this.s;
    z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M;
    z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M;
    z ^= z >> 31n;
    return Number(z >> 11n) / 2 ** 53;
  }
}
const BG_COLORS = ['#02d0c3', '#6b9ac1', '#a081c2', '#da6bc9', '#f5a524'];
const BG_WEIGHTS = [['sprinkle', 22], ['squiggle', 14], ['tri', 11], ['ring', 11], ['zigzag', 9], ['dot', 9], ['half', 7], ['plus', 6], ['triFill', 5], ['dots', 6]];
function drawBackground(scale) {
  const c = $('bg'), dpr = window.devicePixelRatio || 1, W = innerWidth, H = innerHeight;
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#15181c'; g.fillRect(0, 0, W, H);
  const rng = new SplitMix(0x905C0F), cell = 46 * scale, total = BG_WEIGHTS.reduce((a, [, w]) => a + w, 0);
  let row = 0;
  for (let gy = 0; gy < H + cell; gy += cell, row++) {
    for (let gx = 0; gx < W + cell; gx += cell) {
      if (rng.next() >= 0.8) continue;
      const x = gx + (row % 2 === 1 ? cell / 2 : 0) + (rng.next() - 0.5) * cell * 0.6;
      const y = gy + (rng.next() - 0.5) * cell * 0.6;
      let pick = rng.next() * total, kind = 'dot';
      for (const [k, w] of BG_WEIGHTS) { pick -= w; if (pick <= 0) { kind = k; break; } }
      const color = BG_COLORS[Math.floor(rng.next() * BG_COLORS.length) % BG_COLORS.length];
      const a = 0.20 + rng.next() * 0.16, ang = rng.next() * 2 * Math.PI, s = (0.85 + rng.next() * 0.45) * scale;
      g.save(); g.translate(x, y); g.rotate(ang); g.scale(s, s);
      g.globalAlpha = a; g.strokeStyle = color; g.fillStyle = color; g.lineWidth = 2; g.lineCap = 'round'; g.lineJoin = 'round';
      bgShape(g, kind);
      g.restore();
    }
  }
}
function bgShape(g, kind) {
  const P = new Path2D();
  switch (kind) {
    case 'sprinkle': P.roundRect ? P.roundRect(-7, -1.6, 14, 3.2, 1.6) : P.rect(-7, -1.6, 14, 3.2); g.fill(P); return;
    case 'ring': P.arc(0, 0, 5.5, 0, 2 * Math.PI); g.stroke(P); return;
    case 'dot': P.arc(0, 0, 2.6, 0, 2 * Math.PI); g.fill(P); return;
    case 'tri': P.moveTo(0, -7); P.lineTo(6.5, 5); P.lineTo(-6.5, 5); P.closePath(); g.stroke(P); return;
    case 'triFill': P.moveTo(0, -5); P.lineTo(4.6, 3.6); P.lineTo(-4.6, 3.6); P.closePath(); g.fill(P); return;
    case 'squiggle': P.moveTo(-12, 0); P.bezierCurveTo(-9, -5, -6, -5, -3, 0); P.bezierCurveTo(0, 5, 3, 5, 6, 0); P.bezierCurveTo(9, -5, 11, -5, 12, -2); g.stroke(P); return;
    case 'zigzag': P.moveTo(-11, 3); [[-6.5, -3], [-2, 3], [2.5, -3], [7, 3], [11, -3]].forEach(([x, y]) => P.lineTo(x, y)); g.stroke(P); return;
    case 'half': for (let i = 0; i <= 16; i++) { const t = Math.PI + Math.PI * i / 16; const x = 6 * Math.cos(t), y = 1.5 + 6 * Math.sin(t); i ? P.lineTo(x, y) : P.moveTo(x, y); } P.closePath(); g.fill(P); return;
    case 'plus': P.moveTo(-5, 0); P.lineTo(5, 0); P.moveTo(0, -5); P.lineTo(0, 5); g.stroke(P); return;
    case 'dots': for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) { P.moveTo(i * 4.5 + 1.2, j * 4.5); P.arc(i * 4.5, j * 4.5, 1.2, 0, 2 * Math.PI); } g.fill(P); return;
  }
}

// ---------- the page's state ----------

const SETTINGS_DEFAULTS = { levels: [0, 0, 0, -5, -16, 0, -5.5], layers: 7, countIn: 2, padFadeIn: 4, padFadeOut: 4, trigger: 1,
  midiClockOut: true, clickSounds: [null, null, null, null], countSound: null, padSound: null, colorDim: true,
  colorDimButtons: 127, clickColor: 0, padColor: 1, activeSetlist: null };
const SONG_DEFAULTS = { bpm: 72, meter: 0, countIn: 2, key: 7, padOnStart: true, padOnStop: false, padSync: true, layers: 7,
  autoAdvance: true, padCustom: true, clickOnStart: true, countInOwn: true, customClick: false, clickLevels: [0, 0, 0, -5, -16],
  customPad: false, padLevel: 0, countLevel: -5.5, fadeIn: 4, fadeOut: 4, clickSounds: [null, null, null, null],
  customCount: false, countSection: true, beatTempo: false };
const LIMITS = { setlists: 20, songs: 50 };
const TRANSFER_MINIMUM = 4900;   // the opening screen's loop through all six shapes (the app's transferMinimum)

const app = {
  link: new Link(MODEL.WEB), demo: null, midi: null, input: null, output: null,
  live: false, connected: false, everConnected: false, pedal: 'STOMP', firmware: '',
  state: null, mode: 0, modeSentAt: -1e9,
  files: new Map(), setlists: null, settings: null, sounds: [], soundFiles: new Map(),
  dirty: { setlists: false, settings: false }, version: { setlists: 0, settings: 0 }, pushTimer: 0, pushing: false,
  uploading: false, busy: false, waiting: [], tapUntil: 0, lastBeatSerial: null, browse: 0, listVersion: 0,
  wantConnect: false, screen: 'start',
};
const pedalLabel = () => (app.demo ? 'Demo ' : '') + app.pedal;
const songOf = (s) => ({ ...SONG_DEFAULTS, ...s });
function activeList() {
  const lists = app.setlists || [];
  return lists.find(l => sameId(l.id, app.settings && app.settings.activeSetlist)) || lists[0] || null;
}
const unsent = () => app.dirty.setlists || app.dirty.settings || app.uploading;

// ---------- the link ----------

function request(op, name, start) { return new Promise(res => { app.waiting.push({ op, name, res }); start(); }); }
app.link.onDone = (op, status, name, data) => {
  const i = app.waiting.findIndex(w => w.op === op && w.name === name);
  if (i >= 0) app.waiting.splice(i, 1)[0].res({ status, data });
};
const get = name => request(OP.GET, name, () => app.link.get(name));
const put = (name, bytes, time = nowSec()) => request(OP.PUT, name, () => app.link.put(name, new MemSource(bytes), time));
const del = name => request(OP.DEL, name, () => app.link.del(name));
function cmd(type, a = 0) {
  if (type === C.MODE) { app.modeSentAt = now(); app.mode = a; render(); }
  if (app.connected) app.link.command(type, a, 0);
}
const press = action => { if (app.connected) app.link.press(action); };

app.link.onInfo = info => {
  app.pedal = info.model === MODEL.NANO ? 'Nano' : 'STOMP';
  app.firmware = info.firmware;
  if (app.connected) return;
  app.connected = true;
  connected();
};
app.link.onState = bytes => {
  const s = readState(bytes);
  if (!s) return;
  if (s.clockOn && app.lastBeatSerial !== null && s.beatSerial !== app.lastBeatSerial) app.tapUntil = now() + 90;
  app.lastBeatSerial = s.beatSerial;
  // As in the app: a new cue, or a song starting, stopping or waiting for the bar line, brings the list back to the cued song
  const o = app.state;
  const listMoved = !o || o.cue !== s.cue || o.playing !== s.playing || o.pendingSong !== s.pendingSong || o.transport !== s.transport;
  app.state = s;
  if (now() - app.modeSentAt > 600) app.mode = s.padMode ? 2 : s.setlistMode ? 1 : 0;
  if (listMoved && !listDrag) app.browse = 0;
  render();
};
app.link.onChanged = async name => {   // changed on the pedal itself: take it, unless changes of ours are waiting
  if (app.busy || app.dirty.setlists || app.dirty.settings) return;
  if (name !== SETLISTS && name !== SETTINGS) return;
  const r = await get(name);
  if (r.status !== ST.OK) return;
  try {
    const o = JSON.parse(text(r.data));
    if (name === SETLISTS && Array.isArray(o)) { app.setlists = o; app.listVersion++; }
    if (name === SETTINGS && o && typeof o === 'object') app.settings = withDefaults(o);
  } catch { return; }
  render(); refreshSheet();
};

// Runs the link: resends, sends what's waiting, carries the demo pedal's answers.
function pump() {
  const t = now();
  app.link.poll(t);
  if (app.demo) app.demo.poll(t);
  for (let i = 0; i < 64; i++) {
    let moved = false, m;
    while ((m = app.link.next())) {
      moved = true;
      if (app.demo) app.demo.link.feed(m, t);
      else if (app.output && app.live) { try { app.output.send(m); } catch (e) { console.warn('MIDI send', e); } }
    }
    if (app.demo) while ((m = app.demo.link.next())) { moved = true; app.link.feed(m, t); }
    if (!moved) break;
  }
  if (app.connected && !app.demo && !app.link.heardWithin(t, 8000)) lost();
}
setInterval(pump, 5);

// ---------- Web MIDI: finding the pedal ----------

const isPedalPort = p => /ClickPad (STOMP|Nano)/i.test(p.name || '');
// The start: "Plug in STOMP to get started". Once the browser lets the page look at MIDI devices, Connect stays
// greyed until a STOMP is plugged in (Tanner, Dec 14). Before that (a first visit), nothing can be seen: Connect is
// what asks the browser, so it's lit. Connect (or Try Again): the loop turns in place of the button and text at
// once, through all six shapes before the page says how it went.
function pedalPorts() {
  let input = null, output = null;
  if (app.midi) {
    app.midi.inputs.forEach(p => { if (!input && isPedalPort(p) && p.state === 'connected') input = p; });
    app.midi.outputs.forEach(p => { if (!output && isPedalPort(p) && p.state === 'connected') output = p; });
  }
  return { input, output, found: !!(input && output) };
}
function startScreen() {
  const found = pedalPorts().found, canLook = !!app.midi;
  const more = [h('button', { class: 'primary', disabled: canLook && !found, onclick: connectMidi }, 'Connect')];
  // Firefox doesn't notice a device plugged in after the page opened
  if (canLook && !found && isFirefox) more.push(h('button', { class: 'linkish', onclick: () => location.reload() }, 'Plugged it in? Reload this page'));
  more.push(demoLink());
  // A first visit: say what the browser is about to ask (it asks once; after that it remembers this page)
  const detail = canLook ? null : isFirefox ? 'The first time you connect STOMP, Firefox asks to add a permission for this page: choose Continue to Installation, then Add.'
    : 'The first time you connect STOMP, your browser asks to use MIDI devices: choose Allow.';
  showSplash({ message: 'Plug in STOMP to get started', detail, more, screen: 'start' });
}
async function connectMidi() {
  app.wantConnect = true;
  let asking = false;   // the browser is about to show its "allow MIDI devices" box
  if (!app.midi && !isFirefox && !isMobile) {
    try { asking = (await navigator.permissions.query({ name: 'midi', sysex: true })).state === 'prompt'; } catch { asking = false; }
  }
  showSplash({ message: 'Connecting to your STOMP…', detail: asking ? 'Click Allow in the box at the top left of this window.' : null,
    loop: true, screen: 'connecting', cue: asking ? 'allow' : null });
  const started = splash.shownAt;
  if (!app.midi) {
    try {
      app.midi = await navigator.requestMIDIAccess({ sysex: true });
      app.midi.onstatechange = scanMidi;
      if (asking) { splashDetail(''); showCue(null); }
    } catch {
      showCue(null);
      await waitOut(started);
      app.wantConnect = false;
      showConnect('denied');
      return;
    }
  }
  scanMidi();
  if (app.live || app.setlists) return;   // found it: "Gathering..." carries on from the same loop
  await waitOut(started);
  if (!app.live && !app.setlists) { app.wantConnect = false; startScreen(); }
}
function scanMidi() {
  if (app.demo || !app.midi) return;
  const { input, output, found } = pedalPorts();
  if (found && !app.live && app.wantConnect) {   // after Connect, and when a STOMP comes back after being unplugged
    app.input = input; app.output = output;
    input.onmidimessage = e => { app.link.feed(e.data, now()); pump(); };
    begin();
  } else if (!found && app.live) {
    lost();
  }
  if (app.screen === 'start') startScreen();   // Connect lights up (or greys) as a STOMP comes and goes
}

function begin() {
  app.live = true; app.connected = false;
  app.link.reset();
  app.link.hello(nowSec(), 'ClickPad SetLists webpage');
  updateBanner();
}

// The pedal went (unplugged, or stopped answering). The page keeps what it shows; changes wait for it to come back.
function lost() {
  if (app.input) app.input.onmidimessage = null;
  app.input = null; app.output = null;
  app.live = false; app.connected = false; app.state = null;
  app.link.reset();
  updateBanner(); render();
  if (!app.setlists) { app.wantConnect = false; startScreen(); }
}

async function connected() {
  app.everConnected = true;
  updateBanner();
  if (app.setlists && (app.dirty.setlists || app.dirty.settings)) {   // changes waited for the pedal: send them
    const r = await get(LIST);
    if (r.status === ST.OK) app.files = parseList(r.data);
    await loadSounds();
    pushDocs();
    return;
  }
  await gather();
}

// "Gathering STOMP Settings and Setlists…": reads the pedal's documents and imported sounds to show them.
async function gather() {
  app.busy = true;
  showSplash({ message: `Gathering ${app.pedal} Settings and Setlists…`, loop: true });
  const started = splash.shownAt;   // after Connect, the same loop: the full turn counts from when it started
  const list = await get(LIST);
  if (list.status !== ST.OK) { app.busy = false; if (!app.live) return; showConnect('noanswer'); return; }
  app.files = parseList(list.data);
  const L = app.files.has(SETLISTS) ? await get(SETLISTS) : null;
  const G = app.files.has(SETTINGS) ? await get(SETTINGS) : null;
  let lists = [], settings = {};
  try { if (L && L.status === ST.OK) lists = JSON.parse(text(L.data)); } catch { lists = []; }
  try { if (G && G.status === ST.OK) settings = JSON.parse(text(G.data)); } catch { settings = {}; }
  await loadSounds();
  if (!app.live) { app.busy = false; return; }
  app.setlists = Array.isArray(lists) ? lists : [];
  app.settings = withDefaults(settings && typeof settings === 'object' ? settings : {});
  app.listVersion++;
  let made = false;
  if (!app.setlists.length) { app.setlists.push({ id: uuid(), name: 'Setlist 1', songs: [] }); made = true; }
  await waitOut(started);
  app.busy = false;
  hideSplash();
  render();
  if (made) changed('setlists');
}

async function loadSounds() {
  const out = [], files = new Map();
  for (const name of [...app.files.keys()].sort()) {
    if (!/^sounds\/[^/]+\.json$/.test(name)) continue;
    const r = await get(name);
    if (r.status !== ST.OK) continue;
    try {
      const o = JSON.parse(text(r.data));
      if (o && o.id && S.KINDS[o.kind] && o.name) { const id = String(o.id).toUpperCase(); out.push({ id, kind: o.kind, name: o.name }); files.set(id, o.files || []); }
    } catch { /* not a sound description */ }
  }
  app.sounds = out; app.soundFiles = files;
}

function withDefaults(s) {
  const o = { ...SETTINGS_DEFAULTS, ...s };
  if (!Array.isArray(o.levels) || o.levels.length !== 7) o.levels = [...SETTINGS_DEFAULTS.levels];
  if (!Array.isArray(o.clickSounds) || o.clickSounds.length !== 4) o.clickSounds = [null, null, null, null];
  return o;
}

// ---------- changes go to the pedal ----------

function changed(which) {
  app.dirty[which] = true;
  app.version[which]++;
  if (which === 'setlists') app.listVersion++;
  schedulePush(300);
  render();
  updateBanner();
}
function schedulePush(ms) { clearTimeout(app.pushTimer); app.pushTimer = setTimeout(pushDocs, ms); }
async function pushDocs() {
  if (app.pushing || !app.connected || app.uploading) { if (unsent()) schedulePush(500); return; }
  app.pushing = true;
  let failed = false;
  try {
    for (const which of ['setlists', 'settings']) {
      if (!app.dirty[which]) continue;
      const v = app.version[which];
      const doc = which === 'setlists' ? JSON.stringify(app.setlists) : JSON.stringify(app.settings);
      const r = await put(which === 'setlists' ? SETLISTS : SETTINGS, new TextEncoder().encode(doc));
      if (r.status === ST.OK) { if (app.version[which] === v) app.dirty[which] = false; }
      else { failed = true; break; }
    }
  } finally { app.pushing = false; }
  if (unsent() && app.connected) schedulePush(failed ? 2000 : 50);
  updateBanner();
}

addEventListener('beforeunload', e => { if (unsent()) { e.preventDefault(); e.returnValue = ''; } });

function updateBanner() {
  const b = $('banner');
  const show = app.everConnected && !app.live && !app.demo;
  b.hidden = !show;
  if (show) b.textContent = unsent() ? `${app.pedal} disconnected. Plug it back in to send your changes.` : `${app.pedal} disconnected. Plug it back in.`;
}

// ---------- the opening screen, for connecting and transfers (SplashView) ----------

const LOOP_SHAPES = [
  ['#02d0c3', '<circle r="10" fill="none" stroke="#02d0c3" stroke-width="3.4"/>'],
  ['#f5a524', '<polygon points="0,-10.2 10.6,8.2 -10.6,8.2" fill="none" stroke="#f5a524" stroke-width="3.4" stroke-linejoin="round"/>'],
  ['#a081c2', '<path d="M-13.2 1 C-9.9 -5 -6.6 -5 -3.3 1 C0 7 3.3 7 6.6 1 C9.9 -5 12.1 -5 13.2 -1.2" fill="none" stroke="#a081c2" stroke-width="3.4" stroke-linecap="round"/>'],
  ['#da6bc9', '<path d="M-10.5 5 A10.5 10.5 0 0 1 10.5 5 Z" fill="#da6bc9"/>'],
  ['#6b9ac1', '<polyline points="-12.6,4.5 -7.6,-4.5 -2.5,4.5 2.5,-4.5 7.6,4.5 12.6,-4.5" fill="none" stroke="#6b9ac1" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>'],
  ['#f5a524', [-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => `<circle cx="${i * 8.5}" cy="${j * 8.5}" r="2.5" fill="#f5a524"/>`)).join('')],
];
const splash = { shownAt: 0, loop: null, raf: 0, turns: [], start: 0, opts: null };
function randomTurns() {
  const out = [];
  for (let i = 0; i < 24; i++) { let d; do { d = Math.floor(Math.random() * 4); } while (d === out[out.length - 1]); out.push(d); }
  if (out[23] === out[0]) out[23] = [0, 1, 2, 3].find(x => x !== out[0] && x !== out[22]);
  return out;
}
const ease = x => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
function loopFrame() {
  const el = splash.loop;
  if (!el) return;
  const t = (now() - splash.start) / 1000 - 0.79;   // fades in after 0.35 s; the first turn waits 0.44 s more
  const HOLD = 0.36, FLIP = 0.46, P = HOLD + FLIP;
  const step = t > 0 ? Math.floor(t / P) : 0, ph = t > 0 ? t - step * P : 0;
  const p = ease(clamp((ph - HOLD) / FLIP, 0, 1)), turn = splash.turns[step % 24];
  const ax = turn >= 2 ? 'X' : 'Y', sg = turn % 2 === 0 ? -1 : 1, side = el.offsetWidth, half = side / 2;
  const face = (k, deg, op) => `<div class="face" style="opacity:${op};transform:translateZ(${-half}px) rotate${ax}(${deg}deg) translateZ(${half}px)"><svg width="100%" height="100%" viewBox="-16 -16 32 32">${LOOP_SHAPES[k % 6][1]}</svg></div>`;
  el.style.perspective = side * 3.2 + 'px';
  el.style.opacity = now() - splash.start > 350 ? 1 : 0;
  el.innerHTML = (p < 1 ? face(step, sg * 90 * p, 1 - 0.85 * p) : '') + (p > 0 ? face(step + 1, sg * 90 * (p - 1), 0.15 + 0.85 * p) : '');
  splash.raf = requestAnimationFrame(loopFrame);
}
// The logo is sized from the window's height, and from its width too, so a skinny window (or a phone held upright)
// shows all of it (Tanner, Dec 14). The lines under it flow in one column, so a line that wraps pushes the
// ones below it down instead of running into them. In a skinny window the whole group is centered top to bottom.
const LOGO_ROW = 2.95;   // the logo row's width, in logo heights: the name 1.87, "by" with its gaps 0.4, T19 0.68
function layoutSplash() {
  const o = splash.opts, el = $('splash');
  if (!o || el.hidden) return;
  splash.moved = false;
  build(0, innerHeight);
  // If the arrow to the browser's box would sit on the logo, everything moves down below it (a smaller or skinny window).
  const cue = $('cue');
  if (!cue.hidden && cue.children.length) {
    let bottom = 0, left = Infinity, right = 0;
    for (const c of cue.children) { const r = c.getBoundingClientRect(); bottom = Math.max(bottom, r.bottom); left = Math.min(left, r.left); right = Math.max(right, r.right); }
    const lg = splash.logoBox, reserve = bottom + 16;
    if (bottom > lg.top && right > lg.left && left < lg.right && innerHeight - reserve >= 260) { build(reserve, innerHeight - reserve); splash.moved = true; }
  }
  cancelAnimationFrame(splash.raf);
  if (splash.loop) splash.raf = requestAnimationFrame(loopFrame);

  // Lays everything out in the band from top0, H tall.
  function build(top0, H) {
    const W = innerWidth;
    const byHeight = Math.min(H * 0.34, 220), byWidth = (W - 32) / LOGO_ROW;
    const logoH = Math.min(byHeight, byWidth);
    const Hv = byWidth < byHeight ? Math.min(H, Math.max(logoH / 0.34, 300)) : H;   // the height it's laid out for: less than H in a skinny window
    const logoY = Hv / 2 - logoH * 0.2975, logoBottom = logoY + logoH / 2;
    const hasText = !!(o.message || o.more);
    const loopY = hasText ? logoBottom + (Hv - logoBottom) * 0.34 : (logoBottom + Hv) / 2;
    const loopS = logoH * 0.385;
    el.innerHTML = '';
    el.append(h('div', { class: 'logos', style: `top:${logoY - logoH / 2}px;height:${logoH}px;gap:${logoH * 0.12}px` },
      h('img', { src: 'img/clickpad_name.png', alt: 'ClickPad', style: `height:${logoH}px` }),
      h('div', { style: `display:flex;align-items:flex-end;gap:${logoH * 0.06}px` },
        h('span', { class: 'by', style: `font-size:${logoH * 0.16}px` }, 'by'),
        h('img', { src: 'img/t19_logo.png', alt: 'T19 Audio', style: `height:${logoH * 0.55}px` }))));
    splash.loop = null;
    let y = loopY + loopS * 0.5 + logoH * 0.16;
    if (o.loop) {
      splash.loop = h('div', { class: 'loop', style: `width:${loopS}px;height:${loopS}px;top:${loopY - loopS / 2}px;margin-left:${-loopS / 2}px;opacity:0;transition:opacity .45s ease-out` });
      el.append(splash.loop);
    } else {
      y = loopY - logoH * 0.05;
    }
    // the message, the detail and the buttons, spaced as before when each fits on one line
    const msgF = Math.max(15, logoH * 0.12), detF = Math.max(13, logoH * 0.095);
    const col = h('div', { class: 'col', style: `top:${y - logoH * 0.08}px` });
    if (o.message) col.append(h('div', { class: 'msg', style: `font-size:${msgF}px;line-height:1.2` }, o.message));
    if (o.detail) col.append(h('div', { class: 'detail', style: `font-size:${detF}px;line-height:1.25;margin-top:${o.message ? Math.max(4, logoH * 0.18 - msgF * 1.2) : 0}px` }, o.detail));
    if (o.more) {
      const gap = o.detail ? logoH * 0.22 - detF * 1.25 : logoH * 0.24 - msgF * 1.2;
      col.append(h('div', { class: 'more', style: `margin-top:${o.message || o.detail ? Math.max(10, gap) : 0}px` }, o.more));
    }
    if (col.childNodes.length) el.append(col);
    // in a skinny window, everything is centered top to bottom in the band
    let shift = top0;
    if (Hv < H) {
      const bottom = Math.max(col.childNodes.length ? col.getBoundingClientRect().bottom : 0, splash.loop ? loopY + loopS / 2 : 0, logoBottom);
      shift += Math.max(0, (H - (bottom - (logoY - logoH / 2))) / 2 - (logoY - logoH / 2));
    }
    if (shift) for (const c of el.children) c.style.top = `${parseFloat(c.style.top) + shift}px`;
    const rowW = logoH * LOGO_ROW;
    splash.logoBox = { top: logoY - logoH / 2 + shift, left: (W - rowW) / 2, right: (W + rowW) / 2 };
  }
}
function showSplash(opts) {
  const el = $('splash');
  // the loop starts over (from its first shape) unless it's already turning
  const fresh = el.hidden || el.classList.contains('fading') || !(splash.opts && splash.opts.loop);
  if (fresh) { splash.shownAt = now(); splash.start = now(); splash.turns = randomTurns(); }
  splash.opts = opts;
  app.screen = opts.screen || 'other';
  showCue(opts.cue || null);
  el.hidden = false; el.classList.remove('fading');
  for (const id of ['stage', 'sheet-wrap', 'dialog-wrap', 'turn']) $(id).style.visibility = 'hidden';   // it covers everything
  layoutSplash();
}
// Only the detail line changes (the loop keeps turning).
function splashDetail(detail) {
  splash.opts.detail = detail;
  const d = document.querySelector('#splash .detail');
  if (d) d.textContent = detail; else layoutSplash();
}
async function waitOut(started) { const left = TRANSFER_MINIMUM - (now() - started); if (left > 0) await sleep(left); }
function hideSplash() {
  const el = $('splash');
  if (el.hidden) return;
  $('stage').hidden = false;
  for (const id of ['stage', 'sheet-wrap', 'dialog-wrap', 'turn']) $(id).style.visibility = 'visible';
  el.classList.add('fading');
  app.screen = 'main';
  showCue(null);
  setTimeout(() => { if (el.classList.contains('fading')) { el.hidden = true; cancelAnimationFrame(splash.raf); splash.loop = null; } }, 620);
}

const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Firefox only offers MIDI access while a MIDI device is plugged in (with none, it says no at once), through a small
// "site permission add-on" it makes for the page; and it doesn't notice a device plugged in later (reload).
const isFirefox = /Firefox\//.test(navigator.userAgent);
const isMobile = /Android|Mobile/i.test(navigator.userAgent);   // phones and tablets show the browser's box elsewhere
// Phones and tablets: the browser's bars only hide when a page scrolls, and this one doesn't, so it goes full screen
// instead (Tanner, Dec 14). A browser allows that only on a tap: the first tap on the pedal screen does it, and a
// button by the gear brings it back after leaving full screen (the phone's back gesture).
const canFull = isMobile && !!document.fullscreenEnabled && !!document.documentElement.requestFullscreen;
let autoFull = canFull;
function goFull() { autoFull = false; document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {}); }
function updateFull() { $('full').hidden = !canFull || !!document.fullscreenElement; }
document.addEventListener('fullscreenchange', updateFull);
$('full').onclick = goFull;
updateFull();
addEventListener('pointerup', () => {
  if (autoFull && !document.fullscreenElement && $('splash').hidden && $('sheet-wrap').hidden && $('dialog-wrap').hidden) goFull();
}, true);

// Phones (not tablets: their browsers leave "Mobile" out) held upright get "Please turn phone sideways" at the top of
// the pedal screen; the pedal itself just fits the width (Tanner, Dec 14).
if (/Mobile/i.test(navigator.userAgent)) {
  document.body.classList.add('phone');
  const icon = svg('<rect x="7" y="2.5" width="10" height="17" rx="2" fill="none" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M20 13.5a8 8 0 0 1-6.5 7.8M13.5 21.3l2.2-1.9M13.5 21.3l2.4 1.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>');
  icon.setAttribute('width', 22); icon.setAttribute('height', 22);
  $('turn').append(icon, document.createTextNode('Please turn phone sideways'));
}

// Chrome and Edge (on a computer) show their permission box, and the site-information icon, at the top left, just
// above the page: an arrow points there (Tanner, Dec 14). 'allow': the box asking to use MIDI devices hangs below
// the address bar, so the pointer sits under it, pointing up. 'icon': the icon at the left end of the address bar.
function showCue(kind) {
  const el = $('cue'), moved = splash.moved;
  splash.moved = false;
  el.hidden = !kind;
  el.innerHTML = '';
  if (!kind) {   // when everything moved down out of the arrow's way, it goes back
    if (moved && !$('splash').hidden && !$('splash').classList.contains('fading')) layoutSplash();
    return;
  }
  const arrow = (w, hgt, d) => { const a = svg(`<path d="${d}" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`, 100);
    a.setAttribute('width', w); a.setAttribute('height', hgt); a.classList.add('arrow'); return a; };
  if (kind === 'allow') {
    const a = arrow(90, 90, 'M50 92 L50 10 M24 36 L50 10 L76 36');
    a.style.left = '40px'; a.style.top = '170px';
    el.append(a, h('div', { class: 'pill', style: 'left:16px;top:268px' }, h('div', {}, 'Click Allow in the box'), h('div', {}, 'up here')));
  } else {
    const a = arrow(84, 84, 'M92 92 L14 14 M14 50 L14 14 L50 14');
    a.style.left = '10px'; a.style.top = '4px';
    el.append(a, h('div', { class: 'pill', style: 'left:84px;top:84px;max-width:calc(100vw - 96px)' }, 'Click this icon, then allow MIDI devices'));
  }
}
const demoLink = () => h('button', { class: 'linkish', onclick: startDemo }, 'No STOMP here? Try the demo');
function showConnect(why) {
  const demo = demoLink();
  if (why === 'unsupported') {
    showSplash({ message: isApple ? 'On iPhone and iPad, use the ClickPad app.' : 'Open this page in Chrome or Edge to connect your STOMP.',
      detail: isApple ? 'Plug the STOMP into your iPhone or iPad and open ClickPad by T19 Audio.' : 'This browser can\'t talk to USB devices.', more: [demo] });
  } else if (why === 'denied' && isFirefox) {
    showSplash({ message: 'Plug in STOMP, then click Try Again.',
      detail: 'Firefox then asks to add a permission for this page: choose Continue to Installation, then Add.',
      more: [h('button', { class: 'primary', onclick: connectMidi }, 'Try Again'), demo] });
  } else if (why === 'denied') {
    showSplash({ message: 'The browser needs permission to talk to your STOMP.',
      detail: 'Click the icon at the left end of the address bar, allow MIDI devices, then click Try Again.',
      more: [h('button', { class: 'primary', onclick: connectMidi }, 'Try Again'), demo], cue: isMobile ? null : 'icon' });
  } else if (why === 'noanswer') {
    showSplash({ message: 'Your STOMP isn\'t answering.', detail: 'Unplug it, plug it back in, then click Try Again.',
      more: [h('button', { class: 'primary', onclick: () => location.reload() }, 'Try Again'), demo] });
  } else {
    startScreen();
  }
}
function startDemo() {
  if (app.midi) app.midi.onstatechange = null;
  if (app.input) app.input.onmidimessage = null;
  app.input = null; app.output = null;
  app.demo = new DemoPedal();
  begin();
}

// ---------- the pedal on the screen ----------

// The pedal grows with the window, but no bigger than on an 11-inch tablet (Tanner, Dec 14: a big monitor made it huge).
const MAX_SCALE = 1.45;   // 820 x 380 points -> about 1190 x 550, an 11-inch iPad's layout in landscape
let k = 1;
function fit() {
  k = clamp(Math.min(innerWidth / 820, innerHeight / 380), 0.3, MAX_SCALE);
  $('stage').style.transform = `translate(-50%, -50%) scale(${k})`;
  drawBackground(k);
  layoutSplash();
}
addEventListener('resize', fit);

// A footswitch (FootButtons.swift): body, resting ring (gray, or the color dimmed), lit ring, press flash, cap.
function footButton(host, def) {
  const btn = h('div', { class: 'btn', role: 'button', tabindex: '-1' }, h('div', { class: 'body' }), h('div', { class: 'ring base' }),
    h('div', { class: 'ring lit' }), h('div', { class: 'ring flash' }), h('div', { class: 'cap' }));
  const lbl = h('div', { class: 'lbl' });
  const fb = h('div', { class: 'fb' }, btn, lbl);
  host.replaceWith(fb);
  const base = btn.children[1], lit = btn.children[2], flash = btn.children[3];
  let downAt = 0, touching = false, cur = {};
  btn.onpointerdown = e => {
    e.preventDefault();
    if (cur.dimmed) return;
    btn.setPointerCapture(e.pointerId);
    touching = true; downAt = now();
    flash.classList.toggle('on', !!cur.flashes);
    btn.classList.add('down');
    if (cur.onDown) cur.onDown();
  };
  const up = () => {
    if (!touching) return;
    touching = false;
    if (cur.onUp) cur.onUp();
    setTimeout(() => { if (!touching) btn.classList.remove('down'); }, Math.max(0, 60 - (now() - downAt)));
  };
  btn.onpointerup = up; btn.onpointercancel = up; btn.onlostpointercapture = up;
  return {
    update(o) {
      cur = o;
      if (lbl.textContent !== o.label) lbl.textContent = o.label;
      fb.classList.toggle('dimmed', !!o.dimmed); btn.classList.toggle('dimmed', !!o.dimmed);
      base.style.borderColor = o.colorDim && !o.dimmed ? dimRing(o.color) : OFF_RING;
      lit.style.borderColor = o.color; lit.style.opacity = o.level || 0;
      flash.style.borderColor = o.level > 0.5 ? '#fff' : o.color;
      flash.style.boxShadow = `0 0 18px ${o.color}`;
      btn.style.boxShadow = o.level ? `0 0 17px color-mix(in srgb, ${o.color} ${Math.round(60 * o.level)}%, transparent)` : 'none';
    },
    pressedByPedal() { btn.classList.add('down'); flash.classList.toggle('on', !!cur.flashes); setTimeout(() => btn.classList.remove('down'), 120); },
  };
}

const buttons = {};
function buildPedal() {
  buttons.stop = footButton($('b-stop'));
  buttons.click = footButton($('b-click'));
  buttons.start = footButton($('b-start'));
  buttons.tap = footButton($('b-tap'));
  buttons.pad = footButton($('b-pad'));
  $('gear').onclick = () => openSheet(settingsPage());
  const seg = $('mode');
  seg.append(h('div', { class: 'thumb', style: 'width:calc((100% - 4px) / 3)' }), ...['Manual', 'Setlist', 'Pad'].map((t, i) => h('span', { role: 'radio', 'data-i': i }, t)));
  seg.onclick = e => { const i = e.target.closest('span')?.dataset.i; if (i !== undefined && +i !== app.mode) cmd(C.MODE, +i); };
}

const dims = bit => !!app.settings && app.settings.colorDim && (app.settings.colorDimButtons & (1 << bit)) !== 0;
function renderButtons() {
  const s = app.state || {}, pad = app.mode === 2, running = !!s.clockOn;
  buttons.stop.update({ label: 'STOP', color: COL.red, flashes: true, colorDim: dims(0),
    onDown: () => cmd(C.STOPSWITCH, 1), onUp: () => cmd(C.STOPSWITCH, 0) });
  buttons.start.update({ label: 'START', color: COL.green, flashes: true, colorDim: dims(1), onDown: () => cmd(C.START) });
  buttons.tap.update(pad && !running ? { label: 'TAP', color: COL.amber, dimmed: true }
    : { label: 'TAP', color: COL.amber, level: now() < app.tapUntil ? 1 : 0, flashes: running, colorDim: dims(2), onDown: () => cmd(C.TAP) });
  buttons.click.update(pad ? { label: 'KEY ▲', color: COL.blue, flashes: true, colorDim: dims(5), onDown: () => cmd(C.CLICK, 0) }
    : { label: 'CLICK', color: COL.pink, level: s.clockOn && s.clickAudible ? 1 : 0, colorDim: dims(4), onDown: () => cmd(C.CLICK, 0) });
  buttons.pad.update(pad ? { label: 'KEY ▼', color: COL.blue, flashes: true, colorDim: dims(6), onDown: () => cmd(C.PAD, 0) }
    : { label: 'PAD', color: COL.teal, level: s.padLevel || 0, colorDim: dims(3), onDown: () => cmd(C.PAD, 0) });
}

// Level meters (LevelMeters.swift): outputs 1-4, -48 dB to +6 dB, 0 dB at 82%.
const METER_POINTS = [[-48, 0], [-24, 0.22], [-12, 0.45], [-6, 0.62], [0, 0.82], [6, 1]];
function meterPos(level) {
  if (!(level > 0)) return 0;
  const db = 20 * Math.log10(level);
  if (db <= -48) return 0;
  for (let i = 1; i < METER_POINTS.length; i++) {
    const [d0, a0] = METER_POINTS[i - 1], [d1, a1] = METER_POINTS[i];
    if (db <= d1) return a0 + (a1 - a0) * (db - d0) / (d1 - d0);
  }
  return 1;
}
function metersEl() {
  return h('div', { class: 'meters' }, ...[1, 2, 3, 4].map(n => h('div', { class: 'm' }, h('b', null, n), h('i', null, h('u'), h('s')))));
}
function updateMeters(root) {
  const s = app.state, bars = root.querySelectorAll('.meters u');
  bars.forEach((u, i) => { const p = s ? meterPos(s.outLevel[i]) : 0; u.style.clipPath = `inset(0 ${(100 - p * 100).toFixed(1)}% 0 0)`; });
}

// The screen, rebuilt when the mode or the songs change, updated in place as the pedal plays.
const screen = { mode: -1, version: -1, el: null };
function renderScreen() {
  const content = $('content'), s = app.state || { bpm: 72, key: 7, meter: 0, cue: 0, keyLevel: new Array(12).fill(0), outLevel: [] };
  if (screen.mode !== app.mode || (app.mode === 1 && screen.version !== app.listVersion)) {
    screen.mode = app.mode; screen.version = app.listVersion;
    content.innerHTML = '';
    content.append(metersEl());
    if (app.mode === 0) content.append(manualEl());
    else if (app.mode === 1) content.append(setlistEl());
    else content.append(padEl());
  }
  updateMeters(content);
  if (app.mode === 0) updateManual(s);
  else if (app.mode === 1) updateSetlist(s);
  else updatePad(s);
}

function manualEl() {
  return h('div', { class: 'manual' },
    h('div', { class: 'row' },
      h('div', { class: 'tempo', onclick: () => tempoDialog(app.state ? app.state.bpm : 72, v => cmd(C.TEMPO, v)) }, h('b', { id: 'm-bpm' }), h('span', null, 'BPM')),
      h('div', { class: 'key', onclick: () => keyDialog(app.state ? app.state.key : 7, v => cmd(C.KEY, v)) }, h('span', null, 'KEY'), h('b', { id: 'm-key' }))),
    h('div', { class: 'meter', onclick: () => meterDialog(app.state ? app.state.meter : 0, v => cmd(C.METER, v)) }, h('span', null, 'METER'), h('b', { id: 'm-meter' })));
}
function updateManual(s) {
  $('m-bpm').textContent = s.bpm;
  $('m-key').textContent = keyText(s.key);
  $('m-key').style.color = css(mix(rgb('#d8d8d8'), rgb(COL.teal), clamp(s.keyLevel[((s.key % 12) + 12) % 12] || 0, 0, 1)));
  $('m-meter').textContent = meterText(s.meter);
}

// Pad mode (PadScreen): the white box is one piece behind the screen, seen only through the keys, like windows. KEY ▲ /
// KEY ▼ slide it to the next key with the slide switches' spring, and the gaps between the keys hide it as it passes; a
// tapped key gets it straight away. Each key shows its own window onto the box (its copy, clipped by the key). The
// pad's color glows above it, as loud as the pad is in each key (Tanner, Dec 14: as in the app).
const padBox = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, key: -1, tapped: null, raf: 0, last: 0, dirty: false };
function padEl() {
  padBox.key = -1;   // the first update puts it in place, without a slide
  return h('div', { class: 'pad' }, ...KEYS.map((name, i) => h('button', { 'data-k': i, onclick: () => { padBox.tapped = i; cmd(C.KEY, i); } },
    h('b', { class: 'wb' }), h('i', { class: 'glow' }), h('span', null, name))));
}
function placeBox() {
  const bs = document.querySelectorAll('.pad button');
  if (bs.length < 12) return;
  const px = bs[1].offsetLeft - bs[0].offsetLeft, py = bs[4].offsetTop - bs[0].offsetTop;
  padBox.dirty = !px || !py;   // not laid out yet (the pedal hidden): placed on a later update
  if (padBox.dirty) return;
  bs.forEach((b, i) => { b.firstChild.style.transform = `translate(${(padBox.x - i % 4) * px}px,${(padBox.y - Math.floor(i / 4)) * py}px)`; });
}
// The spring of the slide switches (iPhone/iPad: response 0.28 s, damping 0.78; Android: stiffness 504). A new step
// during a slide carries its motion into the next one.
function padSlide(t) {
  const dt = Math.min(0.05, Math.max(0, (t - padBox.last) / 1000));
  padBox.last = t;
  const K = 504, D = 2 * 0.78 * Math.sqrt(K), n = Math.max(1, Math.ceil(dt / 0.002)), step = dt / n;
  for (let j = 0; j < n; j++) {
    padBox.vx += (-K * (padBox.x - padBox.tx) - D * padBox.vx) * step; padBox.x += padBox.vx * step;
    padBox.vy += (-K * (padBox.y - padBox.ty) - D * padBox.vy) * step; padBox.y += padBox.vy * step;
  }
  const done = Math.abs(padBox.x - padBox.tx) + Math.abs(padBox.y - padBox.ty) < 0.002 && Math.abs(padBox.vx) + Math.abs(padBox.vy) < 0.02;
  if (done) { padBox.x = padBox.tx; padBox.y = padBox.ty; padBox.vx = padBox.vy = 0; }
  placeBox();
  padBox.raf = done || !document.querySelector('.pad') ? 0 : requestAnimationFrame(padSlide);
}
function updatePad(s) {
  const key = ((s.key % 12) + 12) % 12;
  if (key !== padBox.key) {
    padBox.tx = key % 4; padBox.ty = Math.floor(key / 4);
    if (padBox.key < 0 || padBox.tapped === key) {   // straight there
      cancelAnimationFrame(padBox.raf); padBox.raf = 0;
      padBox.x = padBox.tx; padBox.y = padBox.ty; padBox.vx = padBox.vy = 0;
      placeBox();
    } else if (!padBox.raf) {
      padBox.last = performance.now();
      padBox.raf = requestAnimationFrame(padSlide);
    }
    padBox.key = key; padBox.tapped = null;
  } else if (padBox.dirty) placeBox();
  document.querySelectorAll('.pad button').forEach((b, i) => {
    const lv = clamp(s.keyLevel[i] || 0, 0, 1);
    b.children[1].style.opacity = lv;
    b.style.color = i === key ? '#000' : css(mix(rgb(COL.text), [0, 0, 0], lv));
  });
}

// Setlist mode (SetlistScreen): the cued song in the middle, the others fading and tilting away; tap one to cue it,
// double-click or press and hold to edit it; drag, flick or scroll the wheel to browse (never changes the cue); the +
// opens the setlists; two arrows after the last song cue the first.
const ROW = 46.6;
let held = false;       // a press and hold just opened a song: the click that ends it doesn't cue
let listDrag = null;    // a drag on the setlist in progress
let dragged = false;    // a drag just ended: the click that ends it doesn't cue
function setlistEl() {
  const list = activeList(), songs = list ? list.songs : [];
  const wrap = h('div', { style: 'position:relative;flex:1;display:flex;flex-direction:column' });
  if (!songs.length) {
    wrap.append(h('div', { class: 'setlist', style: '-webkit-mask-image:none;mask-image:none' }, h('div', { class: 'empty' }, 'This setlist is empty. Tap + to add songs.')));
  } else {
    const rows = songs.map((q, i) => {
      const song = songOf(q);
      const badges = [];
      if (!song.clickOnStart) badges.push(h('span', { class: 'badge', title: 'Click off' }, 'C'));
      if (!song.padSync) badges.push(h('span', { class: 'badge', title: 'Pad sync off' }, 'S'));
      const row = h('div', { class: 'song', 'data-i': i },
        h('div', { class: 'band' }), h('div', { class: 'pbar' }),
        h('div', { class: 't' }, h('span', { class: 'mark' }), h('span', { class: 'n' }, `${i + 1}. `), h('span', null, song.name)),
        h('div', { class: 'd' },
          h('span', null, h('span', { style: 'color:var(--bpm)' }, 'TEMPO: '), h('span', { style: 'color:#fff' }, song.bpm)),
          h('span', null, h('span', { style: 'color:var(--teal)' }, 'KEY: '), h('span', { style: 'color:var(--key-value)' }, keyText(song.key))),
          h('span', null, h('span', { style: 'color:var(--pink)' }, 'METER: '), h('span', null, meterText(song.meter))), ...badges));
      row.onclick = () => { if (held || dragged) { held = dragged = false; return; } app.browse = 0; cmd(C.CUE, i); };
      row.ondblclick = () => openSheet(songPage(list.id, q.id), true);
      // press and hold opens the song too, as in the app (and on a phone or tablet, where double-tapping is awkward)
      row.onpointerdown = e => {
        held = false;
        const x = e.clientX, y = e.clientY;
        const timer = setTimeout(() => { held = true; openSheet(songPage(list.id, q.id), true); }, 500);
        const end = () => { clearTimeout(timer); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); removeEventListener('pointermove', move); };
        const move = m => { if (Math.hypot(m.clientX - x, m.clientY - y) > 10) end(); };
        addEventListener('pointerup', end); addEventListener('pointercancel', end); addEventListener('pointermove', move);
      };
      row.oncontextmenu = e => e.preventDefault();   // a long press on a touchscreen would open the browser's menu
      return row;
    });
    const back = songs.length > 1 ? h('div', { class: 'back' }, h('button', { 'aria-label': 'Back to the first song', onclick: e => { e.stopPropagation(); app.browse = 0; cmd(C.CUE, 0); } },
      svg('<path d="M4 12a8 8 0 0 1 13.7-5.6M20 12a8 8 0 0 1-13.7 5.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M18.5 2.5v4.5H14M5.5 21.5V17H10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'))) : null;
    const box = h('div', { class: 'setlist' }, h('div', { class: 'list' }, ...rows, back));
    box.onwheel = e => {   // browse without changing the cue
      e.preventDefault();
      const cue = app.state ? app.state.cue : 0;
      app.browse = clamp(app.browse + Math.sign(e.deltaY), -cue, songs.length - 1 - cue);
      renderScreen();
    };
    // Drag or flick (a finger on a phone or tablet, or a mouse), as in the app: the list follows, then the nearest
    // song snaps to the middle; a flick carries on a few songs. Browsing never changes the cue (a tap does).
    const browseLimit = v => { const cue = app.state ? app.state.cue : 0; return clamp(v, -cue, songs.length - 1 - cue); };
    box.onpointerdown = e => {
      if (e.button > 0) return;
      dragged = false;
      listDrag = { id: e.pointerId, y0: e.clientY, b0: app.browse, moved: false, pts: [[e.timeStamp, e.clientY]] };
    };
    box.onpointermove = e => {
      const d = listDrag;
      if (!d || e.pointerId !== d.id) return;
      const dy = e.clientY - d.y0;
      if (!d.moved) {
        if (Math.abs(dy) < 8) return;
        d.moved = true; d.y0 = e.clientY; box.classList.add('dragging');
        try { box.setPointerCapture(e.pointerId); } catch {}
      }
      d.pts.push([e.timeStamp, e.clientY]); if (d.pts.length > 6) d.pts.shift();
      app.browse = browseLimit(d.b0 - (e.clientY - d.y0) / ROW);
      renderScreen();
    };
    const dragEnd = e => {
      const d = listDrag;
      if (!d || e.pointerId !== d.id) return;
      listDrag = null;
      if (!d.moved) return;
      dragged = true; setTimeout(() => { dragged = false; }, 400);
      const [t0, y0] = d.pts[0], [t1, y1] = d.pts[d.pts.length - 1];
      const v = t1 > t0 && e.type !== 'pointercancel' ? (y1 - y0) / (t1 - t0) : 0;   // px per ms; a flick throws on
      const target = browseLimit(Math.round(app.browse - (v * 180) / ROW));
      const listEl = box.querySelector('.list');
      listEl.style.transitionDuration = `${Math.min(0.7, 0.25 + 0.06 * Math.abs(target - app.browse))}s`;
      box.classList.remove('dragging');
      app.browse = target;
      renderScreen();
      setTimeout(() => { listEl.style.transitionDuration = ''; }, 750);
    };
    box.onpointerup = dragEnd; box.onpointercancel = dragEnd;
    wrap.append(box);
  }
  wrap.append(h('button', { class: 'addlist', 'aria-label': 'Add or edit setlists', onclick: () => openSheet(libraryPage()) },
    svg('<path d="M12 4v16M4 12h16" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>')));
  return wrap;
}
function updateSetlist(s) {
  const box = document.querySelector('.setlist'), listEl = box && box.querySelector('.list');
  if (!listEl) return;
  const list = activeList(), songs = list ? list.songs : [], n = songs.length;
  const cue = clamp(s.cue, 0, Math.max(0, n - 1)), at = clamp(cue + app.browse, 0, Math.max(0, n - 1));
  const H = box.clientHeight || 120;
  const lift = n > 1 && cue === n - 1 && app.browse === 0 ? Math.min(ROW * 0.4, (H - ROW) / 2) : 0;
  listEl.style.transform = `translateY(${(H - ROW) / 2 - at * ROW - lift}px)`;
  listEl.querySelectorAll('.song').forEach((row, i) => {
    const song = songOf(songs[i] || {});
    const cued = i === cue, d = i - at, a = Math.min(Math.abs(d), 3);
    const playing = s.transport && s.playing === i, waiting = !playing && s.pendingSong === i;
    const carries = !playing && !waiting && s.lastSong === i && s.padLevel > 0.005 && !song.padSync;
    row.classList.toggle('cued', cued);
    row.classList.toggle('marked', !!(playing || waiting || carries));
    row.querySelector('.pbar').style.background = playing ? COL.green : waiting ? '#fff' : COL.teal;
    const mark = row.querySelector('.mark');
    mark.textContent = waiting ? '■ ' : playing || carries ? '▶ ' : '';
    mark.style.color = waiting ? '#fff' : playing ? COL.green : COL.teal;
    row.style.opacity = Math.max(cued ? 0.75 : 0, 1 - 0.27 * a);
    row.style.transform = `perspective(260px) rotateX(${-d * 16}deg) scale(${1 - 0.06 * a})`;
  });
}

let pending = 0;
function render() {
  if (pending) return;
  pending = requestAnimationFrame(() => { pending = 0; draw(); });
}
function draw() {
  if (!app.setlists || !buttons.stop) return;
  if ($('splash').hidden) { $('stage').hidden = false; $('stage').style.visibility = 'visible'; }
  const seg = $('mode');
  seg.querySelector('.thumb').style.transform = `translateX(${app.mode * 100}%)`;
  seg.querySelectorAll('span').forEach((sp, i) => sp.classList.toggle('on', i === app.mode));
  renderButtons();
  renderScreen();
}
setInterval(() => { if (app.state && app.state.clockOn) render(); }, 50);   // the TAP light goes out

// ---------- keyboard (the app's keys: Space, S, C, P, T, Tab, the number keys; arrows step songs) ----------

addEventListener('keydown', e => {
  if (!app.setlists || !$('sheet-wrap').hidden || !$('dialog-wrap').hidden || !$('splash').hidden) return;
  if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement && document.activeElement.tagName)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const code = e.code;
  const act = { Space: MA.STARTSTOP, KeyS: MA.STOP, KeyC: MA.CLICK, KeyP: MA.PAD, KeyT: MA.TAP, ArrowDown: MA.NEXT, ArrowRight: MA.NEXT,
    PageDown: MA.NEXT, ArrowUp: MA.PREV, ArrowLeft: MA.PREV, PageUp: MA.PREV }[code];
  if (code === 'Tab') { e.preventDefault(); cmd(C.MODE, (app.mode + 1) % 3); return; }
  const digit = /^(Digit|Numpad)([0-9])$/.exec(code);
  if (digit && app.mode === 1) { e.preventDefault(); const d = +digit[2]; cmd(C.SONG, d === 0 ? 9 : d - 1); return; }
  if (act === undefined || e.repeat) return;
  e.preventDefault();
  if (act === MA.STOP) cmd(C.STOP);
  else press(act);
  const which = { [MA.STARTSTOP]: 'start', [MA.STOP]: 'stop', [MA.CLICK]: 'click', [MA.PAD]: 'pad', [MA.TAP]: 'tap' }[act];
  if (which) buttons[which].pressedByPedal();
});

// ---------- dialogs ----------

function dialog(...kids) {
  const d = $('dialog');
  d.innerHTML = ''; d.append(...kids);
  $('dialog-wrap').hidden = false;
  const first = d.querySelector('input, select');
  if (first) setTimeout(() => first.focus(), 30);
}
const closeDialog = () => { $('dialog-wrap').hidden = true; };
$('dialog-wrap').onclick = e => { if (e.target.id === 'dialog-wrap') closeDialog(); };
const acts = (...b) => h('div', { class: 'acts' }, ...b);
function confirmDialog(title, message, label, onYes) {
  dialog(h('h3', null, title), message && h('p', null, message),
    acts(h('button', { onclick: closeDialog }, 'Cancel'), h('button', { class: 'danger', onclick: () => { closeDialog(); onYes(); } }, label)));
}
function alertDialog(title, message) { dialog(h('h3', null, title), h('p', null, message), acts(h('button', { class: 'go', onclick: closeDialog }, 'OK'))); }
function promptDialog(title, value, onSave) {
  const input = h('input', { type: 'text', '.value': value });
  input.onkeydown = e => { if (e.key === 'Enter') { closeDialog(); onSave(input.value); } };
  dialog(h('h3', null, title), input, acts(h('button', { onclick: closeDialog }, 'Cancel'), h('button', { class: 'go', onclick: () => { closeDialog(); onSave(input.value); } }, 'Save')));
}
function tempoDialog(value, onDone) {
  const input = h('input', { type: 'number', min: 30, max: 300, '.value': value });
  const step = d => { input.value = clamp((+input.value || value) + d, 30, 300); };
  const ok = () => { closeDialog(); onDone(clamp(Math.round(+input.value || value), 30, 300)); };
  input.onkeydown = e => { if (e.key === 'Enter') ok(); };
  dialog(h('h3', null, 'Tempo'), h('div', { class: 'tempo' }, h('button', { onclick: () => step(-1) }, '−'), input, h('button', { onclick: () => step(1) }, '+')),
    acts(h('button', { onclick: closeDialog }, 'Cancel'), h('button', { class: 'go', onclick: ok }, 'Done')));
}
function keyDialog(value, onPick) {
  dialog(h('h3', null, 'Key'), h('div', { class: 'grid', style: 'grid-template-columns:repeat(4,1fr)' },
    ...KEYS.map((n, i) => h('button', { class: i === value ? 'sel' : '', onclick: () => { closeDialog(); onPick(i); } }, n))),
  acts(h('button', { onclick: closeDialog }, 'Cancel')));
}
function meterDialog(value, onPick) {
  const custom = !METER_PRESETS.includes(value);
  dialog(h('h3', null, 'Meter'), h('div', { class: 'grid', style: 'grid-template-columns:repeat(3,1fr)' },
    ...METER_PRESETS.map(m => h('button', { class: m === value ? 'sel' : '', onclick: () => { closeDialog(); onPick(m); } }, meterText(m))),
    h('button', { class: custom ? 'sel' : '', onclick: () => customMeter(value, onPick) }, custom ? h('span', null, meterText(value), h('br'), h('small', null, 'Custom')) : 'Custom')),
  acts(h('button', { onclick: closeDialog }, 'Cancel')));
}
function customMeter(value, onPick) {
  const [b, n] = meterParts(value);
  const beats = h('select', null, ...[2, 3, 4, 5, 6, 7, 8, 9].map(x => h('option', { value: x, selected: x === Math.max(2, b) }, x)));
  const note = h('select', null, ...[4, 8].map(x => h('option', { value: x, selected: x === n }, x)));
  dialog(h('h3', null, 'Custom meter'), h('div', { class: 'two' }, h('label', null, 'BEATS', beats), h('label', null, 'DIVISION', note)),
    acts(h('button', { onclick: closeDialog }, 'Cancel'), h('button', { class: 'go', onclick: () => { closeDialog(); onPick(makeMeter(+beats.value, +note.value)); } }, 'Done')));
}

// ---------- sheets (the app's Settings, setlists, song editor and imports) ----------

const sheet = { stack: [] };
function openSheet(page, alone) { sheet.stack = alone ? [page] : [page]; $('sheet-wrap').hidden = false; drawSheet(); }
const pushPage = page => { sheet.stack.push(page); drawSheet(); };
function popPage() { sheet.stack.pop(); if (sheet.stack.length) drawSheet(true); else closeSheet(); }
function closeSheet() { sheet.stack = []; $('sheet-wrap').hidden = true; render(); }
function refreshSheet() { if (sheet.stack.length && !$('sheet-wrap').hidden) drawSheet(true); }
function drawSheet(keepScroll) {
  const page = sheet.stack[sheet.stack.length - 1], el = $('sheet');
  const old = el.querySelector('.page'), top = keepScroll && old ? old.scrollTop : 0;
  if (old && keepScroll && page.scroll !== undefined) page.scroll = top;
  const barBtn = b => b ? h('button', { class: b.bold ? 'bold' : '', disabled: !!b.disabled, onclick: b.action }, b.label) : h('span');
  // alone, a page with its own Done on the right (a song opened from the pedal screen) has nothing on the left
  const ownDone = page.right && page.right().label === 'Done';
  const back = sheet.stack.length > 1 ? { label: '‹ Back', action: popPage } : ownDone ? null : { label: 'Done', action: closeSheet, bold: !page.right };
  const body = h('div', { class: 'page' }, ...page.body());
  el.innerHTML = '';
  el.append(h('div', { class: 'bar' }, h('div', { class: 'l' }, barBtn(page.left || back)), h('div', { class: 'title' }, page.title()), h('div', { class: 'r' }, barBtn(page.right && page.right()))), body);
  body.scrollTop = keepScroll ? top : 0;
}
$('sheet-wrap').onclick = e => { if (e.target.id === 'sheet-wrap') closeSheet(); };
addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!$('dialog-wrap').hidden) closeDialog();
  else if (!$('sheet-wrap').hidden) popPage();
});

const sec = (header, rows, footer) => h('div', { class: 'sec' }, header && h('div', { class: 'h' }, header), h('div', { class: 'rows' }, ...rows.filter(Boolean)), footer && h('div', { class: 'f' }, footer));
function sw(value, set) {
  const i = h('input', { type: 'checkbox' });
  i.checked = !!value;
  i.onchange = () => set(i.checked);
  return h('span', { class: 'sw' }, i, h('i'));
}
const toggle = (label, value, set) => h('label', { class: 'r' }, h('span', { class: 'grow' }, label), sw(value, set));
const nav = (label, value, action) => h('div', { class: 'r tap', onclick: action }, h('span', { class: 'grow' }, label), value != null && h('span', { class: 'v' }, value), h('span', { class: 'chev' }, '›'));
const btnRow = (label, action, o = {}) => h('div', { class: `r button${o.destructive ? ' destructive' : ''}${o.disabled ? ' disabled' : ''}`, onclick: o.disabled ? null : action }, label);
function textRow(placeholder, value, set) {
  const i = h('input', { type: 'text', placeholder, '.value': value || '' });
  i.oninput = () => set(i.value);
  return h('div', { class: 'r' }, i);
}
function segRow(options, value, set) {
  const seg = h('div', { class: 'seg small' }, h('div', { class: 'thumb', style: `width:calc((100% - 4px) / ${options.length});transform:translateX(${value * 100}%)` }),
    ...options.map((t, i) => h('span', { class: i === value ? 'on' : '', onclick: () => set(i) }, t)));
  return h('div', { class: 'r' }, seg);
}
function slider(title, value, min, max, step, label, set) {
  const out = h('span', { class: 'v' }, label(value));
  const input = h('input', { type: 'range', min, max, step, '.value': value });
  input.oninput = () => { const v = +input.value; out.textContent = label(v); set(v); };
  const wrap = h('div', { class: 'slider' }, input);
  if (min < 0 && max > 0) wrap.append(h('div', { class: 'unity', style: `left:calc(8px + (100% - 16px) * ${(0 - min) / (max - min)} - 1px)` }));
  input.ondblclick = () => { if (min < 0 && max > 0) { input.value = 0; out.textContent = label(0); set(0); } };
  return h('div', { class: 'r col' }, h('div', { class: 'line' }, h('span', null, title), out), wrap);
}
const dbLabel = v => (v <= -40 ? 'OFF' : Math.abs(v) < 0.05 ? '0.0 dB' : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`);
const dbSlider = (title, value, set) => slider(title, value, -40, 6, 0.5, dbLabel, set);
const secSlider = (title, value, set) => slider(title, value, 0.5, 8, 0.5, v => `${v.toFixed(1)} s`, set);
function picker(label, options, value, set) {
  const sel = h('select');
  let group = null, found = false;
  for (const o of options) {
    if (o.group !== undefined && (!group || group.label !== o.group)) { group = h('optgroup', { label: o.group }); sel.append(group); }
    const opt = h('option', { value: o.value ?? '' }, o.label);
    if ((o.value ?? '') === (value ?? '')) { opt.selected = true; found = true; }
    (group || sel).append(opt);
  }
  if (!found && value) sel.append(h('option', { value, selected: true }, `Not on the ${app.pedal}`));
  sel.onchange = () => set(sel.value === '' ? null : sel.value);
  return h('div', { class: 'r' }, h('span', { class: 'grow' }, label), sel);
}
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
const mine = kind => app.sounds.filter(x => x.kind === kind).sort(byName);
function soundOptions(kind, division) {
  const built = [...S.BUILT_IN[kind]].sort(byName).map(b => ({ label: b.name, value: b.id, group: 'Built-in' }));
  const first = kind === 'click' ? [] : [{ label: S.DEFAULT_NAME[kind], value: '', group: 'Built-in' }];
  const imported = mine(kind).map(x => ({ label: x.name, value: x.id, group: 'Imported' }));
  return [...first, ...built, ...imported];
}
// A sound picker: null = the built-in default (for a click division, the default set's sound for it)
function soundPicker(title, kind, value, set, division) {
  if (kind === 'click') {
    const standard = S.CLICK_DEFAULTS[division];
    return picker(title, soundOptions(kind, division), value || standard, v => set(!v || v === standard ? null : v));
  }
  return picker(title, soundOptions(kind), value, set);
}
const LAYER_NAMES = ['Down beat', '1/4', '1/8', '1/16'];
const layerToggles = (layers, set) => LAYER_NAMES.map((n, i) => toggle(n, (layers & (1 << i)) !== 0, on => set(on ? layers | (1 << i) : layers & ~(1 << i))));

function settingsPage() {
  const st = () => app.settings, set = (key, v, redraw) => { st()[key] = v; changed('settings'); if (redraw) refreshSheet(); };
  return {
    title: () => 'Settings', scroll: 0,
    body: () => {
      const s = st();
      return [
        sec('Click', [...layerToggles(s.layers, v => set('layers', v, true)), nav('Sounds', null, () => pushPage(clickSoundsPage())),
          toggle('MIDI Clock Tx', s.midiClockOut, v => set('midiClockOut', v))]),
        sec('Pad', [soundPicker('Pad sound', 'pad', s.padSound, v => set('padSound', v)),
          dbSlider('Pad volume', s.levels[5], v => { s.levels[5] = v; changed('settings'); }),
          secSlider('Pad fade in', s.padFadeIn, v => set('padFadeIn', v)), secSlider('Pad fade out', s.padFadeOut, v => set('padFadeOut', v)),
          nav('Import', null, () => pushPage(importPage('pad')))]),
        sec('Count-In', [segRow(['Off', '1 Bar', '2 Bars'], s.countIn, v => set('countIn', v, true)),
          soundPicker('Count-In sound', 'count', s.countSound, v => set('countSound', v)),
          dbSlider('Count-In volume', s.levels[6], v => { s.levels[6] = v; changed('settings'); }),
          nav('Import', null, () => pushPage(importPage('count')))]),
        sec('Go to Next', [segRow(['Off', '1 Bar', '2 Bars', '4 Bars'], Math.max(0, [0, 1, 2, 4].indexOf(s.trigger)), i => set('trigger', [0, 1, 2, 4][i], true))]),
        sec(null, [btnRow('Reset Defaults', () => confirmDialog('Are you sure?',
          'You will be setting Click, Count, and Pad sounds back to their default settings. (Setlist songs and settings will remain as is)',
          'Reset Defaults', () => { s.clickSounds = [null, null, null, null]; s.countSound = null; s.padSound = null; changed('settings'); refreshSheet(); }), { destructive: true })]),
        sec('Buttons', [toggle('Color Dim', s.colorDim, v => set('colorDim', v, true)),
          ...(s.colorDim ? ['Stop', 'Start', 'Tap', 'Pad', 'Click', 'Key ▲', 'Key ▼'].map((n, b) => toggle(n, (s.colorDimButtons & (1 << b)) !== 0,
            on => set('colorDimButtons', on ? s.colorDimButtons | (1 << b) : s.colorDimButtons & ~(1 << b)))) : [])]),
        sec(null, [h('div', { class: 'r' }, h('span', { class: 'grow' }, 'App'), h('span', { class: 'v' }, 'ClickPad by T19 Audio')),
          h('div', { class: 'r' }, h('span', { class: 'grow' }, 'Pedal'), h('span', { class: 'v' }, app.live ? `${pedalLabel()}${app.firmware && !app.demo ? ' · ' + app.firmware : ''}` : 'Not connected')),
          app.demo && btnRow('Leave the Demo', () => location.reload())]),
      ];
    },
  };
}

function clickSoundsPage() {
  const s = app.settings;
  return {
    title: () => 'Sounds',
    body: () => [
      sec('Sounds', [...[0, 1, 2, 3].map(i => soundPicker(LAYER_NAMES[i] + ' sound', 'click', s.clickSounds[i], v => { s.clickSounds[i] = v; changed('settings'); refreshSheet(); }, i)),
        s.clickSounds.some(x => x) && btnRow('Reset to Default', () => { s.clickSounds = [null, null, null, null]; changed('settings'); refreshSheet(); }),
        nav('Import', null, () => pushPage(importPage('click')))]),
      sec('Levels', ['Click volume', 'Down beat', '1/4', '1/8', '1/16'].map((n, i) => dbSlider(n, s.levels[i], v => { s.levels[i] = v; changed('settings'); }))),
    ],
  };
}

// ---------- imported sounds (CustomSoundsView, ImportSoundSheet) ----------

function nameTaken(name, kind, except) {
  const key = S.nameKey(name);
  if (!key) return false;
  if (S.reservedNames(kind).has(key)) return true;
  return app.sounds.some(x => x.kind === kind && x.id !== except && S.nameKey(x.name) === key);
}
const descName = id => `sounds/${id}.json`;
const meta = (x, files) => new TextEncoder().encode(JSON.stringify({ files, id: x.id, kind: x.kind, name: x.name }));

function importPage(kind) {
  const K = S.KINDS[kind];
  return {
    title: () => 'Import',
    body: () => {
      const list = mine(kind), full = list.length >= S.LIMIT;
      const picker = h('input', { type: 'file', multiple: true, accept: 'audio/*,.wav,.aif,.aiff,.mp3,.m4a,.flac', style: 'display:none' });
      picker.onchange = () => { const files = [...picker.files]; if (files.length) pushPage(importSheet(kind, files)); };
      return [
        sec(`${K.title} (${list.length} of ${S.LIMIT})`, [
          ...list.map(x => h('div', { class: 'r' }, h('span', { class: 'grow' }, x.name),
            h('button', { class: 'icon', title: 'Rename', onclick: () => renameSound(x) }, '✎'),
            h('button', { class: 'icon del', title: 'Delete', onclick: () => deleteSound(x) }, '✕'))),
          btnRow(`Import ${K.importTitle}`, () => picker.click(), { disabled: full || !app.connected }), picker],
        'Only import sounds you created or have permission to use.'),
      ];
    },
  };
}

function renameSound(x) {
  promptDialog('Rename', x.name, async name => {
    name = name.trim();
    if (!name || name === x.name) return;
    if (nameTaken(name, x.kind, x.id)) { alertDialog('Name Already Used', S.nameTakenText(name)); return; }
    x.name = name;
    refreshSheet();
    await put(descName(x.id), meta(x, app.soundFiles.get(x.id) || []));
  });
}

function deleteSound(x) {
  const back = x.kind === 'click' ? 'the default click sounds' : S.DEFAULT_NAME[x.kind];
  confirmDialog(`Delete "${x.name}"?`, `Songs and settings using it go back to ${back}.`, 'Delete', async () => {
    app.sounds = app.sounds.filter(y => y !== x);
    const files = app.soundFiles.get(x.id) || [];
    app.soundFiles.delete(x.id);
    // settings and songs that used it go back to the built-in sound
    const s = app.settings, drop = v => (sameId(v, x.id) ? null : v);
    s.clickSounds = s.clickSounds.map(drop); s.countSound = drop(s.countSound); s.padSound = drop(s.padSound);
    for (const l of app.setlists) for (const q of l.songs) {
      if (Array.isArray(q.clickSounds)) q.clickSounds = q.clickSounds.map(drop);
      q.countSound = drop(q.countSound); q.padSound = drop(q.padSound);
    }
    changed('settings'); changed('setlists'); refreshSheet();
    await del(descName(x.id));   // its description first, so it's gone from the pedal's lists
    for (const f of files) await del(`sounds/${x.id}/${f}`);
  });
}

function importSheet(kind, files) {
  const K = S.KINDS[kind], names = files.map(f => f.name);
  const st = { name: S.suggestedName(kind, names), assign: S.defaultAssignment(kind, names) };
  const problemText = () => (nameTaken(st.name, kind) ? S.nameTakenText(st.name) : S.problem(kind, names, st.assign));
  const page = {
    title: () => `Import ${K.importTitle}`,
    left: { label: 'Cancel', action: popPage },
    right: () => ({ label: 'Import', bold: true, disabled: !!problemText() || !app.connected, action: () => runImport(kind, files, st) }),
    body: () => {
      const p = problemText();
      return [
        sec(null, [textRow('Name', st.name, v => { st.name = v; updateProblem(); })]),
        sec(K.header, K.labels.map((label, s) => {
          const sel = h('select');
          if (st.assign[s] < 0) sel.append(h('option', { value: -1 }, 'Choose'));
          names.forEach((n, j) => sel.append(h('option', { value: j, selected: st.assign[s] === j }, n)));
          sel.onchange = () => { st.assign[s] = +sel.value; drawSheet(true); };
          return h('div', { class: 'r' }, h('span', { class: 'grow' }, label), sel);
        })),
        h('div', { class: 'sec', id: 'problem' }, p && h('div', { class: 'rows' }, h('div', { class: 'r problem' }, p))),
      ];
    },
  };
  function updateProblem() {   // without redrawing the page (the name box keeps its cursor)
    const p = problemText(), box = document.getElementById('problem');
    if (box) { box.innerHTML = ''; if (p) box.append(h('div', { class: 'rows' }, h('div', { class: 'r problem' }, p))); }
    const imp = document.querySelector('#sheet .bar .r button');
    if (imp) imp.disabled = !!p || !app.connected;
  }
  return page;
}

// Converts each picked file as the app does and sends it to the pedal, one by one ("Sending custom sounds… 3 of 12"),
// then the sound's description (so the pedal only lists it once every file is there).
async function runImport(kind, files, st) {
  const K = S.KINDS[kind], name = st.name.trim() || S.suggestedName(kind, files.map(f => f.name));
  if (nameTaken(name, kind)) { alertDialog('Couldn\'t Import', S.nameTakenText(name)); return; }
  const id = uuid(), total = st.assign.length, sent = [], time = nowSec(), cache = new Map();
  app.uploading = true; app.busy = true;
  showSplash({ message: 'Sending custom sounds…', detail: `1 of ${total} · Don't unplug`, loop: true });
  const started = now();
  let error = null;
  try {
    for (let s = 0; s < total; s++) {
      splashDetail(`${s + 1} of ${total} · Don't unplug`);
      app.link.progress(BUSY.RECEIVING_SOUNDS, s + 1, total);
      const j = st.assign[s];
      let ch;
      if (kind === 'pad') ch = S.padLoop(await S.decode(files[j], 120, false));
      else if (cache.has(j)) ch = cache.get(j);
      else { ch = S.trimSilence(await S.decode(files[j], 5, true)); cache.set(j, ch); }
      const file = K.files[s] + '.wav', path = `sounds/${id}/${file}`;
      const r = await put(path, S.wav16(ch), time);
      if (r.status !== ST.OK) throw new Error(`The sound couldn't be sent to the ${app.pedal}. Check the cable and try again.`);
      sent.push(file);
    }
    const x = { id, kind, name };
    const r = await put(descName(id), meta(x, sent), time);
    if (r.status !== ST.OK) throw new Error(`The sound couldn't be sent to the ${app.pedal}. Check the cable and try again.`);
    app.sounds.push(x);
    app.soundFiles.set(id, sent);
  } catch (e) {
    error = e.message || String(e);
    for (const f of sent) del(`sounds/${id}/${f}`);   // no half sounds on the pedal
  }
  await waitOut(started);
  app.link.progress(BUSY.IDLE, 0, 0);
  app.uploading = false; app.busy = false;
  hideSplash();
  if (error) alertDialog('Couldn\'t Import', error);
  else popPage();
  updateBanner();
}

// ---------- setlists (SetlistLibraryView, SetlistDetailView) and songs (SongForm) ----------

function loadSetlist(id) {
  app.settings.activeSetlist = id;
  changed('settings');
  cmd(C.MODE, 1);
  cmd(C.CUE, 0);
}

function libraryPage() {
  const page = {
    title: () => 'Setlists', editing: false,
    right: () => ({ label: page.editing ? 'Done' : 'Edit', bold: page.editing, action: () => { page.editing = !page.editing; drawSheet(true); } }),
    body: () => {
      const lists = app.setlists, active = activeList();
      return [
        sec(null, lists.map((l, i) => {
          const row = h('div', { class: page.editing ? 'r' : 'r tap', onclick: page.editing ? null : () => pushPage(setlistPage(l.id)) },
            h('div', { class: 'grow' }, h('div', { style: 'font-weight:600' }, l.name), h('div', { class: 'sub' }, `${l.songs.length} songs`)),
            active && active.id === l.id && h('span', { class: 'tag' }, 'Loaded'));
          if (page.editing) row.append(
            h('button', { class: 'icon', title: 'Move up', disabled: i === 0, onclick: () => { lists.splice(i - 1, 0, lists.splice(i, 1)[0]); changed('setlists'); drawSheet(true); } }, '▲'),
            h('button', { class: 'icon', title: 'Move down', disabled: i === lists.length - 1, onclick: () => { lists.splice(i + 1, 0, lists.splice(i, 1)[0]); changed('setlists'); drawSheet(true); } }, '▼'),
            h('button', { class: 'icon del', title: 'Delete', onclick: () => deleteSetlist(l) }, '✕'));
          else row.append(h('span', { class: 'chev' }, '›'));
          return row;
        })),
        sec(null, [btnRow('Add Setlist', () => { lists.push({ id: uuid(), name: `Setlist ${lists.length + 1}`, songs: [] }); changed('setlists'); drawSheet(true); },
          { disabled: lists.length >= LIMITS.setlists })]),
      ];
    },
  };
  return page;
}

function deleteSetlist(l, after) {
  confirmDialog(`Delete "${l.name}"?`, 'This removes the setlist and all of its songs. It can\'t be undone.', 'Delete Setlist', () => {
    const wasActive = activeList() === l;
    if (wasActive) cmd(C.STOP);
    app.setlists = app.setlists.filter(x => x !== l);
    if (!app.setlists.length) app.setlists.push({ id: uuid(), name: 'Setlist 1', songs: [] });
    changed('setlists');
    if (wasActive) { app.settings.activeSetlist = app.setlists[0].id; changed('settings'); cmd(C.CUE, 0); }
    if (after) after(); else drawSheet(true);
  });
}

function setlistPage(id) {
  const page = {
    title: () => (find() ? find().name : 'Setlist'), editing: false,
    right: () => ({ label: page.editing ? 'Done' : 'Edit', bold: page.editing, action: () => { page.editing = !page.editing; drawSheet(true); } }),
    body: () => {
      const l = find();
      if (!l) return [sec(null, [h('div', { class: 'r' }, 'This setlist was deleted.')])];
      const loaded = activeList() === l && app.mode === 1;
      return [
        page.editing && sec(null, [btnRow('Delete Setlist', () => deleteSetlist(l, popPage), { destructive: true })]),
        sec(null, [textRow('Setlist name', l.name, v => { l.name = v; changed('setlists'); document.querySelector('#sheet .bar .title').textContent = v; }),
          loaded ? h('div', { class: 'r', style: 'color:var(--green)' }, '✓ Loaded on the pedal screen') : btnRow('Load this setlist', () => { loadSetlist(l.id); drawSheet(true); })]),
        sec(`Songs (${l.songs.length} of ${LIMITS.songs})`, [
          ...l.songs.map((q, n) => {
            const song = songOf(q);
            const row = h('div', { class: page.editing ? 'r' : 'r tap', onclick: page.editing ? null : () => pushPage(songPage(l.id, q.id)) },
              h('span', { class: 'v', style: 'min-width:26px' }, `${n + 1}.`),
              h('div', { class: 'grow' }, h('div', null, song.name), h('div', { class: 'sub' }, `${song.bpm} BPM · ${keyText(song.key)} · ${meterText(song.meter)}`)));
            if (page.editing) row.append(
              h('button', { class: 'icon', disabled: n === 0, onclick: () => { l.songs.splice(n - 1, 0, l.songs.splice(n, 1)[0]); changed('setlists'); drawSheet(true); } }, '▲'),
              h('button', { class: 'icon', disabled: n === l.songs.length - 1, onclick: () => { l.songs.splice(n + 1, 0, l.songs.splice(n, 1)[0]); changed('setlists'); drawSheet(true); } }, '▼'),
              h('button', { class: 'icon del', onclick: () => confirmDialog(`Delete "${song.name}"?`, null, 'Delete Song', () => { l.songs.splice(n, 1); changed('setlists'); drawSheet(true); }) }, '✕'));
            else row.append(h('span', { class: 'chev' }, '›'));
            return row;
          }),
          l.songs.length < LIMITS.songs && btnRow('+ Add song', () => {
            const q = { ...SONG_DEFAULTS, id: uuid(), name: `Song ${l.songs.length + 1}`, countIn: app.settings.countIn,
              clickLevels: [...SONG_DEFAULTS.clickLevels], clickSounds: [null, null, null, null] };
            if (l.songs.length) l.songs[l.songs.length - 1].autoAdvance = true;   // START alone goes on to the new song
            l.songs.push(q);
            changed('setlists');
            pushPage(songPage(l.id, q.id));
          })]),
      ];
    },
  };
  const find = () => app.setlists.find(x => x.id === id);
  return page;
}

function songPage(listId, songId) {
  const find = () => { const l = app.setlists.find(x => x.id === listId); return l && l.songs.find(q => q.id === songId); };
  const set = (key, v, redraw) => { const q = find(); if (!q) return; q[key] = v; changed('setlists'); if (redraw) drawSheet(true); };
  return {
    title: () => 'Edit song',
    right: () => ({ label: 'Done', bold: true, action: () => (sheet.stack.length > 1 ? popPage() : closeSheet()) }),
    body: () => {
      const q = find();
      if (!q) return [sec(null, [h('div', { class: 'r' }, 'This song was deleted.')])];
      const g = app.settings, song = songOf(q);
      if (!Array.isArray(q.clickLevels) || q.clickLevels.length !== 5) q.clickLevels = [...song.clickLevels];
      if (!Array.isArray(q.clickSounds) || q.clickSounds.length !== 4) q.clickSounds = [null, null, null, null];
      return [
        sec('Song', [textRow('Name', q.name, v => set('name', v))]),
        sec(null, [
          nav('Tempo', `${song.bpm} BPM`, () => tempoDialog(song.bpm, v => set('bpm', v, true))),
          picker('Key', KEYS.map((n, i) => ({ label: n, value: String(i) })), String(song.key), v => set('key', +v)),
          nav('Meter', meterText(song.meter), () => meterDialog(song.meter, v => set('meter', v, true))),
          toggle('Auto-advance', song.autoAdvance, v => set('autoAdvance', v))]),
        sec('Click', [
          toggle('On/Off', song.clickOnStart, v => set('clickOnStart', v)),
          toggle('Use Global Settings', !song.customClick, useGlobal => {
            if (!useGlobal && !song.customClick) { q.layers = g.layers; q.clickLevels = g.levels.slice(0, 5); q.clickSounds = [...g.clickSounds]; }
            set('customClick', !useGlobal, true);
          }),
          ...(song.customClick ? [
            ...layerToggles(song.layers, v => set('layers', v, true)),
            ...['Click volume', 'Down beat', '1/4', '1/8', '1/16'].map((n, i) => dbSlider(n, q.clickLevels[i], v => { q.clickLevels[i] = v; changed('setlists'); })),
            ...[0, 1, 2, 3].map(i => soundPicker(LAYER_NAMES[i] + ' sound', 'click', q.clickSounds[i], v => { q.clickSounds[i] = v; changed('setlists'); }, i)),
          ] : [])]),
        sec('Pad', [
          toggle('On/Off', song.padOnStart, v => set('padOnStart', v)),
          toggle('Sync with Stop', song.padSync, v => set('padSync', v)),
          toggle('Use Global Settings', !song.customPad, useGlobal => {
            if (!useGlobal && !song.customPad) { q.padSound = g.padSound; q.padLevel = g.levels[5]; q.fadeIn = g.padFadeIn; q.fadeOut = g.padFadeOut; }
            set('customPad', !useGlobal, true);
          }),
          ...(song.customPad ? [
            soundPicker('Pad sound', 'pad', q.padSound ?? null, v => set('padSound', v)),
            dbSlider('Pad volume', song.padLevel, v => set('padLevel', v)),
            secSlider('Pad fade in', song.fadeIn, v => set('fadeIn', v)),
            secSlider('Pad fade out', song.fadeOut, v => set('fadeOut', v)),
          ] : [])]),
        sec('Count-In', [
          toggle('Use Global Settings', !song.customCount, useGlobal => {
            if (!useGlobal && !song.customCount) { q.countIn = g.countIn; q.countSound = g.countSound; q.countLevel = g.levels[6]; }
            set('customCount', !useGlobal, true);
          }),
          ...(song.customCount ? [
            segRow(['Off', '1 Bar', '2 Bars'], song.countIn, v => set('countIn', v, true)),
            soundPicker('Count-In sound', 'count', q.countSound ?? null, v => set('countSound', v)),
            dbSlider('Count-In volume', song.countLevel, v => set('countLevel', v)),
          ] : [])]),
      ];
    },
  };
}

// ---------- start ----------

buildPedal();
fit();
(async () => {
  if (new URLSearchParams(location.search).has('demo')) { startDemo(); return; }   // straight into the demo
  if (!navigator.requestMIDIAccess) { showConnect('unsupported'); return; }
  let granted = false;
  try { granted = (await navigator.permissions.query({ name: 'midi', sysex: true })).state === 'granted'; } catch { granted = false; }
  if (granted) {   // the page may look: Connect greys until a STOMP is there
    try { app.midi = await navigator.requestMIDIAccess({ sysex: true }); app.midi.onstatechange = scanMidi; } catch { app.midi = null; }
  }
  startScreen();
})();
