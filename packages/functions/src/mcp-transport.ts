/**
 * Minimal MCP streamable-HTTP transport for calling a published Fabric data
 * agent. Adapted from the Rayfin `fabric-data-agent` skill reference.
 *
 * The endpoint and token are passed in; nothing is hard-coded or logged here.
 * This client only READS from the data agent (it asks questions); it performs
 * no writes to any Fabric artifact.
 */

const PROTOCOL_VERSION = '2025-03-26';

type JsonRpcResponse = {
  id?: number;
  result?: unknown;
  error?: { code?: number; message?: string };
};

type McpResponse = {
  responseStatus: number;
  sessionId: string | null;
  body: JsonRpcResponse | null;
};

function parseJsonRpcResponse(text: string): JsonRpcResponse | null {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim());
  const payload = dataLines.at(-1) ?? trimmed;
  const parsed: unknown = JSON.parse(payload);
  return parsed && typeof parsed === 'object'
    ? (parsed as JsonRpcResponse)
    : null;
}

async function postMcpRequest(
  endpoint: string,
  token: string,
  payload: Record<string, unknown>,
  signal: AbortSignal,
  sessionId?: string,
): Promise<McpResponse> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'MCP-Protocol-Version': PROTOCOL_VERSION,
      ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
    },
    body: JSON.stringify(payload),
    signal,
  });

  const responseSessionId = response.headers.get('mcp-session-id');
  if (!response.ok) {
    return { responseStatus: response.status, sessionId: responseSessionId, body: null };
  }
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  const isJsonRpc =
    contentType.includes('application/json') ||
    contentType.includes('text/event-stream');
  const text = await response.text();
  return {
    responseStatus: response.status,
    sessionId: responseSessionId,
    body: isJsonRpc ? parseJsonRpcResponse(text) : null,
  };
}

function resultRecord(body: JsonRpcResponse | null): Record<string, unknown> {
  if (body?.error) {
    throw new Error(`Data agent error: ${body.error.message ?? 'unknown'}`);
  }
  const result = body?.result;
  return result && typeof result === 'object'
    ? (result as Record<string, unknown>)
    : {};
}

function extractText(result: Record<string, unknown>): string {
  const content = Array.isArray(result.content) ? result.content : [];
  const parts: string[] = [];
  for (const item of content) {
    if (item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string') {
      parts.push((item as { text: string }).text);
    }
  }
  return parts.join('\n').trim();
}

/**
 * Ask the published data agent a question and return its answer text.
 * Runs the MCP sequence: initialize -> initialized -> tools/list -> tools/call.
 */
export async function askDataAgent(
  endpoint: string,
  token: string,
  question: string,
): Promise<string> {
  const signal = AbortSignal.timeout(600_000);

  // 1. initialize
  const init = await postMcpRequest(
    endpoint,
    token,
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'project-insights-app', version: '1.0.0' },
      },
    },
    signal,
  );
  if (init.responseStatus === 401 || init.responseStatus === 403) {
    throw new Error('Not authorized to reach the data agent.');
  }
  if (init.responseStatus >= 400) {
    throw new Error(`Data agent initialize failed (HTTP ${init.responseStatus}).`);
  }
  const sessionId = init.sessionId ?? undefined;

  // 2. notifications/initialized
  await postMcpRequest(
    endpoint,
    token,
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    signal,
    sessionId,
  );

  // 3. tools/list -> discover the tool and its question argument
  const list = await postMcpRequest(
    endpoint,
    token,
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    signal,
    sessionId,
  );
  const tools = resultRecord(list.body).tools;
  const firstTool = Array.isArray(tools) && tools.length > 0 ? tools[0] : null;
  if (!firstTool || typeof firstTool !== 'object') {
    throw new Error('The data agent advertised no tools.');
  }
  const toolName = (firstTool as { name?: unknown }).name;
  if (typeof toolName !== 'string') {
    throw new Error('The data agent tool is missing a name.');
  }
  const schema = (firstTool as { inputSchema?: { properties?: Record<string, unknown> } }).inputSchema;
  const props = schema?.properties ?? {};
  const argName =
    ['userQuestion', 'question', 'query', 'input', 'prompt', 'message'].find(
      (k) => k in props,
    ) ?? Object.keys(props)[0] ?? 'userQuestion';

  // 4. tools/call
  const call = await postMcpRequest(
    endpoint,
    token,
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: toolName, arguments: { [argName]: question } },
    },
    signal,
    sessionId,
  );
  if (call.responseStatus >= 400) {
    throw new Error(`Data agent call failed (HTTP ${call.responseStatus}).`);
  }
  const text = extractText(resultRecord(call.body));
  return text.slice(0, 20_000);
}
