import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { DomainError, DriverNotFoundError, TruckNotFoundError } from '../domain/errors.js';
import { newRequestId, recordCall } from './audit.js';
import type { ToolContext } from './context.js';

/** "Resource not found" as defined by the MCP specification; the SDK has no constant for it. */
export const RESOURCE_NOT_FOUND = -32002;

export interface GuardOptions {
  /** Protocol code for a domain "not found"; defaults to invalid params. */
  notFoundCode?: number;
  /**
   * Set for calls that read fleet data (a resource read, a prompt): they get
   * an audit row like a tool call. Listings and completions are not audited.
   */
  audit?: { tool: string; args: Record<string, unknown> };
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
  const startedAt = context.wallClock.now();
  const audit = (outcome: 'ok' | 'error'): boolean =>
    options.audit === undefined ||
    recordCall(context, {
      tool: options.audit.tool,
      args: options.audit.args,
      rules: { known: Object.keys(options.audit.args), sensitive: [] },
      outcome,
      startedAt,
      requestId: newRequestId(),
    });

  let result: Result;
  try {
    result = body();
  } catch (error) {
    audit('error');
    throw toProtocolError(context, source, error, options);
  }
  // Nothing is returned unrecorded.
  if (!audit('ok')) throw new McpError(ErrorCode.InternalError, 'unexpected error');
  return result;
}

function toProtocolError(
  context: ToolContext,
  source: string,
  error: unknown,
  options: GuardOptions,
): McpError {
  if (error instanceof McpError) return error;
  if (error instanceof DomainError) {
    const notFound = error instanceof TruckNotFoundError || error instanceof DriverNotFoundError;
    const code = notFound
      ? (options.notFoundCode ?? ErrorCode.InvalidParams)
      : ErrorCode.InvalidParams;
    return new McpError(code, error.message, { code: error.code });
  }
  context.onInternalError(source, error);
  return new McpError(ErrorCode.InternalError, 'unexpected error');
}
