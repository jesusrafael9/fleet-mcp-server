import { describe, expect, it } from 'vitest';
import { redactArgs } from '../../src/security/redact.js';

const rules = {
  known: ['alert_id', 'note', 'confirmation_token', 'open_only', 'limit'],
  sensitive: ['note', 'confirmation_token'],
};

describe('redactArgs', () => {
  it('keeps short primitive values of declared arguments', () => {
    expect(redactArgs({ alert_id: 'A-007', open_only: true, limit: 5 }, rules)).toEqual({
      alert_id: 'A-007',
      open_only: true,
      limit: 5,
    });
  });

  it('replaces free text and secrets by a marker that only reveals the length', () => {
    const redacted = redactArgs(
      { alert_id: 'A-007', note: 'Driver Alba Arvelo called', confirmation_token: 'tok-123456' },
      rules,
    );
    expect(redacted).toEqual({
      alert_id: 'A-007',
      note: '[redacted: 25 chars]',
      confirmation_token: '[redacted: 10 chars]',
    });
    expect(JSON.stringify(redacted)).not.toMatch(/Alba|tok-123456/);
  });

  it('does not keep long strings, objects or arrays, even in a declared argument', () => {
    expect(
      redactArgs({ alert_id: 'x'.repeat(65), open_only: { $gt: '' }, limit: [1, 2, 3] }, rules),
    ).toEqual({ alert_id: '[redacted]', open_only: '[redacted]', limit: '[redacted]' });
  });

  it('counts undeclared arguments without keeping their names or values', () => {
    const redacted = redactArgs(
      { alert_id: 'A-001', password: 'hunter2', ['x'.repeat(50)]: 1 },
      rules,
    );
    expect(redacted).toEqual({ alert_id: 'A-001', _unexpected_arguments: 2 });
    expect(JSON.stringify(redacted)).not.toMatch(/hunter2|password/);
  });

  it('returns an empty object for anything that is not an object of arguments', () => {
    for (const args of [undefined, null, 'DROP TABLE', 42, ['a']]) {
      expect(redactArgs(args, rules)).toEqual({});
    }
  });

  it('redacts a sensitive argument whatever its type', () => {
    expect(redactArgs({ note: { nested: 'secret' } }, rules)).toEqual({ note: '[redacted]' });
  });
});
