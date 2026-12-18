// The demo STOMP: a pedal's end of the link (link.js) with its files in memory and a small stand-in for the engine,
// so the page can be tried without a pedal. It makes no sound. (The real pedal runs the shared C++ engine.)
import { Link, MODEL, MemStorage, C, MA, writeState, SETTINGS, SETLISTS } from './link.js';

export class DemoPedal {
  constructor() {
    this.storage = new MemStorage();
    this.link = new Link(MODEL.STOMP);
    this.link.storage = this.storage;
    this.link.firmware = 'Demo';
    this.link.onCommand = (t, a) => this.command(t, a);
    this.link.onPress = a => this.press(a);
    this.link.onStored = () => this.load();
    this.s = { bpm: 72, key: 7, pendingKey: 7, meter: 0, countIn: 2, layers: 7, cue: 0, songCount: 0, clockOn: 0,
      clickAudible: 0, padOn: 0, padKey: 7, setlistMode: 0, beat: 0, beatSerial: 0, playing: -1, transport: 0,
      padLevel: 0, lastSong: -1, toggleStarts: 0, toggleStops: 0, keyLevel: new Array(12).fill(0),
      outLevel: new Array(8).fill(0), padMode: 0, pendingSong: -1, lockedPresses: 0 };
    this.songs = [];
    this.g = new Array(12).fill(0);   // the pad's fade in each key, 0..1 (as the engine's pad voices)
    this.fadeIn = 4; this.fadeOut = 4;
    this.countLeft = 0;   // count-in beats still to come
    this.nextBeat = 0; this.last = 0; this.sent = null; this.sentAt = -1e9; this.stopDown = -1; this.taps = [];
    this.seed();
  }

  // A demo pedal starts with a setlist of its own, like a pedal out of the box.
  seed() {
    const id = n => `D3000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const song = (n, name, bpm, key, meter, extra = {}) => ({ id: id(n), name, bpm, key, meter, countIn: 2, padOnStart: true,
      padOnStop: false, padSync: true, layers: 7, autoAdvance: true, padCustom: true, clickOnStart: true, countInOwn: true,
      customClick: false, clickLevels: [0, 0, 0, -5, -16], customPad: false, padLevel: 0, countLevel: -5.5, fadeIn: 4,
      fadeOut: 4, clickSounds: [null, null, null, null], customCount: false, countSection: true, beatTempo: false, ...extra });
    const lists = [{ id: id(1), name: 'Demo Set', songs: [song(11, 'Blessed Be Your Name', 72, 7, 0),
      song(12, 'Good Good Father', 64, 9, 4), song(13, 'Oceans', 66, 2, 0, { padSync: false, autoAdvance: false }),
      song(14, 'Come Thou Fount', 90, 2, 2, { autoAdvance: false })] }];
    const settings = { levels: [0, 0, 0, -5, -16, 0, -5.5], layers: 7, countIn: 2, padFadeIn: 4, padFadeOut: 4, trigger: 1,
      midiClockOut: true, clickSounds: [null, null, null, null], countSound: null, padSound: null, colorDim: true,
      colorDimButtons: 127, clickColor: 0, padColor: 1, activeSetlist: id(1) };
    const t = Math.floor(Date.now() / 1000) - 86400;
    const put = (name, obj) => { const d = new TextEncoder().encode(JSON.stringify(obj)); this.storage.files.set(name, { data: d, crc: crc(d), time: t }); };
    put(SETLISTS, lists); put(SETTINGS, settings);
    this.load();
  }

  text(name) { const f = this.storage.files.get(name); return f ? new TextDecoder().decode(f.data) : null; }

  load() {
    let settings = {}, lists = [];
    try { settings = JSON.parse(this.text(SETTINGS) || '{}'); } catch { settings = {}; }
    try { lists = JSON.parse(this.text(SETLISTS) || '[]'); } catch { lists = []; }
    const active = lists.find(l => l.id && settings.activeSetlist && l.id.toUpperCase() === settings.activeSetlist.toUpperCase()) || lists[0];
    this.songs = (active && active.songs) || [];
    this.s.songCount = this.songs.length;
    this.s.cue = Math.min(this.s.cue, Math.max(0, this.songs.length - 1));
    this.s.layers = settings.layers ?? 7;
    this.s.countIn = settings.countIn ?? 2;
    this.fadeIn = settings.padFadeIn ?? 4; this.fadeOut = settings.padFadeOut ?? 4;
  }

  song(i) { return this.songs[i] || {}; }

  start() {
    const s = this.s;
    if (s.padMode) { s.padOn = 1; s.padKey = s.key; return; }   // the pad plays in the white box's key (crossfading from another)
    if (s.setlistMode && this.songs.length) {
      const q = this.song(s.cue);
      s.bpm = q.bpm ?? 72; s.key = s.padKey = q.key ?? 7; s.meter = q.meter ?? 0;
      s.playing = s.cue; s.lastSong = s.cue;
      s.padOn = q.padOnStart !== false ? 1 : 0;   // a song with its pad off stops the pad the last song left playing
      s.clockOn = q.clickOnStart === false ? 0 : 1;
      this.countLeft = this.countBeats(q.customCount ? q.countIn ?? s.countIn : s.countIn, s.meter);
      // Auto-advance, as on the pedal: the next song is cued once the count-in is over (see poll)
      this.autoCue = q.autoAdvance !== false && s.cue + 1 < this.songs.length;
      if (this.autoCue && !s.clockOn) { this.autoCue = false; s.cue++; }   // no click: no count-in to wait for
    } else {
      if (!s.clockOn) this.countLeft = this.countBeats(s.countIn, s.meter);
      s.clockOn = 1;
    }
    s.clickAudible = s.clockOn; s.transport = 1; s.toggleStarts++;
    s.beat = 0; this.nextBeat = this.last;
  }
  stop() {
    const s = this.s;
    const q = s.setlistMode ? this.song(s.playing) : {};
    s.clockOn = 0; s.clickAudible = 0; s.transport = 0; s.toggleStops++; this.countLeft = 0; this.autoCue = false;
    if (!s.setlistMode || q.padSync !== false) s.padOn = 0;
    s.playing = -1;
  }

  command(t, a) {
    const s = this.s;
    switch (t) {
      case C.START: this.start(); break;
      case C.STOP: this.stop(); break;
      case C.CLICK: if (s.padMode && a === 0) this.keyStep(1); else if (!s.padMode) { s.clockOn = s.clockOn ? 0 : 1; s.clickAudible = s.clockOn; this.nextBeat = this.last; this.countLeft = 0; } break;   // click on its own: no count-in
      case C.PAD: if (s.padMode && a === 0) this.keyStep(-1); else if (!s.padMode) { s.padOn = s.padOn ? 0 : 1; s.padKey = s.key; } break;
      case C.TAP: this.tap(); break;
      case C.TEMPO: s.bpm = Math.max(30, Math.min(300, a)); break;
      case C.KEY: s.key = s.pendingKey = ((a % 12) + 12) % 12; if (s.padOn) s.padKey = s.key; break;   // a playing pad follows at once
      case C.METER: s.meter = a; break;
      case C.MODE:   // into pad mode, the white box starts on the key the pad is playing in
        if (a === 2 && !s.padMode && s.padOn) s.key = s.pendingKey = s.padKey;
        s.setlistMode = a === 1 ? 1 : 0; s.padMode = a === 2 ? 1 : 0; break;
      case C.CUE: if (this.songs.length) s.cue = Math.max(0, Math.min(this.songs.length - 1, a)); break;
      case C.STEP: if (s.setlistMode && this.songs.length) s.cue = Math.max(0, Math.min(this.songs.length - 1, s.cue + a)); break;
      case C.SONG: if (s.setlistMode && a < this.songs.length) s.cue = a; break;
      case C.STARTSTOP:   // pad mode: stops only when the pad already plays in the white box's key
        if (s.padMode ? s.padOn && s.padKey === s.key : s.transport) this.stop(); else this.start(); break;
      case C.KEYSTEP: if (s.padMode) this.keyStep(a); break;
      case C.STOPSWITCH:
        if (a === 1) this.stopDown = this.last;
        else { if (this.stopDown >= 0) this.stop(); this.stopDown = -1; }
        break;
      default: break;
    }
  }
  // Pad mode: KEY ▲ / KEY ▼ move the white box a half step; the pad stays where it is until START (as on the pedal).
  // The count-in's length in the demo's beats (quarter notes): 1 or 2 bars of the meter.
  countBeats(bars, meter) {
    const [b, n] = [[4, 4], [2, 4], [3, 4], [6, 4], [6, 8], [3, 8]][meter] || (meter > 100 ? [Math.floor((meter - 100) / 10), meter % 10] : [4, 4]);
    return Math.max(0, bars | 0) * Math.max(1, Math.round(n === 8 ? b / 2 : b));
  }
  keyStep(d) { const s = this.s; s.key = s.pendingKey = ((s.key + d) % 12 + 12) % 12; }
  tap() {
    if (this.s.padMode && !this.s.clockOn) return;   // pad mode: only for a click still running from another mode
    const now = this.last;
    this.taps = this.taps.filter(x => now - x < 2000);
    this.taps.push(now);
    if (this.taps.length >= 2) {
      const d = (this.taps[this.taps.length - 1] - this.taps[0]) / (this.taps.length - 1);
      if (d > 0) this.s.bpm = Math.max(30, Math.min(300, Math.round(60000 / d)));
    }
  }
  press(a) {
    const map = { [MA.START]: C.START, [MA.STOP]: C.STOP, [MA.CLICK]: C.CLICK, [MA.PAD]: C.PAD, [MA.TAP]: C.TAP, [MA.STARTSTOP]: C.STARTSTOP };
    if (a === MA.NEXT) this.command(C.STEP, 1);
    else if (a === MA.PREV) this.command(C.STEP, -1);
    else if (a === MA.KEYUP) { if (this.s.padMode) this.keyStep(1); }
    else if (a === MA.KEYDOWN) { if (this.s.padMode) this.keyStep(-1); }
    else if (a === MA.MODE) this.command(C.MODE, ((this.s.padMode ? 2 : this.s.setlistMode ? 1 : 0) + 1) % 3);
    else if (map[a] !== undefined) this.command(map[a], 1);
  }

  poll(now) {
    const s = this.s, dt = this.last ? now - this.last : 0;
    this.last = now;
    // STOP held 1.3 s: the next mode instead of stopping
    if (this.stopDown >= 0 && now - this.stopDown >= 1300) { this.stopDown = -1; this.press(MA.MODE); }
    if (s.clockOn) {
      if (now >= this.nextBeat) {
        s.beat = (s.beat + 1) % 32; s.beatSerial++;
        this.nextBeat = Math.max(this.nextBeat, now - 1) + 60000 / Math.max(30, s.bpm);
        // The meters as on a STOMP with all four XLRs plugged in: 1 click, 2 count-in, 3 and 4 the pad (L and R).
        if (s.clickAudible) { s.outLevel[0] = 0.8; if (this.countLeft > 0) s.outLevel[1] = 0.8; }
        if (this.countLeft > 0) this.countLeft--;
        if (this.autoCue && this.countLeft === 0) { this.autoCue = false; if (s.playing >= 0) s.cue = Math.min(this.songs.length - 1, s.playing + 1); }
      }
    }
    for (let c = 0; c < 8; c++) s.outLevel[c] *= Math.pow(0.05, dt / 1000);   // falls about 26 dB a second
    // The pad fades as on the pedal: in over the fade-in time, out over the fade-out time (a song's own, when it has
    // them, else the global ones); a key change fades the old key out as the new one fades in. Shown on an S-curve.
    const q = s.setlistMode && s.lastSong >= 0 ? this.song(s.lastSong) : null;
    const fin = Math.max(0.1, q && q.customPad ? q.fadeIn ?? this.fadeIn : this.fadeIn);
    const fout = Math.max(0.1, q && q.customPad ? q.fadeOut ?? this.fadeOut : this.fadeOut);
    s.keyLevel = this.g.map((g, k) => {
      const target = s.padOn && k === s.padKey ? 1 : 0;
      g = target > g ? Math.min(target, g + dt / 1000 / fin) : Math.max(target, g - dt / 1000 / fout);
      this.g[k] = g;
      return g * g * (3 - 2 * g);
    });
    s.padLevel = Math.max(...s.keyLevel);
    if (s.padLevel > 0.01) for (const c of [2, 3]) s.outLevel[c] = Math.max(s.outLevel[c], 0.55 * s.padLevel * (0.94 + 0.06 * Math.sin(now / (c === 2 ? 170 : 210))));
    this.link.poll(now);
    if (this.link.connected(now) && now - this.sentAt >= 33) {
      const b = writeState(s);
      if (!this.sent || now - this.sentAt > 1000 || b.some((x, i) => x !== this.sent[i])) { this.link.sendState(b); this.sent = b; this.sentAt = now; }
    }
  }
}

function crc(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) { c ^= bytes[i]; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
  return ~c >>> 0;
}
