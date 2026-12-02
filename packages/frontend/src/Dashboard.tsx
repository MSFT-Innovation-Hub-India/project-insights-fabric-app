import { useMemo, useState } from 'react';

import { KpiCard, VegaVisual, useCssTheme } from '@microsoft/fabric-visuals';
import type { VisualizationSpec } from '@microsoft/fabric-visuals';
import { DataGrid } from '@microsoft/fabric-datagrid';
import type { ColumnDef, DataTable } from '@microsoft/fabric-visuals-core';

import { Insights } from './Insights';
import { useSemanticModelQuery } from './hooks/use-semantic-model-query';
import { PORTFOLIO_DAX, parsePortfolio, type Project } from './queries/portfolio';
import './Dashboard.css';

const SCHEMA = 'https://vega.github.io/schema/vega-lite/v6.json';

// ---- small label formatters (for in-cell text that is not a DataTable column) ----
const pctText = (v: number | null, sign = false) =>
  v == null ? '—' : `${sign && v > 0 ? '+' : ''}${v.toFixed(1)}%`;
const numText = (v: number | null, d = 1) => (v == null ? '—' : v.toFixed(d));

const isIncomplete = (p: Project) =>
  p.costVariancePct == null || p.grossMarginPct == null || p.satisfaction == null || p.onTime == null;
const avg = (xs: (number | null)[]) => {
  const vals = xs.filter((x): x is number => x != null);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
};
const norm = (v: number | null, min: number, max: number): number | null =>
  v == null ? null : max === min ? 0.5 : (v - min) / (max - min);
const extent = (xs: number[]): [number, number] =>
  xs.length ? [Math.min(...xs), Math.max(...xs)] : [0, 1];

// ---------- static Vega-Lite specs (theme + formats come from the DataTable) ----------
const donutSpec: VisualizationSpec = {
  $schema: SCHEMA,
  mark: { type: 'arc', innerRadius: 62 },
  encoding: {
    theta: { field: 'value', type: 'quantitative' },
    color: { field: 'industry', type: 'nominal', legend: null },
    tooltip: [
      { field: 'industry', type: 'nominal' },
      { field: 'value', type: 'quantitative' },
    ],
  },
};

const barSpec: VisualizationSpec = {
  $schema: SCHEMA,
  encoding: {
    y: { field: 'customer', type: 'nominal', sort: '-x', axis: { title: null } },
    x: { field: 'value', type: 'quantitative', axis: { title: null } },
  },
  layer: [
    { mark: 'bar' },
    {
      mark: { type: 'text', style: 'labelHorizontal' },
      encoding: { text: { field: 'value', type: 'quantitative' } },
    },
  ],
};

const scatterSpec: VisualizationSpec = {
  $schema: SCHEMA,
  mark: 'circle',
  encoding: {
    x: { field: 'margin', type: 'quantitative', scale: { domainMin: 0 }, axis: { title: 'Gross margin %' } },
    y: { field: 'satisfaction', type: 'quantitative', scale: { domain: [7, 10] }, axis: { title: 'Satisfaction' } },
    size: { field: 'value', type: 'quantitative', legend: null },
    color: {
      field: 'status',
      type: 'nominal',
      scale: { domain: ['On time', 'Delayed', 'N/A'], range: ['#2f9e73', '#c2603a', '#8a9aa6'] },
      legend: { title: null },
    },
    tooltip: [
      { field: 'customer', type: 'nominal' },
      { field: 'margin', type: 'quantitative' },
      { field: 'satisfaction', type: 'quantitative' },
      { field: 'value', type: 'quantitative' },
      { field: 'status', type: 'nominal' },
    ],
  },
};

type Row = (string | number | boolean | null)[];

export function Dashboard({ onAsk }: { onAsk?: () => void }) {
  const theme = useCssTheme();
  const { data, isLoading, error, refetch } = useSemanticModelQuery({
    connection: 'projectmodel',
    query: PORTFOLIO_DAX,
  });
  const [industry, setIndustry] = useState<string>('all');
  const [includeIncomplete, setIncludeIncomplete] = useState<boolean>(true);

  const projects = useMemo<Project[] | null>(() => {
    if (!data || data.status !== 'success') return null;
    return parsePortfolio(data.table);
  }, [data]);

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
      onTimeFrac: known.length ? onTime / known.length : null,
      onTime,
      delayed: known.length - onTime,
    };
  }, [filtered]);

  // heatmap y-axis follows contract-value order (highest first)
  const heatSpec = useMemo<VisualizationSpec>(() => {
    const order = [...filtered]
      .sort((a, b) => (b.contractValueUsd ?? 0) - (a.contractValueUsd ?? 0))
      .map((p) => p.customer);
    return {
      $schema: SCHEMA,
      encoding: {
        x: { field: 'metric', type: 'nominal', sort: ['Margin', 'Cost control', 'Satisfaction', 'On-time'], axis: { title: null, orient: 'top', labelAngle: 0 } },
        y: { field: 'customer', type: 'nominal', sort: order, axis: { title: null } },
      },
      layer: [
        {
          mark: { type: 'rect', cornerRadius: 4 },
          encoding: {
            color: { field: 'score', type: 'quantitative', scale: { scheme: 'redyellowgreen', domain: [0, 1] }, legend: null },
          },
        },
        {
          mark: { type: 'text', fontWeight: 'bold', fontSize: 11 },
          encoding: {
            text: { field: 'label', type: 'nominal' },
            // Literal per-cell text color for legibility: grey on empty cells,
            // dark ink on the bright yellow-green mid-range, white elsewhere.
            // (Driven by a condition on `score` rather than a `scale: null`
            // color field, which crashes vega-lite 6's data assembler.)
            color: {
              condition: [
                { test: 'datum.score == null', value: '#9aa4ac' },
                { test: 'datum.score > 0.35 && datum.score < 0.72', value: '#3a3320' },
              ],
              value: '#ffffff',
            },
          },
        },
      ],
    };
  }, [filtered]);

  if (error) {
    return (
      <div className="d-state d-error">
        <p>Couldn’t load the portfolio from the semantic model: {error.message}</p>
        <div className="d-state-actions">
          <button className="pi-chip" onClick={() => void refetch()} type="button">
            Retry
          </button>
          {onAsk && (
            <button className="pi-chip" onClick={onAsk} type="button">
              Try the Ask tab instead
            </button>
          )}
        </div>
      </div>
    );
  }
  if (!projects || isLoading) {
    return (
      <div className="d-state">
        <span className="pi-typing">
          <span></span>
          <span></span>
          <span></span>
        </span>
        <p>Querying the ProjectInsights semantic model…</p>
      </div>
    );
  }

  const byValue = [...filtered].sort((a, b) => (b.contractValueUsd ?? 0) - (a.contractValueUsd ?? 0));

  // ---- derive DataTables for each visual ----
  const industryValue = new Map<string, number>();
  for (const p of filtered)
    industryValue.set(p.industry, (industryValue.get(p.industry) ?? 0) + (p.contractValueUsd ?? 0));
  const donutTable: DataTable = {
    columns: [
      { name: 'industry', displayName: 'Industry' },
      { name: 'value', displayName: 'Portfolio value', format: '$#,0' },
    ] as ColumnDef[],
    rows: [...industryValue.entries()].sort((a, b) => b[1] - a[1]) as Row[],
  };

  const barTable: DataTable = {
    columns: [
      { name: 'customer', displayName: 'Customer' },
      { name: 'value', displayName: 'Contract value', format: '$#,0' },
    ] as ColumnDef[],
    rows: byValue.map((p) => [p.customer, p.contractValueUsd]) as Row[],
  };

  const scatterTable: DataTable = {
    columns: [
      { name: 'customer', displayName: 'Customer' },
      { name: 'margin', displayName: 'Gross margin', format: '0.0"%"' },
      { name: 'satisfaction', displayName: 'Satisfaction', format: '0.0' },
      { name: 'value', displayName: 'Contract value', format: '$#,0' },
      { name: 'status', displayName: 'Delivery' },
    ] as ColumnDef[],
    rows: filtered
      .filter((p) => p.grossMarginPct != null && p.satisfaction != null)
      .map((p) => [
        p.customer,
        p.grossMarginPct,
        p.satisfaction,
        p.contractValueUsd ?? 0,
        p.onTime === true ? 'On time' : p.onTime === false ? 'Delayed' : 'N/A',
      ]) as Row[],
  };

  // heatmap long-format rows, normalized per metric
  const mM = extent(filtered.map((p) => p.grossMarginPct).filter((v): v is number => v != null));
  const mC = extent(
    filtered.map((p) => (p.costVariancePct == null ? null : -p.costVariancePct)).filter((v): v is number => v != null),
  );
  const mS = extent(filtered.map((p) => p.satisfaction).filter((v): v is number => v != null));
  const heatRows: Row[] = [];
  for (const p of byValue) {
    const cells: { metric: string; score: number | null; label: string }[] = [
      { metric: 'Margin', score: norm(p.grossMarginPct, mM[0], mM[1]), label: pctText(p.grossMarginPct) },
      {
        metric: 'Cost control',
        score: norm(p.costVariancePct == null ? null : -p.costVariancePct, mC[0], mC[1]),
        label: pctText(p.costVariancePct, true),
      },
      { metric: 'Satisfaction', score: norm(p.satisfaction, mS[0], mS[1]), label: numText(p.satisfaction) },
      {
        metric: 'On-time',
        score: p.onTime == null ? null : p.onTime ? 1 : 0,
        label: p.onTime == null ? '—' : p.onTime ? 'Yes' : 'No',
      },
    ];
    for (const c of cells) heatRows.push([p.customer, c.metric, c.score, c.label]);
  }
  const heatTable: DataTable = {
    columns: [
      { name: 'customer', displayName: 'Customer' },
      { name: 'metric', displayName: 'Metric' },
      { name: 'score', displayName: 'Score' },
      { name: 'label', displayName: 'Value' },
    ] as ColumnDef[],
    rows: heatRows,
  };

  const gridTable: DataTable = {
    columns: [
      { name: 'project', displayName: 'Project' },
      { name: 'customer', displayName: 'Customer' },
      { name: 'industry', displayName: 'Industry' },
      { name: 'value', displayName: 'Value', format: '$#,0' },
      { name: 'costVar', displayName: 'Cost var.', format: '+0.0"%";-0.0"%";0.0"%"' },
      { name: 'margin', displayName: 'Margin', format: '0.0"%"' },
      { name: 'onTime', displayName: 'On time' },
      { name: 'satisfaction', displayName: 'Satisfaction', format: '0.0' },
    ] as ColumnDef[],
    rows: byValue.map((p) => [
      p.name,
      p.customer,
      p.industry,
      p.contractValueUsd,
      p.costVariancePct,
      p.grossMarginPct,
      p.onTime == null ? '—' : p.onTime ? 'On time' : 'Delayed',
      p.satisfaction,
    ]) as Row[],
  };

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
            <input
              type="checkbox"
              checked={includeIncomplete}
              onChange={(e) => setIncludeIncomplete(e.target.checked)}
            />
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
            <div className="d-kpis d-anim">
              <KpiCard
                theme={theme}
                header={{ title: 'Projects' }}
                callout={{ metric: { value: stats.count, format: '#,0' } }}
              />
              <KpiCard
                theme={theme}
                header={{ title: 'Portfolio value' }}
                callout={{ metric: { value: stats.totalValue, format: '$#,0', displayUnits: 'compact' } }}
              />
              <KpiCard
                theme={theme}
                header={{ title: 'Avg gross margin' }}
                callout={{ metric: { value: stats.avgMargin, format: '0.0"%"' } }}
              />
              <KpiCard
                theme={theme}
                header={{ title: 'On-time delivery', subtitle: `${stats.onTime} on time · ${stats.delayed} delayed` }}
                callout={{ metric: { value: stats.onTimeFrac, format: '0%' } }}
              />
              <KpiCard
                theme={theme}
                header={{ title: 'Avg satisfaction', subtitle: 'out of 10' }}
                callout={{ metric: { value: stats.avgSat, format: '0.0' } }}
              />
            </div>

            <div className="d-anim">
              <Insights projects={filtered} />
            </div>

            <div className="d-grid2 d-anim">
              <VegaVisual
                spec={donutSpec}
                data={donutTable}
                theme={theme}
                header={{ title: 'Portfolio value by industry' }}
                containerRootClassName="d-vis"
              />
              <VegaVisual
                spec={scatterSpec}
                data={scatterTable}
                theme={theme}
                header={{ title: 'Margin vs satisfaction', subtitle: 'bubble = contract value' }}
                containerRootClassName="d-vis"
              />
            </div>

            <VegaVisual
              spec={heatSpec}
              data={heatTable}
              theme={theme}
              header={{ title: 'Performance heatmap', subtitle: 'green = stronger, red = weaker (per metric)' }}
              containerRootClassName="d-vis-tall d-anim"
            />

            <VegaVisual
              spec={barSpec}
              data={barTable}
              theme={theme}
              header={{ title: 'Contract value by project' }}
              containerRootClassName="d-vis-tall d-anim"
            />

            <div className="d-grid-h d-anim">
              <DataGrid data={gridTable} theme={theme} header={{ title: 'All projects' }} />
            </div>

            <p className="pi-hint">
              Live from the <strong>ProjectInsights semantic model</strong> (Direct Lake over the project data lake),
              rendered with Fabric Apps visual components. Read-only — no data is modified.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
