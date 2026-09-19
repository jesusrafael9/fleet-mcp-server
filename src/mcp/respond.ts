import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import { DomainError } from '../domain/errors.js';
import type { ToolContext } from './context.js';

export const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function failure(code: string, message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify({ error: { code, message } }) }],
  };
}

/**
 * Runs the body of a tool and shapes its result. Input has already been
 * validated by the SDK against the tool's Zod schema.
 *
 * - The payload goes through the output schema, which also drops any field the
 *   schema does not declare.
 * - Domain errors become a stable code plus a safe message.
 * - Anything else is reported to the operator and hidden from the client.
 */
export function respond<Output extends z.ZodType>(
  context: ToolContext,
  tool: string,
  output: Output,
  body: () => z.input<Output>,
): CallToolResult {
  // Milestone H3 adds the scope check before `body` and the audit entry after it.
  try {
    const payload = output.parse(body()) as Record<string, unknown>;
    return {
      content: [{ type: 'text', text: JSON.stringify(payload) }],
      structuredContent: payload,
    };
  } catch (error) {
    if (error instanceof DomainError) return failure(error.code, error.message);
    context.onInternalError(tool, error);
    return failure('internal_error', 'unexpected error');
  }
}
