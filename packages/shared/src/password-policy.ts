import { COMMON_PASSWORDS_TEXT } from './common-passwords';

/** Password policy, the single source of truth for the API and the web forms. */
export const PASSWORD_MIN_LENGTH = 8;
/** Upper bound: keeps the cost of argon2 bounded against a denial of service. */
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordCriterion =
  'length' | 'lowercase' | 'uppercase' | 'digit' | 'special' | 'username' | 'common';

/** The criteria in display order, with their French label (shown ticked or not as one types). */
export const PASSWORD_CRITERIA: readonly { id: PasswordCriterion; label: string }[] = [
  { id: 'length', label: `De ${PASSWORD_MIN_LENGTH} à ${PASSWORD_MAX_LENGTH} caractères` },
  { id: 'lowercase', label: 'Une minuscule' },
  { id: 'uppercase', label: 'Une majuscule' },
  { id: 'digit', label: 'Un chiffre' },
  { id: 'special', label: 'Un caractère spécial' },
  { id: 'username', label: 'Ne contient pas le pseudo' },
  { id: 'common', label: 'Pas un mot de passe courant' },
];

let common: Set<string> | undefined;
function commonPasswords(): Set<string> {
  common ??= new Set(COMMON_PASSWORDS_TEXT.split('\n'));
  return common;
}

/**
 * True when the password is a common one, as is or once reduced to its letters: « Password123! »
 * and « Azerty2024 » are common passwords dressed up to pass the character rules.
 */
export function isCommonPassword(password: string): boolean {
  const lower = password.toLowerCase();
  const list = commonPasswords();
  if (list.has(lower)) return true;
  const letters = lower.replace(/[^a-z]/g, '');
  if (letters.length >= 4 && list.has(letters)) return true;
  // Leading or trailing digits and symbols around a common word (« !!soleil2024 »).
  const core = lower.replace(/^[^a-z]+|[^a-z]+$/g, '');
  return core.length >= 4 && list.has(core);
}

/** The criteria the password fails, empty when it is acceptable. */
export function passwordFailures(password: string, username = ''): PasswordCriterion[] {
  const failures: PasswordCriterion[] = [];
  const length = [...password].length;
  if (length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH) failures.push('length');
  if (!/\p{Ll}/u.test(password)) failures.push('lowercase');
  if (!/\p{Lu}/u.test(password)) failures.push('uppercase');
  if (!/\p{Nd}/u.test(password)) failures.push('digit');
  if (!/[^\p{L}\p{Nd}]/u.test(password)) failures.push('special');
  const name = username.trim().toLowerCase();
  if (name !== '' && password.toLowerCase().includes(name)) failures.push('username');
  if (isCommonPassword(password)) failures.push('common');
  return failures;
}

/** One French sentence for an API error, naming the first failed criterion. */
export function passwordPolicyMessage(failures: readonly PasswordCriterion[]): string {
  const first = failures[0];
  switch (first) {
    case undefined:
      return '';
    case 'length':
      return `Le mot de passe doit faire entre ${PASSWORD_MIN_LENGTH} et ${PASSWORD_MAX_LENGTH} caractères`;
    case 'username':
      return 'Le mot de passe ne doit pas contenir le pseudo';
    case 'common':
      return 'Ce mot de passe est trop courant, choisissez-en un autre';
    default:
      return 'Le mot de passe doit contenir une minuscule, une majuscule, un chiffre et un caractère spécial';
  }
}
