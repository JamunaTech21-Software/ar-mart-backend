import type { OrderStatus } from '../../generated/prisma/client.js';

/**
 * Where an order is, for the timelines on PDF 06, 07 and 09. Pure functions: the server decides, so
 * every page shows the same steps.
 */
export const FLOW = ['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED'] as const;
export const TIMELINE_STEPS = [
  'PLACED',
  'CONFIRMED',
  'PACKED',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'RETURNED',
] as const;
export const STEP_STATES = ['DONE', 'CURRENT', 'UPCOMING'] as const;

export interface TimelineStep {
  step: (typeof TIMELINE_STEPS)[number];
  state: (typeof STEP_STATES)[number];
  at: Date | null;
}
export interface HistoryEntry {
  status: OrderStatus;
  createdAt: Date;
}

/** The PDF 09 tabs. Together they cover every status, so the tabs add up to "All". */
export const ORDER_FILTERS = {
  all: null,
  ongoing: ['AWAITING_PAYMENT', 'PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED'],
  completed: ['DELIVERED'],
  cancelled: ['CANCELLED', 'RETURNED'],
} as const satisfies Record<string, readonly OrderStatus[] | null>;

const rank = (status: OrderStatus) => (FLOW as readonly OrderStatus[]).indexOf(status);

/** When the shop received the order: at checkout (COD), or when the card was paid. */
export function receivedAt(createdAt: Date, history: readonly HistoryEntry[]): Date {
  return history.find((h) => h.status === 'PENDING')?.createdAt ?? createdAt;
}

/**
 * DONE up to the order's status, then the next step is CURRENT (PDF 06, 14: "phone confirmation").
 * While the courier has the parcel, SHIPPED itself is CURRENT (PDF 07). A cancelled or returned
 * order shows the steps it went through, then CANCELLED / RETURNED.
 * `at` is null for steps not reached, or skipped (e.g. shipped without being marked as packed).
 */
export function buildTimeline(
  status: OrderStatus,
  createdAt: Date,
  history: readonly HistoryEntry[],
): TimelineStep[] {
  const lastAt = (s: OrderStatus) => history.findLast((h) => h.status === s)?.createdAt ?? null;
  const step = (s: (typeof FLOW)[number]): TimelineStep['step'] => (s === 'PENDING' ? 'PLACED' : s);
  const at = (s: (typeof FLOW)[number]) =>
    s === 'PENDING' ? receivedAt(createdAt, history) : lastAt(s);

  if (status === 'CANCELLED' || status === 'RETURNED') {
    const reached = FLOW.filter((s) => s === 'PENDING' || lastAt(s) !== null);
    return [
      ...reached.map((s) => ({ step: step(s), state: 'DONE' as const, at: at(s) })),
      { step: status, state: 'DONE', at: lastAt(status) },
    ];
  }
  const now = rank(status); // -1 = AWAITING_PAYMENT: not received yet
  const current = status === 'SHIPPED' ? now : now + 1;
  return FLOW.map((s, i) => ({
    step: step(s),
    state: i < current ? 'DONE' : i === current ? 'CURRENT' : 'UPCOMING',
    at: i <= now ? at(s) : null,
  }));
}

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000; // Bangladesh has no daylight saving time
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * "Expected delivery: 11 December" as YYYY-MM-DD in Bangladesh, or null when there is nothing to
 * expect: not paid yet, already delivered, cancelled, returned, or with a pre-order item (its
 * stock date is not known).
 */
export function expectedDeliveryOn(o: {
  status: OrderStatus;
  createdAt: Date;
  history: readonly HistoryEntry[];
  etaDays: number;
  hasPreorder: boolean;
}): string | null {
  const onItsWay = rank(o.status) >= 0 && o.status !== 'DELIVERED';
  if (!onItsWay || o.hasPreorder) return null;
  const day = receivedAt(o.createdAt, o.history).getTime() + DHAKA_OFFSET_MS + o.etaDays * DAY_MS;
  return new Date(day).toISOString().slice(0, 10);
}

/** Forward only; cancel before the courier has it; return after that. Payment moves AWAITING_PAYMENT. */
export function canMove(from: OrderStatus, to: OrderStatus): boolean {
  if (to === 'CANCELLED') return from === 'PENDING' || from === 'CONFIRMED' || from === 'PACKED';
  if (to === 'RETURNED') return from === 'SHIPPED' || from === 'DELIVERED';
  return rank(from) >= 0 && rank(to) > rank(from);
}
