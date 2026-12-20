import type { AdminUser, Prisma, PrismaClient } from '../../generated/prisma/client.js';

type Db = PrismaClient;
type Staff = Pick<AdminUser, 'id' | 'createdAt'>;

/** New staff start with an empty bell, not with everything that happened before they joined. */
const visibleTo = (staff: Staff): Prisma.AdminNotificationWhereInput => ({
  createdAt: { gte: staff.createdAt },
});
const unreadBy = (staff: Staff): Prisma.AdminNotificationWhereInput => ({
  ...visibleTo(staff),
  reads: { none: { adminId: staff.id } },
});

const select = (staffId: number) =>
  ({
    id: true,
    type: true,
    stock: true,
    createdAt: true,
    reads: { where: { adminId: staffId }, select: { adminId: true } },
    order: { select: { orderNo: true, name: true, total: true } },
    variant: {
      select: {
        sku: true,
        labelBn: true,
        labelEn: true,
        product: { select: { id: true, nameBn: true, nameEn: true } },
      },
    },
    review: {
      select: {
        id: true,
        rating: true,
        authorName: true,
        product: { select: { id: true, nameBn: true, nameEn: true } },
      },
    },
  }) satisfies Prisma.AdminNotificationSelect;
export type NotificationRow = Prisma.AdminNotificationGetPayload<{
  select: ReturnType<typeof select>;
}>;

export const notificationsRepository = {
  page: async (db: Db, staff: Staff, page: number, limit: number) => {
    const where = visibleTo(staff);
    const [total, rows] = await Promise.all([
      db.adminNotification.count({ where }),
      db.adminNotification.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: select(staff.id),
      }),
    ]);
    return { total, rows };
  },

  unreadCount: (db: Db, staff: Staff): Promise<number> =>
    db.adminNotification.count({ where: unreadBy(staff) }),

  pendingOrders: (db: Db): Promise<number> => db.order.count({ where: { status: 'PENDING' } }),

  /** `ids` null = all. Ids that are read already or do not exist are ignored. */
  markRead: async (db: Db, staff: Staff, ids: number[] | null): Promise<void> => {
    const unread = await db.adminNotification.findMany({
      where: { ...unreadBy(staff), ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true },
    });
    await db.adminNotificationRead.createMany({
      data: unread.map((n) => ({ adminId: staff.id, notificationId: n.id })),
      skipDuplicates: true, // two tabs at once
    });
  },
};
