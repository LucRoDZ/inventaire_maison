import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AuthUser, SessionDto } from '@inventaire/shared';
import { describe, expect, it, vi } from 'vitest';
import { ForcedPasswordChange } from './ForcedPasswordChange';
import { deviceLabel, SessionsList } from './SessionsList';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, refresh: vi.fn() }) }));

const session = (over: Partial<SessionDto>): SessionDto => ({
  id: 'a',
  createdAt: '2026-11-20T08:00:00.000Z',
  lastSeenAt: '2026-11-28T08:00:00.000Z',
  userAgent: null,
  ip: '203.0.113.7',
  current: false,
  ...over,
});

describe('SessionsList', () => {
  it('lists the devices, marks this one, and signs out the others', async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce([
        session({ id: 'a', current: true, userAgent: 'Mozilla/5.0 (iPhone) Safari/605.1' }),
        session({ id: 'b', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537' }),
      ])
      .mockResolvedValueOnce([session({ id: 'a', current: true })]);
    const revoke = vi.fn().mockResolvedValue(undefined);
    render(<SessionsList load={load} revoke={revoke} />);
    expect(await screen.findByText(/Safari sur iPhone ou iPad/)).toHaveTextContent('cet appareil');
    expect(screen.getByText('Chrome sur Windows')).toBeInTheDocument();
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Déconnecter tous mes autres appareils' }));
    expect(revoke).toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Les autres appareils sont déconnectés',
    );
    await waitFor(() => expect(screen.queryByText('Chrome sur Windows')).not.toBeInTheDocument());
  });

  it('names unknown devices', () => {
    expect(deviceLabel(null)).toBe('Appareil inconnu');
    expect(deviceLabel('Mozilla/5.0 (Linux; Android 14) Chrome/130.0')).toBe('Chrome sur Android');
  });
});

describe('ForcedPasswordChange', () => {
  const me = (mustChangePassword: boolean): AuthUser => ({
    id: 2,
    username: 'marie',
    role: 'member',
    dataScope: 's',
    mustChangePassword,
  });

  it('asks for the temporary password and a new one', async () => {
    render(<ForcedPasswordChange loadMe={async () => me(true)} />);
    expect(await screen.findByLabelText('Mot de passe temporaire')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Se déconnecter/ })).toBeInTheDocument();
  });

  it('leaves at once when no change is required', async () => {
    replace.mockClear();
    render(<ForcedPasswordChange loadMe={async () => me(false)} />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
  });
});
