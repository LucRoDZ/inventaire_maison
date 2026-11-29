import { randomInt } from 'node:crypto';
import { passwordFailures } from '@inventaire/shared';

// No look-alike characters (0/O, 1/l/I): the password is read aloud or copied by hand.
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const SPECIAL = '-_.!?@#%+=';
const ALL = LOWER + UPPER + DIGITS + SPECIAL;

export const TEMPORARY_PASSWORD_LENGTH = 16;

/**
 * A random temporary password (cryptographic generator) that passes the policy: at least one
 * character of each class, shuffled, and never containing the username.
 */
export function generateTemporaryPassword(
  username: string,
  length = TEMPORARY_PASSWORD_LENGTH,
): string {
  for (;;) {
    const chars = [LOWER, UPPER, DIGITS, SPECIAL].map((set) => set[randomInt(set.length)]!);
    while (chars.length < length) chars.push(ALL[randomInt(ALL.length)]!);
    for (let i = chars.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [chars[i], chars[j]] = [chars[j]!, chars[i]!];
    }
    const password = chars.join('');
    if (passwordFailures(password, username).length === 0) return password;
  }
}
