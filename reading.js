// Local audio and pinyin helpers adapted from mili-tts web/site/reading.js (Apache-2.0).

const MARKS = { a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", ü: "ǖǘǚǜ" };

export function marked(syllable) {
  const tone = Number(syllable.at(-1));
  const letters = [...syllable.slice(0, -1).replace("v", "ü")];
  if (!(tone >= 1 && tone <= 4)) return letters.join("");
  const vowels = letters.flatMap((letter, i) => (letter in MARKS ? [i] : []));
  const place = vowels.find((i) => "ae".includes(letters[i])) ?? (letters.join("").includes("ou") ? letters.indexOf("o") : vowels.at(-1));
  if (place !== undefined) letters[place] = MARKS[letters[place]][tone - 1];
  return letters.join("");
}

export function cells(text, { symbols, tones, pinyin, symbol_spans: spans }) {
  const out = [];
  let syllable = 0, previous = null;
  for (const [i, span] of spans.entries()) {
    if (!span) {
      if (out.length) out.at(-1).tokens[1] = i + 1;
      continue;
    }
    const key = `${span.utf16_start}-${span.utf16_end}`;
    if (key !== previous) out.push({ text: text.slice(span.utf16_start, span.utf16_end), pinyin: [], tokens: [out.length ? i : 0, i + 1] });
    out.at(-1).tokens[1] = i + 1;
    if (tones[i]) out.at(-1).pinyin.push(marked(pinyin[syllable++]));
    previous = key;
  }
  if (out.length) out.at(-1).tokens[1] = symbols.length;
  return out;
}

export function rest(text, { symbols, symbol_spans: spans }, next) {
  const ends = spans.findLast(Boolean)?.utf16_end, begins = next?.symbol_spans.find(Boolean)?.utf16_start;
  if (begins === undefined) return 0;
  if (/[\n\r]/.test(text.slice(ends, begins))) return 0.75;
  const mark = symbols.at(-2);
  return /^[.!?…]$/.test(mark) ? 0.5 : /^[,;]$/.test(mark) ? 0.25 : 0;
}

export function rested(audio, seconds, sampleRate, hop) {
  const size = sampleRate / 100, loud = loudness(audio, size), last = loud.findLastIndex((v) => v > 0.04);
  const frames = Math.ceil(((last + 1) * size + seconds * sampleRate - audio.length) / hop);
  if (!seconds || frames <= 0) return audio;
  const out = new Float32Array(audio.length + frames * hop);
  out.set(audio);
  return out;
}

export function loudness(audio, size) {
  const out = [];
  for (let at = 0; at < audio.length; at += size) {
    const end = Math.min(audio.length, at + size);
    let sum = 0;
    for (let i = at; i < end; i++) sum += audio[i] * audio[i];
    out.push(Math.min(1, Math.sqrt(sum / (end - at)) * 4));
  }
  return out;
}

export function wavHeader(length, sampleRate) {
  const view = new DataView(new ArrayBuffer(44 + length * 2));
  const ascii = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF"); view.setUint32(4, 36 + length * 2, true); ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  ascii(36, "data"); view.setUint32(40, length * 2, true);
  return view;
}

// Writes one float chunk as 16-bit PCM starting at sample `offset`; returns the next offset.
export function wavPart(view, part, offset) {
  let at = 44 + offset * 2;
  for (let i = 0; i < part.length; i++) {
    view.setInt16(at, Math.max(-1, Math.min(1, part[i])) * 32767, true);
    at += 2;
  }
  return offset + part.length;
}

export function wav(parts, sampleRate) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const view = wavHeader(length, sampleRate);
  let at = 0;
  for (const part of parts) at = wavPart(view, part, at);
  return new Blob([view], { type: "audio/wav" });
}
