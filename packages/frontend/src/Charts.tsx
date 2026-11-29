// Dependency-free SVG/CSS chart components for the Project Insights dashboard.

export const PALETTE = [
  '#0f7a6b',
  '#3bb9a3',
  '#6b8cce',
  '#c99a2e',
  '#c2603a',
  '#7a6fae',
  '#4a98c9',
  '#8a9aa6',
];

function parse(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return `rgb(${r},${g},${bl})`;
}
// t in [0,1]: 0 = poor (red), 0.5 = mid (amber), 1 = strong (green)
export function heatColor(t: number): string {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? mix('#cf5a37', '#e9c977', c * 2) : mix('#e9c977', '#2f9e73', (c - 0.5) * 2);
}

/* ---------------- Radial gauge ---------------- */
export function Gauge({ value, label, sub }: { value: number; label: string; sub?: string }) {
  const r = 52;
  const circ = Math.PI * r; // semicircle length
  const dash = (Math.max(0, Math.min(100, value)) / 100) * circ;
  return (
    <div className="c-gauge">
      <svg viewBox="0 0 140 86" className="c-gauge-svg">
        <path d="M 18 78 A 52 52 0 0 1 122 78" fill="none" stroke="#eef2f4" strokeWidth="13" strokeLinecap="round" />
        <path
          d="M 18 78 A 52 52 0 0 1 122 78"
          fill="none"
          stroke="url(#gaugeGrad)"
          strokeWidth="13"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circ}`}
        />
        <defs>
          <linearGradient id="gaugeGrad" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#3bb9a3" />
            <stop offset="1" stopColor="#0f7a6b" />
          </linearGradient>
        </defs>
        <text x="70" y="70" textAnchor="middle" className="c-gauge-value">
          {Math.round(value)}%
        </text>
      </svg>
      <div className="c-gauge-label">{label}</div>
      {sub && <div className="c-gauge-sub">{sub}</div>}
    </div>
  );
}

/* ---------------- Donut ---------------- */
export function Donut({
  data,
  centerTop,
  centerBottom,
}: {
  data: { label: string; value: number; color: string }[];
  centerTop: string;
  centerBottom: string;
}) {
  const total = data.reduce((a, d) => a + d.value, 0) || 1;
  const r = 54;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="c-donut">
      <svg viewBox="0 0 140 140" className="c-donut-svg">
        <g transform="rotate(-90 70 70)">
          {data.map((d, i) => {
            const frac = d.value / total;
            const len = frac * circ;
            const seg = (
              <circle
                key={i}
                cx="70"
                cy="70"
                r={r}
                fill="none"
                stroke={d.color}
                strokeWidth="18"
                strokeDasharray={`${len} ${circ - len}`}
                strokeDashoffset={-offset}
              />
            );
            offset += len;
            return seg;
          })}
        </g>
        <text x="70" y="66" textAnchor="middle" className="c-donut-top">
          {centerTop}
        </text>
        <text x="70" y="84" textAnchor="middle" className="c-donut-bottom">
          {centerBottom}
        </text>
      </svg>
      <ul className="c-legend">
        {data.map((d, i) => (
          <li key={i}>
            <span className="c-dot" style={{ background: d.color }} />
            <span className="c-legend-label" title={d.label}>
              {d.label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------- Bubble scatter ---------------- */
export type Bubble = {
  x: number;
  y: number;
  size: number;
  color: string;
  label: string;
  tip: string;
};
export function Scatter({
  points,
  xMin,
  xMax,
  yMin,
  yMax,
  xLabel,
  yLabel,
}: {
  points: Bubble[];
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  xLabel: string;
  yLabel: string;
}) {
  const W = 420;
  const H = 280;
  const m = { l: 42, r: 16, t: 14, b: 38 };
  const px = (x: number) => m.l + ((x - xMin) / (xMax - xMin || 1)) * (W - m.l - m.r);
  const py = (y: number) => H - m.b - ((y - yMin) / (yMax - yMin || 1)) * (H - m.t - m.b);
  const maxSize = Math.max(...points.map((p) => p.size), 1);
  const rOf = (s: number) => 6 + Math.sqrt(s / maxSize) * 20;
  // Nice integer ticks so labels never repeat.
  const yStep = Math.max(1, Math.ceil((yMax - yMin) / 4));
  const yTicks: number[] = [];
  for (let v = yMin; v <= yMax + 1e-6; v += yStep) yTicks.push(v);
  const xStep = xMax <= 10 ? 2 : 5;
  const xTicks: number[] = [];
  for (let v = 0; v <= xMax + 1e-6; v += xStep) xTicks.push(v);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="c-scatter">
      {yTicks.map((y) => (
        <g key={`y${y}`}>
          <line x1={m.l} x2={W - m.r} y1={py(y)} y2={py(y)} stroke="#eef2f4" />
          <text x={m.l - 7} y={py(y) + 3} textAnchor="end" className="c-axis">
            {y.toFixed(0)}
          </text>
        </g>
      ))}
      {xTicks.map((x) => (
        <text key={`x${x}`} x={px(x)} y={H - m.b + 16} textAnchor="middle" className="c-axis">
          {x.toFixed(0)}
        </text>
      ))}
      {points.map((p, i) => (
        <circle key={i} cx={px(p.x)} cy={py(p.y)} r={rOf(p.size)} fill={p.color} fillOpacity="0.72" stroke="#fff" strokeWidth="1.5">
          <title>{p.tip}</title>
        </circle>
      ))}
      <text x={(W + m.l) / 2} y={H - 4} textAnchor="middle" className="c-axis-title">
        {xLabel}
      </text>
      <text x={-H / 2} y={13} textAnchor="middle" transform="rotate(-90)" className="c-axis-title">
        {yLabel}
      </text>
    </svg>
  );
}

/* ---------------- Heatmap ---------------- */
export function Heatmap({
  rows,
  cols,
  cells,
}: {
  rows: string[];
  cols: string[];
  cells: { t: number | null; text: string }[][];
}) {
  return (
    <div className="c-heat" style={{ gridTemplateColumns: `minmax(90px, 1.3fr) repeat(${cols.length}, 1fr)` }}>
      <div className="c-heat-corner" />
      {cols.map((c) => (
        <div key={c} className="c-heat-colh">
          {c}
        </div>
      ))}
      {rows.map((row, r) => (
        <div className="c-heat-rowgroup" key={row} style={{ display: 'contents' }}>
          <div className="c-heat-rowh" title={row}>
            {row}
          </div>
          {cells[r].map((cell, ci) => (
            <div
              key={ci}
              className="c-heat-cell"
              style={{
                background: cell.t == null ? '#f2f4f6' : heatColor(cell.t),
                color: cell.t == null ? '#a6b0b8' : cell.t > 0.35 && cell.t < 0.75 ? '#3a3320' : '#fff',
              }}
            >
              {cell.text}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
