'use client';

import { PASSWORD_CRITERIA, passwordFailures } from '@inventaire/shared';
import { Check, X } from 'lucide-react';

/** The password rules, each ticked as soon as the typed password meets it (shared policy). */
export function PasswordCriteria({ password, username }: { password: string; username: string }) {
  const failures = new Set(passwordFailures(password, username));
  return (
    <ul
      aria-live="polite"
      className="flex flex-col gap-1 text-sm"
      aria-label="Règles du mot de passe"
    >
      {PASSWORD_CRITERIA.map(({ id, label }) => {
        const ok = password !== '' && !failures.has(id);
        const Icon = ok ? Check : X;
        return (
          <li
            key={id}
            data-ok={ok ? 'true' : 'false'}
            className={`flex items-center gap-2 ${ok ? 'text-ink' : 'text-grey'}`}
          >
            <Icon size={16} aria-hidden="true" className={ok ? 'text-indigo' : 'text-grey'} />
            <span>
              {label}
              <span className="sr-only">{ok ? ' : respecté' : ' : non respecté'}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
