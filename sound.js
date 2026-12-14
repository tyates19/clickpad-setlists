// Imported sounds, the webpage's copy of the app's rules (SoundLibrary.swift) and of the engine's pad loop finder
// (padLoopRegion in clickpad_audio.h): which file goes where, names, and turning picked files into what the pedal
// reads (16-bit WAV at 44.1 kHz: clicks and count-ins mono and trimmed to start on the beat, pads the best 60 s).

export const RATE = 44100;
export const LIMIT = 10;   // per kind
export const KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export const KINDS = {
  click: { title: 'Click', importTitle: 'Click Sounds', header: 'Divisions', labels: ['Down beat', '1/4', '1/8', '1/16'],
    files: ['downbeat', 'quarter', 'eighth', 'sixteenth'] },
  count: { title: 'Count-In', importTitle: 'Count-In', header: 'Numbers', labels: ['1', '2', '3', '4', '5', '6'],
    files: ['1', '2', '3', '4', '5', '6'] },
  pad: { title: 'Pads', importTitle: 'Pad', header: 'Keys', labels: KEYS, files: KEYS },
};

// Built-in sounds: fixed ids (the app's BuiltInClicks / BuiltInCounts / BuiltInPads).
const id12 = (prefix, n) => `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CLICK_NAMES = ['Cowbell High', 'Cowbell Low', 'Digital High', 'Digital Low', 'Clav High', 'Clav Low', 'Shaker High',
  'Shaker Low', 'Tambo High', 'Tambo Low', 'Wood Block High', 'Wood Block Low'];
export const BUILT_IN = {
  click: CLICK_NAMES.map((name, i) => ({ id: id12('C11C0000', i + 1), name })),
  count: ['Dan', 'Kiara', 'Lauren', 'Lauren (Spanish)', 'Remi', 'Remi (Spanish)'].map((name, i) => ({ id: id12('C0C00000', i + 1), name })),
  pad: ['Airy', 'Dark', 'Heavenly'].map((name, i) => ({ id: id12('B0D00000', i + 1), name })),
};
// Picking these saves no choice (null): the default voice and pad, and each click division's default.
export const DEFAULT_NAME = { count: 'Nicole', pad: 'Worship' };
export const CLICK_DEFAULTS = [9, 6, 7, 8].map(n => id12('C11C0000', n));   // Tambo High, Clav Low, Shaker High, Shaker Low
export function isBuiltIn(id) { return !!id && /^(C11C0000|C0C00000|B0D00000)-0000-4000-8000-/i.test(id); }

// ---- Names ----

export const nameKey = s => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function reservedNames(kind) {
  const names = new Set([nameKey('Default')]);
  if (DEFAULT_NAME[kind]) names.add(nameKey(DEFAULT_NAME[kind]));
  for (const b of BUILT_IN[kind]) names.add(nameKey(b.name));
  return names;
}
export const nameTakenText = name => `"${name.trim()}" is already used. Please choose a different name.`;

const CLICK_RE = /(?<![a-z0-9])(down\s*beat|downbeat|down|accent|quarter|qtr|crotchet|1[-_ ]?4|eighth|8th|quaver|1[-_ ]?8|sixteenth|16th|semiquaver|1[-_ ]?16)(?![a-z0-9])/gi;
const COUNT_RE = /(?<![0-9])[1-6](?![0-9])|(?<![a-z])(one|two|three|four|five|six)(?![a-z])/gi;
const KEY_RE = /(?<![a-z])([a-g])(?:\s*(sharp|flat)|(#|♯|♭|b))?(?:m|maj|major|min|minor)?(?![a-z])/gi;
const base = f => f.replace(/\.[^.]*$/, '');
const lastMatch = (re, s) => { let m = null; for (const x of s.matchAll(re)) m = x; return m; };

export function clickPart(file) {
  const m = lastMatch(CLICK_RE, base(file));
  if (!m) return null;
  const w = m[0].toLowerCase().replace(/ /g, '').replace(/_/g, '-');
  if (['downbeat', 'down', 'accent'].includes(w)) return 0;
  if (['quarter', 'qtr', 'crotchet', '1-4', '14'].includes(w)) return 1;
  if (['eighth', '8th', 'quaver', '1-8', '18'].includes(w)) return 2;
  if (['sixteenth', '16th', 'semiquaver', '1-16', '116'].includes(w)) return 3;
  return null;
}
export function countNumber(file) {
  const m = lastMatch(COUNT_RE, base(file));
  if (!m) return null;
  const t = m[0].toLowerCase();
  return /^\d$/.test(t) ? +t : ['one', 'two', 'three', 'four', 'five', 'six'].indexOf(t) + 1 || null;
}
export function padKey(file) {
  const m = lastMatch(KEY_RE, base(file));
  if (!m) return null;
  let k = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()];
  const acc = (m[2] || m[3] || '').toLowerCase();
  if (['sharp', '#', '♯'].includes(acc)) k += 1;
  if (['flat', 'b', '♭'].includes(acc)) k -= 1;
  return (k + 12) % 12;
}

export function suggestedName(kind, names) {
  if (!names.length) return '';
  let b = base(names[0]);
  const re = kind === 'click' ? (names.length > 1 ? CLICK_RE : null) : kind === 'count' ? COUNT_RE : KEY_RE;
  if (re) { const m = lastMatch(re, b); if (m) b = b.slice(0, m.index) + b.slice(m.index + m[0].length); }
  b = b.replace(/_/g, ' ').replace(/^[\s\-.()[\]]+|[\s\-.()[\]]+$/g, '');
  return b || KINDS[kind].importTitle;
}

const collate = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export function defaultAssignment(kind, names) {
  const n = KINDS[kind].labels.length;
  const a = new Array(n).fill(-1), used = new Set();
  names.forEach((f, j) => {
    const s = kind === 'click' ? clickPart(f) : kind === 'count' ? (countNumber(f) ? countNumber(f) - 1 : null) : padKey(f);
    if (s !== null && s >= 0 && s < n && a[s] < 0) { a[s] = j; used.add(j); }
  });
  const rest = names.map((_, j) => j).filter(j => !used.has(j)).sort((x, y) => collate.compare(names[x], names[y]));
  for (let s = 0; s < n; s++) if (a[s] < 0 && rest.length) a[s] = rest.shift();
  if (kind === 'click') { const first = a.find(x => x >= 0); if (first !== undefined) for (let s = 0; s < n; s++) if (a[s] < 0) a[s] = first; }
  return a;
}

export function problem(kind, names, assign) {
  if (!names.length) return 'Pick a sound file.';
  const labels = KINDS[kind].labels;
  if (kind !== 'click' && names.length < labels.length) {
    return kind === 'count' ? `Count-In needs all 6 numbers, one file each. You picked ${names.length}.`
      : `Pads need all 12 keys, one file each. You picked ${names.length}.`;
  }
  const missing = labels.filter((_, s) => !(assign[s] >= 0));
  if (missing.length) return 'Choose a file for ' + missing.join(', ') + '.';
  if (kind !== 'click') {
    const first = new Map();
    for (let s = 0; s < assign.length; s++) {
      const j = assign[s];
      if (first.has(j)) return `"${names[j]}" is chosen for both ${labels[first.get(j)]} and ${labels[s]}.`;
      first.set(j, s);
    }
  }
  return null;
}

// ---- Audio ----

// Reads a file (up to `seconds`) as 44.1 kHz channels: mono, or 1-2 channels as recorded.
export async function decode(file, seconds, mono) {
  const bytes = await file.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, RATE);
  let buf;
  try { buf = await ctx.decodeAudioData(bytes); } catch { throw new Error(`"${file.name}" couldn't be read. Use a WAV, MP3 or M4A file.`); }
  const n = Math.min(buf.length, Math.floor(seconds * RATE));
  if (n <= 0) throw new Error(`"${file.name}" has no sound in it.`);
  const chs = buf.numberOfChannels;
  if (mono || chs === 1) {
    const m = new Float32Array(n);
    for (let c = 0; c < chs; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) m[i] += d[i]; }
    for (let i = 0; i < n; i++) m[i] /= chs;
    return [m];
  }
  return [buf.getChannelData(0).slice(0, n), buf.getChannelData(1).slice(0, n)];
}

// Clicks and count-ins start right on the beat: silence before (below -50 dB) and after (below -60 dB) goes.
export function trimSilence(ch) {
  const n = ch[0].length;
  let peak = 0;
  for (const c of ch) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(c[i]));
  if (peak <= 0) return ch;
  const loud = (i, thr) => ch.some(c => Math.abs(c[i]) > thr);
  let s = 0; while (s < n && !loud(s, peak * 0.00316)) s++;
  let e = n - 1; while (e > s && !loud(e, peak * 0.001)) e--;
  const a = Math.max(0, s - Math.floor(0.001 * RATE)), b = Math.min(n, e + 1 + Math.floor(0.010 * RATE));
  if (b <= a) return ch;
  return ch.map(c => {
    const out = c.slice(a, b), f = Math.min(out.length, Math.floor(0.002 * RATE));
    for (let i = 0; i < f; i++) out[out.length - f + i] *= (f - i) / f;
    return out;
  });
}

function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = 2 * Math.PI / len * (inverse ? 1 : -1), wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

// padLoopRegion (clickpad_audio.h): the part of a long pad that loops smoothly. Returns [start, length].
export function padLoopRegion(L, R, maxFrames, xfFrames) {
  const SR = RATE, frames = L.length;
  maxFrames = Math.max(1, Math.min(maxFrames, frames));
  const hop = SR / 20, nh = Math.floor(frames / hop);
  if (nh < 160) return [0, maxFrames];
  const pw = new Float64Array(nh), sm = new Float64Array(nh), pre = new Float64Array(nh + 1);
  for (let h = 0; h < nh; h++) {
    let s = 0;
    for (let i = h * hop; i < (h + 1) * hop; i++) s += L[i] * L[i] + R[i] * R[i];
    pw[h] = s / hop; pre[h + 1] = pre[h] + pw[h];
  }
  for (let h = 0; h < nh; h++) { const a = Math.max(0, h - 10), b = Math.min(nh, h + 10); sm[h] = (pre[b] - pre[a]) / (b - a); }
  const sorted = Array.from(sm).sort((x, y) => x - y), steady = sorted[Math.floor(nh / 2)];
  if (steady <= 1e-12) return [0, maxFrames];
  const thr = steady * 0.7;
  let hs = 0; while (hs < nh && sm[hs] < thr) hs++;
  let he = nh - 1; while (he > hs && sm[he] < thr) he--;
  const startAt = hs > 0 ? hs * hop + SR : 0;
  let s0 = Math.min(startAt, Math.min(30 * SR, Math.floor(frames / 3)));
  const e0 = Math.min(frames, (he + 1) * hop);
  let len = Math.min(maxFrames, e0 - s0);
  if (len < 8 * SR) { s0 = 0; len = maxFrames; }
  const xf = Math.min(xfFrames, Math.floor(len / 4)), search = Math.min(2 * SR, Math.floor(len / 4));
  if (xf < SR / 10 || len - search - xf <= xf) return [s0, len];
  const D = 4, mono = f => 0.5 * (L[f] + R[f]);
  const decim = (from, count) => {
    const out = new Float64Array(Math.floor(count / D));
    for (let i = 0; i < out.length; i++) { let s = 0; for (let k = 0; k < D; k++) s += mono(from + i * D + k); out[i] = s / D; }
    return out;
  };
  const head = decim(s0, xf), segFrom = s0 + len - search - xf, seg = decim(segFrom, search + xf);
  const H = head.length, G = seg.length, K = G - H;
  if (H < 16 || K < 1) return [s0, len];
  let n = 1; while (n < G + H) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(head); br.set(seg);
  fft(ar, ai, false); fft(br, bi, false);
  for (let i = 0; i < n; i++) {   // b * conj(a)
    const r = br[i] * ar[i] + bi[i] * ai[i], im = bi[i] * ar[i] - br[i] * ai[i];
    br[i] = r; bi[i] = im;
  }
  fft(br, bi, true);
  let eh = 0; for (const x of head) eh += x * x;
  const segPre = new Float64Array(G + 1);
  for (let i = 0; i < G; i++) segPre[i + 1] = segPre[i] + seg[i] * seg[i];
  let bestK = K, best = -2;
  for (let k = 0; k <= K; k++) {
    const et = segPre[k + H] - segPre[k];
    if (et <= 0 || eh <= 0) continue;
    const c = br[k] / Math.sqrt(eh * et);
    if (c > best) { best = c; bestK = k; }
  }
  return [s0, len - search + bestK * D];
}

export function padLoop(ch) {
  const L = ch[0], R = ch.length > 1 ? ch[1] : ch[0];
  const [a, len] = padLoopRegion(L, R, 60 * RATE, 4 * RATE);
  if (len <= 0 || a < 0 || a + len > L.length) return ch.map(c => c.slice(0, 60 * RATE));
  return ch.map(c => c.slice(a, a + len));
}

export function wav16(ch) {
  const n = ch[0].length, chs = ch.length, bytes = 44 + n * chs * 2;
  const b = new ArrayBuffer(bytes), d = new DataView(b);
  const s = (o, t) => { for (let i = 0; i < t.length; i++) d.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); d.setUint32(4, bytes - 8, true); s(8, 'WAVE'); s(12, 'fmt ');
  d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, chs, true); d.setUint32(24, RATE, true);
  d.setUint32(28, RATE * chs * 2, true); d.setUint16(32, chs * 2, true); d.setUint16(34, 16, true);
  s(36, 'data'); d.setUint32(40, n * chs * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < chs; c++) {
    const x = Math.max(-1, Math.min(1, ch[c][i]));
    d.setInt16(o, Math.round(x * 32767), true); o += 2;
  }
  return new Uint8Array(b);
}

// Picked files -> [{name: "C.wav", data}], as the app's importSound does for the pedal.
export async function convert(kind, files, assign) {
  const out = [], cache = new Map();
  for (let s = 0; s < assign.length; s++) {
    const j = assign[s];
    let ch;
    if (kind === 'pad') ch = padLoop(await decode(files[j], 120, false));
    else if (cache.has(j)) ch = cache.get(j);
    else { ch = trimSilence(await decode(files[j], 5, true)); cache.set(j, ch); }
    out.push({ name: KINDS[kind].files[s] + '.wav', data: wav16(ch) });
  }
  return out;
}
