// Portfolio query for the Overview dashboard.
//
// One project-grain DAX query over the ProjectInsights semantic model (Direct
// Lake). The relationships we defined on the model let a single
// SUMMARIZECOLUMNS pull customer/industry (dim_customers) alongside financial
// measures (fact_project_financials) and schedule slip (fact_project_milestones),
// grouped per project. Every visual on the page is derived from these rows, so
// the dashboard makes exactly one deterministic round-trip to the model.

export const PORTFOLIO_DAX = `
EVALUATE
SUMMARIZECOLUMNS(
    dim_projects[project_id],
    dim_projects[project_name],
    dim_customers[customer_name],
    dim_customers[industry],
    dim_projects[on_time],
    "ContractValue", SUM(fact_project_financials[contracted_value_usd]),
    "CostVariancePct", AVERAGE(fact_project_financials[cost_variance_pct]),
    "GrossMarginPct", AVERAGE(fact_project_financials[final_gross_margin_pct]),
    "Satisfaction", AVERAGE(dim_projects[client_satisfaction_score]),
    "ScheduleSlipWeeks", MAX(fact_project_milestones[schedule_variance_weeks])
)
ORDER BY [ContractValue] DESC
`.trim();

export type Project = {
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

/** The minimal shape of a successful semantic-model query table. */
type RawTable = {
  columns: ReadonlyArray<{ name: string }>;
  rows: ReadonlyArray<ReadonlyArray<unknown>>;
};

const toNum = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
const toStr = (v: unknown): string => (v == null ? '' : String(v));
const toBool = (v: unknown): boolean | null => {
  if (v == null || v === '') return null;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const s = String(v).toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  return null;
};

/** Maps the raw DAX result (keyed by exact column names) into typed rows. */
export function parsePortfolio(table: RawTable): Project[] {
  const idx = new Map(table.columns.map((c, i) => [c.name, i]));
  const g = (row: ReadonlyArray<unknown>, name: string): unknown => {
    const i = idx.get(name);
    return i == null ? undefined : row[i];
  };
  return table.rows.map((row) => {
    const weeks = toNum(g(row, '[ScheduleSlipWeeks]'));
    return {
      id: toStr(g(row, 'dim_projects[project_id]')),
      name: toStr(g(row, 'dim_projects[project_name]')),
      customer: toStr(g(row, 'dim_customers[customer_name]')),
      industry: toStr(g(row, 'dim_customers[industry]')),
      contractValueUsd: toNum(g(row, '[ContractValue]')),
      costVariancePct: toNum(g(row, '[CostVariancePct]')),
      grossMarginPct: toNum(g(row, '[GrossMarginPct]')),
      onTime: toBool(g(row, 'dim_projects[on_time]')),
      satisfaction: toNum(g(row, '[Satisfaction]')),
      scheduleDelayDays: weeks == null ? null : Math.round(weeks * 7),
    };
  });
}
