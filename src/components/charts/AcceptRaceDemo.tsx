"use client";

import { useEffect, useState } from "react";

/*
 * Two drivers press Accept on the same ride a few milliseconds apart. With a conditional update
 * ("assign only if the ride is still offered") exactly one wins; without it, both are told yes.
 */

type Frame = { t: string; a: string; b: string; trip: string; note: string; tone?: "ok" | "fail" };

const SAFE: Frame[] = [
  { t: "0 ms", a: "Sees your ride", b: "Sees your ride", trip: "offered", note: "The ride is offered to the two best drivers at the same time, so you are not kept waiting on one slow reply." },
  { t: "1,800 ms", a: "Taps Accept", b: "…", trip: "offered", note: "Driver A taps Accept. The request travels to the trip service." },
  { t: "1,812 ms", a: "Waiting", b: "Taps Accept", trip: "offered", note: "12 ms later Driver B also taps Accept. Both requests are now racing to the same ride record." },
  { t: "1,830 ms", a: "Assigned to you", b: "Waiting", trip: "accepted by A", note: "A's request runs: assign driver A only if the ride is still 'offered'. It is, so one row changes and A wins.", tone: "ok" },
  { t: "1,835 ms", a: "Assigned to you", b: "'Ride taken'", trip: "accepted by A", note: "B's request runs the same check, but the ride is no longer 'offered'. Zero rows change, so B is told the ride was taken and goes back to waiting for the next one.", tone: "ok" },
];

const UNSAFE: Frame[] = [
  SAFE[0], SAFE[1], SAFE[2],
  { t: "1,830 ms", a: "Assigned to you", b: "Waiting", trip: "accepted by A", note: "A's request reads the ride ('offered'), then writes driver A.", tone: "ok" },
  { t: "1,831 ms", a: "Assigned to you", b: "Assigned to you", trip: "accepted by B", note: "B's request had read 'offered' too, before A's write. It overwrites the ride with driver B. Both drivers drive to you; one is cancelled later. This is the bug the conditional update prevents.", tone: "fail" },
];

export default function AcceptRaceDemo() {
  const [safe, setSafe] = useState(true);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const frames = safe ? SAFE : UNSAFE;
  const f = frames[Math.min(i, frames.length - 1)];

  const running = playing && i < frames.length - 1;
  useEffect(() => {
    if (!running) return;
    const h = setTimeout(() => setI((x) => x + 1), 1400);
    return () => clearTimeout(h);
  }, [running, i]);

  const chip = (label: string, state: string, tone?: "ok" | "fail") => (
    <div className="box grid gap-1 p-3 text-center">
      <span className="tiny muted">{label}</span>
      <span className={`font-semibold ${tone === "fail" ? "text-fail" : tone === "ok" ? "text-ok" : ""}`}>{state}</span>
    </div>
  );

  return (
    <div className="box" data-testid="accept-race-demo">
      <div className="flex flex-wrap items-center gap-3 border-b border-line p-4 small">
        <div role="radiogroup" aria-label="Version" className="flex gap-2">
          <button type="button" role="radio" aria-checked={safe} className={`btn btn-sm ${safe ? "btn-primary" : ""}`} onClick={() => { setSafe(true); setI(0); setPlaying(false); }}>With the conditional update</button>
          <button type="button" role="radio" aria-checked={!safe} className={`btn btn-sm ${!safe ? "btn-primary" : ""}`} onClick={() => { setSafe(false); setI(0); setPlaying(false); }}>Without it</button>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => { setI(0); setPlaying(true); }} data-testid="race-play">Play</button>
        <button type="button" className="btn btn-sm" onClick={() => setI((x) => Math.min(x + 1, frames.length - 1))}>Next step</button>
      </div>
      <div className="grid gap-3 p-4 sm:grid-cols-3">
        {chip("Driver A", f.a, f.a.startsWith("Assigned") ? "ok" : undefined)}
        {chip("Ride record", f.trip, f.tone)}
        {chip("Driver B", f.b, f.b.startsWith("Assigned") && !safe ? "fail" : f.b.startsWith("'Ride") ? undefined : undefined)}
      </div>
      <div className="mx-4 mb-4 h-1.5 rounded bg-bg-alt">
        <div className="h-1.5 rounded bg-blue transition-all" style={{ width: `${((i + 1) / frames.length) * 100}%` }} />
      </div>
      <p className="border-t border-line p-4 small" aria-live="polite" data-testid="race-note">
        <span className="num font-semibold">{f.t}.</span> {f.note}
      </p>
      <pre className="m-4 mt-0 overflow-x-auto rounded border border-line bg-bg-alt p-3 text-[0.8125rem]">{safe
        ? "UPDATE rides SET driver_id = :driver, state = 'accepted'\nWHERE ride_id = :ride AND state = 'offered';\n-- 1 row changed: you won.  0 rows: someone else did."
        : "SELECT state FROM rides WHERE ride_id = :ride;   -- 'offered'\nUPDATE rides SET driver_id = :driver, state = 'accepted'\nWHERE ride_id = :ride;                            -- no condition: last write wins"}</pre>
    </div>
  );
}
