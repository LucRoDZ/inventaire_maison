export type UserRole = 'admin' | 'member';

export interface AuthUser {
  id: number;
  username: string;
  role: UserRole;
  /**
   * Opaque scope of the data kept on this device (offline queue, catalogue cache, push owner): it
   * changes with the account and with its household, and reveals neither (decision D2).
   */
  dataScope: string;
  /** Set after an admin reset: only the password change (and sign-out) is allowed until then. */
  mustChangePassword: boolean;
}

/** Error code of the 403 answered to every other route while a password change is required. */
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';
/** Error code of a 400 for a password that breaks the policy. */
export const PASSWORD_POLICY_ERROR = 'PASSWORD_POLICY';

/** One open session of the signed-in account (Compte > Appareils connectés). */
export interface SessionDto {
  /** Opaque, stable for the life of the session; reveals nothing about the cookie. */
  id: string;
  createdAt: string;
  lastSeenAt: string;
  userAgent: string | null;
  ip: string | null;
  /** The session of this very request. */
  current: boolean;
}

export interface LoginRequest {
  username: string;
  password: string;
}

/**
 * Session cookie. Over https it carries the `__Host-` prefix (Secure, path /, no Domain: no
 * subdomain can set or read it); plain http (local development, end-to-end tests) cannot use it.
 */
export const SESSION_COOKIE_NAME = '__Host-inv_session';
export const SESSION_COOKIE_NAME_INSECURE = 'inv_session';
/** Usernames (decision M6): 3 to 30 characters among a-z, 0-9, '_', '.', '-', stored in lowercase. */
export const USERNAME_PATTERN = /^[a-z0-9_.-]{3,30}$/;
