// Local WebAssembly inference worker for mili-voice-studio.
// Runtime and weights are served from ./bin and listed in ./files.json (Apache-2.0, kevinzhow/mili-tts).

const relaxed = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0,
  65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11]));

let mili, module, voices;
let current = 0, chosen = "";
const models = new Map();

const openCache = () => globalThis.caches?.open("mili-voice-studio-v1").catch(() => null);

async function download(name, received) {
  const cache = await openCache();
  let response = await cache?.match(name);
  if (!response) {
    response = await fetch(name);
    if (!response.ok) throw new Error(`${name} (${response.status})`);
    cache?.put(name, response.clone()).catch(() => {});
  }
  const total = Number(response.headers.get("content-length")) || 0;
  const chunks = [];
  let length = 0;
  if (response.body?.getReader) {
    for (const reader = response.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      length += value.length;
      if (total) received(length / total, length, total);
    }
  } else {
    const bytes = new Uint8Array(await response.arrayBuffer());
    chunks.push(bytes);
    length = bytes.length;
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  if (!total) received(1, length, length);
  return bytes;
}

async function load() {
  const files = await (await fetch("files.json", { cache: "no-cache" })).json();
  const { glue, wasm } = files[relaxed ? "relaxed" : "simd"];
  voices = files.voices;
  const wanted = [wasm, files.yomi, voices[0].file];
  const total = wanted.reduce((sum, file) => sum + file.size, 0);
  const got = wanted.map(() => 0);
  const [code, yomi, voice] = await Promise.all(wanted.map((file, i) => download(file.name, (ratio) => {
    got[i] = ratio * file.size;
    const doneBytes = Math.min(total, got.reduce((a, b) => a + b, 0));
    postMessage({ type: "progress", done: doneBytes / total, doneBytes, totalBytes: total });
  })));
  module = await import(`./${glue}`);
  await module.default({ module_or_path: code });
  mili = new module.Mili();
  mili.load_yomi(yomi);
  models.set(voices[0].file.name, add(voice));
  postMessage({
    type: "ready",
    voices: voices.map((v) => v.voice),
    sampleRate: mili.sample_rate(),
    hop: mili.hop(),
    wasmBytes: code.length,
    yomiBytes: yomi.length,
    simd: relaxed ? "relaxed" : "simd",
  });
}

function add(bytes) {
  const at = module.reserve(bytes.length);
  new Uint8Array(module.wasm_memory().buffer, at, bytes.length).set(bytes);
  const model = mili.load_voice();
  mili.speak(["<bos>", "a", "<eos>"], new Uint8Array([0, 1, 0]), model, 0, 1, 0, 0).free();
  return model;
}

function model(file) {
  if (!models.has(file.name)) {
    const received = (ratio) => chosen === file.name && postMessage({ type: "fetch", id: current, done: ratio });
    received(0);
    models.set(file.name, download(file.name, received).then(add).catch((error) => {
      models.delete(file.name);
      throw error;
    }));
  }
  return models.get(file.name);
}

async function speak({ id, text, voice, speed, pitch }) {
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
  if (data.type === "speak") speak(data).catch(failed(data.id));
  if (data.type === "stop") current = 0;
};
load().catch(failed(0));
