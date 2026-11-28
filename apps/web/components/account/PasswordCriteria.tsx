import { PASSWORD_CRITERIA, passwordFailures } from '@inventaire/shared';
import { Check, X } from 'lucide-react';

/** The password criteria, each ticked or not as one types. */
export function PasswordCriteria({ password, username }: { password: string; username: string }) {
  const failures = passwordFailures(password, username);
  return (
    <ul aria-live="polite" className="text-small flex flex-col gap-1">
      {PASSWORD_CRITERIA.map(({ id, label }) => {
        const ok = !failures.includes(id);
        const Icon = ok ? Check : X;
        return (
          <li
            key={id}
            data-ok={ok ? 'true' : 'false'}
            className={`flex items-center gap-2 ${ok ? 'text-ink' : ''}`}
          >
            <Icon size={16} aria-hidden="true" />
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
