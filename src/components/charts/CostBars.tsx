import { fmt } from "../ui";

type Item = { label: string; unit: string; naive: number; optimised: number; how: string };

/** Naive against optimised, one row per resource. Each row has its own scale. */
export function CostBars({ items }: { items: Item[] }) {
  return (
    <div className="box grid gap-0" data-testid="cost-bars">
      {items.map((it) => {
        const max = Math.max(it.naive, it.optimised, 1e-9);
        const factor = it.optimised > 0 ? it.naive / it.optimised : null;
        return (
          <div key={it.label} className="grid gap-2 border-b border-line p-4 last:border-b-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold">{it.label}</span>
              {factor !== null && factor >= 1.05 && <span className="small font-semibold text-ok">{factor >= 10 ? fmt(factor) : fmt(factor, 1)}× less</span>}
            </div>
            <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 small">
              <span className="muted">Naive</span>
              <span className="flex items-center gap-2"><span className="h-3 rounded bg-fail/70" style={{ width: `${Math.max(1, (it.naive / max) * 100)}%` }} /><span className="num whitespace-nowrap">{fmt(it.naive, 1)} {it.unit}</span></span>
              <span className="muted">Optimised</span>
              <span className="flex items-center gap-2"><span className="h-3 rounded bg-ok" style={{ width: `${Math.max(1, (it.optimised / max) * 100)}%` }} /><span className="num whitespace-nowrap">{fmt(it.optimised, 1)} {it.unit}</span></span>
            </div>
            <p className="tiny text-ink-3">{it.how}</p>
          </div>
        );
      })}
    </div>
  );
}
