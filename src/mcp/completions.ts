import type { ToolContext } from './context.js';

/** The MCP specification caps a completion response at 100 values. */
const MAX_SUGGESTIONS = 100;

/**
 * Suggestions for an argument or URI variable: the candidates that start with
 * what the user has typed, ignoring case. Candidates are ids and dates only,
 * never free text from data. A failure means no suggestions, not an error:
 * completion is a convenience and must not break the client's input box.
 */
export function suggest(
  context: ToolContext,
  typed: string,
  candidates: () => readonly string[],
): string[] {
  try {
    const prefix = typed.toLowerCase();
    return candidates()
      .filter((candidate) => candidate.toLowerCase().startsWith(prefix))
      .slice(0, MAX_SUGGESTIONS);
  } catch (error) {
    context.onInternalError('completion', error);
    return [];
  }
}
