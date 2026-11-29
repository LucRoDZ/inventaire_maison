'use client';

import {
  HOUSEHOLD_NAME_MAX_LENGTH,
  USERNAME_PATTERN,
  passwordFailures,
  type HouseholdDto,
  type PasswordResetDto,
  type UserDto,
  type UserRole,
} from '@inventaire/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../lib/api';
import { fetchHouseholds } from '../../lib/households-api';
import * as usersApi from '../../lib/users-api';
import { PasswordCriteria } from '../account/PasswordCriteria';
import { BottomSheet } from '../ui/BottomSheet';
import { Button } from '../ui/Button';
import { Callout } from '../ui/Callout';
import { SecurityAdmin } from './SecurityAdmin';

type Api = typeof usersApi;
type Household = Pick<HouseholdDto, 'id' | 'name'>;
/** Value of the household select that asks for a new household. */
const NEW_HOUSEHOLD = 'nouveau';

const field = 'tap-target border-line rounded-xl border bg-white px-3 text-base text-ink w-full';

function messageOf(error: unknown): string {
  if (error instanceof ApiError && error.status !== 0) return error.message;
  return 'Action impossible : vérifiez la connexion.';
}

function CreateForm({
  api,
  households,
  onCreated,
}: {
  api: Api;
  households: Household[];
  onCreated: (user: UserDto) => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('member');
  const [household, setHousehold] = useState('');
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const pseudo = username.trim().toLowerCase();
    if (!USERNAME_PATTERN.test(pseudo)) {
      setError('Pseudo de 3 à 30 caractères : lettres minuscules, chiffres, _ . -');
      return;
    }
    if (passwordFailures(password, pseudo).length > 0) return;
    if (household === '') {
      setError('Choisissez le foyer du compte, ou « Nouveau foyer ».');
      return;
    }
    const name = newName.trim();
    if (household === NEW_HOUSEHOLD && (name === '' || name.length > HOUSEHOLD_NAME_MAX_LENGTH)) {
      setError(`Nom du nouveau foyer : 1 à ${HOUSEHOLD_NAME_MAX_LENGTH} caractères.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onCreated(
        await api.createUser(
          household === NEW_HOUSEHOLD
            ? { username: pseudo, password, role, newHouseholdName: name }
            : { username: pseudo, password, role, householdId: Number(household) },
        ),
      );
      setUsername('');
      setPassword('');
      setRole('member');
      setHousehold('');
      setNewName('');
    } catch (caught) {
      setError(messageOf(caught));
    }
    setBusy(false);
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
      {error ? <Callout role="alert">{error}</Callout> : null}
      <label className="flex flex-col gap-1">
        <span className="text-label">Pseudo du nouveau membre</span>
        <input
          className={field}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      </label>
      <div className="flex flex-col gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-label">Mot de passe temporaire</span>
          <input
            className={field}
            type="text"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <PasswordCriteria password={password} username={username.trim().toLowerCase()} />
        <p className="text-help">La personne devra le changer à sa première connexion.</p>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="foyer-du-compte" className="text-label">
          Foyer
        </label>
        <select
          id="foyer-du-compte"
          className={field}
          value={household}
          onChange={(e) => setHousehold(e.target.value)}
        >
          <option value="">Choisir un foyer</option>
          {households.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
          <option value={NEW_HOUSEHOLD}>Nouveau foyer…</option>
        </select>
      </div>
      {household === NEW_HOUSEHOLD ? (
        <div className="flex flex-col gap-1">
          <label htmlFor="nouveau-foyer" className="text-label">
            Nom du nouveau foyer
          </label>
          <input
            id="nouveau-foyer"
            className={field}
            autoComplete="off"
            maxLength={HOUSEHOLD_NAME_MAX_LENGTH}
            aria-describedby="nouveau-foyer-aide"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <p id="nouveau-foyer-aide" className="text-help">
            Le foyer est créé avec le compte, avec les meubles et les catégories du modèle.
          </p>
        </div>
      ) : null}
      <label className="flex flex-col gap-1">
        <span className="text-label">Rôle</span>
        <select
          className={field}
          value={role}
          onChange={(e) => setRole(e.target.value as UserRole)}
        >
          <option value="member">Membre</option>
          <option value="admin">Administrateur</option>
        </select>
      </label>
      <Button
        type="submit"
        variant="primary"
        disabled={busy || passwordFailures(password, username.trim().toLowerCase()).length > 0}
      >
        {busy ? 'Création…' : 'Créer le membre'}
      </Button>
    </form>
  );
}

function MemberRow({
  user,
  isSelf,
  api,
  households,
  onChanged,
}: {
  user: UserDto;
  isSelf: boolean;
  api: Api;
  households: Household[];
  onChanged: (user: UserDto) => void;
}) {
  const [mode, setMode] = useState<'idle' | 'confirm' | 'reset' | 'move'>('idle');
  const row = useRef<HTMLLIElement>(null);
  const previous = useRef(mode);
  // Opening a panel moves the focus into it; closing it brings the focus back to the actions.
  useEffect(() => {
    if (previous.current === mode) return;
    previous.current = mode;
    const panel = row.current?.querySelector<HTMLElement>('[data-row-panel]');
    const target =
      mode === 'idle'
        ? row.current?.querySelector<HTMLElement>('[data-row-actions] button')
        : mode === 'confirm' || mode === 'reset'
          ? // A destructive confirmation: « Annuler » first.
            [...(panel?.querySelectorAll<HTMLElement>('button') ?? [])].at(-1)
          : panel?.querySelector<HTMLElement>('select, input, button');
    target?.focus();
  }, [mode]);
  const [issued, setIssued] = useState<PasswordResetDto | null>(null);
  const [copied, setCopied] = useState(false);
  const [target, setTarget] = useState('');
  const others = households.filter((h) => h.id !== user.household.id);
  const targetName = others.find((h) => String(h.id) === target)?.name;
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<UserDto | void>, success: string) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await action();
      if (result) onChanged(result);
      setMode('idle');
      setNotice({ kind: 'ok', text: success });
    } catch (caught) {
      setNotice({ kind: 'error', text: messageOf(caught) });
    }
    setBusy(false);
  }

  async function resetPassword() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      setIssued(await api.resetUserPassword(user.id));
      setMode('idle');
      onChanged({ ...user, mustChangePassword: true });
    } catch (caught) {
      setNotice({ kind: 'error', text: messageOf(caught) });
    }
    setBusy(false);
  }

  function closeIssued() {
    setIssued(null);
    setCopied(false);
    // The confirmation button is gone: the focus goes back to the reset action of the row.
    requestAnimationFrame(() =>
      row.current?.querySelector<HTMLElement>('[data-reset-trigger]')?.focus(),
    );
  }

  return (
    <li
      ref={row}
      aria-label={user.username}
      className="border-line flex flex-col gap-2 rounded-xl border bg-white p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-ink font-semibold">
          {user.username}
          {isSelf ? ' (vous)' : ''}
        </span>
        <span className="text-small">
          {user.role === 'admin' ? 'Administrateur' : 'Membre'} ·{' '}
          {user.disabled ? 'Désactivé' : 'Actif'}
        </span>
      </div>
      {user.mustChangePassword ? <p className="text-small">Mot de passe à changer</p> : null}
      <p className="text-small">Foyer : {user.household.name}</p>
      {notice ? (
        <p role={notice.kind === 'error' ? 'alert' : 'status'} className="text-small">
          {notice.text}
        </p>
      ) : null}
      {mode === 'confirm' ? (
        <div data-row-panel="" className="flex flex-col gap-2">
          <p className="text-small">
            Désactiver {user.username} ? Ses sessions seront coupées, son historique est gardé.
          </p>
          <div className="flex gap-2">
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.deactivateUser(user.id);
                  return { ...user, disabled: true };
                }, 'Compte désactivé.')
              }
            >
              Confirmer la désactivation
            </Button>
            <Button variant="secondary" onClick={() => setMode('idle')}>
              Annuler
            </Button>
          </div>
        </div>
      ) : null}
      {mode === 'reset' ? (
        <div data-row-panel="" className="flex flex-col gap-2">
          <p className="text-small">
            Réinitialiser le mot de passe de {user.username} ? Un mot de passe temporaire sera créé
            et ses sessions seront coupées.
          </p>
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => void resetPassword()}>
              Confirmer la réinitialisation
            </Button>
            <Button variant="secondary" onClick={() => setMode('idle')}>
              Annuler
            </Button>
          </div>
        </div>
      ) : null}
      {mode === 'move' ? (
        <div data-row-panel="" className="flex flex-col gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={`deplacer-${user.id}`} className="text-label">
              Nouveau foyer de {user.username}
            </label>
            <select
              id={`deplacer-${user.id}`}
              className={field}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">Choisir un foyer</option>
              {others.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
          {targetName ? (
            <p className="text-small">
              {user.username} verra alors l’inventaire de {targetName} et non plus celui de{' '}
              {user.household.name}. Ses sessions ouvertes seront coupées.
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button
              disabled={busy || !targetName}
              onClick={() =>
                void run(
                  () => api.moveUser(user.id, Number(target)),
                  `Compte déplacé dans ${targetName ?? ''}, sessions coupées.`,
                )
              }
            >
              Déplacer {user.username}
            </Button>
            <Button variant="secondary" onClick={() => setMode('idle')}>
              Annuler
            </Button>
          </div>
        </div>
      ) : null}
      {mode === 'idle' ? (
        <div data-row-actions="" className="flex flex-wrap gap-x-6">
          {!isSelf && others.length > 0 ? (
            <Button variant="secondary" className="px-0!" onClick={() => setMode('move')}>
              Changer de foyer
            </Button>
          ) : null}
          {!isSelf && !user.disabled ? (
            <Button
              variant="secondary"
              className="px-0!"
              data-reset-trigger=""
              onClick={() => setMode('reset')}
            >
              Réinitialiser le mot de passe
            </Button>
          ) : null}
          {user.disabled ? (
            <Button
              variant="secondary"
              className="px-0!"
              disabled={busy}
              onClick={() => void run(() => api.reactivateUser(user.id), 'Compte réactivé.')}
            >
              Réactiver
            </Button>
          ) : !isSelf ? (
            <Button variant="secondary" className="px-0!" onClick={() => setMode('confirm')}>
              Désactiver
            </Button>
          ) : null}
        </div>
      ) : null}
      {issued ? (
        <BottomSheet labelledBy={`mdp-${user.id}`} closeOnBackdrop={false} onClose={closeIssued}>
          <div className="flex flex-col gap-3 p-4">
            <h3 id={`mdp-${user.id}`} className="text-card-title">
              Mot de passe temporaire
            </h3>
            <p className="text-small">Compte : {issued.username}</p>
            <div className="flex items-center gap-2">
              <output
                aria-label="Mot de passe temporaire"
                className="border-line text-ink flex-1 rounded-xl border bg-white px-3 py-2 font-mono break-all select-all"
              >
                {issued.temporaryPassword}
              </output>
              <Button
                variant="outline"
                onClick={() => {
                  // Without the clipboard API (plain http, old browser) the text is selected instead.
                  if (!navigator.clipboard) {
                    const output = row.current?.querySelector('output');
                    if (output) window.getSelection()?.selectAllChildren(output);
                    return;
                  }
                  navigator.clipboard.writeText(issued.temporaryPassword).then(
                    () => setCopied(true),
                    () => undefined,
                  );
                }}
              >
                {copied ? 'Copié' : 'Copier'}
              </Button>
            </div>
            <p className="text-small">
              Transmettez-le par un canal privé. La personne devra choisir un nouveau mot de passe à
              sa prochaine connexion. Ce mot de passe ne sera plus affiché.
            </p>
            <Button onClick={closeIssued}>J’ai noté le mot de passe</Button>
          </div>
        </BottomSheet>
      ) : null}
    </li>
  );
}

/**
 * Every account of the instance with its household (admin console): list, creation in an existing
 * or a new household, change of household, password reset (temporary, shown once), deactivation, reactivation.
 */
export function MembersAdmin({
  currentUserId,
  api = usersApi,
  loadHouseholds = fetchHouseholds,
}: {
  currentUserId: number;
  api?: Api;
  /** Test seam. */
  loadHouseholds?: () => Promise<Household[]>;
}) {
  const [users, setUsers] = useState<UserDto[] | null>(null);
  const [households, setHouseholds] = useState<Household[]>([]);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(() => {
    api
      .fetchUsers()
      .then((list) => setUsers(list))
      .catch(() => setLoadError(true));
    loadHouseholds()
      .then((list) => setHouseholds(list.map(({ id, name }) => ({ id, name }))))
      .catch(() => setLoadError(true));
  }, [api, loadHouseholds]);
  useEffect(load, [load]);

  const replace = (user: UserDto) => {
    setUsers((list) =>
      (list ?? []).some((u) => u.id === user.id)
        ? (list ?? []).map((u) => (u.id === user.id ? user : u))
        : [...(list ?? []), user].sort((a, b) => a.username.localeCompare(b.username)),
    );
    // A new household may have been created with the account.
    setHouseholds((list) =>
      list.some((h) => h.id === user.household.id)
        ? list
        : [...list, user.household].sort((a, b) => a.name.localeCompare(b.name)),
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="membres" className="flex flex-col gap-2">
        <h2 id="membres" className="text-card-title">
          Tous les comptes
        </h2>
        {loadError ? (
          <Callout role="alert">Impossible de charger les comptes : vérifiez la connexion.</Callout>
        ) : null}
        {users === null && !loadError ? (
          <p role="status" className="text-small">
            Chargement…
          </p>
        ) : null}
        <ul className="flex flex-col gap-2">
          {(users ?? []).map((user) => (
            <MemberRow
              key={user.id}
              user={user}
              isSelf={user.id === currentUserId}
              api={api}
              households={households}
              onChanged={replace}
            />
          ))}
        </ul>
      </section>
      <section aria-labelledby="creer" className="flex flex-col gap-2">
        <h2 id="creer" className="text-card-title">
          Ajouter un compte
        </h2>
        <CreateForm api={api} households={households} onCreated={replace} />
      </section>
      <SecurityAdmin api={api} />
    </div>
  );
}
