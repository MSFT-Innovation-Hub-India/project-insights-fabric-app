import { Award, Clock, PieChart, Scale, TrendingDown, TrendingUp } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';

import './Insights.css';

type Project = {
  id: string;
  name: string;
  customer: string;
  industry: string;
  contractValueUsd: number | null;
  costVariancePct: number | null;
  grossMarginPct: number | null;
  onTime: boolean | null;
  scheduleDelayDays: number | null;
  satisfaction: number | null;
};

type Insight = { icon: ReactNode; stat: string; label: string; detail: string };

const money = (v: number) => `$${(v / 1_000_000).toFixed(v >= 1e8 ? 0 : 1)}M`;
const pct = (v: number, sign = false) => `${sign && v > 0 ? '+' : ''}${v.toFixed(1)}%`;

function maxBy<T>(xs: T[], f: (x: T) => number | null): T | null {
  let best: T | null = null;
  let bestV = -Infinity;
  for (const x of xs) {
    const v = f(x);
    if (v != null && v > bestV) {
      bestV = v;
      best = x;
    }
  }
  return best;
}
function avg(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function buildInsights(projects: Project[]): Insight[] {
  const out: Insight[] = [];
  if (projects.length === 0) return out;

  const bestMargin = maxBy(projects, (p) => p.grossMarginPct);
  if (bestMargin?.grossMarginPct != null) {
    out.push({
      icon: <TrendingUp size={22} />,
      stat: pct(bestMargin.grossMarginPct),
      label: `${bestMargin.customer} — top margin`,
      detail: 'Strongest gross margin across the selected portfolio.',
    });
  }

  const onTimeMargins = projects.filter((p) => p.onTime === true && p.grossMarginPct != null).map((p) => p.grossMarginPct as number);
  const lateMargins = projects.filter((p) => p.onTime === false && p.grossMarginPct != null).map((p) => p.grossMarginPct as number);
  const a = avg(onTimeMargins);
  const b = avg(lateMargins);
  if (a != null && b != null) {
    out.push({
      icon: <Scale size={22} />,
      stat: `${(a - b >= 0 ? '+' : '') + (a - b).toFixed(1)} pts`,
      label: 'On-time margin advantage',
      detail: `On-time projects average ${a.toFixed(1)}% margin vs ${b.toFixed(1)}% when delayed.`,
    });
  }

  const overrun = maxBy(projects, (p) => p.costVariancePct);
  if (overrun?.costVariancePct != null && overrun.costVariancePct > 0) {
    const under = projects.filter((p) => p.costVariancePct != null && p.costVariancePct < 0).length;
    const known = projects.filter((p) => p.costVariancePct != null).length;
    out.push({
      icon: <TrendingDown size={22} />,
      stat: pct(overrun.costVariancePct, true),
      label: `${overrun.customer} — biggest overrun`,
      detail: `${under} of ${known} projects came in under budget.`,
    });
  }

  const delay = maxBy(projects, (p) => p.scheduleDelayDays);
  if (delay?.scheduleDelayDays != null && delay.scheduleDelayDays > 0) {
    out.push({
      icon: <Clock size={22} />,
      stat: `${delay.scheduleDelayDays} days`,
      label: `${delay.customer} — longest slip`,
      detail: 'Furthest behind its planned delivery schedule.',
    });
  }

  const topSat = maxBy(projects, (p) => p.satisfaction);
  if (topSat?.satisfaction != null) {
    out.push({
      icon: <Award size={22} />,
      stat: `${topSat.satisfaction.toFixed(1)}/10`,
      label: `${topSat.customer} — happiest client`,
      detail: 'Highest recorded client satisfaction score.',
    });
  }

  const byIndustry = new Map<string, number>();
  let total = 0;
  for (const p of projects) {
    const v = p.contractValueUsd ?? 0;
    byIndustry.set(p.industry, (byIndustry.get(p.industry) ?? 0) + v);
    total += v;
  }
  const top = [...byIndustry.entries()].sort((x, y) => y[1] - x[1])[0];
  if (top && total > 0) {
    out.push({
      icon: <PieChart size={22} />,
      stat: money(top[1]),
      label: `${top[0]} leads the mix`,
      detail: `${Math.round((top[1] / total) * 100)}% of total portfolio value.`,
    });
  }

  return out;
}

export function Insights({ projects }: { projects: Project[] }) {
  const insights = useMemo(() => buildInsights(projects), [projects]);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (i >= insights.length) setI(0);
  }, [insights.length, i]);

  useEffect(() => {
    if (paused || insights.length <= 1) return;
    const t = window.setInterval(() => setI((x) => (x + 1) % insights.length), 5000);
    return () => window.clearInterval(t);
  }, [paused, insights.length]);

  if (insights.length === 0) return null;
  const active = insights[Math.min(i, insights.length - 1)];

  return (
    <section
      className="ins"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      aria-label="Key insights"
    >
      <div className="ins-kicker">Key insights</div>
      <div className="ins-card" key={i}>
        <div className="ins-icon">{active.icon}</div>
        <div className="ins-body">
          <div className="ins-stat">{active.stat}</div>
          <div className="ins-label">{active.label}</div>
          <div className="ins-detail">{active.detail}</div>
        </div>
      </div>
      <div className="ins-dots" role="tablist">
        {insights.map((_, idx) => (
          <button
            key={idx}
            type="button"
            className={idx === i ? 'ins-dot ins-on' : 'ins-dot'}
            aria-label={`Insight ${idx + 1}`}
            aria-selected={idx === i}
            onClick={() => setI(idx)}
          />
        ))}
      </div>
    </section>
  );
}
