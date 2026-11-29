'use client';

import type { AuthUser } from '@inventaire/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { fetchMe } from '../../lib/auth';
import { LogoutButton } from '../auth/LogoutButton';
import { Callout } from '../ui/Callout';
import { Card } from '../ui/Card';
import { PasswordForm } from './PasswordForm';

/**
 * Forced password change, after an admin reset: the only screen open to the account (the API
 * answers 403 everywhere else) until a new password is chosen.
 */
export function ForcedPasswordChange({ loadMe = fetchMe }: { loadMe?: typeof fetchMe }) {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadMe()
      .then((me) => {
        if (cancelled) return;
        if (!me.mustChangePassword) router.replace('/');
        else setUser(me);
      })
      .catch(() => {
        // 401 already sent the user to the login page.
      });
    return () => {
      cancelled = true;
    };
  }, [loadMe, router]);

  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain p-4">
      <div className="m-auto flex w-full max-w-md flex-col gap-6">
        <h1 className="text-title">Nouveau mot de passe</h1>
        <Card>
          <div className="flex flex-col gap-4">
            <Callout>
              Votre mot de passe a été réinitialisé. Choisissez-en un nouveau pour continuer :
              saisissez d’abord le mot de passe temporaire reçu, puis votre nouveau mot de passe.
            </Callout>
            {user ? (
              <PasswordForm
                username={user.username}
                currentLabel="Mot de passe temporaire"
                onChanged={() => {
                  router.replace('/');
                  router.refresh();
                }}
              />
            ) : null}
          </div>
        </Card>
        <LogoutButton />
      </div>
    </main>
  );
}
