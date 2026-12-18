// Generates the PWA PNG icons into dist/ at build time, using only Node's
// built-in zlib, so no binary icon files need to be committed to the repo.
// Usage: node scripts/generate-icons.mjs [outDir]   (default: dist)
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const outDir = process.argv[2] || 'dist';
mkdirSync(outDir, { recursive: true });

// --- minimal PNG encoder (RGBA, filter 0) ---
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    raw[y * (1 + size * 4)] = 0;
    rgba.copy(raw, y * (1 + size * 4) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- drawing: a yellow bus front over lane dashes, on dark blue ---
const inRoundedRect = (x, y, x0, y0, x1, y1, r) => {
  const cx = Math.max(x0 + r, Math.min(x, x1 - r));
  const cy = Math.max(y0 + r, Math.min(y, y1 - r));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r && x >= x0 && x <= x1 && y >= y0 && y <= y1;
};
const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

function pixel(x, y) {
  // background: vertical gradient, dark blue
  let rgb = [11 + 10 * (1 - y), 36 + 22 * (1 - y), 64 + 31 * (1 - y)];
  // lane dashes below the bus (two columns, perspective-ish)
  for (const cx of [0.38, 0.62]) {
    for (const [y0, y1] of [[0.80, 0.86], [0.90, 0.97]]) {
      if (Math.abs(x - cx) < 0.022 && y >= y0 && y <= y1) rgb = [245, 197, 24];
    }
  }
  // bus body
  if (inRoundedRect(x, y, 0.24, 0.20, 0.76, 0.72, 0.09)) rgb = [245, 197, 24];
  // windshield
  if (inRoundedRect(x, y, 0.30, 0.27, 0.70, 0.46, 0.04)) rgb = [17, 21, 27];
  // route sign strip
  if (inRoundedRect(x, y, 0.40, 0.50, 0.60, 0.56, 0.02)) rgb = [17, 21, 27];
  // headlights
  if (inCircle(x, y, 0.33, 0.63, 0.045) || inCircle(x, y, 0.67, 0.63, 0.045)) rgb = [255, 248, 220];
  // wheels
  if (inRoundedRect(x, y, 0.28, 0.70, 0.38, 0.78, 0.03) || inRoundedRect(x, y, 0.62, 0.70, 0.72, 0.78, 0.03)) rgb = [17, 21, 27];
  return rgb;
}

function render(size, scale) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      // map into glyph space, centred, scaled (maskable icons use 0.8)
      const x = 0.5 + ((i + 0.5) / size - 0.5) / scale;
      const y = 0.5 + ((j + 0.5) / size - 0.5) / scale;
      const inside = x >= 0 && x <= 1 && y >= 0 && y <= 1;
      const [r, g, b] = inside ? pixel(x, y) : pixel(0.5, Math.min(1, Math.max(0, y)));
      const o = (j * size + i) * 4;
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
    }
  }
  return encodePng(size, rgba);
}

for (const [name, size, scale] of [
  ['icon-192.png', 192, 1],
  ['icon-512.png', 512, 1],
  ['icon-maskable-512.png', 512, 0.8],
]) {
  writeFileSync(join(outDir, name), render(size, scale));
  console.log(`wrote ${join(outDir, name)} (${size}x${size})`);
}
