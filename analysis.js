// src/errors.ts
var ErrorCode = {
  Ok: 0,
  FileNotFound: 1,
  InvalidFormat: 2,
  DecodeFailed: 3,
  InvalidParameter: 4,
  OutOfMemory: 5,
  NotSupported: 6,
  InvalidState: 7,
  Cancelled: 8,
  EncodeFailed: 9,
  AbiMismatch: 10,
  /** An operation was attempted on a result its source has since invalidated. */
  StaleResult: 11,
  Unknown: 99
};
var ERROR_CODE_NAMES = new Map(
  Object.keys(ErrorCode).map((name) => [ErrorCode[name], name])
);
var SonareError = class extends Error {
  /**
   * @param code Numeric code; a value outside {@link ErrorCode} reads back as `codeName` `'Unknown'`.
   * @param message Human-readable description.
   * @param options `cause` is passed through to `Error`.
   */
  constructor(code, message, options) {
    super(message);
    if (options !== void 0 && "cause" in options) {
      Object.defineProperty(this, "cause", {
        value: options.cause,
        writable: true,
        configurable: true
      });
    }
    if (options?.reason !== void 0) {
      Object.defineProperty(this, "reason", {
        value: options.reason,
        enumerable: true,
        writable: false,
        configurable: true
      });
    }
    this.name = "SonareError";
    this.code = code;
    this.codeName = ERROR_CODE_NAMES.get(code) ?? "Unknown";
  }
  /**
   * Brand-based `instanceof`: an error that carries the shape narrows here even
   * when it is not literally an instance of this class. That is not a
   * hypothetical — an error posted from the analysis worker arrives as a
   * structured clone with its prototype gone, which a prototype-based
   * `instanceof` would silently miss. Delegates to {@link isSonareError} so the
   * two never disagree.
   */
  static [Symbol.hasInstance](value) {
    return isSonareError(value);
  }
};
function isSonareError(value) {
  return value instanceof Error && value.name === "SonareError" && typeof value.code === "number";
}

// src/internal/entry.ts
var UNPREFIXED = /* @__PURE__ */ Symbol("libsonare.unprefixedMessage");
var FOREIGN = /* @__PURE__ */ Symbol.for("libsonare.foreignError");
function markForeign(error) {
  if (error !== null && (typeof error === "object" || typeof error === "function")) {
    try {
      Object.defineProperty(error, FOREIGN, { value: true, configurable: true });
    } catch {
    }
  }
  return error;
}
function passForeign(callback) {
  if (typeof callback !== "function") {
    return callback;
  }
  const fn = callback;
  return function() {
    try {
      return Reflect.apply(fn, this, arguments);
    } catch (error) {
      throw markForeign(error);
    }
  };
}
function mark(error, text) {
  Object.defineProperty(error, UNPREFIXED, { value: text, configurable: true });
  return error;
}
function setPrefix(error, text, entry) {
  Object.defineProperty(error, "entry", {
    value: entry,
    enumerable: false,
    writable: true,
    configurable: true
  });
  const before = `${error.name}: ${error.message}`;
  const message = `${entry}: ${text}`;
  error.message = message;
  const stack = error.stack;
  if (typeof stack === "string" && stack.startsWith(before)) {
    error.stack = `${error.name}: ${message}${stack.slice(before.length)}`;
  }
}
var REFUSAL = /* @__PURE__ */ Symbol.for("libsonare.refusal");
function attachRefusal(error, refusal) {
  Object.defineProperty(error, REFUSAL, { value: refusal, configurable: true });
  return error;
}
function refusalOf(error) {
  if (error === null || typeof error !== "object") {
    return void 0;
  }
  return error[REFUSAL];
}
function retextRefusal(error, refusal, text, convertedSubjects) {
  const named = error;
  const old = refusalOf(error)?.text ?? "";
  const swap = (message) => message.endsWith(old) ? `${message.slice(0, message.length - old.length)}${text}` : message;
  const before = `${error.name}: ${error.message}`;
  error.message = swap(error.message);
  const stack = error.stack;
  if (typeof stack === "string" && stack.startsWith(before)) {
    error.stack = `${error.name}: ${error.message}${stack.slice(before.length)}`;
  }
  const unprefixed = named[UNPREFIXED];
  if (unprefixed !== void 0) {
    mark(named, swap(unprefixed));
  }
  const previous = refusalOf(error);
  const raw = previous?.raw ?? refusal.raw;
  const hasNewConversions = convertedSubjects?.some((subject) => subject !== null) ?? false;
  const hasPreviousConversions = previous?.convertedSubjects?.some((subject) => subject !== null) ?? false;
  const capturedConversions = raw !== void 0 && (hasNewConversions || hasPreviousConversions) ? refusal.subjects.map(
    (_, index) => convertedSubjects?.[index] ?? previous?.convertedSubjects?.[index] ?? null
  ) : void 0;
  attachRefusal(error, {
    ...refusal,
    ...raw === void 0 ? {} : { raw },
    ...capturedConversions === void 0 ? {} : { convertedSubjects: capturedConversions },
    cEntry: previous?.cEntry ?? null
  });
}
function refuse(text) {
  return mark(new RangeError(text), text);
}
function refuseType(text) {
  return mark(new TypeError(text), text);
}
function refuseUnknownKey(path, allowed, also) {
  const listed = [...new Set(allowed)].sort().join(", ");
  const expected = also === void 0 ? listed : `${listed}, or ${also}`;
  return refuseType(`unknown key ${path} (expected ${expected})`);
}
function assertDeclaredKeys(record, allowed, path) {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      throw refuseUnknownKey(path === "" ? key : `${path}.${key}`, allowed);
    }
  }
}
function invalidState(text) {
  return codedError(ErrorCode.InvalidState, text);
}
function codedError(code, text, options) {
  return mark(new SonareError(code, text, options), text);
}
function nameNativeError(error, entry) {
  if (!(error instanceof Error) || error[FOREIGN]) {
    return error;
  }
  const named = error;
  let text = named[UNPREFIXED];
  if (text === void 0) {
    text = error.message;
    mark(named, text);
  }
  setPrefix(named, text, entry);
  return error;
}
function rename(error, entry) {
  if (error instanceof Error && !error[FOREIGN]) {
    const text = error[UNPREFIXED];
    if (text !== void 0) {
      setPrefix(error, text, entry);
    }
  }
  return error;
}
var renamedPromises = /* @__PURE__ */ new WeakMap();
function renameRejection(result, entry) {
  if (!(result instanceof Promise)) {
    return result;
  }
  let renamed = renamedPromises.get(result);
  if (renamed === void 0) {
    renamed = result.catch((error) => {
      throw rename(error, entry);
    });
    renamedPromises.set(result, renamed);
  }
  return renamed;
}
function withEntry(entry, body) {
  let result;
  const outer = enter(entry);
  try {
    result = body();
  } catch (error) {
    throw rename(error, entry);
  } finally {
    if (outer) {
      outermost = void 0;
    }
  }
  return renameRejection(result, entry);
}
var outermost;
function enter(entry) {
  if (outermost !== void 0) {
    return false;
  }
  outermost = entry;
  return true;
}

// src/lifetime.ts
var symbolCtor = Symbol;
symbolCtor.dispose ?? (symbolCtor.dispose = /* @__PURE__ */ Symbol.for("Symbol.dispose"));
symbolCtor.asyncDispose ?? (symbolCtor.asyncDispose = /* @__PURE__ */ Symbol.for("Symbol.asyncDispose"));

// src/abi.ts
var EXPECTED_ABI_VERSION = 100926216;

// src/internal/module_registry.ts
var BUILD_ID = true ? "68a88dc7281f5275" : "source";
function moduleSlotKey(flavour, buildId = BUILD_ID) {
  return /* @__PURE__ */ Symbol.for(`libsonare.module/${buildId}/${flavour}`);
}
function moduleSlot(flavour, buildId = BUILD_ID) {
  const key = moduleSlotKey(flavour, buildId);
  const realm = globalThis;
  const found = realm[key];
  if (found) {
    return found;
  }
  const slot = { module: null, pending: null, firstOptions: void 0 };
  Object.defineProperty(realm, key, { value: slot, enumerable: false });
  return slot;
}

// src/internal/native_entries.ts
var NATIVE_ENTRIES = {
  "RealtimeEngine.stop": "bindMicrophoneInput",
  _detectKeyCandidates: "detectKeyCandidates",
  _detectKeyWithOptions: "detectKey",
  lufsInterleaved: "lufsMultichannel",
  lufsSeriesInterleaved: "lufsSeriesMultichannel",
  masteringPairAnalyze: "masteringAnalyzePair",
  masteringPairAnalyzeStereo: "masteringAnalyzePair",
  masteringPairProcess: "masteringApplyPairProcessor",
  masteringPairProcessStereo: "masteringApplyPairProcessorStereo",
  masteringProcess: "masteringApplyProcessor",
  masteringProcessStereo: "masteringApplyProcessorStereo",
  masteringStereoAnalyze: "masteringAnalyzeStereo",
  masteringStreamingLoudnessGain: "streamingLoudnessGain",
  masteringStreamingLoudnessGainStereo: "streamingLoudnessGainStereo",
  meteringTruePeakDb: "meteringTruePeakDbtp",
  onsetEnvelope: "onsetStrength"
};

// src/module_state.ts
var boundSlot = null;
var wrapped = null;
function currentSlot() {
  boundSlot ?? (boundSlot = moduleSlot("full"));
  return boundSlot;
}
function bindModuleFlavour(flavour) {
  boundSlot = moduleSlot(flavour);
}
var EMBIND_DELETED_PATTERN = / instance already deleted$|^Cannot pass deleted object as a pointer of type /;
function nativeExceptionPtr(module, error) {
  if (typeof error === "number") {
    return error;
  }
  if (typeof WebAssembly.Exception === "function" && error instanceof WebAssembly.Exception) {
    const helpers = module;
    const tag = helpers.getCppExceptionTag?.();
    if (tag === void 0 || !error.is(tag)) {
      return null;
    }
    return helpers.getCppExceptionThrownObjectFromWebAssemblyException?.(error) ?? null;
  }
  if (error !== null && typeof error === "object") {
    const ptr = error.excPtr;
    if (typeof ptr === "number") {
      return ptr;
    }
  }
  return null;
}
function makeSonareError(raw, thrown) {
  let code = ErrorCode.Unknown;
  let kind;
  let message = `libsonare native exception (${thrown})`;
  let reason;
  let refusal;
  try {
    const info = raw.sonareExceptionInfo?.(thrown);
    if (info) {
      code = info.code ?? code;
      message = info.message || message;
      reason = info.reason;
      kind = info.kind;
      refusal = info.refusal;
    }
  } catch {
  } finally {
    try {
      raw.sonareReleaseException(thrown);
    } catch {
    }
  }
  const error = kind === "TypeError" ? refuseType(message) : kind === "RangeError" ? refuse(message) : codedError(code, message, reason === void 0 ? void 0 : { reason });
  return refusal === void 0 ? error : attachRefusal(error, refusal);
}
function wrapModuleErrors(raw) {
  const cache = /* @__PURE__ */ new Map();
  const objectCache = /* @__PURE__ */ new WeakMap();
  const translate = (error) => {
    const ptr = nativeExceptionPtr(raw, error);
    if (ptr !== null) {
      return makeSonareError(raw, ptr);
    }
    if (error instanceof Error && EMBIND_DELETED_PATTERN.test(error.message)) {
      return codedError(ErrorCode.InvalidState, error.message, { reason: "releasedHandle" });
    }
    return error;
  };
  const convert = (error, key) => {
    throw nameNativeError(translate(error), NATIVE_ENTRIES[key] ?? key);
  };
  const foreignArgs = (args) => {
    for (let i = 0; i < args.length; i++) {
      if (typeof args[i] === "function") {
        return Array.from(args, passForeign);
      }
    }
    return args;
  };
  const keyOf = (owner, prop) => owner ? `${owner}.${String(prop)}` : String(prop);
  const wrapNativeObject = (value) => {
    if (value === null || typeof value !== "object") {
      return value;
    }
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Promise) {
      return value;
    }
    const proto = Object.getPrototypeOf(value);
    if (Array.isArray(value) || proto === Object.prototype || proto === null) {
      return value;
    }
    const objectValue = value;
    const cached = objectCache.get(objectValue);
    if (cached) {
      return cached;
    }
    const methodCache = /* @__PURE__ */ new Map();
    const owner = proto?.constructor?.name;
    const wrapped2 = new Proxy(objectValue, {
      get(target, prop, receiver) {
        const member = Reflect.get(target, prop, receiver);
        if (typeof member !== "function") {
          return member;
        }
        const cachedMethod = methodCache.get(prop);
        if (cachedMethod) {
          return cachedMethod;
        }
        const method = member;
        const key = keyOf(owner, prop);
        const wrappedMethod = function() {
          try {
            return wrapNativeObject(Reflect.apply(method, target, foreignArgs(arguments)));
          } catch (error) {
            return convert(error, key);
          }
        };
        methodCache.set(prop, wrappedMethod);
        return wrappedMethod;
      }
    });
    objectCache.set(objectValue, wrapped2);
    return wrapped2;
  };
  const wrapFunction = (value, name) => {
    const fnCache = /* @__PURE__ */ new Map();
    return new Proxy(value, {
      get(target, prop, receiver) {
        const member = Reflect.get(target, prop, receiver);
        if (typeof member !== "function") {
          return member;
        }
        const cachedMember = fnCache.get(prop);
        if (cachedMember) {
          return cachedMember;
        }
        const fn = member;
        const key = keyOf(name, prop);
        const wrappedMember = function() {
          try {
            return wrapNativeObject(Reflect.apply(fn, target, foreignArgs(arguments)));
          } catch (error) {
            return convert(error, key);
          }
        };
        fnCache.set(prop, wrappedMember);
        return wrappedMember;
      },
      apply(t, thisArg, args) {
        try {
          return wrapNativeObject(Reflect.apply(t, thisArg, foreignArgs(args)));
        } catch (error) {
          return convert(error, name);
        }
      },
      construct(t, args, newTarget) {
        try {
          return wrapNativeObject(
            Reflect.construct(t, foreignArgs(args), newTarget)
          );
        } catch (error) {
          return convert(error, name);
        }
      }
    });
  };
  return new Proxy(raw, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") {
        return value;
      }
      const cached = cache.get(prop);
      if (cached) {
        return cached;
      }
      const wrapped2 = wrapFunction(value, String(prop));
      cache.set(prop, wrapped2);
      return wrapped2;
    }
  });
}
function notInitializedError() {
  return invalidState("Module not initialized. Call init() first.");
}
function hexAbi(version2) {
  return `0x${(version2 >>> 0).toString(16).padStart(8, "0")}`;
}
function assertAbiCompatible(created) {
  const actual = typeof created.abiVersion === "function" ? created.abiVersion() : void 0;
  if (actual === EXPECTED_ABI_VERSION) {
    return;
  }
  throw codedError(
    ErrorCode.AbiMismatch,
    `libsonare ABI mismatch: wasm module reports ${actual === void 0 ? "no ABI version" : hexAbi(actual)}, this package expects ${hexAbi(EXPECTED_ABI_VERSION)}. The JS glue and the .wasm binary come from different builds; check the wasmBinary, locateFile and moduleFactory options and any cached copy of sonare.wasm.`
  );
}
function assertSameInitOptions(first, next) {
  if (next === void 0) {
    return;
  }
  const a = first ?? {};
  const b = next;
  const keys = /* @__PURE__ */ new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (a[key] !== b[key]) {
      throw invalidState(
        `init() options differ from the first call (${key}); options apply on the first call only.`
      );
    }
  }
}
function initModule(flavour, options, defaultFactory) {
  const slot = moduleSlot(flavour);
  if (slot.module || slot.pending) {
    assertSameInitOptions(slot.firstOptions, options);
    return slot.pending ?? Promise.resolve();
  }
  slot.firstOptions = options && { ...options };
  slot.pending = (async () => {
    try {
      const createModule = options?.moduleFactory ?? await defaultFactory();
      const created = await createModule(options);
      assertAbiCompatible(created);
      slot.module = created;
    } catch (error) {
      slot.pending = null;
      slot.firstOptions = void 0;
      throw error;
    }
  })();
  return slot.pending;
}
function loadedModule(flavour) {
  return moduleSlot(flavour).module;
}
function getSonareModule() {
  const raw = currentSlot().module;
  if (!raw) {
    throw notInitializedError();
  }
  if (wrapped?.raw !== raw) {
    wrapped = { raw, module: wrapModuleErrors(raw) };
  }
  return wrapped.module;
}

// src/internal/list_budget.ts
var WASM_LIST_BUDGET = 64 * 1024 * 1024;
function requireListBudget(list, subject) {
  const length = list.length;
  if (!Number.isSafeInteger(length) || length < 0) {
    throw refuse(`${subject} length must be an integer in [0, ${Number.MAX_SAFE_INTEGER}]`);
  }
  if (length > WASM_LIST_BUDGET) {
    throw refuse(`${subject} exceeds the input length budget`);
  }
  return length;
}

// src/internal/value_guards.ts
function isAbsent(value) {
  return value === void 0 || value === null;
}
function isNonArrayObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isPlainRecord(value) {
  return isNonArrayObject(value) && !ArrayBuffer.isView(value);
}

// src/internal/default_refusal.ts
var OMIT_FOR_POSITIVE_DEFAULT = "must be greater than 0; omit it for the default";

// src/internal/numeric_domains.ts
var AUDIO_SAMPLE_RATE_DOMAIN = [8e3, 384e3];

// src/request_keys.ts
var keysOf = () => (keys) => keys;
var AlignTakeToReferenceRequestKeys = keysOf()([
  "reference",
  "take",
  "sampleRate",
  "takeSampleRate",
  "hopLength",
  "binsPerOctave"
]);
var AmplitudeToDbRequestKeys = keysOf()(["values", "ref", "amin", "topDb"]);
var PowerToDbRequestKeys = keysOf()(["values", "ref", "amin", "topDb"]);
var DbToPowerRequestKeys = keysOf()(["values", "ref"]);
var DbToAmplitudeRequestKeys = keysOf()(["values", "ref"]);
var PreemphasisRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "coef",
  "zi"
]);
var DeemphasisRequestKeys = keysOf()(["samples", "sampleRate", "coef", "zi"]);
var TrimSilenceRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "topDb",
  "frameLength",
  "hopLength"
]);
var SplitSilenceRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "topDb",
  "frameLength",
  "hopLength"
]);
var SplitSilenceCommonWithReportRequestKeys = keysOf()([
  "signals",
  "topDb",
  "frameLength",
  "hopLength"
]);
var StftRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength",
  "db",
  "phase"
]);
var IstftRequestKeys = keysOf()([
  "magnitude",
  "phase",
  "nFft",
  "hopLength",
  "lengthSamples"
]);
var ReadAudioTagsRequestKeys = keysOf()(["data"]);
var EncodeAudioRequestKeys = keysOf()([
  "channels",
  "sampleRate",
  "format",
  "tags",
  "bitDepth",
  "quality"
]);
var ChromaRequestKeys = keysOf()(["samples", "sampleRate", "nFft", "hopLength"]);
var ChromaCensRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "hopLength",
  "nChroma",
  "binsPerOctave"
]);
var ChromaCqtRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "hopLength",
  "nChroma",
  "binsPerOctave"
]);
var BassChromaRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "hopLength",
  "nChroma"
]);
var SpectralCentroidRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength"
]);
var SpectralFlatnessRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength"
]);
var RmsEnergyRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "frameLength",
  "hopLength"
]);
var DetectBpmRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "bpmMin",
  "bpmMax"
]);
var DetectBeatsRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "bpmMin",
  "bpmMax"
]);
var DetectDownbeatsRequestKeys = keysOf()(["samples", "sampleRate"]);
var MomentaryLufsRequestKeys = keysOf()(["samples", "sampleRate"]);
var ShortTermLufsRequestKeys = keysOf()(["samples", "sampleRate"]);
var OnsetStrengthRequestKeys = keysOf()([
  "nFft",
  "hopLength",
  "nMels",
  "samples",
  "sampleRate"
]);
var PseudoCqtRequestKeys = keysOf()([
  "hopLength",
  "fminHz",
  "nBins",
  "binsPerOctave",
  "samples",
  "sampleRate",
  "filterScale"
]);
var HybridCqtRequestKeys = keysOf()([
  "hopLength",
  "fminHz",
  "nBins",
  "binsPerOctave",
  "samples",
  "sampleRate",
  "filterScale"
]);
var AnalyzeRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength",
  "bpmMin",
  "bpmMax",
  "startBpm",
  "useTriadsOnly",
  "useHpss",
  "chromaHighPassHz",
  "useBassWeighted",
  "chromaHopMultiplier",
  "useChordHmm",
  "useChordKeyContext",
  "chordHmmBeamWidth",
  "detectChordInversions",
  "adaptiveTempo",
  "tempoUpdateIntervalBeats",
  "computeTempoCurve",
  "meterCandidateNumerators",
  "meterDenominator",
  "tuningCents",
  "onProgress",
  "cancel"
]);
var AnalyzeBpmRequestKeys = keysOf()([
  "bpmMin",
  "bpmMax",
  "nFft",
  "hopLength",
  "maxCandidates",
  "samples",
  "sampleRate"
]);
var AnalyzeDynamicsRequestKeys = keysOf()([
  "windowSec",
  "hopLength",
  "compressionThresholdDb",
  "samples",
  "sampleRate"
]);
var AnalyzeImpulseResponseRequestKeys = keysOf()([
  "nOctaveBands",
  "minDecayDb",
  "samples",
  "sampleRate"
]);
var AnalyzeMelodyRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "frameLength",
  "hopLength",
  "threshold",
  "usePyin",
  "center",
  "f0MinHz",
  "f0MaxHz"
]);
var AnalyzePolyphonicRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength",
  "winLength",
  "centRefHz",
  "centsPerBin",
  "centMaxHz",
  "tonality",
  "salienceHarmonics",
  "f0MinHz",
  "f0MaxHz",
  "salienceAlphaHz",
  "salienceBetaHz",
  "salienceInharmonicity",
  "maxPolyphony",
  "minFramePeakRatio",
  "minSeparationCents",
  "subtractionFactor",
  "maxJumpCents",
  "minRidgePeakRatio",
  "minRidgeDurationMs",
  "reattackRatio",
  "maskHarmonics",
  "claimLobes",
  "inharmonicity",
  "estimateInharmonicity",
  "inharmonicityMinPartials",
  "inharmonicityMaxResidualBins",
  "inharmonicityMaxStretch",
  "windowFrames",
  "minPartialSeparation",
  "maxFitResidual",
  "maxWeightModulus",
  "maxRefineHz",
  "f0ToleranceCents",
  "segmentationThresholdCents",
  "minNoteMs",
  "referenceHz"
]);
var AnalyzeRhythmRequestKeys = keysOf()([
  "bpmMin",
  "bpmMax",
  "startBpm",
  "nFft",
  "hopLength",
  "samples",
  "sampleRate"
]);
var AnalyzeSectionsRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength",
  "minSectionSec",
  "threshold"
]);
var AnalyzeTimbreRequestKeys = keysOf()([
  "nFft",
  "hopLength",
  "nMels",
  "nMfcc",
  "windowSec",
  "samples",
  "sampleRate"
]);
var AssignNoteTargetsRequestKeys = keysOf()([
  "notes",
  "sampleRate",
  "targets",
  "unmatchedPolicy",
  "minOverlapRatio",
  "maxCorrectionSemitones"
]);
var AutoTuneRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "key",
  "retuneAmount",
  "retuneSpeedMs",
  "vibratoThresholdCents",
  "maxCorrectionSemitones",
  "scaleReferenceMidi"
]);
var AutoTuneKeyKeys = keysOf()(["root", "mode"]);
var ChirpRequestKeys = keysOf()([
  "fminHz",
  "fmaxHz",
  "sampleRate",
  "durationSec",
  "linear"
]);
var ChordFunctionalAnalysisRequestKeys = keysOf()([
  "keyRoot",
  "keyMode",
  "minDurationSec",
  "smoothingWindowSec",
  "threshold",
  "useTriadsOnly",
  "nFft",
  "hopLength",
  "useBeatSync",
  "useHmm",
  "hmmBeamWidth",
  "useKeyContext",
  "detectInversions",
  "chromaMethod",
  "tuningCents",
  "samples",
  "sampleRate"
]);
var ChordFunctionsRequestKeys = keysOf()([
  "chords",
  "key"
]);
var ClicksRequestKeys = keysOf()([
  "times",
  "sampleRate",
  "length",
  "frequencyHz",
  "clickDurationSec"
]);
var CqtRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "hopLength",
  "fminHz",
  "nBins",
  "binsPerOctave",
  "filterScale"
]);
var CqtToAudioRequestKeys = keysOf()([
  "magnitude",
  "sampleRate",
  "hopLength",
  "fminHz",
  "binsPerOctave",
  "nIter"
]);
var VocalCreateRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "outputLengthSamples",
  "edgeFadeMs",
  "vibratoCutoffHz",
  "segmentationThresholdCents",
  "minNoteMs",
  "frameLengthSamples",
  "hopLengthSamples",
  "fminHz",
  "fmaxHz",
  "yinThreshold",
  "voicedThreshold",
  "centered",
  "referenceHz",
  "limits",
  "analysis"
]);
var VocalSessionLimitsKeys = keysOf()([
  "maxHistoryBytes",
  "maxCacheBytes",
  "maxUndoDepth",
  "maxRenderJobs"
]);
var VocalAnalysisInputKeys = keysOf()([
  "frameOriginSample",
  "samplesPerFrame",
  "frameLengthSamples",
  "f0Hz",
  "voiced",
  "algorithmId",
  "algorithmVersion",
  "fminHz",
  "fmaxHz",
  "yinThreshold",
  "voicedThreshold",
  "centered",
  "segmentationThresholdCents",
  "minNoteMs",
  "referenceHz"
]);
var CyclicTempogramRequestKeys = keysOf()([
  "onsetEnvelope",
  "sampleRate",
  "hopLength",
  "winLength",
  "bpmMin",
  "nBins"
]);
var DecomposeRequestKeys = keysOf()([
  "s",
  "nComponents",
  "nIter",
  "beta",
  "init"
]);
var DecomposeNotePitchRequestKeys = keysOf()([
  "f0Hz",
  "voiced",
  "frameRate",
  "medianHz",
  "vibratoCutoffHz"
]);
var DecomposeStemsRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nComponents",
  "nFft",
  "hopLength",
  "nIter",
  "beta",
  "init",
  "maskPower"
]);
var DecomposeStemsLinkedRequestKeys = keysOf()([
  "channels",
  "sampleRate",
  "nComponents",
  "nFft",
  "hopLength",
  "nIter",
  "beta",
  "init",
  "maskPower"
]);
var DetectAcousticRequestKeys = keysOf()([
  "nOctaveBands",
  "nThirdOctaveSubbands",
  "minDecayDb",
  "noiseFloorMarginDb",
  "samples",
  "sampleRate"
]);
var DetectBoundariesRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength",
  "kernelSize",
  "threshold",
  "absoluteThreshold",
  "nMfcc",
  "nChroma",
  "peakDistanceSec",
  "referenceWindowSec",
  "useMfcc",
  "useChroma"
]);
var DetectChordsRequestKeys = keysOf()([
  "minDurationSec",
  "smoothingWindowSec",
  "threshold",
  "useTriadsOnly",
  "nFft",
  "hopLength",
  "useBeatSync",
  "useHmm",
  "hmmBeamWidth",
  "useKeyContext",
  "keyRoot",
  "keyMode",
  "detectInversions",
  "chromaMethod",
  "tuningCents",
  "samples",
  "sampleRate"
]);
var DetectKeyRequestKeys = keysOf()([
  "tuningCents",
  "nFft",
  "hopLength",
  "useHpss",
  "loudnessWeighted",
  "modes",
  "profile",
  "genreHint",
  "samples",
  "sampleRate",
  "chromaHighPassHz"
]);
var DetectKeyCandidatesRequestKeys = keysOf()([
  "tuningCents",
  "nFft",
  "hopLength",
  "useHpss",
  "loudnessWeighted",
  "modes",
  "profile",
  "genreHint",
  "samples",
  "sampleRate",
  "chromaHighPassHz"
]);
var DetectOnsetsRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength",
  "threshold",
  "preMax",
  "postMax",
  "preAvg",
  "postAvg",
  "delta",
  "wait",
  "backtrack",
  "backtrackRange"
]);
var Ebur128LoudnessRangeLuRequestKeys = keysOf()([
  "samples",
  "sampleRate"
]);
var EstimateMeterRequestKeys = keysOf()([
  "observations",
  "candidateNumerators",
  "denominator",
  "downbeatWeight",
  "measureWeight",
  "subdivisionWeight",
  "compoundSubdivisionThreshold"
]);
var EstimateRoomRequestKeys = keysOf()([
  "aspectHintLw",
  "aspectHintLh",
  "referenceAbsorption",
  "preferEyring",
  "nOctaveBands",
  "mode",
  "minDecayDb",
  "noiseFloorMarginDb",
  "samples",
  "sampleRate"
]);
var EstimateTuningRequestKeys = keysOf()([
  "resolution",
  "binsPerOctave",
  "samples",
  "sampleRate",
  "nFft",
  "hopLength"
]);
var ExtractNotesRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "f0Hz",
  "frameRate",
  "voiced",
  "voicedProb",
  "segmentationThresholdCents",
  "minNoteMs",
  "referenceHz",
  "voicedThreshold"
]);
var ExtractPercussiveEventsRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "onsetWait",
  "onsetDelta",
  "maxEventMs",
  "minPercussiveRatio",
  "nFft",
  "hopLength",
  "hpssKernelHarmonic",
  "hpssKernelPercussive"
]);
var FixFramesRequestKeys = keysOf()(["frames", "xMin", "xMax", "pad"]);
var FixLengthRequestKeys = keysOf()(["values", "targetSize", "padValue"]);
var FourierTempogramRequestKeys = keysOf()([
  "onsetEnvelope",
  "sampleRate",
  "hopLength",
  "winLength",
  "center"
]);
var FrameSignalRequestKeys = keysOf()([
  "samples",
  "frameLength",
  "hopLength",
  "sampleRate"
]);
var GriffinLimRequestKeys = keysOf()([
  "magnitude",
  "sampleRate",
  "nFft",
  "hopLength",
  "nIter",
  "momentum"
]);
var HarmonicRequestKeys = keysOf()(["samples", "sampleRate"]);
var HpssRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "kernelHarmonic",
  "kernelPercussive",
  "nFft",
  "hopLength",
  "hardMask",
  "withResidual"
]);
var LufsRequestKeys = keysOf()(["samples", "sampleRate"]);
var LufsMultichannelRequestKeys = keysOf()(["channels", "sampleRate"]);
var LufsSeriesMultichannelRequestKeys = keysOf()([
  "channels",
  "sampleRate"
]);
var MasterAudioRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "preset",
  "overrides",
  "onProgress",
  "cancel"
]);
var MasterAudioStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "preset",
  "overrides",
  "onProgress",
  "cancel"
]);
var MasteringNormalizeLoudnessRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "targetLufs",
  "ceilingDbtp",
  "truePeakOversample",
  "releaseMs",
  "applyGainAtInputRate"
]);
var MasteringAbMatchLoudnessRequestKeys = keysOf()([
  "source",
  "reference",
  "sampleRate",
  "referenceSampleRate"
]);
var MasteringAbMatchLoudnessStereoRequestKeys = keysOf()([
  "sourceLeft",
  "sourceRight",
  "referenceLeft",
  "referenceRight",
  "sampleRate",
  "referenceSampleRate"
]);
var MasteringAssistantSuggestRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "targetLufs",
  "ceilingDbtp",
  "enableRepair",
  "preferStreamingSafe",
  "speechMonoAmount",
  "targetPlatform",
  "preset"
]);
var MasteringAssistantSuggestStereoRequestKeys = keysOf()(
  [
    "left",
    "right",
    "sampleRate",
    "targetLufs",
    "ceilingDbtp",
    "enableRepair",
    "preferStreamingSafe",
    "speechMonoAmount",
    "targetPlatform",
    "preset"
  ]
);
var MasteringAudioProfileRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength",
  "truePeakOversample",
  "detectDefects"
]);
var MasteringAudioProfileStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "nFft",
  "hopLength",
  "truePeakOversample",
  "detectDefects"
]);
var MasteringDynamicsCompressorRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "thresholdDb",
  "ratio",
  "attackMs",
  "releaseMs",
  "kneeDb",
  "makeupGainDb",
  "autoMakeup",
  "detector",
  "sidechainHighPassHz",
  "pdrTimeMs",
  "pdrReleaseScale"
]);
var MasteringDynamicsGateRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "thresholdDb",
  "attackMs",
  "releaseMs",
  "rangeDb",
  "holdMs",
  "closeThresholdDb",
  "keyHighPassHz"
]);
var MasteringDynamicsTransientShaperRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "attackGainDb",
  "sustainGainDb",
  "fastAttackMs",
  "fastReleaseMs",
  "slowAttackMs",
  "slowReleaseMs",
  "sensitivity",
  "maxGainDb",
  "gainSmoothingMs",
  "lookaheadMs"
]);
var MasteringAnalyzePairRequestKeys = keysOf()([
  "analysis",
  "source",
  "reference",
  "sampleRate",
  "referenceSampleRate",
  "params"
]);
var MasteringApplyPairProcessorRequestKeys = keysOf()([
  "processor",
  "source",
  "reference",
  "sampleRate",
  "referenceSampleRate",
  "params"
]);
var MasteringApplyPairProcessorStereoRequestKeys = keysOf()([
  "processor",
  "sourceLeft",
  "sourceRight",
  "referenceLeft",
  "referenceRight",
  "sampleRate",
  "referenceSampleRate",
  "params"
]);
var MasteringApplyProcessorRequestKeys = keysOf()([
  "processor",
  "samples",
  "sampleRate",
  "params"
]);
var MasteringApplyProcessorStereoRequestKeys = keysOf()([
  "processor",
  "left",
  "right",
  "sampleRate",
  "params"
]);
var MasteringRepairAnalyzeRequestKeys = keysOf()([
  "channels",
  "sampleRate",
  "preferStreamingSafe"
]);
var MasteringRepairApplyRequestKeys = keysOf()([
  "channels",
  "sampleRate",
  "stages",
  "onProgress",
  "cancel"
]);
var MasteringRepairDeclickRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "threshold",
  "neighborRatio",
  "maxClickSamples",
  "lpcOrder",
  "residualRatio"
]);
var MasteringRepairDeclickStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "threshold",
  "neighborRatio",
  "maxClickSamples",
  "lpcOrder",
  "residualRatio"
]);
var MasteringRepairDeclipRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "clipThresholdDb",
  "lpcOrder",
  "iterations"
]);
var MasteringRepairDeclipStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "clipThresholdDb",
  "lpcOrder",
  "iterations",
  "linkChannels"
]);
var MasteringRepairDecrackleRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "threshold",
  "mode",
  "levels"
]);
var MasteringRepairDecrackleStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "threshold",
  "mode",
  "levels"
]);
var MasteringRepairDehumRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "fundamentalHz",
  "harmonics",
  "q",
  "adaptive",
  "searchRangeHz",
  "adaptation",
  "frameSize",
  "pllBandwidth",
  "mode"
]);
var MasteringRepairDehumStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "fundamentalHz",
  "harmonics",
  "q",
  "adaptive",
  "searchRangeHz",
  "adaptation",
  "frameSize",
  "pllBandwidth",
  "mode"
]);
var MasteringRepairDenoiseClassicalRequestKeys = keysOf()(
  [
    "samples",
    "sampleRate",
    "mode",
    "noiseEstimator",
    "nFft",
    "hopLength",
    "ddAlpha",
    "reductionDb",
    "overSubtraction",
    "spectralFloor",
    "noiseEstimationQuantile",
    "speechPresenceGain",
    "gainSmoothing"
  ]
);
var MasteringRepairDenoiseClassicalLinkedRequestKeys = keysOf()([
  "channels",
  "sampleRate",
  "mode",
  "noiseEstimator",
  "nFft",
  "hopLength",
  "ddAlpha",
  "reductionDb",
  "overSubtraction",
  "spectralFloor",
  "noiseEstimationQuantile",
  "speechPresenceGain",
  "gainSmoothing"
]);
var MasteringRepairDenoiseClassicalStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "mode",
  "noiseEstimator",
  "nFft",
  "hopLength",
  "ddAlpha",
  "reductionDb",
  "overSubtraction",
  "spectralFloor",
  "noiseEstimationQuantile",
  "speechPresenceGain",
  "gainSmoothing"
]);
var MasteringRepairDereverbClassicalRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "threshold",
  "attenuation",
  "nFft",
  "hopLength",
  "t60Sec",
  "lateDelayMs",
  "overSubtraction",
  "spectralFloor",
  "wpeEnabled",
  "wpeIterations",
  "wpeTaps",
  "wpeStrength"
]);
var MasteringRepairDereverbClassicalLinkedRequestKeys = keysOf()([
  "channels",
  "sampleRate",
  "threshold",
  "attenuation",
  "nFft",
  "hopLength",
  "t60Sec",
  "lateDelayMs",
  "overSubtraction",
  "spectralFloor",
  "wpeEnabled",
  "wpeIterations",
  "wpeTaps",
  "wpeStrength"
]);
var MasteringRepairDereverbClassicalStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "threshold",
  "attenuation",
  "nFft",
  "hopLength",
  "t60Sec",
  "lateDelayMs",
  "overSubtraction",
  "spectralFloor",
  "wpeEnabled",
  "wpeIterations",
  "wpeTaps",
  "wpeStrength"
]);
var MasteringRepairDetectClicksRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "threshold",
  "neighborRatio",
  "maxClickSamples",
  "lpcOrder",
  "residualRatio"
]);
var MasteringRepairDetectClippingRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "clipThresholdDb",
  "lpcOrder",
  "iterations"
]);
var MasteringRepairDetectCrackleRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "threshold",
  "mode",
  "levels"
]);
var MasteringRepairDetectHumRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "fundamentalHz",
  "harmonics",
  "q",
  "adaptive",
  "searchRangeHz",
  "adaptation",
  "frameSize",
  "pllBandwidth",
  "mode"
]);
var MasteringRepairDetectNoiseFloorRequestKeys = keysOf()(
  [
    "samples",
    "sampleRate",
    "mode",
    "noiseEstimator",
    "nFft",
    "hopLength",
    "ddAlpha",
    "reductionDb",
    "overSubtraction",
    "spectralFloor",
    "noiseEstimationQuantile",
    "speechPresenceGain",
    "gainSmoothing"
  ]
);
var MasteringRepairDetectReverbRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "threshold",
  "attenuation",
  "nFft",
  "hopLength",
  "t60Sec",
  "lateDelayMs",
  "overSubtraction",
  "spectralFloor",
  "wpeEnabled",
  "wpeIterations",
  "wpeTaps",
  "wpeStrength"
]);
var MasteringRepairDetectTrimRangeRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "thresholdDb",
  "paddingSamples",
  "paddingSec",
  "mode",
  "gateLufs",
  "windowMs"
]);
var MasteringRepairDetectTrimRangeStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "thresholdDb",
  "paddingSamples",
  "paddingSec",
  "mode",
  "gateLufs",
  "windowMs"
]);
var MasteringRepairTrimSilenceRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "thresholdDb",
  "paddingSamples",
  "paddingSec",
  "mode",
  "gateLufs",
  "windowMs"
]);
var MasteringRepairTrimSilenceStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "thresholdDb",
  "paddingSamples",
  "paddingSec",
  "mode",
  "gateLufs",
  "windowMs"
]);
var MasteringAnalyzeStereoRequestKeys = keysOf()([
  "analysis",
  "left",
  "right",
  "sampleRate",
  "params"
]);
var MasteringInsertParamInfoRequestKeys = keysOf()([
  "insert",
  "sampleRate"
]);
var MasteringInsertTimingRequestKeys = keysOf()([
  "insert",
  "params",
  "sampleRate"
]);
var MasteringStreamingPreviewRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "platforms"
]);
var MasteringStreamingPreviewStereoRequestKeys = keysOf()(
  ["left", "right", "sampleRate", "platforms"]
);
var MelToStftRequestKeys = keysOf()([
  "power",
  "sampleRate",
  "nFft",
  "fminHz",
  "fmaxHz",
  "htk"
]);
var MelToAudioRequestKeys = keysOf()([
  "power",
  "sampleRate",
  "nFft",
  "hopLength",
  "fminHz",
  "fmaxHz",
  "htk",
  "nIter"
]);
var MfccToMelRequestKeys = keysOf()(["coefficients", "nMels", "lifter"]);
var MfccToAudioRequestKeys = keysOf()([
  "coefficients",
  "nMels",
  "lifter",
  "sampleRate",
  "nFft",
  "hopLength",
  "fminHz",
  "fmaxHz",
  "htk",
  "nIter"
]);
var MasteringRepairDereverbConfigForRoomRequestKeys = keysOf()([
  "estimate",
  "threshold",
  "attenuation",
  "nFft",
  "hopLength",
  "t60Sec",
  "lateDelayMs",
  "overSubtraction",
  "spectralFloor",
  "wpeEnabled",
  "wpeIterations",
  "wpeTaps",
  "wpeStrength"
]);
var MasteringRepairNoiseBandBinsRequestKeys = keysOf()([
  "nFft",
  "sampleRate"
]);
var MelDeltaRequestKeys = keysOf()(["features", "width"]);
var BindWebMidiRequestKeys = keysOf()([
  "destinationId",
  "group",
  "inputIds",
  "sysex",
  "software",
  "ccBindings",
  "timestampToOffsetInBlockSamples",
  "context",
  "scheduleAheadSec",
  "onInputsChanged",
  "filter"
]);
var WebMidiEventContextTimeRequestKeys = keysOf()([
  "scheduleAheadSec"
]);
var MelFilterbankRequestKeys = keysOf()([
  "sampleRate",
  "nFft",
  "nMels",
  "fminHz",
  "fmaxHz",
  "htk",
  "norm"
]);
var MelFrequenciesRequestKeys = keysOf()([
  "nMels",
  "fminHz",
  "fmaxHz",
  "htk"
]);
var MelSpectrogramRequestKeys = keysOf()([
  "nMels",
  "fminHz",
  "fmaxHz",
  "htk",
  "samples",
  "sampleRate",
  "nFft",
  "hopLength"
]);
var MergeNotesRequestKeys = keysOf()([
  "first",
  "last",
  "samples",
  "sampleRate",
  "f0Hz",
  "frameRate",
  "voiced",
  "voicedProb",
  "notes",
  "segmentationThresholdCents",
  "minNoteMs",
  "referenceHz",
  "voicedThreshold"
]);
var MeteringPeakDbRequestKeys = keysOf()(["samples", "sampleRate"]);
var MeteringRmsDbRequestKeys = keysOf()(["samples", "sampleRate"]);
var MeteringCrestFactorDbRequestKeys = keysOf()([
  "samples",
  "sampleRate"
]);
var MeteringDcOffsetRequestKeys = keysOf()(["samples", "sampleRate"]);
var MeteringCrestFactorDbStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate"
]);
var MeteringStereoCorrelationRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate"
]);
var MeteringStereoWidthRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate"
]);
var MeteringDetectClippingRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "thresholdDb",
  "minRegionSamples"
]);
var MeteringDynamicRangeRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "windowSec",
  "hopSec",
  "lowPercentile",
  "highPercentile"
]);
var MeteringVectorscopeRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "maxPoints"
]);
var MeteringPhaseScopeRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "maxPoints"
]);
var MeteringSilenceRatioRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "thresholdDb",
  "frameLength",
  "hopLength"
]);
var MeteringSpectrumRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "applyOctaveSmoothing",
  "octaveFraction",
  "dbRef",
  "dbAmin"
]);
var MeteringSpectrumFrameRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "startSample",
  "nFft",
  "applyOctaveSmoothing",
  "octaveFraction",
  "dbRef",
  "dbAmin"
]);
var MeteringTruePeakDbtpRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "oversampleFactor"
]);
var MfccRequestKeys = keysOf()([
  "nMfcc",
  "lifter",
  "nMels",
  "fminHz",
  "fmaxHz",
  "htk",
  "samples",
  "sampleRate",
  "nFft",
  "hopLength"
]);
var MixStereoRequestKeys = keysOf()(["strips", "sampleRate"]);
var NnFilterRequestKeys = keysOf()(["s", "aggregate", "k", "width"]);
var NnlsChromaRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "enableStftBlend",
  "stftBlendWeight",
  "stftBlendNFft",
  "hopLength"
]);
var NormalizeRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "targetDb",
  "mode"
]);
var NormalizeStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "targetDb",
  "mode"
]);
var NoteMoveRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "onsetSample",
  "onsetSec",
  "offsetSample",
  "offsetSec",
  "targetOnsetSample",
  "targetOnsetSec"
]);
var NoteSegmentsRequestKeys = keysOf()([
  "f0Hz",
  "voicedProb",
  "voiced",
  "frameRate",
  "segmentationThresholdCents",
  "minNoteMs",
  "referenceHz",
  "voicedThreshold"
]);
var NoteStretchRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "onsetSample",
  "onsetSec",
  "offsetSample",
  "offsetSec",
  "stretchRatio"
]);
var NoteTargetsFromSmfRequestKeys = keysOf()(["data", "trackIndex"]);
var OnsetBacktrackRequestKeys = keysOf()(["events", "energy"]);
var OnsetStrengthMultiRequestKeys = keysOf()([
  "nBands",
  "samples",
  "sampleRate",
  "nFft",
  "hopLength",
  "nMels"
]);
var PadCenterRequestKeys = keysOf()(["values", "targetSize", "padValue"]);
var PcenRequestKeys = keysOf()([
  "values",
  "sampleRate",
  "hopLength",
  "timeConstant",
  "gain",
  "bias",
  "power",
  "eps"
]);
var PeakPickRequestKeys = keysOf()([
  "values",
  "preMax",
  "postMax",
  "preAvg",
  "postAvg",
  "delta",
  "wait"
]);
var PercussiveRequestKeys = keysOf()(["samples", "sampleRate"]);
var PhaseVocoderRequestKeys = keysOf()([
  "speedRatio",
  "samples",
  "sampleRate",
  "nFft",
  "hopLength"
]);
var PiptrackRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength",
  "fminHz",
  "fmaxHz",
  "threshold"
]);
var PitchCorrectTimevaryingRequestKeys = keysOf()([
  "samples",
  "f0Hz",
  "sampleRate",
  "hopLength",
  "targetMode",
  "targetMidi",
  "scaleRoot",
  "scaleModeMask",
  "scaleReferenceMidi",
  "retuneAmount",
  "maxCorrectionSemitones",
  "retuneSpeedMs",
  "vibratoThresholdCents",
  "voiced",
  "voicedProb"
]);
var PitchCorrectToMidiRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "currentMidi",
  "targetMidi"
]);
var PitchPyinRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "frameLength",
  "hopLength",
  "threshold",
  "fillNa",
  "f0MinHz",
  "f0MaxHz"
]);
var PitchShiftRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "pitchSemitones",
  "nFft",
  "hopLength"
]);
var PitchTuningRequestKeys = keysOf()([
  "frequencies",
  "resolution",
  "binsPerOctave"
]);
var PitchYinRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "frameLength",
  "hopLength",
  "threshold",
  "f0MinHz",
  "f0MaxHz"
]);
var PlpRequestKeys = keysOf()([
  "onsetEnvelope",
  "sampleRate",
  "hopLength",
  "winLength",
  "bpmMin",
  "bpmMax"
]);
var PolyFeaturesRequestKeys = keysOf()([
  "order",
  "samples",
  "sampleRate",
  "nFft",
  "hopLength"
]);
var ReassignedSpectrogramRequestKeys = keysOf()([
  "refPower",
  "fillNan",
  "samples",
  "sampleRate",
  "nFft",
  "hopLength"
]);
var RemixRequestKeys = keysOf()([
  "samples",
  "intervals",
  "sampleRate",
  "alignZeros"
]);
var RenderNotesRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "notes",
  "fadeMs",
  "f0Hz",
  "voiced",
  "frameRate",
  "vibratoCutoffHz"
]);
var RenderPercussiveEventsRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "events",
  "fadeMs",
  "nFft",
  "hopLength",
  "hpssKernelHarmonic",
  "hpssKernelPercussive"
]);
var RenderPlaybackRequestKeys = keysOf()([
  "samples",
  "numChannels",
  "sampleRate",
  "config",
  "hrtf"
]);
var PlaybackRendererOptionsKeys = keysOf()([
  "config",
  "hrtf",
  "sampleRate",
  "maxBlockSize"
]);
var ClipPageProviderOptionsKeys = keysOf()([
  "numChannels",
  "numSamples",
  "pageFrames"
]);
var PlaybackLoudnessMeterOptionsKeys = keysOf()([
  "numChannels",
  "sampleRate"
]);
var ResampleRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "targetSampleRate"
]);
var VocalRestoreRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "state",
  "limits"
]);
var ZeroCrossingRateRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "frameLength",
  "hopLength"
]);
var RoomGeometryFromEstimateRequestKeys = keysOf()([
  "estimate",
  "source",
  "listener"
]);
var RoomPlacementKeys = keysOf()(["x", "y", "z"]);
var RoomMorphRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "wet",
  "sourceTailSuppression",
  "preferEyring",
  "mixingTimeMs",
  "crossfadeMs",
  "lengthM",
  "widthM",
  "heightM",
  "absorption",
  "bandAbsorption",
  "bandScattering",
  "materialPreset",
  "source",
  "listener",
  "ismOrder",
  "seed",
  "maxSec",
  "airAbsorptionEnabled",
  "airTemperatureC",
  "airHumidityPercent"
]);
var RoomMorphStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "receiverSpacingM",
  "wet",
  "sourceTailSuppression",
  "preferEyring",
  "mixingTimeMs",
  "crossfadeMs",
  "lengthM",
  "widthM",
  "heightM",
  "absorption",
  "bandAbsorption",
  "bandScattering",
  "materialPreset",
  "source",
  "listener",
  "ismOrder",
  "seed",
  "maxSec",
  "airAbsorptionEnabled",
  "airTemperatureC",
  "airHumidityPercent"
]);
var SegmentAgglomerativeRequestKeys = keysOf()([
  "data",
  "k",
  "linkage"
]);
var SegmentCrossSimilarityRequestKeys = keysOf()([
  "x",
  "y",
  "k",
  "metric",
  "mode"
]);
var SegmentLagToRecurrenceRequestKeys = keysOf()(["lag"]);
var SegmentPathEnhanceRequestKeys = keysOf()([
  "recurrence",
  "win",
  "maxRatio",
  "minRatio",
  "nFilters"
]);
var SegmentRecurrenceMatrixRequestKeys = keysOf()([
  "data",
  "k",
  "width",
  "sym",
  "metric",
  "mode"
]);
var SegmentRecurrenceToLagRequestKeys = keysOf()([
  "recurrence",
  "pad"
]);
var SegmentSubsegmentRequestKeys = keysOf()([
  "data",
  "boundaries",
  "nSegments"
]);
var SpectralBandwidthRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength",
  "p"
]);
var SpectralContrastRequestKeys = keysOf()([
  "nBands",
  "fminHz",
  "quantile",
  "samples",
  "sampleRate",
  "nFft",
  "hopLength"
]);
var SpectralEditRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "ops",
  "nFft",
  "hopLength",
  "window",
  "healRadiusFrames"
]);
var SpectralFluxRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "nFft",
  "hopLength",
  "lag"
]);
var SpectralRolloffRequestKeys = keysOf()([
  "rollPercent",
  "samples",
  "sampleRate",
  "nFft",
  "hopLength"
]);
var SplitNoteRequestKeys = keysOf()([
  "index",
  "frame",
  "frameSec",
  "samples",
  "sampleRate",
  "f0Hz",
  "frameRate",
  "voiced",
  "voicedProb",
  "notes",
  "segmentationThresholdCents",
  "minNoteMs",
  "referenceHz",
  "voicedThreshold"
]);
var SplitSilenceCommonRequestKeys = keysOf()([
  "signals",
  "topDb",
  "frameLength",
  "hopLength"
]);
var StreamingLoudnessGainRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "config"
]);
var StreamingLoudnessGainStereoRequestKeys = keysOf()([
  "left",
  "right",
  "sampleRate",
  "config"
]);
var MixingAssistantSuggestRequestKeys = keysOf()([
  "tracks",
  "sampleRate",
  "targetTrackLufs",
  "suggestionStrength",
  "eqMaxCutDb",
  "mixBusHeadroomDbtp",
  "tempoBpm",
  "enableStructure",
  "enableGain",
  "enableBalance",
  "enableEq",
  "enableDynamics",
  "enableImage",
  "enableHighPass",
  "nFft",
  "hopLength"
]);
var SynthesizeRirRequestKeys = keysOf()([
  "sampleRate",
  "preferEyring",
  "mixingTimeMs",
  "crossfadeMs",
  "lengthM",
  "widthM",
  "heightM",
  "absorption",
  "bandAbsorption",
  "bandScattering",
  "materialPreset",
  "source",
  "listener",
  "ismOrder",
  "seed",
  "maxSec",
  "airAbsorptionEnabled",
  "airTemperatureC",
  "airHumidityPercent"
]);
var TempogramRequestKeys = keysOf()([
  "onsetEnvelope",
  "sampleRate",
  "hopLength",
  "winLength",
  "mode",
  "center",
  "norm"
]);
var TempogramRatioRequestKeys = keysOf()([
  "tempogram",
  "sampleRate",
  "hopLength",
  "factors"
]);
var TimeStretchRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "speedRatio",
  "nFft",
  "hopLength"
]);
var ToneRequestKeys = keysOf()([
  "frequencyHz",
  "sampleRate",
  "durationSec",
  "phase",
  "amplitude"
]);
var TonnetzRequestKeys = keysOf()(["chromagram"]);
var TranscribeRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "tempoBpm",
  "polyphonic",
  "referenceHz",
  "minNoteMs",
  "minNoteDivision",
  "segmentationThresholdCents",
  "monophonicModel",
  "velocityFloorDb",
  "fixedVelocity",
  "maxPolyphony",
  "minFramePeakRatio",
  "minRidgePeakRatio",
  "reattackRatio",
  "group",
  "channel",
  "f0MinHz",
  "f0MaxHz"
]);
var FadeRequestKeys = keysOf()(["samples", "sampleRate", "fadeInSec", "fadeOutSec"]);
var BiquadFilterRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "type",
  "order",
  "zeroPhase",
  "cutoffHz",
  "centerHz",
  "bandwidthHz"
]);
var TrimRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "thresholdDb",
  "frameLength",
  "hopLength"
]);
var VectorNormalizeRequestKeys = keysOf()([
  "values",
  "norm",
  "threshold"
]);
var VoiceChangeRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "pitchSemitones",
  "formantFactor",
  "formantMode"
]);
var RealtimeVoiceChangerRenderRequestKeys = keysOf()([
  "channels",
  "sampleRate",
  "config"
]);
var VqtRequestKeys = keysOf()([
  "gamma",
  "samples",
  "sampleRate",
  "hopLength",
  "fminHz",
  "nBins",
  "binsPerOctave",
  "filterScale"
]);
var VqtToAudioRequestKeys = keysOf()([
  "gamma",
  "magnitude",
  "sampleRate",
  "hopLength",
  "fminHz",
  "binsPerOctave",
  "nIter"
]);
var WaveformPeakPyramidRequestKeys = keysOf()([
  "channels",
  "samplesPerBucketLevels"
]);
var WaveformPeaksRequestKeys = keysOf()(["channels", "samplesPerBucket"]);
var ZeroCrossingsRequestKeys = keysOf()([
  "samples",
  "threshold",
  "refMagnitude",
  "pad",
  "zeroPos",
  "sampleRate"
]);
var SetPartRigRequestKeys = keysOf()([
  "destinationId",
  "part",
  "mode",
  "inserts"
]);
var RenderOfflineRequestKeys = keysOf()([
  "channels",
  "blockSize",
  "finalize"
]);
var StreamingRetuneConfigKeys = keysOf()([
  "pitchSemitones",
  "mix",
  "grainSizeSamples"
]);
var EngineConfigRequestKeys = keysOf()([
  "sampleRate",
  "maxBlockSize",
  "commandCapacity",
  "telemetryCapacity",
  "maxChannels"
]);
var SidechainSourceRequestKeys = keysOf()(["kind", "id"]);
var SetGraphRequestKeys = keysOf()([
  "nodes",
  "connections",
  "inputNode",
  "outputNode",
  "numChannels",
  "parameterBindings"
]);
var EngineGraphNodeKeys = keysOf()(["id", "type", "gainDb", "numPorts"]);
var EngineGraphConnectionKeys = keysOf()([
  "sourceNode",
  "sourcePort",
  "destNode",
  "destPort",
  "mix"
]);
var EngineGraphParameterBindingKeys = keysOf()([
  "paramId",
  "nodeId"
]);
var InsertBypassRequestKeys = keysOf()([
  "bypassed",
  "resetOnBypass"
]);
var InsertParamRequestKeys = keysOf()(["name", "value"]);
var ConfigureCaptureRequestKeys = keysOf()([
  "capacityFrames",
  "numChannels",
  "source",
  "recordOffsetSamples",
  "punch"
]);
var CapturePunchKeys = keysOf()([
  "startPpq",
  "startSample",
  "startSec",
  "endPpq",
  "endSample",
  "endSec"
]);
var EngineProcessRequestKeys = keysOf()(["withMonitor"]);
var ArmCaptureRequestKeys = keysOf()(["armed"]);
var ScheduleParamRequestKeys = keysOf()(["ppq", "value", "curveToNext"]);
var SonareEngineMidiTimingRequestKeys = keysOf()([
  "contextTimeSec"
]);
var SonareEngineSetParamRequestKeys = keysOf()([
  "smoothed",
  "renderFrame"
]);
var SonareEngineRenderOfflineRequestKeys = keysOf()([
  "totalFrames",
  "blockSize",
  "finalize"
]);
var BounceOfflineRequestKeys = keysOf()([
  "totalFrames",
  "blockSize",
  "numChannels",
  "targetSampleRate",
  "sourceSampleRate",
  "normalizeLufs",
  "targetLufs",
  "dither",
  "ditherBits",
  "ditherSeed"
]);
var FreezeOfflineRequestKeys = keysOf()([
  "totalFrames",
  "blockSize",
  "numChannels",
  "clipId",
  "startPpq",
  "gain"
]);
var SetParameterRequestKeys = keysOf()(["smoothed"]);
var SetLoopRequestKeys = keysOf()(["startPpq", "endPpq", "enabled"]);
var SetMetronomeRequestKeys = keysOf()([
  "enabled",
  "beatGain",
  "accentGain",
  "clickSamples",
  "clickSec"
]);
var SetInputMonitorRequestKeys = keysOf()(["enabled", "gain"]);
var SetTrackSoloMuteRequestKeys = keysOf()(["solo", "mute"]);
var MidiBankRequestKeys = keysOf()(["msb", "lsb"]);
var MixerConfigRequestKeys = keysOf()(["scene", "sampleRate", "maxBlockSize"]);
var MixerJsonOptionsRequestKeys = keysOf()(["sampleRate", "maxBlockSize"]);
var ConfigureMeterRequestKeys = keysOf()([
  "enabled",
  "truePeakOversample",
  "measureLufs",
  "measureTruePeak"
]);
var SetPolarityInvertRequestKeys = keysOf()(["left", "right"]);
var SurroundPanRequestKeys = keysOf()(["azimuth", "divergence", "lfe"]);
var MixerAddSendRequestKeys = keysOf()(["id", "destinationBusId", "sendDb", "timing"]);
var ScheduleInsertAutomationRequestKeys = keysOf()([
  "paramId",
  "samplePos",
  "value",
  "curve"
]);
var ScheduleFaderAutomationRequestKeys = keysOf()([
  "samplePos",
  "faderDb",
  "curve"
]);
var SchedulePanAutomationRequestKeys = keysOf()([
  "samplePos",
  "pan",
  "curve"
]);
var ScheduleWidthAutomationRequestKeys = keysOf()([
  "samplePos",
  "width",
  "curve"
]);
var ScheduleSendAutomationRequestKeys = keysOf()([
  "samplePos",
  "sendDb",
  "curve"
]);
var ImportExternalSeparatedStemRequestKeys = keysOf()([
  "sampleRate",
  "stems"
]);
var BakeMidiFxRequestKeys = keysOf()([
  "clipId",
  "config",
  "withSourceIndex"
]);
var PreviewMidiFxRequestKeys = keysOf()(["clipId", "config"]);
var Gm2DrumNameRequestKeys = keysOf()(["bankLsb", "note"]);
var Gm2InstrumentNameRequestKeys = keysOf()(["bankLsb", "program"]);
var Midi2AssignableControllerRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "bank",
  "index",
  "value32"
]);
var Midi2AssignablePerNoteControllerRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "note",
  "index",
  "value32"
]);
var Midi2CcRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "controller",
  "value32"
]);
var Midi2ChannelPressureRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "pressure32"
]);
var Midi2NoteOffRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "note",
  "velocity16"
]);
var Midi2NoteOnRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "note",
  "velocity16",
  "attributeType",
  "attributeData"
]);
var Midi2PerNoteManagementRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "note",
  "detach",
  "reset"
]);
var Midi2PerNotePitchBendRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "note",
  "bend32"
]);
var Midi2PitchBendRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "bend32"
]);
var Midi2PolyPressureRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "note",
  "pressure32"
]);
var Midi2ProgramRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "program",
  "bank"
]);
var Midi2RegisteredControllerRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "bank",
  "index",
  "value32"
]);
var Midi2RegisteredPerNoteControllerRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "note",
  "index",
  "value32"
]);
var Midi2RelativeAssignableControllerRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "bank",
  "index",
  "delta32"
]);
var Midi2RelativeRegisteredControllerRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "bank",
  "index",
  "delta32"
]);
var MidiBankProgramRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "program",
  "bank"
]);
var MidiCcRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "controller",
  "value"
]);
var MidiChannelPressureRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "pressure"
]);
var MidiNoteOffRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "note",
  "velocity"
]);
var MidiNoteOnRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "note",
  "velocity"
]);
var MidiParamToCcRequestKeys = keysOf()([
  "bindings",
  "paramId",
  "unitValue",
  "group",
  "ppq"
]);
var MidiRouteEventsRequestKeys = keysOf()([
  "events",
  "filterGroup",
  "filterChannel",
  "remapChannel",
  "thru"
]);
var MidiCcLearnRequestKeys = keysOf()([
  "events",
  "paramId",
  "minValue",
  "maxValue",
  "minMovement"
]);
var MidiCcToBreakpointRequestKeys = keysOf()(["bindings", "event"]);
var MidiPitchBendRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "bend"
]);
var MidiPolyPressureRequestKeys = keysOf()([
  "ppq",
  "group",
  "channel",
  "note",
  "pressure"
]);
var MidiProgramRequestKeys = keysOf()(["ppq", "group", "channel", "program"]);
var ProjectAddClipRequestKeys = keysOf()([
  "trackId",
  "isMidi",
  "startPpq",
  "lengthPpq",
  "sourceOffsetPpq",
  "gain",
  "channels",
  "sampleRate",
  "sourceUri"
]);
var ProjectSetMarkerRequestKeys = keysOf()([
  "id",
  "ppq",
  "name",
  "kind",
  "keyFifths",
  "keyMinor"
]);
var ProjectMoveClipRequestKeys = keysOf()(["trackId"]);
var ProjectSetClipTakesRequestKeys = keysOf()(["activeTakeId"]);
var ProjectSetClipFadeRequestKeys = keysOf()([
  "fadeInPpq",
  "fadeInCurve",
  "fadeOutPpq",
  "fadeOutCurve"
]);
var ProjectSetClipLoopRequestKeys = keysOf()([
  "loopMode",
  "loopLengthPpq",
  "loopCrossfadePpq"
]);
var ProjectSetProgramRequestKeys = keysOf()(["bank", "group", "channel"]);
var ProjectSetSourceAudioRequestKeys = keysOf()([
  "sourceId",
  "channels",
  "sampleRate"
]);
var ProjectSetAudioSourceMetadataRequestKeys = keysOf()([
  "sourceId",
  "contentHash",
  "externalStemRole"
]);
var ProjectSetAssistSidecarRequestKeys = keysOf()([
  "moduleId",
  "schemaVersion",
  "targetTrackId",
  "regionStartPpq",
  "regionEndPpq",
  "payload"
]);
var ProjectSoundFontOptionsKeys = keysOf()(["uri"]);
var ProjectBounceRequestKeys = keysOf()([
  "totalFrames",
  "blockSize",
  "numChannels",
  "instrumentLatencySamples",
  "metronome",
  "countInBars",
  "controllerProfiles",
  "articulations",
  "builtinInstruments",
  "synthInstruments",
  "sf2Instruments",
  "instruments"
]);
var EngineMetronomeConfigKeys = keysOf()([
  "enabled",
  "beatGain",
  "accentGain",
  "clickSamples",
  "clickSec"
]);
var ProjectCompileRequestKeys = keysOf()(["withTimeline"]);
var ProjectAutoTempoRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "candidateIndex",
  "applyTimeSignatures",
  "adaptiveTempo",
  "tempoUpdateIntervalBeats",
  "rampThreshold",
  "includeOctaveCandidates"
]);
var ProjectAnalyzeTempoRequestKeys = keysOf()([
  "samples",
  "sampleRate",
  "adaptiveTempo",
  "tempoUpdateIntervalBeats",
  "rampThreshold",
  "includeOctaveCandidates"
]);
var TranscribeToClipRequestKeys = keysOf()([
  "clipId",
  "samples",
  "sampleRate",
  "polyphonic",
  "referenceHz",
  "minNoteMs",
  "minNoteDivision",
  "segmentationThresholdCents",
  "monophonicModel",
  "velocityFloorDb",
  "fixedVelocity",
  "maxPolyphony",
  "minFramePeakRatio",
  "minRidgePeakRatio",
  "reattackRatio",
  "group",
  "channel",
  "f0MinHz",
  "f0MaxHz"
]);
var ApplyProjectVocalEditRequestKeys = keysOf()([
  "clipId",
  "takeId",
  "expectedSourceId",
  "expectedSourceSampleRate",
  "expectedSourceSampleCount",
  "expectedSourceSha256",
  "expectedClipLengthPpq",
  "expectedSourceOffsetPpq",
  "renderedMono",
  "renderedSampleRate",
  "renderToken",
  "vocalState"
]);
var ClipPageStreamerOptionsKeys = keysOf()([
  "engine",
  "readAheadPages",
  "retainBehindPages",
  "maxRequestsPerPump"
]);
var VocalApplyRequestKeys = keysOf()(["expectedGeneration", "operations"]);
var VocalRenderRequestKeys = keysOf()(["range", "requestId", "cancel"]);
var REQUEST_SHAPES = {
  setPartRig: { keys: SetPartRigRequestKeys },
  renderOffline: { keys: RenderOfflineRequestKeys },
  RealtimeEngine: { keys: EngineConfigRequestKeys },
  StreamingRetune: { keys: StreamingRetuneConfigKeys },
  ClipPageStreamer: { keys: ClipPageStreamerOptionsKeys },
  prepare: { keys: EngineConfigRequestKeys },
  setBusSidechain: { keys: SidechainSourceRequestKeys },
  setStripSidechain: { keys: SidechainSourceRequestKeys },
  setGraph: {
    keys: SetGraphRequestKeys,
    nested: {
      nodes: EngineGraphNodeKeys,
      connections: EngineGraphConnectionKeys,
      parameterBindings: EngineGraphParameterBindingKeys
    }
  },
  canSetBusSidechain: { keys: SidechainSourceRequestKeys },
  canSetStripSidechain: { keys: SidechainSourceRequestKeys },
  setStripInsertBypassed: { keys: InsertBypassRequestKeys },
  setBusInsertBypassed: { keys: InsertBypassRequestKeys },
  setStripInsertParam: { keys: InsertParamRequestKeys },
  setBusInsertParam: { keys: InsertParamRequestKeys },
  applyStripInsertParamNow: { keys: InsertParamRequestKeys },
  applyBusInsertParamNow: { keys: InsertParamRequestKeys },
  restoreStripInsertParam: { keys: InsertParamRequestKeys },
  restoreBusInsertParam: { keys: InsertParamRequestKeys },
  configureCapture: {
    keys: ConfigureCaptureRequestKeys,
    nested: { punch: CapturePunchKeys }
  },
  armCapture: { keys: ArmCaptureRequestKeys },
  process: { keys: EngineProcessRequestKeys },
  processPrepared: { keys: EngineProcessRequestKeys },
  scheduleParam: { keys: ScheduleParamRequestKeys },
  "SonareEngine.renderOffline": { keys: SonareEngineRenderOfflineRequestKeys },
  "SonareEngine.pushMidiChannelPressure": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiCc": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiNoteOff": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiNoteOn": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiPitchBend": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiPolyPressure": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiProgram": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiSysex": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiUmp": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiInputChannelPressure": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiInputCc": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiInputNoteOff": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiInputNoteOn": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiInputPitchBend": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiInputPolyPressure": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiInputProgram": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.pushMidiInputUmp": { keys: SonareEngineMidiTimingRequestKeys },
  "SonareEngine.setParam": { keys: SonareEngineSetParamRequestKeys },
  bounceOffline: { keys: BounceOfflineRequestKeys },
  freezeOffline: { keys: FreezeOfflineRequestKeys },
  setParameter: { keys: SetParameterRequestKeys },
  setLoop: { keys: SetLoopRequestKeys },
  setMetronome: { keys: SetMetronomeRequestKeys },
  setInputMonitor: { keys: SetInputMonitorRequestKeys },
  setTrackSoloMute: { keys: SetTrackSoloMuteRequestKeys },
  pushMidiProgram: { keys: MidiBankRequestKeys },
  pushMidiInputProgram: { keys: MidiBankRequestKeys },
  Mixer: { keys: MixerConfigRequestKeys },
  PlaybackRenderer: { keys: PlaybackRendererOptionsKeys },
  PlaybackLoudnessMeter: { keys: PlaybackLoudnessMeterOptionsKeys },
  ClipPageProvider: { keys: ClipPageProviderOptionsKeys },
  "Mixer.fromJson": { keys: MixerJsonOptionsRequestKeys },
  configureMeter: { keys: ConfigureMeterRequestKeys },
  setPolarityInvert: { keys: SetPolarityInvertRequestKeys },
  setSurroundPan: { keys: SurroundPanRequestKeys },
  setStripSurroundPan: { keys: SurroundPanRequestKeys },
  addSend: { keys: MixerAddSendRequestKeys },
  scheduleInsertAutomation: { keys: ScheduleInsertAutomationRequestKeys },
  scheduleFaderAutomation: { keys: ScheduleFaderAutomationRequestKeys },
  schedulePanAutomation: { keys: SchedulePanAutomationRequestKeys },
  scheduleWidthAutomation: { keys: ScheduleWidthAutomationRequestKeys },
  scheduleSendAutomation: { keys: ScheduleSendAutomationRequestKeys },
  importExternalSeparatedStem: { keys: ImportExternalSeparatedStemRequestKeys },
  bakeMidiFx: { keys: BakeMidiFxRequestKeys },
  previewMidiFx: { keys: PreviewMidiFxRequestKeys },
  gm2DrumName: { keys: Gm2DrumNameRequestKeys },
  gm2InstrumentName: { keys: Gm2InstrumentNameRequestKeys },
  midi2AssignableController: { keys: Midi2AssignableControllerRequestKeys },
  midi2AssignablePerNoteController: { keys: Midi2AssignablePerNoteControllerRequestKeys },
  midi2Cc: { keys: Midi2CcRequestKeys },
  midi2ChannelPressure: { keys: Midi2ChannelPressureRequestKeys },
  midi2NoteOff: { keys: Midi2NoteOffRequestKeys },
  midi2NoteOn: { keys: Midi2NoteOnRequestKeys },
  midi2PerNoteManagement: { keys: Midi2PerNoteManagementRequestKeys },
  midi2PerNotePitchBend: { keys: Midi2PerNotePitchBendRequestKeys },
  midi2PitchBend: { keys: Midi2PitchBendRequestKeys },
  midi2PolyPressure: { keys: Midi2PolyPressureRequestKeys },
  midi2Program: { keys: Midi2ProgramRequestKeys, nested: { bank: ["msb", "lsb"] } },
  midi2RegisteredController: { keys: Midi2RegisteredControllerRequestKeys },
  midi2RegisteredPerNoteController: { keys: Midi2RegisteredPerNoteControllerRequestKeys },
  midi2RelativeAssignableController: { keys: Midi2RelativeAssignableControllerRequestKeys },
  midi2RelativeRegisteredController: { keys: Midi2RelativeRegisteredControllerRequestKeys },
  midiBankProgram: { keys: MidiBankProgramRequestKeys, nested: { bank: ["msb", "lsb"] } },
  midiCc: { keys: MidiCcRequestKeys },
  midiChannelPressure: { keys: MidiChannelPressureRequestKeys },
  midiNoteOff: { keys: MidiNoteOffRequestKeys },
  midiNoteOn: { keys: MidiNoteOnRequestKeys },
  midiParamToCc: { keys: MidiParamToCcRequestKeys },
  midiRouteEvents: { keys: MidiRouteEventsRequestKeys },
  midiCcLearn: { keys: MidiCcLearnRequestKeys },
  midiCcToBreakpoint: { keys: MidiCcToBreakpointRequestKeys },
  midiPitchBend: { keys: MidiPitchBendRequestKeys },
  midiPolyPressure: { keys: MidiPolyPressureRequestKeys },
  midiProgram: { keys: MidiProgramRequestKeys },
  "Project.addClip": { keys: ProjectAddClipRequestKeys },
  "Project.setMarker": { keys: ProjectSetMarkerRequestKeys },
  "Project.moveClip": { keys: ProjectMoveClipRequestKeys },
  "Project.setClipTakes": { keys: ProjectSetClipTakesRequestKeys },
  "Project.setClipFade": { keys: ProjectSetClipFadeRequestKeys },
  "Project.setClipLoop": { keys: ProjectSetClipLoopRequestKeys },
  "Project.setProgram": {
    keys: ProjectSetProgramRequestKeys,
    nested: { bank: ["msb", "lsb"] }
  },
  "Project.setSourceAudio": { keys: ProjectSetSourceAudioRequestKeys },
  "Project.setAudioSourceMetadata": { keys: ProjectSetAudioSourceMetadataRequestKeys },
  "Project.setAssistSidecar": { keys: ProjectSetAssistSidecarRequestKeys },
  "Project.loadSoundFont": { keys: ProjectSoundFontOptionsKeys },
  "Project.clearSoundFont": { keys: ProjectSoundFontOptionsKeys },
  "Project.soundFontPresetCount": { keys: ProjectSoundFontOptionsKeys },
  "Project.soundFontManifest": { keys: ProjectSoundFontOptionsKeys },
  "Project.bounce": {
    keys: ProjectBounceRequestKeys,
    nested: { metronome: EngineMetronomeConfigKeys }
  },
  "Project.compile": { keys: ProjectCompileRequestKeys },
  "Project.autoTempo": { keys: ProjectAutoTempoRequestKeys },
  "Project.analyzeTempo": { keys: ProjectAnalyzeTempoRequestKeys },
  transcribeToClip: { keys: TranscribeToClipRequestKeys },
  applyProjectVocalEdit: { keys: ApplyProjectVocalEditRequestKeys },
  vocalApply: { keys: VocalApplyRequestKeys },
  vocalRender: { keys: VocalRenderRequestKeys },
  alignTakeToReference: { keys: AlignTakeToReferenceRequestKeys },
  amplitudeToDb: { keys: AmplitudeToDbRequestKeys },
  analyze: { keys: AnalyzeRequestKeys },
  analyzeBpm: { keys: AnalyzeBpmRequestKeys },
  analyzeDynamics: { keys: AnalyzeDynamicsRequestKeys },
  analyzeImpulseResponse: { keys: AnalyzeImpulseResponseRequestKeys },
  analyzeMelody: { keys: AnalyzeMelodyRequestKeys },
  analyzePolyphonic: { keys: AnalyzePolyphonicRequestKeys },
  analyzeRhythm: { keys: AnalyzeRhythmRequestKeys },
  analyzeSections: { keys: AnalyzeSectionsRequestKeys },
  analyzeTimbre: { keys: AnalyzeTimbreRequestKeys },
  assignNoteTargets: { keys: AssignNoteTargetsRequestKeys },
  autoTune: { keys: AutoTuneRequestKeys, hints: { key: AutoTuneKeyKeys } },
  bassChroma: { keys: BassChromaRequestKeys },
  biquadFilter: { keys: BiquadFilterRequestKeys },
  chirp: { keys: ChirpRequestKeys },
  chordFunctionalAnalysis: { keys: ChordFunctionalAnalysisRequestKeys },
  chordFunctions: { keys: ChordFunctionsRequestKeys },
  chroma: { keys: ChromaRequestKeys },
  chromaCens: { keys: ChromaCensRequestKeys },
  chromaCqt: { keys: ChromaCqtRequestKeys },
  clicks: { keys: ClicksRequestKeys },
  cqt: { keys: CqtRequestKeys },
  cqtToAudio: { keys: CqtToAudioRequestKeys },
  createVocalEditSession: {
    keys: VocalCreateRequestKeys,
    nested: { limits: VocalSessionLimitsKeys },
    hints: { analysis: VocalAnalysisInputKeys }
  },
  cyclicTempogram: { keys: CyclicTempogramRequestKeys },
  decompose: { keys: DecomposeRequestKeys },
  decomposeNotePitch: { keys: DecomposeNotePitchRequestKeys },
  decomposeStems: { keys: DecomposeStemsRequestKeys },
  decomposeStemsLinked: { keys: DecomposeStemsLinkedRequestKeys },
  deemphasis: { keys: DeemphasisRequestKeys },
  detectAcoustic: { keys: DetectAcousticRequestKeys },
  detectBeats: { keys: DetectBeatsRequestKeys },
  detectBoundaries: { keys: DetectBoundariesRequestKeys },
  dbToAmplitude: { keys: DbToAmplitudeRequestKeys },
  dbToPower: { keys: DbToPowerRequestKeys },
  detectBpm: { keys: DetectBpmRequestKeys },
  detectChords: { keys: DetectChordsRequestKeys },
  detectDownbeats: { keys: DetectDownbeatsRequestKeys },
  detectKey: { keys: DetectKeyRequestKeys },
  detectKeyCandidates: { keys: DetectKeyCandidatesRequestKeys },
  detectOnsets: { keys: DetectOnsetsRequestKeys },
  ebur128LoudnessRangeLu: { keys: Ebur128LoudnessRangeLuRequestKeys },
  estimateMeter: { keys: EstimateMeterRequestKeys },
  estimateRoom: { keys: EstimateRoomRequestKeys },
  estimateTuning: { keys: EstimateTuningRequestKeys },
  extractNotes: { keys: ExtractNotesRequestKeys },
  extractPercussiveEvents: { keys: ExtractPercussiveEventsRequestKeys },
  fade: { keys: FadeRequestKeys },
  fixFrames: { keys: FixFramesRequestKeys },
  fixLength: { keys: FixLengthRequestKeys },
  fourierTempogram: { keys: FourierTempogramRequestKeys },
  frameSignal: { keys: FrameSignalRequestKeys },
  griffinLim: { keys: GriffinLimRequestKeys },
  istft: { keys: IstftRequestKeys },
  harmonic: { keys: HarmonicRequestKeys },
  hpss: { keys: HpssRequestKeys },
  hybridCqt: { keys: HybridCqtRequestKeys },
  lufs: { keys: LufsRequestKeys },
  lufsMultichannel: { keys: LufsMultichannelRequestKeys },
  lufsSeriesMultichannel: { keys: LufsSeriesMultichannelRequestKeys },
  masterAudio: { keys: MasterAudioRequestKeys },
  masterAudioStereo: { keys: MasterAudioStereoRequestKeys },
  masteringAbMatchLoudness: { keys: MasteringAbMatchLoudnessRequestKeys },
  masteringAbMatchLoudnessStereo: { keys: MasteringAbMatchLoudnessStereoRequestKeys },
  masteringNormalizeLoudness: { keys: MasteringNormalizeLoudnessRequestKeys },
  masteringAnalyzePair: { keys: MasteringAnalyzePairRequestKeys },
  masteringAnalyzeStereo: { keys: MasteringAnalyzeStereoRequestKeys },
  masteringApplyPairProcessor: { keys: MasteringApplyPairProcessorRequestKeys },
  masteringApplyPairProcessorStereo: { keys: MasteringApplyPairProcessorStereoRequestKeys },
  masteringApplyProcessor: { keys: MasteringApplyProcessorRequestKeys },
  masteringApplyProcessorStereo: { keys: MasteringApplyProcessorStereoRequestKeys },
  masteringAssistantSuggest: { keys: MasteringAssistantSuggestRequestKeys },
  masteringAssistantSuggestStereo: { keys: MasteringAssistantSuggestStereoRequestKeys },
  masteringAudioProfile: { keys: MasteringAudioProfileRequestKeys },
  masteringAudioProfileStereo: { keys: MasteringAudioProfileStereoRequestKeys },
  masteringDynamicsCompressor: { keys: MasteringDynamicsCompressorRequestKeys },
  masteringDynamicsGate: { keys: MasteringDynamicsGateRequestKeys },
  masteringDynamicsTransientShaper: { keys: MasteringDynamicsTransientShaperRequestKeys },
  masteringInsertParamInfo: { keys: MasteringInsertParamInfoRequestKeys },
  masteringInsertTiming: { keys: MasteringInsertTimingRequestKeys },
  masteringRepairAnalyze: { keys: MasteringRepairAnalyzeRequestKeys },
  masteringRepairApply: { keys: MasteringRepairApplyRequestKeys },
  masteringRepairDeclick: { keys: MasteringRepairDeclickRequestKeys },
  masteringRepairDeclickStereo: { keys: MasteringRepairDeclickStereoRequestKeys },
  masteringRepairDeclip: { keys: MasteringRepairDeclipRequestKeys },
  masteringRepairDeclipStereo: { keys: MasteringRepairDeclipStereoRequestKeys },
  masteringRepairDecrackle: { keys: MasteringRepairDecrackleRequestKeys },
  masteringRepairDecrackleStereo: { keys: MasteringRepairDecrackleStereoRequestKeys },
  masteringRepairDehum: { keys: MasteringRepairDehumRequestKeys },
  masteringRepairDehumStereo: { keys: MasteringRepairDehumStereoRequestKeys },
  masteringRepairDenoiseClassical: { keys: MasteringRepairDenoiseClassicalRequestKeys },
  masteringRepairDenoiseClassicalLinked: { keys: MasteringRepairDenoiseClassicalLinkedRequestKeys },
  masteringRepairDenoiseClassicalStereo: { keys: MasteringRepairDenoiseClassicalStereoRequestKeys },
  masteringRepairDereverbClassical: { keys: MasteringRepairDereverbClassicalRequestKeys },
  masteringRepairDereverbClassicalLinked: {
    keys: MasteringRepairDereverbClassicalLinkedRequestKeys
  },
  masteringRepairDereverbClassicalStereo: {
    keys: MasteringRepairDereverbClassicalStereoRequestKeys
  },
  masteringRepairDereverbConfigForRoom: {
    keys: MasteringRepairDereverbConfigForRoomRequestKeys
  },
  masteringRepairDetectClicks: { keys: MasteringRepairDetectClicksRequestKeys },
  masteringRepairDetectClipping: { keys: MasteringRepairDetectClippingRequestKeys },
  masteringRepairDetectCrackle: { keys: MasteringRepairDetectCrackleRequestKeys },
  masteringRepairDetectHum: { keys: MasteringRepairDetectHumRequestKeys },
  masteringRepairDetectNoiseFloor: { keys: MasteringRepairDetectNoiseFloorRequestKeys },
  masteringRepairDetectReverb: { keys: MasteringRepairDetectReverbRequestKeys },
  masteringRepairDetectTrimRange: { keys: MasteringRepairDetectTrimRangeRequestKeys },
  masteringRepairDetectTrimRangeStereo: { keys: MasteringRepairDetectTrimRangeStereoRequestKeys },
  masteringRepairNoiseBandBins: { keys: MasteringRepairNoiseBandBinsRequestKeys },
  masteringRepairTrimSilence: { keys: MasteringRepairTrimSilenceRequestKeys },
  masteringRepairTrimSilenceStereo: { keys: MasteringRepairTrimSilenceStereoRequestKeys },
  masteringStreamingPreview: { keys: MasteringStreamingPreviewRequestKeys },
  masteringStreamingPreviewStereo: { keys: MasteringStreamingPreviewStereoRequestKeys },
  melDelta: { keys: MelDeltaRequestKeys },
  melFilterbank: { keys: MelFilterbankRequestKeys },
  melFrequencies: { keys: MelFrequenciesRequestKeys },
  bindWebMidi: { keys: BindWebMidiRequestKeys },
  webMidiEventContextTime: { keys: WebMidiEventContextTimeRequestKeys },
  melSpectrogram: { keys: MelSpectrogramRequestKeys },
  melToAudio: { keys: MelToAudioRequestKeys },
  melToStft: { keys: MelToStftRequestKeys },
  mergeNotes: { keys: MergeNotesRequestKeys },
  meteringCrestFactorDb: { keys: MeteringCrestFactorDbRequestKeys },
  meteringCrestFactorDbStereo: { keys: MeteringCrestFactorDbStereoRequestKeys },
  meteringDcOffset: { keys: MeteringDcOffsetRequestKeys },
  meteringDetectClipping: { keys: MeteringDetectClippingRequestKeys },
  meteringDynamicRange: { keys: MeteringDynamicRangeRequestKeys },
  meteringPeakDb: { keys: MeteringPeakDbRequestKeys },
  meteringPhaseScope: { keys: MeteringPhaseScopeRequestKeys },
  meteringRmsDb: { keys: MeteringRmsDbRequestKeys },
  meteringSilenceRatio: { keys: MeteringSilenceRatioRequestKeys },
  meteringSpectrum: { keys: MeteringSpectrumRequestKeys },
  meteringSpectrumFrame: { keys: MeteringSpectrumFrameRequestKeys },
  meteringStereoCorrelation: { keys: MeteringStereoCorrelationRequestKeys },
  meteringStereoWidth: { keys: MeteringStereoWidthRequestKeys },
  meteringTruePeakDbtp: { keys: MeteringTruePeakDbtpRequestKeys },
  meteringVectorscope: { keys: MeteringVectorscopeRequestKeys },
  mfcc: { keys: MfccRequestKeys },
  mfccToAudio: { keys: MfccToAudioRequestKeys },
  mfccToMel: { keys: MfccToMelRequestKeys },
  mixStereo: { keys: MixStereoRequestKeys },
  mixingAssistantSuggest: { keys: MixingAssistantSuggestRequestKeys },
  momentaryLufs: { keys: MomentaryLufsRequestKeys },
  nnFilter: { keys: NnFilterRequestKeys },
  nnlsChroma: { keys: NnlsChromaRequestKeys },
  normalize: { keys: NormalizeRequestKeys },
  normalizeStereo: { keys: NormalizeStereoRequestKeys },
  noteMove: { keys: NoteMoveRequestKeys },
  noteSegments: { keys: NoteSegmentsRequestKeys },
  noteStretch: { keys: NoteStretchRequestKeys },
  noteTargetsFromSmf: { keys: NoteTargetsFromSmfRequestKeys },
  onsetBacktrack: { keys: OnsetBacktrackRequestKeys },
  onsetStrength: { keys: OnsetStrengthRequestKeys },
  onsetStrengthMulti: { keys: OnsetStrengthMultiRequestKeys },
  padCenter: { keys: PadCenterRequestKeys },
  pcen: { keys: PcenRequestKeys },
  peakPick: { keys: PeakPickRequestKeys },
  percussive: { keys: PercussiveRequestKeys },
  phaseVocoder: { keys: PhaseVocoderRequestKeys },
  piptrack: { keys: PiptrackRequestKeys },
  pitchCorrectTimevarying: { keys: PitchCorrectTimevaryingRequestKeys },
  pitchCorrectToMidi: { keys: PitchCorrectToMidiRequestKeys },
  pitchPyin: { keys: PitchPyinRequestKeys },
  pitchShift: { keys: PitchShiftRequestKeys },
  pitchTuning: { keys: PitchTuningRequestKeys },
  pitchYin: { keys: PitchYinRequestKeys },
  plp: { keys: PlpRequestKeys },
  polyFeatures: { keys: PolyFeaturesRequestKeys },
  powerToDb: { keys: PowerToDbRequestKeys },
  preemphasis: { keys: PreemphasisRequestKeys },
  pseudoCqt: { keys: PseudoCqtRequestKeys },
  reassignedSpectrogram: { keys: ReassignedSpectrogramRequestKeys },
  remix: { keys: RemixRequestKeys },
  remixAlignedIntervals: { keys: RemixRequestKeys },
  renderNotes: { keys: RenderNotesRequestKeys },
  renderPercussiveEvents: { keys: RenderPercussiveEventsRequestKeys },
  renderPlayback: { keys: RenderPlaybackRequestKeys },
  resample: { keys: ResampleRequestKeys },
  restoreVocalEditSession: {
    keys: VocalRestoreRequestKeys,
    nested: { limits: VocalSessionLimitsKeys }
  },
  rmsEnergy: { keys: RmsEnergyRequestKeys },
  roomGeometryFromEstimate: {
    keys: RoomGeometryFromEstimateRequestKeys,
    hints: { source: RoomPlacementKeys, listener: RoomPlacementKeys }
  },
  roomMorph: { keys: RoomMorphRequestKeys },
  roomMorphStereo: { keys: RoomMorphStereoRequestKeys },
  segmentAgglomerative: { keys: SegmentAgglomerativeRequestKeys },
  segmentCrossSimilarity: { keys: SegmentCrossSimilarityRequestKeys },
  segmentLagToRecurrence: { keys: SegmentLagToRecurrenceRequestKeys },
  segmentPathEnhance: { keys: SegmentPathEnhanceRequestKeys },
  segmentRecurrenceMatrix: { keys: SegmentRecurrenceMatrixRequestKeys },
  segmentRecurrenceToLag: { keys: SegmentRecurrenceToLagRequestKeys },
  segmentSubsegment: { keys: SegmentSubsegmentRequestKeys },
  shortTermLufs: { keys: ShortTermLufsRequestKeys },
  spectralBandwidth: { keys: SpectralBandwidthRequestKeys },
  spectralCentroid: { keys: SpectralCentroidRequestKeys },
  spectralContrast: { keys: SpectralContrastRequestKeys },
  spectralEdit: { keys: SpectralEditRequestKeys },
  spectralFlatness: { keys: SpectralFlatnessRequestKeys },
  spectralFlux: { keys: SpectralFluxRequestKeys },
  spectralRolloff: { keys: SpectralRolloffRequestKeys },
  splitNote: { keys: SplitNoteRequestKeys },
  splitSilence: { keys: SplitSilenceRequestKeys },
  splitSilenceCommon: { keys: SplitSilenceCommonRequestKeys },
  splitSilenceCommonWithReport: { keys: SplitSilenceCommonWithReportRequestKeys },
  stft: { keys: StftRequestKeys },
  readAudioTags: { keys: ReadAudioTagsRequestKeys },
  encodeAudio: { keys: EncodeAudioRequestKeys },
  streamingLoudnessGain: { keys: StreamingLoudnessGainRequestKeys },
  streamingLoudnessGainStereo: { keys: StreamingLoudnessGainStereoRequestKeys },
  synthesizeRir: { keys: SynthesizeRirRequestKeys },
  tempogram: { keys: TempogramRequestKeys },
  tempogramRatio: { keys: TempogramRatioRequestKeys },
  timeStretch: { keys: TimeStretchRequestKeys },
  tone: { keys: ToneRequestKeys },
  tonnetz: { keys: TonnetzRequestKeys },
  transcribe: { keys: TranscribeRequestKeys },
  trim: { keys: TrimRequestKeys },
  trimSilence: { keys: TrimSilenceRequestKeys },
  vectorNormalize: { keys: VectorNormalizeRequestKeys },
  voiceChange: { keys: VoiceChangeRequestKeys },
  realtimeVoiceChangerRender: { keys: RealtimeVoiceChangerRenderRequestKeys },
  vqt: { keys: VqtRequestKeys },
  vqtToAudio: { keys: VqtToAudioRequestKeys },
  waveformPeakPyramid: { keys: WaveformPeakPyramidRequestKeys },
  waveformPeaks: { keys: WaveformPeaksRequestKeys },
  zeroCrossingRate: { keys: ZeroCrossingRateRequestKeys },
  zeroCrossings: { keys: ZeroCrossingsRequestKeys }
};
var PROCESSOR_OPTION_KEYS = {
  engineProcessor: keysOf()([
    "wasmBinary",
    "initialSyncMessages",
    "initialCommands",
    "sampleRate",
    "maxBlockSize",
    "numChannels",
    "meterIntervalFrames",
    "commandSharedBuffer",
    "commandRingCapacity",
    "telemetrySharedBuffer",
    "telemetryRingCapacity",
    "meterSharedBuffer",
    "meterRingCapacity",
    "scopeIntervalFrames",
    "scopeBands",
    "scopeSharedBuffer",
    "scopeRingCapacity",
    "clipPageRequestSharedBuffer",
    "clipPageRequestRingCapacity",
    "externalMidiSharedBuffer",
    "externalMidiRingCapacity",
    "cueOutput"
  ]),
  engineProcessorConstructor: keysOf()([
    "wasmBinary",
    "initialSyncMessages",
    "initialCommands",
    "sampleRate",
    "maxBlockSize",
    "numChannels",
    "meterIntervalFrames",
    "commandSharedBuffer",
    "commandRingCapacity",
    "telemetrySharedBuffer",
    "telemetryRingCapacity",
    "meterSharedBuffer",
    "meterRingCapacity",
    "scopeIntervalFrames",
    "scopeBands",
    "scopeSharedBuffer",
    "scopeRingCapacity",
    "clipPageRequestSharedBuffer",
    "clipPageRequestRingCapacity",
    "externalMidiSharedBuffer",
    "externalMidiRingCapacity",
    "cueOutput",
    "transport"
  ]),
  engineNode: keysOf()([
    "wasmBinary",
    "initialSyncMessages",
    "initialCommands",
    "sampleRate",
    "maxBlockSize",
    "numChannels",
    "meterIntervalFrames",
    "commandSharedBuffer",
    "commandRingCapacity",
    "telemetrySharedBuffer",
    "telemetryRingCapacity",
    "meterSharedBuffer",
    "meterRingCapacity",
    "scopeIntervalFrames",
    "scopeBands",
    "scopeSharedBuffer",
    "scopeRingCapacity",
    "clipPageRequestSharedBuffer",
    "clipPageRequestRingCapacity",
    "externalMidiSharedBuffer",
    "externalMidiRingCapacity",
    "cueOutput",
    "processorName",
    "moduleUrl",
    "mode",
    "engineAbiVersion",
    "expectedEngineAbiVersion",
    "requireAbiCompatible",
    "nodeFactory"
  ]),
  mixerProcessor: keysOf()([
    "wasmBinary",
    "sceneJson",
    "sampleRate",
    "maxBlockSize",
    "stripCount",
    "meterIntervalFrames",
    "meterSharedBuffer",
    "meterRingCapacity",
    "spectrumIntervalFrames",
    "spectrumBands",
    "spectrumSharedBuffer",
    "spectrumRingCapacity"
  ]),
  mixerProcessorConstructor: keysOf()([
    "wasmBinary",
    "sceneJson",
    "sampleRate",
    "maxBlockSize",
    "stripCount",
    "meterIntervalFrames",
    "meterSharedBuffer",
    "meterRingCapacity",
    "spectrumIntervalFrames",
    "spectrumBands",
    "spectrumSharedBuffer",
    "spectrumRingCapacity",
    "transport"
  ]),
  voiceChangerProcessor: keysOf()([
    "config",
    "sampleRate",
    "maxBlockSize",
    "numChannels",
    "wasmBinary"
  ]),
  voiceChangerNode: keysOf()([
    "config",
    "sampleRate",
    "maxBlockSize",
    "numChannels",
    "wasmBinary",
    "processorName",
    "moduleUrl",
    "nodeFactory"
  ]),
  playbackProcessor: keysOf()([
    "config",
    "hrtf",
    "maxBlockSize",
    "sampleRate",
    "wasmBinary"
  ]),
  playbackProcessorConstructor: keysOf()([
    "config",
    "hrtf",
    "maxBlockSize",
    "sampleRate",
    "wasmBinary",
    "port"
  ]),
  playbackNode: keysOf()([
    "config",
    "hrtf",
    "maxBlockSize",
    "sampleRate",
    "wasmBinary",
    "processorName",
    "moduleUrl",
    "nodeFactory"
  ]),
  streamAnalyzerProcessor: keysOf()(["chunkFrames"]),
  streamAnalyzerProcessorConstructor: keysOf()(["chunkFrames", "port"]),
  streamAnalyzerNode: keysOf()([
    "chunkFrames",
    "config",
    "processorName",
    "moduleUrl",
    "nodeFactory"
  ])
};

// src/validation.ts
var MIN_AUDIO_SAMPLE_RATE = AUDIO_SAMPLE_RATE_DOMAIN[0];
var MAX_AUDIO_SAMPLE_RATE = AUDIO_SAMPLE_RATE_DOMAIN[1];
function assertNonEmptySamples(samples, argName = "samples") {
  if (samples.length === 0) {
    throw refuse(`${argName} must be a non-empty buffer`);
  }
}
function assertFiniteSamples(samples, validate, argName = "samples") {
  if (!validate) {
    return;
  }
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) {
      throw refuse(`${argName} contains a non-finite sample at index ${i}`);
    }
  }
}
function assertFiniteValues(values, argName) {
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) {
      throw refuse(`${argName} contains a non-finite sample at index ${i}`);
    }
  }
}
function assertSamples(samples, validate, argName = "samples") {
  assertNonEmptySamples(samples, argName);
  assertFiniteSamples(samples, validate, argName);
}
function assertSamplesInWindow(samples, validate, windowStart, windowLength, argName = "samples") {
  assertNonEmptySamples(samples, argName);
  if (!validate) {
    return;
  }
  const start = Math.min(Math.max(Math.floor(windowStart), 0), samples.length);
  const stop = Math.min(start + Math.max(Math.ceil(windowLength), 0), samples.length);
  for (let i = start; i < stop; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) {
      throw refuse(`${argName} contains a non-finite sample at index ${i}`);
    }
  }
}
function assertNonNegativeScalar(value, argName) {
  if (typeof value !== "number") {
    throw refuseType(`${argName} must be a number`);
  }
  if (!(Number.isFinite(value) && value >= 0)) {
    throw refuse(`${argName} must be finite and at least 0`);
  }
}
function assertNumber(value, argName) {
  if (typeof value !== "number") {
    throw refuseType(`${argName} must be a number`);
  }
}
function assertOptionalFmaxNotZero(value) {
  if (isAbsent(value)) {
    return;
  }
  assertNumber(value, "fmaxHz");
  if (typeof value === "number" && Math.fround(value) === 0) {
    throw refuse(`fmaxHz ${OMIT_FOR_POSITIVE_DEFAULT}`);
  }
}
var FLOAT32_MAX = 34028234663852886e22;
function assertFloatValue(value, argName) {
  if (typeof value !== "number") {
    throw refuseType(`${argName} must be a number`);
  }
  if (!Number.isFinite(value) || Math.abs(value) > FLOAT32_MAX) {
    throw refuse(`${argName} must be finite and in [-3.4028235e38, 3.4028235e38]`);
  }
}
function assertPositiveFloatValue(value, argName) {
  if (typeof value === "number" && !(Number.isFinite(value) && value > 0)) {
    throw refuse(`${argName} must be finite and greater than 0`);
  }
  assertFloatValue(value, argName);
}
function assertFloatFields(fields) {
  for (const [name, value] of Object.entries(fields)) {
    assertFloatValue(value, name);
  }
}
function assertFrequencyBounds(min, max, minName, maxName) {
  const hasMin = !isAbsent(min);
  const hasMax = !isAbsent(max);
  if (hasMin) {
    assertPositiveFloatValue(min, minName);
  }
  if (hasMax) {
    assertPositiveFloatValue(max, maxName);
  }
}
function assertSampleRate(sampleRate, argName = "sampleRate") {
  assertIntegerType(sampleRate, argName);
  assertSampleRateRange(sampleRate, argName);
}
function assertSampleRateRange(sampleRate, argName = "sampleRate") {
  assertIntegerRange(sampleRate, argName, MIN_AUDIO_SAMPLE_RATE, MAX_AUDIO_SAMPLE_RATE);
}
function assertAudioInput(samples, sampleRate, options = {}, argName = "samples") {
  assertFloat32Array(samples, argName);
  assertSampleRate(sampleRate);
  assertSamples(samples, options.scanFinite !== false, argName);
}
function assertAudioSamples(samples, options = {}, argName = "samples", allowEmpty = false) {
  assertFloat32Array(samples, argName);
  if (!allowEmpty) {
    assertNonEmptySamples(samples, argName);
  }
  assertFiniteSamples(samples, options.scanFinite !== false, argName);
}
function assertFloat32Array(value, argName) {
  if (!(value instanceof Float32Array)) {
    throw refuseType(`${argName} must be a Float32Array`);
  }
}
function assertAudioChannels(channels, sampleRate, options = {}, argName = "channels") {
  if (!Array.isArray(channels)) {
    throw refuseType(`${argName} must be an array of Float32Array`);
  }
  requireListBudget(channels, argName);
  if (channels.length === 0) {
    throw refuse(`${argName} must not be empty`);
  }
  channels.forEach((channel, i) => {
    assertAudioInput(channel, sampleRate, options, `${argName}[${i}]`);
  });
}
function requireBoolean(value, argName) {
  if (typeof value !== "boolean") {
    throw refuseType(`${argName} must be a boolean`);
  }
  return value;
}
function optionalBoolean(value, argName, fallback) {
  return isAbsent(value) ? fallback : requireBoolean(value, argName);
}
function assertString(value, argName) {
  if (typeof value !== "string") {
    throw refuseType(`${argName} must be a string`);
  }
}
var C_INT_MIN = -2147483648;
var C_INT_MAX = 2147483647;
function assertInt32(value, argName) {
  assertBoundedInteger(value, argName, C_INT_MIN, C_INT_MAX);
}
function assertPositiveInteger(value, argName) {
  assertBoundedInteger(value, argName, 1, C_INT_MAX);
}
var CQT_MAX_HOP_LENGTH = 65536;
function assertCqtHopLength(value) {
  assertBoundedInteger(value, "hopLength", 1, CQT_MAX_HOP_LENGTH);
}
function assertIntegerValue(value, argName, min = C_INT_MIN, max = C_INT_MAX) {
  assertBoundedInteger(value, argName, min, max);
}
function assertBoundedInteger(value, argName, min, max) {
  assertIntegerType(value, argName);
  assertIntegerRange(value, argName, min, max);
}
function assertIntegerType(value, argName) {
  if (typeof value !== "number") {
    throw refuseType(`${argName} must be an integer`);
  }
}
function assertIntegerRange(value, argName, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw refuse(`${argName} must be an integer in [${min}, ${max}]`);
  }
}
function assertNonNegativeSafeInteger(value, argName) {
  assertBoundedInteger(value, argName, 0, Number.MAX_SAFE_INTEGER);
}
function toInt32Array(values, argName) {
  if (values instanceof Int32Array) {
    return values;
  }
  if (values === null || typeof values !== "object" || !Number.isInteger(values.length) || values.length < 0) {
    throw refuseType(`${argName} must be an Int32Array or an array of numbers`);
  }
  requireListBudget(values, argName);
  const out = new Int32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const element = values[i];
    assertInt32(element, `${argName}[${i}]`);
    out[i] = element;
  }
  return out;
}
var C_ABSENT = -1;
function resolveOptionalNonNegative(value, argName) {
  if (isAbsent(value)) {
    return C_ABSENT;
  }
  if (typeof value !== "number") {
    throw refuseType(`${argName} must be a number`);
  }
  if (!(Number.isFinite(value) && value >= 0)) {
    throw refuse(`${argName} must be finite and at least 0; omit it for the default`);
  }
  return value;
}
function assertKnownRequestKeys(requestName, request) {
  const shape = REQUEST_SHAPES[requestName];
  for (const key of Object.keys(request)) {
    if (shape.keys.includes(key)) {
      continue;
    }
    const owner = Object.entries({ ...shape.nested, ...shape.hints }).find(
      ([, keys]) => keys.includes(key)
    );
    throw refuseUnknownKey(key, shape.keys, owner && `${owner[0]}.${key}`);
  }
  for (const [field, keys] of Object.entries(shape.nested ?? {})) {
    const value = request[field];
    const list = Array.isArray(value) ? value : [value];
    if (Array.isArray(value)) {
      requireListBudget(value, field);
    }
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const path = Array.isArray(value) ? `${field}[${i}]` : field;
      if (!isNonArrayObject(item)) {
        continue;
      }
      assertDeclaredKeys(item, keys, path);
    }
  }
}
var POSITIONAL_KEYS = ["samples", "sampleRate"];
function bagKeys(keys) {
  return keys.filter((key) => !POSITIONAL_KEYS.includes(key));
}
function optionsBag(requestName, options) {
  const shape = REQUEST_SHAPES[requestName];
  for (const key of Object.keys(options ?? {})) {
    if (!shape.keys.includes(key)) {
      throw refuseUnknownKey(key, bagKeys(shape.keys));
    }
  }
  return options;
}
function requestObject(requestName, value, argName = "samples", requestOnly2 = false) {
  if (!isPlainRecord(value)) {
    if (requestOnly2) {
      throw refuseType(`request must be an object`);
    }
    assertAudioSamples(value, {}, argName);
    return value;
  }
  assertKnownRequestKeys(requestName, value);
  return value;
}
function toMatrix2D(data, rows, cols) {
  return { data, rows, cols };
}
function toMatrix2DByRows(data, rows) {
  return { data, rows, cols: rows > 0 ? data.length / rows : 0 };
}
function assertMatrix2D(value, argName, validate = true, dimensionsInNative = false) {
  if (!isNonArrayObject(value)) {
    throw refuseType(`${argName} must be a Matrix2D`);
  }
  const m = value;
  if (!(m.data instanceof Float32Array)) {
    throw refuseType(`${argName}.data must be a Float32Array`);
  }
  if (dimensionsInNative) {
    return m;
  }
  assertPositiveInteger(m.rows, `${argName}.rows`);
  assertPositiveInteger(m.cols, `${argName}.cols`);
  const expected = m.rows * m.cols;
  if (m.data.length !== expected) {
    throw refuse(`${argName}.data length must equal rows * cols`);
  }
  if (validate) {
    assertFiniteValues(m.data, `${argName}.data`);
  }
  return m;
}
function requireToken(value, argName, tokens, fallback) {
  return optionalToken(value, argName, tokens) ?? fallback;
}
function assertClosedToken(value, allowed, argName) {
  if (typeof value !== "string") {
    throw refuseType(`${argName} must be one of ${allowed.join(", ")}`);
  }
  if (!allowed.includes(value)) {
    throw refuse(`${argName} must be one of ${allowed.join(", ")}`);
  }
}
function optionalToken(value, argName, tokens) {
  if (isAbsent(value)) {
    return void 0;
  }
  assertClosedToken(value, tokens, argName);
  return value;
}
function tuningCentsFromNative(semitoneFraction) {
  return semitoneFraction * 100;
}
function assertNoExtraArguments(args, from) {
  for (let i = from; i < args.length; i++) {
    if (args[i] !== void 0) {
      throw refuseType(`unexpected argument after the request object`);
    }
  }
}
function sampleOneShot(requestName, args, checkShape) {
  const first = args[0];
  let request;
  if (first instanceof Float32Array || !isPlainRecord(first)) {
    if (args.length > 3) {
      throw refuseType(`expected (samples, sampleRate, options?)`);
    }
    const options = args[2] ?? {};
    if (!isPlainRecord(options)) {
      throw refuseType(`options must be an object`);
    }
    for (const key of POSITIONAL_KEYS) {
      if (Object.keys(options).includes(key)) {
        throw refuseUnknownKey(key, bagKeys(REQUEST_SHAPES[requestName].keys));
      }
    }
    optionsBag(requestName, options);
    request = { ...options, samples: first, sampleRate: args[1] };
  } else {
    assertNoExtraArguments(args, 1);
    assertKnownRequestKeys(requestName, first);
    request = first;
  }
  const samples = request.samples;
  const acceptsSampleArray = requestName === "extractPercussiveEvents" || requestName === "renderPercussiveEvents";
  if (!acceptsSampleArray || !Array.isArray(samples)) {
    assertFloat32Array(samples, "samples");
  }
  const sampleRate = request.sampleRate;
  assertIntegerType(sampleRate, "sampleRate");
  const normalized = request;
  checkShape?.(normalized);
  assertSampleRateRange(sampleRate);
  return normalized;
}
function requestOnly(requestName, args) {
  const request = args[0];
  if (!isPlainRecord(request)) {
    throw refuseType(`request must be an object`);
  }
  assertNoExtraArguments(args, 1);
  assertKnownRequestKeys(requestName, request);
  return request;
}

// src/audio_codec.ts
function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}
function normalizeReadAudioTags(args) {
  let data;
  const first = args[0];
  const isRawBuffer = first instanceof ArrayBuffer || typeof SharedArrayBuffer !== "undefined" && first instanceof SharedArrayBuffer;
  if (isPlainRecord(first) && !isRawBuffer) {
    const request = requestOnly("readAudioTags", args);
    data = hasOwn(request, "data") ? request.data : void 0;
  } else {
    if (args.length > 1) {
      throw refuseType("expected readAudioTags(data) or readAudioTags({ data })");
    }
    data = args[0];
  }
  if (data === void 0 || data === null) {
    throw refuseType("data is required");
  }
  if (!(data instanceof Uint8Array)) {
    throw refuseType("data must be a Uint8Array");
  }
  return { data };
}
function assertAudioChannelArray(channels) {
  if (!Array.isArray(channels)) {
    throw refuseType("channels must be an array of Float32Array");
  }
}
function assertAudioChannelTypes(channels) {
  requireListBudget(channels, "channels");
  for (const [index, channel] of channels.entries()) {
    assertFloat32Array(channel, `channels[${index}]`);
  }
}
function normalizeEncodeAudio(args) {
  let request;
  if (Array.isArray(args[0]) || args.length > 1 && !isPlainRecord(args[0])) {
    if (args.length > 3) {
      throw refuseType("expected encodeAudio(channels, sampleRate, options)");
    }
    const channels = args[0];
    const sampleRate = args[1];
    const rawOptions = args[2] ?? {};
    if (!isPlainRecord(rawOptions)) {
      throw refuseType("options must be an object");
    }
    assertKnownRequestKeys("encodeAudio", rawOptions);
    for (const key of ["channels", "sampleRate"]) {
      if (hasOwn(rawOptions, key)) {
        throw refuseUnknownKey(key, ["bitDepth", "format", "quality", "tags"]);
      }
    }
    request = { ...rawOptions, channels, sampleRate };
  } else {
    request = requestOnly("encodeAudio", args);
  }
  if (!hasOwn(request, "channels") || request.channels === void 0) {
    throw refuseType("channels is required");
  }
  if (!hasOwn(request, "sampleRate") || request.sampleRate === void 0) {
    throw refuseType("sampleRate is required");
  }
  if (!hasOwn(request, "format") || request.format === void 0 || request.format === null) {
    throw refuseType("format is required");
  }
  assertAudioChannelArray(request.channels);
  if (typeof request.sampleRate !== "number") {
    throw refuseType("sampleRate must be an integer");
  }
  if (typeof request.format !== "string") {
    throw refuseType("format must be a string");
  }
  if (request.bitDepth !== void 0 && request.bitDepth !== null) {
    if (typeof request.bitDepth !== "number") {
      throw refuseType("bitDepth must be an integer");
    }
  }
  if (request.quality !== void 0 && request.quality !== null) {
    if (typeof request.quality !== "number") {
      throw refuseType("quality must be a number");
    }
  }
  if (request.tags !== void 0 && request.tags !== null) {
    if (!isPlainRecord(request.tags)) {
      throw refuseType("tags must be an object of string values");
    }
    for (const [key, value] of Object.entries(request.tags)) {
      if (typeof value !== "string") {
        throw refuseType(`tags.${key} must be a string`);
      }
    }
  }
  assertAudioChannelTypes(request.channels);
  assertSampleRate(request.sampleRate);
  assertAudioChannels(request.channels, request.sampleRate);
  if (request.bitDepth !== void 0 && request.bitDepth !== null) {
    assertBoundedInteger(request.bitDepth, "bitDepth", -2147483648, 2147483647);
    if (request.bitDepth === 0) {
      throw refuse("bitDepth must not be 0; omit it for the format default");
    }
  }
  if (request.quality !== void 0 && request.quality !== null) {
    assertFloatValue(request.quality, "quality");
  }
  return request;
}
function readAudioTags(...args) {
  return withEntry("readAudioTags", () => {
    const request = normalizeReadAudioTags(args);
    return getSonareModule().readAudioTags(request.data);
  });
}
function encodeAudio(...args) {
  return withEntry("encodeAudio", () => {
    const request = normalizeEncodeAudio(args);
    return getSonareModule().encodeAudio(request.channels, request.sampleRate, request);
  });
}

// src/internal/memory_budget.ts
var MIB = 1024 * 1024;
var ceilMib = (bytes) => (Math.ceil(bytes / MIB * 10) / 10).toFixed(1);
var floorMib = (bytes) => (Math.floor(bytes / MIB * 10) / 10).toFixed(1);
function sizeText(need, n) {
  if (!need.samples) {
    return `${n}`;
  }
  if (need.sampleRate === void 0) {
    return `${n} samples`;
  }
  return `${n} samples (${(n / need.sampleRate).toFixed(2)} s at ${need.sampleRate} Hz)`;
}
function longestText(need, m) {
  if (!need.samples) {
    return `${m}`;
  }
  if (need.sampleRate === void 0) {
    return `${m} samples`;
  }
  return `${m} samples (${(Math.floor(m / need.sampleRate * 100) / 100).toFixed(2)} s)`;
}
function largestFitting(need, n, headroom) {
  let lo = -1;
  let hi = Math.floor(n);
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (need.bytes(mid) <= headroom) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return lo;
}
function requireHeadroom(need, beforeRefusal) {
  const bytes = need.bytes(need.size);
  const headroom = getSonareModule().sonareHeapHeadroom(bytes);
  if (bytes <= headroom) {
    return;
  }
  beforeRefusal?.();
  let text = `${need.subject} is ${sizeText(need, need.size)} and needs ${need.measured ? "at least " : ""}${ceilMib(bytes)} MiB, more than the ${floorMib(headroom)} MiB available`;
  if (need.monotone) {
    const m = largestFitting(need, need.size, headroom);
    if (m >= 0) {
      text += `; the ${need.samples ? "longest" : "largest"} accepted is ${longestText(need, m)}`;
    }
  }
  throw refuse(text);
}
function nameOutOfMemory(error, need) {
  if (isSonareError(error) && error.code === ErrorCode.OutOfMemory) {
    return codedError(
      ErrorCode.OutOfMemory,
      `Out of memory; ${need.subject} is ${sizeText(need, need.size)}`,
      { cause: error }
    );
  }
  return error;
}
function withHeapNeed(need, call, beforeRefusal) {
  requireHeadroom(need, beforeRefusal);
  let result;
  try {
    result = call();
  } catch (error) {
    throw nameOutOfMemory(error, need);
  }
  if (result instanceof Promise) {
    return result.catch((error) => {
      throw nameOutOfMemory(error, need);
    });
  }
  return result;
}
function sampleNeed(subject, length, sampleRate, bytes) {
  return { subject, size: length, sampleRate, samples: true, bytes, monotone: true };
}
function withHeapNeedWhen(applies, need, call, beforeRefusal) {
  return applies ? withHeapNeed(need, call, beforeRefusal) : call();
}
function withMonoHeap(samples, sampleRate, buffers, call, subject = "samples") {
  return withHeapNeed(
    sampleNeed(subject, samples.length, sampleRate, (n) => 4 * buffers * n),
    call
  );
}
function withPairHeap(left, right, sampleRate, buffers, call, subject = "left") {
  return withHeapNeedWhen(
    left.length === right.length,
    sampleNeed(subject, left.length, sampleRate, (n) => 8 * buffers * n),
    call
  );
}
function withChannelsHeap(channels, sampleRate, buffers, call, subject = "channels") {
  const length = channels.length === 0 ? 0 : channels[0].length;
  return withHeapNeedWhen(
    channels.every((channel) => channel.length === length),
    sampleNeed(subject, length, sampleRate, (n) => 4 * buffers * channels.length * n),
    call
  );
}
function withValuesHeap(values, buffers, call, subject = "values") {
  return withHeapNeed(
    { subject, size: values.length, bytes: (n) => 4 * buffers * n, monotone: true },
    call
  );
}
var MAX_OFFLINE_AUDIO_SAMPLES = 5e8;
var MAX_STFT_N_FFT = 524288;
function stftBins(nFft, hopLength) {
  if (typeof nFft !== "number" || !Number.isInteger(nFft) || nFft < 2 || nFft > MAX_STFT_N_FFT) {
    return void 0;
  }
  if (nFft % 2 !== 0) {
    return void 0;
  }
  if (typeof hopLength !== "number" || !Number.isInteger(hopLength) || hopLength < 1 || hopLength > 2147483647) {
    return void 0;
  }
  return nFft / 2 + 1;
}
var stftFrames = (n, hopLength) => 1 + Math.floor(n / hopLength);

// src/feature_core.ts
function tone(...args) {
  return withEntry("tone", () => {
    const r = requestOnly("tone", args.length === 0 ? [{}] : args);
    const frequencyHz = r.frequencyHz ?? 440;
    const durationSec = r.durationSec ?? 1;
    assertFloatFields({ frequencyHz, durationSec });
    return getSonareModule().tone(
      frequencyHz,
      r.sampleRate ?? 22050,
      durationSec,
      r.phase ?? 0,
      r.amplitude ?? 1
    );
  });
}
function chirp(...args) {
  return withEntry("chirp", () => {
    const r = requestOnly("chirp", args.length === 0 ? [{}] : args);
    const fminHz = r.fminHz ?? 440;
    const fmaxHz = r.fmaxHz ?? 880;
    const durationSec = r.durationSec ?? 1;
    assertFloatFields({ fminHz, fmaxHz, durationSec });
    return getSonareModule().chirp(
      fminHz,
      fmaxHz,
      r.sampleRate ?? 22050,
      durationSec,
      optionalBoolean(r.linear, "linear", false)
    );
  });
}
function clicks(...args) {
  return withEntry("clicks", () => {
    const r = requestOnly("clicks", args);
    assertFloat32Array(r.times, "times");
    const frequencyHz = r.frequencyHz ?? 1e3;
    const clickDurationSec = r.clickDurationSec ?? 0.1;
    assertFloatFields({ frequencyHz, clickDurationSec });
    const times = r.times;
    const sampleRate = r.sampleRate ?? 22050;
    const length = r.length;
    const call = () => getSonareModule().clicks(times, sampleRate, length, frequencyHz, clickDurationSec);
    if (length === void 0 || length === null || length === 0) {
      return withHeapNeed(
        { subject: "times", size: times.length, bytes: (n) => 4 * n, monotone: true },
        call
      );
    }
    return withHeapNeedWhen(
      isCount(length, MAX_OFFLINE_AUDIO_SAMPLES),
      sampleNeed(
        "length",
        length,
        typeof sampleRate === "number" ? sampleRate : void 0,
        (n) => 4 * times.length + 4 * n
      ),
      call
    );
  });
}
function hzToMel(hz) {
  return withEntry("hzToMel", () => {
    assertNumber(hz, "hz");
    return getSonareModule().hzToMel(hz);
  });
}
function melToHz(mel) {
  return withEntry("melToHz", () => {
    assertNumber(mel, "mel");
    return getSonareModule().melToHz(mel);
  });
}
function hzToMidi(hz) {
  return withEntry("hzToMidi", () => {
    assertNumber(hz, "hz");
    return getSonareModule().hzToMidi(hz);
  });
}
function midiToHz(midi) {
  return withEntry("midiToHz", () => {
    assertNumber(midi, "midi");
    return getSonareModule().midiToHz(midi);
  });
}
function hzToNote(hz) {
  return withEntry("hzToNote", () => {
    assertNumber(hz, "hz");
    return getSonareModule().hzToNote(hz);
  });
}
function noteToHz(note) {
  return withEntry("noteToHz", () => {
    assertString(note, "note");
    return getSonareModule().noteToHz(note);
  });
}
function framesToTime(frames, sampleRate = 22050, hopLength = 512) {
  return withEntry("framesToTime", () => {
    assertIntegerType(frames, "frames");
    assertIntegerType(sampleRate, "sampleRate");
    return getSonareModule().framesToTime(frames, sampleRate, hopLength);
  });
}
function timeToFrames(timeSec, sampleRate = 22050, hopLength = 512) {
  return withEntry("timeToFrames", () => {
    assertNumber(timeSec, "timeSec");
    assertIntegerType(sampleRate, "sampleRate");
    return getSonareModule().timeToFrames(timeSec, sampleRate, hopLength);
  });
}
function resolveOptionalFft(nFft) {
  if (isAbsent(nFft)) {
    return 0;
  }
  assertIntegerValue(nFft, "nFft");
  if (nFft === 0) {
    throw refuse("nFft must not be 0; omit it for no centring");
  }
  assertPositiveInteger(nFft, "nFft");
  return nFft;
}
function framesToSamples(frames, hopLength = 512, nFft) {
  return withEntry("framesToSamples", () => {
    assertIntegerType(frames, "frames");
    assertPositiveInteger(hopLength, "hopLength");
    const fft = resolveOptionalFft(nFft);
    return getSonareModule().framesToSamples(frames, hopLength, fft);
  });
}
function samplesToFrames(samples, hopLength = 512, nFft) {
  return withEntry("samplesToFrames", () => {
    assertIntegerType(samples, "samples");
    assertPositiveInteger(hopLength, "hopLength");
    const fft = resolveOptionalFft(nFft);
    return getSonareModule().samplesToFrames(samples, hopLength, fft);
  });
}
var MAX_TEMPOGRAM_WIN_LENGTH = 384 * 32;
var MAX_INT32 = 2147483647;
var isCount = (value, max = MAX_INT32) => Number.isInteger(value) && value >= 1 && value <= max;
var isTempogramWindow = (value) => Number.isInteger(value) && value >= 2 && value <= MAX_TEMPOGRAM_WIN_LENGTH;
function convertElementwise(values, convert) {
  if (values instanceof Float32Array) {
    return convert(values);
  }
  if (!isNonArrayObject(values)) {
    throw refuseType("values must be a Float32Array or a Matrix2D");
  }
  const matrix = assertMatrix2D(values, "values", false);
  return { data: convert(matrix.data), rows: matrix.rows, cols: matrix.cols };
}
function powerToDb(...args) {
  return withEntry("powerToDb", () => {
    const r = requestOnly("powerToDb", args);
    return convertElementwise(
      r.values,
      (data) => withValuesHeap(
        data,
        2,
        () => getSonareModule().powerToDb(data, r.ref ?? 1, r.amin ?? 1e-10, r.topDb ?? 80)
      )
    );
  });
}
function amplitudeToDb(...args) {
  return withEntry("amplitudeToDb", () => {
    const r = requestOnly("amplitudeToDb", args);
    return convertElementwise(
      r.values,
      (data) => withValuesHeap(
        data,
        2,
        () => getSonareModule().amplitudeToDb(data, r.ref ?? 1, r.amin ?? 1e-5, r.topDb ?? 80)
      )
    );
  });
}
function dbToPower(...args) {
  return withEntry("dbToPower", () => {
    const r = requestOnly("dbToPower", args);
    assertNumber(r.ref ?? 1, "ref");
    return convertElementwise(
      r.values,
      (data) => withValuesHeap(data, 2, () => getSonareModule().dbToPower(data, r.ref ?? 1))
    );
  });
}
function dbToAmplitude(...args) {
  return withEntry("dbToAmplitude", () => {
    const r = requestOnly("dbToAmplitude", args);
    assertNumber(r.ref ?? 1, "ref");
    return convertElementwise(
      r.values,
      (data) => withValuesHeap(data, 2, () => getSonareModule().dbToAmplitude(data, r.ref ?? 1))
    );
  });
}
function preemphasis(...args) {
  return withEntry("preemphasis", () => {
    const r = sampleOneShot("preemphasis", args);
    assertAudioSamples(r.samples, r, "samples", true);
    return withMonoHeap(
      r.samples,
      void 0,
      2,
      () => getSonareModule().preemphasis(r.samples, r.coef ?? 0.97, r.zi ?? null)
    );
  });
}
function deemphasis(...args) {
  return withEntry("deemphasis", () => {
    const r = sampleOneShot("deemphasis", args);
    assertAudioSamples(r.samples, r, "samples", true);
    return withMonoHeap(
      r.samples,
      void 0,
      2,
      () => getSonareModule().deemphasis(r.samples, r.coef ?? 0.97, r.zi ?? null)
    );
  });
}
function trimSilence(...args) {
  return withEntry("trimSilence", () => {
    const r = sampleOneShot("trimSilence", args);
    assertAudioSamples(r.samples, r);
    return withMonoHeap(
      r.samples,
      void 0,
      1,
      () => getSonareModule().trimSilence(
        r.samples,
        r.topDb ?? 60,
        r.frameLength ?? 2048,
        r.hopLength ?? 512
      )
    );
  });
}
function splitSilence(...args) {
  return withEntry("splitSilence", () => {
    const r = sampleOneShot("splitSilence", args);
    assertAudioSamples(r.samples, r);
    return withMonoHeap(
      r.samples,
      void 0,
      1,
      () => getSonareModule().splitSilence(
        r.samples,
        r.topDb ?? 60,
        r.frameLength ?? 2048,
        r.hopLength ?? 512
      )
    );
  });
}
function assertCommonSignals(signals) {
  if (Array.isArray(signals)) {
    requireListBudget(signals, "signals");
    signals.forEach((signal, i) => {
      assertAudioSamples(signal, {}, `signals[${i}]`);
    });
  }
}
function splitSilenceCommon(...args) {
  return withEntry("splitSilenceCommon", () => {
    const r = requestOnly("splitSilenceCommon", args);
    assertCommonSignals(r.signals);
    return getSonareModule().splitSilenceCommon(
      r.signals,
      r.topDb ?? 60,
      r.frameLength ?? 2048,
      r.hopLength ?? 512,
      void 0
    );
  });
}
function splitSilenceCommonWithReport(...args) {
  return withEntry("splitSilenceCommonWithReport", () => {
    const r = requestOnly(
      "splitSilenceCommonWithReport",
      args
    );
    assertCommonSignals(r.signals);
    return getSonareModule().splitSilenceCommon(
      r.signals,
      r.topDb ?? 60,
      r.frameLength ?? 2048,
      r.hopLength ?? 512,
      true
    );
  });
}
function frameSignal(...args) {
  return withEntry("frameSignal", () => {
    const r = sampleOneShot("frameSignal", args);
    assertAudioSamples(r.samples, r, "samples", true);
    const { frameLength, hopLength } = r;
    const { nFrames, frames } = withHeapNeedWhen(
      isCount(frameLength) && isCount(hopLength),
      sampleNeed(
        "samples",
        r.samples.length,
        void 0,
        // The input copy and the returned frames.
        (n) => 4 * n + 4 * frameLength * (n < frameLength ? 0 : Math.floor((n - frameLength) / hopLength) + 1)
      ),
      () => getSonareModule().frameSignal(r.samples, frameLength, hopLength)
    );
    const data = new Float32Array(frames.length);
    for (let f = 0; f < nFrames; f++) {
      for (let i = 0; i < r.frameLength; i++) {
        data[i * nFrames + f] = frames[f * r.frameLength + i];
      }
    }
    return toMatrix2D(data, r.frameLength, nFrames);
  });
}
function padCenter(...args) {
  return withEntry("padCenter", () => {
    const r = requestOnly("padCenter", args);
    assertFloat32Array(r.values, "values");
    const values = r.values;
    const targetSize = r.targetSize;
    const call = () => getSonareModule().padCenter(values, targetSize, r.padValue ?? 0);
    return withHeapNeedWhen(
      Number.isInteger(targetSize) && targetSize >= values.length && targetSize <= 4294967295,
      {
        subject: "targetSize",
        size: targetSize,
        bytes: (n) => 4 * (values.length + n),
        monotone: true
      },
      call
    );
  });
}
function fixLength(...args) {
  return withEntry("fixLength", () => {
    const r = requestOnly("fixLength", args);
    assertFloat32Array(r.values, "values");
    const values = r.values;
    const call = () => getSonareModule().fixLength(values, r.targetSize, r.padValue ?? 0);
    if (!Number.isInteger(r.targetSize) || r.targetSize < 0 || r.targetSize > 4294967295) {
      return call();
    }
    return withHeapNeed(
      {
        subject: "targetSize",
        size: r.targetSize,
        bytes: (n) => 4 * (values.length + n),
        monotone: true
      },
      call
    );
  });
}
function fixFrames(...args) {
  return withEntry("fixFrames", () => {
    const r = requestOnly("fixFrames", args);
    const frames = toInt32Array(r.frames, "frames");
    const xMin = r.xMin ?? 0;
    const xMax = resolveOptionalNonNegative(r.xMax, "xMax");
    const pad = requireBoolean(r.pad ?? true, "pad");
    return withHeapNeed(
      { subject: "frames", size: frames.length, bytes: (n) => 8 * n + 8, monotone: true },
      () => getSonareModule().fixFrames(frames, xMin, xMax, pad)
    );
  });
}
function onsetBacktrack(...args) {
  return withEntry("onsetBacktrack", () => {
    const r = requestOnly("onsetBacktrack", args);
    const events = toInt32Array(r.events, "events");
    assertFloat32Array(r.energy, "energy");
    const energy = r.energy;
    return withHeapNeed(
      {
        subject: "events",
        size: events.length,
        bytes: (n) => 8 * n + 4 * energy.length,
        monotone: true
      },
      () => getSonareModule().onsetBacktrack(events, energy)
    );
  });
}
function peakPick(...args) {
  return withEntry("peakPick", () => {
    const r = requestOnly("peakPick", args);
    assertFloat32Array(r.values, "values");
    assertNonNegativeSafeInteger(r.preMax, "preMax");
    assertNonNegativeSafeInteger(r.postMax, "postMax");
    assertNonNegativeSafeInteger(r.preAvg, "preAvg");
    assertNonNegativeSafeInteger(r.postAvg, "postAvg");
    assertNonNegativeSafeInteger(r.wait, "wait");
    assertFloatValue(r.delta, "delta");
    const values = r.values;
    return withValuesHeap(
      values,
      1,
      () => getSonareModule().peakPick(values, r.preMax, r.postMax, r.preAvg, r.postAvg, r.delta, r.wait)
    );
  });
}
var NORM_TOKENS = ["max", "l1", "l2", "power"];
function vectorNormalize(...args) {
  return withEntry("vectorNormalize", () => {
    const r = requestOnly("vectorNormalize", args);
    assertFloat32Array(r.values, "values");
    const norm = requireToken(r.norm, "norm", NORM_TOKENS, "max");
    const values = r.values;
    return withValuesHeap(
      values,
      2,
      () => getSonareModule().vectorNormalize(values, NORM_TOKENS.indexOf(norm), r.threshold ?? 0)
    );
  });
}
var PCEN_OPTION_KEYS = [
  "sampleRate",
  "hopLength",
  "timeConstant",
  "gain",
  "bias",
  "power",
  "eps"
];
function pcen(...args) {
  return withEntry("pcen", () => {
    const r = requestOnly("pcen", args);
    const values = assertMatrix2D(r.values, "values", false, true);
    const options = {};
    for (const key of PCEN_OPTION_KEYS) {
      if (!isAbsent(r[key])) {
        options[key] = r[key];
      }
    }
    const out = withValuesHeap(
      values.data,
      2,
      () => getSonareModule().pcen(values.data, values.rows, values.cols, options)
    );
    return toMatrix2D(out, values.rows, values.cols);
  });
}
function tonnetz(...args) {
  return withEntry("tonnetz", () => {
    const r = requestOnly("tonnetz", args);
    const chromagram = assertMatrix2D(r.chromagram, "chromagram");
    const out = withHeapNeed(
      {
        subject: "chromagram",
        size: chromagram.data.length,
        bytes: (n) => 4 * n + 24 * chromagram.cols,
        monotone: true
      },
      () => getSonareModule().tonnetz(chromagram.data, chromagram.rows, chromagram.cols)
    );
    return toMatrix2D(out, 6, chromagram.cols);
  });
}
var TEMPOGRAM_MODES = ["autocorrelation", "cosine"];
function tempogram(...args) {
  return withEntry("tempogram", () => {
    const r = requestOnly("tempogram", args);
    assertFloat32Array(r.onsetEnvelope, "onsetEnvelope");
    const mode = requireToken(r.mode, "mode", TEMPOGRAM_MODES, "autocorrelation");
    const onsetEnvelope = r.onsetEnvelope;
    const hopLength = r.hopLength ?? 512;
    const winLength = r.winLength ?? 384;
    const centered = r.center === void 0 || r.center === null || r.center === true;
    const native = withHeapNeedWhen(
      isTempogramWindow(winLength) && isCount(hopLength),
      {
        subject: "onsetEnvelope",
        size: onsetEnvelope.length,
        // The input copy and the returned lags; an uncentred window keeps only the full ones.
        bytes: (n) => 4 * n + 4 * winLength * (centered ? n : Math.max(0, n - winLength + 1)),
        monotone: true
      },
      () => getSonareModule().tempogram(
        onsetEnvelope,
        r.sampleRate ?? 22050,
        hopLength,
        winLength,
        mode,
        r.center ?? true,
        r.norm ?? true
      )
    );
    return toMatrix2DByRows(native.data, native.winLength);
  });
}
function cyclicTempogram(...args) {
  return withEntry("cyclicTempogram", () => {
    const r = requestOnly("cyclicTempogram", args);
    assertFloat32Array(r.onsetEnvelope, "onsetEnvelope");
    const onsetEnvelope = r.onsetEnvelope;
    const hopLength = r.hopLength ?? 512;
    const winLength = r.winLength ?? 384;
    const nBins = r.nBins === void 0 || r.nBins === null ? 60 : r.nBins;
    const native = withHeapNeedWhen(
      isTempogramWindow(winLength) && isCount(hopLength) && isCount(nBins),
      {
        subject: "onsetEnvelope",
        size: onsetEnvelope.length,
        // The input copy, the returned bins and the Fourier magnitudes folded into them.
        bytes: (n) => 4 * n + 4 * nBins * n + 4 * (Math.floor(winLength / 2) + 1) * n,
        monotone: true
      },
      () => getSonareModule().cyclicTempogram(
        onsetEnvelope,
        r.sampleRate,
        hopLength,
        winLength,
        r.bpmMin,
        r.nBins
      )
    );
    return toMatrix2DByRows(native.data, native.nBins);
  });
}
function plp(...args) {
  return withEntry("plp", () => {
    const r = requestOnly("plp", args);
    assertFloat32Array(r.onsetEnvelope, "onsetEnvelope");
    const onsetEnvelope = r.onsetEnvelope;
    const sampleRate = r.sampleRate ?? 22050;
    const hopLength = r.hopLength ?? 512;
    const winLength = r.winLength ?? 384;
    return withHeapNeedWhen(
      isCount(sampleRate) && isCount(hopLength) && isTempogramWindow(winLength),
      {
        subject: "onsetEnvelope",
        size: onsetEnvelope.length,
        // The input copy, the returned curve and the complex Fourier tempogram held beside it.
        bytes: (n) => 8 * n + 8 * (Math.floor(winLength / 2) + 1) * n,
        monotone: true
      },
      () => getSonareModule().plp(onsetEnvelope, sampleRate, hopLength, r.bpmMin, r.bpmMax, winLength)
    );
  });
}

// src/feature_decompose.ts
function assertSquare(matrix, argName) {
  if (matrix.rows !== matrix.cols) {
    throw refuse(`${argName} must be square`);
  }
}
var MAX_INT322 = 2147483647;
function segmentCrossSimilarity(...args) {
  return withEntry("segmentCrossSimilarity", () => {
    const r = requestOnly("segmentCrossSimilarity", args);
    const x = assertMatrix2D(r.x, "x");
    const y = assertMatrix2D(r.y, "y");
    if (x.rows !== y.rows) {
      throw refuse("feature dimensions must match");
    }
    const call = () => getSonareModule().segmentCrossSimilarity(
      x.data,
      x.rows,
      x.cols,
      y.data,
      y.rows,
      y.cols,
      r.k,
      r.metric ?? "cosine",
      r.mode ?? "connectivity"
    );
    const native = x.cols * y.cols > MAX_INT322 ? call() : withHeapNeed(
      {
        subject: "x.cols",
        size: x.cols,
        bytes: (n) => 4 * (x.rows * n + y.data.length + n * y.cols),
        monotone: true
      },
      call
    );
    return toMatrix2D(native.values, native.rows, native.cols);
  });
}
function segmentRecurrenceMatrix(...args) {
  return withEntry("segmentRecurrenceMatrix", () => {
    const r = requestOnly("segmentRecurrenceMatrix", args);
    const sym = optionalBoolean(r.sym, "sym", false);
    const data = assertMatrix2D(r.data, "data");
    const call = () => getSonareModule().segmentRecurrenceMatrix(
      data.data,
      data.rows,
      data.cols,
      r.k,
      r.width ?? 1,
      sym,
      r.metric ?? "euclidean",
      r.mode ?? "connectivity"
    );
    const native = data.cols * data.cols > MAX_INT322 ? call() : withHeapNeed(
      {
        subject: "data.cols",
        size: data.cols,
        bytes: (n) => 4 * (data.rows * n + n * n),
        monotone: true
      },
      call
    );
    return toMatrix2D(native.values, native.rows, native.cols);
  });
}
function segmentRecurrenceToLag(...args) {
  return withEntry("segmentRecurrenceToLag", () => {
    const r = requestOnly("segmentRecurrenceToLag", args);
    const pad = optionalBoolean(r.pad, "pad", true);
    const recurrence = assertMatrix2D(r.recurrence, "recurrence", false);
    assertSquare(recurrence, "recurrence");
    const native = withHeapNeed(
      {
        subject: "recurrence.cols",
        size: recurrence.cols,
        bytes: (n) => 4 * (n * n + (pad ? 2 : 1) * n * n),
        monotone: true
      },
      () => getSonareModule().segmentRecurrenceToLag(recurrence.data, recurrence.rows, pad)
    );
    return toMatrix2D(native.values, native.rows, native.cols);
  });
}
function segmentLagToRecurrence(...args) {
  return withEntry("segmentLagToRecurrence", () => {
    const r = requestOnly("segmentLagToRecurrence", args);
    const lag = assertMatrix2D(r.lag, "lag", false);
    const native = withHeapNeed(
      {
        subject: "lag.cols",
        size: lag.cols,
        bytes: (n) => 4 * (lag.rows * n + n * n),
        monotone: true
      },
      () => getSonareModule().segmentLagToRecurrence(lag.data, lag.cols, lag.rows)
    );
    return toMatrix2D(native.values, native.rows, native.cols);
  });
}
function segmentSubsegment(...args) {
  return withEntry("segmentSubsegment", () => {
    const r = requestOnly("segmentSubsegment", args);
    const data = assertMatrix2D(r.data, "data");
    const boundaries = toInt32Array(r.boundaries, "boundaries");
    return withHeapNeed(
      {
        subject: "data",
        size: data.data.length,
        bytes: (n) => 4 * n + 8 * boundaries.length,
        monotone: true
      },
      () => getSonareModule().segmentSubsegment(
        data.data,
        data.rows,
        data.cols,
        boundaries,
        r.nSegments ?? 4
      )
    );
  });
}
function segmentAgglomerative(...args) {
  return withEntry("segmentAgglomerative", () => {
    const r = requestOnly("segmentAgglomerative", args);
    const data = assertMatrix2D(r.data, "data");
    const call = () => getSonareModule().segmentAgglomerative(
      data.data,
      data.rows,
      data.cols,
      r.k,
      r.linkage ?? "average"
    );
    const k = r.k;
    if (!Number.isInteger(k) || k < 1 || k > MAX_INT322) {
      return call();
    }
    return withHeapNeed(
      {
        subject: "data.cols",
        size: data.cols,
        bytes: (n) => k < n ? 4 * (data.rows * n + n * n) : 4 * (data.rows * n + n),
        monotone: true
      },
      call
    );
  });
}
function segmentPathEnhance(...args) {
  return withEntry("segmentPathEnhance", () => {
    const r = requestOnly("segmentPathEnhance", args);
    const recurrence = assertMatrix2D(r.recurrence, "recurrence", false);
    assertSquare(recurrence, "recurrence");
    const native = withHeapNeed(
      {
        subject: "recurrence.cols",
        size: recurrence.cols,
        bytes: (n) => 8 * n * n,
        monotone: true
      },
      () => getSonareModule().segmentPathEnhance(
        recurrence.data,
        recurrence.rows,
        r.win,
        r.maxRatio ?? 2,
        r.minRatio ?? 0,
        r.nFilters ?? 7
      )
    );
    return toMatrix2D(native.values, native.rows, native.cols);
  });
}

// src/internal/fft_options.ts
function resolveFftOptions(nFft, hopLength) {
  return {
    nFft: nFft === void 0 ? 2048 : nFft,
    hopLength: hopLength === void 0 ? 512 : hopLength
  };
}
var AUTO_HOP = 0;
function resolveResynthesisHop(hopLength) {
  if (hopLength === void 0) {
    return AUTO_HOP;
  }
  assertPositiveInteger(hopLength, "hopLength");
  return hopLength;
}

// src/feature_inverse.ts
function resolveInverseFftOptions(nFft, hopLength) {
  assertIntegerValue(nFft, "nFft");
  return {
    nFft: resolveFftOptions(nFft, void 0).nFft,
    hopLength: resolveResynthesisHop(hopLength)
  };
}
var MAX_MEL_INVERSE_FRAMES = 4096;
var MAX_MEL_INVERSE_N_FFT = 8192;
function reconstructedSamples(frames, nFft, hopLength) {
  const hop = hopLength !== 0 ? hopLength : Math.max(1, Math.floor(nFft / 4));
  return Math.max(0, frames - 1) * hop;
}
function melToStft(...args) {
  return withEntry("melToStft", () => {
    const r = requestOnly("melToStft", args);
    const sampleRate = r.sampleRate ?? 22050;
    const power = assertMatrix2D(r.power, "power", false);
    const nFft = r.nFft ?? 2048;
    const fminHz = r.fminHz ?? 0;
    const fmaxHz = r.fmaxHz ?? 0;
    assertNumber(fminHz, "fminHz");
    assertOptionalFmaxNotZero(r.fmaxHz);
    const call = () => getSonareModule().melToStft(
      power.data,
      power.rows,
      power.cols,
      sampleRate,
      nFft,
      fminHz,
      fmaxHz,
      r.htk ?? false
    );
    const inDomain = Number.isInteger(nFft) && nFft >= 1 && nFft <= MAX_MEL_INVERSE_N_FFT && power.cols <= MAX_MEL_INVERSE_FRAMES;
    const native = inDomain ? withHeapNeed(
      {
        subject: "power",
        size: power.cols,
        bytes: (n) => 4 * power.rows * n + 4 * (Math.floor(nFft / 2) + 1) * n,
        monotone: true
      },
      call
    ) : call();
    return toMatrix2D(native.magnitude, native.nBins, native.nFrames);
  });
}
function melToAudio(...args) {
  return withEntry("melToAudio", () => {
    const r = requestOnly("melToAudio", args);
    const sampleRate = r.sampleRate ?? 22050;
    const power = assertMatrix2D(r.power, "power", false);
    const fft = resolveInverseFftOptions(r.nFft ?? 2048, r.hopLength);
    const nIter = r.nIter ?? 32;
    assertInt32(nIter, "nIter");
    const fminHz = r.fminHz ?? 0;
    const fmaxHz = r.fmaxHz ?? 0;
    assertNumber(fminHz, "fminHz");
    assertOptionalFmaxNotZero(r.fmaxHz);
    const call = () => getSonareModule().melToAudio(
      power.data,
      power.rows,
      power.cols,
      sampleRate,
      fft.nFft,
      fft.hopLength,
      fminHz,
      fmaxHz,
      nIter,
      r.htk ?? false
    );
    if (!Number.isInteger(fft.nFft) || fft.nFft < 1 || power.cols > MAX_MEL_INVERSE_FRAMES) {
      return call();
    }
    return withHeapNeed(
      {
        subject: "power",
        size: power.cols,
        bytes: (n) => 4 * power.rows * n + 4 * reconstructedSamples(n, fft.nFft, fft.hopLength),
        monotone: true
      },
      call
    );
  });
}
function assertGriffinLimFftSize(nBins, nFft) {
  if (nFft % 2 === 0 && nFft !== (nBins - 1) * 2) {
    throw refuse(`nFft must equal (magnitude.rows - 1) * 2, which is ${(nBins - 1) * 2}`);
  }
}
function istft(...args) {
  return withEntry("istft", () => {
    const r = requestOnly("istft", args);
    if (isAbsent(r.magnitude)) {
      throw refuseType("magnitude is required");
    }
    if (isAbsent(r.phase)) {
      throw refuseType("phase is required");
    }
    const magnitude = assertMatrix2D(r.magnitude, "magnitude", false);
    const phase = assertMatrix2D(r.phase, "phase", false);
    if (magnitude.rows !== phase.rows || magnitude.cols !== phase.cols) {
      throw refuse("magnitude and phase must have the same shape");
    }
    const nFft = r.nFft ?? (magnitude.rows - 1) * 2;
    assertInt32(nFft, "nFft");
    const hopLength = r.hopLength ?? Math.max(1, Math.floor(nFft / 4));
    assertIntegerValue(hopLength, "hopLength");
    const lengthSamples = r.lengthSamples ?? void 0;
    if (lengthSamples !== void 0) {
      assertIntegerValue(lengthSamples, "lengthSamples");
    }
    const outputLength = lengthSamples ?? Math.max(0, (magnitude.cols - 1) * hopLength);
    const call = () => {
      const module = getSonareModule();
      return module.istft(
        magnitude.data,
        magnitude.rows,
        magnitude.cols,
        phase.data,
        phase.rows,
        phase.cols,
        nFft,
        hopLength,
        lengthSamples
      );
    };
    if (nFft <= 0 || hopLength <= 0 || lengthSamples === 0 || !Number.isSafeInteger(outputLength) || outputLength < 0 || outputLength > MAX_OFFLINE_AUDIO_SAMPLES) {
      return call();
    }
    return withHeapNeed(
      {
        subject: "magnitude",
        size: magnitude.data.length,
        bytes: () => 16 * magnitude.data.length + 8 * outputLength
      },
      call
    );
  });
}
function griffinLim(...args) {
  return withEntry("griffinLim", () => {
    const r = requestOnly("griffinLim", args);
    const sampleRate = r.sampleRate;
    assertSampleRate(sampleRate);
    const magnitude = assertMatrix2D(r.magnitude, "magnitude");
    const fft = resolveInverseFftOptions(r.nFft ?? (magnitude.rows - 1) * 2, r.hopLength);
    assertGriffinLimFftSize(magnitude.rows, fft.nFft);
    const nIter = r.nIter ?? 32;
    const call = () => getSonareModule().griffinLim(
      magnitude.data,
      magnitude.rows,
      magnitude.cols,
      sampleRate,
      fft.nFft,
      fft.hopLength,
      nIter,
      r.momentum ?? 0.99
    );
    if (!Number.isInteger(fft.nFft) || fft.nFft < 1) {
      return call();
    }
    return withHeapNeed(
      {
        subject: "magnitude",
        size: magnitude.cols,
        bytes: (n) => 4 * magnitude.rows * n + 4 * reconstructedSamples(n, fft.nFft, fft.hopLength),
        monotone: true
      },
      call
    );
  });
}
function mfccToMel(...args) {
  return withEntry("mfccToMel", () => {
    const r = requestOnly("mfccToMel", args);
    const coefficients = assertMatrix2D(r.coefficients, "coefficients", false);
    const nMels = r.nMels ?? 128;
    assertInt32(nMels, "nMels");
    const call = () => getSonareModule().mfccToMel(
      coefficients.data,
      coefficients.rows,
      coefficients.cols,
      nMels,
      r.lifter ?? 0
    );
    const native = nMels >= 1 ? withHeapNeed(
      {
        subject: "coefficients",
        size: coefficients.cols,
        bytes: (n) => 4 * coefficients.rows * n + 4 * nMels * n,
        monotone: true
      },
      call
    ) : call();
    return toMatrix2D(native.power, native.nMels, native.nFrames);
  });
}
function mfccToAudio(...args) {
  return withEntry("mfccToAudio", () => {
    const r = requestOnly("mfccToAudio", args);
    const sampleRate = r.sampleRate ?? 22050;
    const coefficients = assertMatrix2D(r.coefficients, "coefficients", false);
    const fft = resolveInverseFftOptions(r.nFft ?? 2048, r.hopLength);
    const nMels = r.nMels ?? 128;
    const nIter = r.nIter ?? 32;
    assertInt32(nMels, "nMels");
    assertInt32(nIter, "nIter");
    const fminHz = r.fminHz ?? 0;
    const fmaxHz = r.fmaxHz ?? 0;
    assertNumber(fminHz, "fminHz");
    assertOptionalFmaxNotZero(r.fmaxHz);
    const call = () => getSonareModule().mfccToAudio(
      coefficients.data,
      coefficients.rows,
      coefficients.cols,
      nMels,
      sampleRate,
      fft.nFft,
      fft.hopLength,
      fminHz,
      fmaxHz,
      nIter,
      r.htk ?? false,
      r.lifter ?? 0
    );
    if (!Number.isInteger(fft.nFft) || fft.nFft < 1 || coefficients.cols > MAX_MEL_INVERSE_FRAMES) {
      return call();
    }
    return withHeapNeed(
      {
        subject: "coefficients",
        size: coefficients.cols,
        bytes: (n) => 4 * coefficients.rows * n + 4 * reconstructedSamples(n, fft.nFft, fft.hopLength),
        monotone: true
      },
      call
    );
  });
}

// src/internal/pod_config.ts
function interleavePlanes(planes) {
  const frames = planes[0]?.length ?? 0;
  const out = new Float32Array(frames * planes.length);
  planes.forEach((plane, ch) => {
    for (let i = 0; i < frames; i++) {
      out[i * planes.length + ch] = plane[i];
    }
  });
  return out;
}

// src/internal/metering_native.ts
function refuseZeroSentinel(request, fields) {
  for (const field of fields) {
    const value = request[field];
    if (isAbsent(value)) {
      continue;
    }
    if (value === 0) {
      throw refuse(`${field} must not be 0; omit it for the default`);
    }
  }
}
function assertUnitInterval(value, argName) {
  assertFloatValue(value, argName);
  if (value < 0 || value > 1) {
    throw refuse(`${argName} must be in [0, 1]`);
  }
}
function interleaveMeterChannels(channels, options, sampleRate) {
  if (sampleRate !== void 0) {
    assertAudioChannels(channels, sampleRate, options);
  } else {
    if (!Array.isArray(channels)) {
      throw refuseType(`channels must be an array of Float32Array`);
    }
    requireListBudget(channels, "channels");
    if (channels.length === 0) {
      throw refuse(`channels must not be empty`);
    }
    channels.forEach((plane, i) => {
      assertAudioSamples(plane, options, `channels[${i}]`);
    });
  }
  const planes = channels;
  const frames = planes[0].length;
  if (planes.some((plane) => plane.length !== frames)) {
    throw refuse(`channels must all have the same length`);
  }
  return { data: interleavePlanes(planes), numChannels: planes.length };
}
function waveformReportFromNative(native) {
  return {
    min: deinterleaveChannelMajor(native.min, native.channels, native.bucketCount),
    max: deinterleaveChannelMajor(native.max, native.channels, native.bucketCount),
    bucketCount: native.bucketCount,
    samplesPerBucket: native.samplesPerBucket
  };
}
function deinterleaveChannelMajor(data, numChannels, bucketCount) {
  return Array.from(
    { length: numChannels },
    (_, c) => data.slice(c * bucketCount, (c + 1) * bucketCount)
  );
}
function lufsSeriesFromNative(native) {
  return { momentaryLufs: native.momentary, shortTermLufs: native.shortTerm };
}
function clippingReportFromNative(native) {
  const { clippingRatio, ...rest } = native;
  return { ...rest, clippedRatio: clippingRatio };
}
function measured(value) {
  return Number.isNaN(value) ? void 0 : value;
}

// src/feature_loudness.ts
function lufsMultichannel(...args) {
  return withEntry("lufsMultichannel", () => {
    const r = requestOnly("lufsMultichannel", args);
    assertSampleRate(r.sampleRate);
    const { data, numChannels } = interleaveMeterChannels(r.channels, r, r.sampleRate);
    return withChannelsHeap(
      r.channels,
      r.sampleRate,
      1,
      () => getSonareModule().lufsInterleaved(data, numChannels, r.sampleRate)
    );
  });
}
function lufsSeriesMultichannel(...args) {
  return withEntry("lufsSeriesMultichannel", () => {
    const r = requestOnly("lufsSeriesMultichannel", args);
    assertSampleRate(r.sampleRate);
    const { data, numChannels } = interleaveMeterChannels(r.channels, r, r.sampleRate);
    return lufsSeriesFromNative(
      withChannelsHeap(
        r.channels,
        r.sampleRate,
        1,
        () => getSonareModule().lufsSeriesInterleaved(data, numChannels, r.sampleRate)
      )
    );
  });
}
function ebur128LoudnessRangeLu(...args) {
  return withEntry("ebur128LoudnessRangeLu", () => {
    const r = sampleOneShot("ebur128LoudnessRangeLu", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    return measured(
      withMonoHeap(
        r.samples,
        r.sampleRate,
        1,
        () => getSonareModule().ebur128LoudnessRangeLu(r.samples, r.sampleRate)
      )
    );
  });
}

// src/internal/core_tokens.ts
function skewError(text) {
  return codedError(ErrorCode.InvalidFormat, text);
}
function unknownOrdinal(noun, ordinal) {
  return skewError(`unknown ${noun} ordinal: ${String(ordinal)}`);
}
function unknownToken(noun, token) {
  return skewError(`unknown ${noun} token: ${String(token)}`);
}
function ordinalToken(tokens, ordinal, noun) {
  if (typeof ordinal !== "number" || !Number.isInteger(ordinal) || ordinal < 0) {
    throw unknownOrdinal(noun, ordinal);
  }
  const token = tokens[ordinal];
  if (token === void 0) {
    throw unknownOrdinal(noun, ordinal);
  }
  return token;
}
function libraryToken(tokens, token, noun) {
  if (typeof token !== "string" || !tokens.includes(token)) {
    throw unknownToken(noun, token);
  }
  return token;
}

// src/public_types_mastering.ts
var SOLO_PROCESSORS = [
  "dynamics.brickwallLimiter",
  "dynamics.compressor",
  "dynamics.deesser",
  "dynamics.duckingProcessor",
  "dynamics.expander",
  "dynamics.gate",
  "dynamics.limiter",
  "dynamics.parallelComp",
  "dynamics.sidechainRouter",
  "dynamics.transientShaper",
  "dynamics.upwardCompressor",
  "dynamics.upwardExpander",
  "dynamics.vocalRider",
  "effects.acoustic.roomMorph",
  "effects.delay.stereo",
  "effects.filter.vowel",
  "effects.gsEfx",
  "effects.modulation.autoWah",
  "effects.modulation.chorus",
  "effects.modulation.ensemble",
  "effects.modulation.flanger",
  "effects.modulation.phaser",
  "effects.modulation.pitchShifter",
  "effects.modulation.ringModulator",
  "effects.modulation.rotary",
  "effects.modulation.wah",
  "effects.reverb.convolution",
  "effects.reverb.fdn",
  "effects.reverb.plate",
  "effects.reverb.room",
  "effects.reverb.velvet",
  "eq.bandPass",
  "eq.cutFilter",
  "eq.dynamic",
  "eq.equalizer",
  "eq.graphic",
  "eq.linearPhase",
  "eq.midSide",
  "eq.minimumPhase",
  "eq.parametric",
  "eq.passiveTube",
  "eq.shelving",
  "eq.steppedProportionalQ",
  "eq.tilt",
  "final.bitDepth",
  "final.dither",
  "final.outputChain",
  "maximizer.adaptiveRelease",
  "maximizer.loudnessOptimize",
  "maximizer.maximizer",
  "maximizer.softKneeMax",
  "maximizer.truePeakLimiter",
  "multiband.compressor",
  "multiband.dynamicEq",
  "multiband.expander",
  "multiband.imager",
  "multiband.limiter",
  "multiband.saturation",
  "repair.declick",
  "repair.declip",
  "repair.decrackle",
  "repair.dehum",
  "repair.denoiseClassical",
  "repair.dereverbClassical",
  "repair.trimSilence",
  "saturation.ampSim",
  "saturation.bitcrusher",
  "saturation.distortion",
  "saturation.exciter",
  "saturation.hardClipper",
  "saturation.multibandExciter",
  "saturation.overdrive",
  "saturation.softClipper",
  "saturation.tape",
  "saturation.transformer",
  "saturation.tube",
  "saturation.waveshaper",
  "spectral.airBand",
  "spectral.lowEndFocus",
  "spectral.presenceEnhancer",
  "spectral.spectralShaper",
  "stereo.autoPan",
  "stereo.binaural",
  "stereo.haasEnhancer",
  "stereo.imager",
  "stereo.monoMaker",
  "stereo.phaseAlign",
  "stereo.stereoBalance",
  "utility.gain",
  "voice.changer"
];
var MASTERING_INSERT_NAMES = [
  "dynamics.brickwallLimiter",
  "dynamics.compressor",
  "dynamics.deesser",
  "dynamics.duckingProcessor",
  "dynamics.expander",
  "dynamics.gate",
  "dynamics.limiter",
  "dynamics.parallelComp",
  "dynamics.sidechainRouter",
  "dynamics.transientShaper",
  "dynamics.upwardCompressor",
  "dynamics.upwardExpander",
  "dynamics.vocalRider",
  "effects.acoustic.roomMorph",
  "effects.delay.stereo",
  "effects.filter.vowel",
  "effects.gsEfx",
  "effects.modulation.autoWah",
  "effects.modulation.chorus",
  "effects.modulation.ensemble",
  "effects.modulation.flanger",
  "effects.modulation.phaser",
  "effects.modulation.pitchShifter",
  "effects.modulation.ringModulator",
  "effects.modulation.rotary",
  "effects.modulation.wah",
  "effects.reverb.convolution",
  "effects.reverb.fdn",
  "effects.reverb.plate",
  "effects.reverb.room",
  "effects.reverb.velvet",
  "eq.bandPass",
  "eq.cutFilter",
  "eq.dynamic",
  "eq.equalizer",
  "eq.graphic",
  "eq.linearPhase",
  "eq.midSide",
  "eq.minimumPhase",
  "eq.parametric",
  "eq.passiveTube",
  "eq.shelving",
  "eq.steppedProportionalQ",
  "eq.tilt",
  "maximizer.adaptiveRelease",
  "maximizer.maximizer",
  "maximizer.softKneeMax",
  "maximizer.truePeakLimiter",
  "multiband.compressor",
  "multiband.dynamicEq",
  "multiband.expander",
  "multiband.imager",
  "multiband.limiter",
  "multiband.saturation",
  "repair.decrackle",
  "repair.dehum",
  "repair.denoiseClassical",
  "repair.dereverbClassical",
  "saturation.ampSim",
  "saturation.bitcrusher",
  "saturation.distortion",
  "saturation.exciter",
  "saturation.hardClipper",
  "saturation.multibandExciter",
  "saturation.overdrive",
  "saturation.softClipper",
  "saturation.tape",
  "saturation.transformer",
  "saturation.tube",
  "saturation.waveshaper",
  "spectral.airBand",
  "spectral.lowEndFocus",
  "spectral.presenceEnhancer",
  "spectral.spectralShaper",
  "stereo.autoPan",
  "stereo.binaural",
  "stereo.haasEnhancer",
  "stereo.imager",
  "stereo.monoMaker",
  "stereo.phaseAlign",
  "stereo.stereoBalance",
  "utility.gain",
  "voice.changer"
];
var MIX_SCENE_PRESETS = [
  "vocalReverbSend",
  "drumBusSubgroup",
  "commentaryDucking"
];

// src/public_types_music.ts
var PitchClass = {
  C: 0,
  Cs: 1,
  D: 2,
  Ds: 3,
  E: 4,
  F: 5,
  Fs: 6,
  G: 7,
  Gs: 8,
  A: 9,
  As: 10,
  B: 11
};
var CHORD_QUALITIES = [
  "major",
  "minor",
  "diminished",
  "augmented",
  "dominant7",
  "major7",
  "minor7",
  "sus2",
  "sus4",
  "unknown",
  "add9",
  "minorAdd9",
  "dim7",
  "halfDim7",
  "major9",
  "dominant9",
  "sus2Add4",
  "major6",
  "minor6",
  "minorMajor7",
  "dominant7Sus4",
  "dominant11",
  "dominant13",
  "dominant7Flat9",
  "dominant7Sharp9"
];
var SECTION_TYPES = [
  "intro",
  "verse",
  "preChorus",
  "chorus",
  "bridge",
  "instrumental",
  "outro",
  "unknown"
];

// src/analysis_helpers.ts
var PITCH_CLASS_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B"
];
function pitchClassName(value) {
  return ordinalToken(PITCH_CLASS_NAMES, value, "pitch class");
}
var KEY_MODE_NAMES = [
  "major",
  "minor",
  "dorian",
  "phrygian",
  "lydian",
  "mixolydian",
  "locrian"
];
function keyModeName(ordinal) {
  return ordinalToken(KEY_MODE_NAMES, ordinal, "key mode");
}
function convertKeyCandidate(wasm) {
  return {
    key: {
      root: wasm.key.root,
      mode: keyModeName(wasm.key.mode),
      confidence: wasm.key.confidence,
      name: wasm.key.name,
      shortName: wasm.key.shortName
    },
    correlation: wasm.correlation
  };
}
function closedSetOrdinal(value, tokens, field) {
  if (typeof value !== "string") {
    throw refuseType(`${field} must be one of ${tokens.join(", ")}`);
  }
  const ordinal = tokens.indexOf(value);
  if (ordinal < 0) {
    throw refuse(`${field} must be one of ${tokens.join(", ")}`);
  }
  return ordinal;
}
function keyModeOrdinal(mode, field = "key mode") {
  return closedSetOrdinal(mode, KEY_MODE_NAMES, field);
}
function pitchClassOrdinal(root, field) {
  if (typeof root !== "number") {
    throw refuseType(`${field} must be an integer`);
  }
  if (!Number.isInteger(root) || root < 0 || root > 11) {
    throw refuse(`${field} must be an integer in [0, 11]`);
  }
  return root;
}
function chordQualityToken(ordinal) {
  return ordinalToken(CHORD_QUALITIES, ordinal, "chord quality");
}
function sectionTypeToken(ordinal) {
  if (ordinal === void 0 || ordinal === null) {
    throw skewError("analysis result section is missing its type field");
  }
  return ordinalToken(SECTION_TYPES, ordinal, "section type");
}
var BPM_CANDIDATE_RELATIONS = ["primary", "half", "double", "other"];
function checkedBpmCandidates(candidates) {
  return candidates.map((candidate) => ({
    ...candidate,
    relation: libraryToken(BPM_CANDIDATE_RELATIONS, candidate.relation, "BPM candidate relation")
  }));
}
var ALL_MODE_ORDINALS = [0, 1, 2, 3, 4, 5, 6];
function keyModeValues(modes) {
  if (isAbsent(modes)) {
    return [];
  }
  if (typeof modes === "string") {
    if (modes === "majorMinor") {
      return [0, 1];
    }
    if (modes === "all" || modes === "modal") {
      return ALL_MODE_ORDINALS;
    }
    throw refuse("modes must be majorMinor, all, modal or an array of mode names");
  }
  if (!Array.isArray(modes)) {
    throw refuseType(`modes must be an array or mode-set string`);
  }
  requireListBudget(modes, "modes");
  if (modes.length === 0) {
    throw refuse(`modes must not be empty; omit it for the default mode set`);
  }
  return modes.map((mode) => keyModeOrdinal(mode, "key mode"));
}
var KEY_PROFILE_TOKENS = [
  "krumhanslSchmuckler",
  "temperley",
  "shaath",
  "faraldoEdmt",
  "faraldoEdma",
  "faraldoEdmm",
  "bellmanBudge"
];
function keyProfileValue(profile) {
  if (isAbsent(profile)) {
    return -1;
  }
  return closedSetOrdinal(profile, KEY_PROFILE_TOKENS, "profile");
}
var GENRE_HINTS = ["auto", "edm", "electronic", "dance", "pop", "classical", "jazz"];
function genreHintValue(hint) {
  if (isAbsent(hint)) {
    return "";
  }
  closedSetOrdinal(hint, GENRE_HINTS, "genreHint");
  return hint;
}
function chordChromaMethodValue(method) {
  return closedSetOrdinal(method, ["stft", "nnls", "cqt"], "chromaMethod");
}
function convertSection(s) {
  return { ...s, type: sectionTypeToken(s.type) };
}
function convertChord(c) {
  return {
    ...c,
    root: c.root,
    bass: c.bass,
    rootName: pitchClassName(c.root),
    bassName: pitchClassName(c.bass),
    quality: chordQualityToken(c.quality)
  };
}
function convertChordAnalysisResult(wasm) {
  return {
    chords: wasm.chords.map(convertChord),
    tuningCents: wasm.tuningCents
  };
}
function convertAnalysisResult(wasm) {
  return {
    ...wasm,
    bpmCandidates: checkedBpmCandidates(wasm.bpmCandidates),
    key: {
      root: wasm.key.root,
      mode: keyModeName(wasm.key.mode),
      confidence: wasm.key.confidence,
      name: wasm.key.name,
      shortName: wasm.key.shortName
    },
    chords: wasm.chords.map((c) => ({ ...convertChord(c), romanNumeral: c.romanNumeral })),
    sections: wasm.sections.map(convertSection),
    rhythm: {
      ...wasm.rhythm,
      grooveType: wasm.rhythm.grooveType
    }
  };
}

// src/internal/feature_validation.ts
function validatePositiveIntegers(values) {
  for (const [name, value] of Object.entries(values)) {
    assertPositiveInteger(value, name);
  }
}

// src/feature_music.ts
var MAX_INT323 = 2147483647;
var MAX_MEL_BANDS = 4096;
var MAX_TEMPOGRAM_WIN_LENGTH2 = 384 * 32;
var ANALYSIS_SAMPLE_RATE = 22050;
var isCount2 = (value, max = MAX_INT323) => Number.isInteger(value) && value >= 1 && value <= max;
function nnlsChroma(...args) {
  return withEntry("nnlsChroma", () => {
    const request = sampleOneShot("nnlsChroma", args);
    const enableStftBlend = optionalBoolean(request.enableStftBlend, "enableStftBlend", true);
    assertAudioInput(request.samples, request.sampleRate, request);
    const hopLength = request.hopLength === void 0 ? 512 : request.hopLength;
    const call = () => getSonareModule().nnlsChroma(
      request.samples,
      request.sampleRate,
      enableStftBlend,
      request.stftBlendWeight ?? 0.55,
      request.stftBlendNFft ?? 4096,
      hopLength
    );
    const result = withHeapNeedWhen(
      isCount2(hopLength),
      sampleNeed(
        "samples",
        request.samples.length,
        request.sampleRate,
        // The CQT cells and magnitude cache (84 bins, 12 bytes) beside the 12 returned chroma rows.
        (n) => 4 * n + (12 * 84 + 4 * 12) * Math.floor(n / hopLength)
      ),
      call
    );
    return toMatrix2D(result.data, result.nChroma, result.nFrames);
  });
}
function cqtFamily(requestName, args, call) {
  const request = sampleOneShot(requestName, args);
  assertAudioInput(request.samples, request.sampleRate, request);
  const hopLength = request.hopLength ?? 512;
  const nBins = request.nBins ?? 84;
  const binsPerOctave = request.binsPerOctave ?? 12;
  const fminHz = request.fminHz ?? 32.70319566257483;
  assertPositiveFloatValue(fminHz, "fminHz");
  const run = () => call(request, hopLength, fminHz, nBins, binsPerOctave);
  const native = withHeapNeedWhen(
    isCount2(hopLength) && isCount2(nBins),
    sampleNeed(
      "samples",
      request.samples.length,
      request.sampleRate,
      // Complex cells (8 bytes) with the magnitude cache (4), and the frequency axis.
      (n) => 4 * n + 12 * nBins * Math.floor(n / hopLength) + 4 * nBins
    ),
    run
  );
  return {
    hopLength: native.hopLength,
    sampleRate: native.sampleRate,
    magnitude: toMatrix2D(native.magnitude, native.nBins, native.nFrames),
    frequencies: native.frequencies,
    gamma: native.gamma
  };
}
function cqt(...args) {
  return withEntry("cqt", () => {
    return cqtFamily(
      "cqt",
      args,
      (r, hop, fmin, nBins, bpo) => getSonareModule().cqt(r.samples, r.sampleRate, hop, fmin, nBins, bpo, r.filterScale)
    );
  });
}
function pseudoCqt(...args) {
  return withEntry("pseudoCqt", () => {
    return cqtFamily(
      "pseudoCqt",
      args,
      (r, hop, fmin, nBins, bpo) => getSonareModule().pseudoCqt(r.samples, r.sampleRate, hop, fmin, nBins, bpo, r.filterScale)
    );
  });
}
function hybridCqt(...args) {
  return withEntry("hybridCqt", () => {
    return cqtFamily(
      "hybridCqt",
      args,
      (r, hop, fmin, nBins, bpo) => getSonareModule().hybridCqt(r.samples, r.sampleRate, hop, fmin, nBins, bpo, r.filterScale)
    );
  });
}
function vqt(...args) {
  return withEntry("vqt", () => {
    return cqtFamily(
      "vqt",
      args,
      (r, hop, fmin, nBins, bpo) => getSonareModule().vqt(
        r.samples,
        r.sampleRate,
        hop,
        fmin,
        nBins,
        bpo,
        r.filterScale,
        r.gamma ?? void 0
      )
    );
  });
}
function cqtInverseInput(request) {
  assertMatrix2D(request.magnitude, "magnitude");
  const sampleRate = request.sampleRate;
  const hopLength = request.hopLength ?? 512;
  const binsPerOctave = request.binsPerOctave ?? 12;
  const nIter = request.nIter ?? 32;
  assertSampleRate(sampleRate);
  assertCqtHopLength(hopLength);
  validatePositiveIntegers({ binsPerOctave });
  const fminHz = request.fminHz ?? 32.70319566257483;
  assertPositiveFloatValue(fminHz, "fminHz");
  return { sampleRate, hopLength, binsPerOctave, nIter, fminHz };
}
function withInverseHeapNeed(magnitude, hopLength, call) {
  if ((magnitude.cols - 1) * hopLength > MAX_OFFLINE_AUDIO_SAMPLES) {
    return call();
  }
  return withHeapNeed(
    {
      subject: "magnitude.cols",
      size: magnitude.cols,
      bytes: (n) => 4 * magnitude.rows * n + 4 * Math.max(0, n - 1) * hopLength,
      monotone: true
    },
    call
  );
}
function cqtToAudio(request) {
  return withEntry("cqtToAudio", () => {
    const r = requestOnly("cqtToAudio", [request]);
    const c = cqtInverseInput(r);
    return withInverseHeapNeed(
      r.magnitude,
      c.hopLength,
      () => getSonareModule().cqtToAudio(
        r.magnitude.data,
        r.magnitude.rows,
        r.magnitude.cols,
        c.sampleRate,
        c.hopLength,
        c.fminHz,
        c.binsPerOctave,
        c.nIter
      )
    );
  });
}
function vqtToAudio(request) {
  return withEntry("vqtToAudio", () => {
    const r = requestOnly("vqtToAudio", [request]);
    const c = cqtInverseInput(r);
    return withInverseHeapNeed(
      r.magnitude,
      c.hopLength,
      () => getSonareModule().vqtToAudio(
        r.magnitude.data,
        r.magnitude.rows,
        r.magnitude.cols,
        c.sampleRate,
        c.hopLength,
        c.fminHz,
        c.binsPerOctave,
        r.gamma ?? void 0,
        c.nIter
      )
    );
  });
}
function analyzeSections(...args) {
  return withEntry("analyzeSections", () => {
    const request = sampleOneShot("analyzeSections", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    assertNonNegativeScalar(request.minSectionSec ?? 4, "minSectionSec");
    const native = withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().analyzeSections(
        request.samples,
        request.sampleRate,
        request.nFft ?? 2048,
        request.hopLength ?? 512,
        request.minSectionSec ?? 4,
        request.threshold
      )
    );
    return { sections: Array.from(native.sections, convertSection), form: native.form };
  });
}
function detectBoundaries(...args) {
  return withEntry("detectBoundaries", () => {
    const request = sampleOneShot("detectBoundaries", args);
    const { samples, sampleRate } = request;
    assertAudioInput(samples, sampleRate, request);
    for (const name of [
      "threshold",
      "absoluteThreshold",
      "peakDistanceSec",
      "referenceWindowSec"
    ]) {
      const value = request[name];
      if (value == null) {
        continue;
      }
      assertNonNegativeScalar(value, name);
    }
    if (request.useMfcc === false && request.useChroma === false) {
      throw refuse("require useMfcc or useChroma");
    }
    const nativeOptions = { ...request };
    const result = withMonoHeap(
      samples,
      sampleRate,
      1,
      () => getSonareModule().detectBoundaries(samples, sampleRate, nativeOptions)
    );
    return {
      boundaries: Array.from(result.boundaries, (b) => ({
        timeSec: b.time,
        frame: b.frame,
        strength: b.strength
      })),
      noveltyCurve: result.noveltyCurve,
      ...result.noveltyPeak === void 0 ? {} : { noveltyPeak: result.noveltyPeak },
      sampleRate: result.sampleRate,
      hopLength: result.hopLength,
      frameStride: result.frameStride
    };
  });
}
function analyzeMelody(...args) {
  return withEntry("analyzeMelody", () => {
    const request = sampleOneShot("analyzeMelody", args);
    const usePyin = optionalBoolean(request.usePyin, "usePyin", false);
    const center = optionalBoolean(request.center, "center", true);
    assertAudioInput(request.samples, request.sampleRate, request);
    const frameLength = request.frameLength ?? 2048;
    const hopLength = request.hopLength ?? 256;
    const call = () => getSonareModule().analyzeMelody(
      request.samples,
      request.sampleRate,
      request.f0MinHz ?? 65,
      request.f0MaxHz ?? 2093,
      frameLength,
      hopLength,
      request.threshold ?? 0.1,
      usePyin,
      center
    );
    const scaled = isCount2(frameLength) ? frameLength * request.sampleRate / ANALYSIS_SAMPLE_RATE : Number.NaN;
    const result = withHeapNeedWhen(
      isCount2(hopLength) && scaled <= MAX_STFT_N_FFT,
      sampleNeed(
        "samples",
        request.samples.length,
        request.sampleRate,
        // One 12-byte point per frame, with the rescaled frame length rounded up.
        (n) => 4 * n + 12 * Math.max(0, Math.floor((n - (Math.round(scaled) + 1)) / hopLength))
      ),
      call
    );
    return {
      // Native reports an unvoiced frame as frequency 0; here it is absent.
      points: Array.from(
        result.points,
        (p) => p.frequency > 0 ? { timeSec: p.time, frequencyHz: p.frequency, confidence: p.confidence } : { timeSec: p.time, confidence: p.confidence }
      ),
      // An absent summary stays an absent key rather than becoming a present undefined.
      ...result.pitchRangeOctaves === void 0 ? {} : { pitchRangeOctaves: result.pitchRangeOctaves },
      ...result.pitchStability === void 0 ? {} : { pitchStability: result.pitchStability },
      ...result.meanFrequency === void 0 ? {} : { meanFrequencyHz: result.meanFrequency },
      ...result.vibratoRate === void 0 ? {} : { vibratoRateHz: result.vibratoRate }
    };
  });
}
function onsetStrength(...args) {
  return withEntry("onsetStrength", () => {
    const request = sampleOneShot("onsetStrength", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const fft = resolveFftOptions(request.nFft ?? 2048, request.hopLength ?? 512);
    const nMels = request.nMels ?? 128;
    const call = () => getSonareModule().onsetEnvelope(
      request.samples,
      request.sampleRate,
      fft.nFft,
      fft.hopLength,
      nMels
    );
    const hop = fft.hopLength;
    return withHeapNeedWhen(
      stftBins(fft.nFft, hop) !== void 0 && isCount2(nMels, MAX_MEL_BANDS),
      sampleNeed(
        "samples",
        request.samples.length,
        request.sampleRate,
        // The mel spectrogram is held beside the returned envelope.
        (n) => 4 * n + 4 * nMels * stftFrames(n, hop) + 4 * Math.floor(n / hop)
      ),
      call
    );
  });
}
function onsetStrengthMulti(...args) {
  return withEntry("onsetStrengthMulti", () => {
    const request = sampleOneShot("onsetStrengthMulti", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const fft = resolveFftOptions(request.nFft ?? 2048, request.hopLength ?? 512);
    const nMels = request.nMels ?? 128;
    const nBands = request.nBands ?? 3;
    const call = () => getSonareModule().onsetStrengthMulti(
      request.samples,
      request.sampleRate,
      fft.nFft,
      fft.hopLength,
      nMels,
      nBands
    );
    const hop = fft.hopLength;
    const result = withHeapNeedWhen(
      isCount2(hop) && isCount2(nMels, MAX_MEL_BANDS) && isCount2(nBands),
      sampleNeed(
        "samples",
        request.samples.length,
        request.sampleRate,
        // The mel spectrogram is held beside the returned bands.
        (n) => 4 * n + 4 * (nMels + nBands) * Math.floor(n / hop)
      ),
      call
    );
    return toMatrix2D(result.data, result.nBands, result.nFrames);
  });
}
function fourierTempogram(request) {
  return withEntry("fourierTempogram", () => {
    const r = requestOnly("fourierTempogram", [request]);
    const sampleRate = r.sampleRate ?? 22050;
    const hopLength = r.hopLength ?? 512;
    const winLength = r.winLength ?? 384;
    if (!(r.onsetEnvelope instanceof Float32Array)) {
      throw refuseType("onsetEnvelope must be a Float32Array");
    }
    const center = optionalBoolean(r.center, "center", true);
    assertFiniteValues(r.onsetEnvelope, "onsetEnvelope");
    const onsetEnvelope = r.onsetEnvelope;
    const call = () => getSonareModule().fourierTempogram(
      onsetEnvelope,
      sampleRate,
      hopLength,
      winLength,
      center,
      true
    );
    const result = Number.isInteger(winLength) && winLength >= 2 && winLength <= MAX_TEMPOGRAM_WIN_LENGTH2 ? withHeapNeed(
      {
        subject: "onsetEnvelope",
        size: onsetEnvelope.length,
        bytes: (n) => 4 * n * (1 + Math.floor(winLength / 2) + 1),
        monotone: true
      },
      call
    ) : call();
    return toMatrix2DByRows(result.data, result.nBins);
  });
}
function tempogramRatio(request) {
  return withEntry("tempogramRatio", () => {
    const r = requestOnly("tempogramRatio", [request]);
    const tempogram2 = assertMatrix2D(r.tempogram, "tempogram");
    const sampleRate = r.sampleRate ?? 22050;
    const hopLength = r.hopLength ?? 512;
    const factors = r.factors;
    const factorCount = Array.isArray(factors) || factors instanceof Float32Array ? factors.length : 0;
    const factorBytes = factorCount > 0 ? 8 * factorCount : 4 * 5;
    return withHeapNeed(
      {
        subject: "tempogram",
        size: tempogram2.data.length,
        bytes: (n) => 4 * n + factorBytes,
        monotone: true
      },
      () => getSonareModule().tempogramRatio(
        tempogram2.data,
        tempogram2.rows,
        sampleRate,
        hopLength,
        r.factors
      )
    );
  });
}
function lufs(...args) {
  return withEntry("lufs", () => {
    const request = sampleOneShot("lufs", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const native = withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().lufs(request.samples, request.sampleRate)
    );
    return { ...native };
  });
}
function momentaryLufs(...args) {
  return withEntry("momentaryLufs", () => {
    const request = sampleOneShot("momentaryLufs", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    return withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().momentaryLufs(request.samples, request.sampleRate)
    );
  });
}
function shortTermLufs(...args) {
  return withEntry("shortTermLufs", () => {
    const request = sampleOneShot("shortTermLufs", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    return withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().shortTermLufs(request.samples, request.sampleRate)
    );
  });
}

// src/internal/effects_common.ts
function toVoicedFloat32(voiced) {
  if (!(voiced instanceof Int32Array || voiced instanceof Uint8Array || voiced instanceof Float32Array || Array.isArray(voiced))) {
    throw refuseType(
      `voiced must be an Int32Array, Uint8Array, Float32Array, number[], or boolean[]`
    );
  }
  if (Array.isArray(voiced)) {
    requireListBudget(voiced, "voiced");
  }
  const out = new Float32Array(voiced.length);
  for (let index = 0; index < voiced.length; index += 1) {
    const value = voiced[index];
    if (typeof value !== "number" && typeof value !== "boolean") {
      throw refuseType(`voiced array entries must be numbers or booleans`);
    }
    out[index] = value ? 1 : 0;
  }
  return out;
}

// src/feature_pitch.ts
function isIntegerAtLeast(value, min) {
  return typeof value === "number" && Number.isInteger(value) && value >= min;
}
function guardedPeakTrack(samples, sampleRate, nFft, hop, call) {
  const bins = stftBins(nFft, hop);
  if (bins === void 0) {
    return call();
  }
  return withHeapNeed(
    sampleNeed(
      "samples",
      samples.length,
      sampleRate,
      (n) => 4 * n + 20 * bins * stftFrames(n, hop)
    ),
    call
  );
}
function piptrack(...args) {
  return withEntry("piptrack", () => {
    const r = sampleOneShot("piptrack", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const fminHz = r.fminHz ?? 150;
    const fmaxHz = r.fmaxHz ?? 4e3;
    assertFrequencyBounds(fminHz, fmaxHz, "fminHz", "fmaxHz");
    const nFft = r.nFft ?? 2048;
    const hopLength = r.hopLength ?? 512;
    const native = guardedPeakTrack(
      r.samples,
      r.sampleRate,
      nFft,
      hopLength,
      () => getSonareModule().piptrack(
        r.samples,
        r.sampleRate,
        nFft,
        hopLength,
        fminHz,
        fmaxHz,
        r.threshold ?? 0.1
      )
    );
    return {
      pitches: toMatrix2D(native.pitches, native.nBins, native.nFrames),
      magnitudes: toMatrix2D(native.magnitudes, native.nBins, native.nFrames)
    };
  });
}
function toPitchResult(native) {
  const { nFrames: _nFrames, ...result } = native;
  return result;
}
function pitchYin(...args) {
  return withEntry("pitchYin", () => {
    const r = sampleOneShot("pitchYin", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const f0MinHz = r.f0MinHz ?? 65;
    const f0MaxHz = r.f0MaxHz ?? 2093;
    assertFrequencyBounds(f0MinHz, f0MaxHz, "f0MinHz", "f0MaxHz");
    const frameLength = r.frameLength ?? 2048;
    const hopLength = r.hopLength ?? 512;
    const call = () => getSonareModule().pitchYin(
      r.samples,
      r.sampleRate,
      frameLength,
      hopLength,
      f0MinHz,
      f0MaxHz,
      r.threshold ?? 0.1
    );
    if (!isIntegerAtLeast(frameLength, 1) || !isIntegerAtLeast(hopLength, 1)) {
      return toPitchResult(call());
    }
    return toPitchResult(
      withHeapNeed(
        sampleNeed(
          "samples",
          r.samples.length,
          r.sampleRate,
          (n) => 4 * n + 4 * (n + frameLength) + 8 * (1 + Math.floor(n / hopLength))
        ),
        call
      )
    );
  });
}
function pitchPyin(...args) {
  return withEntry("pitchPyin", () => {
    const r = sampleOneShot("pitchPyin", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const f0MinHz = r.f0MinHz ?? 65;
    const f0MaxHz = r.f0MaxHz ?? 2093;
    assertFrequencyBounds(f0MinHz, f0MaxHz, "f0MinHz", "f0MaxHz");
    const frameLength = r.frameLength ?? 2048;
    const hopLength = r.hopLength ?? 512;
    const call = () => getSonareModule().pitchPyin(
      r.samples,
      r.sampleRate,
      frameLength,
      hopLength,
      f0MinHz,
      f0MaxHz,
      r.threshold ?? 0.1,
      r.fillNa ?? false
    );
    if (!isIntegerAtLeast(frameLength, 1) || !isIntegerAtLeast(hopLength, 1)) {
      return toPitchResult(call());
    }
    const minPeriod = Math.floor(r.sampleRate / f0MaxHz * (1 + 1e-6));
    const maxPeriod = Math.min(Math.ceil(r.sampleRate / f0MinHz * (1 - 1e-6)), frameLength - 1);
    const states = minPeriod < maxPeriod ? 2 * (Math.max(0, Math.floor(120 * Math.log2(f0MaxHz / f0MinHz) - 1e-3)) + 1) : 0;
    return toPitchResult(
      withHeapNeed(
        sampleNeed("samples", r.samples.length, r.sampleRate, (n) => {
          const frames = 1 + Math.floor(n / hopLength);
          const track = states > 0 ? 8 * frames : 0;
          return 4 * n + 4 * (n + frameLength) + track + 8 * frames * states;
        }),
        call
      )
    );
  });
}
function noteSegments(...args) {
  return withEntry("noteSegments", () => {
    const r = requestOnly("noteSegments", args);
    const flags = r.voiced != null ? Uint8Array.from(toVoicedFloat32(r.voiced)) : null;
    const prob = r.voicedProb ?? null;
    if (prob != null && !(prob instanceof Float32Array)) {
      throw refuseType("voicedProb must be a Float32Array");
    }
    const call = () => getSonareModule().noteSegments(r.f0Hz, prob, flags, r.frameRate, {
      segmentationThresholdCents: r.segmentationThresholdCents,
      minNoteMs: r.minNoteMs,
      referenceHz: r.referenceHz,
      voicedThreshold: r.voicedThreshold
    });
    if (!(r.f0Hz instanceof Float32Array)) {
      return call();
    }
    return withHeapNeed(
      {
        subject: "f0Hz",
        size: r.f0Hz.length,
        bytes: (n) => 4 * n + (prob !== null ? 4 * n : 0) + (flags !== null ? 5 * n : 0),
        monotone: true
      },
      call
    );
  });
}
function pitchTuning(...args) {
  return withEntry("pitchTuning", () => {
    const r = requestOnly("pitchTuning", args);
    assertFloat32Array(r.frequencies, "frequencies");
    const binsPerOctave = r.binsPerOctave ?? 12;
    const bins = withHeapNeed(
      {
        subject: "frequencies",
        size: r.frequencies.length,
        bytes: (n) => 4 * n,
        monotone: true
      },
      () => getSonareModule().pitchTuning(r.frequencies, r.resolution ?? 0.01, binsPerOctave)
    );
    return tuningCentsFromNative(bins * 12 / binsPerOctave);
  });
}
function tuningToReferenceHz(tuningCents, a4Hz = 440) {
  return withEntry("tuningToReferenceHz", () => {
    return getSonareModule().tuningToReferenceHz(tuningCents, a4Hz);
  });
}
function referenceHzToTuning(referenceHz, a4Hz = 440) {
  return withEntry("referenceHzToTuning", () => {
    return getSonareModule().referenceHzToTuning(referenceHz, a4Hz);
  });
}
function estimateTuning(...args) {
  return withEntry("estimateTuning", () => {
    const r = sampleOneShot("estimateTuning", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const binsPerOctave = r.binsPerOctave ?? 12;
    const nFft = r.nFft ?? 2048;
    const hopLength = r.hopLength ?? 512;
    const bins = guardedPeakTrack(
      r.samples,
      r.sampleRate,
      nFft,
      hopLength,
      () => getSonareModule().estimateTuning(
        r.samples,
        r.sampleRate,
        nFft,
        hopLength,
        r.resolution ?? 0.01,
        binsPerOctave
      )
    );
    return tuningCentsFromNative(bins * 12 / binsPerOctave);
  });
}

// src/feature_spectral.ts
function centeredFrames(n, hop) {
  return n > 0 ? 1 + Math.floor((n - 1) / hop) : 0;
}
function guardedStft(samples, sampleRate, nFft, hop, rows, call) {
  const bins = stftBins(nFft, hop);
  if (bins === void 0) {
    return call();
  }
  return withHeapNeed(
    sampleNeed(
      "samples",
      samples.length,
      sampleRate,
      (n) => 4 * n + (8 * bins + 4 * rows) * stftFrames(n, hop)
    ),
    call
  );
}
function guardedFraming(samples, sampleRate, hop, call) {
  if (typeof hop !== "number" || !Number.isInteger(hop) || hop < 1) {
    return call();
  }
  return withHeapNeed(
    sampleNeed("samples", samples.length, sampleRate, (n) => 4 * n + 4 * centeredFrames(n, hop)),
    call
  );
}
function spectralCentroid(...args) {
  return withEntry("spectralCentroid", () => {
    const r = sampleOneShot("spectralCentroid", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const nFft = r.nFft ?? 2048;
    const hopLength = r.hopLength ?? 512;
    return guardedStft(
      r.samples,
      r.sampleRate,
      nFft,
      hopLength,
      1,
      () => getSonareModule().spectralCentroid(r.samples, r.sampleRate, nFft, hopLength)
    );
  });
}
function spectralContrast(...args) {
  return withEntry("spectralContrast", () => {
    const r = sampleOneShot("spectralContrast", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const fminHz = r.fminHz ?? 200;
    assertPositiveFloatValue(fminHz, "fminHz");
    const nFft = r.nFft ?? 2048;
    const hopLength = r.hopLength ?? 512;
    const nBands = r.nBands ?? 6;
    const call = () => getSonareModule().spectralContrast(
      r.samples,
      r.sampleRate,
      nFft,
      hopLength,
      nBands,
      fminHz,
      r.quantile ?? 0.02
    );
    if (typeof nBands !== "number" || !Number.isInteger(nBands) || nBands < 1) {
      return call();
    }
    return guardedStft(r.samples, r.sampleRate, nFft, hopLength, nBands + 1, call);
  });
}
function polyFeatures(...args) {
  return withEntry("polyFeatures", () => {
    const r = sampleOneShot("polyFeatures", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const nFft = r.nFft ?? 2048;
    const hopLength = r.hopLength ?? 512;
    const order = r.order ?? 1;
    const call = () => getSonareModule().polyFeatures(r.samples, r.sampleRate, nFft, hopLength, order);
    if (typeof order !== "number" || !Number.isInteger(order) || order < 0) {
      return call();
    }
    return guardedStft(r.samples, r.sampleRate, nFft, hopLength, order + 1, call);
  });
}
function zeroCrossings(...args) {
  return withEntry("zeroCrossings", () => {
    const r = sampleOneShot("zeroCrossings", args);
    assertAudioSamples(r.samples, r, "samples", true);
    const refMagnitude = requireBoolean(r.refMagnitude ?? false, "refMagnitude");
    const pad = requireBoolean(r.pad ?? true, "pad");
    const zeroPos = requireBoolean(r.zeroPos ?? true, "zeroPos");
    return withMonoHeap(
      r.samples,
      void 0,
      1,
      () => getSonareModule().zeroCrossings(r.samples, r.threshold ?? 1e-10, refMagnitude, pad, zeroPos)
    );
  });
}
function spectralBandwidth(...args) {
  return withEntry("spectralBandwidth", () => {
    const r = sampleOneShot("spectralBandwidth", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const nFft = r.nFft ?? 2048;
    const hopLength = r.hopLength ?? 512;
    return guardedStft(
      r.samples,
      r.sampleRate,
      nFft,
      hopLength,
      1,
      () => getSonareModule().spectralBandwidth(r.samples, r.sampleRate, nFft, hopLength, r.p ?? 2)
    );
  });
}
function spectralRolloff(...args) {
  return withEntry("spectralRolloff", () => {
    const r = sampleOneShot("spectralRolloff", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const nFft = r.nFft ?? 2048;
    const hopLength = r.hopLength ?? 512;
    return guardedStft(
      r.samples,
      r.sampleRate,
      nFft,
      hopLength,
      1,
      () => getSonareModule().spectralRolloff(
        r.samples,
        r.sampleRate,
        nFft,
        hopLength,
        r.rollPercent ?? 0.85
      )
    );
  });
}
function spectralFlatness(...args) {
  return withEntry("spectralFlatness", () => {
    const r = sampleOneShot("spectralFlatness", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const nFft = r.nFft ?? 2048;
    const hopLength = r.hopLength ?? 512;
    return guardedStft(
      r.samples,
      r.sampleRate,
      nFft,
      hopLength,
      1,
      () => getSonareModule().spectralFlatness(r.samples, r.sampleRate, nFft, hopLength)
    );
  });
}
function spectralFlux(...args) {
  return withEntry("spectralFlux", () => {
    const r = sampleOneShot("spectralFlux", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const nFft = r.nFft ?? 2048;
    const hopLength = r.hopLength ?? 512;
    return guardedStft(
      r.samples,
      r.sampleRate,
      nFft,
      hopLength,
      1,
      () => getSonareModule().spectralFlux(r.samples, r.sampleRate, nFft, hopLength, r.lag ?? 1)
    );
  });
}
function zeroCrossingRate(...args) {
  return withEntry("zeroCrossingRate", () => {
    const r = sampleOneShot("zeroCrossingRate", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const hopLength = r.hopLength ?? 512;
    return guardedFraming(
      r.samples,
      r.sampleRate,
      hopLength,
      () => getSonareModule().zeroCrossingRate(r.samples, r.sampleRate, r.frameLength ?? 2048, hopLength)
    );
  });
}
function rmsEnergy(...args) {
  return withEntry("rmsEnergy", () => {
    const r = sampleOneShot("rmsEnergy", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const hopLength = r.hopLength ?? 512;
    return guardedFraming(
      r.samples,
      r.sampleRate,
      hopLength,
      () => getSonareModule().rmsEnergy(r.samples, r.sampleRate, r.frameLength ?? 2048, hopLength)
    );
  });
}

// src/feature_spectrogram.ts
var MAX_CQT_HOP = 65536;
var MAX_CQT_BINS_PER_OCTAVE = Math.floor(2147483647 / 7);
var MAX_MEL_BANDS2 = 4096;
var isInt = (value) => typeof value === "number" && Number.isInteger(value);
function cqtChromaInDomain(hopLength, nChroma, binsPerOctave) {
  return isInt(hopLength) && hopLength >= 1 && hopLength <= MAX_CQT_HOP && isInt(nChroma) && nChroma >= 1 && isInt(binsPerOctave) && binsPerOctave >= 1 && binsPerOctave <= MAX_CQT_BINS_PER_OCTAVE && binsPerOctave % nChroma === 0;
}
function stft(...args) {
  return withEntry("stft", () => {
    const r = sampleOneShot("stft", args);
    const withDb = optionalBoolean(r.db, "db", false);
    const withPhase = optionalBoolean(r.phase, "phase", false);
    assertAudioInput(r.samples, r.sampleRate, r);
    const fft = resolveFftOptions(r.nFft, r.hopLength);
    const { samples, sampleRate } = r;
    const bins = stftBins(fft.nFft, fft.hopLength);
    const native = withHeapNeedWhen(
      bins !== void 0,
      sampleNeed(
        "samples",
        samples.length,
        sampleRate,
        (n) => 4 * n + (8 + (withDb ? 4 : 0) + (withPhase ? 4 : 0)) * bins * stftFrames(n, fft.hopLength)
      ),
      () => getSonareModule().stft(samples, sampleRate, fft.nFft, fft.hopLength, withDb, withPhase)
    );
    const result = {
      nFft: native.nFft,
      hopLength: native.hopLength,
      sampleRate: native.sampleRate,
      magnitude: toMatrix2D(native.magnitude, native.nBins, native.nFrames),
      power: toMatrix2D(native.power, native.nBins, native.nFrames)
    };
    if (native.db !== void 0) {
      result.db = toMatrix2D(native.db, native.nBins, native.nFrames);
    }
    if (native.phase !== void 0) {
      result.phase = toMatrix2D(native.phase, native.nBins, native.nFrames);
    }
    return result;
  });
}
function chromaResult(native) {
  return {
    sampleRate: native.sampleRate,
    hopLength: native.hopLength,
    features: toMatrix2D(native.features, native.nChroma, native.nFrames),
    meanEnergy: native.meanEnergy
  };
}
function chromaCens(...args) {
  return withEntry("chromaCens", () => {
    const r = sampleOneShot("chromaCens", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const hopLength = r.hopLength ?? 512;
    const nChroma = r.nChroma ?? 12;
    const binsPerOctave = r.binsPerOctave ?? 36;
    const { samples, sampleRate } = r;
    return chromaResult(
      withHeapNeedWhen(
        cqtChromaInDomain(hopLength, nChroma, binsPerOctave),
        sampleNeed(
          "samples",
          samples.length,
          sampleRate,
          (n) => 4 * n + 8 * nChroma * Math.floor(n / hopLength)
        ),
        () => getSonareModule().chromaCens(samples, sampleRate, hopLength, nChroma, binsPerOctave)
      )
    );
  });
}
function chromaCqt(...args) {
  return withEntry("chromaCqt", () => {
    const r = sampleOneShot("chromaCqt", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const hopLength = r.hopLength ?? 512;
    const nChroma = r.nChroma ?? 12;
    const binsPerOctave = r.binsPerOctave ?? 36;
    const { samples, sampleRate } = r;
    return chromaResult(
      withHeapNeedWhen(
        cqtChromaInDomain(hopLength, nChroma, binsPerOctave),
        sampleNeed(
          "samples",
          samples.length,
          sampleRate,
          (n) => 4 * n + 4 * nChroma * Math.floor(n / hopLength)
        ),
        () => getSonareModule().chromaCqt(samples, sampleRate, hopLength, nChroma, binsPerOctave)
      )
    );
  });
}
function bassChroma(...args) {
  return withEntry("bassChroma", () => {
    const r = sampleOneShot("bassChroma", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const hopLength = r.hopLength ?? 512;
    const nChroma = r.nChroma ?? 12;
    const { samples, sampleRate } = r;
    return chromaResult(
      withHeapNeedWhen(
        cqtChromaInDomain(hopLength, nChroma, 36),
        sampleNeed(
          "samples",
          samples.length,
          sampleRate,
          (n) => 4 * n + 4 * nChroma * Math.floor(n / hopLength)
        ),
        () => getSonareModule().bassChroma(samples, sampleRate, hopLength, nChroma)
      )
    );
  });
}
var MEL_NORMS = ["none", "slaney"];
function melFilterbank(...args) {
  return withEntry("melFilterbank", () => {
    const r = requestOnly("melFilterbank", args);
    const htk = optionalBoolean(r.htk, "htk", false);
    const norm = r.norm ?? "slaney";
    assertClosedToken(norm, MEL_NORMS, "norm");
    assertOptionalFmaxNotZero(r.fmaxHz);
    const native = getSonareModule().melFilterbank(
      r.sampleRate,
      r.nFft,
      r.nMels ?? 128,
      r.fminHz ?? 0,
      r.fmaxHz ?? 0,
      htk,
      MEL_NORMS.indexOf(norm)
    );
    return toMatrix2D(native.data, native.nMels, native.nBins);
  });
}
function melFrequencies(...args) {
  return withEntry("melFrequencies", () => {
    const r = requestOnly("melFrequencies", args);
    return getSonareModule().melFrequencies(
      r.nMels ?? 128,
      r.fminHz ?? 0,
      r.fmaxHz ?? 11025,
      optionalBoolean(r.htk, "htk", false)
    );
  });
}
function melSpectrogram(...args) {
  return withEntry("melSpectrogram", () => {
    const r = sampleOneShot("melSpectrogram", args);
    const writesZeroFmax = typeof r.fmaxHz === "number" && Math.fround(r.fmaxHz) === 0;
    assertAudioInput(r.samples, r.sampleRate, { scanFinite: writesZeroFmax });
    const fft = resolveFftOptions(r.nFft, r.hopLength);
    const nMels = r.nMels ?? 128;
    const fminHz = r.fminHz ?? 0;
    const fmaxHz = r.fmaxHz ?? 0;
    assertNumber(fminHz, "fminHz");
    assertOptionalFmaxNotZero(r.fmaxHz);
    const { samples, sampleRate } = r;
    const bins = stftBins(fft.nFft, fft.hopLength);
    const native = withHeapNeedWhen(
      bins !== void 0 && isInt(nMels) && nMels >= 1 && nMels <= MAX_MEL_BANDS2,
      sampleNeed(
        "samples",
        samples.length,
        sampleRate,
        (n) => 4 * n + 8 * nMels * stftFrames(n, fft.hopLength)
      ),
      () => getSonareModule().melSpectrogram(
        samples,
        sampleRate,
        fft.nFft,
        fft.hopLength,
        nMels,
        fminHz,
        fmaxHz,
        r.htk ?? false
      ),
      () => assertAudioInput(samples, sampleRate)
    );
    return {
      sampleRate: native.sampleRate,
      hopLength: native.hopLength,
      nFft: native.nFft,
      fminHz: native.fmin,
      fmaxHz: native.fmax,
      htk: native.htk,
      power: toMatrix2D(native.power, native.nMels, native.nFrames),
      db: toMatrix2D(native.db, native.nMels, native.nFrames)
    };
  });
}
function mfcc(...args) {
  return withEntry("mfcc", () => {
    const r = sampleOneShot("mfcc", args);
    assertAudioInput(r.samples, r.sampleRate, { scanFinite: false });
    const fft = resolveFftOptions(r.nFft, r.hopLength);
    const nMels = r.nMels ?? 128;
    const nMfcc = r.nMfcc ?? 20;
    const fminHz = r.fminHz ?? 0;
    const fmaxHz = r.fmaxHz ?? 0;
    assertNumber(fminHz, "fminHz");
    assertOptionalFmaxNotZero(r.fmaxHz);
    const { samples, sampleRate } = r;
    const bins = stftBins(fft.nFft, fft.hopLength);
    const native = withHeapNeedWhen(
      bins !== void 0 && isInt(nMels) && nMels >= 1 && nMels <= MAX_MEL_BANDS2 && isInt(nMfcc) && nMfcc >= 1 && nMfcc <= nMels,
      sampleNeed(
        "samples",
        samples.length,
        sampleRate,
        (n) => 4 * n + 4 * (nMels + nMfcc) * stftFrames(n, fft.hopLength)
      ),
      () => getSonareModule().mfcc(
        samples,
        sampleRate,
        fft.nFft,
        fft.hopLength,
        nMels,
        nMfcc,
        fminHz,
        fmaxHz,
        r.htk ?? false,
        r.lifter ?? 0
      )
    );
    return {
      sampleRate: native.sampleRate,
      hopLength: native.hopLength,
      nFft: native.nFft,
      nMels: native.nMels,
      fminHz: native.fmin,
      fmaxHz: native.fmax,
      htk: native.htk,
      lifter: native.lifter,
      coefficients: toMatrix2D(native.coefficients, native.nMfcc, native.nFrames)
    };
  });
}
function melDelta(...args) {
  return withEntry("melDelta", () => {
    const r = requestOnly("melDelta", args);
    const features = assertMatrix2D(r.features, "features");
    const width = r.width ?? 9;
    const out = withHeapNeedWhen(
      isInt(width) && width >= 3 && width % 2 === 1,
      {
        subject: "features",
        size: features.data.length,
        bytes: (n) => 4 * n + 4 * n,
        monotone: true
      },
      () => getSonareModule().melDelta(features.data, features.rows, features.cols, width)
    );
    return toMatrix2D(out, features.rows, features.cols);
  });
}
function reassignedSpectrogram(...args) {
  return withEntry("reassignedSpectrogram", () => {
    const r = sampleOneShot("reassignedSpectrogram", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const nFft = r.nFft ?? 2048;
    const hopLength = r.hopLength ?? 512;
    const refPower = r.refPower ?? 1e-6;
    assertNonNegativeScalar(refPower, "refPower");
    const { samples, sampleRate } = r;
    const bins = stftBins(nFft, hopLength);
    const native = withHeapNeedWhen(
      bins !== void 0,
      sampleNeed(
        "samples",
        samples.length,
        sampleRate,
        (n) => 4 * n + 36 * bins * stftFrames(n, hopLength)
      ),
      () => getSonareModule().reassignedSpectrogram(
        samples,
        sampleRate,
        nFft,
        hopLength,
        refPower,
        r.fillNan ?? false
      )
    );
    return {
      magnitude: toMatrix2D(native.magnitude, native.nBins, native.nFrames),
      times: toMatrix2D(native.times, native.nBins, native.nFrames),
      frequencies: toMatrix2D(native.frequencies, native.nBins, native.nFrames)
    };
  });
}
function chroma(...args) {
  return withEntry("chroma", () => {
    const r = sampleOneShot("chroma", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const fft = resolveFftOptions(r.nFft, r.hopLength);
    const { samples, sampleRate } = r;
    return chromaResult(
      withHeapNeedWhen(
        stftBins(fft.nFft, fft.hopLength) !== void 0,
        sampleNeed(
          "samples",
          samples.length,
          sampleRate,
          (n) => 4 * n + 4 * 12 * stftFrames(n, fft.hopLength)
        ),
        () => getSonareModule().chroma(samples, sampleRate, fft.nFft, fft.hopLength)
      )
    );
  });
}

// src/metering.ts
var DEFAULT_SPECTRUM_N_FFT = 2048;
function assertOversampleFactor(factor) {
  assertIntegerType(factor, "oversampleFactor");
  const value = factor;
  if (!Number.isInteger(value) || value < 1 || value > 16 || (value & value - 1) !== 0) {
    throw refuse("oversampleFactor must be one of 1, 2, 4, 8, 16");
  }
}
function monoMeter(requestName, args) {
  const r = sampleOneShot(requestName, args);
  assertAudioInput(r.samples, r.sampleRate, r);
  return withMonoHeap(
    r.samples,
    r.sampleRate,
    1,
    () => getSonareModule()[requestName](r.samples, r.sampleRate)
  );
}
function meteringPeakDb(...args) {
  return withEntry("meteringPeakDb", () => {
    return monoMeter("meteringPeakDb", args);
  });
}
function meteringRmsDb(...args) {
  return withEntry("meteringRmsDb", () => {
    return monoMeter("meteringRmsDb", args);
  });
}
function meteringSilenceRatio(...args) {
  return withEntry("meteringSilenceRatio", () => {
    const r = sampleOneShot("meteringSilenceRatio", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    return withMonoHeap(
      r.samples,
      r.sampleRate,
      1,
      () => getSonareModule().meteringSilenceRatio(
        r.samples,
        r.sampleRate,
        r.thresholdDb ?? -45,
        r.frameLength ?? 1024,
        r.hopLength ?? 256
      )
    );
  });
}
function meteringCrestFactorDb(...args) {
  return withEntry("meteringCrestFactorDb", () => {
    return measured(monoMeter("meteringCrestFactorDb", args));
  });
}
function meteringCrestFactorDbStereo(...args) {
  return withEntry("meteringCrestFactorDbStereo", () => {
    const r = requestOnly("meteringCrestFactorDbStereo", args);
    assertAudioInput(r.left, r.sampleRate, r, "left");
    assertAudioInput(r.right, r.sampleRate, r, "right");
    return measured(
      withPairHeap(
        r.left,
        r.right,
        r.sampleRate,
        2,
        () => getSonareModule().meteringCrestFactorDbStereo(r.left, r.right, r.sampleRate)
      )
    );
  });
}
function meteringDcOffset(...args) {
  return withEntry("meteringDcOffset", () => {
    return monoMeter("meteringDcOffset", args);
  });
}
function meteringTruePeakDbtp(...args) {
  return withEntry("meteringTruePeakDbtp", () => {
    const r = sampleOneShot("meteringTruePeakDbtp", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    refuseZeroSentinel(r, ["oversampleFactor"]);
    if (!isAbsent(r.oversampleFactor)) {
      assertOversampleFactor(r.oversampleFactor);
    }
    return withMonoHeap(
      r.samples,
      r.sampleRate,
      1,
      () => getSonareModule().meteringTruePeakDb(r.samples, r.sampleRate, r.oversampleFactor ?? 0)
    );
  });
}
function meteringDetectClipping(...args) {
  return withEntry("meteringDetectClipping", () => {
    const r = sampleOneShot("meteringDetectClipping", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    refuseZeroSentinel(r, ["minRegionSamples"]);
    if (!isAbsent(r.minRegionSamples)) {
      assertNonNegativeSafeInteger(r.minRegionSamples, "minRegionSamples");
    }
    return clippingReportFromNative(
      withMonoHeap(
        r.samples,
        r.sampleRate,
        1,
        () => (
          // 0 is the embind reader's spelling of the library's shortest run.
          getSonareModule().meteringDetectClipping(
            r.samples,
            r.sampleRate,
            r.thresholdDb,
            r.minRegionSamples ?? 0
          )
        )
      )
    );
  });
}
function meteringDynamicRange(...args) {
  return withEntry("meteringDynamicRange", () => {
    const r = sampleOneShot("meteringDynamicRange", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    refuseZeroSentinel(r, ["windowSec", "hopSec"]);
    for (const field of ["windowSec", "hopSec"]) {
      if (!isAbsent(r[field])) {
        assertPositiveFloatValue(r[field], field);
      }
    }
    for (const field of ["lowPercentile", "highPercentile"]) {
      if (!isAbsent(r[field])) {
        assertUnitInterval(r[field], field);
      }
    }
    return withMonoHeap(
      r.samples,
      r.sampleRate,
      1,
      () => getSonareModule().meteringDynamicRange(
        r.samples,
        r.sampleRate,
        r.windowSec ?? 0,
        r.hopSec ?? 0,
        resolveOptionalNonNegative(r.lowPercentile, "lowPercentile"),
        resolveOptionalNonNegative(r.highPercentile, "highPercentile")
      )
    );
  });
}
function stereoMeter(requestName, args) {
  const r = requestOnly(requestName, args);
  assertAudioInput(r.left, r.sampleRate, r, "left");
  assertAudioInput(r.right, r.sampleRate, r, "right");
  return measured(
    withPairHeap(
      r.left,
      r.right,
      r.sampleRate,
      1,
      () => getSonareModule()[requestName](r.left, r.right, r.sampleRate)
    )
  );
}
function meteringStereoCorrelation(...args) {
  return withEntry("meteringStereoCorrelation", () => {
    return stereoMeter("meteringStereoCorrelation", args);
  });
}
function meteringStereoWidth(...args) {
  return withEntry("meteringStereoWidth", () => {
    return stereoMeter("meteringStereoWidth", args);
  });
}
function scopeRequest(requestName, args) {
  const r = requestOnly(requestName, args);
  assertAudioInput(r.left, r.sampleRate, r, "left");
  assertAudioInput(r.right, r.sampleRate, r, "right");
  refuseZeroSentinel(r, ["maxPoints"]);
  const maxPoints = r.maxPoints ?? 0;
  assertNonNegativeSafeInteger(maxPoints, "maxPoints");
  return { ...r, maxPoints };
}
function meteringVectorscope(...args) {
  return withEntry("meteringVectorscope", () => {
    const r = scopeRequest("meteringVectorscope", args);
    return withHeapNeed(
      sampleNeed("left", r.left.length, r.sampleRate, (n) => r.maxPoints === 0 ? 24 * n : 8 * n),
      () => getSonareModule().meteringVectorscope(r.left, r.right, r.sampleRate, r.maxPoints)
    );
  });
}
function meteringPhaseScope(...args) {
  return withEntry("meteringPhaseScope", () => {
    const r = scopeRequest("meteringPhaseScope", args);
    return withHeapNeed(
      sampleNeed("left", r.left.length, r.sampleRate, (n) => r.maxPoints === 0 ? 40 * n : 8 * n),
      () => getSonareModule().meteringPhaseScope(r.left, r.right, r.sampleRate, r.maxPoints)
    );
  });
}
function nativeSpectrumOptions(r) {
  refuseZeroSentinel(r, ["nFft", "octaveFraction", "dbRef", "dbAmin"]);
  const native = {};
  for (const key of [
    "nFft",
    "applyOctaveSmoothing",
    "octaveFraction",
    "dbRef",
    "dbAmin"
  ]) {
    if (!isAbsent(r[key])) {
      native[key] = r[key];
    }
  }
  return native;
}
function meteringSpectrum(...args) {
  return withEntry("meteringSpectrum", () => {
    const r = sampleOneShot("meteringSpectrum", args);
    assertAudioInput(r.samples, r.sampleRate, r);
    const native = nativeSpectrumOptions(r);
    return withMonoHeap(
      r.samples,
      r.sampleRate,
      1,
      () => getSonareModule().meteringSpectrum(r.samples, r.sampleRate, native)
    );
  });
}
function meteringSpectrumFrame(...args) {
  return withEntry("meteringSpectrumFrame", () => {
    const r = sampleOneShot("meteringSpectrumFrame", args);
    assertAudioInput(r.samples, r.sampleRate, { scanFinite: false });
    const native = nativeSpectrumOptions(r);
    const startSample = r.startSample ?? 0;
    assertNonNegativeSafeInteger(startSample, "startSample");
    const nFft = native.nFft ?? DEFAULT_SPECTRUM_N_FFT;
    assertSamplesInWindow(r.samples, true, startSample, nFft);
    return getSonareModule().meteringSpectrumFrame(r.samples, r.sampleRate, startSample, native);
  });
}
function waveformPeaks(...args) {
  return withEntry("waveformPeaks", () => {
    const r = requestOnly("waveformPeaks", args);
    const { data, numChannels } = interleaveMeterChannels(r.channels, r);
    const samplesPerBucket = r.samplesPerBucket ?? 512;
    return waveformReportFromNative(
      withHeapNeed(
        sampleNeed("channels", data.length, void 0, (n) => 4 * n),
        () => getSonareModule().waveformPeaks(data, numChannels, samplesPerBucket)
      )
    );
  });
}
function waveformPeakPyramid(...args) {
  return withEntry("waveformPeakPyramid", () => {
    const r = requestOnly("waveformPeakPyramid", args);
    const { data, numChannels } = interleaveMeterChannels(r.channels, r);
    const levels = r.samplesPerBucketLevels ?? [512, 1024, 2048, 4096];
    if (levels.length === 0) {
      throw refuse("samplesPerBucketLevels must not be empty");
    }
    return withHeapNeed(
      sampleNeed("channels", data.length, void 0, (n) => 4 * n),
      () => getSonareModule().waveformPeakPyramid(data, numChannels, levels)
    ).map(waveformReportFromNative);
  });
}

// src/internal/respell.ts
var RENDER = (refusal, subjects, scales) => getSonareModule().renderRefusal(refusal, subjects, scales);
function respellRefusal(error, respelled) {
  const refusal = refusalOf(error);
  if (refusal === void 0 || !(error instanceof Error)) {
    return error;
  }
  const { subjects } = refusal;
  const own = (subject) => (
    // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn is newer than the ES2020 target.
    Object.prototype.hasOwnProperty.call(respelled, subject) ? respelled[subject] : void 0
  );
  if (!subjects.some((subject) => own(subject) !== void 0)) {
    return error;
  }
  const convertedSubjects = refusal.raw === void 0 ? void 0 : subjects.map((subject) => own(subject)?.name ?? null);
  const rendered = RENDER(
    refusal,
    subjects.map((subject) => own(subject)?.name ?? subject),
    subjects.map((subject) => own(subject)?.scale ?? 1)
  );
  retextRefusal(error, rendered.refusal, rendered.message, convertedSubjects);
  return error;
}
function withRespelled(respelled, call) {
  try {
    const result = call();
    if (result instanceof Promise) {
      return result.catch((error) => {
        throw respellRefusal(error, respelled);
      });
    }
    return result;
  } catch (error) {
    throw respellRefusal(error, respelled);
  }
}

// src/quick_analysis.ts
function nativeTuning(cents) {
  if (isAbsent(cents) || cents === "auto") {
    return "auto";
  }
  if (typeof cents !== "number") {
    throw refuseType("tuningCents must be a number or 'auto'");
  }
  return cents;
}
function tempoRange(request) {
  assertFrequencyBounds(request.bpmMin, request.bpmMax, "bpmMin", "bpmMax");
  return [request.bpmMin, request.bpmMax];
}
function detectBpm(...args) {
  return withEntry("detectBpm", () => {
    const request = sampleOneShot("detectBpm", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const [bpmMin, bpmMax] = tempoRange(request);
    return withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().detectBpm(request.samples, request.sampleRate, bpmMin, bpmMax)
    );
  });
}
function detectKey(...args) {
  return withEntry("detectKey", () => {
    const request = sampleOneShot("detectKey", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const chromaHighPassHz = request.chromaHighPassHz ?? 80;
    assertFloatValue(chromaHighPassHz, "chromaHighPassHz");
    const nFft = request.nFft ?? 2048;
    const hopLength = request.hopLength ?? 512;
    const useHpss = optionalBoolean(request.useHpss, "useHpss", false);
    const loudnessWeighted = optionalBoolean(request.loudnessWeighted, "loudnessWeighted", false);
    const modes = keyModeValues(request.modes);
    const profile = keyProfileValue(request.profile);
    const genreHint = genreHintValue(request.genreHint);
    const tuning = nativeTuning(request.tuningCents);
    const result = withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule()._detectKeyWithOptions(
        request.samples,
        request.sampleRate,
        nFft,
        hopLength,
        useHpss,
        loudnessWeighted,
        chromaHighPassHz,
        modes,
        profile,
        genreHint,
        tuning
      )
    );
    return {
      root: result.root,
      mode: keyModeName(result.mode),
      confidence: result.confidence,
      name: result.name,
      shortName: result.shortName,
      tuningCents: result.tuningCents
    };
  });
}
function detectKeyCandidates(...args) {
  return withEntry("detectKeyCandidates", () => {
    const request = sampleOneShot("detectKeyCandidates", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const chromaHighPassHz = request.chromaHighPassHz ?? 80;
    assertFloatValue(chromaHighPassHz, "chromaHighPassHz");
    const nFft = request.nFft ?? 2048;
    const hopLength = request.hopLength ?? 512;
    const useHpss = optionalBoolean(request.useHpss, "useHpss", false);
    const loudnessWeighted = optionalBoolean(request.loudnessWeighted, "loudnessWeighted", false);
    const modes = keyModeValues(request.modes);
    const profile = keyProfileValue(request.profile);
    const genreHint = genreHintValue(request.genreHint);
    const tuning = nativeTuning(request.tuningCents);
    const candidates = withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule()._detectKeyCandidates(
        request.samples,
        request.sampleRate,
        nFft,
        hopLength,
        useHpss,
        loudnessWeighted,
        chromaHighPassHz,
        modes,
        profile,
        genreHint,
        tuning
      )
    );
    return Array.from(candidates, convertKeyCandidate);
  });
}
function detectOnsets(...args) {
  return withEntry("detectOnsets", () => {
    const request = sampleOneShot("detectOnsets", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    return withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().detectOnsets(request.samples, request.sampleRate, request)
    );
  });
}
function detectBeats(...args) {
  return withEntry("detectBeats", () => {
    const request = sampleOneShot("detectBeats", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const [bpmMin, bpmMax] = tempoRange(request);
    return withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().detectBeats(request.samples, request.sampleRate, bpmMin, bpmMax)
    );
  });
}
function detectDownbeats(...args) {
  return withEntry("detectDownbeats", () => {
    const request = sampleOneShot("detectDownbeats", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    return withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().detectDownbeats(request.samples, request.sampleRate)
    );
  });
}
function detectChords(...args) {
  return withEntry("detectChords", () => {
    const request = sampleOneShot("detectChords", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const minDurationSec = request.minDurationSec ?? 0.3;
    const smoothingWindowSec = request.smoothingWindowSec ?? 2;
    assertFloatFields({ minDurationSec, smoothingWindowSec });
    const useTriadsOnly = optionalBoolean(request.useTriadsOnly, "useTriadsOnly", true);
    const useBeatSync = optionalBoolean(request.useBeatSync, "useBeatSync", true);
    const useHmm = optionalBoolean(request.useHmm, "useHmm", true);
    const useKeyContext = optionalBoolean(request.useKeyContext, "useKeyContext", false);
    const keyRoot = pitchClassOrdinal(request.keyRoot ?? 0, "keyRoot");
    const keyMode = keyModeOrdinal(request.keyMode ?? "major", "keyMode");
    const detectInversions = optionalBoolean(request.detectInversions, "detectInversions", false);
    const chromaMethod = chordChromaMethodValue(request.chromaMethod ?? "cqt");
    const tuning = nativeTuning(request.tuningCents);
    const result = withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().detectChords(
        request.samples,
        request.sampleRate,
        minDurationSec,
        smoothingWindowSec,
        request.threshold ?? 0.5,
        useTriadsOnly,
        request.nFft ?? 2048,
        request.hopLength ?? 512,
        useBeatSync,
        useHmm,
        request.hmmBeamWidth ?? 24,
        useKeyContext,
        keyRoot,
        keyMode,
        detectInversions,
        chromaMethod,
        tuning
      )
    );
    return convertChordAnalysisResult(result);
  });
}
function chordFunctionalAnalysis(...args) {
  return withEntry("chordFunctionalAnalysis", () => {
    const request = sampleOneShot("chordFunctionalAnalysis", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const keyRoot = pitchClassOrdinal(request.keyRoot, "keyRoot");
    const minDurationSec = request.minDurationSec ?? 0.3;
    const smoothingWindowSec = request.smoothingWindowSec ?? 2;
    assertFloatFields({ minDurationSec, smoothingWindowSec });
    const keyMode = keyModeOrdinal(request.keyMode ?? "major", "keyMode");
    const useTriadsOnly = optionalBoolean(request.useTriadsOnly, "useTriadsOnly", true);
    const useBeatSync = optionalBoolean(request.useBeatSync, "useBeatSync", true);
    const useHmm = optionalBoolean(request.useHmm, "useHmm", true);
    const useKeyContext = optionalBoolean(request.useKeyContext, "useKeyContext", false);
    const detectInversions = optionalBoolean(request.detectInversions, "detectInversions", false);
    const chromaMethod = chordChromaMethodValue(request.chromaMethod ?? "cqt");
    const tuning = nativeTuning(request.tuningCents);
    const analysed = withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().chordFunctionalAnalysis(
        request.samples,
        keyRoot,
        keyMode,
        request.sampleRate,
        minDurationSec,
        smoothingWindowSec,
        request.threshold ?? 0.5,
        useTriadsOnly,
        request.nFft ?? 2048,
        request.hopLength ?? 512,
        useBeatSync,
        useHmm,
        request.hmmBeamWidth ?? 24,
        useKeyContext,
        detectInversions,
        chromaMethod,
        tuning
      )
    );
    return convertChordAnalysisResult(analysed).chords.map((chord, i) => ({
      ...chord,
      romanNumeral: analysed.roman[i],
      function: analysed.functions[i]
    }));
  });
}
function analyze(...args) {
  return withEntry("analyze", () => {
    const request = sampleOneShot("analyze", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const { onProgress, cancel, tuningCents, ...rest } = request;
    for (const [name, callback] of [
      ["onProgress", onProgress],
      ["cancel", cancel]
    ]) {
      if (!isAbsent(callback) && typeof callback !== "function") {
        throw refuseType(`${name} must be a function`);
      }
    }
    if (!isAbsent(rest.chromaHighPassHz)) {
      assertFloatValue(rest.chromaHighPassHz, "chromaHighPassHz");
    }
    const nativeOptions = { ...rest };
    if (tuningCents !== void 0) {
      nativeOptions.tuningCents = nativeTuning(tuningCents);
    }
    const module = getSonareModule();
    const result = withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => module.analyze(
        request.samples,
        request.sampleRate,
        nativeOptions,
        onProgress ?? void 0,
        cancel ?? void 0
      )
    );
    return convertAnalysisResult(result);
  });
}
var METER_RESPELLED = {
  accent: { name: "observations.accent", scale: 1 },
  hasAttack: { name: "observations.hasAttack", scale: 1 },
  lowFrequencyEnergy: { name: "observations.lowFrequencyEnergy", scale: 1 },
  subdivisionAccent: { name: "observations.subdivisionAccent", scale: 1 }
};
var METER_OBSERVATION_KEYS = [
  "accent",
  "hasAttack",
  "lowFrequencyEnergy",
  "subdivisionAccent",
  "chordChange"
];
function meterNumberStream(value, path) {
  if (!Array.isArray(value)) {
    throw refuseType(`${path} must be an array`);
  }
  requireListBudget(value, path);
  for (let index = 0; index < value.length; index += 1) {
    assertNumber(value[index], `${path}[${index}]`);
  }
  return value;
}
function meterAttackStream(value, path) {
  if (!Array.isArray(value)) {
    throw refuseType(`${path} must be an array of booleans`);
  }
  requireListBudget(value, path);
  for (let index = 0; index < value.length; index += 1) {
    const entry = value[index];
    if (typeof entry !== "boolean") {
      throw refuseType(`${path}[${index}] must be a boolean`);
    }
  }
  return value;
}
function estimateMeter(request) {
  return withEntry("estimateMeter", () => {
    requestObject("estimateMeter", request, "request", true);
    const { observations, ...options } = request;
    if (observations === null || typeof observations !== "object" || Array.isArray(observations)) {
      throw refuseType("observations must be an object");
    }
    assertDeclaredKeys(observations, METER_OBSERVATION_KEYS, "observations");
    const accent = meterNumberStream(observations.accent, "observations.accent");
    const hasAttack = meterAttackStream(observations.hasAttack, "observations.hasAttack");
    const lowFrequencyEnergy = meterNumberStream(
      observations.lowFrequencyEnergy,
      "observations.lowFrequencyEnergy"
    );
    const subdivisionAccent = meterNumberStream(
      observations.subdivisionAccent,
      "observations.subdivisionAccent"
    );
    const totalLength = accent.length + hasAttack.length + lowFrequencyEnergy.length + subdivisionAccent.length;
    return withHeapNeed(
      {
        subject: "observations",
        size: totalLength,
        bytes: (n) => 4 * n
      },
      () => withRespelled(
        METER_RESPELLED,
        () => getSonareModule().estimateMeter(
          accent,
          hasAttack.length === 0 ? void 0 : hasAttack,
          lowFrequencyEnergy.length === 0 ? void 0 : lowFrequencyEnergy,
          subdivisionAccent.length === 0 ? void 0 : subdivisionAccent,
          options
        )
      )
    );
  });
}
function analyzeImpulseResponse(...args) {
  return withEntry("analyzeImpulseResponse", () => {
    const request = sampleOneShot("analyzeImpulseResponse", args);
    const resolvedMinDecayDb = request.minDecayDb === void 0 ? 30 : request.minDecayDb;
    assertAudioInput(request.samples, request.sampleRate, request);
    const result = withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().analyzeImpulseResponse(
        request.samples,
        request.sampleRate,
        request.nOctaveBands ?? 6,
        resolvedMinDecayDb
      )
    );
    return result;
  });
}
function detectAcoustic(...args) {
  return withEntry("detectAcoustic", () => {
    const request = sampleOneShot("detectAcoustic", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const result = withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().detectAcoustic(
        request.samples,
        request.sampleRate,
        request.nOctaveBands ?? 6,
        request.nThirdOctaveSubbands ?? 24,
        request.minDecayDb ?? 30,
        request.noiseFloorMarginDb ?? 10
      )
    );
    return result;
  });
}
function analyzeBpm(...args) {
  return withEntry("analyzeBpm", () => {
    const request = sampleOneShot("analyzeBpm", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    assertNonNegativeSafeInteger(request.maxCandidates ?? 5, "maxCandidates");
    return withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().analyzeBpm(
        request.samples,
        request.sampleRate,
        request.bpmMin,
        request.bpmMax,
        request.nFft ?? 2048,
        request.hopLength ?? 512,
        request.maxCandidates ?? 5
      )
    );
  });
}
function analyzeRhythm(...args) {
  return withEntry("analyzeRhythm", () => {
    const request = sampleOneShot("analyzeRhythm", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const result = withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().analyzeRhythm(
        request.samples,
        request.sampleRate,
        request.bpmMin,
        request.bpmMax,
        request.startBpm,
        request.nFft ?? 2048,
        request.hopLength ?? 512
      )
    );
    return { ...result, grooveType: result.grooveType };
  });
}
function analyzeDynamics(...args) {
  return withEntry("analyzeDynamics", () => {
    const request = sampleOneShot("analyzeDynamics", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    const result = withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().analyzeDynamics(
        request.samples,
        request.sampleRate,
        request.windowSec ?? 0.4,
        request.hopLength ?? 512,
        request.compressionThresholdDb ?? 6
      )
    );
    return { ...result };
  });
}
function analyzeTimbre(...args) {
  return withEntry("analyzeTimbre", () => {
    const request = sampleOneShot("analyzeTimbre", args);
    assertAudioInput(request.samples, request.sampleRate, request);
    return withMonoHeap(
      request.samples,
      request.sampleRate,
      1,
      () => getSonareModule().analyzeTimbre(
        request.samples,
        request.sampleRate,
        request.nFft ?? 2048,
        request.hopLength ?? 512,
        request.nMels ?? 128,
        request.nMfcc ?? 13,
        request.windowSec ?? 0.5
      )
    );
  });
}

// src/analysis.ts
bindModuleFlavour("analysis");
async function init(options) {
  return withEntry(
    "init",
    () => initModule("analysis", options, async () => {
      if ("AudioWorkletGlobalScope" in globalThis) {
        throw codedError(
          ErrorCode.NotSupported,
          "the module cannot be loaded inside an AudioWorkletGlobalScope; call init({ moduleFactory, wasmBinary }) with the default export of '@libraz/libsonare/module/analysis' as moduleFactory"
        );
      }
      return (await import("./sonare-analysis.js")).default;
    })
  );
}
function isInitialized() {
  return loadedModule("analysis") !== null;
}
function version() {
  return withEntry("version", () => {
    const module = loadedModule("analysis");
    if (!module) {
      throw notInitializedError();
    }
    return module.version();
  });
}
function capabilities() {
  return withEntry("capabilities", () => {
    const module = loadedModule("analysis");
    if (!module) {
      throw notInitializedError();
    }
    return module.capabilities();
  });
}
function abiVersion() {
  return withEntry("abiVersion", () => {
    const module = loadedModule("analysis");
    if (!module) {
      throw notInitializedError();
    }
    return module.abiVersion();
  });
}
function engineAbiVersion() {
  return withEntry("engineAbiVersion", () => {
    const module = loadedModule("analysis");
    if (!module) {
      throw notInitializedError();
    }
    return module.engineAbiVersion();
  });
}
function voiceChangerAbiVersion() {
  return withEntry("voiceChangerAbiVersion", () => {
    const module = loadedModule("analysis");
    if (!module) {
      throw notInitializedError();
    }
    return module.voiceChangerAbiVersion();
  });
}
export {
  CHORD_QUALITIES,
  ErrorCode,
  MASTERING_INSERT_NAMES,
  MIX_SCENE_PRESETS,
  PitchClass,
  SECTION_TYPES,
  SOLO_PROCESSORS,
  SonareError,
  abiVersion,
  amplitudeToDb,
  analyze,
  analyzeBpm,
  analyzeDynamics,
  analyzeImpulseResponse,
  analyzeMelody,
  analyzeRhythm,
  analyzeSections,
  analyzeTimbre,
  bassChroma,
  capabilities,
  chirp,
  chordFunctionalAnalysis,
  chroma,
  chromaCens,
  chromaCqt,
  clicks,
  cqt,
  cqtToAudio,
  cyclicTempogram,
  dbToAmplitude,
  dbToPower,
  deemphasis,
  detectAcoustic,
  detectBeats,
  detectBoundaries,
  detectBpm,
  detectChords,
  detectDownbeats,
  detectKey,
  detectKeyCandidates,
  detectOnsets,
  ebur128LoudnessRangeLu,
  encodeAudio,
  engineAbiVersion,
  estimateMeter,
  estimateTuning,
  fixFrames,
  fixLength,
  fourierTempogram,
  frameSignal,
  framesToSamples,
  framesToTime,
  griffinLim,
  hybridCqt,
  hzToMel,
  hzToMidi,
  hzToNote,
  init,
  isInitialized,
  isSonareError,
  istft,
  lufs,
  lufsMultichannel,
  lufsSeriesMultichannel,
  melDelta,
  melFilterbank,
  melFrequencies,
  melSpectrogram,
  melToAudio,
  melToHz,
  melToStft,
  meteringCrestFactorDb,
  meteringCrestFactorDbStereo,
  meteringDcOffset,
  meteringDetectClipping,
  meteringDynamicRange,
  meteringPeakDb,
  meteringPhaseScope,
  meteringRmsDb,
  meteringSilenceRatio,
  meteringSpectrum,
  meteringSpectrumFrame,
  meteringStereoCorrelation,
  meteringStereoWidth,
  meteringTruePeakDbtp,
  meteringVectorscope,
  mfcc,
  mfccToAudio,
  mfccToMel,
  midiToHz,
  momentaryLufs,
  nnlsChroma,
  noteSegments,
  noteToHz,
  onsetBacktrack,
  onsetStrength,
  onsetStrengthMulti,
  padCenter,
  pcen,
  peakPick,
  piptrack,
  pitchPyin,
  pitchTuning,
  pitchYin,
  plp,
  polyFeatures,
  powerToDb,
  preemphasis,
  pseudoCqt,
  readAudioTags,
  reassignedSpectrogram,
  referenceHzToTuning,
  rmsEnergy,
  samplesToFrames,
  segmentAgglomerative,
  segmentCrossSimilarity,
  segmentLagToRecurrence,
  segmentPathEnhance,
  segmentRecurrenceMatrix,
  segmentRecurrenceToLag,
  segmentSubsegment,
  shortTermLufs,
  spectralBandwidth,
  spectralCentroid,
  spectralContrast,
  spectralFlatness,
  spectralFlux,
  spectralRolloff,
  splitSilence,
  splitSilenceCommon,
  splitSilenceCommonWithReport,
  stft,
  tempogram,
  tempogramRatio,
  timeToFrames,
  tone,
  tonnetz,
  trimSilence,
  tuningToReferenceHz,
  vectorNormalize,
  version,
  voiceChangerAbiVersion,
  vqt,
  vqtToAudio,
  waveformPeakPyramid,
  waveformPeaks,
  zeroCrossingRate,
  zeroCrossings
};
//# sourceMappingURL=analysis.js.map