import {
  AudienceType,
  UserDataFunctions,
  type RayfinContext,
} from '@microsoft/fabric-user-data-functions';

import { askDataAgent } from './mcp-transport.js';

// This app does not use its own data model; it only calls the data agent.
type AppSchema = Record<string, never>;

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

// Published MCP endpoint for the ProjectKnowledgeMine data agent
// (workspace MicrosoftIQ-RFP-Data-Lake-Workspace). Read-only: the agent only
// queries the project data lake.
const DATA_AGENT_ENDPOINT =
  'https://api.fabric.microsoft.com/v1/mcp/workspaces/' +
  '98a9f9d7-8b4d-4ddf-b6ca-cec0708675fd/dataagents/' +
  '26a0ce87-6471-47fb-85ab-5ec895c7f007/agent';

const MAX_QUESTION_LENGTH = 2000;

const PORTFOLIO_QUESTION =
  'Return ONLY a JSON array (no prose, no markdown fences) of ALL past projects. ' +
  'Each object must have exactly these keys: ' +
  'id (string), name (string), customer (string), industry (string), ' +
  'contractValueUsd (number), costVariancePct (number), grossMarginPct (number), ' +
  'onTime (boolean), scheduleDelayDays (number), satisfaction (number 0-10). ' +
  'Include EVERY project in the portfolio; do NOT omit any project, even one ' +
  'whose metrics are incomplete. Use null for any value that is unknown. ' +
  'Output valid JSON only.';

const udf = new UserDataFunctions();

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function bool(v: unknown): boolean | null {
  return typeof v === 'boolean' ? v : null;
}

function parseProjects(text: string): Project[] {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('The agent did not return project data.');
  }
  const parsed: unknown = JSON.parse(text.slice(start, end + 1));
  if (!Array.isArray(parsed)) {
    throw new Error('The agent did not return a project list.');
  }
  return parsed
    .filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')
    .map((row) => ({
      id: str(row.id),
      name: str(row.name),
      customer: str(row.customer),
      industry: str(row.industry),
      contractValueUsd: num(row.contractValueUsd),
      costVariancePct: num(row.costVariancePct),
      grossMarginPct: num(row.grossMarginPct),
      onTime: bool(row.onTime),
      scheduleDelayDays: num(row.scheduleDelayDays),
      satisfaction: num(row.satisfaction),
    }))
    .filter((p) => p.id || p.name);
}

/**
 * Return the full project portfolio as structured rows, for dashboards/charts.
 * Backed by the data agent (read-only); the Fabric token is minted server-side.
 */
udf.func(
  'getPortfolio',
  async (
    ctx: RayfinContext<AppSchema, AudienceType.Fabric>,
  ): Promise<{ projects: Project[] }> => {
    const token: string = ctx.Tokens.Fabric;
    const text = await askDataAgent(DATA_AGENT_ENDPOINT, token, PORTFOLIO_QUESTION);
    return { projects: parseProjects(text) };
  },
  [],
);

/**
 * Ask the ProjectKnowledgeMine Fabric data agent a free-form question.
 */
udf.func(
  'askProjectAgent',
  async (
    question: string,
    ctx: RayfinContext<AppSchema, AudienceType.Fabric>,
  ): Promise<{ answer: string }> => {
    const trimmed = (question ?? '').trim();
    if (!trimmed) {
      throw new Error('Please enter a question.');
    }
    const token: string = ctx.Tokens.Fabric;
    const answer = await askDataAgent(
      DATA_AGENT_ENDPOINT,
      token,
      trimmed.slice(0, MAX_QUESTION_LENGTH),
    );
    return { answer: answer || 'The agent returned no content for that question.' };
  },
  [],
);
