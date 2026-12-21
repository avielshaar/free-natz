import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import lanesRaw from './lanes.json';

type Lane = { n: string; p: number[][][]; ty: string; wk: number[][]; fr: number[][]; sa: number[][]; k: number; v: string; c: string; st: number; au: string; nt?: string; o?: number; h?: number; uv?: number };
// lanes.json is stored compactly: geometry is delta-encoded integer micro-degrees (1e5,
// ~1.1 m precision, well inside GPS noise) and empty fields are omitted. This roughly
// halves the data payload (572 KB -> 295 KB raw, 119 KB -> 65 KB gzipped) with no
// measurable change to lane matching (simulated-track test unchanged).
type RawLane = { n: string; p: number[][]; ty?: string; wk?: number[][]; fr?: number[][]; sa?: number[][]; k?: number; v?: string; c?: string; st?: number; au: string; nt?: string; o?: number; h?: number; uv?: number };
export function decodeLane(r: RawLane): Lane {
    const p = r.p.map(flat => {
        const pts: number[][] = []; let la = 0, lo = 0;
        for (let i = 0; i + 1 < flat.length; i += 2) { la += flat[i]; lo += flat[i + 1]; pts.push([la / 1e5, lo / 1e5]); }
        return pts;
    });
    return { n: r.n, p, ty: r.ty ?? '', wk: r.wk ?? [], fr: r.fr ?? [], sa: r.sa ?? [], k: r.k ?? 0, v: r.v ?? '', c: r.c ?? '', st: r.st ?? 0, au: r.au, nt: r.nt, o: r.o, h: r.h, uv: r.uv };
}
export const LANES: Lane[] = (lanesRaw as RawLane[]).map(decodeLane);
// Occupancy (carpool) requirement from the government source: HOV = minimum occupants
// for a private vehicle to use the lane; HOT = minimum occupants for free entry to a
// toll (fast) lane. Only shown where the source actually carries it (36 lanes).
export function occText(l: Lane): string {
    if (!l.o) return '';
    return l.h ? `נתיב מהיר בתשלום; כניסה חינם עם ${l.h}+ נוסעים ברכב` : `מותר לרכב פרטי עם ${l.o}+ נוסעים ברכב`;
}

type TP = { lat: number; lon: number; acc: number; t: number };
type Pos = { lat: number; lon: number; acc: number; heading: number | null; speed: number | null; manual: boolean; ts: number; trk?: TP[] };
type Veh = { id: string; name: string; l: string };
export const VEHICLES: Veh[] = [{ id: 'car', name: 'רכב פרטי', l: '' }, { id: 'moto', name: 'אופנוע', l: 'm' }, { id: 'taxi', name: 'מונית', l: 't' }, { id: 'ev', name: 'רכב חשמלי', l: 'e' }, { id: 'van', name: 'ואן / רכב מסחרי', l: 'v' }, { id: 'dis', name: 'רכב נכים', l: 'd' }];
type Level = 'active' | 'inactive' | 'unknown' | 'none';
type LS = { level: Level; next: string; allowed?: boolean };

const TILE = 256;
const VEH: Record<string, string> = { b: 'אוטובוסים אחרים', t: 'מוניות', m: 'אופנועים', e: 'רכב חשמלי', v: 'ואן', d: 'רכב נכים', l: 'רכבת קלה' };

// ---------- time (Israel) ----------
function israelNow(): { day: number; min: number } {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date());
    const get = (t: string) => parts.find(p => p.type === t)?.value ?? '';
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
    const h = parseInt(get('hour'), 10) % 24;
    return { day, min: h * 60 + parseInt(get('minute'), 10) };
}
const fmt = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function windowsFor(l: Lane, day: number): number[][] { return day === 6 ? l.sa : day === 5 ? l.fr : l.wk; }
function laneState(l: Lane, day: number, min: number): LS {
    if (!l.k) return { level: 'unknown', next: '' };
    // Build active intervals on a weekly timeline (minutes from Sunday 00:00), windows may wrap past midnight.
    const iv: number[][] = [];
    for (let w = -1; w <= 2; w++) for (let d = 0; d < 7; d++) for (const [f, t] of windowsFor(l, d)) {
        const s0 = w * 10080 + d * 1440 + f; const e0 = f <= t ? w * 10080 + d * 1440 + t : w * 10080 + (d + 1) * 1440 + t;
        iv.push([s0, e0]);
    }
    iv.sort((x, y) => x[0] - y[0]);
    const m: number[][] = [];
    for (const x of iv) { const last = m[m.length - 1]; if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]); else m.push([x[0], x[1]]); }
    const now = day * 1440 + min;
    const label = (abs: number) => { const dd = Math.floor(abs / 1440); const dn = ((dd % 7) + 7) % 7; const rel = dd - day; const t = fmt(((abs % 1440) + 1440) % 1440); return rel === 0 ? t : rel === 1 ? `מחר ב-${t}` : `ביום ${DAY_NAMES[dn]} ב-${t}`; };
    const cur = m.find(x => x[0] <= now && now < x[1]);
    if (cur) {
        const dayStart = day * 1440;
        if (cur[0] <= dayStart && cur[1] >= dayStart + 1440) return { level: 'active', next: 'תחבורה ציבורית בלבד, 24 שעות' };
        return { level: 'active', next: `תחבורה ציבורית בלבד עד ${label(cur[1])}` };
    }
    const nx = m.find(x => x[0] > now);
    return { level: 'inactive', next: nx ? `תחבורה ציבורית בלבד ${Math.floor(nx[0] / 1440) === day ? 'מ-' : ''}${label(nx[0])}` : '' };
}
export function laneStateV(l: Lane, day: number, min: number, veh: Veh): LS {
    const st = laneState(l, day, min);
    if (st.level === 'active' && veh.l && l.v.includes(veh.l)) return { level: 'inactive', next: `מותר ל${veh.name} בנתיב הזה`, allowed: true };
    return st;
}
// Minutes until this lane's active/inactive state next flips (null if unknown or 24h).
export function nextChangeMins(l: Lane, day: number, min: number): number | null {
    if (!l.k) return null;
    const iv: number[][] = [];
    for (let w = -1; w <= 2; w++) for (let d = 0; d < 7; d++) for (const [f, t] of windowsFor(l, d)) {
        iv.push([w * 10080 + d * 1440 + f, f <= t ? w * 10080 + d * 1440 + t : w * 10080 + (d + 1) * 1440 + t]);
    }
    if (!iv.length) return null;
    iv.sort((x, y) => x[0] - y[0]);
    const m: number[][] = [];
    for (const x of iv) { const last = m[m.length - 1]; if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]); else m.push([x[0], x[1]]); }
    const now = day * 1440 + min;
    const cur = m.find(x => x[0] <= now && now < x[1]);
    if (cur) return cur[1] - cur[0] >= 10080 ? null : cur[1] - now;
    const nx = m.find(x => x[0] > now);
    return nx ? nx[0] - now : null;
}
// Voice/vibration alerts fire only on a real allowed<->forbidden flip, never on
// unknown/none flapping at lane edges.
export function alertTransition(prev: Level, next: Level): 'forbidden' | 'allowed' | null {
    if (prev === 'inactive' && next === 'active') return 'forbidden';
    if (prev === 'active' && next === 'inactive') return 'allowed';
    return null;
}
// Pre-close warning: currently allowed in the lane, but the restriction window
// opens within a few minutes — warn early so the driver can exit before a fine.
export function preCloseWarning(level: Level, minsToChange: number | null): boolean {
    return level === 'inactive' && minsToChange != null && minsToChange > 0 && minsToChange <= 5;
}
const normSearch = (s: string) => s.replace(/["״]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
export function searchLanes(query: string, lanes: Lane[] = LANES, limit = 30): Lane[] {
    const q = normSearch(query);
    if (q.length < 2) return [];
    const terms = q.split(' ');
    return lanes.filter(l => { const hay = normSearch(`${l.n} ${l.au}`); return terms.every(t => hay.includes(t)); }).slice(0, limit);
}
function hoursText(l: Lane, day: number): string {
    if (!l.k) return 'אין שעות במאגר';
    const w = windowsFor(l, day);
    if (!w.length) return 'לא פעיל ביום זה (לפי המאגר)';
    if (w.length === 1 && w[0][0] === 0 && w[0][1] >= 1440) return '24 שעות';
    return w.map(([f, t]) => `\u2066${fmt(f)}–${fmt(t)}\u2069`).join(', ');
}
const vehTxt = (v: string) => v ? [...v].map(k => VEH[k]).filter(x => x && x !== VEH.b).join(', ') : '';
const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

// Jewish holiday note (the ministry data has no holiday rules, so we only warn)
export function holidayKind(now: Date): '' | 'today' | 'eve' | 'hamoed' {
    try {
        const f = (d: Date) => { const p = new Intl.DateTimeFormat('en-u-ca-hebrew', { timeZone: 'Asia/Jerusalem', month: 'long', day: 'numeric' }).formatToParts(d); return { m: (p.find(x => x.type === 'month')?.value || '').toLowerCase(), d: parseInt(p.find(x => x.type === 'day')?.value || '0', 10) }; };
        const isHol = (x: { m: string; d: number }) => (x.m.startsWith('tishri') && [1, 2, 10, 15, 22, 23].includes(x.d)) || (x.m.startsWith('nisan') && [15, 21].includes(x.d)) || (x.m.startsWith('sivan') && x.d === 6);
        const isMoed = (x: { m: string; d: number }) => (x.m.startsWith('tishri') && x.d >= 16 && x.d <= 21) || (x.m.startsWith('nisan') && x.d >= 16 && x.d <= 20);
        const today = f(now), tomorrow = f(new Date(now.getTime() + 864e5));
        if (isHol(today)) return 'today';
        if (isHol(tomorrow)) return 'eve';
        if (isMoed(today)) return 'hamoed';
    } catch { /* ignore */ }
    return '';
}
function holidayNote(): string {
    const k = holidayKind(new Date());
    if (k === 'today') return 'היום חג. בחגים שעות הנת"צ עשויות להיות שונות, בדוק תמרור.';
    if (k === 'eve') return 'מחר חג. בערב חג שעות הנת"צ עשויות להיות שונות, בדוק תמרור.';
    if (k === 'hamoed') return 'חול המועד. שעות הנת"צ עשויות להיות שונות, בדוק תמרור.';
    return '';
}

// ---------- geometry ----------
const R_EARTH = 6371000;
function toXY(lat: number, lon: number, lat0: number) { const k = Math.cos(lat0 * Math.PI / 180); return [lon * Math.PI / 180 * R_EARTH * k, lat * Math.PI / 180 * R_EARTH]; }
type Near = { d: number; b: number };
function nearest(p: Pos, l: Lane): Near {
    const [px, py] = toXY(p.lat, p.lon, p.lat);
    let best: Near = { d: Infinity, b: 0 };
    for (const part of l.p) {
        for (let i = 0; i + 1 < part.length; i++) {
            const [ax, ay] = toXY(part[i][0], part[i][1], p.lat); const [bx, by] = toXY(part[i + 1][0], part[i + 1][1], p.lat);
            const dx = bx - ax, dy = by - ay; const len2 = dx * dx + dy * dy;
            let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0; t = Math.max(0, Math.min(1, t));
            const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
            if (d < best.d) best = { d, b: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 };
        }
    }
    return best;
}
const BOX = new Map<Lane, [number, number, number, number]>();
for (const l of LANES) { let a = 90, b = -90, c = 180, d = -180; for (const part of l.p) for (const [la, lo] of part) { a = Math.min(a, la); b = Math.max(b, la); c = Math.min(c, lo); d = Math.max(d, lo); } BOX.set(l, [a, b, c, d]); }
const angDiff = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

type Result = { level: Level; title: string; detail: string; lanes: { lane: Lane; d: number; st: LS }[]; why: string };

const bearingDiff180 = (a: number, b: number) => { const d = angDiff(a, b); return Math.min(d, 180 - d); };
// Direction of travel from the last few seconds of the track (needs at least ~15 m of movement), else the GPS heading.
export function trackHeading(p: Pos): number | null {
    const t = p.trk;
    if (t && t.length >= 3) {
        const a = t[0], b = t[t.length - 1];
        const [x1, y1] = toXY(a.lat, a.lon, b.lat); const [x2, y2] = toXY(b.lat, b.lon, b.lat);
        if (Math.hypot(x2 - x1, y2 - y1) >= 15) return (Math.atan2(x2 - x1, y2 - y1) * 180 / Math.PI + 360) % 360;
    }
    return p.heading;
}
// Average distance of the recent track points to the lane (weighted by GPS accuracy). Averaging over a few seconds
// cancels single-fix noise, so the side of the road / carriageway is decided by where the whole path runs.
function trackScore(p: Pos, l: Lane): { d: number; b: number } {
    const here = nearest(p, l);
    const t = p.trk;
    if (p.manual || !t || t.length < 3) return here;
    let sw = 0, sd = 0;
    const tn = t[t.length - 1].t;
    for (const q of t.slice(-8)) { const n = nearest({ ...p, lat: q.lat, lon: q.lon, acc: q.acc }, l); const w = Math.exp(-(tn - q.t) / 3000) / Math.max(5, q.acc); sw += w; sd += w * n.d; }
    return { d: sd / sw, b: here.b };
}

export function evaluate(p: Pos | null, day: number, min: number, veh: Veh = VEHICLES[0]): Result {
    if (!p) return { level: 'unknown', title: 'מחכה למיקום…', detail: 'אשר גישה למיקום בדפדפן, או סמן מיקום במפה.', lanes: [], why: '' };
    if (p.acc > 60) return { level: 'unknown', title: 'GPS לא מדויק, בדוק תמרור', detail: `דיוק ${Math.round(p.acc)} מ'. בדוק שלטים.`, lanes: [], why: 'acc' };
    const radius = Math.max(20, p.acc);
    const th = p.manual ? null : trackHeading(p);
    const moving = !p.manual && th != null && (p.speed ?? 0) > 1.5;
    const mLat = 0.0009 + radius / 111000;
    const cand = LANES.filter(l => { const b = BOX.get(l)!; return !(p.lat < b[0] - mLat || p.lat > b[1] + mLat || p.lon < b[2] - mLat * 1.2 || p.lon > b[3] + mLat * 1.2); })
        .map(l => { const n = trackScore(p, l); return { lane: l, d: n.d, b: n.b }; })
        .filter(x => x.d <= radius)
        // crossing or side roads are dropped; the same road in either direction stays (undirected)
        .filter(x => !moving || bearingDiff180(x.b, th as number) <= 40);
    // Soft hint only: when two near lines run the same way but one is digitized against the direction of travel and the other along it,
    // the second is probably the carriageway we are on (the data does not guarantee that convention, so it only adds a few meters of penalty).
    if (moving) for (const x of cand) { if (angDiff(x.b, th as number) > 140 && cand.some(y => y !== x && angDiff(y.b, th as number) < 40 && y.d - x.d <= 25)) x.d += 6; }
    cand.sort((a, b) => a.d - b.d);
    const near = cand.slice(0, 4)
        .map(x => ({ ...x, st: laneStateV(x.lane, day, min, veh) }));
    if (!near.length) return { level: 'none', title: 'אין נת"צ ידוע בקרבתך', detail: `לא נמצא נת"צ במאגר ברדיוס ${Math.round(radius)} מ'. אם יש שלט נת"צ, השלט קובע.`, lanes: [], why: '' };
    const levels = new Set(near.map(x => x.st.level));
    const first = near[0];
    const clear = near.length === 1 || near[1].d - first.d >= 5 || near[1].st.level === first.st.level;
    const sure = first.d <= 8 && p.acc <= 12 && clear;
    const where = sure ? 'כנראה בנתיב או צמוד לו' : 'ייתכן שהנת"צ בנתיב הסמוך אליך';
    if (levels.size > 1 || levels.has('unknown')) {
        return { level: 'unknown', title: 'אין מידע ברור על שעות, בדוק תמרור', detail: `יש כמה קטעים בקרבתך עם שעות שונות, או שאין שעות במאגר. ${where}.`, lanes: near, why: 'mixed' };
    }
    if (levels.has('active')) return { level: 'active', title: 'תחבורה ציבורית בלבד, אסור לנסוע כאן', detail: `${first.lane.n}. ${first.st.next || ''} ${where}.`.replace(/\s+/g, ' '), lanes: near, why: '' };
    if (first.st.allowed) return { level: 'inactive', title: `מותר לך לנסוע כאן (${veh.name})`, detail: `הנתיב שמור לתחבורה ציבורית ולמורשים, ו${veh.name} ברשימת המורשים לפי המאגר. השלט בשטח קובע. ${first.lane.n}.`.replace(/\s+/g, ' '), lanes: near, why: '' };
    return { level: 'inactive', title: 'נסיעה חופשית, מותר לנסוע כאן', detail: `${first.lane.n}. ${first.st.next || ''} ${where}.`.replace(/\s+/g, ' '), lanes: near, why: '' };
}

const REPORT_ENDPOINT = 'https://natz-reports.shaaraviel.workers.dev/report';
const COLORS: Record<Level, string> = { active: '#d92d20', inactive: '#12a150', unknown: '#7a7f87', none: '#b0b6c0' };
const DCOLORS: Record<Level, string> = { active: '#f97066', inactive: '#32d583', unknown: '#98a2b3', none: '#98a2b3' };

// ---------- theme & icons ----------
function useSystemDark(): boolean {
    const [d, setD] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches);
    useEffect(() => { const mq = matchMedia('(prefers-color-scheme: dark)'); const f = () => setD(mq.matches); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f); }, []);
    return d;
}
const Ic = ({ c, size = 20 }: { c: React.ReactNode; size?: number }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{c}</svg>
);
const IC = {
    noEntry: <><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6l12.8 12.8" /></>,
    check: <path d="M4.5 12.5l5 5L20 7" />,
    question: <><path d="M9.2 9a3 3 0 1 1 4.4 2.7c-1 .7-1.6 1.4-1.6 2.6v.2" /><path d="M12 18.2h.01" /></>,
    pin: <><path d="M12 21s-7-5.3-7-11a7 7 0 0 1 14 0c0 5.7-7 11-7 11z" /><circle cx="12" cy="10" r="2.6" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    bus: <><rect x="4" y="3" width="16" height="15" rx="2.5" /><path d="M4 10.5h16" /><path d="M7 14.5h.01M17 14.5h.01" /><path d="M7 18v3M17 18v3" /></>,
    car: <><path d="M5 15.5 6.4 10.8a2 2 0 0 1 1.9-1.4h7.4a2 2 0 0 1 1.9 1.4L19 15.5" /><path d="M4 15.5h16v4h-16z" /><path d="M7 12.5h.01M17 12.5h.01" /></>,
    moto: <><circle cx="5.5" cy="17" r="3" /><circle cx="18.5" cy="17" r="3" /><path d="M5.5 17 9.5 11h5l1.7 3.4" /><path d="M13 8h2.8l2.7 5" /></>,
    taxi: <><path d="M5 15.5 6.4 10.8a2 2 0 0 1 1.9-1.4h7.4a2 2 0 0 1 1.9 1.4L19 15.5" /><path d="M4 15.5h16v4h-16z" /><path d="M10.5 9.4V7.2h3v2.2" /></>,
    bolt: <path d="M13 2 4.5 13.5H11L9.5 22 19 10.5h-6.5z" />,
    van: <><path d="M2 7h12v9H2z" /><path d="M14 10h4l3 3v3h-7" /><circle cx="7" cy="17.5" r="1.7" /><circle cx="17" cy="17.5" r="1.7" /></>,
    access: <><circle cx="12" cy="4.5" r="1.8" /><path d="M12 8v5h4.5l2.5 6" /><path d="M9 13.5a4.5 4.5 0 1 0 6.2 4.2" /></>,
    share: <><path d="M12 2.8v11" /><path d="M8.5 6 12 2.6 15.5 6" /><path d="M5 11v9.5h14V11" /></>,
    flag: <><path d="M6 21V4" /><path d="M6 5c4-2.2 8 2.2 12 0v8c-4 2.2-8-2.2-12 0" /></>,
    route: <><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="5" r="2.5" /><path d="M8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5" /></>,
    gear: <><circle cx="12" cy="12" r="3.2" /><path d="M12 2.8v3M12 18.2v3M21.2 12h-3M5.8 12h-3M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1M18.5 18.5l-2.1-2.1M7.6 7.6 5.5 5.5" /></>,
    list: <><path d="M8.5 6h12M8.5 12h12M8.5 18h12" /><path d="M3.8 6h.01M3.8 12h.01M3.8 18h.01" /></>,
    swatch: <path d="M4 7h16M4 12h16M4 17h10" />,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6" /><path d="M12 7.5h.01" /></>,
    compass: <><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2.2 4.8-4.8 2.2 2.2-4.8z" /><path d="M12 2.5v1.5" /></>,
    speaker: <><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" /><path d="M15.5 9.5a4 4 0 0 1 0 5" /><path d="M18 7a7.5 7.5 0 0 1 0 10" /></>,
    mute: <><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" /><path d="M16 9.5l5 5M21 9.5l-5 5" /></>,
    gauge: <><path d="M4.5 19a9 9 0 1 1 15 0" /><path d="M12 14l4-5" /><path d="M12 14h.01" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="M20.5 20.5 16.5 16.5" /></>,
    users: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" /><circle cx="17" cy="9.5" r="2.6" /><path d="M16.5 15.2c2.2.2 3.7 1.8 4.2 4.3" /></>,
};
const VEH_ICON: Record<string, React.ReactNode> = { car: IC.car, moto: IC.moto, taxi: IC.taxi, ev: IC.bolt, van: IC.van, dis: IC.access };
const stateIcon = (lv: Level) => lv === 'active' ? IC.noEntry : lv === 'inactive' ? IC.check : lv === 'unknown' ? IC.question : IC.pin;

// ---------- map ----------
function useMap(pos: Pos | null, day: number, min: number, selected: Lane | null, veh: Veh, dark: boolean, route: [number, number][] | null, routeSet: Set<Lane> | null, online: boolean) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    // Lane state (active/inactive per lane) is identical for every frame until the minute or vehicle changes,
    // so cache it: computing it per lane on every pan/zoom frame cost ~9ms/frame at country zoom (measured).
    const stateCache = useRef<{ key: string; m: Map<Lane, Level> }>({ key: '', m: new Map() });
    const view = useRef((() => { const h = (typeof location !== 'undefined' ? location.hash : '').replace('#', '').split(','); const v = { lat: 32.0853, lon: 34.7818, z: 16, rot: 0, off: 0 }; if (h.length === 3 && h.every(x => x !== '' && !isNaN(+x))) { v.lat = +h[0]; v.lon = +h[1]; v.z = Math.max(11, Math.min(19.4, +h[2])); } return v; })());
    const tiles = useRef(new Map<string, ImageBitmap | HTMLCanvasElement | 'loading' | 'fail'>());
    const [follow, setFollow] = useState(true);
    const followRef = useRef(true);
    const [tileFail, setTileFail] = useState(false);
    // Heading-up driving mode: rotate the map to the direction of travel while GPS moves (Waze-style).
    const autoRot = useRef(true);
    const [autoRotOn, setAutoRotOn] = useState(true);
    const rotAnim = useRef(0);
    const raf = useRef(0);
    const posRef = useRef<Pos | null>(null);
    posRef.current = pos;
    const vehRef = useRef(veh); vehRef.current = veh;
    const selRef = useRef<Lane | null>(null);
    selRef.current = selected;
    const clock = useRef({ day, min });
    clock.current = { day, min };
    const darkRef = useRef(dark);
    darkRef.current = dark;
    const routeRef = useRef(route); routeRef.current = route;
    const routeSetRef = useRef(routeSet); routeSetRef.current = routeSet;

    const draw = useCallback(() => {
        cancelAnimationFrame(raf.current);
        raf.current = requestAnimationFrame(() => {
            const c = canvasRef.current; if (!c) return;
            const dpr = window.devicePixelRatio || 1;
            const w = c.clientWidth, h = c.clientHeight;
            if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
            const ctx = c.getContext('2d'); if (!ctx) return;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            const dk = darkRef.current;
            ctx.fillStyle = dk ? '#11151b' : '#e8ecef'; ctx.fillRect(0, 0, w, h);
            const rotR = (view.current.rot || 0) * Math.PI / 180;
            const offY = view.current.off || 0;
            const transformed = rotR !== 0 || offY !== 0;
            if (transformed) { ctx.save(); ctx.translate(w / 2, h / 2 + offY); ctx.rotate(-rotR); ctx.translate(-w / 2, -h / 2); }
            const reach = transformed ? Math.hypot(w, h) / 2 + offY : 0;
            const rx = w / 2 + reach, ry = h / 2 + reach;
            const { lat, lon, z } = view.current;
            const zi = Math.round(z); const scale = Math.pow(2, z - zi); const ts = TILE * scale; const n = Math.pow(2, zi);
            const wx = (lo: number) => (lo + 180) / 360 * n;
            const wy = (la: number) => { const s = Math.sin(la * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n; };
            const cx = wx(lon), cy = wy(lat);
            const toScreen = (la: number, lo: number): [number, number] => [(wx(lo) - cx) * ts + w / 2, (wy(la) - cy) * ts + h / 2];
            const zt = Math.min(zi, 19); const s2 = Math.pow(2, zi - zt); const nt = Math.pow(2, zt);
            const cxt = cx / s2, cyt = cy / s2, tst = ts * s2;
            const x0 = Math.floor(cxt - rx / tst), x1 = Math.floor(cxt + rx / tst), y0 = Math.floor(cyt - ry / tst), y1 = Math.floor(cyt + ry / tst);
            for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
                if (y < 0 || y >= nt) continue;
                const tx = ((x % nt) + nt) % nt; const key = `${dk ? 'd' : 'l'}${zt}/${tx}/${y}`;
                const t = tiles.current.get(key);
                if (t && t !== 'loading' && t !== 'fail') ctx.drawImage(t, (x - cxt) * tst + w / 2, (y - cyt) * tst + h / 2, tst + 0.5, tst + 0.5);
                else if (!t) {
                    tiles.current.set(key, 'loading');
                    fetch(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${zt}/${y}/${tx}`)
                        .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
                        .then(b => createImageBitmap(b))
                        .then(bm => {
                            if (dk) {
                                const oc = document.createElement('canvas'); oc.width = bm.width; oc.height = bm.height;
                                const octx = oc.getContext('2d');
                                if (octx && typeof octx.filter === 'string') { octx.filter = 'invert(1) hue-rotate(180deg) brightness(0.95) contrast(0.88) saturate(0.65)'; octx.drawImage(bm, 0, 0); tiles.current.set(key, oc); }
                                else if (octx) { octx.drawImage(bm, 0, 0); octx.fillStyle = 'rgba(16,20,28,0.62)'; octx.fillRect(0, 0, oc.width, oc.height); tiles.current.set(key, oc); }
                                else tiles.current.set(key, bm);
                            } else tiles.current.set(key, bm);
                            draw();
                        })
                        .catch(() => { tiles.current.set(key, 'fail'); setTileFail(true); });
                }
            }
            // destination route (informational), under the lanes
            const rt = routeRef.current;
            if (rt && rt.length > 1) {
                ctx.lineCap = 'round'; ctx.lineJoin = 'round';
                ctx.beginPath();
                rt.forEach(([la, lo], k) => { const [x, y] = toScreen(la, lo); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
                ctx.strokeStyle = dk ? 'rgba(96,165,250,0.6)' : 'rgba(37,99,235,0.5)';
                ctx.lineWidth = Math.max(6, Math.min(11, (z - 11) * 1.5));
                ctx.stroke();
            }
            // lanes
            const MC = dk ? DCOLORS : COLORS;
            const { day: d, min: m } = clock.current;
            const skey = `${d}|${m}|${vehRef.current.id}`;
            if (stateCache.current.key !== skey) stateCache.current = { key: skey, m: new Map() };
            const lv = (l: Lane): Level => { const c = stateCache.current.m; let v = c.get(l); if (!v) { v = laneStateV(l, d, m, vehRef.current).level; c.set(l, v); } return v; };
            ctx.lineCap = 'round'; ctx.lineJoin = 'round';
            const lw = Math.max(3, Math.min(8, (z - 11) * 1.1));
            const m0 = 80;
            const path = (l: Lane) => { ctx.beginPath(); for (const part of l.p) { part.forEach(([la, lo], k) => { const [x, y] = toScreen(la, lo); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); } ctx.stroke(); };
            const vb = [lat - ry / ts * 360 / n, lat + ry / ts * 360 / n, lon - rx / ts * 360 / n, lon + rx / ts * 360 / n];
            const rset = routeSetRef.current;
            for (const l of LANES) {
                const bx = BOX.get(l)!;
                if (bx[1] < vb[0] || bx[0] > vb[1] || bx[3] < vb[2] || bx[2] > vb[3]) continue;
                if (rset && rset.has(l)) { ctx.strokeStyle = dk ? 'rgba(96,165,250,0.4)' : 'rgba(37,99,235,0.3)'; ctx.lineWidth = lw + 6; ctx.globalAlpha = 0.9; path(l); }
                ctx.strokeStyle = MC[lv(l)]; ctx.globalAlpha = 0.9; ctx.lineWidth = lw;
                path(l);
            }
            ctx.globalAlpha = 1;
            const sl = selRef.current;
            if (sl) {
                ctx.strokeStyle = dk ? '#f9fafb' : '#101828'; ctx.lineWidth = lw + 6; ctx.globalAlpha = 0.9;
                path(sl);
                ctx.strokeStyle = MC[lv(sl)]; ctx.lineWidth = lw;
                path(sl);
                ctx.globalAlpha = 1;
            }
            const p = posRef.current;
            if (p) {
                const [px, py] = toScreen(p.lat, p.lon);
                const mpp = 156543.03 * Math.cos(p.lat * Math.PI / 180) / Math.pow(2, z);
                const rr = Math.max(8, p.acc / mpp);
                ctx.fillStyle = 'rgba(21,112,239,0.14)'; ctx.strokeStyle = 'rgba(21,112,239,0.5)'; ctx.lineWidth = 1;
                ctx.beginPath(); ctx.arc(px, py, rr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
                const hd = !p.manual ? trackHeading(p) : null;
                if (hd != null) {
                    ctx.save(); ctx.translate(px, py); ctx.rotate(hd * Math.PI / 180);
                    ctx.fillStyle = '#1570ef'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
                    ctx.beginPath(); ctx.moveTo(0, -17); ctx.lineTo(7.5, -3); ctx.lineTo(0, -7); ctx.lineTo(-7.5, -3); ctx.closePath(); ctx.fill(); ctx.stroke();
                    ctx.restore();
                }
                ctx.fillStyle = '#1570ef'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
                ctx.beginPath(); ctx.arc(px, py, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            }
            if (transformed) ctx.restore();
        });
    }, []);

    useEffect(() => { draw(); }, [pos, day, min, selected, veh, route, routeSet, draw]);
    useEffect(() => { tiles.current.clear(); setTileFail(false); draw(); }, [dark, draw]);
    // retry map tiles that failed while offline once the connection is back
    const wasOffline = useRef(!online);
    useEffect(() => {
        if (online && wasOffline.current) {
            for (const [k, v] of tiles.current) if (v === 'fail') tiles.current.delete(k);
            setTileFail(false); draw();
        }
        wasOffline.current = !online;
    }, [online, draw]);
    useEffect(() => {
        if (pos && followRef.current) { view.current.lat = pos.lat; view.current.lon = pos.lon; draw(); }
        updateRotTargets();
    }, [pos, draw]);

    // Rotate toward the direction of travel while driving (follow on, GPS moving, heading known); otherwise ease back to north-up, centered.
    const updateRotTargets = () => {
        const p = posRef.current;
        const driving = !!(p && !p.manual && followRef.current && autoRot.current && (p.speed ?? 0) > 3);
        const hd = driving ? trackHeading(p) : null;
        const rotT = driving && hd != null ? hd : 0;
        const c = canvasRef.current;
        const offT = driving && c ? c.clientHeight * 0.17 : 0;
        cancelAnimationFrame(rotAnim.current);
        const fromRot = view.current.rot || 0, fromOff = view.current.off || 0;
        const dRot = ((rotT - fromRot + 540) % 360) - 180;
        if (Math.abs(dRot) < 0.5 && Math.abs(offT - fromOff) < 1) { view.current.rot = fromRot + dRot; view.current.off = offT; draw(); return; }
        const start = performance.now();
        const step = (t: number) => {
            const k = Math.min(1, (t - start) / 350);
            const e = 1 - Math.pow(1 - k, 3);
            view.current.rot = fromRot + dRot * e;
            view.current.off = fromOff + (offT - fromOff) * e;
            if (k >= 1) view.current.rot = ((view.current.rot + 540) % 360) - 180;
            draw();
            if (k < 1) rotAnim.current = requestAnimationFrame(step);
        };
        rotAnim.current = requestAnimationFrame(step);
    };

    // gestures
    useEffect(() => {
        const c = canvasRef.current; if (!c) return;
        const ptrs = new Map<number, { x: number; y: number }>();
        let lastDist = 0;
        // Pan inertia: track finger velocity, then keep gliding with friction after release.
        let vel = { x: 0, y: 0 }; let lastMoveT = 0; let flingRaf = 0;
        const cancelFling = () => { cancelAnimationFrame(flingRaf); flingRaf = 0; };
        const stop = () => { followRef.current = false; setFollow(false); updateRotTargets(); };
        const pan = (dx: number, dy: number) => {
            const { lat, z } = view.current; const n = Math.pow(2, z);
            const mpp360 = 360 / (TILE * n);
            const rr = (view.current.rot || 0) * Math.PI / 180;
            if (rr) { const cs = Math.cos(rr), sn = Math.sin(rr); const nx = dx * cs - dy * sn, ny = dx * sn + dy * cs; dx = nx; dy = ny; }
            view.current.lon -= dx * mpp360;
            const cosLat = Math.cos(lat * Math.PI / 180);
            view.current.lat += dy * mpp360 * cosLat;
            view.current.lat = Math.max(-80, Math.min(80, view.current.lat));
        };
        const down = (e: PointerEvent) => { cancelFling(); vel = { x: 0, y: 0 }; lastMoveT = performance.now(); c.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); lastDist = 0; };
        const move = (e: PointerEvent) => {
            const p = ptrs.get(e.pointerId); if (!p) return;
            const dx = e.clientX - p.x, dy = e.clientY - p.y;
            p.x = e.clientX; p.y = e.clientY;
            if (ptrs.size === 1) {
                stop(); pan(dx, dy); draw();
                const now = performance.now(); const dt = Math.max(1, now - lastMoveT); lastMoveT = now;
                // smoothed velocity in px/ms
                vel.x = vel.x * 0.7 + (dx / dt) * 0.3;
                vel.y = vel.y * 0.7 + (dy / dt) * 0.3;
            }
            else if (ptrs.size === 2) {
                vel = { x: 0, y: 0 };
                const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
                if (lastDist) { stop(); view.current.z = Math.max(11, Math.min(19.4, view.current.z + Math.log2(d / lastDist))); draw(); }
                lastDist = d;
            }
        };
        const up = (e: PointerEvent) => {
            const wasSingle = ptrs.size === 1;
            ptrs.delete(e.pointerId); lastDist = 0;
            // fling only on a fresh release with real speed, not after a hold-still
            if (!wasSingle || ptrs.size > 0 || performance.now() - lastMoveT > 80) return;
            let vx = vel.x, vy = vel.y;
            if (Math.hypot(vx, vy) < 0.08) return; // px/ms threshold
            let prev = performance.now();
            const step = (t: number) => {
                const dt = Math.min(50, t - prev); prev = t;
                pan(vx * dt, vy * dt); draw();
                const decay = Math.exp(-dt / 320); // friction time constant ~320ms, natural map feel
                vx *= decay; vy *= decay;
                if (Math.hypot(vx, vy) > 0.01) flingRaf = requestAnimationFrame(step);
                else flingRaf = 0;
            };
            flingRaf = requestAnimationFrame(step);
        };
        const wheel = (e: WheelEvent) => { e.preventDefault(); cancelFling(); stop(); view.current.z = Math.max(11, Math.min(19.4, view.current.z - e.deltaY / 400)); draw(); };
        c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
        c.addEventListener('wheel', wheel, { passive: false });
        const ro = new ResizeObserver(() => draw()); ro.observe(c);
        return () => { cancelFling(); c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', up); c.removeEventListener('wheel', wheel); ro.disconnect(); };
    }, [draw]);

    const zoom = (dz: number) => { view.current.z = Math.max(11, Math.min(19.4, view.current.z + dz)); draw(); };
    const recenter = () => { followRef.current = true; setFollow(true); const p = posRef.current; if (p) { view.current.lat = p.lat; view.current.lon = p.lon; } draw(); updateRotTargets(); };
    const centerOn = (lat: number, lon: number, zv?: number) => { followRef.current = false; setFollow(false); view.current.lat = lat; view.current.lon = lon; if (zv) view.current.z = Math.max(11, Math.min(19.4, zv)); draw(); updateRotTargets(); };
    const toggleAutoRot = () => { autoRot.current = !autoRot.current; setAutoRotOn(autoRot.current); updateRotTargets(); };
    const screenToLatLon = (clientX: number, clientY: number) => {
        const c = canvasRef.current!; const r = c.getBoundingClientRect();
        const { lat, lon, z } = view.current; const zi = Math.round(z); const ts = TILE * Math.pow(2, z - zi); const n = Math.pow(2, zi);
        const cx = (lon + 180) / 360 * n; const s = Math.sin(lat * Math.PI / 180); const cy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
        const rotR = (view.current.rot || 0) * Math.PI / 180;
        let dx = clientX - r.left - r.width / 2, dy = clientY - r.top - r.height / 2 - (view.current.off || 0);
        if (rotR) { const cs = Math.cos(rotR), sn = Math.sin(rotR); const nx = dx * cs - dy * sn, ny = dx * sn + dy * cs; dx = nx; dy = ny; }
        const x = cx + dx / ts, y = cy + dy / ts;
        const lo = x / n * 360 - 180; const la = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
        return { lat: la, lon: lo };
    };
    return { canvasRef, zoom, recenter, follow, tileFail, centerOn, screenToLatLon, view, autoRotOn, toggleAutoRot };
}


// Lanes within 45 m of a route. Uses every route point (segment-to-segment distance),
// not a sample: sampling every 3rd point could skip a bend and miss a lane the route
// actually passes. A coarse grid over route segments keeps this fast on long routes.
export function lanesAlongRoute(routePts: [number, number][], lanes: Lane[] = LANES): { lane: Lane; d: number }[] {
    if (!routePts || routePts.length < 2) return [];
    const MAXD = 45;
    const lat0 = routePts[0][0];
    const CELL = 0.005; // ~550 m
    const grid = new Map<string, number[]>();
    const cellOf = (la: number, lo: number) => `${Math.floor(la / CELL)},${Math.floor(lo / CELL)}`;
    for (let i = 0; i + 1 < routePts.length; i++) {
        const [aLa, aLo] = routePts[i], [bLa, bLo] = routePts[i + 1];
        const la0 = Math.floor(Math.min(aLa, bLa) / CELL), la1 = Math.floor(Math.max(aLa, bLa) / CELL);
        const lo0 = Math.floor(Math.min(aLo, bLo) / CELL), lo1 = Math.floor(Math.max(aLo, bLo) / CELL);
        for (let x = la0; x <= la1; x++) for (let y = lo0; y <= lo1; y++) {
            const k = `${x},${y}`;
            const arr = grid.get(k); if (arr) arr.push(i); else grid.set(k, [i]);
        }
    }
    const ptSeg = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
        const dx = bx - ax, dy = by - ay; const len2 = dx * dx + dy * dy;
        let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0; t = Math.max(0, Math.min(1, t));
        return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    };
    const segSeg = (a: number[], b: number[], c: [number, number], d: [number, number]) => {
        const [ax, ay] = toXY(a[0], a[1], lat0), [bx, by] = toXY(b[0], b[1], lat0);
        const [cx, cy] = toXY(c[0], c[1], lat0), [dx2, dy2] = toXY(d[0], d[1], lat0);
        return Math.min(ptSeg(ax, ay, cx, cy, dx2, dy2), ptSeg(bx, by, cx, cy, dx2, dy2), ptSeg(cx, cy, ax, ay, bx, by), ptSeg(dx2, dy2, ax, ay, bx, by));
    };
    const padLa = MAXD / 111000, padLo = MAXD / (111000 * Math.max(0.2, Math.cos(lat0 * Math.PI / 180)));
    const out: { lane: Lane; d: number }[] = [];
    for (const l of lanes) {
        let best = Infinity;
        for (const part of l.p) {
            for (let i = 0; i + 1 < part.length && best > 0; i++) {
                const a = part[i], b = part[i + 1];
                const seen = new Set<number>();
                const la0 = Math.floor((Math.min(a[0], b[0]) - padLa) / CELL), la1 = Math.floor((Math.max(a[0], b[0]) + padLa) / CELL);
                const lo0 = Math.floor((Math.min(a[1], b[1]) - padLo) / CELL), lo1 = Math.floor((Math.max(a[1], b[1]) + padLo) / CELL);
                for (let x = la0; x <= la1; x++) for (let y = lo0; y <= lo1; y++) {
                    for (const ri of grid.get(`${x},${y}`) ?? []) {
                        if (seen.has(ri)) continue; seen.add(ri);
                        const dd = segSeg(a, b, routePts[ri], routePts[ri + 1]);
                        if (dd < best) best = dd;
                        if (best <= MAXD) break;
                    }
                    if (best <= MAXD) break;
                }
            }
            if (best <= MAXD) break;
        }
        if (best <= MAXD) out.push({ lane: l, d: best });
    }
    return out;
}

// ---------- app ----------
export function App() {
    const [pos, setPos] = useState<Pos | null>(null);
    const [geoMsg, setGeoMsg] = useState('מבקש גישה למיקום…');
    const [geoErr, setGeoErr] = useState(''); // last geolocation failure, so "back to GPS" can show the real reason
    const [nowMs, setNowMs] = useState(() => Date.now());
    useEffect(() => { const t = setInterval(() => setNowMs(Date.now()), 15000); return () => clearInterval(t); }, []);
    const [online, setOnline] = useState(navigator.onLine);
    useEffect(() => { const a = () => setOnline(true), b = () => setOnline(false); window.addEventListener('online', a); window.addEventListener('offline', b); return () => { window.removeEventListener('online', a); window.removeEventListener('offline', b); }; }, []);
    const [clock, setClock] = useState(israelNow());
    // Time preview: when set, the whole app (map colors, status, lane card) answers for that day/time instead of now.
    const [preview, setPreview] = useState<{ day: number; min: number } | null>(null);
    const [timeOpen, setTimeOpen] = useState(false);
    const [pd, setPd] = useState(0); // pending picker day
    const [pt, setPt] = useState('17:00'); // pending picker time
    const last = useRef<{ lat: number; lon: number; heading: number | null } | null>(null);

    useEffect(() => {
        const tick = () => setClock(prev => { const n = israelNow(); return n.day === prev.day && n.min === prev.min ? prev : n; });
        const t = setInterval(tick, 10000);
        const vis = () => { if (!document.hidden) tick(); };
        document.addEventListener('visibilitychange', vis); window.addEventListener('focus', tick);
        return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); window.removeEventListener('focus', tick); };
    }, []);

    useEffect(() => {
        if (!('geolocation' in navigator)) { const m = 'הדפדפן לא תומך במיקום. אפשר לסמן מיקום ידנית במפה.'; setGeoErr(m); setGeoMsg(m); return; }
        let id = -1;
        try {
            id = navigator.geolocation.watchPosition(
                g => {
                    const { latitude, longitude, accuracy, heading, speed } = g.coords;
                    let hd = heading != null && !Number.isNaN(heading) ? heading : null;
                    const prev = last.current;
                    if (hd == null && prev) {
                        const [x1, y1] = toXY(prev.lat, prev.lon, latitude); const [x2, y2] = toXY(latitude, longitude, latitude);
                        if (Math.hypot(x2 - x1, y2 - y1) > 8) hd = (Math.atan2(x2 - x1, y2 - y1) * 180 / Math.PI + 360) % 360; else hd = prev.heading;
                    }
                    if (!prev || Math.hypot(...(() => { const [x1, y1] = toXY(prev.lat, prev.lon, latitude); const [x2, y2] = toXY(latitude, longitude, latitude); return [x2 - x1, y2 - y1]; })()) > 8) last.current = { lat: latitude, lon: longitude, heading: hd };
                    setGeoMsg('');
                    setGeoErr('');
                    setPos(p => { if (p?.manual) return p; const now = Date.now(); const trk = [...(p?.trk ?? []), { lat: latitude, lon: longitude, acc: accuracy, t: now }].filter(q => now - q.t <= 15000 && q.acc <= 60).slice(-10); return { lat: latitude, lon: longitude, acc: accuracy, heading: hd, speed: speed ?? null, manual: false, ts: now, trk }; });
                },
                err => { const m = err.code === 1 ? 'אין גישה למיקום (נחסם או לא אושר). אפשר לסמן מיקום ידנית במפה.' : 'לא הצלחתי לקבל מיקום. אפשר לסמן מיקום ידנית במפה.'; setGeoErr(m); setGeoMsg(m); },
                { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
            );
        } catch { const m = 'המיקום לא זמין בדף הזה. אפשר לסמן מיקום ידנית במפה.'; setGeoErr(m); setGeoMsg(m); }
        return () => { if (id >= 0) navigator.geolocation.clearWatch(id); };
    }, []);

    const ls = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
    const lset = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
    const [vehId, setVehId] = useState(() => (VEHICLES.some(v => v.id === ls('bl-veh')) ? (ls('bl-veh') as string) : 'car'));
    const veh = VEHICLES.find(v => v.id === vehId) ?? VEHICLES[0];
    const [consent, setConsent] = useState(ls('bl-consent') === '1');
    const [agree, setAgree] = useState(false);
    const [leaving, setLeaving] = useState(false);
    const [menu, setMenu] = useState(false);
    const [page, setPage] = useState<'' | 'settings' | 'legend' | 'about'>('');
    const effDay = preview ? preview.day : clock.day;
    const effMin = preview ? preview.min : clock.min;
    const res = useMemo(() => evaluate(pos, effDay, effMin, veh), [pos, effDay, effMin, veh]);
    const [selected, setSelected] = useState<Lane | null>(null);
    const [reportOpen, setReportOpen] = useState(false);
    const [incLoc, setIncLoc] = useState(false);
    const [repText, setRepText] = useState('');
    useEffect(() => { setReportOpen(false); setIncLoc(false); setRepText(''); }, [selected]);
    const [toast, setToast] = useState('');
    const [themePref, setThemePref] = useState(() => ls('bl-theme') || 'auto');
    const setTheme = (t: string) => { setThemePref(t); lset('bl-theme', t); };
    const sysDark = useSystemDark();
    const dark = themePref === 'dark' || (themePref === 'auto' && sysDark);
    // Voice + vibration alerts on allowed<->forbidden flips (app open only; a PWA
    // cannot run in the background). Off by default, persisted, easy mute.
    const [voiceOn, setVoiceOn] = useState(ls('bl-voice') === '1');
    const setVoice = (on: boolean) => { setVoiceOn(on); lset('bl-voice', on ? '1' : '0'); if (!on) { try { speechSynthesis.cancel(); } catch { /* ignore */ } } };
    const [drive, setDrive] = useState(false);
    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQ, setSearchQ] = useState('');
    const searchResults = useMemo(() => searchLanes(searchQ), [searchQ]);
    // Pre-close alert: once per lane+window, banner always, voice/vibrate if enabled.
    const [preClose, setPreClose] = useState('');
    const preCloseKey = useRef('');
    useEffect(() => {
        const lane = res.lanes[0]?.lane;
        const mins = lane ? nextChangeMins(lane, effDay, effMin) : null;
        if (!lane || preview || pos?.manual || !preCloseWarning(res.level, mins)) { setPreClose(''); return; }
        const key = `${lane.n}|${effDay}|${effMin + (mins ?? 0)}`;
        setPreClose(`שים לב: ההגבלה בנתיב הזה מתחילה בעוד ${mins} דקות. צא מהנתיב לפני כן.`);
        if (preCloseKey.current === key) return;
        preCloseKey.current = key;
        if (!voiceOn) return;
        try { navigator.vibrate?.([150, 70, 150, 70, 150]); } catch { /* ignore */ }
        try {
            const u = new SpeechSynthesisUtterance(`שים לב, ההגבלה בנתיב מתחילה בעוד ${mins} דקות`);
            u.lang = 'he-IL'; u.rate = 1.05;
            speechSynthesis.cancel(); speechSynthesis.speak(u);
        } catch { /* ignore */ }
    }, [res.level, res.lanes, effDay, effMin, preview, pos?.manual, voiceOn]);
    const prevLevel = useRef<Level>('unknown');
    const pendingAlert = useRef(0);
    useEffect(() => {
        const prev = prevLevel.current;
        const kind = alertTransition(prev, res.level);
        prevLevel.current = res.level;
        if (!kind || !voiceOn || preview || pos?.manual) return;
        // require the new state to hold ~2.5s so edge flapping does not spam
        window.clearTimeout(pendingAlert.current);
        pendingAlert.current = window.setTimeout(() => {
            try { navigator.vibrate?.(kind === 'forbidden' ? [200, 80, 200] : [80]); } catch { /* ignore */ }
            try {
                const u = new SpeechSynthesisUtterance(kind === 'forbidden' ? 'אסור לנסוע בנתיב הזה' : 'מותר לנסוע בנתיב הזה');
                u.lang = 'he-IL'; u.rate = 1.05;
                speechSynthesis.cancel(); speechSynthesis.speak(u);
            } catch { /* ignore */ }
        }, 2500);
        return () => window.clearTimeout(pendingAlert.current);
    }, [res.level, voiceOn, preview, pos?.manual]);
    const toastT = useRef(0);
    const showToast = (m: string) => { setToast(m); window.clearTimeout(toastT.current); toastT.current = window.setTimeout(() => setToast(''), 2600); };
    const downAt = useRef<{ x: number; y: number } | null>(null);
    // Destination route (opt-in; destination goes to the free OSRM demo server, informational only)
    const [routeConsent, setRouteConsent] = useState(ls('bl-route-ok') === '1');
    const [destOpen, setDestOpen] = useState(false);
    const [destText, setDestText] = useState('');
    const [destBusy, setDestBusy] = useState(false);
    const [destErr, setDestErr] = useState('');
    const [routeInfo, setRouteInfo] = useState<{ dest: string; km: number; mins: number; pts: [number, number][]; dLat: number; dLon: number } | null>(null);
    const [savedRoutes, setSavedRoutes] = useState<{ dest: string; dLat: number; dLon: number }[]>(() => { try { const v = JSON.parse(ls('bl-saved-routes') || '[]'); return Array.isArray(v) ? v.filter(s => s && typeof s.dest === 'string' && isFinite(s.dLat) && isFinite(s.dLon)) : []; } catch { return []; } });
    const routePts = routeInfo ? routeInfo.pts : null;
    const routeLanes = useMemo(() => (routePts ? lanesAlongRoute(routePts) : []), [routePts]);
    const routeSet = useMemo(() => (routePts ? new Set(routeLanes.map(x => x.lane)) : null), [routePts, routeLanes]);
    const map = useMap(pos, effDay, effMin, selected, veh, dark, routePts, routeSet, online);
    const runRoute = async (name: string, dLat: number, dLon: number) => {
        if (!pos) { setDestErr('אין עדיין מיקום. אשר גישה למיקום או סמן נקודה במפה, ונסה שוב.'); return; }
        setDestBusy(true); setDestErr('');
        try {
            const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${pos.lon},${pos.lat};${dLon},${dLat}?overview=full&geometries=geojson`).then(r => r.json());
            const rt = r.routes && r.routes[0];
            if (!rt) { setDestErr('לא נמצא מסלול נסיעה ליעד הזה.'); setDestBusy(false); return; }
            const pts = rt.geometry.coordinates.map(([lo, la]: [number, number]) => [la, lo] as [number, number]);
            setRouteInfo({ dest: name, km: rt.distance / 1000, mins: Math.round(rt.duration / 60), pts, dLat, dLon });
            setDestOpen(false);
            const lats = pts.map(p => p[0]), lons = pts.map(p => p[1]);
            const mLa = (Math.min(...lats) + Math.max(...lats)) / 2, mLo = (Math.min(...lons) + Math.max(...lons)) / 2;
            const span = Math.max(Math.max(...lats) - Math.min(...lats), (Math.max(...lons) - Math.min(...lons)) * Math.cos(mLa * Math.PI / 180));
            map.centerOn(mLa, mLo, Math.max(11, Math.min(15.5, 11.6 - Math.log2(Math.max(span, 0.004) / 0.05))));
        } catch { setDestErr('החישוב נכשל (בעיית רשת?). נסה שוב.'); }
        setDestBusy(false);
    };
    const planRoute = async () => {
        const q = destText.trim();
        if (!q) { setDestErr('כתוב יעד כדי להציג מסלול, למשל רחוב, מספר ועיר.'); return; }
        if (!pos) { setDestErr('אין עדיין מיקום. אשר גישה למיקום או סמן נקודה במפה, ונסה שוב.'); return; }
        setDestBusy(true); setDestErr('');
        try {
            const g = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=il&accept-language=he&q=${encodeURIComponent(q)}`).then(r => r.json());
            if (!g.length) { setDestErr('לא נמצא היעד. נסה ניסוח אחר, למשל רחוב ומספר ועיר.'); setDestBusy(false); return; }
            const name = (g[0].display_name || q).split(',')[0];
            setDestBusy(false);
            runRoute(name, +g[0].lat, +g[0].lon);
        } catch { setDestErr('החישוב נכשל (בעיית רשת?). נסה שוב.'); setDestBusy(false); }
    };
    const saveRoute = () => {
        if (!routeInfo) return;
        const entry = { dest: routeInfo.dest, dLat: routeInfo.dLat, dLon: routeInfo.dLon };
        if (savedRoutes.some(s => s.dest === entry.dest)) { showToast('המסלול כבר שמור.'); return; }
        const next = [entry, ...savedRoutes].slice(0, 8);
        setSavedRoutes(next); lset('bl-saved-routes', JSON.stringify(next));
        showToast('נשמר. יופיע בלחיצה על כפתור המסלול.');
    };
    const dropSaved = (dest: string) => {
        const next = savedRoutes.filter(s => s.dest !== dest);
        setSavedRoutes(next); lset('bl-saved-routes', JSON.stringify(next));
    };

    const onMapClick = (e: React.MouseEvent) => {
        const d0 = downAt.current;
        if (d0 && Math.hypot(e.clientX - d0.x, e.clientY - d0.y) > 8) return;
        const ll = map.screenToLatLon(e.clientX, e.clientY);
        const z = map.view.current.z;
        const mpp = 156543.03 * Math.cos(ll.lat * Math.PI / 180) / Math.pow(2, z);
        const probe: Pos = { lat: ll.lat, lon: ll.lon, acc: 0, heading: null, speed: null, manual: true, ts: 0 };
        let best: Lane | null = null; let bd = 24 * mpp;
        for (const l of LANES) { const dd = nearest(probe, l).d; if (dd < bd) { bd = dd; best = l; } }
        if (best) { setSelected(best); return; }
        // tap on empty map = manual probe, even when GPS is on (there is a "back to GPS" button to return)
        setPos({ lat: ll.lat, lon: ll.lon, acc: 10, heading: null, speed: null, manual: true, ts: Date.now() });
    };
    const useGps = () => { setPos(null); last.current = null; setGeoMsg(geoErr || 'מחכה ל-GPS…'); };

    const closeMenu = () => { setMenu(false); setPage(''); };
    const shareReport = async (lines: string) => {
        if (navigator.share) {
            try { await navigator.share({ title: 'דיווח על נת"צ שגוי', text: lines }); return; } catch (e) { if (e && (e as Error).name === 'AbortError') return; }
        }
        try { await navigator.clipboard.writeText(lines); showToast('הדיווח הועתק, אפשר להדביק ולשלוח אותו'); }
        catch { showToast('לא הצלחתי לשתף. צלם מסך ושלח את פרטי הקטע'); }
    };
    const Terms = () => (
        <div className="bl-terms">
            <p><b>מה האפליקציה עושה.</b> מד נת"צ משתמשת במיקום שלך כדי להראות על מפה אם אתה נמצא ליד נתיב תחבורה ציבורית (נת"צ) ומה מצבו כרגע לפי השעה והיום.</p>
            <p><b>מידע להמחשה בלבד.</b> זה לא ייעוץ משפטי ולא מחליף את השילוט בשטח. השלט בשטח תמיד קובע. אל תסתכל במסך בזמן נהיגה.</p>
            <p><b>דיוק.</b> ה-GPS בעיר מדויק רק לכמה מטרים. האפליקציה מנתחת את המסלול של כמה השניות האחרונות כדי להעריך באיזה צד של הכביש אתה נוסע, אבל לא יודעת להבדיל בין נתיבים באותו כיוון נסיעה. לכן התוצאה היא הערכה.</p>
            <p><b>מקור הנתונים.</b> שעות ומיקומי הנת"צ לפי מאגר "נתיבי העדפה קיימים" של משרד התחבורה (קווים ישרים בין נקודת התחלה לסיום), ברישיון CC-BY. המאגר עלול להיות לא מעודכן, וחגים וימים מיוחדים לא נלקחים בחשבון. מיקום הקווים הותאם לכבישים לפי נתוני OpenStreetMap, ויכולות להיות סטיות.</p>
            <p><b>פרטיות.</b> המיקום מעובד במכשיר שלך בלבד ולא נשלח או נשמר בשום שרת. הבחירות שלך (סוג רכב, אישור תנאים) נשמרות במכשיר. דיווח על נתיב שגוי יוצא רק ביוזמתך: בלחיצה על "שלח דיווח" הדיווח נשלח לשרת של האפליקציה (באירוח Cloudflare) ונשמר בו עד 90 יום לצורך תיקון הנתונים; הדיווח כולל את מזהה ושם הקטע, קואורדינטות הקטע, הטקסט שכתבת וזמן הדיווח — בלי שם, מייל או מזהה אישי — ורק אם תסמן את תיבת המיקום, גם קואורדינטות המכשיר שלך. אפשר גם לבחור "שתף במקום" ולשלוח את אותו טקסט כהודעה מהמכשיר, ובשני המקרים אתה רואה את הטקסט המדויק לפני השליחה.</p>
            <p className="bl-credit" dir="ltr">Map tiles: Esri, HERE, Garmin, OpenStreetMap contributors. Road data: © OpenStreetMap contributors (ODbL). Lane data: Israel Ministry of Transport, data.gov.il (CC-BY).</p>
        </div>
    );
    return (
        <div className={'bl-root' + (dark ? ' dark' : '')} dir="rtl" onScroll={e => { const el = e.currentTarget; if (el.scrollLeft || el.scrollTop) el.scrollTo(0, 0); }}>
            <canvas ref={map.canvasRef} className="bl-canvas" style={{ cursor: 'grab' }} onClick={onMapClick} onPointerDown={e => { downAt.current = { x: e.clientX, y: e.clientY }; }} dir="ltr" />

            <div className="bl-top" dir="ltr">
                <button type="button" className="bl-burger" aria-label="תפריט" onClick={() => setMenu(true)}><span /><span /><span /></button>
                <button type="button" className="bl-burger bl-routebtn" aria-label="מסלול ליעד" onClick={() => { setDestErr(''); setDestOpen(true); }}><Ic c={IC.route} size={20} /></button>
                <button type="button" className="bl-burger bl-routebtn" aria-label="מצב נהיגה" title="מצב נהיגה" onClick={() => setDrive(true)}><Ic c={IC.gauge} size={20} /></button>
                <button type="button" className="bl-burger bl-routebtn" aria-label="חיפוש נתיב לפי רחוב" title="חיפוש נתיב לפי רחוב" onClick={() => { setSearchQ(''); setSearchOpen(true); }}><Ic c={IC.search} size={20} /></button>
            </div>
            {map.tileFail && <div className="bl-tilefail">אריחי המפה לא נטענו (הנת"צים עדיין מוצגים)</div>}


            <div className="bl-bottom">
                <div className="bl-row">
  {pos?.manual && <button type="button" className="bl-fab" onClick={useGps}>חזרה ל-GPS</button>}
  <div className="bl-ctrl" dir="ltr">
                  <button type="button" aria-label="זום פנימה" onClick={() => map.zoom(1)}>+</button>
                  <button type="button" aria-label="זום החוצה" onClick={() => map.zoom(-1)}>−</button>
                  <button type="button" aria-label="חזרה למיקום שלי" className={map.follow ? 'on' : ''} onClick={map.recenter}>◎</button>
                  <button type="button" aria-label="סיבוב המפה לכיוון הנסיעה" title="סיבוב המפה לכיוון הנסיעה" className={map.autoRotOn ? 'on' : ''} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={map.toggleAutoRot}><Ic c={IC.compass} size={20} /></button>
              </div>
                </div>
                {routeInfo && !selected && (
                    <div className="bl-card bl-rcard" dir="rtl">
                        <div className="bl-lane-h">
                            <div className="bl-lane-tt"><Ic c={IC.route} size={18} /><b>מסלול ל{routeInfo.dest}</b><span className="bl-rmeta">{routeInfo.km < 10 ? routeInfo.km.toFixed(1) : Math.round(routeInfo.km)} ק"מ · כ-{routeInfo.mins} דק'</span></div>
                            {!savedRoutes.some(s => s.dest === routeInfo.dest) && <button type="button" className="bl-rsave" onClick={saveRoute}>שמור</button>}
                            <button type="button" className="bl-x" aria-label="נקה מסלול" onClick={() => setRouteInfo(null)}>✕</button>
                        </div>
                        {routeLanes.length === 0 ? (
                            <div className="bl-rnone">לא נמצאו נת"צים ידועים לאורך המסלול.</div>
                        ) : (
                            <div className="bl-rlanes">
                                <div className="bl-rlcount">{routeLanes.length} נת"צים לאורך המסלול ({preview ? `${DAY_NAMES[preview.day]} ${fmt(preview.min)}` : 'עכשיו'}):</div>
                                {routeLanes.slice(0, 6).map(({ lane }, ri) => {
                                    const st = laneStateV(lane, effDay, effMin, veh);
                                    return (
                                        <button key={`${LANES.indexOf(lane)}-${ri}`} type="button" className="bl-rlane" onClick={() => { setSelected(lane); const c = lane.p[0][Math.floor(lane.p[0].length / 2)]; map.centerOn(c[0], c[1]); }}>
                                            <span className="bl-rdot" style={{ background: (dark ? DCOLORS : COLORS)[st.level] }} />
                                            <span className="bl-rname">{lane.n}</span>
                                        </button>
                                    );
                                })}
                                {routeLanes.length > 6 && <div className="bl-rmore">ועוד {routeLanes.length - 6} — זום במפה לראות את כולם</div>}
                            </div>
                        )}
                        {holidayNote() && <div className="bl-hol">{holidayNote()}</div>}
                        <div className="bl-rdisc">מסלול אינפורמטיבי בלבד (OSRM), לא להכוונה בנהיגה.</div>
                    </div>
                )}
                {!selected && !routeInfo && (
                <div className="bl-card bl-status" data-level={res.level} key={res.level + res.title} dir="rtl">
                        <div className="bl-sic"><Ic c={stateIcon(res.level)} size={26} /></div>
                        <div className="bl-text">
                            <div className="bl-title">{res.title}</div>
                            <div className="bl-detail">{res.detail}</div>
                            {res.lanes[0]?.lane && occText(res.lanes[0].lane) && <div className="bl-occ"><Ic c={IC.users} size={15} />{occText(res.lanes[0].lane)}</div>}
                            {res.lanes[0]?.lane?.uv ? <div className="bl-unverified"><Ic c={IC.question} size={16} /><span>שעות לא מאומתות — בדוק תמרור</span></div> : null}
                            {preClose && <div className="bl-preclose">{preClose}</div>}
                            {holidayNote() && <div className="bl-hol">{holidayNote()}</div>}
                            {!online && <div className="bl-geo">אין חיבור לאינטרנט. חלק מהמפה עלול לא להיטען, אבל המצב נקבע לפי הנתונים השמורים באפליקציה.</div>}
                            {!!pos && !pos.manual && nowMs - pos.ts > 30000 && <div className="bl-geo">המיקום לא התעדכן יותר מ-30 שניות (GPS חלש?). המצב מוצג לפי המיקום האחרון שהתקבל.</div>}
                            {geoMsg && !pos?.manual && <div className="bl-geo">{geoMsg}</div>}
                            <div className="bl-chips">
                                <span className="bl-chip"><Ic c={VEH_ICON[veh.id] ?? IC.car} size={14} />{veh.name}</span>
                                <button type="button" className={'bl-chip bl-chipbtn' + (preview ? ' prev' : '')} onClick={() => { setPd(preview ? preview.day : clock.day); setPt(fmt(preview ? preview.min : clock.min)); setTimeOpen(true); }} title="בדיקת שעה אחרת"><Ic c={IC.clock} size={14} />{preview ? `${DAY_NAMES[preview.day]} ${fmt(preview.min)} (לבדיקה)` : `${DAY_NAMES[clock.day]} ${fmt(clock.min)}`}</button>
                                {pos && <span className="bl-chip"><Ic c={IC.pin} size={14} />דיוק {Math.round(pos.acc)} מ'{pos.manual ? ' (ידני)' : ''}</span>}
                            </div>
                        </div>
                    </div>
    
                )}
            {selected && (() => {
                const st = laneStateV(selected, effDay, effMin, veh);
                const rows: [string, number[][]][] = [['ראשון עד חמישי', selected.wk], ['שישי', selected.fr], ['שבת', selected.sa]];
                const wtxt = (w: number[][]) => !selected.k ? 'אין מידע' : !w.length ? 'לא פעיל (נסיעה חופשית)' : (w.length === 1 && w[0][0] === 0 && w[0][1] >= 1440) ? 'כל היום, 24 שעות' : w.map(([f, t]) => `\u2066${fmt(f)}–${fmt(t)}\u2069`).join(' ו-');
                return (
                    <div className="bl-card bl-sel" dir="rtl" onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
                        <div className="bl-lane-h"><div className="bl-lane-tt" data-level={st.level}><Ic c={stateIcon(st.level)} size={18} /><b>{selected.n}</b></div><button type="button" className="bl-x" aria-label="סגור" onClick={() => setSelected(null)}>✕</button></div>
                        <div className="bl-now" data-level={st.level}>{preview ? `ב${DAY_NAMES[preview.day]} ${fmt(preview.min)}: ` : 'כרגע: '}{st.allowed ? `מותר לך (${veh.name})` : st.level === 'active' ? 'תחבורה ציבורית בלבד' : st.level === 'inactive' ? 'נסיעה חופשית' : 'אין מידע על שעות, בדוק תמרור'}{!st.allowed && st.next ? ` (${st.next})` : ''}</div>
                        {occText(selected) && <div className="bl-occ"><Ic c={IC.users} size={15} />{occText(selected)}</div>}
                        <table className="bl-tbl"><tbody>
                            {rows.map(([lab, w]) => <tr key={lab}><td>{lab}</td><td>{wtxt(w)}</td></tr>)}
                        </tbody></table>
                        {holidayNote() && <div className="bl-hol">{holidayNote()}</div>}
                        {(!selected.k || selected.nt || selected.uv) && <div className="bl-unverified"><Ic c={IC.question} size={16} /><span>{!selected.k ? 'השעות של הנתיב הזה לא מאומתות: אין שעות במאגר הממשלתי. בדוק תמרור.' : selected.uv ? 'שעות לא מאומתות — בדוק תמרור. המאגר הממשלתי מציג 24 שעות, אבל הרשומה ישנה ולא אומתה מול השילוט.' : 'השעות של הנתיב הזה לא מאומתות במלואן במאגר הממשלתי. בדוק תמרור.'}</span></div>}
                        <div className="bl-allowed"><Ic c={IC.bus} size={16} /><span>מורשים בזמן ההגבלה:</span>
                            <span className="bl-vehicons">
                                <span className="bl-vehicon" title="תחבורה ציבורית"><Ic c={IC.bus} size={17} /></span>
                                {[...selected.v].filter(k => k !== 'b').map(k => (
                                    <span key={k} className="bl-vehicon" title={VEH[k]} aria-label={VEH[k]}><Ic c={k === 't' ? IC.taxi : k === 'm' ? IC.moto : k === 'e' ? IC.bolt : k === 'v' ? IC.van : k === 'd' ? IC.access : IC.car} size={17} /></span>
                                ))}
                            </span>
                            <span>{vehTxt(selected.v) || 'אף אחד מלבד תחבורה ציבורית'}</span>
                        </div>
                        <div className="bl-flags">{selected.c ? 'אכיפה: מצלמה. ' : ''}{selected.st ? 'מתוכנן להתבטל בעתיד.' : ''}{selected.nt ? selected.nt : ''}</div>
                        {(() => {
                            const idx = LANES.indexOf(selected) + 1;
                            const part = selected.p[0] ?? [];
                            const f = part[0], l = part[part.length - 1];
                            const tooFast = !!pos && !pos.manual && pos.speed != null && pos.speed > 1.5;
                            if (tooFast) return <div className="bl-repfast">דיווח על נתיב שגוי זמין כשהרכב עומד, לא בזמן נסיעה.</div>;
                            const repLines = [
                                `דיווח על נת"צ שגוי (מד נת"צ)`,
                `קטע ${idx}: ${selected.n}`,
                                f && l ? `קצוות הקטע: ${f[0].toFixed(5)}, ${f[1].toFixed(5)} ← ${l[0].toFixed(5)}, ${l[1].toFixed(5)}` : '',
                                incLoc && pos ? `המיקום שלי: ${pos.lat.toFixed(5)}, ${pos.lon.toFixed(5)} (דיוק ~${Math.round(pos.acc)} מ')` : '',
                                `זמן: יום ${DAY_NAMES[clock.day]} ${fmt(clock.min)}`,
                                `מה לא בסדר: ${repText}`,
                            ].filter(Boolean).join('\n');
                            if (!reportOpen) return (
                                <div className="bl-repact">
                                    <button type="button" className="bl-report" onClick={() => { setRepText('השעות שמוצגות שגויות. השעות הנכונות לפי התמרור: '); setReportOpen(true); }}><Ic c={IC.clock} size={16} />השעות שגויות</button>
                                    <button type="button" className="bl-report" onClick={() => setReportOpen(true)}><Ic c={IC.flag} size={16} />דווח על נתיב שגוי</button>
                                </div>
                            );
                            return (
                                <div className="bl-repform">
                                    <div className="bl-repnote">הדיווח נשלח לשרת של מד נת"צ כדי שאתקן את הנתיב. הוא כולל רק את פרטי הקטע, הטקסט שתכתוב והמיקום שלך אם תבחר לצרף אותו — בלי שם ובלי פרטים אישיים. אפשר גם לשתף כהודעה במקום.</div>
                                    <textarea className="bl-ta" rows={2} maxLength={300} placeholder="מה לא בסדר? (לא חובה)" value={repText} onChange={e => setRepText(e.target.value)} />
                                    <pre className="bl-rev" dir="rtl">{repLines}</pre>
                                    <label className="bl-tgl"><input type="checkbox" checked={incLoc} onChange={e => setIncLoc(e.target.checked)} /><span>לצרף את המיקום שלי לדיווח (קואורדינטות + דיוק)</span></label>
                                    <input id="bl-hp" type="text" className="bl-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" />
                                    <div className="bl-repact">
                                        {REPORT_ENDPOINT && <button type="button" className="bl-report" onClick={() => {
                                            const last = +(ls('bl-rep-ts') || '0');
                                            if (Date.now() - last < 60000) { showToast('דיווח נשלח לאחרונה. נסה שוב בעוד דקה.'); return; }
                                            fetch(REPORT_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ i: idx, n: selected.n, e: f && l ? [f, l] : null, t: repText, loc: incLoc && pos ? { la: +pos.lat.toFixed(5), lo: +pos.lon.toFixed(5), a: Math.round(pos.acc) } : null, ts: Date.now(), v: 1, hp: (document.getElementById('bl-hp') as HTMLInputElement)?.value || '' }) })
                                                .then(r => { if (!r.ok) throw new Error(); lset('bl-rep-ts', String(Date.now())); showToast('הדיווח נשלח. תודה!'); setReportOpen(false); })
                                                .catch(() => showToast('השליחה נכשלה. אפשר לשתף במקום.'));
                                        }}><Ic c={IC.flag} size={16} />שלח דיווח</button>}
                                        <button type="button" className="bl-report" onClick={() => shareReport(repLines)}><Ic c={IC.share} size={16} />{REPORT_ENDPOINT ? 'שתף במקום' : 'המשך לשיתוף'}</button>
                                        <button type="button" className="bl-mini" onClick={() => setReportOpen(false)}>סגור</button>
                                    </div>
                                </div>
                            );
                        })()}
                    </div>
                );
            })()}


            </div>

            {searchOpen && (
                <div className="bl-tpwrap" dir="rtl" onClick={() => setSearchOpen(false)}>
                    <div className="bl-card bl-tp bl-search" onClick={e => e.stopPropagation()}>
                        <div className="bl-lane-h"><b>חיפוש נתיב לפי רחוב</b><button type="button" className="bl-x" aria-label="סגור" onClick={() => setSearchOpen(false)}>✕</button></div>
                        <div className="bl-tpnote">בלי GPS: כתוב שם רחוב או כביש, וראה שעות, מורשים ומצב נוכחי. לחיצה מציגה את הנתיב במפה.</div>
                        <input type="text" className="bl-tptime bl-dest" dir="rtl" autoFocus placeholder="למשל: אבן גבירול, דרך נמיר, כביש 20" value={searchQ} onChange={e => setSearchQ(e.target.value)} />
                        {searchQ.trim().length >= 2 && searchResults.length === 0 && <div className="bl-desterr">לא נמצא נתיב בשם הזה במאגר.</div>}
                        <div className="bl-sresults">
                            {searchResults.map((lane, ri) => {
                                const st = laneStateV(lane, effDay, effMin, veh);
                                return (
                                    <button key={`${LANES.indexOf(lane)}-${ri}`} type="button" className="bl-sresult" onClick={() => { setSearchOpen(false); setSelected(lane); const c = lane.p[0][Math.floor(lane.p[0].length / 2)]; if (c) map.centerOn(c[0], c[1], 16); }}>
                                        <span className="bl-rdot" style={{ background: (dark ? DCOLORS : COLORS)[st.level] }} />
                                        <span className="bl-sresult-t">
                                            <b>{lane.n}</b>
                                            <small>{lane.au} · היום: {hoursText(lane, effDay)}{vehTxt(lane.v) ? ` · מורשים: ${vehTxt(lane.v)}` : ''} · {st.level === 'active' ? 'אסור כרגע' : st.level === 'inactive' ? 'מותר כרגע' : 'אין מידע על שעות'}{occText(lane) ? ` · ${occText(lane)}` : ''}{lane.uv ? ' · שעות לא מאומתות — בדוק תמרור' : ''}</small>
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>
            )}

            {destOpen && (
                <div className="bl-tpwrap" dir="rtl" onClick={() => setDestOpen(false)}>
                    <div className="bl-card bl-tp" onClick={e => e.stopPropagation()}>
                        <div className="bl-lane-h"><b>מסלול ליעד</b><button type="button" className="bl-x" aria-label="סגור" onClick={() => setDestOpen(false)}>✕</button></div>
                        {!routeConsent ? (
                            <>
                                <div className="bl-tpnote">כדי להציג נת"צים לאורך מסלול, היעד שתכתוב נשלח לשירות חיפוש כתובות חינמי (Nominatim של OpenStreetMap) והמסלול מחושב בשירות חינמי (OSRM). היעד לא נשלח לשרת של מד נת"צ ולא נשמר אצלנו. המסלול להמחשה בלבד, לא להכוונה בנהיגה.</div>
                                <div className="bl-repact">
                                    <button type="button" className="bl-report" onClick={() => { lset('bl-route-ok', '1'); setRouteConsent(true); }}>מסכים/ה, המשך</button>
                                    <button type="button" className="bl-mini" onClick={() => setDestOpen(false)}>לא עכשיו</button>
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="bl-tpnote">כתוב יעד (רחוב, מספר ועיר) ואצייר את מסלול הנהיגה על המפה עם הנת"צים שבדרך. להמחשה בלבד, לא להכוונה בנהיגה.</div>
                                {savedRoutes.length > 0 && (
                                    <div className="bl-saved">
                                        <div className="bl-saved-t">שמורים (במכשיר בלבד) — לחיצה אחת מציירת:</div>
                                        <div className="bl-schips">
                                            {savedRoutes.map((s, si) => (
                                                <span key={`${s.dest}-${si}`} className="bl-schip">
                                                    <button type="button" className="bl-schip-go" disabled={destBusy} onClick={() => { setDestText(s.dest); runRoute(s.dest, s.dLat, s.dLon); }}>{s.dest}</button>
                                                    <button type="button" className="bl-schip-x" aria-label={`מחק את ${s.dest}`} onClick={() => dropSaved(s.dest)}>✕</button>
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                )}
                                <input type="text" className="bl-tptime bl-dest" dir="rtl" placeholder="למשל: רוטשילד 1, תל אביב" value={destText} onChange={e => setDestText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') planRoute(); }} />
                                {destErr && <div className="bl-desterr">{destErr}</div>}
                                <div className="bl-repact">
                                    <button type="button" className="bl-report" disabled={destBusy} onClick={planRoute}><Ic c={IC.route} size={16} />{destBusy ? 'מחשב…' : 'הצג מסלול'}</button>
                                </div>
                                <div className="bl-destsrc">חיפוש היעד והמסלול: OpenStreetMap (Nominatim) ו-OSRM.</div>
                            </>
                        )}
                    </div>
                </div>
            )}

            {timeOpen && (
                <div className="bl-tpwrap" dir="rtl" onClick={() => setTimeOpen(false)}>
                    <div className="bl-card bl-tp" onClick={e => e.stopPropagation()}>
                        <div className="bl-lane-h"><b>בדיקת שעה אחרת</b><button type="button" className="bl-x" aria-label="סגור" onClick={() => setTimeOpen(false)}>✕</button></div>
                        <div className="bl-tpnote">מה מותר בנת"צים ביום ובשעה שתבחר? המפה והכרטיס יתעדכנו מיד.</div>
                        <div className="bl-tpdays">
                            {DAY_NAMES.map((d, i) => <button key={d} type="button" className={pd === i ? 'on' : ''} onClick={() => setPd(i)}>{d}</button>)}
                        </div>
                        <input type="time" className="bl-tptime" dir="ltr" value={pt} onChange={e => setPt(e.target.value || '17:00')} />
                        <div className="bl-repact">
                            <button type="button" className="bl-report" onClick={() => { const [h, m] = pt.split(':').map(Number); setPreview({ day: pd, min: (h || 0) * 60 + (m || 0) }); setTimeOpen(false); }}><Ic c={IC.clock} size={16} />הצג את המצב בזמן הזה</button>
                            {preview && <button type="button" className="bl-mini" onClick={() => { setPreview(null); setTimeOpen(false); }}>חזרה לשעה הנוכחית</button>}
                        </div>
                    </div>
                </div>
            )}

            <div className={'bl-back' + (menu ? ' show' : '')} onClick={closeMenu} />
            <aside className={'bl-drawer' + (menu ? ' open' : '')} dir="rtl" aria-hidden={!menu}>
                <div className="bl-drawer-h">
                    {page === '' ? (
                        <div className="bl-brand"><span className="bl-logo"><Ic c={IC.bus} size={22} /></span><span className="bl-brand-t"><b>מד נת"צ</b><small className="bl-en">Free-Natz</small></span></div>
                    ) : <b>{page === 'settings' ? 'הגדרות' : page === 'legend' ? 'מקרא' : 'אודות ותנאי שימוש'}</b>}
                    <button type="button" className="bl-x" aria-label="סגור" onClick={closeMenu}>✕</button>
                </div>
                {page === '' && (
                    <nav className="bl-menu">
                        <button type="button" onClick={() => setPage('settings')}><Ic c={IC.gear} size={18} />הגדרות</button>
                        <button type="button" onClick={() => setPage('legend')}><Ic c={IC.swatch} size={18} />מקרא</button>
                        <button type="button" onClick={() => setPage('about')}><Ic c={IC.info} size={18} />אודות ותנאי שימוש</button>
                    </nav>
                )}
                {page === 'settings' && (
                    <div className="bl-pane" key="settings">
                        <button type="button" className="bl-back-btn" onClick={() => setPage('')}>‹ חזרה</button>
                        <div className="bl-sub">סוג הרכב שלי</div>
                        <div className="bl-vehs">
                        {VEHICLES.map(v => (
                            <button key={v.id} type="button" className={'bl-veh' + (v.id === vehId ? ' on' : '')} onClick={() => { setVehId(v.id); lset('bl-veh', v.id); }}><Ic c={VEH_ICON[v.id] ?? IC.car} size={22} /><span>{v.name}</span></button>
                        ))}
                        </div>
                        <div className="bl-sub">מראה</div>
                        <div className="bl-seg">
                            {[['auto', 'כמו המערכת'], ['light', 'בהיר'], ['dark', 'כהה']].map(([id, lab]) => <button key={id} type="button" className={themePref === id ? 'on' : ''} onClick={() => setTheme(id)}>{lab}</button>)}
                        </div>
                        <div className="bl-sub">התראות קול ורטט</div>
                        <div className="bl-seg">
                            <button type="button" className={!voiceOn ? 'on' : ''} onClick={() => setVoice(false)}>כבוי</button>
                            <button type="button" className={voiceOn ? 'on' : ''} onClick={() => setVoice(true)}>דלוק</button>
                        </div>
                        <p className="bl-note">כשהמצב מתהפך בין מותר לאסור, האפליקציה תאמר זאת בקול ותרטוט. עובד רק כשהאפליקציה פתוחה על המסך.</p>
                        <p className="bl-note">המצב שמוצג מתחשב בסוג הרכב לפי רשימת המורשים של כל קטע במאגר של משרד התחבורה. אם אינך בטוח, השלט קובע.</p>
                    </div>
                )}
                {page === 'legend' && (
                    <div className="bl-pane" key="legend">
                        <button type="button" className="bl-back-btn" onClick={() => setPage('')}>‹ חזרה</button>
                        <div className="bl-legend">
                            <span><i style={{ background: 'var(--red)' }} />אדום: אסור ל{veh.name}</span>
                            <span><i style={{ background: 'var(--green)' }} />ירוק: מותר ל{veh.name}</span>
                            <span><i style={{ background: 'var(--gray)' }} />אפור: לא ידוע (אין מידע על שעות במאגר, בדוק תמרור)</span>
                            <p className="bl-note">הצבעים על המפה והכרטיס העליון תואמים: אדום הוא נתיב תחבורה ציבורית בלבד כרגע, וירוק הוא נסיעה חופשית כרגע או נתיב שהמאגר מתיר בו את סוג הרכב שבחרת. אפשר לשנות את סוג הרכב בהגדרות.</p>
                        </div>
                    </div>
                )}
                {page === 'about' && (
                    <div className="bl-pane" key="about">
                        <button type="button" className="bl-back-btn" onClick={() => setPage('')}>‹ חזרה</button>
                        <Terms />
                    </div>
                )}
            </aside>

            {drive && (() => {
                const lane = res.lanes[0]?.lane;
                const change = lane ? nextChangeMins(lane, effDay, effMin) : null;
                const changeTxt = change == null ? '' : change < 60 ? `המצב ישתנה בעוד ${change} דק'` : `המצב ישתנה בעוד ${Math.floor(change / 60)}:${String(change % 60).padStart(2, '0')} שעות`;
                const kmh = pos && !pos.manual && pos.speed != null && pos.speed >= 0 ? Math.round(pos.speed * 3.6) : null;
                const statusTxt = res.level === 'active' ? 'אסור לנסוע כאן' : res.level === 'inactive' ? 'מותר לנסוע כאן' : res.level === 'none' ? 'אין נת"צ בקרבתך' : 'לא ידוע, בדוק תמרור';
                return (
                    <div className="bl-drive" data-level={res.level} dir="rtl">
                        <div className="bl-drive-top">
                            <span className="bl-drive-brand"><Ic c={IC.bus} size={18} />מד נת"צ</span>
                            <span className="bl-drive-clock" dir="ltr">{fmt(clock.min)}</span>
                        </div>
                        <div className="bl-drive-main">
                            <div className="bl-drive-icon"><Ic c={stateIcon(res.level)} size={54} /></div>
                            <div className="bl-drive-status">{statusTxt}</div>
                            <div className="bl-drive-lane">{lane ? lane.n : geoMsg || 'מחכה למיקום…'}</div>
                            {lane && occText(lane) && <div className="bl-drive-occ">{occText(lane)}</div>}
                            {lane?.uv ? <div className="bl-drive-hol">שעות לא מאומתות — בדוק תמרור</div> : null}
                            {changeTxt && <div className="bl-drive-change"><Ic c={IC.clock} size={16} />{changeTxt}</div>}
                            {preClose && <div className="bl-drive-preclose">{preClose}</div>}
                            {holidayNote() && <div className="bl-drive-hol">{holidayNote()}</div>}
                        </div>
                        <div className="bl-drive-stats">
                            <div className="bl-drive-stat"><b dir="ltr">{kmh ?? '—'}</b><small>קמ"ש</small></div>
                            <div className="bl-drive-stat"><b>{veh.name}</b><small>סוג רכב</small></div>
                            <div className="bl-drive-stat"><b dir="ltr">{pos ? `±${Math.round(pos.acc)}m` : '—'}</b><small>דיוק GPS</small></div>
                        </div>
                        <div className="bl-drive-actions">
                            <button type="button" className={'bl-drive-btn' + (voiceOn ? ' on' : '')} onClick={() => setVoice(!voiceOn)} aria-label={voiceOn ? 'השתק התראות' : 'הפעל התראות קול'}><Ic c={voiceOn ? IC.speaker : IC.mute} size={22} /><span>{voiceOn ? 'התראות דלוקות' : 'התראות כבויות'}</span></button>
                            <button type="button" className="bl-drive-btn exit" onClick={() => setDrive(false)}>יציאה ממצב נהיגה</button>
                        </div>
                    </div>
                );
            })()}

            {toast && <div className="bl-toast" role="status">{toast}</div>}

            {!consent && (
                <div className={'bl-consent' + (leaving ? ' out' : '')} dir="rtl">
                    <div className="bl-consent-card">
                        <div className="bl-hero">
                            <span className="bl-logo big"><Ic c={IC.bus} size={30} /></span>
                            <h1>מד נת"צ <small className="bl-en">Free-Natz</small></h1>
                            <div className="bl-sub">לפני שמתחילים</div>
                        </div>
                        <Terms />
                        <label className="bl-check"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />קראתי ואני מסכים/ה לתנאי השימוש</label>
                        <button type="button" className="bl-go" disabled={!agree} onClick={() => { lset('bl-consent', '1'); setLeaving(true); setTimeout(() => setConsent(true), 220); }}>המשך</button>
                    </div>
                </div>
            )}
        </div>
    );
}
