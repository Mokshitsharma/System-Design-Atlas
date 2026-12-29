"use client";

import { useState } from "react";

/*
 * Two riders request within a second of each other. Matching each rider to the closest driver,
 * one at a time, can leave the second rider with a far driver. Matching both together picks the
 * pairs with the lowest total wait.
 */

const R = [{ id: "R1", x: 120, y: 70 }, { id: "R2", x: 300, y: 70 }];
const D = [{ id: "D1", x: 200, y: 160 }, { id: "D2", x: 40, y: 160 }];
// Minutes for each driver to reach each rider by road (illustrative).
const MIN: Record<string, number> = { "D1-R1": 2, "D1-R2": 3, "D2-R1": 4, "D2-R2": 9 };

const PLANS = {
  greedy: { label: "Closest driver, one rider at a time", pairs: [["D1", "R1"], ["D2", "R2"]] as const },
  batch: { label: "Both riders together (batch)", pairs: [["D1", "R2"], ["D2", "R1"]] as const },
};
type Plan = keyof typeof PLANS;

export default function BatchMatchDemo() {
  const [plan, setPlan] = useState<Plan>("greedy");
  const pairs = PLANS[plan].pairs;
  const waits = pairs.map(([d, r]) => MIN[`${d}-${r}`]);
  const total = waits.reduce((a, b) => a + b, 0);
  const pos = (id: string) => [...R, ...D].find((p) => p.id === id)!;

  return (
    <div className="box" data-testid="batch-match-demo">
      <div role="radiogroup" aria-label="Matching method" className="flex flex-wrap gap-2 border-b border-line p-4">
        {(Object.keys(PLANS) as Plan[]).map((p) => (
          <button key={p} type="button" role="radio" aria-checked={plan === p} className={`btn btn-sm ${plan === p ? "btn-primary" : ""}`} onClick={() => setPlan(p)}>{PLANS[p].label}</button>
        ))}
      </div>
      <div className="grid gap-4 p-4 sm:grid-cols-[minmax(0,1fr)_200px]">
        <svg viewBox="0 0 340 200" className="h-auto w-full max-w-[420px]" role="img" aria-label={`${PLANS[plan].label}: total wait ${total} minutes`}>
          {pairs.map(([d, r]) => {
            const a = pos(d), b = pos(r);
            return (
              <g key={`${d}${r}`}>
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--blue)" strokeWidth={2.5} strokeDasharray="6 4" />
                <text x={(a.x + b.x) / 2 + 6} y={(a.y + b.y) / 2} fontSize={12} fontWeight={700} fill="var(--blue-dark)">{MIN[`${d}-${r}`]} min</text>
              </g>
            );
          })}
          {R.map((p) => <g key={p.id}><circle cx={p.x} cy={p.y} r={14} fill="var(--blue)" /><text x={p.x} y={p.y + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="#fff">{p.id}</text></g>)}
          {D.map((p) => <g key={p.id}><rect x={p.x - 15} y={p.y - 11} width={30} height={22} rx={5} fill="var(--ok)" /><text x={p.x} y={p.y + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="#fff">{p.id}</text></g>)}
        </svg>
        <div className="grid content-start gap-2 small">
          <p><span className="font-semibold">Rider 1 waits:</span> {waits[pairs.findIndex(([, r]) => r === "R1")]} min</p>
          <p><span className="font-semibold">Rider 2 waits:</span> {waits[pairs.findIndex(([, r]) => r === "R2")]} min</p>
          <p className="text-[1.125rem]"><span className="font-semibold">Total:</span> <span className="num font-bold" data-testid="batch-total">{total} min</span></p>
        </div>
      </div>
      <p className="border-t border-line p-4 small" aria-live="polite">
        {plan === "greedy"
          ? "Rider 1 asked first and got D1, the closest driver (2 min). That left D2, 9 minutes from Rider 2. Total waiting: 11 minutes."
          : "Holding both requests for about a second and matching them together sends D1 to Rider 2 and D2 to Rider 1. Rider 1 waits 2 minutes longer, but total waiting drops from 11 to 7 minutes."}
      </p>
    </div>
  );
}
