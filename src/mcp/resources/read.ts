import { ErrorCode, McpError, type ReadResourceResult } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import type { ToolContext } from '../context.js';
import { guard, RESOURCE_NOT_FOUND } from '../guard.js';

export const JSON_MIME_TYPE = 'application/json';

/** `guard` for list callbacks: a listing is part of the catalogue, so it is not audited. */
export function guardResource<Result>(
  context: ToolContext,
  source: string,
  body: () => Result,
): Result {
  return guard(context, source, body, { notFoundCode: RESOURCE_NOT_FOUND });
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

/**
 * Builds the payload, passes it through its view schema and wraps it as JSON
 * contents. A read returns fleet data, so it is audited like a tool call; a
 * missing entity is a missing resource.
 */
export function readJson<View extends z.ZodType>(
  context: ToolContext,
  name: string,
  uri: URL,
  view: View,
  body: () => z.input<View>,
): ReadResourceResult {
  return guard(
    context,
    uri.href,
    () => ({
      contents: [
        { uri: uri.href, mimeType: JSON_MIME_TYPE, text: JSON.stringify(view.parse(body())) },
      ],
    }),
    {
      notFoundCode: RESOURCE_NOT_FOUND,
      audit: { tool: `resource:${name}`, args: { uri: uri.href } },
    },
  );
}
