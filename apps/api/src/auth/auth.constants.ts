/** Absolute lifetime of a session, from the sign-in: never extended. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** A session unused for this long is closed. */
export const SESSION_IDLE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;
/** last_seen_at is written at most this often (one write per hour of use, not per request). */
export const SESSION_TOUCH_AFTER_MS = 60 * 60 * 1000;
export const LOGIN_FAILURE_MESSAGE = 'Pseudo ou mot de passe incorrect';
export const UNAUTHENTICATED_MESSAGE = 'Authentification requise';
export const WRONG_CURRENT_PASSWORD_MESSAGE = 'Mot de passe actuel incorrect';
export const SAME_PASSWORD_MESSAGE = "Le nouveau mot de passe doit être différent de l'ancien";
export const PASSWORD_CHANGE_REQUIRED_MESSAGE =
  'Vous devez choisir un nouveau mot de passe avant de continuer';
