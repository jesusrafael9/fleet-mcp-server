import { z } from 'zod';
import {
  completeConfirmation,
  CONFIRMATION_TTL_MS,
  issueConfirmation,
  redeemConfirmation,
} from '../security/confirmation.js';
import { hashArgs } from '../security/hashing.js';
import type { ToolContext } from './context.js';
import { timestampOut } from './schemas.js';
import { ok, type ToolReply } from './tool.js';

/** Annotations for the tools that change data. */
export const WRITES = {
  readOnlyHint: false,
  // Calling again with the same token replays the stored result; it never acts twice.
  idempotentHint: true,
  openWorldHint: false,
} as const;

/**
 * Output fields every tool with an effect shares. One flat object for both
 * steps, told apart by `status`, so the published schema stays a plain object
 * that every MCP client can read.
 */
export const confirmationFields = {
  status: z.enum(['confirmation_required', 'executed']),
  summary: z.string().max(500).describe('What will change, or what changed, in ids and dates'),
  confirmation_token: z
    .string()
    .max(100)
    .optional()
    .describe('Only while status is confirmation_required. Single use, bound to these arguments'),
  expires_at: timestampOut
    .optional()
    .describe('Real (not simulated) time at which the confirmation_token stops working'),
  expires_in_seconds: z.number().int().optional(),
};

interface ConfirmationPayload {
  status: 'confirmation_required' | 'executed';
  summary: string;
  confirmation_token?: string;
  expires_at?: string;
  expires_in_seconds?: number;
}

export interface TwoStepCall<Details> {
  context: ToolContext;
  tool: string;
  /** The validated arguments of this call, with or without `confirmation_token`. */
  args: { confirmation_token?: string | undefined };
  /** Parses a stored result back into the tool's payload. */
  stored: z.ZodType<Details & ConfirmationPayload>;
  /** Step one: check every rule and describe the change. Must not change anything. */
  propose(): { summary: string; details: Details };
  /** Step two: check the rules again against the current state, then make the change. */
  execute(): { summary: string; details: Details };
}

/**
 * Two-step confirmation for a tool with an effect.
 *
 * Without a token nothing happens: the call is validated, the change is
 * described and a single-use token is returned, bound to this client, this
 * tool and these exact arguments, valid for five minutes. With the token, the
 * change is made once; the token is spent in the same transaction as the
 * change, and repeating the call returns the stored result of the first time.
 */
export function twoStep<Details extends object>(
  call: TwoStepCall<Details>,
): ToolReply<Details & ConfirmationPayload> {
  const { context, tool, args } = call;
  const binding = { actor: context.principal.actor, tool, argsHash: hashArgs(args) };

  if (args.confirmation_token === undefined) {
    const { summary, details } = call.propose();
    const issued = issueConfirmation(context.confirmations, context.wallClock.now(), binding);
    return {
      outcome: 'confirmation_required',
      payload: {
        ...details,
        status: 'confirmation_required',
        summary,
        confirmation_token: issued.token,
        expires_at: issued.expiresAt.toISOString(),
        expires_in_seconds: CONFIRMATION_TTL_MS / 1000,
      },
    };
  }

  const token = args.confirmation_token;
  return context.transaction(() => {
    const now = context.wallClock.now();
    const redemption = redeemConfirmation(context.confirmations, now, token, binding);
    if (redemption.kind === 'replay') {
      return ok(call.stored.parse(JSON.parse(redemption.result)));
    }
    const { summary, details } = call.execute();
    const payload: Details & ConfirmationPayload = { ...details, status: 'executed', summary };
    completeConfirmation(context.confirmations, now, redemption.tokenHash, JSON.stringify(payload));
    return ok(payload);
  });
}
