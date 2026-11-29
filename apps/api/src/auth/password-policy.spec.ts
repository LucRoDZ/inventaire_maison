import {
  isCommonPassword,
  PASSWORD_MAX_LENGTH,
  passwordFailures,
  passwordPolicyMessage,
} from '@inventaire/shared';
import { describe, expect, it } from 'vitest';
import { generateTemporaryPassword, TEMPORARY_PASSWORD_LENGTH } from './temporary-password';

describe('password policy (shared by the API and the web forms)', () => {
  it.each(['Velo-Rouge-42', 'Tr0mpette!', 'éTé#2026soleilLevant', 'Ab1!efgh'])(
    'accepts %s',
    (password) => {
      expect(passwordFailures(password, 'lucas')).toEqual([]);
    },
  );

  it.each([
    ['Ab1!efg', 'length'],
    ['VELO-ROUGE-42', 'lowercase'],
    ['velo-rouge-42', 'uppercase'],
    ['Velo-Rouge-xx', 'digit'],
    ['VeloRouge42', 'special'],
  ] as const)('refuses %s (%s)', (password, criterion) => {
    expect(passwordFailures(password, 'lucas')).toEqual([criterion]);
  });

  it('bounds the length at both ends', () => {
    const base = 'Aa1!';
    expect(passwordFailures(base + 'x'.repeat(PASSWORD_MAX_LENGTH - 4), '')).toEqual([]);
    expect(passwordFailures(base + 'x'.repeat(PASSWORD_MAX_LENGTH - 3), '')).toEqual(['length']);
    expect(passwordFailures('Aa1!xyzw', '')).toEqual([]);
    expect(passwordFailures('Aa1!xyz', '')).toEqual(['length']);
  });

  it('refuses a password equal to or containing the username, whatever the case', () => {
    expect(passwordFailures('Lucas-2026!', 'lucas')).toContain('username');
    expect(passwordFailures('xxLUCASxx-9', 'lucas')).toContain('username');
    expect(passwordFailures('Marie-2026!', 'lucas')).not.toContain('username');
  });

  it('refuses common passwords, even dressed up with capitals, digits and symbols', () => {
    for (const password of [
      'Password123!',
      'Azerty2024!',
      'Motdepasse1!',
      '!!Soleil2024',
      'Qwerty-123',
    ]) {
      expect(isCommonPassword(password), password).toBe(true);
      expect(passwordFailures(password, 'lucas'), password).toContain('common');
    }
    expect(isCommonPassword('Velo-Rouge-42')).toBe(false);
  });

  it('gives one French message per failure', () => {
    expect(passwordPolicyMessage(['length'])).toMatch(/entre 8 et 128 caractères/);
    expect(passwordPolicyMessage(['uppercase', 'digit'])).toMatch(/une majuscule, un chiffre/);
    expect(passwordPolicyMessage(['username'])).toMatch(/pseudo/);
    expect(passwordPolicyMessage(['common'])).toMatch(/trop courant/);
    expect(passwordPolicyMessage([])).toBe('');
  });
});

describe('temporary passwords', () => {
  it('are 16 characters long, pass the policy and never repeat', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const password = generateTemporaryPassword('lucas');
      expect(password).toHaveLength(TEMPORARY_PASSWORD_LENGTH);
      expect(passwordFailures(password, 'lucas')).toEqual([]);
      seen.add(password);
    }
    expect(seen.size).toBe(200);
  });
});
