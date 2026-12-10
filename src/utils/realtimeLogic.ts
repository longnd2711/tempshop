import type { OrderRecord, UserRole } from '../types/shop';
import {
  canManageInventory,
  canRestoreDeletedOrdersForRole,
  normalizeExtraFees,
  sumExtraFees,
} from './adminLogic';
import { deriveOrderLifecycleStatus, normalizePaymentMethod } from './posLogic';
import { formatDisplayDateTime } from './shopLogic';

export const REALTIME_CORE_TABLES = [
  'orders',
  'order_items',
  'deleted_orders',
  'products',
  'cash_vouchers',
  'customers',
] as const;

export type RealtimeCoreTable = (typeof REALTIME_CORE_TABLES)[number];

export type RealtimeSyncDomain =
  | 'orders'
  | 'deletedOrders'
  | 'catalog'
  | 'adminInventory'
  | 'cashVouchers'
  | 'customers';

export function getRealtimeTablesForRole(
  role: UserRole | null | undefined,
): RealtimeCoreTable[] {
  if (!role) return [];
  if (role === 'staff') {
    return ['orders', 'cash_vouchers', 'customers'];
  }
  return [...REALTIME_CORE_TABLES];
}

export function resolveRealtimeSyncDomains(
  table: string,
  role: UserRole | null | undefined,
): RealtimeSyncDomain[] {
  if (!role) return [];
  switch (table) {
    case 'orders':
      return ['orders', 'customers'];
    case 'order_items':
      return ['orders'];
    case 'deleted_orders':
      return canRestoreDeletedOrdersForRole(role) ? ['deletedOrders'] : [];
    case 'products':
      return canManageInventory(role)
        ? ['catalog', 'adminInventory']
        : ['catalog'];
    case 'cash_vouchers':
      return ['cashVouchers', 'orders', 'customers'];
    case 'customers':
      return ['customers'];
    default:
      return [];
  }
}

export interface RealtimeOrderRowPatchInput {
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  newRow?: Record<string, unknown> | null;
  oldRow?: Record<string, unknown> | null;
}

export function applyRealtimeOrderRowPatch(
  orders: OrderRecord[],
  input: RealtimeOrderRowPatchInput,
): OrderRecord[] {
  if (input.eventType === 'DELETE') {
    const oldId = input.oldRow?.id ? String(input.oldRow.id) : '';
    const oldCode = input.oldRow?.order_code ? String(input.oldRow.order_code) : '';
    if (!oldId && !oldCode) return orders;
    const filtered = orders.filter((order) => {
      if (oldId && order.id === oldId) return false;
      if (oldCode && order.orderCode === oldCode) return false;
      return true;
    });
    return filtered.length === orders.length ? orders : filtered;
  }

  if (input.eventType === 'UPDATE' && input.newRow) {
    const row = input.newRow;
    const rowId = row.id ? String(row.id) : '';
    const rowCode = row.order_code ? String(row.order_code) : '';
    if (!rowId && !rowCode) return orders;

    const targetIndex = orders.findIndex(
      (order) =>
        (rowId && order.id === rowId) || (rowCode && order.orderCode === rowCode),
    );
    if (targetIndex < 0) return orders;

    const existing = orders[targetIndex];
    const isConfirmed =
      typeof row.is_confirmed === 'boolean'
        ? row.is_confirmed
        : existing.isConfirmed;
    const isDelivered =
      typeof row.is_delivered === 'boolean'
        ? row.is_delivered
        : existing.isDelivered;
    const isPaid =
      typeof row.is_paid === 'boolean' ? row.is_paid : existing.isPaid;
    const rawStatus = typeof row.status === 'string' ? row.status : existing.status;
    const status =
      rawStatus === 'cancelled'
        ? 'cancelled'
        : deriveOrderLifecycleStatus({
            isConfirmed,
            isDelivered,
            isPaid,
            currentStatus: rawStatus as OrderRecord['status'],
          });

    const extraFees =
      row.extra_fees !== undefined
        ? normalizeExtraFees(row.extra_fees)
        : existing.extraFees ?? [];
    const extraFeeTotal =
      row.extra_fee_total !== undefined && row.extra_fee_total !== null
        ? Math.max(0, Math.round(Number(row.extra_fee_total) || 0))
        : sumExtraFees(extraFees);
    const total =
      row.total_amount !== undefined && row.total_amount !== null
        ? Math.max(0, Number(row.total_amount) || 0)
        : existing.total;
    const paidAmount =
      row.paid_amount !== undefined && row.paid_amount !== null
        ? Math.max(0, Math.round(Number(row.paid_amount) || 0))
        : isPaid
          ? total
          : existing.paidAmount ?? 0;

    const createdAtIso =
      typeof row.created_at === 'string' ? row.created_at : existing.createdAtIso;

    const patched: OrderRecord = {
      ...existing,
      id: rowId || existing.id,
      orderCode: rowCode || existing.orderCode,
      customerId:
        row.customer_id !== undefined
          ? typeof row.customer_id === 'string' && row.customer_id
            ? row.customer_id
            : null
          : existing.customerId ?? null,
      createdAt: createdAtIso
        ? formatDisplayDateTime(createdAtIso, existing.createdAt)
        : existing.createdAt,
      createdAtIso,
      customerName:
        typeof row.customer_name === 'string'
          ? row.customer_name
          : existing.customerName,
      phone: typeof row.phone === 'string' ? row.phone : existing.phone,
      address: typeof row.address === 'string' ? row.address : existing.address,
      note: typeof row.note === 'string' ? row.note : existing.note,
      deliveryMethod:
        row.delivery_method === 'pickup'
          ? 'pickup'
          : row.delivery_method === 'delivery'
            ? 'delivery'
            : existing.deliveryMethod,
      paymentMethod:
        row.payment_method !== undefined
          ? normalizePaymentMethod(row.payment_method)
          : existing.paymentMethod,
      subtotal:
        row.subtotal !== undefined && row.subtotal !== null
          ? Number(row.subtotal) || 0
          : existing.subtotal,
      discountAmount:
        row.discount_amount !== undefined && row.discount_amount !== null
          ? Number(row.discount_amount) || 0
          : existing.discountAmount,
      shippingFee:
        row.shipping_fee !== undefined && row.shipping_fee !== null
          ? Number(row.shipping_fee) || 0
          : existing.shippingFee,
      extraFees,
      extraFeeTotal,
      paidAmount,
      total,
      status,
      isConfirmed,
      isDelivered,
      isPaid,
      confirmedAt:
        row.confirmed_at !== undefined
          ? typeof row.confirmed_at === 'string'
            ? row.confirmed_at
            : null
          : existing.confirmedAt ?? null,
      deliveredAt:
        row.delivered_at !== undefined
          ? typeof row.delivered_at === 'string'
            ? row.delivered_at
            : null
          : existing.deliveredAt ?? null,
      paidAt:
        row.paid_at !== undefined
          ? typeof row.paid_at === 'string'
            ? row.paid_at
            : null
          : existing.paidAt ?? null,
      confirmedByEmail:
        typeof row.confirmed_by_email === 'string'
          ? row.confirmed_by_email
          : existing.confirmedByEmail ?? '',
      deliveredByEmail:
        typeof row.delivered_by_email === 'string'
          ? row.delivered_by_email
          : existing.deliveredByEmail ?? '',
      paidByEmail:
        typeof row.paid_by_email === 'string'
          ? row.paid_by_email
          : existing.paidByEmail ?? '',
      syncedToSupabase: true,
    };

    const next = [...orders];
    next[targetIndex] = patched;
    return next;
  }

  return orders;
}

export interface RealtimeBatcherTimerApi<TId = ReturnType<typeof setTimeout>> {
  setTimer: (fn: () => void, delayMs: number) => TId;
  clearTimer: (id: TId) => void;
}

export function createRealtimeSyncBatcher<TId = ReturnType<typeof setTimeout>>(
  onFlush: (domains: Set<RealtimeSyncDomain>) => void,
  delayMs: number = 450,
  timerApi: RealtimeBatcherTimerApi<TId> = {
    setTimer: (fn, ms) => setTimeout(fn, ms) as unknown as TId,
    clearTimer: (id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
  },
) {
  let pending = new Set<RealtimeSyncDomain>();
  let timerId: TId | null = null;

  const schedule = (domains: RealtimeSyncDomain[]) => {
    if (domains.length === 0) return;
    for (const domain of domains) {
      pending.add(domain);
    }
    if (timerId !== null) {
      timerApi.clearTimer(timerId);
    }
    timerId = timerApi.setTimer(() => {
      timerId = null;
      const snapshot = pending;
      pending = new Set<RealtimeSyncDomain>();
      if (snapshot.size > 0) {
        onFlush(snapshot);
      }
    }, delayMs);
  };

  const cancel = () => {
    if (timerId !== null) {
      timerApi.clearTimer(timerId);
      timerId = null;
    }
    pending.clear();
  };

  return { schedule, cancel };
}
