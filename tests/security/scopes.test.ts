import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STDIO_SCOPES,
  formatScopes,
  InvalidScopesError,
  parseScopes,
  principalOf,
  SCOPES,
} from '../../src/security/scopes.js';

describe('scopes', () => {
  it('are exactly the three of the spec', () => {
    expect([...SCOPES]).toEqual(['fleet:read', 'fleet:write', 'alerts:ack']);
  });

  it('are parsed from a list separated by spaces or commas, in canonical order', () => {
    expect(parseScopes('fleet:read')).toEqual(['fleet:read']);
    expect(parseScopes('alerts:ack fleet:read')).toEqual(['fleet:read', 'alerts:ack']);
    expect(parseScopes(' fleet:write,fleet:read ,  alerts:ack ')).toEqual([...SCOPES]);
    expect(parseScopes('fleet:read fleet:read')).toEqual(['fleet:read']);
  });

  it('reject unknown names instead of ignoring them: a typo must not change permissions', () => {
    for (const text of ['', '   ', 'fleet:admin', 'fleet:read fleet:wirte', 'FLEET:READ', '*']) {
      expect(() => parseScopes(text), JSON.stringify(text)).toThrow(InvalidScopesError);
    }
  });

  it('never echo the rejected value', () => {
    try {
      parseScopes('s3cret-looking-value');
    } catch (error) {
      expect((error as Error).message).not.toContain('s3cret');
      return;
    }
    throw new Error('parseScopes should have failed');
  });

  it('default to read-only for stdio', () => {
    expect(DEFAULT_STDIO_SCOPES).toEqual(['fleet:read']);
  });

  it('format back to the text they were parsed from', () => {
    expect(formatScopes(parseScopes('alerts:ack,fleet:read'))).toBe('fleet:read alerts:ack');
  });

  it('build a principal that holds only what it was given', () => {
    const principal = principalOf('stdio', ['alerts:ack']);
    expect(principal.actor).toBe('stdio');
    expect([...principal.scopes]).toEqual(['alerts:ack']);
    expect(principal.scopes.has('fleet:write')).toBe(false);
  });
});
