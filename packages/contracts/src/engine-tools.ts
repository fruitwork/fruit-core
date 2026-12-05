// The tools an app's runner can run on a stored document, for jobs-worker and MCP
// tool_search / tool_call (PW-107, PW-108).
//
// Deprecated (FC5): kept only so 0.1–0.3 imports still resolve. In Pagewell this file held
// PdfCraft's generated catalog (216 tools). In Fruit.work each app uploads its own catalog to the
// registry (@fruit/contracts/tools, PUT /v1/admin/apps/{id}/catalog) and the MCP gateway reads it
// from there; core ships none of its own, so this list stays empty. fruit-pdf's catalog is built
// from its runner's allowlist (containers/pdf-runner/engine-tools.json).

export interface EngineTool {
  name: string;
  readOnly: boolean;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const ENGINE_TOOLS: EngineTool[] = [];
