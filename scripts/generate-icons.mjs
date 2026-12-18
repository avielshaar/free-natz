// Generates the app icons into dist/ at build time, using only Node's built-in
// zlib, so no binary icon files need to be committed to the repo.
// Artwork: overhead view of a road with a public-transport lane — flat geometry,
// dark field, white lane-divider dashes, yellow lane line and the painted diamond.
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

// --- artwork, in a 0..1 square ---
const FIELD = [16, 24, 40];    // #101828 app background
const ROAD = [30, 39, 58];     // #1e273a asphalt
const LANE = [42, 52, 70];     // #2a3446 the bus lane itself, a touch lighter
const EDGE = [213, 219, 228];  // #d5dbe4 white road edge line
const WHITE = [242, 244, 247]; // #f2f4f7 lane divider dashes
const YELLOW = [247, 197, 31]; // #f7c51f lane marking

const ROAD_X0 = 0.1875, ROAD_X1 = 0.8125, ROAD_Y0 = 0.125, ROAD_Y1 = 0.875;
const EDGE_W = 0.01171875;
const LANE_X = 0.578125, YELLOW_HW = 0.01953125;      // bus-lane boundary line
const DASH_X = 0.3828125, DASH_HW = 0.01171875;       // divider between the two ordinary lanes
const DASH_LEN = 0.109375, DASH_GAP = 0.0625;
const DIA_CX = 0.6953125, DIA_HW = 0.0546875, DIA_HH = 0.109375;

const DASH_TOP = ROAD_Y0 + DASH_GAP;
const DASH_PERIOD = DASH_LEN + DASH_GAP;

function pixel(x, y) {
  if (x < ROAD_X0 || x > ROAD_X1 || y < ROAD_Y0 || y > ROAD_Y1) return FIELD;
  let rgb = x >= LANE_X ? LANE : ROAD;
  if (x < ROAD_X0 + EDGE_W || x > ROAD_X1 - EDGE_W) rgb = EDGE;
  if (Math.abs(x - LANE_X) <= YELLOW_HW) rgb = YELLOW;
  if (Math.abs(x - DASH_X) <= DASH_HW) {
    const rel = y - DASH_TOP;
    if (rel >= 0) {
      const phase = rel - Math.floor(rel / DASH_PERIOD) * DASH_PERIOD;
      if (phase <= DASH_LEN) rgb = WHITE;
    }
  }
  if (Math.abs(x - DIA_CX) / DIA_HW + Math.abs(y - 0.5) / DIA_HH <= 1) rgb = YELLOW;
  return rgb;
}

// 4x4 supersampling, so the thin markings stay smooth at every size.
const SS = 4;
function render(size, scale) {
  const rgba = Buffer.alloc(size * size * 4);
  const n = SS * SS;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          // map the sample into glyph space, centred, scaled (maskable icons use 0.8)
          const x = 0.5 + ((i + (sx + 0.5) / SS) / size - 0.5) / scale;
          const y = 0.5 + ((j + (sy + 0.5) / SS) / size - 0.5) / scale;
          const c = x >= 0 && x <= 1 && y >= 0 && y <= 1 ? pixel(x, y) : FIELD;
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const o = (j * size + i) * 4;
      rgba[o] = Math.round(r / n);
      rgba[o + 1] = Math.round(g / n);
      rgba[o + 2] = Math.round(b / n);
      rgba[o + 3] = 255;
    }
  }
  return encodePng(size, rgba);
}

// favicon.ico holding PNG entries, for browsers that still ask for it
function ico(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + 16 * entries.length;
  entries.forEach((e, i) => {
    const o = i * 16;
    dir[o] = e.size >= 256 ? 0 : e.size;
    dir[o + 1] = e.size >= 256 ? 0 : e.size;
    dir[o + 2] = 0;
    dir[o + 3] = 0;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(e.png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.png.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

const files = [
  ['icon-16.png', 16, 1],
  ['icon-32.png', 32, 1],
  ['icon-180.png', 180, 1],
  ['icon-192.png', 192, 1],
  ['icon-512.png', 512, 1],
  ['icon-maskable-512.png', 512, 0.8],
];
for (const [name, size, scale] of files) {
  writeFileSync(join(outDir, name), render(size, scale));
  console.log(`wrote ${join(outDir, name)} (${size}x${size}${scale === 1 ? '' : `, art at ${scale}`})`);
}
writeFileSync(
  join(outDir, 'favicon.ico'),
  ico([16, 32, 48].map((size) => ({ size, png: render(size, 1) }))),
);
console.log(`wrote ${join(outDir, 'favicon.ico')} (16, 32, 48)`);
