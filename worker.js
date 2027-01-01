// Local WebAssembly inference worker for mili-voice-studio.
// Runtime and weights are served from ./bin and listed in ./files.json (Apache-2.0, kevinzhow/mili-tts).

const relaxed = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0,
  65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11]));

const CACHE_NAME = "mili-voice-studio-v1";

let mili, module, voices;
let ready = false;
let current = 0, chosen = "", preferred = 0;
const models = new Map();

const openCache = () => globalThis.caches?.open(CACHE_NAME).catch(() => null);

let resolveInit;
const inited = new Promise((resolve) => { resolveInit = resolve; });
const initFallback = setTimeout(() => resolveInit && resolveInit(), 800);

async function pruneCache(keep) {
  const cache = await openCache();
  if (!cache?.keys) return;
  for (const request of await cache.keys()) {
    const name = new URL(request.url).pathname.replace(/^\//, "");
    if (!keep.has(name)) await cache.delete(request);
  }
}

async function openSource(name) {
  const cache = await openCache();
  let response = await cache?.match(name);
  if (!response) {
    response = await fetch(name);
    if (!response.ok) throw new Error(`${name} (${response.status})`);
    cache?.put(name, response.clone()).catch(() => {});
  }
  return response;
}

async function readAll(response, expected, report) {
  const total = expected || Number(response.headers.get("content-length")) || 0;
  const chunks = [];
  let length = 0;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      length += value.length;
      if (total) report(Math.min(1, length / total));
    }
  } else {
    const bytes = new Uint8Array(await response.arrayBuffer());
    chunks.push(bytes);
    length = bytes.length;
  }
  if (!total) report(1);
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return bytes;
}

function finishVoice() {
  const model = mili.load_voice();
  mili.speak(["<bos>", "a", "<eos>"], new Uint8Array([0, 1, 0]), model, 0, 1, 0, 0).free();
  return model;
}

function add(bytes) {
  const at = module.reserve(bytes.length);
  new Uint8Array(module.wasm_memory().buffer, at, bytes.length).set(bytes);
  return finishVoice();
}

// Streams a voice GGUF straight into the wasm memory slot reserved for it:
// one copy instead of buffer -> merged array -> wasm memory. Falls back to the
// two-step path when the runtime doesn't expose reserve/wasm_memory or streaming.
async function streamVoice(response, file, report) {
  const size = file.size;
  const canStream = response.body?.getReader && typeof module.reserve === "function" && typeof module.wasm_memory === "function";
  if (!canStream) {
    const bytes = await readAll(response, size, report);
    return add(bytes);
  }
  const at = module.reserve(size);
  const target = new Uint8Array(module.wasm_memory().buffer, at, size);
  let written = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (written + value.length > size) throw new Error(`${file.name} 超出预期大小`);
    target.set(value, written);
    written += value.length;
    report(Math.min(1, written / size));
  }
  if (written !== size) throw new Error(`${file.name} 下载不完整（${written}/${size}）`);
  report(1);
  return finishVoice();
}

async function loadModelFile(file, report) {
  return streamVoice(await openSource(file.name), file, report);
}

async function load() {
  const files = await (await fetch("files.json", { cache: "no-cache" })).json();
  const { glue, wasm } = files[relaxed ? "relaxed" : "simd"];
  voices = files.voices;
  await inited;
  clearTimeout(initFallback);
  const voice = voices[preferred] ?? voices[0];
  pruneCache(new Set([wasm.name, files.yomi.name, ...voices.map((v) => v.file.name)])).catch(() => {});
  const wanted = [wasm, files.yomi, voice.file];
  const total = wanted.reduce((sum, file) => sum + file.size, 0);
  const got = [0, 0, 0];
  const report = (i) => (ratio) => {
    got[i] = ratio * wanted[i].size;
    const doneBytes = Math.min(total, got[0] + got[1] + got[2]);
    postMessage({ type: "progress", done: doneBytes / total, doneBytes, totalBytes: total });
  };
  const [wasmResponse, yomiResponse, voiceResponse] = await Promise.all(wanted.map((file) => openSource(file.name)));
  const code = await readAll(wasmResponse, wasm.size, report(0));
  module = await import(`./${glue}`);
  await module.default({ module_or_path: code });
  mili = new module.Mili();
  const yomi = await readAll(yomiResponse, files.yomi.size, report(1));
  mili.load_yomi(yomi);
  const model = await streamVoice(voiceResponse, voice.file, report(2));
  models.set(voice.file.name, model);
  ready = true;
  postMessage({
    type: "ready",
    voices: voices.map((v) => v.voice),
    voice: voices.indexOf(voice),
    sampleRate: mili.sample_rate(),
    hop: mili.hop(),
    wasmBytes: code.length,
    yomiBytes: yomi.length,
    simd: relaxed ? "relaxed" : "simd",
  });
}

function model(file, report = true) {
  if (!models.has(file.name)) {
    const received = (ratio) => report && chosen === file.name && postMessage({ type: "fetch", id: current, done: ratio });
    received(0);
    models.set(file.name, loadModelFile(file, received).catch((error) => {
      models.delete(file.name);
      throw error;
    }));
  }
  return models.get(file.name);
}

async function warm(voice) {
  if (!ready || !voices?.[voice]) return;
  const { file } = voices[voice];
  if (models.has(file.name)) return;
  try { await model(file, false); } catch {}
}

async function speak({ id, text, voice, speed, pitch }) {
  if (!mili) throw new Error("模型尚未就绪");
  current = id;
  const { file, who } = voices[voice];
  chosen = file.name;
  const place = await model(file);
  if (current !== id) return;
  const sentences = JSON.parse(mili.read(text));
  postMessage({ type: "read", id, sentences });
  for (const [index, { symbols, tones }] of sentences.entries()) {
    const start = performance.now();
    const speech = mili.speak(symbols, Uint8Array.from(tones), place, who, speed, pitch, 0);
    const audio = speech.audio(), durations = speech.durations();
    speech.free();
    postMessage({ type: "audio", id, index, audio, durations, took: performance.now() - start }, [audio.buffer, durations.buffer]);
    await new Promise((resolve) => setTimeout(resolve));
    if (current !== id) return;
  }
  postMessage({ type: "done", id });
}

const failed = (id) => (error) => postMessage({ type: "error", id, message: error?.message ?? String(error) });

onmessage = ({ data }) => {
  if (data.type === "init") {
    preferred = Math.max(0, Math.floor(Number(data.voice) || 0));
    resolveInit?.();
  } else if (data.type === "speak") {
    speak(data).catch(failed(data.id));
  } else if (data.type === "stop") {
    current = 0;
  } else if (data.type === "warm") {
    warm(Math.floor(Number(data.voice) || 0));
  }
};

load().catch(failed(0));
