'use client';

import type { SessionDto } from '@inventaire/shared';
import { useCallback, useEffect, useState } from 'react';
import { fetchSessions, revokeOtherSessions } from '../../lib/auth';
import { Button } from '../ui/Button';
import { Callout } from '../ui/Callout';

const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

/** A readable name for a device, from its user agent. */
export function deviceLabel(userAgent: string | null): string {
  if (!userAgent) return 'Appareil inconnu';
  const os = /iPhone|iPad/.test(userAgent)
    ? 'iPhone ou iPad'
    : /Android/.test(userAgent)
      ? 'Android'
      : /Mac OS X|Macintosh/.test(userAgent)
        ? 'Mac'
        : /Windows/.test(userAgent)
          ? 'Windows'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : null;
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : null;
  if (os && browser) return `${browser} sur ${os}`;
  return os ?? browser ?? userAgent.slice(0, 40);
}

interface SessionsListProps {
  load?: typeof fetchSessions;
  revoke?: typeof revokeOtherSessions;
}

/** Compte > Appareils connectés: the open sessions of the account, and signing out the others. */
export function SessionsList({
  load = fetchSessions,
  revoke = revokeOtherSessions,
}: SessionsListProps) {
  const [sessions, setSessions] = useState<SessionDto[] | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [pending, setPending] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setSessions(await load());
    } catch {
      setMessage({ kind: 'error', text: 'Impossible de charger les appareils connectés.' });
    }
  }, [load]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function onRevoke() {
    if (pending) return;
    setPending(true);
    setMessage(null);
    try {
      await revoke();
      setMessage({ kind: 'ok', text: 'Les autres appareils sont déconnectés.' });
      await refresh();
    } catch {
      setMessage({ kind: 'error', text: 'La déconnexion des autres appareils a échoué.' });
    }
    setPending(false);
  }

  const others = sessions?.filter((s) => !s.current).length ?? 0;
  return (
    <div className="flex flex-col gap-3">
      {message ? (
        <Callout role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</Callout>
      ) : null}
      {sessions ? (
        <ul className="border-line divide-line flex flex-col divide-y rounded-2xl border bg-white">
          {sessions.map((session) => (
            <li key={session.id} className="flex flex-col gap-0.5 px-4 py-3">
              <span className="text-ink font-semibold">
                {deviceLabel(session.userAgent)}
                {session.current ? <span className="text-indigo"> · cet appareil</span> : null}
              </span>
              <span className="text-grey text-sm">
                Dernière activité le {dateFormat.format(new Date(session.lastSeenAt))}
                {session.ip ? ` · ${session.ip}` : ''}
              </span>
              <span className="text-grey text-sm">
                Connecté le {dateFormat.format(new Date(session.createdAt))}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <Button variant="secondary" onClick={onRevoke} disabled={pending || others === 0}>
        {pending ? 'Déconnexion…' : 'Déconnecter tous mes autres appareils'}
      </Button>
    </div>
  );
}
