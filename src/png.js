// The picture that a link to /u/<login> shows in chats and on social sites, as a PNG: those sites do not take SVG.
// It is drawn here, because a Worker has no canvas. The letters come from card-font.bin, which tools/card_font.py writes.
import FONT from "./card-font.bin";
import { unitFor, n } from "../public/words.js";

export const WIDTH = 1200,
  HEIGHT = 630;
const LEFT = 72,
  RIGHT = WIDTH - LEFT,
  LEVELS = 16,
  PAGE = [0x10, 0x24, 0x2f]; // the dark colours of style.css
const INKS = {
  ink: [0xe4, 0xee, 0xf0],
  soft: [0xa0, 0xb7, 0xbf],
  line: [0x31, 0x50, 0x5e],
  wave: [0x5b, 0x8d, 0xef],
  NPM: [0x3f, 0x8f, 0xe0],
  PYPI: [0xc9, 0x92, 0x1a],
  CARGO: [0xd4, 0x4a, 0x86],
  MAVEN: [0x64, 0x82, 0x32],
};
const NAMES = Object.keys(INKS),
  first = ink => Math.max(0, NAMES.indexOf(ink)) * LEVELS;

const through = async (bytes, stream) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
let font; // { faces, pixels }
async function loadFont() {
  if (font) return font;
  const raw = await through(FONT, new DecompressionStream("deflate")),
    start = 4 + new DataView(raw.buffer).getUint32(0, true);
  return (font = { faces: JSON.parse(new TextDecoder().decode(raw.subarray(4, start))), pixels: raw.subarray(start) });
}

const glyph = (glyphs, c) => (Object.hasOwn(glyphs, c) ? glyphs[c] : glyphs["?"]);
const width = (glyphs, text) => [...text].reduce((w, c) => w + glyph(glyphs, c)[4], 0);
/** The text, cut so that it fits. */
function fit(glyphs, text, room) {
  if (width(glyphs, text) <= room) return text;
  const c = [...text];
  while (c.length && width(glyphs, c.join("") + "...") > room) c.pop();
  return c.join("") + "...";
}
/** At most `most` lines; a word that is wider than a line is cut. */
export function wrap(glyphs, text, room, most) {
  const lines = [],
    words = text.split(/\s+/).filter(Boolean);
  words.forEach((word, i) => {
    if (lines.length > most) return;
    const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && width(glyphs, longer) <= room) lines[lines.length - 1] = longer;
    else if (lines.length === most) {
      lines[most - 1] = fit(glyphs, `${lines[most - 1]} ${words.slice(i).join(" ")}`, room);
      lines.length = most;
      words.length = i;
    } else lines.push(fit(glyphs, word, room));
  });
  return lines;
}

const CRC = Uint32Array.from({ length: 256 }, (_, c) => {
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function chunk(type, data) {
  const out = new Uint8Array(data.length + 12),
    view = new DataView(out.buffer);
  let crc = -1;
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  for (let i = 4; i < data.length + 8; i++) crc = CRC[(crc ^ out[i]) & 255] ^ (crc >>> 8);
  view.setUint32(data.length + 8, ~crc);
  return out;
}
async function png(rows) {
  const head = new Uint8Array(13),
    view = new DataView(head.buffer);
  view.setUint32(0, WIDTH);
  view.setUint32(4, HEIGHT);
  head.set([8, 3], 8); // 8 bits, a palette
  const palette = Object.values(INKS)
    .flatMap(ink =>
      Array.from({ length: LEVELS }, (_, l) =>
        ink.map((c, i) => Math.round(PAGE[i] + ((c - PAGE[i]) * l) / (LEVELS - 1))),
      ),
    )
    .flat();
  return new Blob([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head),
    chunk("PLTE", new Uint8Array(palette)),
    chunk("IDAT", await through(rows, new CompressionStream("deflate"))),
    chunk("IEND", new Uint8Array()),
  ]).arrayBuffer();
}

/** `brief` is what the Desk keeps next to a map. */
export async function picture(brief) {
  const { faces, pixels } = await loadFont(),
    { title, text, logo } = faces,
    rows = new Uint8Array((WIDTH + 1) * HEIGHT); // each row starts with its filter, 0
  const stamp = ([left, top, w, h, , at], x, y, from) => {
    for (let r = 0; r < h; r++) {
      const to = (y + top + r) * (WIDTH + 1) + 1 + x + left;
      for (let i = 0; i < w; i++) {
        const level = pixels[at + r * w + i];
        if (level) rows[to + i] = from + level;
      }
    }
  };
  const say = (glyphs, ink, t, x, y) => {
    for (const c of t) {
      const g = glyph(glyphs, c);
      stamp(g, x, y, first(ink));
      x += g[4];
    }
  };
  stamp(logo.m, LEFT, 44, first("ink"));
  stamp(logo.w, LEFT, 44, first("wave"));
  say(text, "ink", "Machcone", LEFT + 78, 85);
  const address = fit(text, `machcone.taiwancapex.com/u/${brief.login}`, 780);
  say(text, "soft", address, RIGHT - width(text, address), 85);
  // A name in letters that the font lacks gives way to the username.
  const plain = [...(brief.name || "")].every(c => Object.hasOwn(title, c))
    ? brief.title
    : brief.title.split(brief.name).join(brief.login);
  wrap(title, plain, RIGHT - LEFT, 3).forEach((l, i) => say(title, "ink", l, LEFT, 190 + i * 66));
  const top = brief.top || [],
    unit = unitFor(Math.max(1, ...top.map(r => r.total)), 100);
  for (let x = LEFT; x < RIGHT; x++) rows[368 * (WIDTH + 1) + 1 + x] = first("line") + LEVELS - 1;
  if (!top.length) wrap(text, brief.facts, RIGHT - LEFT, 3).forEach((l, i) => say(text, "soft", l, LEFT, 426 + i * 44));
  top.forEach((r, i) => {
    const y = 418 + i * 44,
      count = n(r.total),
      from = first(r.system);
    say(text, "ink", fit(text, r.name, 330), LEFT, y);
    say(text, "ink", count, RIGHT - width(text, count), y);
    for (let k = 0; k < Math.round(r.total / unit); k++) {
      const cx = 440 + Math.floor(k / 3) * 12,
        cy = y - 21 + (k % 3) * 11;
      for (let dy = -4; dy <= 4; dy++)
        for (let dx = -4; dx <= 4; dx++) {
          const l = Math.round(Math.min(1, Math.max(0, 4.6 - Math.hypot(dx, dy))) * (LEVELS - 1));
          if (l) rows[(cy + dy) * (WIDTH + 1) + 1 + cx + dx] = from + l;
        }
    }
  });
  if (top.length)
    say(
      text,
      "soft",
      fit(
        text,
        `${brief.source ? "Packages that name each as a dependency" : "Packages that depend on each, at least"}. One dot: ${n(unit)}.`,
        RIGHT - LEFT,
      ),
      LEFT,
      598,
    );
  return png(rows);
}
