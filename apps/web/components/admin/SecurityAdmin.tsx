'use client';

import type { AuditEventDto } from '@inventaire/shared';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../lib/api';
import * as usersApi from '../../lib/users-api';
import { Button } from '../ui/Button';
import { Callout } from '../ui/Callout';

type Api = Pick<typeof usersApi, 'revokeAllSessions' | 'fetchAuditEvents'>;

const PAGE = 50;

const EVENT_LABELS: Record<string, string> = {
  'login.success': 'Connexion',
  'login.failure': 'Échec de connexion',
  'login.blocked': 'Connexion bloquée',
  logout: 'Déconnexion',
  'password.change': 'Mot de passe changé',
  'password.reset': 'Mot de passe réinitialisé',
  'sessions.revoke_own': 'Appareils déconnectés',
  'admin.user.create': 'Compte créé',
  'admin.user.update': 'Compte modifié',
  'admin.user.deactivate': 'Compte désactivé',
  'admin.sessions.revoke_all': 'Tout le monde déconnecté',
  'push.subscribe': 'Notifications activées',
  'push.unsubscribe': 'Notifications désactivées',
};

const shorten = (text: string, max = 60): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

const formatDate = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' });
};

/** « Sécurité » of the admin console: sign everyone out, and the security journal. */
export function SecurityAdmin({ api = usersApi }: { api?: Api }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [events, setEvents] = useState<AuditEventDto[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    api
      .fetchAuditEvents()
      .then((list) => setEvents(list))
      .catch(() => setLoadError(true));
  }, [api]);

  useEffect(() => {
    if (confirming) cancel.current?.focus();
  }, [confirming]);

  async function revokeAll() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await api.revokeAllSessions();
      setNotice({ kind: 'ok', text: 'Tous les autres appareils sont déconnectés.' });
      setConfirming(false);
    } catch (caught) {
      setNotice({
        kind: 'error',
        text:
          caught instanceof ApiError && caught.status !== 0
            ? caught.message
            : 'Action impossible : vérifiez la connexion.',
      });
    }
    setBusy(false);
  }

  return (
    <section aria-labelledby="securite" className="flex flex-col gap-3">
      <h2 id="securite" className="text-card-title">
        Sécurité
      </h2>
      {notice ? (
        notice.kind === 'ok' ? (
          <Callout role="status">{notice.text}</Callout>
        ) : (
          <Callout role="alert">{notice.text}</Callout>
        )
      ) : null}
      {confirming ? (
        <div className="flex flex-col gap-2">
          <p className="text-small">
            Déconnecter tout le monde ? Tous les comptes devront se reconnecter, sauf vous.
          </p>
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => void revokeAll()}>
              Confirmer la déconnexion de tous
            </Button>
            <Button ref={cancel} variant="secondary" onClick={() => setConfirming(false)}>
              Annuler
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button variant="secondary" onClick={() => setConfirming(true)}>
            Déconnecter tout le monde
          </Button>
        </div>
      )}
      <h3 className="text-label">Journal de sécurité</h3>
      {loadError ? (
        <Callout role="alert">Impossible de charger le journal : vérifiez la connexion.</Callout>
      ) : null}
      {events === null && !loadError ? (
        <p role="status" className="text-small">
          Chargement…
        </p>
      ) : null}
      {events?.length === 0 ? <p className="text-small">Aucun événement.</p> : null}
      <ul aria-label="Journal de sécurité" className="flex flex-col gap-2">
        {(events ?? []).slice(0, shown).map((e) => (
          <li key={e.id} className="border-line flex flex-col rounded-xl border bg-white p-3">
            <span className="text-ink font-semibold">{EVENT_LABELS[e.event] ?? e.event}</span>
            <span className="text-small">
              {formatDate(e.createdAt)}
              {e.username ? ` · ${e.username}` : ''}
              {e.ip ? ` · ${e.ip}` : ''}
            </span>
            {e.userAgent ? <span className="text-small">{shorten(e.userAgent)}</span> : null}
          </li>
        ))}
      </ul>
      {events && events.length > shown ? (
        <div>
          <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
            Voir plus
          </Button>
        </div>
      ) : null}
    </section>
  );
}
