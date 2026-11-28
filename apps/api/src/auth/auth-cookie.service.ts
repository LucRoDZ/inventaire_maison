import { Inject, Injectable } from '@nestjs/common';
import { SESSION_COOKIE_NAME, SESSION_COOKIE_NAME_INSECURE } from '@inventaire/shared';
import type { Response } from 'express';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/env.schema';

/**
 * Session cookie: HttpOnly, SameSite=Lax, path /. Over https it is Secure and named with the
 * `__Host-` prefix (no Domain attribute: no subdomain can plant or read it). Lax and not Strict:
 * a link opened from a message must land signed in; state-changing requests are checked by the
 * Origin guard.
 */
@Injectable()
export class AuthCookieService {
  private readonly secure: boolean;
  readonly name: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.secure = config.PUBLIC_ORIGIN.startsWith('https://');
    this.name = this.secure ? SESSION_COOKIE_NAME : SESSION_COOKIE_NAME_INSECURE;
  }

  set(res: Response, token: string, expiresAt: Date): void {
    res.cookie(this.name, token, { ...this.baseOptions(), expires: expiresAt });
  }

  clear(res: Response): void {
    res.clearCookie(this.name, this.baseOptions());
    // The cookie of the former name (before the `__Host-` prefix) is dropped as well.
    if (this.secure) res.clearCookie(SESSION_COOKIE_NAME_INSECURE, this.baseOptions());
  }

  private baseOptions() {
    return { httpOnly: true, secure: this.secure, sameSite: 'lax' as const, path: '/' };
  }
}
