import { describe, expect, it } from 'vitest';
import { serializeError } from './logger';

describe('serializeError', () => {
  it('drops query, parameters and detail from database errors', () => {
    const err = Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint_name: 'users_phone_uq',
      query: 'INSERT INTO users (phone) VALUES ($1)',
      parameters: ['+919812345670'],
      detail: 'Key (phone)=(+919812345670) already exists.',
    });
    const out = serializeError(err);
    expect(out).toMatchObject({ type: 'Error', code: '23505', constraint: 'users_phone_uq' });
    expect(JSON.stringify(out)).not.toContain('9812345670');
    expect(out).not.toHaveProperty('query');
  });
});
