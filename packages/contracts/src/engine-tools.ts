// The tools an app's runner can run on a stored document, for jobs-worker and MCP
// tool_search / tool_call (PW-107, PW-108).
//
// In Pagewell this file held PdfCraft's generated catalog (216 tools). In Fruit.work each
// app's catalog comes from its manifest through the app registry (FC3), and the MCP gateway
// reads it from there (FC5). Until then core ships no catalog of its own: the list is empty,
// tool_search finds nothing and tool_call refuses every name. fruit-pdf's catalog lives in
// fruit-pdf (containers/pdf-runner/engine-tools.json).

export interface EngineTool {
  name: string;
  readOnly: boolean;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const ENGINE_TOOLS: EngineTool[] = [];
