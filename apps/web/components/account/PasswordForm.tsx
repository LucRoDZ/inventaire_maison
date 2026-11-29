'use client';

import { passwordFailures } from '@inventaire/shared';
import { useState, type FormEvent } from 'react';
import { changePassword, passwordErrorMessage } from '../../lib/auth';
import { Button } from '../ui/Button';
import { Callout } from '../ui/Callout';
import { PasswordInput } from '../ui/PasswordInput';
import { PasswordCriteria } from './PasswordCriteria';

interface PasswordFormProps {
  /** Pseudo of the account: the new password may not contain it. */
  username: string;
  change?: typeof changePassword;
  /** Label of the current password field (« Mot de passe temporaire » after a reset). */
  currentLabel?: string;
  /** Called once the password is changed (the forced-change screen then leaves). */
  onChanged?: () => void;
}

/**
 * Changes the password of the signed-in user, with the rules ticked as they are met; the other
 * devices are signed out by the API.
 */
export function PasswordForm({
  username,
  change = changePassword,
  currentLabel = 'Mot de passe actuel',
  onChanged,
}: PasswordFormProps) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (current === '' || next === '') {
      setMessage({ kind: 'error', text: 'Saisissez votre mot de passe actuel et le nouveau' });
      return;
    }
    if (passwordFailures(next, username).length > 0) {
      setMessage({
        kind: 'error',
        text: 'Le nouveau mot de passe ne respecte pas toutes les règles ci-dessous',
      });
      return;
    }
    if (next !== confirmation) {
      setMessage({
        kind: 'error',
        text: 'La confirmation ne correspond pas au nouveau mot de passe',
      });
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      await change(current, next);
      setCurrent('');
      setNext('');
      setConfirmation('');
      setMessage({
        kind: 'ok',
        text: 'Mot de passe modifié. Les autres appareils devront se reconnecter.',
      });
      onChanged?.();
    } catch (caught) {
      setMessage({ kind: 'error', text: passwordErrorMessage(caught) });
    }
    setPending(false);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {message ? (
        <Callout role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</Callout>
      ) : null}
      <PasswordInput
        label={currentLabel}
        autoComplete="current-password"
        value={current}
        onChange={setCurrent}
      />
      <PasswordInput
        label="Nouveau mot de passe"
        autoComplete="new-password"
        describedBy="password-criteria"
        value={next}
        onChange={setNext}
      />
      <div id="password-criteria">
        <PasswordCriteria password={next} username={username} />
      </div>
      <PasswordInput
        label="Confirmer le nouveau mot de passe"
        autoComplete="new-password"
        value={confirmation}
        onChange={setConfirmation}
      />
      <Button type="submit" disabled={pending}>
        {pending ? 'Enregistrement…' : 'Changer le mot de passe'}
      </Button>
    </form>
  );
}
