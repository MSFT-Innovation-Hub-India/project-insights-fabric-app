import { useEffect, useMemo, useState } from 'react';

import { Donut, Gauge, Heatmap, PALETTE, Scatter, type Bubble } from './Charts';
import { Insights } from './Insights';
import { getRayfinClient } from './lib/rayfin-client';
import './Dashboard.css';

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

const money = (v: number | null) =>
  v == null ? '—' : `$${(v / 1_000_000).toFixed(v >= 1e8 ? 0 : 1)}M`;
const pct = (v: number | null, sign = false) =>
  v == null ? '—' : `${sign && v > 0 ? '+' : ''}${v.toFixed(1)}%`;
const num = (v: number | null, d = 1) => (v == null ? '—' : v.toFixed(d));
const avg = (xs: (number | null)[]) => {
  const vals = xs.filter((x): x is number => x != null);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
};
const isIncomplete = (p: Project) =>
  p.costVariancePct == null || p.grossMarginPct == null || p.satisfaction == null || p.onTime == null;

function norm(v: number | null, min: number, max: number): number | null {
  if (v == null) return null;
  return max === min ? 0.5 : (v - min) / (max - min);
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="d-kpi">
      <div className="d-kpi-value">{value}</div>
      <div className="d-kpi-label">{label}</div>
      {sub && <div className="d-kpi-sub">{sub}</div>}
    </div>
  );
}

export function Dashboard({ onAsk }: { onAsk?: () => void }) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [industry, setIndustry] = useState<string>('all');
  const [includeIncomplete, setIncludeIncomplete] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const client = await getRayfinClient();
        const result = await client.functions.getPortfolio.invoke(undefined, { timeoutMs: 240_000 });
        if (active) setProjects(result.projects);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Could not load the portfolio.');
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const industries = useMemo(
    () => (projects ? [...new Set(projects.map((p) => p.industry))].sort() : []),
    [projects],
  );
  const incompleteCount = useMemo(
    () => (projects ? projects.filter(isIncomplete).length : 0),
    [projects],
  );
  const filtered = useMemo(() => {
    if (!projects) return [];
    return projects.filter(
      (p) =>
        (industry === 'all' || p.industry === industry) && (includeIncomplete || !isIncomplete(p)),
    );
  }, [projects, industry, includeIncomplete]);

  const stats = useMemo(() => {
    const totalValue = filtered.reduce((a, p) => a + (p.contractValueUsd ?? 0), 0);
    const known = filtered.filter((p) => p.onTime != null);
    const onTime = known.filter((p) => p.onTime === true).length;
    return {
      count: filtered.length,
      totalValue,
      avgMargin: avg(filtered.map((p) => p.grossMarginPct)),
      avgSat: avg(filtered.map((p) => p.satisfaction)),
      onTimeRate: known.length ? (onTime / known.length) * 100 : 0,
      onTime,
      delayed: known.length - onTime,
    };
  }, [filtered]);

  if (error) {
    return (
      <div className="d-state d-error">
        <p>Couldn’t load the portfolio: {error}</p>
        {onAsk && (
          <button className="pi-chip" onClick={onAsk} type="button">
            Try the Ask tab instead
          </button>
        )}
      </div>
    );
  }
  if (!projects) {
    return (
      <div className="d-state">
        <span className="pi-typing">
          <span></span>
          <span></span>
          <span></span>
        </span>
        <p>Loading the project portfolio from the data lake…</p>
      </div>
    );
  }

  const byValue = [...filtered].sort((a, b) => (b.contractValueUsd ?? 0) - (a.contractValueUsd ?? 0));
  const maxValue = Math.max(...filtered.map((p) => p.contractValueUsd ?? 0), 1);
  const maxVar = Math.max(...filtered.map((p) => Math.abs(p.costVariancePct ?? 0)), 1);

  // Donut — portfolio value by industry
  const industryValue = new Map<string, number>();
  for (const p of filtered) industryValue.set(p.industry, (industryValue.get(p.industry) ?? 0) + (p.contractValueUsd ?? 0));
  const donut = [...industryValue.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, value], i) => ({ label, value, color: PALETTE[i % PALETTE.length] }));

  // Scatter — margin vs satisfaction, size = contract value
  const scatterPts: Bubble[] = filtered
    .filter((p) => p.grossMarginPct != null && p.satisfaction != null)
    .map((p) => ({
      x: p.grossMarginPct as number,
      y: p.satisfaction as number,
      size: p.contractValueUsd ?? 1,
      color: p.onTime === true ? '#2f9e73' : p.onTime === false ? '#c2603a' : '#8a9aa6',
      label: p.customer,
      tip: `${p.customer} — margin ${pct(p.grossMarginPct)}, satisfaction ${num(p.satisfaction)}, ${money(p.contractValueUsd)}, ${p.onTime === true ? 'on time' : p.onTime === false ? 'delayed' : 'n/a'}`,
    }));
  const maxMargin = Math.max(...scatterPts.map((p) => p.x), 25);

  // Heatmap — performance (higher = better, per column)
  const marginVals = filtered.map((p) => p.grossMarginPct);
  const costScore = filtered.map((p) => (p.costVariancePct == null ? null : -p.costVariancePct));
  const satVals = filtered.map((p) => p.satisfaction);
  const mM = [Math.min(...marginVals.filter((v): v is number => v != null)), Math.max(...marginVals.filter((v): v is number => v != null))];
  const mC = [Math.min(...costScore.filter((v): v is number => v != null)), Math.max(...costScore.filter((v): v is number => v != null))];
  const mS = [Math.min(...satVals.filter((v): v is number => v != null)), Math.max(...satVals.filter((v): v is number => v != null))];
  const heatRows = byValue.map((p) => p.customer);
  const heatCols = ['Margin', 'Cost control', 'Satisfaction', 'On-time'];
  const heatCells = byValue.map((p) => [
    { t: norm(p.grossMarginPct, mM[0], mM[1]), text: pct(p.grossMarginPct) },
    { t: norm(p.costVariancePct == null ? null : -p.costVariancePct, mC[0], mC[1]), text: pct(p.costVariancePct, true) },
    { t: norm(p.satisfaction, mS[0], mS[1]), text: num(p.satisfaction) },
    { t: p.onTime == null ? null : p.onTime ? 1 : 0, text: p.onTime == null ? '—' : p.onTime ? 'Yes' : 'No' },
  ]);

  return (
    <div className="d-scroll">
      <div className="d-wrap">
        <div className="d-filters d-anim">
          <label className="d-filter">
            <span>Industry</span>
            <select value={industry} onChange={(e) => setIndustry(e.target.value)}>
              <option value="all">All industries</option>
              {industries.map((ind) => (
                <option key={ind} value={ind}>
                  {ind}
                </option>
              ))}
            </select>
          </label>
          <label className="d-toggle" title="Projects missing cost, margin, on-time or satisfaction">
            <input type="checkbox" checked={includeIncomplete} onChange={(e) => setIncludeIncomplete(e.target.checked)} />
            <span>
              Include incomplete projects
              {incompleteCount > 0 && <em className="d-count"> ({incompleteCount})</em>}
            </span>
          </label>
          <span className="d-showing">
            Showing {filtered.length} of {projects.length}
          </span>
        </div>

        {filtered.length === 0 ? (
          <div className="d-state">
            <p>No projects match the current filter.</p>
          </div>
        ) : (
          <>
            <div className="d-top d-anim">
              <div className="d-kpis">
                <Kpi label="Projects" value={String(stats.count)} />
                <Kpi label="Portfolio value" value={money(stats.totalValue)} />
                <Kpi label="Avg gross margin" value={pct(stats.avgMargin)} />
                <Kpi label="Avg satisfaction" value={`${num(stats.avgSat)} / 10`} />
              </div>
              <section className="d-panel d-gauge-panel">
                <Gauge
                  value={stats.onTimeRate}
                  label="On-time delivery"
                  sub={`${stats.onTime} on time · ${stats.delayed} delayed`}
                />
              </section>
            </div>

            <div className="d-anim">
              <Insights projects={filtered} />
            </div>

            <div className="d-grid d-anim">
              <section className="d-panel">
                <h3 className="d-panel-title">Portfolio value by industry</h3>
                <Donut data={donut} centerTop={money(stats.totalValue)} centerBottom="total value" />
              </section>
              <section className="d-panel">
                <h3 className="d-panel-title">
                  Margin vs satisfaction <span className="d-sub">(bubble = contract value)</span>
                </h3>
                <Scatter
                  points={scatterPts}
                  xMin={0}
                  xMax={Math.ceil(maxMargin / 5) * 5}
                  yMin={7}
                  yMax={10}
                  xLabel="Gross margin %"
                  yLabel="Satisfaction"
                />
                <div className="d-scatter-legend">
                  <span><i style={{ background: '#2f9e73' }} /> On time</span>
                  <span><i style={{ background: '#c2603a' }} /> Delayed</span>
                  <span><i style={{ background: '#8a9aa6' }} /> N/A</span>
                </div>
              </section>
            </div>

            <section className="d-panel d-anim">
              <h3 className="d-panel-title">
                Performance heatmap <span className="d-sub">(green = stronger, red = weaker, per column)</span>
              </h3>
              <Heatmap rows={heatRows} cols={heatCols} cells={heatCells} />
            </section>

            <div className="d-grid d-anim">
              <section className="d-panel">
                <h3 className="d-panel-title">Contract value by project</h3>
                <div className="d-bars">
                  {byValue.map((p) => (
                    <div className="d-bar-row" key={p.id}>
                      <span className="d-bar-label" title={p.name}>
                        {p.customer}
                      </span>
                      <span className="d-bar-track">
                        <span
                          className="d-bar-fill"
                          style={{
                            width: `${Math.max(2, ((p.contractValueUsd ?? 0) / maxValue) * 100)}%`,
                            background: 'linear-gradient(90deg,#0f7a6b,#3bb9a3)',
                          }}
                        />
                      </span>
                      <span className="d-bar-value">{money(p.contractValueUsd)}</span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="d-panel">
                <h3 className="d-panel-title">
                  Cost variance vs budget <span className="d-sub">(left = under, right = over)</span>
                </h3>
                <div className="d-div">
                  {byValue.map((p) => {
                    const v = p.costVariancePct;
                    const half = v == null ? 0 : (Math.abs(v) / maxVar) * 48;
                    return (
                      <div className="d-div-row" key={p.id}>
                        <span className="d-bar-label" title={p.name}>
                          {p.customer}
                        </span>
                        <span className="d-div-track">
                          <span className="d-div-center" />
                          {v != null && (
                            <span
                              className="d-div-fill"
                              style={{
                                left: v < 0 ? `${50 - half}%` : '50%',
                                width: `${half}%`,
                                background: v < 0 ? '#2f9e73' : '#c2603a',
                              }}
                            />
                          )}
                        </span>
                        <span className="d-bar-value">{pct(v, true)}</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>

            <section className="d-panel d-anim">
              <h3 className="d-panel-title">All projects</h3>
              <div className="d-table-wrap">
                <table className="d-table">
                  <thead>
                    <tr>
                      <th>Project</th>
                      <th>Customer</th>
                      <th>Industry</th>
                      <th className="d-r">Value</th>
                      <th className="d-r">Cost var.</th>
                      <th className="d-r">Margin</th>
                      <th className="d-c">On time</th>
                      <th className="d-r">Sat.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byValue.map((p) => (
                      <tr key={p.id} className={isIncomplete(p) ? 'd-incomplete' : undefined}>
                        <td className="d-strong">
                          {p.name}
                          {isIncomplete(p) && <span className="d-tag">partial</span>}
                        </td>
                        <td>{p.customer}</td>
                        <td className="d-muted">{p.industry}</td>
                        <td className="d-r">{money(p.contractValueUsd)}</td>
                        <td className="d-r" style={{ color: (p.costVariancePct ?? 0) > 0 ? '#c2603a' : '#2f9e73' }}>
                          {pct(p.costVariancePct, true)}
                        </td>
                        <td className="d-r">{pct(p.grossMarginPct)}</td>
                        <td className="d-c">
                          {p.onTime == null ? (
                            <span className="d-muted">—</span>
                          ) : p.onTime ? (
                            <span className="d-pill d-ok">On time</span>
                          ) : (
                            <span className="d-pill d-late">Delayed</span>
                          )}
                        </td>
                        <td className="d-r">{num(p.satisfaction, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <p className="pi-hint">
              Live from the ProjectKnowledgeMine data agent over the project data lake. Read-only — no data is modified.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
