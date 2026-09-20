import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { DomainError, DriverNotFoundError, TruckNotFoundError } from '../domain/errors.js';
import type { ToolContext } from './context.js';

/** "Resource not found" as defined by the MCP specification; the SDK has no constant for it. */
export const RESOURCE_NOT_FOUND = -32002;

export interface GuardOptions {
  /** Protocol code for a domain "not found"; defaults to invalid params. */
  notFoundCode?: number;
}

/**
 * Runs `body` for a resource or prompt callback and reports failures as
 * protocol errors, since neither has an `isError` result like tools do.
 * Domain errors keep their stable code in `data`; anything else goes to the
 * operator and stays hidden from the client.
 */
export function guard<Result>(
  context: ToolContext,
  source: string,
  body: () => Result,
  options: GuardOptions = {},
): Result {
  // Milestone H3 adds the scope check before `body` and the audit entry after it.
  try {
    return body();
  } catch (error) {
    if (error instanceof McpError) throw error;
    if (error instanceof DomainError) {
      const notFound = error instanceof TruckNotFoundError || error instanceof DriverNotFoundError;
      const code = notFound
        ? (options.notFoundCode ?? ErrorCode.InvalidParams)
        : ErrorCode.InvalidParams;
      throw new McpError(code, error.message, { code: error.code });
    }
    context.onInternalError(source, error);
    throw new McpError(ErrorCode.InternalError, 'unexpected error');
  }
}
