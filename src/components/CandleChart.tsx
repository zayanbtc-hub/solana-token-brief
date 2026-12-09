import type { Candle } from "@/lib/types";

export function CandleChart({ candles, height = 180 }: { candles: Candle[]; height?: number }) {
  if (candles.length < 2) return <div className="chart-empty">Not enough history for a chart yet</div>;
  const W = 600;
  const H = height;
  const pad = 8;
  const hi = Math.max(...candles.map((c) => c.h));
  const lo = Math.min(...candles.map((c) => c.l));
  const span = hi - lo || hi || 1;
  const y = (v: number) => pad + (1 - (v - lo) / span) * (H - pad * 2);
  const step = W / candles.length;
  const bw = Math.max(2, step * 0.6);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" preserveAspectRatio="none" role="img" aria-label="Daily price candles">
      {[0.25, 0.5, 0.75].map((g) => (
        <line key={g} x1={0} x2={W} y1={pad + g * (H - pad * 2)} y2={pad + g * (H - pad * 2)} className="grid" />
      ))}
      {candles.map((c, i) => {
        const x = i * step + step / 2;
        const up = c.c >= c.o;
        const top = y(Math.max(c.o, c.c));
        const bot = y(Math.min(c.o, c.c));
        return (
          <g key={c.t} className={up ? "up" : "down"}>
            <line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} strokeWidth={1.2} />
            <rect x={x - bw / 2} y={top} width={bw} height={Math.max(1, bot - top)} rx={1} />
          </g>
        );
      })}
    </svg>
  );
}
