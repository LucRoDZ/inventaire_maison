import { eq } from 'drizzle-orm';
import type { Transaction } from '../database/database.module';
import { pushSubscriptions } from '../database/schema';
import { bindHousehold } from '../database/tenant-db';

/**
 * Deletes the push subscriptions of an account in the given households, inside the caller's
 * transaction. The table is row-level secured: each household is bound in turn before deleting.
 */
export async function deleteUserPushSubscriptions(
  tx: Transaction,
  userId: number,
  householdIds: readonly number[],
): Promise<void> {
  for (const householdId of householdIds) {
    await bindHousehold(tx, householdId);
    await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  }
}
