import { ErrorCode, McpError, type ReadResourceResult } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import { DomainError, DriverNotFoundError, TruckNotFoundError } from '../../domain/errors.js';
import type { ToolContext } from '../context.js';

export const JSON_MIME_TYPE = 'application/json';

/** "Resource not found" as defined by the MCP specification; the SDK has no constant for it. */
const RESOURCE_NOT_FOUND = -32002;

/**
 * Runs `body` for a list or read callback and reports failures as protocol
 * errors: resources have no `isError` result. Domain errors keep their stable
 * code in `data`; anything else goes to the operator and stays hidden.
 */
export function guard<Result>(context: ToolContext, source: string, body: () => Result): Result {
  // Milestone H3 adds the scope check before `body` and the audit entry after it.
  try {
    return body();
  } catch (error) {
    if (error instanceof McpError) throw error;
    if (error instanceof DomainError) {
      const notFound = error instanceof TruckNotFoundError || error instanceof DriverNotFoundError;
      throw new McpError(notFound ? RESOURCE_NOT_FOUND : ErrorCode.InvalidParams, error.message, {
        code: error.code,
      });
    }
    context.onInternalError(source, error);
    throw new McpError(ErrorCode.InternalError, 'unexpected error');
  }
}

/** Validates one URI variable with the same schema the equivalent tool uses for its input. */
export function parseVariable<Schema extends z.ZodType>(
  schema: Schema,
  value: string | string[] | undefined,
  what: string,
): z.output<Schema> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new McpError(ErrorCode.InvalidParams, `invalid ${what} in URI`);
  return parsed.data;
}

/** Builds the payload, passes it through its view schema and wraps it as JSON contents. */
export function readJson<View extends z.ZodType>(
  context: ToolContext,
  uri: URL,
  view: View,
  body: () => z.input<View>,
): ReadResourceResult {
  return guard(context, uri.href, () => ({
    contents: [
      { uri: uri.href, mimeType: JSON_MIME_TYPE, text: JSON.stringify(view.parse(body())) },
    ],
  }));
}
