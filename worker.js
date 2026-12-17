/* Analysis worker: keeps the page responsive while libsonare reads the audio. */
import { init, isInitialized, analyze } from './analysis.js';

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

self.onmessage = async (event) => {
  const { id, samples, sampleRate } = event.data || {};
  try {
    if (!isInitialized()) await init();
    const result = pack(analyze({ samples, sampleRate }));
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};
