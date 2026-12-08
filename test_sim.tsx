import { evaluate, VEHICLES, laneStateV } from './src/App';
import lanes from './src/lanes.json';
const L: any[] = lanes as any;
const kx = (la: number) => 111320 * Math.cos(la * Math.PI / 180), ky = 110574;
function rnd() { let s = 12345; return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296; }
const R = rnd(); const gauss = () => Math.sqrt(-2 * Math.log(R() + 1e-9)) * Math.cos(2 * Math.PI * R());
// vehicle logic: Saturday 11:10
const sat = 6, min = 670;
const tl = L.find(l => l.k && l.sa.length === 1 && l.sa[0][0] === 0 && l.sa[0][1] >= 1440 && l.v.includes('t') && l.p[0].length > 2);
const mid = tl.p[0][Math.floor(tl.p[0].length / 2)];
const pos = (la: number, lo: number, extra: any = {}) => ({ lat: la, lon: lo, acc: 8, heading: null, speed: null, manual: true, ts: 0, ...extra });
for (const v of VEHICLES) { const r = evaluate(pos(mid[0], mid[1]), sat, min, v); console.log(v.id, tl.v, '->', r.level, '|', r.title); }
// parallel pairs: find lane pairs within 6-35 m, near parallel
function nd(a: number[], l: any) { let b = 1e9; for (const p of l.p) for (const q of p) { const d = Math.hypot((a[0] - q[0]) * ky, (a[1] - q[1]) * kx(a[0])); if (d < b) b = d; } return b; }
const cand: any[] = [];
for (let i = 0; i < L.length && cand.length < 400; i++) { const a = L[i]; if (!a.k) continue; const pt = a.p[0][Math.floor(a.p[0].length / 2)]; if (!pt) continue;
  for (let j = i + 1; j < Math.min(L.length, i + 6); j++) { const b = L[j]; if (!b.k) continue; const d = nd(pt, b); if (d > 8 && d < 30 && a.ty === b.ty) cand.push([i, j, d]); } }
console.log('pairs', cand.length);
let ok1 = 0, ok2 = 0, n = 0, wrongSingle = 0, pk1 = 0, pk2 = 0;
for (const [i, j, d] of cand.slice(0, 120)) {
  const a = L[i]; const seg = a.p[0]; const k = Math.floor(seg.length / 2); if (k < 1) continue;
  const A = seg[k - 1], B = seg[k]; const dx = (B[1] - A[1]) * kx(A[0]), dy = (B[0] - A[0]) * ky; const len = Math.hypot(dx, dy); if (len < 6) continue;
  const ux = dx / len, uy = dy / len; const hd = (Math.atan2(ux, uy) * 180 / Math.PI + 360) % 360;
  // track: 8 fixes 1 s apart at 10 m/s along a, offset 2 m, noise 5 m
  const trk: any[] = []; const cx = B[1], cy = B[0];
  for (let t = -7; t <= 0; t++) { const e = gauss() * 5, nn = gauss() * 5; const la = cy + (uy * 10 * t + nn) / ky; const lo = cx + (ux * 10 * t + e) / kx(cy); trk.push({ lat: la, lon: lo, acc: 8, t: t * 1000 }); }
  const last = trk[trk.length - 1];
  const withT = evaluate({ lat: last.lat, lon: last.lon, acc: 8, heading: hd, speed: 10, manual: false, ts: 0, trk }, sat, min, VEHICLES[0]);
  const single = evaluate({ lat: last.lat, lon: last.lon, acc: 8, heading: hd, speed: 10, manual: false, ts: 0 }, sat, min, VEHICLES[0]);
  const pa = (r: any) => { const ra = r.lanes.findIndex((x: any) => x.lane === a), rb = r.lanes.findIndex((x: any) => x.lane === L[j]); return ra >= 0 && (rb < 0 || ra < rb); };
  if (pa(withT)) pk1++; if (pa(single)) pk2++;
  n++; if (withT.lanes[0]?.lane === a) ok1++; if (single.lanes[0]?.lane === a) ok2++;
}
console.log('pair-only: A ranked before B: track',pk1+'/'+n,'single',pk2+'/'+n);
console.log('first-match is true lane: with track', ok1 + '/' + n, ' single fix', ok2 + '/' + n);
