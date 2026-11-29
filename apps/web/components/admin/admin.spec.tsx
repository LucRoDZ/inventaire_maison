import type { AuthUser, UserDto } from '@inventaire/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import type * as UsersApi from '../../lib/users-api';
import { AdminGate } from './AdminGate';
import { MembersAdmin } from './MembersAdmin';

let current: AuthUser | null = null;
vi.mock('../auth/AuthProvider', () => ({ useCurrentUser: () => current }));

const famille = { id: 1, name: 'Famille' };
const root: UserDto = {
  id: 1,
  username: 'root',
  role: 'admin',
  disabled: false,
  mustChangePassword: false,
  createdAt: 'x',
  household: famille,
};
const marie: UserDto = {
  id: 2,
  username: 'marie',
  role: 'member',
  disabled: false,
  mustChangePassword: false,
  createdAt: 'x',
  household: famille,
};
const paul: UserDto = {
  id: 3,
  username: 'paul',
  role: 'member',
  disabled: true,
  mustChangePassword: false,
  createdAt: 'x',
  household: famille,
};

const loadHouseholds = async () => [famille, { id: 2, name: 'Dupont' }];

function makeApi(over: Partial<typeof UsersApi> = {}): typeof UsersApi {
  return {
    fetchUsers: vi.fn(async () => [root, marie, paul]),
    moveUser: vi.fn(async (id, householdId) => ({
      ...marie,
      id,
      household: { id: householdId, name: 'Dupont' },
    })),
    createUser: vi.fn(async (input) => ({ ...marie, id: 9, ...input, disabled: false })),
    resetUserPassword: vi.fn(async () => ({
      username: 'marie',
      temporaryPassword: 'Tmp-Secret-42x',
    })),
    revokeAllSessions: vi.fn(async () => undefined),
    fetchAuditEvents: vi.fn(async () => []),
    reactivateUser: vi.fn(async () => ({ ...paul, disabled: false })),
    deactivateUser: vi.fn(async () => undefined),
    ...over,
  };
}

beforeEach(() => {
  current = null;
});

describe('AdminGate', () => {
  it('waits while the session is checked, refuses a member, accepts the admin', () => {
    const { rerender } = render(<AdminGate>secret</AdminGate>);
    expect(screen.queryByText('secret')).not.toBeInTheDocument();
    current = {
      id: 2,
      username: 'marie',
      role: 'member',
      dataScope: 'scope-test',
      mustChangePassword: false,
    };
    rerender(<AdminGate>secret</AdminGate>);
    expect(screen.getByRole('alert')).toHaveTextContent('Accès réservé à l’administrateur');
    expect(screen.queryByText('secret')).not.toBeInTheDocument();
    current = {
      id: 1,
      username: 'root',
      role: 'admin',
      dataScope: 'scope-test',
      mustChangePassword: false,
    };
    rerender(<AdminGate>secret</AdminGate>);
    expect(screen.getByText('secret')).toBeInTheDocument();
  });
});

describe('MembersAdmin', () => {
  it('lists roles and states and offers no destructive action on oneself', async () => {
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={makeApi()} />);
    const self = await screen.findByRole('listitem', { name: 'root' });
    expect(self).toHaveTextContent('Administrateur · Actif');
    expect(within(self).queryByRole('button', { name: 'Désactiver' })).not.toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: 'paul' })).toHaveTextContent('Membre · Désactivé');
  });

  it('creates a member with a temporary password', async () => {
    const api = makeApi();
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={api} />);
    await screen.findByRole('listitem', { name: 'marie' });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Pseudo du nouveau membre'), 'Sophie');
    await user.type(screen.getByLabelText('Mot de passe temporaire'), 'Zk7!vq-Lm2xP');
    await user.click(screen.getByRole('button', { name: 'Créer le membre' }));
    // The household is mandatory.
    expect(screen.getByRole('alert')).toHaveTextContent('Choisissez le foyer du compte');
    expect(api.createUser).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByLabelText('Foyer'), 'Famille');
    await user.click(screen.getByRole('button', { name: 'Créer le membre' }));
    expect(api.createUser).toHaveBeenCalledWith({
      username: 'sophie',
      password: 'Zk7!vq-Lm2xP',
      role: 'member',
      householdId: 1,
    });
    expect(await screen.findByRole('listitem', { name: 'sophie' })).toBeInTheDocument();
  });

  it('validates the pseudo and the password before calling the API', async () => {
    const api = makeApi();
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={api} />);
    await screen.findByRole('listitem', { name: 'marie' });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Pseudo du nouveau membre'), 'a b');
    await user.type(screen.getByLabelText('Mot de passe temporaire'), 'Zk7!vq-Lm2xP');
    await user.click(screen.getByRole('button', { name: 'Créer le membre' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Pseudo de 3 à 30 caractères');
    await user.clear(screen.getByLabelText('Pseudo du nouveau membre'));
    await user.type(screen.getByLabelText('Pseudo du nouveau membre'), 'sophie');
    await user.clear(screen.getByLabelText('Mot de passe temporaire'));
    await user.type(screen.getByLabelText('Mot de passe temporaire'), 'court');
    // A weak password keeps the submit disabled, and the criteria show what is missing.
    expect(screen.getByRole('button', { name: 'Créer le membre' })).toBeDisabled();
    expect(screen.getByText(/Une majuscule/).closest('li')).toHaveAttribute('data-ok', 'false');
    expect(api.createUser).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText('Mot de passe temporaire'));
    await user.type(screen.getByLabelText('Mot de passe temporaire'), 'Zk7!vq-Lm2xP');
    expect(screen.getByRole('button', { name: 'Créer le membre' })).toBeEnabled();
  });

  it('explains a 409 from the API', async () => {
    const api = makeApi({
      createUser: vi.fn().mockRejectedValue(new ApiError(409, 'Ce pseudo existe déjà.')),
    });
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={api} />);
    await screen.findByRole('listitem', { name: 'marie' });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Pseudo du nouveau membre'), 'marie');
    await user.type(screen.getByLabelText('Mot de passe temporaire'), 'Zk7!vq-Lm2xP');
    await user.selectOptions(screen.getByLabelText('Foyer'), 'Dupont');
    await user.click(screen.getByRole('button', { name: 'Créer le membre' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ce pseudo existe déjà.');
  });

  it('asks for a confirmation before deactivating', async () => {
    const api = makeApi();
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={api} />);
    const row = await screen.findByRole('listitem', { name: 'marie' });
    const user = userEvent.setup();
    await user.click(within(row).getByRole('button', { name: 'Désactiver' }));
    expect(api.deactivateUser).not.toHaveBeenCalled();
    await user.click(within(row).getByRole('button', { name: 'Annuler' }));
    expect(within(row).getByRole('button', { name: 'Désactiver' })).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Désactiver' }));
    await user.click(within(row).getByRole('button', { name: 'Confirmer la désactivation' }));
    expect(api.deactivateUser).toHaveBeenCalledWith(2);
    expect(await within(row).findByText(/Membre · Désactivé/)).toBeInTheDocument();
  });

  it('reactivates a disabled member', async () => {
    const api = makeApi();
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={api} />);
    const row = await screen.findByRole('listitem', { name: 'paul' });
    await userEvent.click(within(row).getByRole('button', { name: 'Réactiver' }));
    expect(api.reactivateUser).toHaveBeenCalledWith(3);
    expect(await within(row).findByText(/Membre · Actif/)).toBeInTheDocument();
  });

  it('shows the temporary password once, and it is gone after closing', async () => {
    const api = makeApi();
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={api} />);
    const row = await screen.findByRole('listitem', { name: 'marie' });
    const user = userEvent.setup();
    expect(
      within(screen.getByRole('listitem', { name: 'root' })).queryByRole('button', {
        name: 'Réinitialiser le mot de passe',
      }),
    ).toBeNull();
    await user.click(within(row).getByRole('button', { name: 'Réinitialiser le mot de passe' }));
    expect(api.resetUserPassword).not.toHaveBeenCalled();
    await user.click(within(row).getByRole('button', { name: 'Confirmer la réinitialisation' }));
    expect(api.resetUserPassword).toHaveBeenCalledWith(2);
    expect(await screen.findByText('Tmp-Secret-42x')).toBeInTheDocument();
    expect(screen.getByText(/Ce mot de passe ne sera plus affiché/)).toBeInTheDocument();
    // The row shows at once that a change is pending.
    expect(row).toHaveTextContent('Mot de passe à changer');
    await user.click(screen.getByRole('button', { name: 'J’ai noté le mot de passe' }));
    expect(screen.queryByText('Tmp-Secret-42x')).not.toBeInTheDocument();
    // The focus goes back to the reset action of the row.
    await waitFor(() =>
      expect(
        within(row).getByRole('button', { name: 'Réinitialiser le mot de passe' }),
      ).toHaveFocus(),
    );
  });

  it('says « Copié » only when the clipboard took the password', async () => {
    const api = makeApi();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={api} />);
    const row = await screen.findByRole('listitem', { name: 'marie' });
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(within(row).getByRole('button', { name: 'Réinitialiser le mot de passe' }));
    await user.click(within(row).getByRole('button', { name: 'Confirmer la réinitialisation' }));
    await user.click(await screen.findByRole('button', { name: 'Copier' }));
    expect(writeText).toHaveBeenCalledWith('Tmp-Secret-42x');
    expect(await screen.findByRole('button', { name: 'Copié' })).toBeInTheDocument();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });

  it('flags an account that must change its password', async () => {
    const api = makeApi({
      fetchUsers: vi.fn(async () => [root, { ...marie, mustChangePassword: true }]),
    });
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={api} />);
    const row = await screen.findByRole('listitem', { name: 'marie' });
    expect(row).toHaveTextContent('Mot de passe à changer');
  });

  it('signs everyone out after a confirmation, and lists the journal by page', async () => {
    const events = Array.from({ length: 120 }, (_, i) => ({
      id: i + 1,
      createdAt: '2026-01-01T10:00:00Z',
      event: i === 0 ? 'login.failure' : 'logout',
      username: 'marie',
      ip: '10.0.0.1',
      userAgent: 'Mozilla/5.0',
      details: null,
    }));
    const api = makeApi({ fetchAuditEvents: vi.fn(async () => events) });
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={api} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Déconnecter tout le monde' }));
    expect(api.revokeAllSessions).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Confirmer la déconnexion de tous' }));
    expect(api.revokeAllSessions).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Tous les autres appareils sont déconnectés.',
    );
    const journal = screen.getByRole('list', { name: 'Journal de sécurité' });
    expect(within(journal).getAllByRole('listitem')).toHaveLength(50);
    expect(journal).toHaveTextContent('Échec de connexion');
    await user.click(screen.getByRole('button', { name: 'Voir plus' }));
    expect(within(journal).getAllByRole('listitem')).toHaveLength(100);
  });

  it('shows the household of each account', async () => {
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={makeApi()} />);
    const row = await screen.findByRole('listitem', { name: 'marie' });
    expect(row).toHaveTextContent('Foyer : Famille');
  });

  it('creates an account in a new household named on the spot', async () => {
    const api = makeApi();
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={api} />);
    await screen.findByRole('listitem', { name: 'marie' });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Pseudo du nouveau membre'), 'durand');
    await user.type(screen.getByLabelText('Mot de passe temporaire'), 'Zk7!vq-Lm2xP');
    await user.selectOptions(screen.getByLabelText('Foyer'), 'Nouveau foyer…');
    await user.click(screen.getByRole('button', { name: 'Créer le membre' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Nom du nouveau foyer');
    await user.type(screen.getByLabelText('Nom du nouveau foyer'), ' Foyer Durand ');
    await user.click(screen.getByRole('button', { name: 'Créer le membre' }));
    expect(api.createUser).toHaveBeenCalledWith({
      username: 'durand',
      password: 'Zk7!vq-Lm2xP',
      role: 'member',
      newHouseholdName: 'Foyer Durand',
    });
  });

  it('moves an account to another household after saying what it changes', async () => {
    const api = makeApi();
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={api} />);
    const row = await screen.findByRole('listitem', { name: 'marie' });
    const user = userEvent.setup();
    await user.click(within(row).getByRole('button', { name: 'Changer de foyer' }));
    const move = within(row).getByRole('button', { name: 'Déplacer marie' });
    expect(move).toBeDisabled();
    await user.selectOptions(within(row).getByLabelText('Nouveau foyer de marie'), 'Dupont');
    expect(row).toHaveTextContent(
      'marie verra alors l’inventaire de Dupont et non plus celui de Famille. Ses sessions ouvertes seront coupées.',
    );
    await user.click(move);
    expect(api.moveUser).toHaveBeenCalledWith(2, 2);
    expect(await within(row).findByText('Foyer : Dupont')).toBeInTheDocument();
  });

  it('never offers to move oneself', async () => {
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={makeApi()} />);
    const self = await screen.findByRole('listitem', { name: 'root' });
    expect(within(self).queryByRole('button', { name: 'Changer de foyer' })).toBeNull();
  });

  it('moves the focus into the panel it opens, and back to the actions when it closes', async () => {
    render(<MembersAdmin currentUserId={1} loadHouseholds={loadHouseholds} api={makeApi()} />);
    const row = await screen.findByRole('listitem', { name: 'marie' });
    const user = userEvent.setup();
    await user.click(within(row).getByRole('button', { name: 'Changer de foyer' }));
    expect(within(row).getByLabelText('Nouveau foyer de marie')).toHaveFocus();
    await user.click(within(row).getByRole('button', { name: 'Annuler' }));
    expect(within(row).getByRole('button', { name: 'Changer de foyer' })).toHaveFocus();
    await user.click(within(row).getByRole('button', { name: 'Désactiver' }));
    expect(within(row).getByRole('button', { name: 'Annuler' })).toHaveFocus();
  });
});
