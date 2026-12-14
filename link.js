// ClickPad pedal link, the webpage's copy: a line-for-line port of clickpad_link.h (the app's Core folder and
// pedal/engine-sim). Keep the two in step. The bytes travel as MIDI system exclusive (Web MIDI in Chrome and Edge).
// See clickpad_link.h for how it works; the comments here are only where JavaScript differs.

export const kMaker = 0x7d, kSig = [0x54, 0x31, 0x39];   // "T19"
export const kVersion = 1;
export const kChunk = 512, kWindow = 8, kAckEvery = 4;
export const kResendMs = 700, kGiveUpMs = 5000, kBusyMs = 3000, kMaxMessage = 4096;

export const T = { HELLO: 1, INFO: 2, GET: 3, BEGIN: 4, DATA: 5, ACK: 6, DONE: 7, DEL: 8, CMD: 9, PRESS: 10,
  STATE: 11, CHANGED: 12, PROGRESS: 13, CANCEL: 14, PING: 15 };
export const OP = { NONE: 0, PUT: 1, GET: 2, DEL: 3 };
export const ST = { OK: 0, BAD_CHECK: 1, NO_SPACE: 2, FAILED: 3, NOT_FOUND: 4, CANCELLED: 5, TIMED_OUT: 6 };
export const MODEL = { APP: 0, STOMP: 1, NANO: 2, WEB: 3 };
export const BUSY = { IDLE: 0, RECEIVING_SOUNDS: 1, RECEIVING_SETTINGS: 2, SENDING_SETTINGS: 3 };
export const SETTINGS = 'settings.json', SETLISTS = 'setlists.json', LIST = '$list';

// Engine commands (ClickPadCore.h numbers) the page sends to the pedal.
export const C = { START: 1, STOP: 2, CLICK: 3, PAD: 4, TAP: 5, TEMPO: 6, KEY: 7, METER: 8, MODE: 12, CUE: 13,
  STEP: 24, SONG: 25, STARTSTOP: 26, KEYSTEP: 28, STOPSWITCH: 31 };
export function forwardable(t) { return [1, 2, 3, 4, 5, 6, 7, 8, 12, 13, 24, 25, 26, 28, 31].includes(t); }
// MIDI / keyboard pedal actions (CLICKPAD_MA_*).
export const MA = { START: 0, STOP: 1, CLICK: 2, PAD: 3, TAP: 4, NEXT: 5, PREV: 6, STARTSTOP: 7, MODE: 8, KEYUP: 9, KEYDOWN: 10 };

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(crc, bytes) {
  crc = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

const enc = new TextEncoder(), dec = new TextDecoder();

export class Writer {
  constructor() { this.b = []; }
  u8(v) { this.b.push(v & 0xff); return this; }
  u16(v) { this.u8(v & 0xff); return this.u8((v >>> 8) & 0xff); }
  u32(v) { v = v >>> 0; this.u16(v & 0xffff); return this.u16(v >>> 16); }
  f32(f) { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, f, true); return this.u32(d.getUint32(0, true)); }
  str(s) { const e = enc.encode(s); this.u16(e.length); for (const x of e) this.b.push(x); return this; }
  bytes(p) { for (let i = 0; i < p.length; i++) this.b.push(p[i]); return this; }
  done() { return Uint8Array.from(this.b); }
}

export class Reader {
  constructor(p) { this.p = p; this.i = 0; this.ok = true; }
  u8() { if (this.i + 1 > this.p.length) { this.ok = false; return 0; } return this.p[this.i++]; }
  u16() { const a = this.u8(); return a | (this.u8() << 8); }
  u32() { const a = this.u16(); return (a | (this.u16() << 16)) >>> 0; }
  i32() { return this.u32() | 0; }
  f32() { const d = new DataView(new ArrayBuffer(4)); d.setUint32(0, this.u32(), true); return d.getFloat32(0, true); }
  str() {
    const len = this.u16();
    if (this.i + len > this.p.length) { this.ok = false; return ''; }
    const s = dec.decode(this.p.subarray(this.i, this.i + len)); this.i += len; return s;
  }
  rest() { return this.p.subarray(this.i); }
}

export function frame(type, payload) {
  const m = [0xf0, kMaker, kSig[0], kSig[1], kSig[2], type];
  let sum = type;
  for (let i = 0; i < payload.length; i += 7) {
    const k = Math.min(7, payload.length - i);
    let hi = 0;
    for (let j = 0; j < k; j++) if (payload[i + j] & 0x80) hi |= 1 << j;
    m.push(hi); sum += hi;
    for (let j = 0; j < k; j++) { const lo = payload[i + j] & 0x7f; m.push(lo); sum += lo; }
  }
  sum &= 0x3fff;
  m.push(sum & 0x7f, sum >> 7, 0xf7);
  return Uint8Array.from(m);
}

// One whole message to {type, payload}; null if it isn't ours or it's damaged.
export function unframe(m) {
  const n = m.length;
  if (n < 9 || m[0] !== 0xf0 || m[n - 1] !== 0xf7 || m[1] !== kMaker || m[2] !== kSig[0] || m[3] !== kSig[1] || m[4] !== kSig[2]) return null;
  const type = m[5], len = n - 9;
  let sum = type;
  for (let i = 0; i < len; i++) { const b = m[6 + i]; if (b & 0x80) return null; sum += b; }
  if ((sum & 0x3fff) !== (m[n - 3] | (m[n - 2] << 7))) return null;
  const out = [];
  for (let i = 0; i < len; i += 8) {
    const hi = m[6 + i], k = Math.min(7, len - i - 1);
    for (let j = 0; j < k; j++) out.push(m[6 + i + 1 + j] | (((hi >> j) & 1) << 7));
  }
  return { type, payload: Uint8Array.from(out) };
}

export class Assembler {
  constructor() { this.cur = []; this.in = false; }
  // Feeds one byte; returns a whole message (Uint8Array) when it completes one.
  feed(b) {
    if (b === 0xf0) { this.cur = [0xf0]; this.in = true; return null; }
    if (!this.in || b >= 0xf8) return null;
    if (b === 0xf7) { this.cur.push(b); this.in = false; const m = Uint8Array.from(this.cur); this.cur = []; return m; }
    if (b & 0x80) { this.in = false; this.cur = []; return null; }
    if (this.cur.length >= kMaxMessage) { this.in = false; this.cur = []; return null; }
    this.cur.push(b);
    return null;
  }
}

// ---- Files ----

export class MemSource {
  constructor(data) { this.data = data; this._crc = null; }
  size() { return this.data.length; }
  read(off, n) { return off + n <= this.data.length ? this.data.subarray(off, off + n) : null; }
  crc() { if (this._crc === null) this._crc = crc32(0, this.data); return this._crc; }
}

class MemSink {
  constructor(size) { this.data = new Uint8Array(size); this.n = 0; }
  write(p) { if (this.n + p.length > this.data.length) return false; this.data.set(p, this.n); this.n += p.length; return true; }
  commit() { return true; }
  abort() { this.n = 0; }
}

// A pedal's files in memory (the demo pedal). The pedal's firmware keeps them on its memory card.
export class MemStorage {
  constructor() { this.files = new Map(); }   // name -> {data, crc, time}
  open(name) { const f = this.files.get(name); if (!f) return null; const s = new MemSource(f.data); s._crc = f.crc; return s; }
  create(name, size, crc, time) {
    if (!name || name.length > 200 || name[0] === '$' || name[0] === '.' || name.includes('..') || /[~\\\t\n\x00-\x1f]/.test(name)) return null;
    const sink = new MemSink(size), files = this.files;
    sink.commit = () => { files.set(name, { data: sink.data.subarray(0, sink.n), crc, time }); return true; };
    return sink;
  }
  remove(name) { return this.files.delete(name); }
  list() { return [...this.files].map(([name, f]) => ({ name, size: f.data.length, crc: f.crc, time: f.time })); }
}

export function listText(files) {
  return enc.encode(files.map(f => `${f.name}\t${f.size}\t${f.crc >>> 0}\t${f.time >>> 0}\n`).join(''));
}
export function parseList(bytes) {
  const out = new Map();
  for (const line of dec.decode(bytes).split('\n')) {
    const f = line.split('\t');
    if (f.length !== 4) continue;
    out.set(f[0], { size: +f[1], crc: +f[2] >>> 0, time: +f[3] >>> 0 });
  }
  return out;
}

// ---- The link ----

export class Link {
  constructor(model) {
    this.model = model;
    this.storage = null; this.firmware = '';
    // pedal side
    this.onCommand = null; this.onPress = null; this.onStored = null; this.onClock = null;
    // app side
    this.onInfo = null; this.onState = null; this.onChanged = null; this.onDone = null;
    this.asm = new Assembler();
    this.out = []; this.queue = []; this.cur = null; this.tx = null; this.rx = null;
    this.serialNext = 1; this.heard = -1e12; this.said = -1e12; this.lastNow = 0;
    this.helloSeen = false; this.helloSent = false;
    this.busyWhat = BUSY.IDLE; this.busyN = 0; this.busyOf = 0;
  }

  feed(bytes, now) {
    this.lastNow = now;
    for (let i = 0; i < bytes.length; i++) {
      const m = this.asm.feed(bytes[i]);
      if (!m) continue;
      const u = unframe(m);
      if (!u) continue;
      this.heard = now;
      this.handle(u.type, u.payload, now);
    }
  }
  next() { return this.out.shift() || null; }
  waiting() { return this.out.length; }

  poll(now) {
    this.lastNow = now;
    if ((this.model === MODEL.APP || this.model === MODEL.WEB) && this.helloSent && now - this.said > 1000) this.send(T.PING, []);
    this.pump(now);
    if (this.rx && now - this.rx.last > kGiveUpMs) {
      this.rx.sink.abort();
      const rx = this.rx; this.rx = null;
      if (rx.op === OP.GET && rx.mine) { this.cur = null; this.finish(OP.GET, ST.TIMED_OUT, rx.name, null); }
    }
    if (this.cur && !this.tx && !this.rx && now - this.cur.since > kGiveUpMs) {
      const r = this.cur; this.cur = null; this.finish(r.op, ST.TIMED_OUT, r.name, null);
    }
    if (!this.cur) this.startNext(now);
  }

  hello(timeNow, name) { this.helloSent = true; this.send(T.HELLO, new Writer().u32(kVersion).u8(this.model).u32(timeNow).str(name).done()); }
  put(name, src, time) { this.queue.push({ op: OP.PUT, name, src, time: time >>> 0 }); }
  get(name) { this.queue.push({ op: OP.GET, name }); }
  del(name) { this.queue.push({ op: OP.DEL, name }); }
  idle() { return !this.queue.length && !this.cur && !this.tx && !this.rx; }
  pending() { return this.queue.length + (this.cur ? 1 : 0); }
  reset() {
    if (this.rx) this.rx.sink.abort();
    this.rx = null; this.tx = null;
    const q = this.queue; this.queue = [];
    if (this.cur) { const r = this.cur; this.cur = null; this.finish(r.op, ST.CANCELLED, r.name, null); }
    for (const r of q) this.finish(r.op, ST.CANCELLED, r.name, null);
    this.out = [];
  }
  command(type, a, f) { this.send(T.CMD, new Writer().u32(type).u32(a).f32(f).done()); }
  press(action) { this.send(T.PRESS, new Writer().u32(action).done()); }
  progress(what, n, of) { this.send(T.PROGRESS, new Writer().u8(what).u16(n).u16(of).done()); }

  // pedal side
  sendState(bytes) { this.send(T.STATE, bytes); }
  changed(name) { this.send(T.CHANGED, new Writer().str(name).done()); }
  connected(now) { return this.helloSeen && now - this.heard < kGiveUpMs; }
  heardWithin(now, ms) { return now - this.heard < ms; }
  busy(now) {
    if (this.busyWhat === BUSY.IDLE || now - this.heard > kBusyMs) return { what: BUSY.IDLE, n: 0, of: 0 };
    return { what: this.busyWhat, n: this.busyN, of: this.busyOf };
  }

  // ---- inside ----
  send(type, payload) { this.out.push(frame(type, payload)); this.said = this.lastNow; }
  newSerial() { const s = this.serialNext++; if (this.serialNext > 255) this.serialNext = 1; return s; }
  finish(op, status, name, data) { if (this.onDone) this.onDone(op, status, name, data); }

  startNext(now) {
    if (!this.queue.length || this.tx || this.rx) return;
    this.cur = this.queue.shift();
    this.cur.since = now; this.cur.serial = this.newSerial();
    if (this.cur.op === OP.PUT) {
      if (!this.cur.src) { const r = this.cur; this.cur = null; this.finish(r.op, ST.NOT_FOUND, r.name, null); return; }
      this.startSend(this.cur.src, this.cur.name, this.cur.time, this.cur.serial, true, now);
    } else if (this.cur.op === OP.GET) {
      this.send(T.GET, new Writer().u8(this.cur.serial).str(this.cur.name).done());
    } else if (this.cur.op === OP.DEL) {
      this.send(T.DEL, new Writer().u8(this.cur.serial).str(this.cur.name).done());
    }
  }

  startSend(src, name, time, serial, mine, now) {
    this.tx = { src, name, serial, size: src.size(), acked: 0, sent: 0, lastAck: now, lastSend: now, mine };
    this.send(T.BEGIN, new Writer().u8(serial).str(name).u32(this.tx.size).u32(src.crc()).u32(time).done());
    this.pump(now);
  }

  pump(now) {
    const tx = this.tx;
    if (!tx) return;
    if (now - tx.lastAck > kGiveUpMs) {
      this.tx = null;
      if (tx.mine) { this.cur = null; this.finish(OP.PUT, ST.TIMED_OUT, tx.name, null); }
      return;
    }
    if (tx.sent > tx.acked && now - tx.lastSend > kResendMs && now - tx.lastAck > kResendMs) tx.sent = tx.acked;
    while (tx.sent < tx.size && tx.sent - tx.acked < kChunk * kWindow) {
      const k = Math.min(kChunk, tx.size - tx.sent);
      const buf = tx.src.read(tx.sent, k);
      if (!buf) {
        this.send(T.CANCEL, new Writer().u8(tx.serial).done());
        this.tx = null;
        if (tx.mine) { this.cur = null; this.finish(OP.PUT, ST.FAILED, tx.name, null); }
        return;
      }
      this.send(T.DATA, new Writer().u8(tx.serial).u32(tx.sent).bytes(buf).done());
      tx.sent += k; tx.lastSend = now;
    }
  }

  handle(type, pl, now) {
    const r = new Reader(pl);
    switch (type) {
      case T.HELLO: {
        r.u32(); r.u8(); const t = r.u32(); r.str();
        if (!r.ok) return;
        this.helloSeen = true;
        if (this.onClock && t) this.onClock(t);
        this.send(T.INFO, new Writer().u32(kVersion).u8(this.model).str(this.firmware).done());
        break;
      }
      case T.INFO: {
        const version = r.u32(), model = r.u8(), firmware = r.str();
        if (r.ok && this.onInfo) this.onInfo({ version, model, firmware });
        break;
      }
      case T.GET: {
        const serial = r.u8(), name = r.str();
        if (!r.ok) return;
        if (this.tx) { this.send(T.DONE, new Writer().u8(serial).u8(OP.GET).u8(ST.FAILED).str(name).done()); return; }
        let src = null, time = 0;
        if (this.storage) {
          if (name === LIST) src = new MemSource(listText(this.storage.list()));
          else src = this.storage.open(name);
          for (const f of this.storage.list()) if (f.name === name) time = f.time;
        }
        if (!src) { this.send(T.DONE, new Writer().u8(serial).u8(OP.GET).u8(ST.NOT_FOUND).str(name).done()); return; }
        this.startSend(src, name, time, serial, false, now);
        break;
      }
      case T.BEGIN: {
        const serial = r.u8(), name = r.str(), size = r.u32(), crc = r.u32(), time = r.u32();
        if (!r.ok) return;
        if (this.rx && this.rx.serial === serial && this.rx.name === name) { this.ack(); return; }
        if (this.rx) this.rx.sink.abort();
        const answer = !!this.cur && this.cur.op === OP.GET && this.cur.serial === serial;
        const rx = { serial, name, size, crc, time, got: 0, run: 0, sinceAck: 0, last: now, op: answer ? OP.GET : OP.PUT, mine: answer, sink: null, mem: null };
        if (this.storage && !answer) rx.sink = this.storage.create(name, size, crc, time);
        else { rx.mem = new MemSink(size); rx.sink = rx.mem; }
        if (!rx.sink) { this.send(T.DONE, new Writer().u8(serial).u8(OP.PUT).u8(ST.NO_SPACE).str(name).done()); this.rx = null; return; }
        this.rx = rx;
        if (size === 0) this.complete(); else this.ack();
        break;
      }
      case T.DATA: {
        const serial = r.u8(), off = r.u32(), d = r.rest();
        const rx = this.rx;
        if (!r.ok || !rx || serial !== rx.serial) return;
        rx.last = now;
        if (off !== rx.got) { this.ack(); return; }
        if (rx.got + d.length > rx.size || !rx.sink.write(d)) {
          rx.sink.abort();
          this.send(T.DONE, new Writer().u8(rx.serial).u8(rx.op).u8(ST.NO_SPACE).str(rx.name).done());
          this.rx = null;
          if (rx.mine) { this.cur = null; this.finish(OP.GET, ST.NO_SPACE, rx.name, null); }
          return;
        }
        rx.run = crc32(rx.run, d);
        rx.got += d.length;
        if (rx.got === rx.size) { this.complete(); return; }
        if (++rx.sinceAck >= kAckEvery) this.ack();
        break;
      }
      case T.ACK: {
        const serial = r.u8(), got = r.u32();
        const tx = this.tx;
        if (!r.ok || !tx || serial !== tx.serial) return;
        if (got > tx.acked) { tx.acked = got; tx.lastAck = now; }
        else if (got === tx.acked && tx.sent > got && now - tx.lastSend > kResendMs / 4) tx.sent = got;
        if (tx.sent < tx.acked) tx.sent = tx.acked;
        this.pump(now);
        break;
      }
      case T.DONE: {
        const serial = r.u8(), op = r.u8(), status = r.u8(), name = r.str();
        if (!r.ok) return;
        if (this.tx && serial === this.tx.serial) {
          const tx = this.tx; this.tx = null;
          if (tx.mine && this.cur && this.cur.serial === serial) { this.cur = null; this.finish(OP.PUT, status, name, null); }
        } else if (this.cur && this.cur.serial === serial && (op === this.cur.op || this.cur.op === OP.GET)) {
          const q = this.cur; this.cur = null;
          this.finish(q.op, status, q.name, null);
        }
        break;
      }
      case T.DEL: {
        const serial = r.u8(), name = r.str();
        if (!r.ok) return;
        const ok = !!this.storage && this.storage.remove(name);
        this.send(T.DONE, new Writer().u8(serial).u8(OP.DEL).u8(ok ? ST.OK : ST.NOT_FOUND).str(name).done());
        if (ok && this.onStored) this.onStored(name);
        break;
      }
      case T.CANCEL: {
        const serial = r.u8();
        if (!r.ok) return;
        if (this.rx && this.rx.serial === serial) {
          const rx = this.rx; rx.sink.abort(); this.rx = null;
          if (rx.mine) { this.cur = null; this.finish(OP.GET, ST.CANCELLED, rx.name, null); }
        }
        if (this.tx && this.tx.serial === serial) {
          const tx = this.tx; this.tx = null;
          if (tx.mine) { this.cur = null; this.finish(OP.PUT, ST.CANCELLED, tx.name, null); }
        }
        break;
      }
      case T.CMD: { const t = r.i32(), a = r.i32(), f = r.f32(); if (r.ok && forwardable(t) && this.onCommand) this.onCommand(t, a, f); break; }
      case T.PRESS: { const a = r.i32(); if (r.ok && this.onPress) this.onPress(a); break; }
      case T.STATE: { if (this.onState) this.onState(r.rest()); break; }
      case T.CHANGED: { const name = r.str(); if (r.ok && this.onChanged) this.onChanged(name); break; }
      case T.PROGRESS: { const w = r.u8(), n = r.u16(), of = r.u16(); if (r.ok) { this.busyWhat = w; this.busyN = n; this.busyOf = of; } break; }
      default: break;
    }
  }

  ack() { this.rx.sinceAck = 0; this.send(T.ACK, new Writer().u8(this.rx.serial).u32(this.rx.got).done()); }

  complete() {
    const rx = this.rx;
    this.send(T.ACK, new Writer().u8(rx.serial).u32(rx.got).done());
    let status = ST.OK;
    if (rx.run !== rx.crc) { rx.sink.abort(); status = ST.BAD_CHECK; }
    else if (!rx.sink.commit()) status = ST.NO_SPACE;
    this.send(T.DONE, new Writer().u8(rx.serial).u8(rx.op).u8(status).str(rx.name).done());
    this.rx = null;
    if (rx.mine) { this.cur = null; this.finish(OP.GET, status, rx.name, status === ST.OK ? rx.mem.data.subarray(0, rx.mem.n) : null); }
    else if (status === ST.OK && this.onStored) this.onStored(rx.name);
  }
}

// ---- The pedal's state (ClickPadState in ClickPadCore.h: 44 four-byte fields, in this order) ----

const INTS = ['bpm', 'key', 'pendingKey', 'meter', 'countIn', 'layers', 'cue', 'songCount', 'clockOn', 'clickAudible',
  'padOn', 'padKey', 'setlistMode', 'beat', 'beatSerial', 'playing', 'transport'];
export const STATE_SIZE = 176;
export function readState(bytes) {
  if (bytes.length !== STATE_SIZE) return null;
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const s = {};
  INTS.forEach((k, i) => { s[k] = d.getInt32(i * 4, true); });
  s.padLevel = d.getFloat32(17 * 4, true);
  s.lastSong = d.getInt32(18 * 4, true);
  s.toggleStarts = d.getInt32(19 * 4, true);
  s.toggleStops = d.getInt32(20 * 4, true);
  s.keyLevel = []; for (let k = 0; k < 12; k++) s.keyLevel.push(d.getFloat32((21 + k) * 4, true));
  s.outLevel = []; for (let c = 0; c < 8; c++) s.outLevel.push(d.getFloat32((33 + c) * 4, true));
  s.padMode = d.getInt32(41 * 4, true);
  s.pendingSong = d.getInt32(42 * 4, true);
  s.lockedPresses = d.getInt32(43 * 4, true);
  return s;
}
export function writeState(s) {
  const b = new Uint8Array(STATE_SIZE), d = new DataView(b.buffer);
  INTS.forEach((k, i) => d.setInt32(i * 4, s[k] | 0, true));
  d.setFloat32(17 * 4, s.padLevel || 0, true);
  d.setInt32(18 * 4, s.lastSong ?? -1, true);
  d.setInt32(19 * 4, s.toggleStarts | 0, true);
  d.setInt32(20 * 4, s.toggleStops | 0, true);
  for (let k = 0; k < 12; k++) d.setFloat32((21 + k) * 4, (s.keyLevel && s.keyLevel[k]) || 0, true);
  for (let c = 0; c < 8; c++) d.setFloat32((33 + c) * 4, (s.outLevel && s.outLevel[c]) || 0, true);
  d.setInt32(41 * 4, s.padMode | 0, true);
  d.setInt32(42 * 4, s.pendingSong ?? -1, true);
  d.setInt32(43 * 4, s.lockedPresses | 0, true);
  return b;
}
