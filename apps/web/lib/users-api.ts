import type { AuditEventDto, PasswordResetDto, UserCreateInput, UserDto } from '@inventaire/shared';
import { apiFetch } from './api';

export const fetchUsers = (): Promise<UserDto[]> => apiFetch<UserDto[]>('/users');

/** In an existing household (`householdId`) or a new one created with it (`newHouseholdName`). */
export const createUser = (input: UserCreateInput): Promise<UserDto> =>
  apiFetch<UserDto>('/users', { method: 'POST', body: input });

/** The account then sees the inventory of that household; its sessions are cut. */
export const moveUser = (id: number, householdId: number): Promise<UserDto> =>
  apiFetch<UserDto>(`/users/${id}`, { method: 'PATCH', body: { householdId } });

/** A temporary password, returned once: the caller must never keep it. */
export const resetUserPassword = (id: number): Promise<PasswordResetDto> =>
  apiFetch<PasswordResetDto>(`/users/${id}/password-reset`, { method: 'POST' });

/** Closes every session but the admin's own (204). */
export const revokeAllSessions = (): Promise<void> =>
  apiFetch('/users/sessions/revoke-all', { method: 'POST' });

/** The security journal, newest first (200 lines at most). */
export const fetchAuditEvents = (): Promise<AuditEventDto[]> =>
  apiFetch<AuditEventDto[]>('/users/audit-events');

export const reactivateUser = (id: number): Promise<UserDto> =>
  apiFetch<UserDto>(`/users/${id}`, { method: 'PATCH', body: { disabled: false } });

export const deactivateUser = (id: number): Promise<void> =>
  apiFetch(`/users/${id}`, { method: 'DELETE' });
