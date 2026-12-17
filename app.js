/* مفتاح · Key Room — reads a song's key, tempo and chords on the phone.
   Analysis runs on libsonare's WebAssembly analysis entry (Apache-2.0). */

const WINDOW_SEC = 45;      // how much of the song one pass reads
const DECODE_RATE = 22050;  // analysis resamples to 22.05 kHz anyway; decoding there keeps memory low

const STR = {
  ar: {
    name: 'مفتاح', offline: 'مفيش حاجة بتترفع', song: 'الأغنية', songEmpty: 'لسه ما اخترتش حاجة',
    keyLabel: 'المقام', bpmLabel: 'السرعة', chordsLabel: 'الكوردات', shiftLabel: 'نقل',
    emptyHint: 'اختار أغنية الأول', reading: 'بيقرا الملف…', analysing: 'بيحلّل…',
    pickFirst: 'اختار أغنية الأول.', decodeFail: 'الملف ده مش مقروء على التليفون. جرّب MP3 أو M4A أو WAV.',
    fail: 'التحليل ما كملش. جرّب أغنية تانية.', close: 'قفل', copyButton: 'انسخ',
    chartTitle: 'الكوردات', copied: 'الكوردات اتنسخت.', copyFail: 'مش قادر أنسخ — الكوردات ظاهرة تحت.',
    near: 'قريبة: ', unsure: 'مش قاطع', another: 'جزء تاني', whole: 'الأغنية كلها',
    part: 'الجزء', second: 'ث', noTempo: 'مفيش إيقاع واضح', bar: 'بار', chordsCount: 'كورد',
    again: 'اقرا جزء تاني من الأغنية', play: 'شغّل', pause: 'وقّف',
    lowMem: 'الملف كبير على الذاكرة. جرّب ملف أقصر.'
  },
  en: {
    name: 'Key Room', offline: 'nothing is uploaded', song: 'Song', songEmpty: 'No song picked yet',
    keyLabel: 'Key', bpmLabel: 'Tempo', chordsLabel: 'Chords', shiftLabel: 'Shift',
    emptyHint: 'Pick a song first', reading: 'Reading the file…', analysing: 'Analyzing…',
    pickFirst: 'Pick a song first.', decodeFail: 'This file will not decode on the phone. Try MP3, M4A or WAV.',
    fail: 'The analysis did not finish. Try another song.', close: 'Close', copyButton: 'Copy',
    chartTitle: 'Chords', copied: 'Chord chart copied.', copyFail: 'Could not copy — the chords are on screen.',
    near: 'close: ', unsure: 'not certain', another: 'Another part', whole: 'Whole song',
    part: 'Part', second: 's', noTempo: 'no clear pulse', bar: 'bar', chordsCount: 'chords',
    again: 'Read another part of the song', play: 'Play', pause: 'Pause',
    lowMem: 'That file is too big for memory. Try a shorter one.'
  }
};

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const QUALITY = {
  major: '', minor: 'm', diminished: 'dim', augmented: 'aug', dominant7: '7', major7: 'maj7',
  minor7: 'm7', sus2: 'sus2', sus4: 'sus4', unknown: '', add9: 'add9', minorAdd9: 'madd9',
  dim7: 'dim7', halfDim7: 'm7b5', major9: 'maj9', dominant9: '9', sus2Add4: 'sus24',
  major6: '6', minor6: 'm6', minorMajor7: 'mMaj7', dominant7Sus4: '7sus4', dominant11: '11',
  dominant13: '13', dominant7Flat9: '7b9', dominant7Sharp9: '7#9'
};

const S = { lang: 'ar', file: null, url: null, dur: 0, start: 0, len: 0, result: null, shift: 0, playing: false, busy: false };

const $ = (id) => document.getElementById(id);
const el = {
  lang: $('language'), pick: $('pick'), again: $('again'), file: $('file'), songName: $('song-name'),
  songPart: $('song-part'), songTime: $('song-time'), keyValue: $('key-value'), keyNote: $('key-note'),
  bpmValue: $('bpm-value'), bpmNote: $('bpm-note'), chordsTitle: $('chords-title'), strip: $('strip'),
  play: $('play'), copy: $('copy'), bar: $('bar'), down: $('down'), up: $('up'), shift: $('shift'),
  shiftKey: $('shift-key'), status: $('status'), audio: $('audio'),
  dialog: $('chart-dialog'), chartText: $('chart-text'), chartClose: $('chart-close'), chartCopy: $('chart-copy')
};

const t = (k) => STR[S.lang][k] || k;
const fmt = (sec) => {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
};

function setStatus(text, kind) {
  el.status.textContent = text || '';
  el.status.dataset.error = kind === 'error' ? 'true' : 'false';
}

function applyLanguage() {
  document.documentElement.lang = S.lang;
  document.documentElement.dir = S.lang === 'ar' ? 'rtl' : 'ltr';
  el.lang.textContent = S.lang === 'ar' ? 'EN' : 'ع';
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t);
  el.again.title = t('again');
  el.play.setAttribute('aria-label', S.playing ? t('pause') : t('play'));
  if (!S.result) {
    el.songName.textContent = S.file ? S.file.name : t('songEmpty');
    el.strip.innerHTML = '';
    const p = document.createElement('p');
    p.textContent = S.busy ? t('analysing') : t('emptyHint');
    el.strip.append(p);
    el.chordsTitle.textContent = '—';
  } else {
    render();
  }
  if (S.file && !S.result) el.songName.textContent = S.file.name;
}

/* ---------- analysis ---------- */

let worker = null, workerBroken = false, pending = null, requestId = 0;

function getWorker() {
  if (worker || workerBroken) return worker;
  try {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (event) => {
      const msg = event.data || {};
      if (!pending || msg.id !== pending.id) return;
      const done = pending;
      pending = null;
      if (msg.ok) done.resolve(msg.result); else done.reject(new Error(msg.error || 'analysis failed'));
    };
    worker.onerror = () => { workerBroken = true; if (pending) { pending.reject(new Error('worker failed')); pending = null; } };
  } catch {
    workerBroken = true;
    worker = null;
  }
  return worker;
}

async function analyzeSamples(samples, sampleRate) {
  const w = getWorker();
  if (w) {
    return new Promise((resolve, reject) => {
      pending = { id: ++requestId, resolve, reject };
      w.postMessage({ id: pending.id, samples, sampleRate }, [samples.buffer]);
    });
  }
  const mod = await import('./analysis.js');
  await mod.init();
  return pack(mod.analyze({ samples, sampleRate }));
}

function pack(res) {
  return {
    key: { root: res.key.root, mode: res.key.mode, name: res.key.name, confidence: res.key.confidence },
    bpm: res.bpm ?? null,
    bpmConfidence: res.bpmConfidence ?? null,
    signature: res.timeSignature ? res.timeSignature.numerator + '/' + res.timeSignature.denominator : null,
    numerator: res.timeSignature ? res.timeSignature.numerator : 4,
    tuningCents: res.tuningCents ?? 0,
    chords: (res.chords || []).map((c) => ({
      root: c.root, name: c.name, quality: c.quality, startSec: c.startSec, endSec: c.endSec,
      roman: c.romanNumeral || '', confidence: c.confidence
    }))
  };
}

async function decodeWindow(file, startSec) {
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Ctx(1, 1, DECODE_RATE);
  const bytes = await file.arrayBuffer();
  const buffer = await ctx.decodeAudioData(bytes);
  const sr = buffer.sampleRate;
  const start = Math.max(0, Math.min(Math.floor(startSec * sr), Math.max(0, buffer.length - 1)));
  const len = Math.min(Math.floor(WINDOW_SEC * sr), buffer.length - start);
  const mono = new Float32Array(len);
  const chans = buffer.numberOfChannels;
  for (let c = 0; c < chans; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < len; i++) mono[i] += data[start + i] / chans;
  }
  return { samples: mono, sampleRate: sr, start, len };
}

async function run(startSec) {
  if (!S.file || S.busy) return;
  S.busy = true;
  stop();
  el.pick.disabled = true;
  el.again.disabled = true;
  el.play.disabled = true;
  el.copy.disabled = true;
  el.down.disabled = true;
  el.up.disabled = true;
  el.keyValue.textContent = '—';
  el.bpmValue.textContent = '—';
  el.keyNote.textContent = '';
  el.bpmNote.textContent = '';
  el.shiftKey.textContent = '';
  el.shift.textContent = '0';
  el.bar.style.width = '0%';
  S.result = null;
  S.shift = 0;
  el.strip.innerHTML = '';
  const hint = document.createElement('p');
  hint.textContent = t('reading');
  el.strip.append(hint);
  setStatus(t('reading'));

  let started = performance.now();
  let ticker = setInterval(() => {
    const secs = Math.round((performance.now() - started) / 1000);
    setStatus(t(S.result ? 'analysing' : 'reading') + ' ' + secs + t('second'));
  }, 500);
   Analysis runs on libsonare's WebAssembly analysis entry (Apache-2.0). */

const WINDOW_SEC = 45;      // how much of the song one pass reads
const DECODE_RATE = 22050;  // analysis resamples to 22.05 kHz anyway; decoding there keeps memory low

const STR = {
  ar: {
    name: 'مفتاح', offline: 'مفيش حاجة بتترفع', song: 'الأغنية', songEmpty: 'لسه ما اخترتش حاجة',
    keyLabel: 'المقام', bpmLabel: 'السرعة', chordsLabel: 'الكوردات', shiftLabel: 'نقل',
    emptyHint: 'اختار أغنية الأول', reading: 'بيقرا الملف…', analysing: 'بيحلّل…',
    pickFirst: 'اختار أغنية الأول.', decodeFail: 'الملف ده مش مقروء على التليفون. جرّب MP3 أو M4A أو WAV.',
    fail: 'التحليل ما كملش. جرّب أغنية تانية.', close: 'قفل', copyButton: 'انسخ',
    chartTitle: 'الكوردات', copied: 'الكوردات اتنسخت.', copyFail: 'مش قادر أنسخ — الكوردات ظاهرة تحت.',
    near: 'قريبة: ', unsure: 'مش قاطع', another: 'جزء تاني', whole: 'الأغنية كلها',
    part: 'الجزء', second: 'ث', noTempo: 'مفيش إيقاع واضح', bar: 'بار', chordsCount: 'كورد',
    again: 'اقرا جزء تاني من الأغنية', play: 'شغّل', pause: 'وقّف',
    lowMem: 'الملف كبير على الذاكرة. جرّب ملف أقصر.'
  },
  en: {
    name: 'Key Room', offline: 'nothing is uploaded', song: 'Song', songEmpty: 'No song picked yet',
    keyLabel: 'Key', bpmLabel: 'Tempo', chordsLabel: 'Chords', shiftLabel: 'Shift',
    emptyHint: 'Pick a song first', reading: 'Reading the file…', analysing: 'Analyzing…',
    pickFirst: 'Pick a song first.', decodeFail: 'This file will not decode on the phone. Try MP3, M4A or WAV.',
    fail: 'The analysis did not finish. Try another song.', close: 'Close', copyButton: 'Copy',
    chartTitle: 'Chords', copied: 'Chord chart copied.', copyFail: 'Could not copy — the chords are on screen.',
    near: 'close: ', unsure: 'not certain', another: 'Another part', whole: 'Whole song',
    part: 'Part', second: 's', noTempo: 'no clear pulse', bar: 'bar', chordsCount: 'chords',
    again: 'Read another part of the song', play: 'Play', pause: 'Pause',
    lowMem: 'That file is too big for memory. Try a shorter one.'
  }
};

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const QUALITY = {
  major: '', minor: 'm', diminished: 'dim', augmented: 'aug', dominant7: '7', major7: 'maj7',
  minor7: 'm7', sus2: 'sus2', sus4: 'sus4', unknown: '', add9: 'add9', minorAdd9: 'madd9',
  dim7: 'dim7', halfDim7: 'm7b5', major9: 'maj9', dominant9: '9', sus2Add4: 'sus24',
  major6: '6', minor6: 'm6', minorMajor7: 'mMaj7', dominant7Sus4: '7sus4', dominant11: '11',
  dominant13: '13', dominant7Flat9: '7b9', dominant7Sharp9: '7#9'
};

const S = { lang: 'ar', file: null, url: null, dur: 0, start: 0, len: 0, result: null, shift: 0, playing: false, busy: false };

const $ = (id) => document.getElementById(id);
const el = {
  lang: $('language'), pick: $('pick'), again: $('again'), file: $('file'), songName: $('song-name'),
  songPart: $('song-part'), songTime: $('song-time'), keyValue: $('key-value'), keyNote: $('key-note'),
  bpmValue: $('bpm-value'), bpmNote: $('bpm-note'), chordsTitle: $('chords-title'), strip: $('strip'),
  play: $('play'), copy: $('copy'), bar: $('bar'), down: $('down'), up: $('up'), shift: $('shift'),
  shiftKey: $('shift-key'), status: $('status'), audio: $('audio'),
  dialog: $('chart-dialog'), chartText: $('chart-text'), chartClose: $('chart-close'), chartCopy: $('chart-copy')
};

const t = (k) => STR[S.lang][k] || k;
const fmt = (sec) => {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
};

function setStatus(text, kind) {
  el.status.textContent = text || '';
  el.status.dataset.error = kind === 'error' ? 'true' : 'false';
}

function applyLanguage() {
  document.documentElement.lang = S.lang;
  document.documentElement.dir = S.lang === 'ar' ? 'rtl' : 'ltr';
  el.lang.textContent = S.lang === 'ar' ? 'EN' : 'ع';
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t);
  el.again.title = t('again');
  el.play.setAttribute('aria-label', S.playing ? t('pause') : t('play'));
  if (!S.result) {
    el.songName.textContent = S.file ? S.file.name : t('songEmpty');
    el.strip.innerHTML = '';
    const p = document.createElement('p');
    p.textContent = S.busy ? t('analysing') : t('emptyHint');
    el.strip.append(p);
    el.chordsTitle.textContent = '—';
  } else {
    render();
  }
  if (S.file && !S.result) el.songName.textContent = S.file.name;
}

/* ---------- analysis ---------- */

let worker = null, workerBroken = false, pending = null, requestId = 0;

function getWorker() {
  if (worker || workerBroken) return worker;
  try {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (event) => {
      const msg = event.data || {};
      if (!pending || msg.id !== pending.id) return;
      const done = pending;
      pending = null;
      if (msg.ok) done.resolve(msg.result); else done.reject(new Error(msg.error || 'analysis failed'));
    };
    worker.onerror = () => { workerBroken = true; if (pending) { pending.reject(new Error('worker failed')); pending = null; } };
  } catch {
    workerBroken = true;
    worker = null;
  }
  return worker;
}

async function analyzeSamples(samples, sampleRate) {
  const w = getWorker();
  if (w) {
    return new Promise((resolve, reject) => {
      pending = { id: ++requestId, resolve, reject };
      w.postMessage({ id: pending.id, samples, sampleRate }, [samples.buffer]);
    });
  }
  const mod = await import('./analysis.js');
  await mod.init();
  return pack(mod.analyze({ samples, sampleRate }));
}

function pack(res) {
  return {
    key: { root: res.key.root, mode: res.key.mode, name: res.key.name, confidence: res.key.confidence },
    bpm: res.bpm ?? null,
    bpmConfidence: res.bpmConfidence ?? null,
    signature: res.timeSignature ? res.timeSignature.numerator + '/' + res.timeSignature.denominator : null,
    numerator: res.timeSignature ? res.timeSignature.numerator : 4,
    tuningCents: res.tuningCents ?? 0,
    chords: (res.chords || []).map((c) => ({
      root: c.root, name: c.name, quality: c.quality, startSec: c.startSec, endSec: c.endSec,
      roman: c.romanNumeral || '', confidence: c.confidence
    }))
  };
}

async function decodeWindow(file, startSec) {
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Ctx(1, 1, DECODE_RATE);
  const bytes = await file.arrayBuffer();
  const buffer = await ctx.decodeAudioData(bytes);
  const sr = buffer.sampleRate;
  const start = Math.max(0, Math.min(Math.floor(startSec * sr), Math.max(0, buffer.length - 1)));
  const len = Math.min(Math.floor(WINDOW_SEC * sr), buffer.length - start);
  const mono = new Float32Array(len);
  const chans = buffer.numberOfChannels;
  for (let c = 0; c < chans; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < len; i++) mono[i] += data[start + i] / chans;
  }
  return { samples: mono, sampleRate: sr, start, len };
}

async function run(startSec) {
  if (!S.file || S.busy) return;
  S.busy = true;
  stop();
  el.pick.disabled = true;
  el.again.disabled = true;
  el.play.disabled = true;
  el.copy.disabled = true;
  el.down.disabled = true;
  el.up.disabled = true;
  el.keyValue.textContent = '—';
  el.bpmValue.textContent = '—';
  el.keyNote.textContent = '';
  el.bpmNote.textContent = '';
  el.shiftKey.textContent = '';
  el.shift.textContent = '0';
  el.bar.style.width = '0%';
  S.result = null;
  S.shift = 0;
  el.strip.innerHTML = '';
  const hint = document.createElement('p');
  hint.textContent = t('reading');
  el.strip.append(hint);
  setStatus(t('reading'));

  let started = performance.now();
  let ticker = setInterval(() => {
    const secs = Math.round((performance.now() - started) / 1000);
    setStatus(t(S.result ? 'analysing' : 'reading') + ' ' + secs + t('second'));
  }, 500);

  try {
    const win = await decodeWindow(S.file, startSec);
    S.start = win.start / win.sampleRate;
    S.len = win.len / win.sampleRate;
    hint.textContent = t('analysing');
    setStatus(t('analysing'));
    started = performance.now();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const result = await analyzeSamples(win.samples, win.sampleRate);
    S.result = result;
    S.shift = 0;
    render();
    setStatus('');
  } catch (err) {
    const message = String((err && err.message) || err);
    const outOfMemory = /memory|allocat|RangeError/i.test(message);
    const decodeIssue = /decode|EncodingError|Unable/i.test(message);
    setStatus(decodeIssue ? t('decodeFail') : outOfMemory ? t('lowMem') : t('fail'), 'error');
    el.strip.innerHTML = '';
    const p = document.createElement('p');
    p.textContent = t('emptyHint');
    el.strip.append(p);
    el.chordsTitle.textContent = '—';
    console.error('key-room analysis failed:', message);
  } finally {
    clearInterval(ticker);
    S.busy = false;
    el.pick.disabled = false;
    el.again.hidden = !S.result;
    el.again.disabled = !S.result;
    if (S.result) {
      el.play.disabled = false;
      el.copy.disabled = false;
      el.down.disabled = false;
      el.up.disabled = false;
    }
  }
}

/* ---------- rendering ---------- */

const shiftRoot = (root) => (root + S.shift + 120) % 12;
const keyName = (key) => NOTES[shiftRoot(key.root)] + ' ' + key.mode;

function chordName(chord, shift) {
  if (!chord.name || chord.quality === 'unknown' || /^N\.?C\.?$/.test(chord.name)) return '—';
  return NOTES[(chord.root + shift + 120) % 12] + (QUALITY[chord.quality] ?? '');
}

function render() {
  const r = S.result;
  if (!r) return;
  el.songName.textContent = S.file ? S.file.name : '';
  el.songPart.textContent = S.dur > S.len + 1 ? fmt(S.start) + ' – ' + fmt(S.start + S.len) : t('whole');
  el.songTime.textContent = fmt(S.dur);

  el.keyValue.textContent = keyName(r.key);
  const confidence = r.key.confidence ?? 0;
  if (confidence < 0.8) {
    const relative = r.key.mode === 'minor'
      ? NOTES[(r.key.root + 3) % 12] + ' major'
      : NOTES[(r.key.root + 9) % 12] + ' minor';
    el.keyNote.textContent = t('near');
    const span = document.createElement('span');
    span.dir = 'ltr';
    span.textContent = relative;
    el.keyNote.append(span);
  } else {
    el.keyNote.textContent = '';
  }

  if (r.bpm) {
    el.bpmValue.textContent = String(Math.round(r.bpm));
    el.bpmNote.textContent = (r.bpmConfidence ?? 1) < 0.4 ? t('unsure') : '';
  } else {
    el.bpmValue.textContent = '—';
    el.bpmNote.textContent = t('noTempo');
  }

  el.chordsTitle.textContent = r.chords.length + ' ' + t('chordsCount');
  el.strip.innerHTML = '';
  const total = Math.max(0.001, S.len);
  for (const chord of r.chords) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip' + (chord.quality === 'unknown' ? ' nc' : '');
    chip.dataset.at = String(chord.startSec);
    const name = document.createElement('b');
    name.textContent = chordName(chord, S.shift);
    const time = document.createElement('span');
    time.className = 'ct';
    time.textContent = fmt(S.start + chord.startSec);
    chip.append(name, time);
    chip.style.flexGrow = String(Math.max(0.35, (chord.endSec - chord.startSec) / total));
    chip.addEventListener('click', () => {
      stop();
      seekTo(chord.startSec);
      if (!S.playing) play();
    });
    el.strip.append(chip);
  }
  el.shift.textContent = (S.shift > 0 ? '+' : '') + S.shift;
  el.shiftKey.textContent = keyName(r.key);
  if (S.playing) markPlayhead();
}

function seekTo(offset) {
  const audio = el.audio;
  const target = S.start + offset;
  if (audio.readyState >= 1) audio.currentTime = target;
  el.bar.style.width = ((offset / Math.max(0.001, S.len)) * 100).toFixed(2) + '%';
}

/* ---------- playback ---------- */

function currentOffset() {
  return Math.max(0, Math.min(S.len, el.audio.currentTime - S.start));
}

function markPlayhead() {
  const offset = currentOffset();
  el.bar.style.width = ((offset / Math.max(0.001, S.len)) * 100).toFixed(2) + '%';
  const chips = el.strip.querySelectorAll('.chip');
  let active = null;
  for (const chip of chips) {
    const at = Number(chip.dataset.at);
    if (at <= offset + 0.02) active = chip; else break;
  }
  for (const chip of chips) if (chip !== active) chip.classList.remove('on');
  if (active && !active.classList.contains('on')) {
    active.classList.add('on');
    const left = active.offsetLeft - el.strip.clientWidth / 2 + active.clientWidth / 2;
    el.strip.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
  }
  if (offset >= S.len - 0.05) {
    stop();
    seekTo(0);
  }
}

function setPlayIcon(playing) {
  el.play.innerHTML = playing
    ? '<svg viewBox="0 0 24 24"><rect x="7" y="5" width="3.6" height="14" rx="1"/><rect x="13.4" y="5" width="3.6" height="14" rx="1"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg>';
  el.play.setAttribute('aria-label', playing ? t('pause') : t('play'));
}

async function play() {
  if (!S.result || !S.url) return;
  const audio = el.audio;
  if (audio.currentTime < S.start || audio.currentTime >= S.start + S.len) audio.currentTime = S.start;
  try {
    await audio.play();
    S.playing = true;
    setPlayIcon(true);
  } catch (err) {
    setStatus(t('fail'), 'error');
    console.error('playback failed:', err);
  }
}

function stop() {
  el.audio.pause();
  S.playing = false;
  setPlayIcon(false);
  for (const chip of el.strip.querySelectorAll('.chip.on')) chip.classList.remove('on');
}

/* ---------- chart ---------- */

function chartText() {
  const r = S.result;
  if (!r) return '';
  const barSec = r.bpm ? (60 / r.bpm) * 4 : 0;
  const parts = [];
  let lastBar = -1;
  for (const chord of r.chords) {
    if (barSec) {
      const bar = Math.floor(chord.startSec / barSec);
      if (bar !== lastBar) { parts.push('|'); lastBar = bar; }
    }
    parts.push(chordName(chord, S.shift));
  }
  parts.push('|');
  const head = keyName(r.key) + (r.bpm ? ' · ' + Math.round(r.bpm) + ' BPM' : '');
  return head + '\n' + fmt(S.start) + '–' + fmt(S.start + S.len) + '\n\n' + parts.join(' ');
}

async function copyChart() {
  const text = chartText();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    setStatus(t('copied'), 'ok');
  } catch {
    el.chartText.value = text;
    el.dialog.showModal();
  }
}

/* ---------- events ---------- */

el.lang.addEventListener('click', () => {
  S.lang = S.lang === 'ar' ? 'en' : 'ar';
  applyLanguage();
});

el.pick.addEventListener('click', () => el.file.click());

el.file.addEventListener('change', async () => {
  const file = el.file.files && el.file.files[0];
  if (!file) return;
  stop();
  if (S.url) URL.revokeObjectURL(S.url);
  S.file = file;
  S.result = null;
  S.url = URL.createObjectURL(file);
  el.audio.src = S.url;
  el.songName.textContent = file.name;
  el.songPart.textContent = '';
  el.songTime.textContent = '';
  S.dur = 0;
  el.audio.addEventListener('loadedmetadata', () => {
    S.dur = el.audio.duration || 0;
    el.songTime.textContent = fmt(S.dur);
  }, { once: true });
  const startAt = 0; // first pass reads from the top; "another part" walks forward
  await run(startAt);
  el.file.value = '';
});

el.again.addEventListener('click', async () => {
  if (!S.result || S.busy) return;
  let next = S.start + WINDOW_SEC;
  if (S.dur && next + 8 > S.dur) next = 0;
  await run(next);
});

el.play.addEventListener('click', () => { if (S.playing) stop(); else play(); });

el.copy.addEventListener('click', copyChart);
el.chartClose.addEventListener('click', () => el.dialog.close());
el.chartCopy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(el.chartText.value);
    setStatus(t('copied'), 'ok');
    el.dialog.close();
  } catch {
    el.chartText.select();
  }
});

el.down.addEventListener('click', () => { if (S.shift > -11) { S.shift--; render(); } });
el.up.addEventListener('click', () => { if (S.shift < 11) { S.shift++; render(); } });

el.audio.addEventListener('timeupdate', () => { if (S.playing) markPlayhead(); });
el.audio.addEventListener('ended', () => { stop(); seekTo(0); });

applyLanguage();
setPlayIcon(false);
