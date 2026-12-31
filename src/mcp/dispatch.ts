import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { DomainError } from '../domain/errors.js';
import type { AuditOutcome } from '../security/audit.js';
import { newRequestId, recordCall } from './audit.js';
import type { ToolContext } from './context.js';
import { failure, success } from './respond.js';
import type { ToolDefinition } from './tool.js';

/** Audit label for calls to a name that is not in the catalogue; the name itself is client input. */
const UNKNOWN_TOOL = 'unknown';

// One answer for "does not exist" and "not allowed for you", so that a client
// cannot probe which tools it is missing.
const notAvailable = (): CallToolResult =>
  failure('tool_not_available', 'this tool is not available to this client');

const jsonSchema = (schema: z.ZodObject, io: 'input' | 'output'): Tool['inputSchema'] =>
  z.toJSONSchema(schema, { target: 'draft-7', io }) as Tool['inputSchema'];

function describe(tool: ToolDefinition): Tool {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: jsonSchema(tool.input, 'input'),
    outputSchema: jsonSchema(tool.output, 'output'),
    annotations: tool.annotations,
    // Calls are answered at once; none of them runs as a long-lived task.
    execution: { taskSupport: 'forbidden' },
  };
}

/**
 * Serves `tools/list` and `tools/call` for one client, on the low-level
 * server that `McpServer` exposes for custom request handlers. Owning both
 * handlers is what makes the guarantees below hold for every call, not only
 * for the ones that reach a tool.
 *
 * Least privilege has two locks. Listing only shows the tools the client's
 * scopes allow; calling checks the scope again, so a hidden tool cannot be
 * reached by guessing its name. Every call ends in exactly one audit row,
 * including the ones rejected before any handler runs: an unknown tool, a
 * tool the client may not use, or invalid arguments.
 */
export function installTools(
  { server }: McpServer,
  context: ToolContext,
  catalogue: readonly ToolDefinition[],
): void {
  const visible = catalogue.filter((tool) => context.principal.scopes.has(tool.scope));

  server.registerCapabilities({ tools: {} });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: visible.map(describe) }));
  server.setRequestHandler(CallToolRequestSchema, (request) =>
    callTool(context, catalogue, request.params.name, request.params.arguments ?? {}),
  );
}

function callTool(
  context: ToolContext,
  catalogue: readonly ToolDefinition[],
  name: string,
  args: unknown,
): CallToolResult {
  const startedAt = context.wallClock.now();
  const requestId = newRequestId();
  const tool = catalogue.find((candidate) => candidate.name === name);

  let outcome: AuditOutcome;
  let result: CallToolResult;
  if (!tool) {
    outcome = 'error';
    result = notAvailable();
  } else if (!context.principal.scopes.has(tool.scope)) {
    outcome = 'denied';
    result = notAvailable();
  } else {
    ({ outcome, result } = run(context, tool, args));
  }

  const recorded = recordCall(context, {
    tool: tool?.name ?? UNKNOWN_TOOL,
    args,
    rules: { known: tool?.argNames ?? [], sensitive: tool?.sensitiveArgs ?? [] },
    outcome,
    startedAt,
    requestId,
  });
  return recorded ? result : failure('internal_error', 'unexpected error');
}

function run(
  context: ToolContext,
  tool: ToolDefinition,
  args: unknown,
): { outcome: AuditOutcome; result: CallToolResult } {
  try {
    const reply = tool.execute(context, args);
    return { outcome: reply.outcome, result: success(reply.payload) };
  } catch (error) {
    // Domain errors carry a stable code and a safe message; anything else is
    // reported to the operator and hidden from the client.
    if (error instanceof DomainError) {
      return { outcome: 'error', result: failure(error.code, error.message) };
    }
    context.onInternalError(tool.name, error);
    return { outcome: 'error', result: failure('internal_error', 'unexpected error') };
  }
}
