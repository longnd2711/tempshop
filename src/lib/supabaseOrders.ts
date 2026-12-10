import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { getSupabaseClient } from './supabaseClient';
import type {
  CartItem,
  DeletedOrderRecord,
  DeliveryMethod,
  OrderLifecycleStatus,
  OrderRecord,
  PaymentMethod,
  UserRole,
} from '../types/shop';
import {
  clampOrderFromDateForRole,
  getStaffMinOrderDateTime,
  normalizeExtraFees,
  parseOrderTimestamp,
  scrubOrderCostPricesForRole,
  sumExtraFees,
} from '../utils/adminLogic';
import {
  deriveOrderLifecycleStatus,
  isCashPaymentMethod,
  normalizePaymentMethod,
} from '../utils/posLogic';
import {
  formatDisplayDateTime,
  normalizeVietnameseText,
} from '../utils/shopLogic';

export const ORDERS_STORAGE_KEY = 'vpp_huong_long_orders_v1';
export const DELETED_ORDERS_STORAGE_KEY = 'vpp_huong_long_deleted_orders_v1';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const VALID_LIFECYCLE_STATUSES: ReadonlySet<OrderLifecycleStatus> = new Set([
  'pending',
  'confirmed',
  'shipping',
  'completed',
  'cancelled',
]);

export function normalizeLifecycleStatus(
  value: unknown,
  isConfirmed?: boolean,
): OrderLifecycleStatus {
  if (
    typeof value === 'string' &&
    VALID_LIFECYCLE_STATUSES.has(value as OrderLifecycleStatus)
  ) {
    return value as OrderLifecycleStatus;
  }
  return isConfirmed ? 'confirmed' : 'pending';
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function normalizeOrderRecord(raw: Partial<OrderRecord>): OrderRecord {
  const isConfirmed = Boolean(raw.isConfirmed);
  const status = normalizeLifecycleStatus(raw.status, isConfirmed);
  const isDelivered =
    typeof raw.isDelivered === 'boolean'
      ? raw.isDelivered
      : status === 'completed';
  const extraFees = normalizeExtraFees(raw.extraFees);
  const extraFeeTotal =
    raw.extraFeeTotal !== undefined && raw.extraFeeTotal !== null
      ? Math.max(0, Math.round(Number(raw.extraFeeTotal) || 0))
      : sumExtraFees(extraFees);
  const total = Number(raw.total ?? 0);
  const isPaid = Boolean(raw.isPaid);
  const paidAmount =
    raw.paidAmount !== undefined && raw.paidAmount !== null
      ? Math.max(0, Math.round(Number(raw.paidAmount) || 0))
      : isPaid
        ? total
        : 0;
  return {
    id: raw.id,
    orderCode: raw.orderCode ?? '',
    customerId: raw.customerId ?? null,
    createdAt: raw.createdAt ?? '',
    createdAtIso: raw.createdAtIso,
    customerName: raw.customerName ?? '',
    phone: raw.phone ?? '',
    address: raw.address ?? '',
    note: raw.note ?? '',
    deliveryMethod: raw.deliveryMethod === 'pickup' ? 'pickup' : 'delivery',
    paymentMethod: normalizePaymentMethod(raw.paymentMethod),
    items: Array.isArray(raw.items)
      ? raw.items.map((item) => ({
          ...item,
          costPrice:
            item.costPrice !== undefined && item.costPrice !== null
              ? Math.max(0, Number(item.costPrice) || 0)
              : undefined,
          conversionFactor:
            item.conversionFactor !== undefined
              ? Math.max(0.01, Number(item.conversionFactor) || 1)
              : undefined,
          discountPercent:
            item.discountPercent !== undefined
              ? Math.max(0, Number(item.discountPercent) || 0)
              : undefined,
          discountAmount:
            item.discountAmount !== undefined
              ? Math.max(0, Number(item.discountAmount) || 0)
              : undefined,
        }))
      : [],
    subtotal: Number(raw.subtotal ?? 0),
    discountAmount: Number(raw.discountAmount ?? 0),
    shippingFee: Number(raw.shippingFee ?? 0),
    extraFees,
    extraFeeTotal,
    paidAmount,
    total,
    status,
    isConfirmed,
    isDelivered,
    isPaid,
    confirmedAt: raw.confirmedAt ?? null,
    deliveredAt: raw.deliveredAt ?? null,
    paidAt: raw.paidAt ?? null,
    confirmedByEmail:
      typeof raw.confirmedByEmail === 'string' ? raw.confirmedByEmail : '',
    deliveredByEmail:
      typeof raw.deliveredByEmail === 'string' ? raw.deliveredByEmail : '',
    paidByEmail: typeof raw.paidByEmail === 'string' ? raw.paidByEmail : '',
    syncedToSupabase: raw.syncedToSupabase,
    orderType: raw.orderType === 'wholesale' ? 'wholesale' : 'retail',
    priceTierId:
      typeof raw.priceTierId === 'string' && raw.priceTierId
        ? raw.priceTierId
        : null,
    priceTierName:
      typeof raw.priceTierName === 'string' && raw.priceTierName
        ? raw.priceTierName
        : undefined,
  };
}

export function loadStoredOrders(
  storage: StorageLike | null = getDefaultStorage(),
): OrderRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(ORDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((row) => normalizeOrderRecord(row as Partial<OrderRecord>));
  } catch {
    return [];
  }
}

export function saveStoredOrders(
  orders: OrderRecord[],
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(orders));
  } catch {
    // Ignore storage quota errors
  }
}

export function removeOrdersFromList(
  orders: OrderRecord[],
  orderIds: string[],
  orderCodes: string[],
): OrderRecord[] {
  const idSet = new Set(orderIds.map((v) => v.trim()).filter(Boolean));
  const codeSet = new Set(
    orderCodes.map((v) => v.trim().toUpperCase()).filter(Boolean),
  );
  if (idSet.size === 0 && codeSet.size === 0) return orders;
  return orders.filter((order) => {
    const idMatch = order.id ? idSet.has(order.id.trim()) : false;
    const codeMatch = order.orderCode
      ? codeSet.has(order.orderCode.trim().toUpperCase())
      : false;
    return !idMatch && !codeMatch;
  });
}

export function removeOrdersFromStoredCache(
  orderIds: string[],
  orderCodes: string[],
  storage: StorageLike | null = getDefaultStorage(),
): OrderRecord[] {
  const existing = loadStoredOrders(storage);
  const next = removeOrdersFromList(existing, orderIds, orderCodes);
  saveStoredOrders(next, storage);
  return next;
}

export function mergeOrders(
  remoteOrders: OrderRecord[],
  localOrders: OrderRecord[],
  options?: { dropMissingSynced?: boolean },
): OrderRecord[] {
  const byCode = new Map<string, OrderRecord>();
  const remoteIds = new Set<string>();

  for (const remote of remoteOrders) {
    byCode.set(remote.orderCode, remote);
    if (remote.id) {
      remoteIds.add(remote.id);
    }
  }
  for (const local of localOrders) {
    if (options?.dropMissingSynced && local.syncedToSupabase) {
      continue;
    }
    if (local.id && remoteIds.has(local.id)) {
      continue;
    }
    if (!byCode.has(local.orderCode)) {
      byCode.set(local.orderCode, local);
    }
  }

  return Array.from(byCode.values()).sort((a, b) => {
    const timeA = parseOrderTimestamp(a) ?? 0;
    const timeB = parseOrderTimestamp(b) ?? 0;
    return timeB - timeA;
  });
}

function mapSnapshotItemRows(rawItems: unknown): CartItem[] {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.map((raw) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    return {
      productId: String(
        item.product_id ?? item.productId ?? item.sku ?? item.id ?? '',
      ),
      sku: String(item.sku ?? ''),
      name: String(item.product_name ?? item.name ?? 'Sản phẩm'),
      categoryLabel: String(item.categoryLabel ?? ''),
      unit: String(item.unit ?? 'Cái'),
      variant: String(item.variant ?? 'Tiêu chuẩn'),
      unitPrice: Number(item.unit_price ?? item.unitPrice ?? 0),
      costPrice:
        item.cost_price !== undefined &&
        item.cost_price !== null &&
        Number.isFinite(Number(item.cost_price))
          ? Math.max(0, Number(item.cost_price))
          : item.costPrice !== undefined &&
              item.costPrice !== null &&
              Number.isFinite(Number(item.costPrice))
            ? Math.max(0, Number(item.costPrice))
            : undefined,
      quantity: Number(item.quantity ?? 1),
      conversionFactor: Math.max(
        0.01,
        Number(item.conversion_factor ?? item.conversionFactor ?? 1) || 1,
      ),
      discountPercent: Math.max(
        0,
        Number(item.discount_percent ?? item.discountPercent ?? 0) || 0,
      ),
      discountAmount: Math.max(
        0,
        Number(item.discount_amount ?? item.discountAmount ?? 0) || 0,
      ),
      image:
        typeof item.image_url === 'string'
          ? item.image_url
          : typeof item.image === 'string'
            ? item.image
            : '',
    };
  });
}

export function normalizeDeletedOrderRecord(
  raw: Partial<DeletedOrderRecord>,
): DeletedOrderRecord {
  const extraFees = normalizeExtraFees(raw.extraFees);
  const extraFeeTotal =
    raw.extraFeeTotal !== undefined && raw.extraFeeTotal !== null
      ? Math.max(0, Math.round(Number(raw.extraFeeTotal) || 0))
      : sumExtraFees(extraFees);
  const originalCreatedAtIso =
    typeof raw.originalCreatedAtIso === 'string'
      ? raw.originalCreatedAtIso
      : undefined;
  const deletedAtIso =
    typeof raw.deletedAtIso === 'string' && raw.deletedAtIso
      ? raw.deletedAtIso
      : new Date().toISOString();

  return {
    id: String(raw.id ?? ''),
    originalOrderId: String(raw.originalOrderId ?? ''),
    orderCode: String(raw.orderCode ?? ''),
    customerId: raw.customerId ?? null,
    customerName: String(raw.customerName ?? ''),
    phone: String(raw.phone ?? ''),
    address: String(raw.address ?? ''),
    note: String(raw.note ?? ''),
    deliveryMethod: raw.deliveryMethod === 'pickup' ? 'pickup' : 'delivery',
    paymentMethod: normalizePaymentMethod(raw.paymentMethod),
    subtotal: Number(raw.subtotal ?? 0),
    discountAmount: Number(raw.discountAmount ?? 0),
    shippingFee: Number(raw.shippingFee ?? 0),
    extraFees,
    extraFeeTotal,
    total: Number(raw.total ?? 0),
    orderType: raw.orderType === 'wholesale' ? 'wholesale' : 'retail',
    orderSource:
      raw.orderSource === 'storefront' ||
      raw.orderSource === 'pos' ||
      raw.orderSource === 'wholesale'
        ? raw.orderSource
        : undefined,
    priceTierId:
      typeof raw.priceTierId === 'string' && raw.priceTierId
        ? raw.priceTierId
        : null,
    priceTierName:
      typeof raw.priceTierName === 'string' && raw.priceTierName
        ? raw.priceTierName
        : undefined,
    originalCreatedAt: formatDisplayDateTime(
      originalCreatedAtIso,
      raw.originalCreatedAt ?? '',
    ),
    originalCreatedAtIso,
    deletedAt: formatDisplayDateTime(deletedAtIso, raw.deletedAt ?? ''),
    deletedAtIso,
    deletedByEmail:
      typeof raw.deletedByEmail === 'string' ? raw.deletedByEmail : '',
    deleteSource:
      typeof raw.deleteSource === 'string' ? raw.deleteSource : 'manual',
    stockRestored: Boolean(raw.stockRestored),
    deletedVouchersCount: Math.max(
      0,
      Math.round(Number(raw.deletedVouchersCount ?? 0) || 0),
    ),
    items: mapSnapshotItemRows(raw.items),
    orderSnapshot:
      raw.orderSnapshot && typeof raw.orderSnapshot === 'object'
        ? raw.orderSnapshot
        : undefined,
  };
}

export function loadStoredDeletedOrders(
  storage: StorageLike | null = getDefaultStorage(),
): DeletedOrderRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(DELETED_ORDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((row) =>
      normalizeDeletedOrderRecord(row as Partial<DeletedOrderRecord>),
    );
  } catch {
    return [];
  }
}

export function saveStoredDeletedOrders(
  deletedOrders: DeletedOrderRecord[],
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(DELETED_ORDERS_STORAGE_KEY, JSON.stringify(deletedOrders));
  } catch {
    // Ignore storage quota errors
  }
}

export function buildLocalDeletedOrderRecord(
  order: OrderRecord,
  now: Date = new Date(),
): DeletedOrderRecord {
  const deletedAtIso = now.toISOString();
  return normalizeDeletedOrderRecord({
    id: order.id || `local-del-${order.orderCode}-${now.getTime()}`,
    originalOrderId: order.id || order.orderCode,
    orderCode: order.orderCode,
    customerId: order.customerId ?? null,
    customerName: order.customerName,
    phone: order.phone,
    address: order.address,
    note: order.note,
    deliveryMethod: order.deliveryMethod,
    paymentMethod: order.paymentMethod,
    subtotal: order.subtotal,
    discountAmount: order.discountAmount ?? 0,
    shippingFee: order.shippingFee ?? 0,
    extraFees: order.extraFees,
    extraFeeTotal: order.extraFeeTotal,
    total: order.total,
    orderType: order.orderType,
    orderSource: order.orderSource,
    priceTierId: order.priceTierId,
    priceTierName: order.priceTierName,
    originalCreatedAt: order.createdAt,
    originalCreatedAtIso: order.createdAtIso,
    deletedAt: formatDisplayDateTime(deletedAtIso),
    deletedAtIso,
    deletedByEmail: '',
    deleteSource: 'local',
    stockRestored: order.status !== 'cancelled',
    deletedVouchersCount: 0,
    items: order.items,
  });
}

export function mapSupabaseDeletedOrderRow(
  row: Record<string, unknown>,
): DeletedOrderRecord {
  const originalCreatedAtIso =
    typeof row.original_created_at === 'string'
      ? row.original_created_at
      : undefined;
  const deletedAtIso =
    typeof row.deleted_at === 'string' && row.deleted_at
      ? row.deleted_at
      : new Date().toISOString();
  const extraFees = normalizeExtraFees(row.extra_fees);
  const extraFeeTotal =
    row.extra_fee_total !== undefined && row.extra_fee_total !== null
      ? Math.max(0, Math.round(Number(row.extra_fee_total) || 0))
      : sumExtraFees(extraFees);

  return {
    id: String(row.id ?? ''),
    originalOrderId: String(row.original_order_id ?? row.id ?? ''),
    orderCode: String(row.order_code ?? ''),
    customerId:
      typeof row.customer_id === 'string' && row.customer_id
        ? row.customer_id
        : null,
    customerName: String(row.customer_name ?? ''),
    phone: String(row.phone ?? ''),
    address: String(row.address ?? ''),
    note: String(row.note ?? ''),
    deliveryMethod: row.delivery_method === 'pickup' ? 'pickup' : 'delivery',
    paymentMethod: normalizePaymentMethod(row.payment_method),
    subtotal: Number(row.subtotal ?? row.total_amount ?? 0),
    discountAmount: Number(row.discount_amount ?? 0),
    shippingFee: Number(row.shipping_fee ?? 0),
    extraFees,
    extraFeeTotal,
    total: Number(row.total_amount ?? row.subtotal ?? 0),
    orderType: row.order_type === 'wholesale' ? 'wholesale' : 'retail',
    orderSource:
      row.order_source === 'storefront' ||
      row.order_source === 'pos' ||
      row.order_source === 'wholesale'
        ? row.order_source
        : undefined,
    priceTierId:
      typeof row.price_tier_id === 'string' && row.price_tier_id
        ? row.price_tier_id
        : null,
    priceTierName:
      typeof row.price_tier_name === 'string' && row.price_tier_name
        ? row.price_tier_name
        : undefined,
    originalCreatedAt: originalCreatedAtIso
      ? formatDisplayDateTime(originalCreatedAtIso)
      : '',
    originalCreatedAtIso,
    deletedAt: formatDisplayDateTime(deletedAtIso),
    deletedAtIso,
    deletedByEmail:
      typeof row.deleted_by_email === 'string' ? row.deleted_by_email : '',
    deleteSource:
      typeof row.delete_source === 'string' ? row.delete_source : 'manual',
    stockRestored: Boolean(row.stock_restored),
    deletedVouchersCount: Math.max(
      0,
      Math.round(Number(row.deleted_vouchers_count ?? 0) || 0),
    ),
    items: mapSnapshotItemRows(row.items_snapshot),
    orderSnapshot:
      row.order_snapshot && typeof row.order_snapshot === 'object'
        ? (row.order_snapshot as Record<string, unknown>)
        : undefined,
  };
}

export function mapSupabaseOrderRow(
  row: Record<string, unknown>,
  itemRows: Record<string, unknown>[] = [],
): OrderRecord {
  const orderId = String(row.id ?? '');
  const matchingItems: CartItem[] = (Array.isArray(itemRows) ? itemRows : [])
    .filter((item) => String(item.order_id ?? '') === orderId)
    .map((item) => ({
      productId: String(item.product_id ?? item.sku ?? item.id ?? ''),
      sku: String(item.sku ?? ''),
      name: String(item.product_name ?? 'Sản phẩm'),
      categoryLabel: '',
      unit: String(item.unit ?? 'Cái'),
      variant: String(item.variant ?? 'Tiêu chuẩn'),
      unitPrice: Number(item.unit_price ?? 0),
      costPrice:
        item.cost_price !== undefined &&
        item.cost_price !== null &&
        Number.isFinite(Number(item.cost_price))
          ? Math.max(0, Number(item.cost_price))
          : undefined,
      quantity: Number(item.quantity ?? 1),
      conversionFactor: Math.max(0.01, Number(item.conversion_factor ?? 1) || 1),
      discountPercent: Math.max(0, Number(item.discount_percent ?? 0) || 0),
      discountAmount: Math.max(0, Number(item.discount_amount ?? 0) || 0),
      image: typeof item.image_url === 'string' ? item.image_url : '',
    }));

  const createdAtIso =
    typeof row.created_at === 'string' ? row.created_at : undefined;
  const isConfirmed = Boolean(row.is_confirmed);
  const status = normalizeLifecycleStatus(row.status, isConfirmed);
  const isDelivered =
    typeof row.is_delivered === 'boolean'
      ? row.is_delivered
      : status === 'completed';

  const extraFees = normalizeExtraFees(row.extra_fees);
  const extraFeeTotal =
    row.extra_fee_total !== undefined && row.extra_fee_total !== null
      ? Math.max(0, Math.round(Number(row.extra_fee_total) || 0))
      : sumExtraFees(extraFees);
  const total = Number(row.total_amount ?? row.subtotal ?? 0);
  const isPaid = Boolean(row.is_paid);
  const paidAmount =
    row.paid_amount !== undefined && row.paid_amount !== null
      ? Math.max(0, Math.round(Number(row.paid_amount) || 0))
      : isPaid
        ? total
        : 0;

  return {
    id: orderId || undefined,
    orderCode: String(row.order_code ?? ''),
    customerId:
      typeof row.customer_id === 'string' && row.customer_id
        ? row.customer_id
        : null,
    createdAt: createdAtIso ? formatDisplayDateTime(createdAtIso) : '',
    createdAtIso,
    customerName: String(row.customer_name ?? ''),
    phone: String(row.phone ?? ''),
    address: String(row.address ?? ''),
    note: String(row.note ?? ''),
    deliveryMethod: row.delivery_method === 'pickup' ? 'pickup' : 'delivery',
    paymentMethod: normalizePaymentMethod(row.payment_method),
    items: matchingItems,
    subtotal: Number(row.subtotal ?? row.total_amount ?? 0),
    discountAmount: Number(row.discount_amount ?? 0),
    shippingFee: Number(row.shipping_fee ?? 0),
    extraFees,
    extraFeeTotal,
    paidAmount,
    total,
    status,
    isConfirmed,
    isDelivered,
    isPaid,
    confirmedAt:
      typeof row.confirmed_at === 'string' ? row.confirmed_at : null,
    deliveredAt:
      typeof row.delivered_at === 'string' ? row.delivered_at : null,
    paidAt: typeof row.paid_at === 'string' ? row.paid_at : null,
    confirmedByEmail:
      typeof row.confirmed_by_email === 'string' ? row.confirmed_by_email : '',
    deliveredByEmail:
      typeof row.delivered_by_email === 'string' ? row.delivered_by_email : '',
    paidByEmail:
      typeof row.paid_by_email === 'string' ? row.paid_by_email : '',
    syncedToSupabase: true,
    orderType: row.order_type === 'wholesale' ? 'wholesale' : 'retail',
    orderSource:
      row.order_source === 'storefront' ||
      row.order_source === 'pos' ||
      row.order_source === 'wholesale'
        ? row.order_source
        : undefined,
    priceTierId:
      typeof row.price_tier_id === 'string' && row.price_tier_id
        ? row.price_tier_id
        : null,
    priceTierName:
      typeof row.price_tier_name === 'string' && row.price_tier_name
        ? row.price_tier_name
        : undefined,
  };
}

export type ConfirmFilter = 'all' | 'confirmed' | 'unconfirmed';
export type DeliveryFilter = 'all' | 'delivered' | 'undelivered';
export type PayFilter =
  | 'all'
  | 'paid'
  | 'paid_cash'
  | 'paid_transfer'
  | 'unpaid';
export type LifecycleFilter = 'all' | OrderLifecycleStatus;

export interface FilterOrdersOptions {
  query: string;
  customerId?: string | null;
  customerPhone?: string;
  confirmFilter: ConfirmFilter;
  deliveryFilter?: DeliveryFilter;
  payFilter: PayFilter;
  statusFilter?: LifecycleFilter;
  dateFrom?: string;
  dateTo?: string;
  userRole?: UserRole;
  referenceDate?: Date;
}

function normalizePhoneDigits(phone: string | undefined | null): string {
  return String(phone ?? '').replace(/[^\d]/g, '');
}

export function filterOrders(
  orders: OrderRecord[],
  options: FilterOrdersOptions,
): OrderRecord[] {
  const normQuery = normalizeVietnameseText(options.query);
  const targetCustomerId = (options.customerId ?? '').trim();
  const targetCustomerPhone = normalizePhoneDigits(options.customerPhone);
  const effectiveFrom =
    options.userRole === 'staff' || options.dateFrom
      ? clampOrderFromDateForRole(
          options.dateFrom ?? '',
          options.userRole,
          options.referenceDate,
        )
      : '';
  const parsedFromMs = effectiveFrom ? new Date(effectiveFrom).getTime() : NaN;
  const hasValidFrom = Number.isFinite(parsedFromMs);

  const parsedToBaseMs = options.dateTo ? new Date(options.dateTo).getTime() : NaN;
  const hasValidTo = Number.isFinite(parsedToBaseMs);
  const parsedToMs = hasValidTo ? parsedToBaseMs + 59_999 : NaN;

  return orders
    .filter((order) => {
      if (targetCustomerId) {
        const idMatches = order.customerId === targetCustomerId;
        const legacyPhoneMatches =
          !order.customerId &&
          Boolean(targetCustomerPhone) &&
          normalizePhoneDigits(order.phone) === targetCustomerPhone;
        if (!idMatches && !legacyPhoneMatches) {
          return false;
        }
      }
      if (hasValidFrom || hasValidTo) {
        const ts = parseOrderTimestamp(order);
        if (ts === null) return false;
        if (hasValidFrom && ts < parsedFromMs) return false;
        if (hasValidTo && ts > parsedToMs) return false;
      }

      if (options.confirmFilter === 'confirmed' && !order.isConfirmed) {
        return false;
      }
      if (options.confirmFilter === 'unconfirmed' && order.isConfirmed) {
        return false;
      }
      if (options.deliveryFilter === 'delivered' && !order.isDelivered) {
        return false;
      }
      if (options.deliveryFilter === 'undelivered' && order.isDelivered) {
        return false;
      }
      if (options.payFilter === 'paid' && !order.isPaid) {
        return false;
      }
      if (
        options.payFilter === 'paid_cash' &&
        (!order.isPaid || !isCashPaymentMethod(order.paymentMethod))
      ) {
        return false;
      }
      if (
        options.payFilter === 'paid_transfer' &&
        (!order.isPaid || isCashPaymentMethod(order.paymentMethod))
      ) {
        return false;
      }
      if (options.payFilter === 'unpaid' && order.isPaid) {
        return false;
      }
      if (options.statusFilter && options.statusFilter !== 'all') {
        const resolvedStatus = normalizeLifecycleStatus(
          order.status,
          order.isConfirmed,
        );
        if (resolvedStatus !== options.statusFilter) {
          return false;
        }
      }
      if (!normQuery) {
        return true;
      }
      const itemsText = order.items
        .map((item) => `${item.name} ${item.sku} ${item.variant}`)
        .join(' ');
      const haystack = normalizeVietnameseText(
        `${order.orderCode} ${order.customerName} ${order.phone} ${order.address} ${order.note} ${itemsText}`,
      );
      return haystack.includes(normQuery);
    })
    .sort((a, b) => {
      const timeA = parseOrderTimestamp(a) ?? 0;
      const timeB = parseOrderTimestamp(b) ?? 0;
      return timeB - timeA;
    });
}

function getSupabaseOrderConfig() {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
  const ordersTable =
    import.meta.env.VITE_SUPABASE_ORDERS_TABLE?.trim() || 'orders';
  const orderItemsTable =
    import.meta.env.VITE_SUPABASE_ORDER_ITEMS_TABLE?.trim() || 'order_items';

  return { supabaseUrl, supabaseAnonKey, ordersTable, orderItemsTable };
}

export function hasSupabaseOrderConfig(): boolean {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseOrderConfig();
  return Boolean(supabaseUrl && supabaseAnonKey);
}

export async function getAdminSession(): Promise<{
  email: string | null;
  configured: boolean;
}> {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseOrderConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { email: null, configured: false };
  }
  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data } = await supabase.auth.getSession();
    return {
      email: data.session?.user?.email ?? null,
      configured: true,
    };
  } catch {
    return { email: null, configured: true };
  }
}

export function onAdminAuthChange(
  callback: (email: string | null) => void,
): () => void {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseOrderConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return () => {};
  }
  const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange(
    (_event: AuthChangeEvent, session: Session | null) => {
      callback(session?.user?.email ?? null);
    },
  );
  return () => subscription.unsubscribe();
}

export async function signInAdmin(
  email: string,
  password: string,
): Promise<{ email: string | null; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseOrderConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      email: null,
      errorMessage: 'Chưa cấu hình kết nối Supabase (.env).',
    };
  }
  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error || !data.user) {
      return {
        email: null,
        errorMessage:
          error?.message === 'Invalid login credentials'
            ? 'Email hoặc mật khẩu quản trị chưa đúng.'
            : error?.message ?? 'Không thể đăng nhập.',
      };
    }
    return { email: data.user.email ?? email.trim() };
  } catch (err) {
    return {
      email: null,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi kết nối khi đăng nhập',
    };
  }
}

export async function signOutAdmin(): Promise<void> {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseOrderConfig();
  if (!supabaseUrl || !supabaseAnonKey) return;
  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    await supabase.auth.signOut();
  } catch {
    // Ignore signout errors
  }
}

export async function createOrderInSupabase(order: OrderRecord): Promise<{
  order: OrderRecord;
  synced: boolean;
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey, ordersTable } =
    getSupabaseOrderConfig();

  if (!supabaseUrl || !supabaseAnonKey) {
    return { order, synced: false };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const itemPayloads = order.items.map((item) => ({
      product_id: isValidUuid(item.productId) ? item.productId : null,
      sku: item.sku,
      product_name: item.name,
      variant: item.variant,
      unit: item.unit,
      unit_price: item.unitPrice,
      cost_price:
        item.costPrice !== undefined && Number.isFinite(Number(item.costPrice))
          ? Math.max(0, Number(item.costPrice))
          : null,
      quantity: item.quantity,
      conversion_factor: Math.max(0.01, Number(item.conversionFactor ?? 1) || 1),
      discount_percent: Math.max(0, Number(item.discountPercent ?? 0) || 0),
      discount_amount: Math.max(0, Number(item.discountAmount ?? 0) || 0),
      line_total: item.unitPrice * item.quantity,
      image_url: item.image || null,
    }));

    const baseRpcParams = {
      p_order_code: order.orderCode,
      p_customer_name: order.customerName,
      p_phone: order.phone,
      p_delivery_method: order.deliveryMethod,
      p_address: order.address,
      p_note: order.note,
      p_payment_method: order.paymentMethod,
      p_items: itemPayloads,
    };

    const normalizedExtraFees = normalizeExtraFees(order.extraFees);

    // Gọi RPC SECURITY DEFINER để tạo cả orders + order_items + khách hàng
    const customerIdParam = isValidUuid(order.customerId)
      ? order.customerId
      : null;

    let rpcRes = await supabase.rpc('create_public_order', {
      ...baseRpcParams,
      p_discount_amount: Math.max(0, Number(order.discountAmount ?? 0)),
      p_mark_confirmed: Boolean(order.isConfirmed),
      p_mark_paid: Boolean(order.isPaid),
      p_status: order.status ?? 'pending',
      p_mark_delivered: Boolean(order.isDelivered),
      p_extra_fees: normalizedExtraFees,
      p_customer_id: customerIdParam,
      p_order_source: order.orderSource ?? null,
    });

    // Tương thích ngược với DB 15, 14, 13, 12 hoặc 8 tham số
    if (
      rpcRes.error &&
      /function|parameter|create_public_order|p_order_source/i.test(rpcRes.error.message)
    ) {
      rpcRes = await supabase.rpc('create_public_order', {
        ...baseRpcParams,
        p_discount_amount: Math.max(0, Number(order.discountAmount ?? 0)),
        p_mark_confirmed: Boolean(order.isConfirmed),
        p_mark_paid: Boolean(order.isPaid),
        p_status: order.status ?? 'pending',
        p_mark_delivered: Boolean(order.isDelivered),
        p_extra_fees: normalizedExtraFees,
        p_customer_id: customerIdParam,
      });
    }

    if (
      rpcRes.error &&
      /function|parameter|create_public_order|p_customer_id/i.test(rpcRes.error.message)
    ) {
      rpcRes = await supabase.rpc('create_public_order', {
        ...baseRpcParams,
        p_discount_amount: Math.max(0, Number(order.discountAmount ?? 0)),
        p_mark_confirmed: Boolean(order.isConfirmed),
        p_mark_paid: Boolean(order.isPaid),
        p_status: order.status ?? 'pending',
        p_mark_delivered: Boolean(order.isDelivered),
        p_extra_fees: normalizedExtraFees,
      });
    }

    if (
      rpcRes.error &&
      /function|parameter|create_public_order|p_extra_fees/i.test(rpcRes.error.message)
    ) {
      rpcRes = await supabase.rpc('create_public_order', {
        ...baseRpcParams,
        p_discount_amount: Math.max(0, Number(order.discountAmount ?? 0)),
        p_mark_confirmed: Boolean(order.isConfirmed),
        p_mark_paid: Boolean(order.isPaid),
        p_status: order.status ?? 'pending',
        p_mark_delivered: Boolean(order.isDelivered),
      });
    }

    if (
      rpcRes.error &&
      /function|parameter|create_public_order/i.test(rpcRes.error.message)
    ) {
      rpcRes = await supabase.rpc('create_public_order', {
        ...baseRpcParams,
        p_discount_amount: Math.max(0, Number(order.discountAmount ?? 0)),
        p_mark_confirmed: Boolean(order.isConfirmed),
        p_mark_paid: Boolean(order.isPaid),
        p_status: order.status ?? 'pending',
      });
    }

    if (
      rpcRes.error &&
      /function|parameter|create_public_order/i.test(rpcRes.error.message)
    ) {
      rpcRes = await supabase.rpc('create_public_order', baseRpcParams);
      if (!rpcRes.error && rpcRes.data && (order.isConfirmed || order.isPaid || order.isDelivered)) {
        const rpcData = rpcRes.data as Record<string, unknown>;
        const orderUuid = String(rpcData.id ?? '');
        await updateOrderStatusInSupabase(
          { ...order, id: orderUuid || order.id },
          {
            isConfirmed: order.isConfirmed,
            isDelivered: order.isDelivered,
            isPaid: order.isPaid,
            status: order.status,
          },
        );
      }
    }

    if (
      rpcRes.error &&
      normalizePaymentMethod(order.paymentMethod) === 'cash' &&
      /orders_payment_method_check|check constraint/i.test(rpcRes.error.message)
    ) {
      rpcRes = await supabase.rpc('create_public_order', {
        ...baseRpcParams,
        p_payment_method: 'cod',
        p_discount_amount: Math.max(0, Number(order.discountAmount ?? 0)),
        p_mark_confirmed: Boolean(order.isConfirmed),
        p_mark_paid: Boolean(order.isPaid),
        p_status: order.status ?? 'pending',
        p_mark_delivered: Boolean(order.isDelivered),
        p_extra_fees: normalizedExtraFees,
        p_customer_id: customerIdParam,
      });
    }

    if (!rpcRes.error && rpcRes.data) {
      const rpcData = rpcRes.data as Record<string, unknown>;
      const orderUuid = String(rpcData.id ?? '');
      const returnedCustomerId =
        typeof rpcData.customer_id === 'string' && rpcData.customer_id
          ? rpcData.customer_id
          : order.customerId ?? null;
      return {
        order: {
          ...order,
          id: orderUuid || order.id,
          customerId: returnedCustomerId,
          status: order.status ?? 'pending',
          syncedToSupabase: true,
        },
        synced: true,
      };
    }

    // Fallback: nếu DB chưa chạy hàm RPC mới thì thử insert trực tiếp bảng orders
    const insertPayload = {
      order_code: order.orderCode,
      customer_name: order.customerName,
      phone: order.phone,
      delivery_method: order.deliveryMethod,
      address: order.address,
      note: order.note,
      payment_method: order.paymentMethod,
      subtotal: order.subtotal,
      discount_amount: Math.max(0, Number(order.discountAmount ?? 0)),
      shipping_fee: order.shippingFee,
      total_amount: order.total,
      status: order.status ?? 'pending',
      is_confirmed: Boolean(order.isConfirmed),
      is_delivered: Boolean(order.isDelivered),
      is_paid: Boolean(order.isPaid),
      confirmed_at: order.confirmedAt ?? null,
      delivered_at: order.deliveredAt ?? null,
      paid_at: order.paidAt ?? null,
    };

    let { error: insertErr } = await supabase.from(ordersTable).insert(insertPayload);

    if (
      insertErr &&
      normalizePaymentMethod(order.paymentMethod) === 'cash' &&
      /orders_payment_method_check|check constraint/i.test(insertErr.message)
    ) {
      const retryInsert = await supabase
        .from(ordersTable)
        .insert({ ...insertPayload, payment_method: 'cod' });
      insertErr = retryInsert.error;
    }

    if (insertErr) {
      return {
        order,
        synced: false,
        errorMessage: rpcRes.error?.message ?? insertErr.message,
      };
    }

    return {
      order: {
        ...order,
        status: order.status ?? 'pending',
        syncedToSupabase: true,
      },
      synced: true,
    };
  } catch (err) {
    return {
      order,
      synced: false,
      errorMessage: err instanceof Error ? err.message : 'Lỗi kết nối Supabase',
    };
  }
}

const STAFF_SAFE_ORDER_ITEM_COLUMNS =
  'id, order_id, product_id, sku, product_name, variant, unit, unit_price, quantity, conversion_factor, discount_percent, discount_amount, line_total, image_url, created_at';

export async function fetchOrdersFromSupabase(userRole?: UserRole): Promise<{
  orders: OrderRecord[];
  source: 'supabase' | 'local';
  errorMessage?: string;
}> {
  const localOrders = userRole
    ? scrubOrderCostPricesForRole(loadStoredOrders(), userRole)
    : loadStoredOrders();
  const { supabaseUrl, supabaseAnonKey, ordersTable, orderItemsTable } =
    getSupabaseOrderConfig();

  if (!supabaseUrl || !supabaseAnonKey) {
    return { orders: localOrders, source: 'local' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      return {
        orders: localOrders,
        source: 'local',
        errorMessage: 'Cần đăng nhập tài khoản quản trị để đồng bộ đơn hàng từ Supabase.',
      };
    }

    const isStaff = userRole === 'staff';
    const staffMinIso = isStaff
      ? new Date(getStaffMinOrderDateTime()).toISOString()
      : null;

    const ordersPromise = staffMinIso
      ? supabase
          .from(ordersTable)
          .select('*')
          .gte('created_at', staffMinIso)
          .order('created_at', { ascending: false })
      : supabase
          .from(ordersTable)
          .select('*')
          .order('created_at', { ascending: false });

    const fetchItemsForRole = async () => {
      if (!isStaff) {
        return supabase.from(orderItemsTable).select('*');
      }
      const staffViewRes = await supabase
        .from('staff_order_items')
        .select('*');
      if (
        staffViewRes.error &&
        /staff_order_items|does not exist|schema cache/i.test(
          staffViewRes.error.message,
        )
      ) {
        return supabase
          .from(orderItemsTable)
          .select(STAFF_SAFE_ORDER_ITEM_COLUMNS);
      }
      return staffViewRes;
    };

    const [ordersRes, itemsRes] = await Promise.all([
      ordersPromise,
      fetchItemsForRole(),
    ]);

    if (ordersRes.error) {
      return {
        orders: localOrders,
        source: 'local',
        errorMessage: `Chưa đọc được bảng ${ordersTable} trên Supabase (${ordersRes.error.message}). Đang hiển thị đơn hàng lưu trên thiết bị.`,
      };
    }

    const mappedRemote = (ordersRes.data ?? []).map((row) =>
      mapSupabaseOrderRow(
        row as Record<string, unknown>,
        (itemsRes.data ?? []) as Record<string, unknown>[],
      ),
    );

    const merged = mergeOrders(mappedRemote, localOrders, {
      dropMissingSynced: true,
    });
    const roleSafeOrders = userRole
      ? scrubOrderCostPricesForRole(merged, userRole)
      : merged;
    saveStoredOrders(roleSafeOrders);
    return { orders: roleSafeOrders, source: 'supabase' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi kết nối Supabase';
    return {
      orders: localOrders,
      source: 'local',
      errorMessage: `Không thể đồng bộ đơn hàng từ Supabase (${msg}). Đang hiển thị dữ liệu trên thiết bị.`,
    };
  }
}

export async function updateOrderStatusInSupabase(
  order: OrderRecord,
  patch: {
    isConfirmed?: boolean;
    isDelivered?: boolean;
    isPaid?: boolean;
    paymentMethod?: PaymentMethod;
    status?: OrderLifecycleStatus;
  },
): Promise<{ synced: boolean; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, ordersTable } =
    getSupabaseOrderConfig();

  if (!supabaseUrl || !supabaseAnonKey) {
    return { synced: false };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      return {
        synced: false,
        errorMessage: 'Phiên đăng nhập quản trị đã hết hạn.',
      };
    }

    const updateBody: Record<string, unknown> = {};
    const nowIso = new Date().toISOString();

    if (typeof patch.isConfirmed === 'boolean') {
      updateBody.is_confirmed = patch.isConfirmed;
      updateBody.confirmed_at = patch.isConfirmed ? nowIso : null;
    }
    if (typeof patch.isDelivered === 'boolean') {
      updateBody.is_delivered = patch.isDelivered;
      updateBody.delivered_at = patch.isDelivered ? nowIso : null;
    }
    if (typeof patch.isPaid === 'boolean') {
      updateBody.is_paid = patch.isPaid;
      updateBody.paid_at = patch.isPaid ? nowIso : null;
      updateBody.paid_amount = patch.isPaid ? Math.max(0, Number(order.total) || 0) : 0;
    }
    if (typeof patch.paymentMethod === 'string') {
      updateBody.payment_method = normalizePaymentMethod(patch.paymentMethod);
    }
    if (patch.status) {
      updateBody.status = patch.status;
    }

    const runUpdate = async (body: Record<string, unknown>) => {
      const query = supabase.from(ordersTable).update(body);
      return order.id
        ? await query.eq('id', order.id)
        : await query.eq('order_code', order.orderCode);
    };

    let { error } = await runUpdate(updateBody);

    if (
      error &&
      /is_delivered|delivered_at|paid_amount/i.test(error.message)
    ) {
      const fallbackBody = { ...updateBody };
      if (/is_delivered|delivered_at/i.test(error.message)) {
        delete fallbackBody.is_delivered;
        delete fallbackBody.delivered_at;
      }
      if (/paid_amount/i.test(error.message)) {
        delete fallbackBody.paid_amount;
      }
      const retry = await runUpdate(fallbackBody);
      error = retry.error;
    }

    if (
      error &&
      updateBody.payment_method === 'cash' &&
      /orders_payment_method_check|check constraint/i.test(error.message)
    ) {
      const retry = await runUpdate({ ...updateBody, payment_method: 'cod' });
      error = retry.error;
    }

    if (error) {
      return { synced: false, errorMessage: error.message };
    }
    return { synced: true };
  } catch (err) {
    return {
      synced: false,
      errorMessage: err instanceof Error ? err.message : 'Lỗi cập nhật trạng thái',
    };
  }
}

export async function updateOrderInSupabase(order: OrderRecord): Promise<{
  order: OrderRecord;
  synced: boolean;
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey, ordersTable } =
    getSupabaseOrderConfig();

  if (!supabaseUrl || !supabaseAnonKey) {
    return { order, synced: false };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      return {
        order,
        synced: false,
        errorMessage: 'Phiên đăng nhập quản trị đã hết hạn.',
      };
    }

    const itemPayloads = order.items.map((item) => ({
      product_id: isValidUuid(item.productId) ? item.productId : null,
      sku: item.sku,
      product_name: item.name,
      variant: item.variant,
      unit: item.unit,
      unit_price: item.unitPrice,
      cost_price:
        item.costPrice !== undefined && Number.isFinite(Number(item.costPrice))
          ? Math.max(0, Number(item.costPrice))
          : null,
      quantity: item.quantity,
      conversion_factor: Math.max(0.01, Number(item.conversionFactor ?? 1) || 1),
      discount_percent: Math.max(0, Number(item.discountPercent ?? 0) || 0),
      discount_amount: Math.max(0, Number(item.discountAmount ?? 0) || 0),
      line_total: item.unitPrice * item.quantity,
      image_url: item.image || null,
    }));

    const normalizedExtraFees = normalizeExtraFees(order.extraFees);
    const customerIdParam = isValidUuid(order.customerId)
      ? order.customerId
      : null;
    const baseUpdateParams = {
      p_order_id: isValidUuid(order.id) ? order.id : null,
      p_order_code: order.orderCode,
      p_customer_name: order.customerName,
      p_phone: order.phone,
      p_delivery_method: order.deliveryMethod,
      p_address: order.address,
      p_note: order.note,
      p_payment_method: order.paymentMethod,
      p_items: itemPayloads,
      p_discount_amount: Math.max(0, Number(order.discountAmount ?? 0)),
      p_mark_confirmed: Boolean(order.isConfirmed),
      p_mark_delivered: Boolean(order.isDelivered),
      p_mark_paid: Boolean(order.isPaid),
      p_status: order.status ?? 'pending',
    };

    let { data, error } = await supabase.rpc('update_public_order', {
      ...baseUpdateParams,
      p_extra_fees: normalizedExtraFees,
      p_customer_id: customerIdParam,
    });

    if (
      error &&
      /function|parameter|update_public_order|p_customer_id/i.test(error.message)
    ) {
      const retry = await supabase.rpc('update_public_order', {
        ...baseUpdateParams,
        p_extra_fees: normalizedExtraFees,
      });
      data = retry.data;
      error = retry.error;
    }

    if (
      error &&
      /function|parameter|update_public_order|p_extra_fees/i.test(error.message)
    ) {
      const retry = await supabase.rpc('update_public_order', baseUpdateParams);
      data = retry.data;
      error = retry.error;
    }

    if (
      error &&
      normalizePaymentMethod(order.paymentMethod) === 'cash' &&
      /orders_payment_method_check|check constraint/i.test(error.message)
    ) {
      const retry = await supabase.rpc('update_public_order', {
        ...baseUpdateParams,
        p_payment_method: 'cod',
        p_extra_fees: normalizedExtraFees,
        p_customer_id: customerIdParam,
      });
      data = retry.data;
      error = retry.error;
    }

    if (!error && data) {
      const rpcData = data as Record<string, unknown>;
      const orderUuid = String(rpcData.id ?? order.id ?? '');
      const returnedCustomerId =
        typeof rpcData.customer_id === 'string' && rpcData.customer_id
          ? rpcData.customer_id
          : order.customerId ?? null;
      return {
        order: {
          ...order,
          id: orderUuid || order.id,
          customerId: returnedCustomerId,
          syncedToSupabase: true,
        },
        synced: true,
      };
    }

    // Fallback if DB hasn't run upgrade_schema_03.sql yet: update header fields on orders
    if (error && /function|update_public_order/i.test(error.message)) {
      const fallbackUpdateBody = {
        customer_name: order.customerName,
        phone: order.phone,
        delivery_method: order.deliveryMethod,
        address: order.address,
        note: order.note,
        payment_method: order.paymentMethod,
        subtotal: order.subtotal,
        discount_amount: Math.max(0, Number(order.discountAmount ?? 0)),
        total_amount: order.total,
        status: order.status ?? 'pending',
        is_confirmed: Boolean(order.isConfirmed),
        is_paid: Boolean(order.isPaid),
      };
      const runFallbackUpdate = async (body: Record<string, unknown>) => {
        const query = supabase.from(ordersTable).update(body);
        return order.id
          ? await query.eq('id', order.id)
          : await query.eq('order_code', order.orderCode);
      };
      let fallbackRes = await runFallbackUpdate(fallbackUpdateBody);
      if (
        fallbackRes.error &&
        normalizePaymentMethod(order.paymentMethod) === 'cash' &&
        /orders_payment_method_check|check constraint/i.test(fallbackRes.error.message)
      ) {
        fallbackRes = await runFallbackUpdate({
          ...fallbackUpdateBody,
          payment_method: 'cod',
        });
      }

      if (!fallbackRes.error) {
        return {
          order: { ...order, syncedToSupabase: true },
          synced: true,
          errorMessage:
            'Đã cập nhật thông tin chung, nhưng cần chạy db_creat/upgrade_schema_03.sql để đồng bộ sửa chi tiết mặt hàng trên Supabase.',
        };
      }
    }

    return {
      order,
      synced: false,
      errorMessage: error?.message ?? 'Không thể cập nhật đơn hàng',
    };
  } catch (err) {
    return {
      order,
      synced: false,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi cập nhật đơn hàng trên Supabase',
    };
  }
}

export type BulkOrderAction =
  | 'confirm'
  | 'unconfirm'
  | 'deliver'
  | 'undeliver'
  | 'pay'
  | 'pay_cash'
  | 'pay_transfer'
  | 'unpay'
  | 'cancel'
  | 'reopen'
  | 'edit_meta';

export async function bulkUpdateOrdersInSupabase(
  orders: OrderRecord[],
  action: BulkOrderAction,
  meta?: {
    note?: string;
    deliveryMethod?: DeliveryMethod;
    paymentMethod?: PaymentMethod;
  },
): Promise<{
  ok: boolean;
  updatedCount: number;
  errorMessage?: string;
}> {
  const remoteUuids = Array.from(
    new Set(
      orders
        .map((o) => o.id?.trim() ?? '')
        .filter((id) => isValidUuid(id)),
    ),
  );
  const { supabaseUrl, supabaseAnonKey, ordersTable } = getSupabaseOrderConfig();

  if (!supabaseUrl || !supabaseAnonKey || remoteUuids.length === 0) {
    return { ok: true, updatedCount: orders.length };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      return {
        ok: false,
        updatedCount: 0,
        errorMessage: 'Phiên đăng nhập quản trị đã hết hạn.',
      };
    }

    const { data, error } = await supabase.rpc('bulk_update_orders_status', {
      p_order_ids: remoteUuids,
      p_action: action,
      p_note: meta?.note !== undefined ? meta.note : null,
      p_delivery_method: meta?.deliveryMethod ?? null,
      p_payment_method: meta?.paymentMethod ?? null,
    });

    if (!error) {
      const resObj = (data ?? {}) as Record<string, unknown>;
      return {
        ok: true,
        updatedCount: Number(resObj.updated_count ?? remoteUuids.length),
      };
    }

    if (
      /bulk_update_orders_status|function|schema cache|không hợp lệ/i.test(
        error.message,
      )
    ) {
      if (action === 'edit_meta') {
        const updateBody: Record<string, unknown> = {};
        if (meta?.note !== undefined) updateBody.note = meta.note;
        if (meta?.deliveryMethod) updateBody.delivery_method = meta.deliveryMethod;
        if (meta?.paymentMethod) updateBody.payment_method = meta.paymentMethod;
        if (Object.keys(updateBody).length > 0) {
          const fallbackRes = await supabase
            .from(ordersTable)
            .update(updateBody)
            .in('id', remoteUuids);
          if (fallbackRes.error) {
            return { ok: false, updatedCount: 0, errorMessage: fallbackRes.error.message };
          }
        }
        return { ok: true, updatedCount: remoteUuids.length };
      }

      const patchForAction = (order: OrderRecord) => {
        if (action === 'confirm') {
          return {
            isConfirmed: true,
            status: deriveOrderLifecycleStatus({
              isConfirmed: true,
              isDelivered: order.isDelivered,
              isPaid: order.isPaid,
              currentStatus: order.status,
            }),
          };
        }
        if (action === 'unconfirm') {
          return {
            isConfirmed: false,
            status: deriveOrderLifecycleStatus({
              isConfirmed: false,
              isDelivered: order.isDelivered,
              isPaid: order.isPaid,
              currentStatus: order.status,
            }),
          };
        }
        if (action === 'deliver') {
          return {
            isConfirmed: true,
            isDelivered: true,
            status: deriveOrderLifecycleStatus({
              isConfirmed: true,
              isDelivered: true,
              isPaid: order.isPaid,
              currentStatus: order.status,
            }),
          };
        }
        if (action === 'undeliver') {
          return {
            isDelivered: false,
            status: deriveOrderLifecycleStatus({
              isConfirmed: order.isConfirmed,
              isDelivered: false,
              isPaid: order.isPaid,
              currentStatus: order.status,
            }),
          };
        }
        if (action === 'pay') {
          return {
            isPaid: true,
            status: deriveOrderLifecycleStatus({
              isConfirmed: order.isConfirmed,
              isDelivered: order.isDelivered,
              isPaid: true,
              currentStatus: order.status,
            }),
          };
        }
        if (action === 'pay_cash') {
          return {
            isPaid: true,
            paymentMethod: 'cash' as PaymentMethod,
            status: deriveOrderLifecycleStatus({
              isConfirmed: order.isConfirmed,
              isDelivered: order.isDelivered,
              isPaid: true,
              currentStatus: order.status,
            }),
          };
        }
        if (action === 'pay_transfer') {
          return {
            isPaid: true,
            paymentMethod: 'transfer' as PaymentMethod,
            status: deriveOrderLifecycleStatus({
              isConfirmed: order.isConfirmed,
              isDelivered: order.isDelivered,
              isPaid: true,
              currentStatus: order.status,
            }),
          };
        }
        if (action === 'unpay') {
          return {
            isPaid: false,
            status: deriveOrderLifecycleStatus({
              isConfirmed: order.isConfirmed,
              isDelivered: order.isDelivered,
              isPaid: false,
              currentStatus: order.status,
            }),
          };
        }
        if (action === 'cancel') return { status: 'cancelled' as OrderLifecycleStatus };
        return {
          status: deriveOrderLifecycleStatus({
            isConfirmed: order.isConfirmed,
            isDelivered: order.isDelivered,
            isPaid: order.isPaid,
            currentStatus: 'pending',
          }),
        };
      };

      const targetOrders = orders.filter((o) => o.id && isValidUuid(o.id));
      for (const ord of targetOrders) {
        const res = await updateOrderStatusInSupabase(ord, patchForAction(ord));
        if (res.errorMessage) {
          return { ok: false, updatedCount: 0, errorMessage: res.errorMessage };
        }
      }
      return { ok: true, updatedCount: targetOrders.length };
    }

    return { ok: false, updatedCount: 0, errorMessage: error.message };
  } catch (err) {
    return {
      ok: false,
      updatedCount: 0,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi cập nhật hàng loạt đơn hàng',
    };
  }
}

export async function bulkDeleteOrdersAutoStockInSupabase(
  orders: OrderRecord[],
): Promise<{
  ok: boolean;
  deletedCount: number;
  adjustedProductCount: number;
  deletedVoucherCount: number;
  errorMessage?: string;
}> {
  const orderIds = orders.map((o) => o.id ?? '').filter(Boolean);
  const orderCodes = orders.map((o) => o.orderCode).filter(Boolean);
  const remoteUuids = Array.from(
    new Set(orderIds.map((id) => id.trim()).filter((id) => isValidUuid(id))),
  );

  const { supabaseUrl, supabaseAnonKey } = getSupabaseOrderConfig();
  if (!supabaseUrl || !supabaseAnonKey || remoteUuids.length === 0) {
    removeOrdersFromStoredCache(orderIds, orderCodes);
    const existingDeleted = loadStoredDeletedOrders();
    const localArchives = orders.map((ord) => buildLocalDeletedOrderRecord(ord));
    saveStoredDeletedOrders([...localArchives, ...existingDeleted]);
    return {
      ok: true,
      deletedCount: orders.length,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
    };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase.rpc('bulk_delete_orders_auto_stock', {
      p_order_ids: remoteUuids,
    });

    if (error) {
      return {
        ok: false,
        deletedCount: 0,
        adjustedProductCount: 0,
        deletedVoucherCount: 0,
        errorMessage: /bulk_delete_orders_auto_stock|function|schema cache/i.test(
          error.message,
        )
          ? 'Cần chạy script db_creat/upgrade_schema_21.sql trong Supabase SQL Editor để hỗ trợ xóa đơn hàng, lưu lịch sử xóa và hoàn tác tồn kho.'
          : error.message,
      };
    }

    removeOrdersFromStoredCache(orderIds, orderCodes);
    const resObj = (data ?? {}) as Record<string, unknown>;
    return {
      ok: true,
      deletedCount: Number(resObj.deleted_count ?? remoteUuids.length),
      adjustedProductCount: Number(resObj.adjusted_products ?? 0),
      deletedVoucherCount: Number(resObj.deleted_vouchers ?? 0),
    };
  } catch (err) {
    return {
      ok: false,
      deletedCount: 0,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi xóa hàng loạt đơn hàng',
    };
  }
}

export function filterDeletedOrders(
  deletedOrders: DeletedOrderRecord[],
  options: {
    query: string;
    dateFrom?: string;
    dateTo?: string;
    userRole?: UserRole;
    referenceDate?: Date;
  },
): DeletedOrderRecord[] {
  const normQuery = normalizeVietnameseText(options.query);
  const effectiveFrom =
    options.userRole === 'staff' || options.dateFrom
      ? clampOrderFromDateForRole(
          options.dateFrom ?? '',
          options.userRole,
          options.referenceDate,
        )
      : '';
  const parsedFromMs = effectiveFrom ? new Date(effectiveFrom).getTime() : NaN;
  const hasValidFrom = Number.isFinite(parsedFromMs);

  const parsedToBaseMs = options.dateTo ? new Date(options.dateTo).getTime() : NaN;
  const hasValidTo = Number.isFinite(parsedToBaseMs);
  const parsedToMs = hasValidTo ? parsedToBaseMs + 59_999 : NaN;

  return deletedOrders
    .filter((entry) => {
      const ts =
        Date.parse(entry.deletedAtIso) ||
        (entry.originalCreatedAtIso ? Date.parse(entry.originalCreatedAtIso) : NaN);
      if (hasValidFrom || hasValidTo) {
        if (!Number.isFinite(ts)) return false;
        if (hasValidFrom && ts < parsedFromMs) return false;
        if (hasValidTo && ts > parsedToMs) return false;
      }
      if (!normQuery) return true;
      const itemsText = entry.items
        .map((item) => `${item.name} ${item.sku} ${item.variant}`)
        .join(' ');
      const haystack = normalizeVietnameseText(
        `${entry.orderCode} ${entry.customerName} ${entry.phone} ${entry.address} ${entry.note} ${entry.deletedByEmail} ${itemsText}`,
      );
      return haystack.includes(normQuery);
    })
    .sort((a, b) => {
      const timeA = Date.parse(a.deletedAtIso) || 0;
      const timeB = Date.parse(b.deletedAtIso) || 0;
      return timeB - timeA;
    });
}

export async function fetchDeletedOrdersFromSupabase(): Promise<{
  deletedOrders: DeletedOrderRecord[];
  source: 'supabase' | 'local';
  errorMessage?: string;
}> {
  const localDeleted = loadStoredDeletedOrders();
  const { supabaseUrl, supabaseAnonKey } = getSupabaseOrderConfig();

  if (!supabaseUrl || !supabaseAnonKey) {
    return { deletedOrders: localDeleted, source: 'local' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      return { deletedOrders: localDeleted, source: 'local' };
    }

    const { data, error } = await supabase
      .from('deleted_orders')
      .select('*')
      .order('deleted_at', { ascending: false })
      .limit(250);

    if (error) {
      return {
        deletedOrders: localDeleted,
        source: 'local',
        errorMessage: /deleted_orders|does not exist|schema cache/i.test(
          error.message,
        )
          ? 'Cần chạy script db_creat/upgrade_schema_21.sql trong Supabase SQL Editor để bật lưu lịch sử và khôi phục đơn đã xóa.'
          : error.message,
      };
    }

    const mapped = (data ?? []).map((row) =>
      mapSupabaseDeletedOrderRow(row as Record<string, unknown>),
    );
    saveStoredDeletedOrders(mapped);
    return { deletedOrders: mapped, source: 'supabase' };
  } catch (err) {
    return {
      deletedOrders: localDeleted,
      source: 'local',
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi tải danh sách đơn đã xóa',
    };
  }
}

export function buildRestoredOrderRecordFromDeleted(
  deletedOrder: DeletedOrderRecord,
  restoredOrderId?: string,
  restoredOrderCode?: string,
): OrderRecord {
  const createdAtIso =
    deletedOrder.originalCreatedAtIso || deletedOrder.deletedAtIso;
  return normalizeOrderRecord({
    id: restoredOrderId || deletedOrder.originalOrderId || undefined,
    orderCode: restoredOrderCode || deletedOrder.orderCode,
    customerId: deletedOrder.customerId ?? null,
    createdAt: formatDisplayDateTime(
      createdAtIso,
      deletedOrder.originalCreatedAt,
    ),
    createdAtIso,
    customerName: deletedOrder.customerName || 'Khách lẻ',
    phone: deletedOrder.phone,
    address: deletedOrder.address,
    note: deletedOrder.note,
    deliveryMethod: deletedOrder.deliveryMethod,
    paymentMethod: deletedOrder.paymentMethod,
    items: deletedOrder.items.map((item) => ({ ...item })),
    subtotal: deletedOrder.subtotal,
    discountAmount: deletedOrder.discountAmount ?? 0,
    shippingFee: deletedOrder.shippingFee ?? 0,
    extraFees: deletedOrder.extraFees,
    extraFeeTotal: deletedOrder.extraFeeTotal,
    paidAmount: 0,
    total: deletedOrder.total,
    status: 'pending',
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
    confirmedAt: null,
    deliveredAt: null,
    paidAt: null,
    confirmedByEmail: '',
    deliveredByEmail: '',
    paidByEmail: '',
    syncedToSupabase: Boolean(restoredOrderId),
    orderType: deletedOrder.orderType,
    orderSource: deletedOrder.orderSource ?? 'pos',
    priceTierId: deletedOrder.priceTierId ?? null,
    priceTierName: deletedOrder.priceTierName,
  });
}

export async function restoreDeletedOrderInSupabase(
  deletedOrder: DeletedOrderRecord,
): Promise<{
  ok: boolean;
  restoredOrder?: OrderRecord;
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseOrderConfig();

  if (!supabaseUrl || !supabaseAnonKey || !isValidUuid(deletedOrder.id)) {
    const existingDeleted = loadStoredDeletedOrders();
    const nextDeleted = existingDeleted.filter(
      (entry) => entry.id !== deletedOrder.id,
    );
    saveStoredDeletedOrders(nextDeleted);

    const restoredOrder = buildRestoredOrderRecordFromDeleted(deletedOrder);
    const existingOrders = loadStoredOrders();
    saveStoredOrders([
      restoredOrder,
      ...existingOrders.filter((o) => o.orderCode !== restoredOrder.orderCode),
    ]);
    return { ok: true, restoredOrder };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      return {
        ok: false,
        errorMessage: 'Phiên đăng nhập quản trị đã hết hạn.',
      };
    }

    const { data, error } = await supabase.rpc('restore_deleted_order', {
      p_deleted_order_id: deletedOrder.id,
    });

    if (error) {
      return {
        ok: false,
        errorMessage: /restore_deleted_order|deleted_orders|schema cache/i.test(
          error.message,
        )
          ? 'Cần chạy script db_creat/upgrade_schema_21.sql trong Supabase SQL Editor để hỗ trợ khôi phục đơn đã xóa.'
          : error.message,
      };
    }

    const resObj = (data ?? {}) as Record<string, unknown>;
    const restoredOrderId =
      typeof resObj.order_id === 'string' && resObj.order_id
        ? resObj.order_id
        : deletedOrder.originalOrderId;
    const restoredOrderCode =
      typeof resObj.order_code === 'string' && resObj.order_code
        ? resObj.order_code
        : deletedOrder.orderCode;

    const restoredOrder = buildRestoredOrderRecordFromDeleted(
      deletedOrder,
      restoredOrderId,
      restoredOrderCode,
    );

    const existingDeleted = loadStoredDeletedOrders();
    saveStoredDeletedOrders(
      existingDeleted.filter((entry) => entry.id !== deletedOrder.id),
    );
    const existingOrders = loadStoredOrders();
    saveStoredOrders([
      restoredOrder,
      ...existingOrders.filter(
        (o) =>
          o.id !== restoredOrder.id && o.orderCode !== restoredOrder.orderCode,
      ),
    ]);

    return { ok: true, restoredOrder };
  } catch (err) {
    return {
      ok: false,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi khôi phục đơn hàng đã xóa',
    };
  }
}

export async function permanentlyDeleteDeletedOrderInSupabase(
  deletedOrder: DeletedOrderRecord,
): Promise<{
  ok: boolean;
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseOrderConfig();

  if (!supabaseUrl || !supabaseAnonKey || !isValidUuid(deletedOrder.id)) {
    const existingDeleted = loadStoredDeletedOrders();
    saveStoredDeletedOrders(
      existingDeleted.filter((entry) => entry.id !== deletedOrder.id),
    );
    return { ok: true };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      return {
        ok: false,
        errorMessage: 'Phiên đăng nhập quản trị đã hết hạn.',
      };
    }

    const { error } = await supabase
      .from('deleted_orders')
      .delete()
      .eq('id', deletedOrder.id);

    if (error) {
      return {
        ok: false,
        errorMessage: /deleted_orders|schema cache/i.test(error.message)
          ? 'Bảng deleted_orders chưa được cấu hình hoặc schema Supabase chưa cập nhật.'
          : error.message,
      };
    }

    const existingDeleted = loadStoredDeletedOrders();
    saveStoredDeletedOrders(
      existingDeleted.filter((entry) => entry.id !== deletedOrder.id),
    );
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Lỗi xóa vĩnh viễn đơn hàng đã xóa',
    };
  }
}

