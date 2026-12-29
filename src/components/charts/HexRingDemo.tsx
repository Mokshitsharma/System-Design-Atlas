"use client";

import { useEffect, useMemo, useRef, useState } from "react";

/*
 * Ring-by-ring driver search on a hexagon grid. The rider sits in the centre cell; each ring k
 * adds the cells at grid distance k. A disk of radius k holds 3k(k+1)+1 cells. The search stops
 * as soon as it has enough drivers, or at the ring limit.
 */

const MAX_K = 5;
const SIZE = 17; // hexagon radius in px
const W = Math.sqrt(3) * SIZE;

type Cell = { q: number; r: number; k: number };

function cells(): Cell[] {
  const out: Cell[] = [];
  for (let q = -MAX_K; q <= MAX_K; q++)
    for (let r = Math.max(-MAX_K, -q - MAX_K); r <= Math.min(MAX_K, -q + MAX_K); r++)
      out.push({ q, r, k: Math.max(Math.abs(q), Math.abs(r), Math.abs(-q - r)) });
  return out;
}

const center = (c: { q: number; r: number }) => ({ x: W * (c.q + c.r / 2), y: 1.5 * SIZE * c.r });
const corners = (x: number, y: number) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 180) * (60 * i - 30);
    return `${(x + SIZE * Math.cos(a)).toFixed(1)},${(y + SIZE * Math.sin(a)).toFixed(1)}`;
  }).join(" ");

/** Small seeded random generator, so the same scenario always looks the same. */
function rand(seed: number) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

const SCENARIOS = {
  busy: { label: "Busy evening, many drivers nearby", drivers: 26, seed: 7, bias: 0.55 },
  normal: { label: "Normal afternoon", drivers: 12, seed: 3, bias: 0.25 },
  quiet: { label: "Late night, few drivers", drivers: 5, seed: 11, bias: 0 },
} as const;
type Scenario = keyof typeof SCENARIOS;

export const diskSize = (k: number) => 3 * k * (k + 1) + 1;

export default function HexRingDemo() {
  const grid = useMemo(() => cells(), []);
  const [scenario, setScenario] = useState<Scenario>("normal");
  const [need, setNeed] = useState(3);
  const [k, setK] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const drivers = useMemo(() => {
    const sc = SCENARIOS[scenario];
    const rnd = rand(sc.seed);
    const outer = grid.filter((c) => c.k > 0);
    const near = grid.filter((c) => c.k > 0 && c.k <= 2);
    const picked = new Set<string>();
    const list: Cell[] = [];
    while (list.length < sc.drivers) {
      const pool = rnd() < sc.bias ? near : outer;
      const c = pool[Math.floor(rnd() * pool.length)];
      const key = `${c.q},${c.r}`;
      if (!picked.has(key)) { picked.add(key); list.push(c); }
    }
    return list;
  }, [grid, scenario]);

  const found = drivers.filter((d) => k >= 0 && d.k <= k).sort((a, b) => a.k - b.k);
  const enough = found.length >= need;
  const done = k >= 0 && (enough || k >= MAX_K);

  const running = playing && !done;
  useEffect(() => {
    if (!running) return;
    timer.current = setTimeout(() => setK((x) => x + 1), k < 0 ? 200 : 900);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [running, k]);

  const reset = () => { setPlaying(false); setK(-1); };
  const start = () => { setK(-1); setPlaying(true); };

  const xs = grid.map((c) => center(c).x);
  const ys = grid.map((c) => center(c).y);
  const pad = SIZE + 4;
  const vb = `${Math.min(...xs) - pad} ${Math.min(...ys) - pad} ${Math.max(...xs) - Math.min(...xs) + 2 * pad} ${Math.max(...ys) - Math.min(...ys) + 2 * pad}`;

  const status = k < 0
    ? "Press Find drivers to start the search from your cell."
    : enough
      ? `Stopped at ring ${k}: ${found.length} drivers found in ${diskSize(k)} cells. Only these few go on to the road-time (ETA) check.`
      : k >= MAX_K
        ? `Ring limit reached: only ${found.length} driver${found.length === 1 ? "" : "s"} within ${MAX_K} rings (${diskSize(MAX_K)} cells). The app says drivers are far away, or prices rise to bring more drivers in.`
        : `Ring ${k}: ${diskSize(k)} cells searched, ${found.length} driver${found.length === 1 ? "" : "s"} so far. Not enough yet, so the next ring is added.`;

  return (
    <div className="box" data-testid="hex-ring-demo">
      <div className="grid gap-4 border-b border-line p-4 sm:grid-cols-[1fr_auto]">
        <label className="grid gap-1 small">
          <span className="font-semibold">Scenario</span>
          <select className="input" value={scenario} onChange={(e) => { setScenario(e.target.value as Scenario); reset(); }} data-testid="hex-scenario">
            {Object.entries(SCENARIOS).map(([id, s]) => <option key={id} value={id}>{s.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 small">
          <span className="font-semibold">Drivers needed before stopping</span>
          <select className="input" value={need} onChange={(e) => { setNeed(Number(e.target.value)); reset(); }}>
            {[1, 3, 5, 8].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      <div className="grid gap-4 p-4 md:grid-cols-[minmax(0,1fr)_220px]">
        <svg viewBox={vb} className="h-auto w-full max-w-[440px]" role="img" aria-labelledby="hex-title hex-status">
          <title id="hex-title">Hexagon grid around the rider. Searched rings are shaded; drivers are dots.</title>
          {grid.map((c) => {
            const { x, y } = center(c);
            const searched = k >= 0 && c.k <= k;
            const edge = searched && c.k === k;
            return (
              <polygon key={`${c.q},${c.r}`} points={corners(x, y)} data-ring={c.k}
                fill={c.k === 0 ? "var(--blue)" : edge ? "var(--blue-soft)" : searched ? "var(--bg-alt)" : "var(--bg)"}
                stroke={edge ? "var(--blue)" : "var(--line-strong)"} strokeWidth={edge ? 1.6 : 0.8}
                style={{ transition: "fill .35s" }} />
            );
          })}
          {drivers.map((d) => {
            const { x, y } = center(d);
            const hit = k >= 0 && d.k <= k;
            return <circle key={`d${d.q},${d.r}`} cx={x} cy={y} r={hit ? 6 : 5} fill={hit ? "var(--ok)" : "var(--ink-3)"} stroke="var(--bg)" strokeWidth={1.5} style={{ transition: "r .3s, fill .3s" }} />;
          })}
          <text x={0} y={4} textAnchor="middle" fontSize={11} fontWeight={700} fill="var(--bg)">You</text>
        </svg>
        <div className="grid content-start gap-3 small">
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary" onClick={start} disabled={running} data-testid="hex-play">Find drivers</button>
            <button type="button" className="btn" onClick={reset}>Reset</button>
          </div>
          <table className="table">
            <thead><tr><th>Ring</th><th className="n">Cells</th><th className="n">Drivers</th></tr></thead>
            <tbody>
              {Array.from({ length: MAX_K + 1 }, (_, i) => (
                <tr key={i} className={i === k ? "bg-blue-soft" : ""} data-testid={i === k ? "hex-current" : undefined}>
                  <td>{i === 0 ? "0 (yours)" : i}</td>
                  <td className="n">{diskSize(i)}</td>
                  <td className="n">{k >= i ? drivers.filter((d) => d.k <= i).length : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="tiny muted">Cells in a disk of k rings = 3k(k+1)+1. At H3 resolution 9 one cell is about 0.1 km², so 5 rings cover roughly 9.6 km².</p>
        </div>
      </div>
      <p className="border-t border-line p-4 small" aria-live="polite" id="hex-status" data-testid="hex-status">{status}</p>
    </div>
  );
}
