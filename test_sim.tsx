declare const process: any;
import { evaluate, VEHICLES, laneStateV, lanesAlongRoute, LANES, alertTransition, preCloseWarning, nextChangeMins, searchLanes, occText } from './src/App';
const L: any[] = LANES as any;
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

// --- assertions (npm test must fail loudly, not just print) ---
let failures = 0;
const check = (name: string, cond: boolean) => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name); if (!cond) failures++; };
check('lane data loaded (>900 segments)', L.length > 900);
check('found a 24h Saturday lane allowing taxis', !!tl);
// On that lane at Sat 11:10: a private car is blocked, a taxi is allowed.
const carR = evaluate(pos(mid[0], mid[1]), sat, min, VEHICLES[0]);
const taxiR = evaluate(pos(mid[0], mid[1]), sat, min, VEHICLES.find(v => v.id === 'taxi')!);
check('private car not given the green light', carR.level === 'active' || carR.level === 'unknown');
check('taxi allowed on active lane', taxiR.level !== 'active');
check('laneStateV: taxi allowed flag', laneStateV(tl, sat, min, VEHICLES.find(v => v.id === 'taxi')!).allowed === true);
check('laneStateV: car still active', laneStateV(tl, sat, min, VEHICLES[0]).level === 'active');
// Far from any lane (middle of the sea) there is no lane to report.
const sea = evaluate(pos(32.0, 34.0), sat, min, VEHICLES[0]);
check('no lane in the sea', sea.level === 'none' || sea.lanes.length === 0);
// Simulated-track matching: with a GPS track, the true lane should rank
// first for a clear majority of parallel-lane cases.
check('simulated pairs found', n > 20);
check('track matching ranks true lane first >60%', n > 0 && ok1 / n > 0.6);
if (failures) { console.error(failures + ' check(s) failed'); process.exit(1); }
console.log('All checks passed.');

// Route sampling regression: a lane near a bend at route point index 1 must be found.
// The old code sampled every 3rd route point (indices 0 and 3 here), so the bend
// segment was skipped and this lane was missed.
const bendRoute: [number, number][] = [[32.0000, 34.7000], [32.0100, 34.7000], [32.0100, 34.7200], [32.0200, 34.7200]];
const bendLane: any = { n: 'bend-lane', p: [[[32.0102, 34.7050], [32.0102, 34.7150]]], ty: '', wk: [], fr: [], sa: [], k: 1, v: '', c: '', st: 0, au: '' };
const farLane: any = { n: 'far-lane', p: [[[32.0500, 34.7050], [32.0500, 34.7150]]], ty: '', wk: [], fr: [], sa: [], k: 1, v: '', c: '', st: 0, au: '' };
const bendHits = lanesAlongRoute(bendRoute, [bendLane, farLane]);
check('route bend lane found (no 1-in-3 sampling)', bendHits.some(h => h.lane === bendLane));
check('far lane not matched to route', !bendHits.some(h => h.lane === farLane));
if (failures) { console.error(failures + ' check(s) failed'); process.exit(1); }
console.log('Route checks passed.');

// --- upgrade checks: alerts, pre-close, search, decoded data ---
check('decoded lanes have geometry', L.every((l: any) => l.p.length && l.p[0].length >= 2 && Math.abs(l.p[0][0][0]) > 29 && Math.abs(l.p[0][0][0]) < 34));
check('alert only on allowed<->forbidden flips', alertTransition('inactive', 'active') === 'forbidden' && alertTransition('active', 'inactive') === 'allowed' && alertTransition('unknown', 'active') === null && alertTransition('active', 'unknown') === null && alertTransition('none', 'inactive') === null);
check('pre-close only when allowed and <=5min', preCloseWarning('inactive', 5) && preCloseWarning('inactive', 1) && !preCloseWarning('inactive', 6) && !preCloseWarning('active', 3) && !preCloseWarning('inactive', null));
const wkLane: any = { n: 'x', p: [[[32, 34.7], [32.01, 34.7]]], ty: '', wk: [[420, 600]], fr: [], sa: [], k: 1, v: '', c: '', st: 0, au: '' };
check('nextChangeMins before window', nextChangeMins(wkLane, 1, 415) === 5);
check('nextChangeMins inside window', nextChangeMins(wkLane, 1, 500) === 100);
check('search finds street lanes', searchLanes('אבן גבירול').length > 0 && searchLanes('אבן גבירול').every((l: any) => l.n.includes('אבן גבירול')));
check('search empty for nonsense', searchLanes('זזזזזז').length === 0);
check('search needs 2+ chars', searchLanes('א').length === 0);
if (failures) { console.error(failures + ' check(s) failed'); process.exit(1); }
console.log('Upgrade checks passed.');
check('occupancy lanes present from source', L.filter((l: any) => l.o).length === 36 && L.some((l: any) => l.h === 3));
check('occText carpool and toll', occText({ o: 4 } as any).includes('4+') && occText({ o: 3, h: 3 } as any).includes('חינם') && occText({} as any) === '');
if (failures) { console.error(failures + ' check(s) failed'); process.exit(1); }
console.log('Occupancy checks passed.');
