import type { PrismaClient } from '../generated/prisma/client.js';

const DAY = 86_400_000;
export const GUEST_CART_DAYS = 30;
export const NOTIFICATION_DAYS = 90;

/**
 * Housekeeping. Every job is a plain conditional delete, so it is safe to run twice at once (two
 * API containers) or to miss a run.
 */
export async function runCleanup(
  db: Pick<
    PrismaClient,
    | 'cart'
    | 'otpCode'
    | 'refreshToken'
    | 'passwordResetToken'
    | 'adminSession'
    | 'adminLoginCode'
    | 'adminPasswordToken'
    | 'adminNotification'
  >,
  now = new Date(),
): Promise<Record<string, number>> {
  const dayAgo = new Date(now.getTime() - DAY);
  const [carts, otps, refresh, resets, adminSessions, adminCodes, adminLinks, notifications] =
    await Promise.all([
      // Guest carts unused for 30 days (their cookie has expired too). Customer carts are kept.
      db.cart.deleteMany({
        where: {
          customerId: null,
          updatedAt: { lt: new Date(now.getTime() - GUEST_CART_DAYS * DAY) },
        },
      }),
      // Codes and tokens kept one extra day after expiry (enough for rate limits and reuse checks).
      db.otpCode.deleteMany({ where: { expiresAt: { lt: dayAgo } } }),
      db.refreshToken.deleteMany({ where: { expiresAt: { lt: dayAgo } } }),
      db.passwordResetToken.deleteMany({ where: { expiresAt: { lt: dayAgo } } }),
      db.adminSession.deleteMany({ where: { expiresAt: { lt: dayAgo } } }),
      db.adminLoginCode.deleteMany({ where: { expiresAt: { lt: dayAgo } } }),
      db.adminPasswordToken.deleteMany({ where: { expiresAt: { lt: dayAgo } } }),
      db.adminNotification.deleteMany({
        where: { createdAt: { lt: new Date(now.getTime() - NOTIFICATION_DAYS * DAY) } },
      }),
    ]);
  return {
    guestCarts: carts.count,
    otpCodes: otps.count,
    refreshTokens: refresh.count,
    passwordResetTokens: resets.count,
    adminSessions: adminSessions.count,
    adminLoginCodes: adminCodes.count,
    adminPasswordTokens: adminLinks.count,
    adminNotifications: notifications.count,
  };
}
