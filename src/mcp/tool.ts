import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import { DomainError } from '../domain/errors.js';
import type { Scope } from '../security/scopes.js';
import type { ToolContext } from './context.js';

const MAX_REPORTED_ISSUES = 5;
const MAX_MESSAGE_LENGTH = 400;

/** Arguments that do not satisfy the tool's input schema. */
export class InvalidArgumentsError extends DomainError {
  readonly code = 'invalid_arguments';

  constructor(issues: readonly z.core.$ZodIssue[]) {
    const details = issues
      .slice(0, MAX_REPORTED_ISSUES)
      .map(
        (issue) =>
          `${issue.path.length > 0 ? issue.path.join('.') : 'arguments'}: ${issue.message}`,
      )
      .join('; ');
    super(`invalid arguments (${details})`.slice(0, MAX_MESSAGE_LENGTH));
  }
}

/** What a tool produced, and how the call is recorded in the audit log. */
export interface ToolReply<Payload> {
  outcome: 'ok' | 'confirmation_required';
  payload: Payload;
}

export const ok = <Payload>(payload: Payload): ToolReply<Payload> => ({ outcome: 'ok', payload });

export interface ToolSpec<Input extends z.ZodObject, Output extends z.ZodObject> {
  name: string;
  /** The one scope a client must hold to see and call this tool. */
  scope: Scope;
  title: string;
  description: string;
  input: Input;
  output: Output;
  annotations: ToolAnnotations;
  /** Arguments that carry free text or secrets: never written to the audit log. */
  sensitiveArgs?: readonly (keyof z.input<Input> & string)[];
  /** The handler: thin on purpose. Input is already validated; errors are thrown, typed. */
  run(context: ToolContext, args: z.output<Input>): ToolReply<z.input<Output>>;
}

/** A tool with its types erased, as the dispatcher handles it. */
export interface ToolDefinition {
  name: string;
  scope: Scope;
  title: string;
  description: string;
  input: z.ZodObject;
  output: z.ZodObject;
  annotations: ToolAnnotations;
  argNames: readonly string[];
  sensitiveArgs: readonly string[];
  /**
   * Validates the raw arguments, runs the handler and passes its payload
   * through the output schema, which also drops any field the schema does not
   * declare. Throws `InvalidArgumentsError`, a `DomainError` from the handler,
   * or anything unexpected.
   */
  execute(context: ToolContext, rawArgs: unknown): ToolReply<Record<string, unknown>>;
}

export function defineTool<Input extends z.ZodObject, Output extends z.ZodObject>(
  spec: ToolSpec<Input, Output>,
): ToolDefinition {
  return {
    name: spec.name,
    scope: spec.scope,
    title: spec.title,
    description: spec.description,
    input: spec.input,
    output: spec.output,
    annotations: spec.annotations,
    argNames: Object.keys(spec.input.shape),
    sensitiveArgs: spec.sensitiveArgs ?? [],
    execute(context, rawArgs) {
      const parsed = spec.input.safeParse(rawArgs);
      if (!parsed.success) throw new InvalidArgumentsError(parsed.error.issues);
      const reply = spec.run(context, parsed.data);
      return { outcome: reply.outcome, payload: spec.output.parse(reply.payload) };
    },
  };
}
