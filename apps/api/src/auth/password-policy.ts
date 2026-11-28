import { BadRequestException } from '@nestjs/common';
import { PASSWORD_POLICY_ERROR, passwordFailures, passwordPolicyMessage } from '@inventaire/shared';

/** Throws a 400 (code PASSWORD_POLICY, French message, failed criteria) unless the password passes. */
export function assertPasswordPolicy(password: string, username: string): void {
  const failures = passwordFailures(password, username);
  if (failures.length > 0) {
    throw new BadRequestException({
      statusCode: 400,
      code: PASSWORD_POLICY_ERROR,
      message: passwordPolicyMessage(failures),
      failures,
    });
  }
}
