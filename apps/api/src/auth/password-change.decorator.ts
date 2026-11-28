import { SetMetadata } from '@nestjs/common';

export const ALLOWED_DURING_PASSWORD_CHANGE = 'allowedDuringPasswordChange';

/** Routes still open to an account that must change its password (me, password, logout). */
export const AllowedDuringPasswordChange = () => SetMetadata(ALLOWED_DURING_PASSWORD_CHANGE, true);
