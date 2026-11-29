import { PASSWORD_CHANGE_REQUIRED } from '@inventaire/shared';
import { clearAppCaches } from './clear-caches';

export class ApiError extends Error {
  constructor(
    /** HTTP status, or 0 when the server could not be reached. */
    readonly status: number,
    message: string,
    /** Seconds, from the Retry-After header of a 429. */
    readonly retryAfter?: number,
    /** Machine-readable error code sent by the API (PASSWORD_POLICY, PASSWORD_CHANGE_REQUIRED…). */
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const LOGIN_PATH = '/connexion';
/** Screen of the forced password change (after an admin reset). */
export const PASSWORD_CHANGE_PATH = '/changer-mot-de-passe';

/** The account must replace its password first: every other screen leads to that one. */
export function redirectToPasswordChange(): void {
  if (typeof window === 'undefined' || window.location.pathname === PASSWORD_CHANGE_PATH) return;
  window.location.assign(PASSWORD_CHANGE_PATH);
}

/** The session is gone: empty the caches (private data), then go to the login page. */
export function redirectToLogin(): void {
  if (typeof window === 'undefined' || window.location.pathname === LOGIN_PATH) return;
  void clearAppCaches()
    .catch(() => undefined)
    .finally(() => window.location.assign(LOGIN_PATH));
}

interface ApiOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  /** Do not send the user back to the login page on 401 (used by the login form itself). */
  skipLoginRedirect?: boolean;
}

/** Same-origin call to the API. Throws ApiError; a 401 sends the user back to the login page. */
export async function apiFetch<T = void>(path: string, options: ApiOptions = {}): Promise<T> {
  const { body, skipLoginRedirect, headers, ...init } = options;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      credentials: 'same-origin',
      ...init,
      headers: {
        // A FormData body sets its own multipart boundary.
        ...(body !== undefined && !(body instanceof FormData)
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...headers,
      },
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Impossible de joindre le serveur');
  }

  if (!response.ok) {
    if (response.status === 401 && !skipLoginRedirect) redirectToLogin();
    const payload = (await response.json().catch(() => null)) as {
      message?: unknown;
      code?: unknown;
    } | null;
    const message = typeof payload?.message === 'string' ? payload.message : 'Erreur du serveur';
    const code = typeof payload?.code === 'string' ? payload.code : undefined;
    if (response.status === 403 && code === PASSWORD_CHANGE_REQUIRED) redirectToPasswordChange();
    const retryAfter = Number(response.headers.get('Retry-After'));
    throw new ApiError(
      response.status,
      message,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
      code,
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
