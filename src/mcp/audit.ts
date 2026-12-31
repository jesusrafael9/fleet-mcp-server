import { randomUUID } from 'node:crypto';
import type { AuditOutcome } from '../security/audit.js';
import { hashArgs } from '../security/hashing.js';
import { redactArgs, type RedactionRules } from '../security/redact.js';
import type { ToolContext } from './context.js';

export interface CallRecord {
  /** Tool name, or `resource:<name>` / `prompt:<name>`. */
  tool: string;
  /** Arguments exactly as the client sent them; they are redacted here. */
  args: unknown;
  rules: RedactionRules;
  outcome: AuditOutcome;
  startedAt: Date;
  requestId: string;
}

export const newRequestId = (): string => randomUUID();

/**
 * Writes one audit row. Returns false if the row could not be written: the
 * caller must then fail the call, because nothing may happen unrecorded.
 */
export function recordCall(context: ToolContext, call: CallRecord): boolean {
  try {
    const finishedAt = context.wallClock.now();
    context.audit.record({
      ts: call.startedAt.toISOString(),
      actor: context.principal.actor,
      tool: call.tool,
      argsHash: hashArgs(call.args),
      argsRedacted: JSON.stringify(redactArgs(call.args, call.rules)),
      outcome: call.outcome,
      durationMs: Math.max(0, finishedAt.getTime() - call.startedAt.getTime()),
      requestId: call.requestId,
    });
    return true;
  } catch (error) {
    context.onInternalError('audit_log', error);
    return false;
  }
}
