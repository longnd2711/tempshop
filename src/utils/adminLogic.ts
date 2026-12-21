import type {
  AdminTab,
  CartItem,
  CashVoucherCategory,
  CashVoucherPaymentMethod,
  CashVoucherRecord,
  CashVoucherType,
  CashbookSummary,
  CategoryNode,
  CustomerDebtSummary,
  CustomerRecord,
  ExtraFeeItem,
  OrderRecord,
  PosDraftTab,
  Product,
  ProductStockFilter,
  PurchaseOrderItem,
  PurchaseOrderRecord,
  PurchaseOrderStatus,
  PurchasePackOption,
  RevenueChartBucket,
  RevenueChartSummary,
  RevenueGranularity,
  RevenuePeriodMode,
  SupplierDebtSummary,
  SupplierRecord,
  UserRole,
} from '../types/shop';
import {
  formatDateTime24hWithWeekday,
  formatDateWithWeekday,
  formatOrderCustomerSlug,
  formatShortMonthDay,
  generateUniqueOrderCode,
  generateUniqueTimestampCode,
  getProductActivityTimestamp,
  normalizeVietnameseText,
  resolveValidDate,
  stripOrderCodeCustomerSuffix,
} from './shopLogic';

export function canAccessAdminTab(
  role: UserRole | null | undefined,
  tab: AdminTab,
): boolean {
  if (!role) return false;
  if (role === 'admin') return true;
  if (role === 'manager') return tab !== 'users' && tab !== 'bulk' && tab !== 'settings';
  return tab === 'pos' || tab === 'orders' || tab === 'customers' || tab === 'cashbook';
}

export function getAllowedAdminTabs(
  role: UserRole | null | undefined,
): AdminTab[] {
  if (role === 'admin') {
    return [
      'overview',
      'pos',
      'orders',
      'wholesale',
      'customers',
      'products',
      'purchases',
      'cashbook',
      'users',
      'bulk',
      'settings',
    ];
  }
  if (role === 'manager') {
    return [
      'overview',
      'pos',
      'orders',
      'wholesale',
      'customers',
      'products',
      'purchases',
      'cashbook',
    ];
  }
  if (role === 'staff') return ['pos', 'orders', 'customers', 'cashbook'];
  return [];
}

export interface AdminTabMeta {
  id: AdminTab;
  label: string;
  hash: string;
}

export const ADMIN_TAB_ITEMS: AdminTabMeta[] = [
  { id: 'overview', label: 'Tổng quan', hash: '#/admin/overview' },
  { id: 'pos', label: 'Bán hàng nhiều đơn', hash: '#/admin/pos' },
  { id: 'orders', label: 'Danh sách đơn & doanh thu', hash: '#/admin/orders' },
  { id: 'wholesale', label: 'Xuất bán buôn', hash: '#/admin/wholesale' },
  { id: 'customers', label: 'Khách hàng', hash: '#/admin/customers' },
  { id: 'products', label: 'Quản lý hàng hóa', hash: '#/admin/products' },
  { id: 'purchases', label: 'Nhập hàng', hash: '#/admin/purchases' },
  { id: 'suppliers', label: 'Nhà cung cấp', hash: '#/admin/suppliers' },
  { id: 'cashbook', label: 'Thu Chi & Công nợ', hash: '#/admin/cashbook' },
  { id: 'users', label: 'Người dùng', hash: '#/admin/users' },
  { id: 'bulk', label: 'Quản lý hàng loạt', hash: '#/admin/bulk' },
  { id: 'settings', label: 'Cài đặt shop', hash: '#/admin/settings' },
];

export function getQuickAdminNavItems(
  role: UserRole | null | undefined,
): AdminTabMeta[] {
  const allowed = new Set(getAllowedAdminTabs(role));
  return ADMIN_TAB_ITEMS.filter((item) => allowed.has(item.id));
}

export interface AdminNavGroup {
  id: string;
  label: string;
  items: AdminTabMeta[];
}

export function getAdminNavGroups(
  role: UserRole | null | undefined,
): AdminNavGroup[] {
  const allowedItems = getQuickAdminNavItems(role);

  const allGroups: { id: string; label: string; tabIds: AdminTab[] }[] = [
    {
      id: 'sales',
      label: 'Bán hàng & Đơn',
      tabIds: ['pos', 'orders', 'wholesale'],
    },
    {
      id: 'inventory',
      label: 'Hàng hóa & Kho',
      tabIds: ['products', 'purchases'],
    },
    {
      id: 'management',
      label: 'Quản lý',
      tabIds: ['overview', 'customers', 'cashbook', 'suppliers'],
    },
    {
      id: 'system',
      label: 'Hệ thống & Cài đặt',
      tabIds: ['users', 'bulk', 'settings'],
    },
  ];

  return allGroups
    .map((group) => ({
      id: group.id,
      label: group.label,
      items: group.tabIds
        .map((tabId) => allowedItems.find((item) => item.id === tabId))
        .filter((item): item is AdminTabMeta => item !== undefined),
    }))
    .filter((group) => group.items.length > 0);
}

export function canManageUsers(role: UserRole | null | undefined): boolean {
  return role === 'admin';
}

export function canBulkManageShop(role: UserRole | null | undefined): boolean {
  return role === 'admin';
}

export function canManageShopSettings(role: UserRole | null | undefined): boolean {
  return role === 'admin';
}

export function canManageWholesale(role: UserRole | null | undefined): boolean {
  return role === 'admin' || role === 'manager';
}

export function canManageInventory(role: UserRole | null | undefined): boolean {
  return role === 'admin' || role === 'manager';
}

export function canRecalculateMetrics(role: UserRole | null | undefined): boolean {
  return role === 'admin' || role === 'manager';
}

export function canManageOverview(role: UserRole | null | undefined): boolean {
  return role === 'admin' || role === 'manager';
}

export function canDeleteOrdersForRole(
  role: UserRole | null | undefined,
): boolean {
  return role === 'admin' || role === 'manager';
}

export function canRestoreDeletedOrdersForRole(
  role: UserRole | null | undefined,
): boolean {
  return role === 'admin' || role === 'manager';
}

export function canPermanentlyDeleteDeletedOrdersForRole(
  role: UserRole | null | undefined,
): boolean {
  return role === 'admin';
}

export function canViewOrderRevenueMetrics(
  role: UserRole | null | undefined,
): boolean {
  return role === 'admin' || role === 'manager';
}

export function canViewShopCashbookSummary(
  role: UserRole | null | undefined,
): boolean {
  return role === 'admin' || role === 'manager';
}

export function canViewProductCostPrice(
  role: UserRole | null | undefined,
): boolean {
  return role === 'admin' || role === 'manager';
}

export function resolveAllowedAdminTab(
  role: UserRole | null | undefined,
  requestedTab: AdminTab,
): AdminTab {
  if (canAccessAdminTab(role, requestedTab)) {
    return requestedTab;
  }
  return 'orders';
}

export function parseAdminRouteFromHash(hash: string): {
  page: 'shop' | 'admin';
  tab: AdminTab;
} {
  const normalized = hash.trim().toLowerCase();
  if (normalized.startsWith('#/admin/overview')) {
    return { page: 'admin', tab: 'overview' };
  }
  if (normalized.startsWith('#/admin/pos')) {
    return { page: 'admin', tab: 'pos' };
  }
  if (normalized.startsWith('#/admin/orders')) {
    return { page: 'admin', tab: 'orders' };
  }
  if (normalized.startsWith('#/admin/wholesale')) {
    return { page: 'admin', tab: 'wholesale' };
  }
  if (normalized.startsWith('#/admin/customers')) {
    return { page: 'admin', tab: 'customers' };
  }
  if (normalized.startsWith('#/admin/products')) {
    return { page: 'admin', tab: 'products' };
  }
  if (normalized.startsWith('#/admin/purchases')) {
    return { page: 'admin', tab: 'purchases' };
  }
  if (normalized.startsWith('#/admin/cashbook')) {
    return { page: 'admin', tab: 'cashbook' };
  }
  if (normalized.startsWith('#/admin/users')) {
    return { page: 'admin', tab: 'users' };
  }
  if (normalized.startsWith('#/admin/bulk')) {
    return { page: 'admin', tab: 'bulk' };
  }
  if (normalized.startsWith('#/admin/settings')) {
    return { page: 'admin', tab: 'settings' };
  }
  if (
    normalized.startsWith('#/admin') ||
    normalized.startsWith('#/orders')
  ) {
    return { page: 'admin', tab: 'orders' };
  }
  return { page: 'shop', tab: 'orders' };
}

export function slugifyVietnamese(input: string): string {
  return normalizeVietnameseText(input)
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function parseVariantsInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[,;|\n]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

export function formatVariantsInput(variants?: string[]): string {
  if (!Array.isArray(variants) || variants.length === 0) return '';
  const cleaned = variants.map((v) => v.trim()).filter(Boolean);
  if (
    cleaned.length === 0 ||
    (cleaned.length === 1 && cleaned[0] === 'Tiêu chuẩn')
  ) {
    return '';
  }
  return cleaned.join(', ');
}

export function formatSupplierShortCode(
  shortName?: string | null,
  fallbackName?: string | null,
): string {
  const raw = (shortName ?? '').trim() || (fallbackName ?? '').trim();
  if (!raw) return 'NCC';
  const ascii = normalizeVietnameseText(raw)
    .replace(/[^a-z0-9]/g, '')
    .toUpperCase();
  return ascii || 'NCC';
}

export function formatPurchaseSupplierSlug(
  shortName?: string | null,
  fallbackName?: string | null,
): string {
  const raw = (shortName ?? '').trim() || (fallbackName ?? '').trim();
  if (!raw) return '';
  const normLower = normalizeVietnameseText(raw);
  if (
    !normLower ||
    normLower === 'ncc' ||
    normLower === 'nha cung cap' ||
    normLower === 'nha cung cap le'
  ) {
    return '';
  }
  return formatOrderCustomerSlug(raw);
}

export function generatePurchaseCode(
  now: Date = new Date(),
  supplierShortName?: string | null,
  existingPoCodes: string[] = [],
): string {
  return generateUniqueTimestampCode({
    prefix: 'N',
    now,
    existingCodes: existingPoCodes,
    suffix: formatPurchaseSupplierSlug(supplierShortName),
  });
}

export function syncDiscountFromPercent(
  unitCostInput: number,
  discountPercentInput: number,
): {
  discountPercent: number;
  discountAmount: number;
  netUnitCost: number;
} {
  const unitCost = Math.max(0, Math.round(Number(unitCostInput) || 0));
  const rawPct = Math.min(100, Math.max(0, Number(discountPercentInput) || 0));
  const pct = Math.round(rawPct * 100 * (1 + Number.EPSILON)) / 100;
  const discountAmount = Math.round((unitCost * pct) / 100);
  const netUnitCost = Math.max(0, unitCost - discountAmount);
  return {
    discountPercent: pct,
    discountAmount,
    netUnitCost,
  };
}

export function syncDiscountFromAmount(
  unitCostInput: number,
  discountAmountInput: number,
): {
  discountPercent: number;
  discountAmount: number;
  netUnitCost: number;
} {
  const unitCost = Math.max(0, Math.round(Number(unitCostInput) || 0));
  const rawAmt = Math.max(0, Math.round(Number(discountAmountInput) || 0));
  const discountAmount = unitCost > 0 ? Math.min(unitCost, rawAmt) : 0;
  const discountPercent =
    unitCost > 0
      ? Math.round(((discountAmount / unitCost) * 100) * 100 * (1 + Number.EPSILON)) / 100
      : 0;
  const netUnitCost = Math.max(0, unitCost - discountAmount);
  return {
    discountPercent,
    discountAmount,
    netUnitCost,
  };
}

export function computePurchaseLineTotal(
  quantityInput: number,
  unitCostInput: number,
  discountAmountInput: number,
): {
  netUnitCost: number;
  lineTotal: number;
} {
  const qty = Math.max(0, Number(quantityInput) || 0);
  const unitCost = Math.max(0, Math.round(Number(unitCostInput) || 0));
  const discountAmt = Math.min(
    unitCost,
    Math.max(0, Math.round(Number(discountAmountInput) || 0)),
  );
  const netUnitCost = Math.max(0, unitCost - discountAmt);
  return {
    netUnitCost,
    lineTotal: Math.round(qty * netUnitCost),
  };
}

export const EXTRA_FEE_PRESETS: string[] = [
  'Giao hàng',
  'Gửi xe',
  'Chờ đợi',
  'Đóng gói',
];

export function normalizeExtraFees(raw: unknown): ExtraFeeItem[] {
  if (!Array.isArray(raw)) return [];
  const result: ExtraFeeItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const label = typeof rec.label === 'string' ? rec.label.trim() : '';
    const amount = Math.max(0, Math.round(Number(rec.amount) || 0));
    if (!label && amount <= 0) continue;
    result.push({
      label: label || 'Phụ phí khác',
      amount,
    });
  }
  return result;
}

export function sumExtraFees(fees: ExtraFeeItem[] | undefined | null): number {
  if (!Array.isArray(fees) || fees.length === 0) return 0;
  return fees.reduce(
    (sum, fee) => sum + Math.max(0, Math.round(Number(fee.amount) || 0)),
    0,
  );
}

export function calculatePurchaseSummary(
  items: PurchaseOrderItem[],
  extraFees: ExtraFeeItem[] = [],
): {
  itemCount: number;
  totalQuantity: number;
  totalGrossAmount: number;
  totalDiscountAmount: number;
  itemsTotal: number;
  extraFeeTotal: number;
  totalAmount: number;
} {
  const base = items.reduce(
    (acc, item) => {
      const qty = Math.max(0, Number(item.quantity) || 0);
      const unitCost = Math.max(0, Number(item.unitCost) || 0);
      const discountAmt = Math.min(
        unitCost,
        Math.max(0, Number(item.discountAmount) || 0),
      );
      const netUnitCost = Math.max(0, unitCost - discountAmt);
      return {
        itemCount: acc.itemCount + 1,
        totalQuantity: acc.totalQuantity + qty,
        totalGrossAmount: acc.totalGrossAmount + Math.round(qty * unitCost),
        totalDiscountAmount:
          acc.totalDiscountAmount + Math.round(qty * discountAmt),
        itemsTotal: acc.itemsTotal + Math.round(qty * netUnitCost),
      };
    },
    {
      itemCount: 0,
      totalQuantity: 0,
      totalGrossAmount: 0,
      totalDiscountAmount: 0,
      itemsTotal: 0,
    },
  );
  const extraFeeTotal = sumExtraFees(extraFees);
  return {
    ...base,
    extraFeeTotal,
    totalAmount: base.itemsTotal + extraFeeTotal,
  };
}

export function parseImageUrlsInput(rawInput: string): string[] {
  return rawInput
    .split(/[\n,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function formatDateTimeLocalInput(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

export function getTodayFullDayPreset(now: Date = new Date()): {
  start: string;
  end: string;
} {
  const start = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
  const end = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    0,
    0,
  );
  return {
    start: formatDateTimeLocalInput(start),
    end: formatDateTimeLocalInput(end),
  };
}

export function matchesProductStockFilter(
  product: Pick<Product, 'stock' | 'minStock'>,
  filter: ProductStockFilter,
): boolean {
  if (filter === 'below-min') {
    return (
      product.minStock !== null &&
      product.minStock !== undefined &&
      product.stock < product.minStock
    );
  }
  if (filter === 'out-of-stock') {
    return product.stock <= 0;
  }
  return true;
}

export function getOrderDefaultDateRangePreset(now: Date = new Date()): {
  from: string;
  to: string;
} {
  const fromDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 3,
    0,
    0,
    0,
    0,
  );
  const toDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    0,
    0,
  );
  return {
    from: formatDateTimeLocalInput(fromDate),
    to: formatDateTimeLocalInput(toDate),
  };
}

export type OrderQuickDatePreset = 'today' | '7d' | '1m' | '3d';

export function getVisibleOrderQuickPresets(
  userRole?: UserRole,
): Array<{ id: OrderQuickDatePreset; label: string }> {
  return [
    { id: 'today', label: 'Hôm nay' },
    { id: '3d', label: '3 ngày' },
    { id: '7d', label: '1 tuần' },
    ...(userRole === 'staff'
      ? []
      : [{ id: '1m' as const, label: '1 tháng' }]),
  ];
}

export function getOrderQuickDateRangePreset(
  preset: OrderQuickDatePreset,
  now: Date = new Date(),
): {
  from: string;
  to: string;
} {
  if (preset === '3d') {
    return getOrderDefaultDateRangePreset(now);
  }

  const toDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    0,
    0,
  );

  let fromDate: Date;
  if (preset === 'today') {
    fromDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      0,
      0,
      0,
      0,
    );
  } else if (preset === '7d') {
    fromDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 6,
      0,
      0,
      0,
      0,
    );
  } else {
    const targetMonthIndex = now.getMonth() - 1;
    const daysInTargetMonth = new Date(
      now.getFullYear(),
      targetMonthIndex + 1,
      0,
    ).getDate();
    const clampedDay = Math.min(now.getDate(), daysInTargetMonth);
    fromDate = new Date(
      now.getFullYear(),
      targetMonthIndex,
      clampedDay,
      0,
      0,
      0,
      0,
    );
  }

  return {
    from: formatDateTimeLocalInput(fromDate),
    to: formatDateTimeLocalInput(toDate),
  };
}

export function getStaffMinOrderDateTime(now: Date = new Date()): string {
  const minDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 7,
    0,
    0,
    0,
    0,
  );
  return formatDateTimeLocalInput(minDate);
}

export function clampOrderFromDateForRole(
  fromValue: string,
  role?: UserRole | null,
  now: Date = new Date(),
): string {
  if (role !== 'staff') {
    return fromValue;
  }
  const minStr = getStaffMinOrderDateTime(now);
  const minMs = new Date(minStr).getTime();
  if (!fromValue.trim()) {
    return minStr;
  }
  const parsedMs = new Date(fromValue).getTime();
  if (Number.isNaN(parsedMs) || parsedMs < minMs) {
    return minStr;
  }
  return fromValue;
}

export function getYesterdayEveningPreset(now: Date = new Date()): {
  start: string;
  end: string;
} {
  const start = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
    17,
    0,
    0,
    0,
  );
  const end = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
    22,
    0,
    0,
    0,
  );
  return {
    start: formatDateTimeLocalInput(start),
    end: formatDateTimeLocalInput(end),
  };
}

export function parseOrderTimestamp(
  order: Pick<OrderRecord, 'createdAtIso' | 'createdAt'>,
): number | null {
  if (order.createdAtIso) {
    const parsedIso = Date.parse(order.createdAtIso);
    if (!Number.isNaN(parsedIso)) {
      return parsedIso;
    }
  }

  const raw = (order.createdAt || '').trim();
  if (!raw) return null;

  const resolved = resolveValidDate(raw);
  return resolved ? resolved.getTime() : null;
}

function formatShortDate(date: Date): string {
  return formatShortMonthDay(date);
}

function formatFullDate(date: Date): string {
  return formatDateWithWeekday(date);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function hourKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}-${pad2(date.getHours())}`;
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

export interface BuildRevenueChartOptions {
  mode: RevenuePeriodMode;
  referenceDate?: Date;
  customStart?: string;
  customEnd?: string;
  paidOnly?: boolean;
  categoryIds?: string[];
  productIds?: string[];
  products?: Product[];
  categories?: CategoryNode[];
}

function collectExpandedCategoryKeys(
  selectedCategoryIds: string[],
  categories: CategoryNode[],
): { ids: Set<string>; names: Set<string> } {
  const ids = new Set<string>();
  const names = new Set<string>();
  if (selectedCategoryIds.length === 0) {
    return { ids, names };
  }

  const childrenByParent = new Map<string, CategoryNode[]>();
  const catById = new Map<string, CategoryNode>();

  for (const cat of categories) {
    catById.set(cat.id, cat);
    if (cat.parentId) {
      const siblings = childrenByParent.get(cat.parentId) ?? [];
      siblings.push(cat);
      childrenByParent.set(cat.parentId, siblings);
    }
  }

  const visit = (catId: string) => {
    if (ids.has(catId)) return;
    ids.add(catId);
    const node = catById.get(catId);
    if (node) {
      if (node.name) names.add(normalizeVietnameseText(node.name));
      if (node.slug) names.add(normalizeVietnameseText(node.slug));
    } else {
      names.add(normalizeVietnameseText(catId));
    }
    const children = childrenByParent.get(catId) ?? [];
    for (const child of children) {
      visit(child.id);
    }
  };

  for (const selectedId of selectedCategoryIds) {
    const trimmed = selectedId.trim();
    if (!trimmed) continue;
    visit(trimmed);
  }

  return { ids, names };
}

export function buildRevenueChartData(
  orders: OrderRecord[],
  options: BuildRevenueChartOptions,
): RevenueChartSummary {
  const ref = options.referenceDate ? new Date(options.referenceDate) : new Date();
  const mode = options.mode;

  let startMs = 0;
  let endMs = 0;
  let granularity: RevenueGranularity = 'hour';
  let rangeLabel = '';
  const buckets: RevenueChartBucket[] = [];

  if (mode === 'day') {
    const start = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate(), 0, 0, 0, 0);
    const end = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate(), 23, 59, 59, 999);
    startMs = start.getTime();
    endMs = end.getTime();
    granularity = 'hour';
    rangeLabel = `Hôm nay (${formatFullDate(start)})`;
    for (let h = 0; h < 24; h++) {
      const slot = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate(), h, 0, 0, 0);
      buckets.push({
        key: hourKey(slot),
        label: `${pad2(h)}h`,
        fullLabel: `${pad2(h)}:00 – ${pad2(h)}:59 (${formatShortDate(slot)})`,
        revenue: 0,
        orderCount: 0,
      });
    }
  } else if (mode === 'week') {
    const dayOfWeek = ref.getDay(); // 0 = Sunday
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(
      ref.getFullYear(),
      ref.getMonth(),
      ref.getDate() + diffToMonday,
      0,
      0,
      0,
      0,
    );
    const sunday = new Date(
      monday.getFullYear(),
      monday.getMonth(),
      monday.getDate() + 6,
      23,
      59,
      59,
      999,
    );
    startMs = monday.getTime();
    endMs = sunday.getTime();
    granularity = 'day';
    rangeLabel = `Tuần ${formatShortDate(monday)} – ${formatFullDate(sunday)}`;
    const dayNames = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
    for (let i = 0; i < 7; i++) {
      const d = new Date(
        monday.getFullYear(),
        monday.getMonth(),
        monday.getDate() + i,
        0,
        0,
        0,
        0,
      );
      buckets.push({
        key: dayKey(d),
        label: dayNames[i],
        fullLabel: `${dayNames[i]} (${formatFullDate(d)})`,
        revenue: 0,
        orderCount: 0,
      });
    }
  } else if (mode === 'month') {
    const firstDay = new Date(ref.getFullYear(), ref.getMonth(), 1, 0, 0, 0, 0);
    const lastDay = new Date(ref.getFullYear(), ref.getMonth() + 1, 0, 23, 59, 59, 999);
    startMs = firstDay.getTime();
    endMs = lastDay.getTime();
    granularity = 'day';
    rangeLabel = `Tháng ${pad2(ref.getMonth() + 1)}/${ref.getFullYear()}`;
    const totalDays = lastDay.getDate();
    for (let day = 1; day <= totalDays; day++) {
      const d = new Date(ref.getFullYear(), ref.getMonth(), day, 0, 0, 0, 0);
      buckets.push({
        key: dayKey(d),
        label: pad2(day),
        fullLabel: `Ngày ${formatFullDate(d)}`,
        revenue: 0,
        orderCount: 0,
      });
    }
  } else if (mode === 'quarter') {
    const quarterIndex = Math.floor(ref.getMonth() / 3);
    const firstMonth = quarterIndex * 3;
    const firstDay = new Date(ref.getFullYear(), firstMonth, 1, 0, 0, 0, 0);
    const lastDay = new Date(ref.getFullYear(), firstMonth + 3, 0, 23, 59, 59, 999);
    startMs = firstDay.getTime();
    endMs = lastDay.getTime();
    granularity = 'month';
    rangeLabel = `Quý ${quarterIndex + 1}/${ref.getFullYear()}`;
    for (let i = 0; i < 3; i++) {
      const mDate = new Date(ref.getFullYear(), firstMonth + i, 1, 0, 0, 0, 0);
      buckets.push({
        key: monthKey(mDate),
        label: `Tháng ${firstMonth + i + 1}`,
        fullLabel: `Tháng ${pad2(firstMonth + i + 1)}/${ref.getFullYear()}`,
        revenue: 0,
        orderCount: 0,
      });
    }
  } else if (mode === 'year') {
    const firstDay = new Date(ref.getFullYear(), 0, 1, 0, 0, 0, 0);
    const lastDay = new Date(ref.getFullYear(), 11, 31, 23, 59, 59, 999);
    startMs = firstDay.getTime();
    endMs = lastDay.getTime();
    granularity = 'month';
    rangeLabel = `Năm ${ref.getFullYear()}`;
    for (let m = 0; m < 12; m++) {
      const mDate = new Date(ref.getFullYear(), m, 1, 0, 0, 0, 0);
      buckets.push({
        key: monthKey(mDate),
        label: `T${m + 1}`,
        fullLabel: `Tháng ${pad2(m + 1)}/${ref.getFullYear()}`,
        revenue: 0,
        orderCount: 0,
      });
    }
  } else {
    const parsedStart = options.customStart ? new Date(options.customStart) : null;
    const parsedEnd = options.customEnd ? new Date(options.customEnd) : null;
    if (
      !parsedStart ||
      !parsedEnd ||
      Number.isNaN(parsedStart.getTime()) ||
      Number.isNaN(parsedEnd.getTime()) ||
      parsedStart.getTime() > parsedEnd.getTime()
    ) {
      return {
        mode: 'custom',
        granularity: 'hour',
        rangeLabel: 'Khoảng thời gian tùy chỉnh chưa hợp lệ',
        buckets: [],
        totalRevenue: 0,
        totalOrders: 0,
        averageOrderValue: 0,
        maxBucketRevenue: 0,
        matchedQuantity: 0,
        customRangeInvalid: true,
      };
    }

    startMs = parsedStart.getTime();
    // Include seconds inside the selected end minute
    endMs = parsedEnd.getTime() + 59_999;
    const spanMs = endMs - startMs;
    const spanHours = spanMs / (60 * 60 * 1000);
    const spanDays = spanMs / (24 * 60 * 60 * 1000);

    rangeLabel = `${pad2(parsedStart.getHours())}:${pad2(parsedStart.getMinutes())} ${formatShortDate(parsedStart)} – ${pad2(parsedEnd.getHours())}:${pad2(parsedEnd.getMinutes())} ${formatFullDate(parsedEnd)}`;

    if (spanHours <= 48) {
      granularity = 'hour';
      const cursor = new Date(
        parsedStart.getFullYear(),
        parsedStart.getMonth(),
        parsedStart.getDate(),
        parsedStart.getHours(),
        0,
        0,
        0,
      );
      const endHourStart = new Date(
        parsedEnd.getFullYear(),
        parsedEnd.getMonth(),
        parsedEnd.getDate(),
        parsedEnd.getHours(),
        0,
        0,
        0,
      ).getTime();
      const sameDay = dayKey(parsedStart) === dayKey(parsedEnd);

      while (cursor.getTime() <= endHourStart && buckets.length < 72) {
        buckets.push({
          key: hourKey(cursor),
          label: sameDay
            ? `${pad2(cursor.getHours())}h`
            : `${pad2(cursor.getHours())}h ${formatShortDate(cursor)}`,
          fullLabel: `${pad2(cursor.getHours())}:00 – ${pad2(cursor.getHours())}:59 (${formatFullDate(cursor)})`,
          revenue: 0,
          orderCount: 0,
        });
        cursor.setHours(cursor.getHours() + 1);
      }
    } else if (spanDays <= 62) {
      granularity = 'day';
      const cursor = new Date(
        parsedStart.getFullYear(),
        parsedStart.getMonth(),
        parsedStart.getDate(),
        0,
        0,
        0,
        0,
      );
      const endDayStart = new Date(
        parsedEnd.getFullYear(),
        parsedEnd.getMonth(),
        parsedEnd.getDate(),
        0,
        0,
        0,
        0,
      ).getTime();
      while (cursor.getTime() <= endDayStart && buckets.length < 70) {
        buckets.push({
          key: dayKey(cursor),
          label: formatShortDate(cursor),
          fullLabel: `Ngày ${formatFullDate(cursor)}`,
          revenue: 0,
          orderCount: 0,
        });
        cursor.setDate(cursor.getDate() + 1);
      }
    } else {
      granularity = 'month';
      const cursor = new Date(parsedStart.getFullYear(), parsedStart.getMonth(), 1, 0, 0, 0, 0);
      const endMonthStart = new Date(
        parsedEnd.getFullYear(),
        parsedEnd.getMonth(),
        1,
        0,
        0,
        0,
        0,
      ).getTime();
      while (cursor.getTime() <= endMonthStart && buckets.length < 48) {
        buckets.push({
          key: monthKey(cursor),
          label: `T${cursor.getMonth() + 1}/${String(cursor.getFullYear()).slice(-2)}`,
          fullLabel: `Tháng ${pad2(cursor.getMonth() + 1)}/${cursor.getFullYear()}`,
          revenue: 0,
          orderCount: 0,
        });
        cursor.setMonth(cursor.getMonth() + 1);
      }
    }
  }

  const bucketMap = new Map<string, RevenueChartBucket>();
  for (const b of buckets) {
    bucketMap.set(b.key, b);
  }

  const selectedCategoryIds = (options.categoryIds ?? []).filter((c) => c.trim().length > 0);
  const selectedProductIds = (options.productIds ?? []).filter((p) => p.trim().length > 0);
  const hasCategoryFilter = selectedCategoryIds.length > 0;
  const hasProductFilter = selectedProductIds.length > 0;
  const hasItemFilter = hasCategoryFilter || hasProductFilter;

  const catalogProducts = options.products ?? [];
  const catalogCategories = options.categories ?? [];
  const expandedCats = collectExpandedCategoryKeys(selectedCategoryIds, catalogCategories);

  const productById = new Map<string, Product>();
  const productBySku = new Map<string, Product>();
  const productByName = new Map<string, Product>();
  for (const p of catalogProducts) {
    productById.set(p.id, p);
    if (p.sku) productBySku.set(p.sku.trim().toUpperCase(), p);
    if (p.name) productByName.set(normalizeVietnameseText(p.name), p);
  }

  const selectedProductIdSet = new Set(selectedProductIds);
  const selectedProductSkuSet = new Set<string>();
  for (const pid of selectedProductIds) {
    const prod = productById.get(pid);
    if (prod?.sku) {
      selectedProductSkuSet.add(prod.sku.trim().toUpperCase());
    }
  }

  let totalRevenue = 0;
  let totalOrders = 0;
  let matchedQuantity = 0;

  for (const order of orders) {
    if (order.status === 'cancelled') continue;
    if (options.paidOnly && !order.isPaid) continue;

    const ts = parseOrderTimestamp(order);
    if (ts === null || ts < startMs || ts > endMs) continue;

    let amount = Math.max(0, Number(order.total) || 0);
    let orderMatchedQty = 0;

    if (hasItemFilter) {
      let matchedGross = 0;
      for (const item of order.items) {
        const resolvedProduct =
          productById.get(item.productId) ??
          (item.sku ? productBySku.get(item.sku.trim().toUpperCase()) : undefined) ??
          productByName.get(normalizeVietnameseText(item.name));

        if (hasCategoryFilter) {
          const catMatch =
            (resolvedProduct?.categoryId && expandedCats.ids.has(resolvedProduct.categoryId)) ||
            (resolvedProduct?.categorySlug &&
              expandedCats.names.has(normalizeVietnameseText(resolvedProduct.categorySlug))) ||
            (resolvedProduct?.category &&
              expandedCats.names.has(normalizeVietnameseText(resolvedProduct.category))) ||
            (resolvedProduct?.categoryLabel &&
              expandedCats.names.has(normalizeVietnameseText(resolvedProduct.categoryLabel))) ||
            (item.categoryLabel &&
              expandedCats.names.has(normalizeVietnameseText(item.categoryLabel)));
          if (!catMatch) continue;
        }

        if (hasProductFilter) {
          const itemSkuUpper = item.sku?.trim().toUpperCase() ?? '';
          const prodMatch =
            selectedProductIdSet.has(item.productId) ||
            (resolvedProduct ? selectedProductIdSet.has(resolvedProduct.id) : false) ||
            (itemSkuUpper.length > 0 && selectedProductSkuSet.has(itemSkuUpper)) ||
            (resolvedProduct?.sku
              ? selectedProductSkuSet.has(resolvedProduct.sku.trim().toUpperCase())
              : false);
          if (!prodMatch) continue;
        }

        const qty = Math.max(0, Number(item.quantity) || 0);
        const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
        matchedGross += Math.round(unitPrice * qty);
        orderMatchedQty += qty;
      }

      if (orderMatchedQty <= 0 && matchedGross <= 0) {
        continue;
      }

      const subtotal = Math.max(0, Number(order.subtotal) || 0);
      const discount = Math.max(0, Number(order.discountAmount ?? 0) || 0);
      if (subtotal > 0 && discount > 0) {
        const netRatio = Math.max(0, subtotal - discount) / subtotal;
        amount = Math.round(matchedGross * netRatio);
      } else {
        amount = matchedGross;
      }
      matchedQuantity += orderMatchedQty;
    } else {
      for (const item of order.items) {
        matchedQuantity += Math.max(0, Number(item.quantity) || 0);
      }
    }

    const d = new Date(ts);
    const key =
      granularity === 'hour'
        ? hourKey(d)
        : granularity === 'day'
          ? dayKey(d)
          : monthKey(d);
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.revenue += amount;
      bucket.orderCount += 1;
    }
    totalRevenue += amount;
    totalOrders += 1;
  }

  const maxBucketRevenue = buckets.reduce(
    (max, b) => (b.revenue > max ? b.revenue : max),
    0,
  );

  return {
    mode,
    granularity,
    rangeLabel,
    buckets,
    totalRevenue,
    totalOrders,
    averageOrderValue: totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0,
    maxBucketRevenue,
    matchedQuantity,
    customRangeInvalid: false,
  };
}

export function canViewRevenueChart(
  role: UserRole | null | undefined,
): boolean {
  return role === 'admin' || role === 'manager';
}

export function canViewAllRevenuePeriods(
  role: UserRole | null | undefined,
): boolean {
  return role === 'admin' || role === 'manager';
}

export function getVisibleRevenueModesForRole(
  role: UserRole | null | undefined,
): RevenuePeriodMode[] {
  if (canViewAllRevenuePeriods(role)) {
    return ['day', 'week', 'month', 'quarter', 'year', 'custom'];
  }
  return ['day'];
}

export const REVENUE_PERIOD_LABELS: Record<RevenuePeriodMode, string> = {
  day: 'Trong ngày',
  week: 'Trong tuần',
  month: 'Trong tháng',
  quarter: 'Trong quý',
  year: 'Trong năm',
  custom: 'Tùy chỉnh',
};

export function normalizePurchasePackOptions(
  raw: unknown,
  fallbackBaseUnit: string = 'Cái',
): PurchasePackOption[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: PurchasePackOption[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const factor = Number(rec.factor);
    if (!Number.isFinite(factor) || factor <= 0) continue;
    const roundedFactor = Number(factor.toFixed(2));
    const label =
      typeof rec.label === 'string' && rec.label.trim()
        ? rec.label.trim()
        : fallbackBaseUnit.trim() || 'Cái';
    const key = `${label.toLowerCase()}__${roundedFactor}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rawSp = rec.sellingPrice ?? rec.selling_price;
    const parsedSp =
      rawSp !== null && rawSp !== undefined && rawSp !== '' ? Number(rawSp) : NaN;
    const sellingPrice =
      Number.isFinite(parsedSp) && parsedSp > 0 ? Math.round(parsedSp) : undefined;
    result.push(
      sellingPrice !== undefined
        ? { label, factor: roundedFactor, sellingPrice }
        : { label, factor: roundedFactor },
    );
  }
  return result.sort((a, b) => a.factor - b.factor || a.label.localeCompare(b.label, 'vi'));
}

export function getEffectivePurchasePackOptions(
  product: Pick<Product, 'baseUnit' | 'unit' | 'conversionRate' | 'purchasePackOptions'>,
): PurchasePackOption[] {
  const baseLabel = product.baseUnit?.trim() || product.unit?.trim() || 'Cái';
  const configured = normalizePurchasePackOptions(
    product.purchasePackOptions,
    baseLabel,
  );
  if (configured.length > 0) {
    return configured;
  }

  const defaults: PurchasePackOption[] = [{ label: baseLabel, factor: 1 }];
  const conv = Number(product.conversionRate ?? 1);
  const packLabel = product.unit?.trim();
  if (Number.isFinite(conv) && conv > 1 && packLabel && packLabel !== baseLabel) {
    defaults.push({ label: packLabel, factor: Number(conv.toFixed(2)) });
  }
  return defaults;
}

export function findMinimumPackSumAtLeast(
  target: number,
  packFactors: number[],
): number {
  const cleanTarget = Math.ceil(target);
  if (cleanTarget <= 0) return 0;

  const factors = Array.from(
    new Set(
      packFactors
        .map((f) => Math.round(Number(f)))
        .filter((f) => Number.isFinite(f) && f > 0),
    ),
  ).sort((a, b) => a - b);

  if (factors.length === 0 || factors.includes(1)) {
    return cleanTarget;
  }

  const minFactor = factors[0];
  const maxFactor = factors[factors.length - 1];

  // Fast path when every larger pack is a multiple of the smallest pack
  if (factors.every((f) => f % minFactor === 0)) {
    return Math.ceil(cleanTarget / minFactor) * minFactor;
  }

  // Exact unbounded coin reachability up to cleanTarget + minFactor
  const limit = cleanTarget + minFactor;
  if (limit <= 50000) {
    const reachable = new Uint8Array(limit + 1);
    reachable[0] = 1;
    for (let s = 0; s <= limit; s++) {
      if (!reachable[s]) continue;
      if (s >= cleanTarget) {
        return s;
      }
      for (const f of factors) {
        const next = s + f;
        if (next <= limit) {
          reachable[next] = 1;
        }
      }
    }
    return Math.ceil(cleanTarget / minFactor) * minFactor;
  }

  return Math.ceil(cleanTarget / maxFactor) * maxFactor;
}

export interface CalculateSuggestedImportInput {
  stock: number;
  orderedQuantity?: number;
  minStock?: number | null;
  maxStock?: number | null;
  packOptions?: PurchasePackOption[];
}

export function calculateSuggestedImportQuantity(
  input: CalculateSuggestedImportInput,
): number {
  const stock = Number(input.stock ?? 0);
  const ordered = Number(input.orderedQuantity ?? 0);
  const minStock =
    input.minStock === null || input.minStock === undefined
      ? null
      : Number(input.minStock);
  const maxStock =
    input.maxStock === null || input.maxStock === undefined
      ? null
      : Number(input.maxStock);

  if (!Number.isFinite(stock) || minStock === null || !Number.isFinite(minStock)) {
    return 0;
  }

  const netAvailable = stock - (Number.isFinite(ordered) ? ordered : 0);

  // Tồn kho - khách đặt >= tồn nhỏ nhất => Nhập hàng = 0
  if (netAvailable >= minStock) {
    return 0;
  }

  // Tồn kho - khách đặt < tồn nhỏ nhất => tính lượng nhập tối thiểu để tồn kho - khách đặt + nhập hàng >= tồn lớn nhất
  const targetMax =
    maxStock !== null && Number.isFinite(maxStock)
      ? Math.max(minStock, maxStock)
      : minStock;

  const rawNeeded = Math.max(0, targetMax - netAvailable);
  if (rawNeeded <= 0) {
    return 0;
  }

  const validFactors = (input.packOptions ?? [])
    .map((opt) => Number(opt.factor))
    .filter((f) => Number.isFinite(f) && f > 0);

  if (validFactors.length === 0) {
    return Math.ceil(rawNeeded);
  }

  return findMinimumPackSumAtLeast(rawNeeded, validFactors);
}

export interface ProductLatestImportPricing {
  baseNetCost: number;
  baseGrossCost: number;
  baseDiscountAmount: number;
  discountPercent: number;
  lastUnitCost: number;
  lastDiscountAmount: number;
  lastConversionFactor: number;
  lastUnitLabel: string;
  hasHistory: boolean;
}

export function getLatestProductImportPricingMap(
  purchaseOrders: PurchaseOrderRecord[],
  products: Product[],
): Map<string, ProductLatestImportPricing> {
  const sortedOrders = purchaseOrders
    .map((po, idx) => ({
      po,
      idx,
      ts: po.importedAtIso ? Date.parse(po.importedAtIso) : Number.NaN,
    }))
    .sort((a, b) => {
      const aValid = Number.isFinite(a.ts);
      const bValid = Number.isFinite(b.ts);
      if (aValid && bValid && b.ts !== a.ts) {
        return b.ts - a.ts;
      }
      if (aValid !== bValid) {
        return bValid ? 1 : -1;
      }
      return a.idx - b.idx;
    });

  const pricingByProductId = new Map<string, ProductLatestImportPricing>();
  const pricingBySku = new Map<string, ProductLatestImportPricing>();

  for (const { po } of sortedOrders) {
    if (po.status === 'cancelled') continue;
    for (const item of po.items) {
      const rawGross = Math.max(0, Number(item.unitCost) || 0);
      const rawDiscountPct = Math.min(
        100,
        Math.max(0, Number(item.discountPercent) || 0),
      );
      let rawDiscountAmt = Math.min(
        rawGross,
        Math.max(0, Number(item.discountAmount) || 0),
      );
      if (rawDiscountAmt === 0 && rawDiscountPct > 0 && rawGross > 0) {
        rawDiscountAmt = Math.min(
          rawGross,
          Math.round((rawGross * rawDiscountPct) / 100),
        );
      }
      const rawNet =
        item.netUnitCost !== undefined && Number.isFinite(Number(item.netUnitCost))
          ? Math.max(0, Number(item.netUnitCost))
          : Math.max(0, rawGross - rawDiscountAmt);
      const conv = Math.max(0.01, Number(item.conversionFactor) || 1);
      const computedPct =
        rawDiscountPct > 0
          ? Math.round(rawDiscountPct * 100 * (1 + Number.EPSILON)) / 100
          : rawGross > 0 && rawDiscountAmt > 0
            ? Math.round(
                (rawDiscountAmt / rawGross) * 100 * 100 * (1 + Number.EPSILON),
              ) / 100
            : 0;

      const entry: ProductLatestImportPricing = {
        baseNetCost: Math.round(rawNet / conv),
        baseGrossCost: rawGross / conv,
        baseDiscountAmount: rawDiscountAmt / conv,
        discountPercent: computedPct,
        lastUnitCost: rawGross,
        lastDiscountAmount: rawDiscountAmt,
        lastConversionFactor: conv,
        lastUnitLabel: item.unitLabel ?? '',
        hasHistory: true,
      };

      const pid = (item.productId ?? '').trim();
      const sku = (item.sku ?? '').trim().toUpperCase();

      if (pid && !pricingByProductId.has(pid)) {
        pricingByProductId.set(pid, entry);
      }
      if (sku && !pricingBySku.has(sku)) {
        pricingBySku.set(sku, entry);
      }
    }
  }

  const result = new Map<string, ProductLatestImportPricing>();
  for (const product of products) {
    const fromId = pricingByProductId.get(product.id);
    const fromSku = product.sku
      ? pricingBySku.get(product.sku.trim().toUpperCase())
      : undefined;
    if (fromId !== undefined) {
      result.set(product.id, fromId);
    } else if (fromSku !== undefined) {
      result.set(product.id, fromSku);
    } else {
      const fallbackCost = Math.max(0, Number(product.costPrice ?? 0) || 0);
      result.set(product.id, {
        baseNetCost: fallbackCost,
        baseGrossCost: fallbackCost,
        baseDiscountAmount: 0,
        discountPercent: 0,
        lastUnitCost: fallbackCost,
        lastDiscountAmount: 0,
        lastConversionFactor: 1,
        lastUnitLabel: product.baseUnit ?? product.unit ?? 'Cái',
        hasHistory: false,
      });
    }
  }
  return result;
}

export function getLatestProductImportCostMap(
  purchaseOrders: PurchaseOrderRecord[],
  products: Product[],
): Map<string, number> {
  const pricingMap = getLatestProductImportPricingMap(purchaseOrders, products);
  const result = new Map<string, number>();
  pricingMap.forEach((pricing, productId) => {
    result.set(productId, pricing.baseNetCost);
  });
  return result;
}

export function resolveUnitPricingForPack(params: {
  latestPricing?: ProductLatestImportPricing | null;
  fallbackBaseCost?: number;
  conversionFactor: number;
}): {
  unitCost: number;
  discountPercent: number;
  discountAmount: number;
  netUnitCost: number;
} {
  const conv = Math.max(0.01, Number(params.conversionFactor) || 1);
  const latest = params.latestPricing;
  if (latest && latest.baseGrossCost > 0) {
    const isSamePack = Math.abs(conv - latest.lastConversionFactor) < 0.001;
    const unitCost = Math.max(
      0,
      Math.round(isSamePack ? latest.lastUnitCost : latest.baseGrossCost * conv),
    );
    const scaledDiscountAmt = Math.max(
      0,
      Math.round(
        isSamePack ? latest.lastDiscountAmount : latest.baseDiscountAmount * conv,
      ),
    );
    if (scaledDiscountAmt > 0) {
      const synced = syncDiscountFromAmount(unitCost, scaledDiscountAmt);
      return {
        unitCost,
        discountPercent: synced.discountPercent,
        discountAmount: synced.discountAmount,
        netUnitCost: synced.netUnitCost,
      };
    }
    if (latest.discountPercent > 0) {
      const synced = syncDiscountFromPercent(unitCost, latest.discountPercent);
      return {
        unitCost,
        discountPercent: synced.discountPercent,
        discountAmount: synced.discountAmount,
        netUnitCost: synced.netUnitCost,
      };
    }
    return {
      unitCost,
      discountPercent: 0,
      discountAmount: 0,
      netUnitCost: unitCost,
    };
  }

  const fallbackBase = Math.max(0, Number(params.fallbackBaseCost) || 0);
  const unitCost = fallbackBase > 0 ? Math.round(fallbackBase * conv) : 0;
  return {
    unitCost,
    discountPercent: 0,
    discountAmount: 0,
    netUnitCost: unitCost,
  };
}

export function reorderArrayByIndex<T>(
  items: T[],
  fromIdx: number,
  toIdx: number,
): T[] {
  if (
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= items.length ||
    toIdx >= items.length ||
    fromIdx === toIdx
  ) {
    return items.slice();
  }
  const next = items.slice();
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function remapRowIndexMapAfterReorder<T>(
  prev: Record<number, T>,
  length: number,
  fromIdx: number,
  toIdx: number,
): Record<number, T> {
  if (
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= length ||
    toIdx >= length ||
    fromIdx === toIdx
  ) {
    return prev;
  }
  const perm = reorderArrayByIndex(
    Array.from({ length }, (_, i) => i),
    fromIdx,
    toIdx,
  );
  const next: Record<number, T> = {};
  perm.forEach((oldIdx, newIdx) => {
    if (Object.prototype.hasOwnProperty.call(prev, oldIdx)) {
      next[newIdx] = prev[oldIdx];
    }
  });
  return next;
}

export type NeedImportReason =
  | 'below-min'
  | 'out-of-stock'
  | 'manual-threshold'
  | 'manual-added';

export interface NeedImportCandidate {
  product: Product;
  reason: NeedImportReason;
  netAvailable: number;
  suggestedQty: number;
  lastImportPrice: number;
}

export interface BuildNeedImportOptions {
  products: Product[];
  purchaseOrders: PurchaseOrderRecord[];
  includeOutOfStock?: boolean;
  manualStockThreshold?: number | null;
  manualProductIds?: string[];
}

export function buildNeedImportCandidates(
  options: BuildNeedImportOptions,
): NeedImportCandidate[] {
  const {
    products,
    purchaseOrders,
    includeOutOfStock = false,
    manualStockThreshold = null,
    manualProductIds = [],
  } = options;
  const costMap = getLatestProductImportCostMap(purchaseOrders, products);
  const manualIdSet = new Set(
    manualProductIds.map((id) => id.trim()).filter(Boolean),
  );
  const hasManualThreshold =
    manualStockThreshold !== null &&
    manualStockThreshold !== undefined &&
    Number.isFinite(manualStockThreshold);
  const thresholdValue = hasManualThreshold ? Number(manualStockThreshold) : 0;

  const candidates: NeedImportCandidate[] = [];

  for (const product of products) {
    const stock = Number(product.stock ?? 0);
    const ordered = Number(product.orderedQuantity ?? 0);
    const netAvailable = stock - (Number.isFinite(ordered) ? ordered : 0);
    const minStock =
      product.minStock !== null &&
      product.minStock !== undefined &&
      Number.isFinite(Number(product.minStock))
        ? Number(product.minStock)
        : null;
    const maxStock =
      product.maxStock !== null &&
      product.maxStock !== undefined &&
      Number.isFinite(Number(product.maxStock))
        ? Number(product.maxStock)
        : null;

    let reason: NeedImportReason | null = null;
    if (minStock !== null && netAvailable < minStock) {
      reason = 'below-min';
    } else if (includeOutOfStock && stock <= 0) {
      reason = 'out-of-stock';
    } else if (hasManualThreshold && stock <= thresholdValue) {
      reason = 'manual-threshold';
    } else if (manualIdSet.has(product.id)) {
      reason = 'manual-added';
    }

    if (!reason) continue;

    const packOptions = getEffectivePurchasePackOptions(product);
    let suggestedQty = 0;

    if (reason === 'below-min') {
      suggestedQty = calculateSuggestedImportQuantity({
        stock,
        orderedQuantity: ordered,
        minStock,
        maxStock,
        packOptions,
      });
    } else if (reason === 'manual-added') {
      suggestedQty =
        maxStock !== null && maxStock > netAvailable
          ? Math.max(1, Math.ceil(maxStock - netAvailable))
          : 1;
    } else {
      const targetStock =
        maxStock !== null && maxStock > netAvailable
          ? maxStock
          : hasManualThreshold && thresholdValue > netAvailable
            ? Math.max(1, thresholdValue)
            : netAvailable < 0
              ? 1
              : netAvailable + 1;
      const rawNeeded = Math.max(1, targetStock - netAvailable);
      const validFactors = packOptions
        .map((opt) => Number(opt.factor))
        .filter((f) => Number.isFinite(f) && f > 0);
      suggestedQty =
        validFactors.length > 0
          ? findMinimumPackSumAtLeast(rawNeeded, validFactors)
          : Math.ceil(rawNeeded);
    }

    candidates.push({
      product,
      reason,
      netAvailable,
      suggestedQty: Math.max(1, suggestedQty),
      lastImportPrice: costMap.get(product.id) ?? Math.max(0, product.costPrice ?? 0),
    });
  }

  return candidates.sort((a, b) => {
    const rank = (r: NeedImportReason) =>
      r === 'below-min'
        ? 0
        : r === 'out-of-stock'
          ? 1
          : r === 'manual-threshold'
            ? 2
            : 3;
    return (
      rank(a.reason) - rank(b.reason) ||
      a.netAvailable - b.netAvailable ||
      getProductActivityTimestamp(b.product) - getProductActivityTimestamp(a.product) ||
      a.product.name.localeCompare(b.product.name, 'vi')
    );
  });
}

export const NEED_IMPORT_WORKSPACE_STORAGE_KEY = 'vpp_need_import_workspace_v1';

export interface NeedImportWorkspaceState {
  manualProductIds: string[];
  dismissedProductIds: string[];
  rowOrderIds: string[];
  selectedMap: Record<string, boolean>;
  customQtyMap: Record<string, string>;
}

export function createEmptyNeedImportWorkspace(): NeedImportWorkspaceState {
  return {
    manualProductIds: [],
    dismissedProductIds: [],
    rowOrderIds: [],
    selectedMap: {},
    customQtyMap: {},
  };
}

function normalizeStringIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function loadNeedImportWorkspace(
  customStorage?: Pick<Storage, 'getItem'> | null,
): NeedImportWorkspaceState {
  const storage =
    customStorage ??
    (typeof window !== 'undefined' && window.localStorage
      ? window.localStorage
      : null);
  if (!storage) return createEmptyNeedImportWorkspace();
  try {
    const raw = storage.getItem(NEED_IMPORT_WORKSPACE_STORAGE_KEY);
    if (!raw) return createEmptyNeedImportWorkspace();
    const parsed = JSON.parse(raw) as Partial<NeedImportWorkspaceState> | null;
    if (!parsed || typeof parsed !== 'object') {
      return createEmptyNeedImportWorkspace();
    }
    const selectedMap: Record<string, boolean> = {};
    if (parsed.selectedMap && typeof parsed.selectedMap === 'object') {
      for (const [k, v] of Object.entries(parsed.selectedMap)) {
        if (typeof v === 'boolean') selectedMap[k] = v;
      }
    }
    const customQtyMap: Record<string, string> = {};
    if (parsed.customQtyMap && typeof parsed.customQtyMap === 'object') {
      for (const [k, v] of Object.entries(parsed.customQtyMap)) {
        if (typeof v === 'string') customQtyMap[k] = v;
      }
    }
    return {
      manualProductIds: normalizeStringIdList(parsed.manualProductIds),
      dismissedProductIds: normalizeStringIdList(parsed.dismissedProductIds),
      rowOrderIds: normalizeStringIdList(parsed.rowOrderIds),
      selectedMap,
      customQtyMap,
    };
  } catch {
    return createEmptyNeedImportWorkspace();
  }
}

export function saveNeedImportWorkspace(
  state: NeedImportWorkspaceState,
  customStorage?: Pick<Storage, 'setItem'> | null,
): void {
  const storage =
    customStorage ??
    (typeof window !== 'undefined' && window.localStorage
      ? window.localStorage
      : null);
  if (!storage) return;
  try {
    storage.setItem(NEED_IMPORT_WORKSPACE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function orderNeedImportCandidates(
  candidates: NeedImportCandidate[],
  rowOrderIds: string[],
): NeedImportCandidate[] {
  if (rowOrderIds.length === 0 || candidates.length <= 1) return candidates;
  const rankMap = new Map<string, number>();
  rowOrderIds.forEach((id, idx) => {
    if (!rankMap.has(id)) rankMap.set(id, idx);
  });
  return [...candidates].sort((a, b) => {
    const rankA = rankMap.get(a.product.id);
    const rankB = rankMap.get(b.product.id);
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
    if (rankA !== undefined) return -1;
    if (rankB !== undefined) return 1;
    return 0;
  });
}

export function reorderNeedImportRowIds(
  currentIds: string[],
  fromId: string,
  toId: string,
): string[] {
  if (!fromId || !toId || fromId === toId) return currentIds;
  const fromIdx = currentIds.indexOf(fromId);
  const toIdx = currentIds.indexOf(toId);
  if (fromIdx === -1 || toIdx === -1) return currentIds;
  const next = [...currentIds];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function selectNeedImportRowProduct(params: {
  state: NeedImportWorkspaceState;
  currentCandidateIds: string[];
  productId: string;
}): { nextState: NeedImportWorkspaceState; wasMerged: boolean } {
  const { state, currentCandidateIds, productId } = params;
  const cleanId = productId.trim();
  if (!cleanId) return { nextState: state, wasMerged: false };

  const wasMerged = currentCandidateIds.includes(cleanId);
  const nextDismissed = state.dismissedProductIds.filter((id) => id !== cleanId);
  const nextManual = state.manualProductIds.includes(cleanId)
    ? state.manualProductIds
    : wasMerged
      ? state.manualProductIds
      : [...state.manualProductIds, cleanId];

  const baseOrder = [...currentCandidateIds];
  for (const id of state.rowOrderIds) {
    if (!baseOrder.includes(id)) baseOrder.push(id);
  }
  const nextOrder = [...baseOrder.filter((id) => id !== cleanId), cleanId];

  return {
    wasMerged,
    nextState: {
      manualProductIds: nextManual,
      dismissedProductIds: nextDismissed,
      rowOrderIds: nextOrder,
      selectedMap: {
        ...state.selectedMap,
        [cleanId]: true,
      },
      // Preserve existing quantity untouched when merging duplicate row
      customQtyMap: { ...state.customQtyMap },
    },
  };
}

export function dismissNeedImportRow(params: {
  state: NeedImportWorkspaceState;
  productId: string;
}): NeedImportWorkspaceState {
  const { state, productId } = params;
  const cleanId = productId.trim();
  if (!cleanId) return state;

  const nextSelected = { ...state.selectedMap };
  delete nextSelected[cleanId];
  const nextQty = { ...state.customQtyMap };
  delete nextQty[cleanId];

  return {
    manualProductIds: state.manualProductIds.filter((id) => id !== cleanId),
    dismissedProductIds: state.dismissedProductIds.includes(cleanId)
      ? state.dismissedProductIds
      : [...state.dismissedProductIds, cleanId],
    rowOrderIds: state.rowOrderIds.filter((id) => id !== cleanId),
    selectedMap: nextSelected,
    customQtyMap: nextQty,
  };
}

export function clearAllNeedImportRows(params: {
  state: NeedImportWorkspaceState;
  currentCandidateIds: string[];
}): NeedImportWorkspaceState {
  const { state, currentCandidateIds } = params;
  const dismissedSet = new Set([
    ...state.dismissedProductIds,
    ...currentCandidateIds,
  ]);
  return {
    manualProductIds: [],
    dismissedProductIds: Array.from(dismissedSet),
    rowOrderIds: [],
    selectedMap: {},
    customQtyMap: {},
  };
}

export function parseNullableStockBound(rawValue: string): number | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, Number(parsed.toFixed(2)));
}

export function formatStockBoundInput(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return '';
  }
  return String(Number(value));
}

export const CUSTOMER_GROUP_OPTIONS: string[] = [
  'Khách lẻ',
  'Cơ quan - Trường học',
  'Khách sỉ',
];

export const CASH_VOUCHER_CATEGORY_LABELS: Record<CashVoucherCategory, string> = {
  customer_debt: 'Thu nợ khách hàng',
  sales_income: 'Thu tiền đơn bán hàng',
  supplier_refund: 'NCC hoàn tiền / chiết khấu',
  other_income: 'Thu nhập khác',
  supplier_debt: 'Trả nợ nhà cung cấp',
  purchase_expense: 'Chi tiền nhập hàng',
  shipping_fee: 'Chi phí giao hàng / vận chuyển / gửi xe',
  operating_expense: 'Chi phí vận hành cửa hàng',
  customer_refund: 'Hoàn tiền cho khách',
  other_expense: 'Chi phí khác',
};

export const CASH_VOUCHER_CATEGORIES_BY_TYPE: Record<
  CashVoucherType,
  CashVoucherCategory[]
> = {
  receipt: ['customer_debt', 'sales_income', 'supplier_refund', 'other_income'],
  payment: [
    'supplier_debt',
    'purchase_expense',
    'shipping_fee',
    'operating_expense',
    'customer_refund',
    'other_expense',
  ],
};

export function getAllowedVoucherCategoriesForRole(
  role: UserRole | null | undefined,
  voucherType: CashVoucherType,
): CashVoucherCategory[] {
  if (role === 'staff') {
    return voucherType === 'receipt'
      ? ['customer_debt', 'sales_income']
      : ['customer_refund'];
  }
  return CASH_VOUCHER_CATEGORIES_BY_TYPE[voucherType];
}

export function formatVoucherCounterpartySlug(
  counterpartyName?: string | null,
): string {
  const raw = (counterpartyName ?? '').trim();
  if (!raw) return '';
  const normLower = normalizeVietnameseText(raw);
  if (
    !normLower ||
    normLower === 'khach le' ||
    normLower === 'khach hang' ||
    normLower === 'nha cung cap' ||
    normLower === 'nha cung cap le'
  ) {
    return '';
  }
  return formatOrderCustomerSlug(raw);
}

export function generateVoucherCode(
  voucherType: CashVoucherType,
  now: Date = new Date(),
  existingCodes: string[] = [],
  counterpartyName?: string | null,
): string {
  const prefix = voucherType === 'receipt' ? 'T' : 'C';
  return generateUniqueTimestampCode({
    prefix,
    now,
    existingCodes,
    suffix: formatVoucherCounterpartySlug(counterpartyName),
  });
}

export function getOrderPaidAmount(order: Pick<OrderRecord, 'total' | 'paidAmount' | 'isPaid'>): number {
  const total = Math.max(0, Math.round(Number(order.total) || 0));
  if (order.paidAmount !== undefined && order.paidAmount !== null && Number.isFinite(Number(order.paidAmount))) {
    const rawPaid = Math.max(0, Math.round(Number(order.paidAmount) || 0));
    if (order.isPaid && rawPaid === 0 && total > 0) {
      return total;
    }
    return Math.min(total, rawPaid);
  }
  return order.isPaid ? total : 0;
}

export function doesOrderCountTowardDebt(
  order: Pick<
    OrderRecord,
    'status' | 'isConfirmed' | 'isDelivered' | 'isPaid' | 'paidAmount'
  >,
): boolean {
  if (order.status === 'cancelled') return false;
  if (order.isConfirmed || order.isDelivered || order.isPaid) return true;
  if ((Number(order.paidAmount) || 0) > 0) return true;
  if (order.status && order.status !== 'pending') return true;
  return false;
}

export function getOrderRemainingDebt(
  order: Pick<
    OrderRecord,
    'total' | 'paidAmount' | 'isPaid' | 'status' | 'isConfirmed' | 'isDelivered'
  >,
): number {
  if (!doesOrderCountTowardDebt(order)) return 0;
  const total = Math.max(0, Math.round(Number(order.total) || 0));
  if (order.isPaid) return 0;
  return Math.max(0, total - getOrderPaidAmount(order));
}

export function derivePurchaseOrderStatus(params: {
  isConfirmed?: boolean;
  isDelivered?: boolean;
  isPaid?: boolean;
  currentStatus?: PurchaseOrderStatus;
}): PurchaseOrderStatus {
  if (params.currentStatus === 'cancelled') return 'cancelled';
  const confirmed = Boolean(params.isConfirmed);
  const delivered = Boolean(params.isDelivered);
  const paid = Boolean(params.isPaid);
  if (confirmed && delivered && paid) return 'completed';
  if (confirmed || delivered || paid) return 'confirmed';
  return 'pending';
}

export function doesPurchaseOrderCountTowardDebt(
  po: Pick<
    PurchaseOrderRecord,
    'status' | 'isConfirmed' | 'isDelivered' | 'isPaid' | 'paidAmount'
  >,
): boolean {
  if (po.status === 'cancelled') return false;
  const hasPaidAmount = (Number(po.paidAmount) || 0) > 0;
  if (
    po.isConfirmed === true ||
    po.isDelivered === true ||
    po.isPaid === true ||
    hasPaidAmount
  ) {
    return true;
  }
  // Đã đặt hàng (pending, chưa xác nhận & chưa giao) hoặc cả isConfirmed & isDelivered = false => chưa tính công nợ NCC
  if (
    po.status === 'pending' ||
    (po.isConfirmed === false && po.isDelivered === false)
  ) {
    return false;
  }
  // Tương thích ngược với dữ liệu cũ chỉ truyền totalAmount/paidAmount/isPaid
  return true;
}

export function getPurchaseOrderPaidAmount(
  po: Pick<PurchaseOrderRecord, 'totalAmount' | 'paidAmount' | 'isPaid' | 'status'>,
): number {
  if (po.status === 'cancelled') return 0;
  const total = Math.max(0, Math.round(Number(po.totalAmount) || 0));
  if (po.paidAmount !== undefined && po.paidAmount !== null && Number.isFinite(Number(po.paidAmount))) {
    const rawPaid = Math.max(0, Math.round(Number(po.paidAmount) || 0));
    if (po.isPaid && rawPaid === 0 && total > 0) {
      return total;
    }
    return Math.min(total, rawPaid);
  }
  if (po.status === 'pending' && po.isPaid !== true) return 0;
  return po.isPaid === false ? 0 : total;
}

export function getPurchaseOrderRemainingDebt(
  po: Pick<
    PurchaseOrderRecord,
    'totalAmount' | 'paidAmount' | 'isPaid' | 'status' | 'isConfirmed' | 'isDelivered'
  >,
): number {
  if (!doesPurchaseOrderCountTowardDebt(po)) return 0;
  const total = Math.max(0, Math.round(Number(po.totalAmount) || 0));
  if (po.isPaid === true) return 0;
  return Math.max(0, total - getPurchaseOrderPaidAmount(po));
}

export function calculateCustomerDebtMap(
  orders: OrderRecord[],
  customers: CustomerRecord[],
): Map<string, CustomerDebtSummary> {
  const customerById = new Map<string, CustomerRecord>();
  for (const c of customers) {
    customerById.set(c.id, c);
  }

  const map = new Map<string, CustomerDebtSummary>();
  const ensureEntry = (customerId: string): CustomerDebtSummary => {
    const existing = map.get(customerId);
    if (existing) return existing;
    const created: CustomerDebtSummary = {
      customerId,
      totalOrderAmount: 0,
      totalPaidAmount: 0,
      debtAmount: 0,
      unpaidOrderCount: 0,
    };
    map.set(customerId, created);
    return created;
  };

  for (const c of customers) {
    ensureEntry(c.id);
  }

  for (const order of orders) {
    if (!order.customerId || !doesOrderCountTowardDebt(order)) continue;
    const entry = ensureEntry(order.customerId);
    const total = Math.max(0, Math.round(Number(order.total) || 0));
    const paid = getOrderPaidAmount(order);
    const debt = getOrderRemainingDebt(order);
    entry.totalOrderAmount += total;
    entry.totalPaidAmount += paid;
    entry.debtAmount += debt;
    if (debt > 0) {
      entry.unpaidOrderCount += 1;
    }
  }

  return map;
}

export function calculateSupplierDebtMap(
  purchaseOrders: PurchaseOrderRecord[],
  suppliers: SupplierRecord[],
): Map<string, SupplierDebtSummary> {
  const map = new Map<string, SupplierDebtSummary>();
  const ensureEntry = (supplierId: string): SupplierDebtSummary => {
    const existing = map.get(supplierId);
    if (existing) return existing;
    const created: SupplierDebtSummary = {
      supplierId,
      totalPurchaseAmount: 0,
      totalPaidAmount: 0,
      debtAmount: 0,
      unpaidPoCount: 0,
    };
    map.set(supplierId, created);
    return created;
  };

  for (const s of suppliers) {
    ensureEntry(s.id);
  }

  for (const po of purchaseOrders) {
    if (!po.supplierId || !doesPurchaseOrderCountTowardDebt(po)) continue;
    const entry = ensureEntry(po.supplierId);
    const total = Math.max(0, Math.round(Number(po.totalAmount) || 0));
    const paid = getPurchaseOrderPaidAmount(po);
    const debt = getPurchaseOrderRemainingDebt(po);
    entry.totalPurchaseAmount += total;
    entry.totalPaidAmount += paid;
    entry.debtAmount += debt;
    if (debt > 0) {
      entry.unpaidPoCount += 1;
    }
  }

  return map;
}

export function calculateCashbookSummary(
  orders: OrderRecord[],
  purchaseOrders: PurchaseOrderRecord[],
  vouchers: CashVoucherRecord[],
): CashbookSummary {
  let totalReceipts = 0;
  let totalPayments = 0;
  let voucherExpenseExtra = 0;

  for (const v of vouchers) {
    const amt = Math.max(0, Math.round(Number(v.amount) || 0));
    if (v.voucherType === 'receipt') {
      totalReceipts += amt;
    } else {
      totalPayments += amt;
      if (
        v.category === 'shipping_fee' ||
        v.category === 'operating_expense' ||
        v.category === 'other_expense'
      ) {
        voucherExpenseExtra += amt;
      }
    }
  }

  let totalReceivable = 0;
  for (const order of orders) {
    totalReceivable += getOrderRemainingDebt(order);
  }

  let totalPayable = 0;
  let poExtraFeeTotal = 0;
  for (const po of purchaseOrders) {
    totalPayable += getPurchaseOrderRemainingDebt(po);
    if (po.status !== 'cancelled') {
      poExtraFeeTotal += Math.max(0, Math.round(Number(po.extraFeeTotal) || 0));
    }
  }

  return {
    totalReceipts,
    totalPayments,
    netCashflow: totalReceipts - totalPayments,
    totalReceivable,
    totalPayable,
    operatingAndExtraExpenses: voucherExpenseExtra + poExtraFeeTotal,
  };
}

export interface MergedCustomerPreview {
  primaryId: string;
  duplicateIds: string[];
  phone: string;
  fullName: string;
  defaultAddress: string;
  area: string;
  customerGroup: string;
  taxCode: string;
  bankAccount: string;
  bankName: string;
  email: string;
  notes: string;
  combinedOrdersCount: number;
  combinedTotalSpent: number;
}

export function buildMergedCustomerPreview(
  selectedCustomers: CustomerRecord[],
  primaryId: string,
): MergedCustomerPreview | null {
  if (selectedCustomers.length < 2) return null;
  const primary =
    selectedCustomers.find((c) => c.id === primaryId) ?? selectedCustomers[0];
  const others = selectedCustomers.filter((c) => c.id !== primary.id);
  const allOrdered = [primary, ...others];

  const pickFirstNonEmpty = (getter: (c: CustomerRecord) => string | null | undefined): string => {
    for (const c of allOrdered) {
      const val = (getter(c) ?? '').trim();
      if (val) return val;
    }
    return '';
  };

  const mergedNotesParts = Array.from(
    new Set(
      allOrdered
        .map((c) => c.notes.trim())
        .filter(Boolean),
    ),
  );

  return {
    primaryId: primary.id,
    duplicateIds: others.map((c) => c.id),
    phone: pickFirstNonEmpty((c) => c.phone),
    fullName: pickFirstNonEmpty((c) => c.fullName),
    defaultAddress: pickFirstNonEmpty((c) => c.defaultAddress),
    area: pickFirstNonEmpty((c) => c.area),
    customerGroup: pickFirstNonEmpty((c) => c.customerGroup) || 'Khách lẻ',
    taxCode: pickFirstNonEmpty((c) => c.taxCode),
    bankAccount: pickFirstNonEmpty((c) => c.bankAccount),
    bankName: pickFirstNonEmpty((c) => c.bankName),
    email: pickFirstNonEmpty((c) => c.email),
    notes: mergedNotesParts.join(' | '),
    combinedOrdersCount: allOrdered.reduce((s, c) => s + (c.totalOrders || 0), 0),
    combinedTotalSpent: allOrdered.reduce((s, c) => s + (c.totalSpent || 0), 0),
  };
}

export interface BulkStockAdjustmentLine {
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  currentStock: number;
  deltaQty: number;
  projectedStock: number;
  affectedDocCount: number;
}

function resolveMatchedProductForBulk(
  productId: string | undefined,
  sku: string | undefined,
  productsById: Map<string, Product>,
  productsBySku: Map<string, Product>,
): Product | undefined {
  const cleanId = (productId ?? '').trim();
  if (cleanId && productsById.has(cleanId)) {
    return productsById.get(cleanId);
  }
  const cleanSku = (sku ?? '').trim().toUpperCase();
  if (cleanSku && productsBySku.has(cleanSku)) {
    return productsBySku.get(cleanSku);
  }
  return undefined;
}

export function calculateOrderBulkStockDelta(
  selectedOrders: OrderRecord[],
  products: Product[],
): BulkStockAdjustmentLine[] {
  const productsById = new Map<string, Product>();
  const productsBySku = new Map<string, Product>();
  for (const p of products) {
    if (p.id) productsById.set(p.id, p);
    if (p.sku) productsBySku.set(p.sku.trim().toUpperCase(), p);
  }

  const agg = new Map<
    string,
    {
      productId: string;
      sku: string;
      productName: string;
      unit: string;
      currentStock: number;
      deltaQty: number;
      docKeys: Set<string>;
    }
  >();

  for (const order of selectedOrders) {
    if (order.status === 'cancelled') continue;
    const docKey = order.id || order.orderCode;
    for (const item of order.items) {
      const matched = resolveMatchedProductForBulk(
        item.productId,
        item.sku,
        productsById,
        productsBySku,
      );
      if (!matched) continue;
      const qty = Math.max(0, Number(item.quantity) || 0);
      const conv = Math.max(0.01, Number(item.conversionFactor) || 1);
      const restoreBaseQty = Number((qty * conv).toFixed(2));
      if (restoreBaseQty <= 0) continue;

      const existing = agg.get(matched.id) ?? {
        productId: matched.id,
        sku: matched.sku,
        productName: matched.name,
        unit: matched.baseUnit || matched.unit || item.unit || 'Cái',
        currentStock: Math.max(0, Number(matched.stock) || 0),
        deltaQty: 0,
        docKeys: new Set<string>(),
      };
      existing.deltaQty = Number((existing.deltaQty + restoreBaseQty).toFixed(2));
      existing.docKeys.add(docKey);
      agg.set(matched.id, existing);
    }
  }

  return Array.from(agg.values())
    .map((entry) => ({
      productId: entry.productId,
      sku: entry.sku,
      productName: entry.productName,
      unit: entry.unit,
      currentStock: entry.currentStock,
      deltaQty: entry.deltaQty,
      projectedStock: Number((entry.currentStock + entry.deltaQty).toFixed(2)),
      affectedDocCount: entry.docKeys.size,
    }))
    .sort((a, b) => Math.abs(b.deltaQty) - Math.abs(a.deltaQty));
}

export function calculatePurchaseBulkStockDelta(
  selectedPurchaseOrders: PurchaseOrderRecord[],
  products: Product[],
): BulkStockAdjustmentLine[] {
  const productsById = new Map<string, Product>();
  const productsBySku = new Map<string, Product>();
  for (const p of products) {
    if (p.id) productsById.set(p.id, p);
    if (p.sku) productsBySku.set(p.sku.trim().toUpperCase(), p);
  }

  const agg = new Map<
    string,
    {
      productId: string;
      sku: string;
      productName: string;
      unit: string;
      currentStock: number;
      deltaQty: number;
      docKeys: Set<string>;
    }
  >();

  for (const po of selectedPurchaseOrders) {
    if (po.status === 'cancelled' || po.stockAdded === false) continue;
    const docKey = po.id || po.poCode;
    for (const item of po.items) {
      const matched = resolveMatchedProductForBulk(
        item.productId,
        item.sku,
        productsById,
        productsBySku,
      );
      if (!matched) continue;
      const qty = Math.max(0, Number(item.quantity) || 0);
      const conv = Math.max(0.01, Number(item.conversionFactor) || 1);
      const baseDelta = Number((qty * conv).toFixed(2));
      if (baseDelta <= 0) continue;

      const existing = agg.get(matched.id) ?? {
        productId: matched.id,
        sku: matched.sku,
        productName: matched.name,
        unit: matched.baseUnit || matched.unit || item.unitLabel || 'Cái',
        currentStock: Math.max(0, Number(matched.stock) || 0),
        deltaQty: 0,
        docKeys: new Set<string>(),
      };
      existing.deltaQty = Number((existing.deltaQty - baseDelta).toFixed(2));
      existing.docKeys.add(docKey);
      agg.set(matched.id, existing);
    }
  }

  return Array.from(agg.values())
    .map((entry) => ({
      productId: entry.productId,
      sku: entry.sku,
      productName: entry.productName,
      unit: entry.unit,
      currentStock: entry.currentStock,
      deltaQty: entry.deltaQty,
      projectedStock: Math.max(0, Number((entry.currentStock + entry.deltaQty).toFixed(2))),
      affectedDocCount: entry.docKeys.size,
    }))
    .sort((a, b) => Math.abs(b.deltaQty) - Math.abs(a.deltaQty));
}

export function filterOrdersForBulk(
  orders: OrderRecord[],
  opts: {
    query?: string;
    status?: string;
    paymentState?: 'all' | 'paid' | 'paid_cash' | 'paid_transfer' | 'unpaid';
    fromDate?: string;
    toDate?: string;
  },
): OrderRecord[] {
  const normQuery = normalizeVietnameseText((opts.query ?? '').trim());
  const fromTs = opts.fromDate ? new Date(`${opts.fromDate}T00:00:00`).getTime() : null;
  const toTs = opts.toDate ? new Date(`${opts.toDate}T23:59:59.999`).getTime() : null;

  return orders.filter((order) => {
    if (opts.status && opts.status !== 'all') {
      const st = order.status ?? (order.isConfirmed ? 'confirmed' : 'pending');
      if (st !== opts.status) return false;
    }
    const isCash = order.paymentMethod === 'cash' || order.paymentMethod === 'cod';
    if (opts.paymentState === 'paid' && !order.isPaid) return false;
    if (opts.paymentState === 'paid_cash' && (!order.isPaid || !isCash)) {
      return false;
    }
    if (opts.paymentState === 'paid_transfer' && (!order.isPaid || isCash)) {
      return false;
    }
    if (opts.paymentState === 'unpaid' && order.isPaid) return false;

    if (fromTs !== null || toTs !== null) {
      const ts = parseOrderTimestamp(order);
      if (!ts) return false;
      if (fromTs !== null && ts < fromTs) return false;
      if (toTs !== null && ts > toTs) return false;
    }

    if (normQuery) {
      const haystack = normalizeVietnameseText(
        `${order.orderCode} ${order.customerName} ${order.phone} ${order.address} ${order.note}`,
      );
      if (!haystack.includes(normQuery)) return false;
    }
    return true;
  });
}

export function filterPurchaseOrdersForBulk(
  purchaseOrders: PurchaseOrderRecord[],
  opts: {
    query?: string;
    paymentState?: 'all' | 'paid' | 'unpaid';
    fromDate?: string;
    toDate?: string;
  },
): PurchaseOrderRecord[] {
  const normQuery = normalizeVietnameseText((opts.query ?? '').trim());
  const fromTs = opts.fromDate ? new Date(`${opts.fromDate}T00:00:00`).getTime() : null;
  const toTs = opts.toDate ? new Date(`${opts.toDate}T23:59:59.999`).getTime() : null;

  return purchaseOrders.filter((po) => {
    const isPaid = po.isPaid !== false;
    if (opts.paymentState === 'paid' && !isPaid) return false;
    if (opts.paymentState === 'unpaid' && isPaid) return false;

    if (fromTs !== null || toTs !== null) {
      const rawIso = po.importedAtIso || po.importedAt;
      const ts = rawIso ? new Date(rawIso).getTime() : NaN;
      if (!Number.isFinite(ts)) return false;
      if (fromTs !== null && ts < fromTs) return false;
      if (toTs !== null && ts > toTs) return false;
    }

    if (normQuery) {
      const haystack = normalizeVietnameseText(
        `${po.poCode} ${po.supplierName} ${po.note} ${po.createdByEmail}`,
      );
      if (!haystack.includes(normQuery)) return false;
    }
    return true;
  });
}

export function filterCustomersForBulk(
  customers: CustomerRecord[],
  opts: {
    query?: string;
    group?: string;
    onlyZeroOrders?: boolean;
  },
): CustomerRecord[] {
  const normQuery = normalizeVietnameseText((opts.query ?? '').trim());
  return customers.filter((c) => {
    if (opts.group && opts.group !== 'all') {
      const grp = (c.customerGroup ?? 'Khách lẻ').trim() || 'Khách lẻ';
      if (grp !== opts.group) return false;
    }
    if (opts.onlyZeroOrders && (c.totalOrders || 0) > 0) return false;
    if (normQuery) {
      const haystack = normalizeVietnameseText(
        `${c.fullName} ${c.phone} ${c.defaultAddress} ${c.area ?? ''} ${c.notes}`,
      );
      if (!haystack.includes(normQuery)) return false;
    }
    return true;
  });
}

export function parseNullableVatPercent(raw: unknown): {
  value: number | null;
  isValid: boolean;
} {
  if (raw === null || raw === undefined) {
    return { value: null, isValid: true };
  }
  const str = String(raw).trim().replace(/%/g, '').trim();
  if (!str) {
    return { value: null, isValid: true };
  }
  const num = Number(str.replace(',', '.'));
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return { value: null, isValid: false };
  }
  const clamped = Math.min(100, Math.max(0, num));
  return {
    value: Math.round(clamped * 100 * (1 + Number.EPSILON)) / 100,
    isValid: true,
  };
}

export function resolveProductVatPercent(
  product: Pick<Product, 'vatPercent' | 'categoryId' | 'categoryVatPercent'>,
  categories?: CategoryNode[] | Map<string, CategoryNode>,
): {
  vatPercent: number | null;
  source: 'product' | 'category' | 'none';
} {
  if (
    product.vatPercent !== null &&
    product.vatPercent !== undefined &&
    Number.isFinite(Number(product.vatPercent))
  ) {
    const clamped = Math.min(100, Math.max(0, Number(product.vatPercent)));
    return {
      vatPercent: Math.round(clamped * 100 * (1 + Number.EPSILON)) / 100,
      source: 'product',
    };
  }

  let matchedCatVat: number | null | undefined = product.categoryVatPercent;
  if (
    (matchedCatVat === null || matchedCatVat === undefined) &&
    product.categoryId &&
    categories
  ) {
    const cat =
      categories instanceof Map
        ? categories.get(product.categoryId)
        : categories.find((c) => c.id === product.categoryId);
    matchedCatVat = cat?.vatPercent;
  }

  if (
    matchedCatVat !== null &&
    matchedCatVat !== undefined &&
    Number.isFinite(Number(matchedCatVat))
  ) {
    const clamped = Math.min(100, Math.max(0, Number(matchedCatVat)));
    return {
      vatPercent: Math.round(clamped * 100 * (1 + Number.EPSILON)) / 100,
      source: 'category',
    };
  }

  return { vatPercent: null, source: 'none' };
}

export type BulkProductActiveMode = 'keep' | 'show' | 'hide';
export type BulkProductFeaturedMode = 'keep' | 'featured' | 'unfeatured';
export type BulkProductStockBoundMode = 'keep' | 'set' | 'clear';
export type BulkProductCategoryMode = 'keep' | 'set' | 'clear';
export type BulkProductVatMode = 'keep' | 'set' | 'clear';
export type BulkProductBaseUnitMode = 'keep' | 'set';

export interface BulkProductUpdateInput {
  productIds: string[];
  activeMode: BulkProductActiveMode;
  featuredMode?: BulkProductFeaturedMode;
  minStockMode: BulkProductStockBoundMode;
  minStockValue: string;
  maxStockMode: BulkProductStockBoundMode;
  maxStockValue: string;
  categoryMode?: BulkProductCategoryMode;
  categoryId?: string;
  vatMode?: BulkProductVatMode;
  vatValue?: string;
  baseUnitMode?: BulkProductBaseUnitMode;
  baseUnitValue?: string;
}

export function buildBulkProductUpdatePayload(input: BulkProductUpdateInput): {
  productIds: string[];
  categoryId?: string | null;
  vatPercent?: number | null;
  baseUnit?: string;
  isActive?: boolean;
  isFeatured?: boolean;
  minStock?: number | null;
  maxStock?: number | null;
  errorMessage?: string;
} {
  const cleanIds = Array.from(
    new Set(input.productIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (cleanIds.length === 0) {
    return {
      productIds: [],
      errorMessage: 'Vui lòng chọn ít nhất 1 hàng hóa để cập nhật.',
    };
  }

  const result: {
    productIds: string[];
    categoryId?: string | null;
    vatPercent?: number | null;
    baseUnit?: string;
    isActive?: boolean;
    isFeatured?: boolean;
    minStock?: number | null;
    maxStock?: number | null;
  } = {
    productIds: cleanIds,
  };

  const categoryMode = input.categoryMode ?? 'keep';
  if (categoryMode === 'clear') {
    result.categoryId = null;
  } else if (categoryMode === 'set') {
    const cleanCatId = (input.categoryId ?? '').trim();
    if (!cleanCatId) {
      return {
        productIds: cleanIds,
        errorMessage: 'Vui lòng chọn Nhóm hàng muốn chuyển sang.',
      };
    }
    result.categoryId = cleanCatId;
  }

  const vatMode = input.vatMode ?? 'keep';
  if (vatMode === 'clear') {
    result.vatPercent = null;
  } else if (vatMode === 'set') {
    const rawVat = (input.vatValue ?? '').trim();
    if (!rawVat) {
      return {
        productIds: cleanIds,
        errorMessage: 'Vui lòng nhập % thuế VAT hợp lệ (từ 0 đến 100).',
      };
    }
    const parsedVat = parseNullableVatPercent(rawVat);
    if (!parsedVat.isValid || parsedVat.value === null) {
      return {
        productIds: cleanIds,
        errorMessage: '% thuế VAT phải nằm trong khoảng 0 đến 100.',
      };
    }
    result.vatPercent = parsedVat.value;
  }

  const baseUnitMode = input.baseUnitMode ?? 'keep';
  if (baseUnitMode === 'set') {
    const cleanUnit = (input.baseUnitValue ?? '').trim();
    if (!cleanUnit) {
      return {
        productIds: cleanIds,
        errorMessage: 'Vui lòng nhập Đơn vị tính cơ bản (VD: Cái, Cây, Quyển).',
      };
    }
    result.baseUnit = cleanUnit;
  }

  if (input.activeMode === 'show') result.isActive = true;
  else if (input.activeMode === 'hide') result.isActive = false;

  if (input.featuredMode === 'featured') result.isFeatured = true;
  else if (input.featuredMode === 'unfeatured') result.isFeatured = false;

  if (input.minStockMode === 'clear') {
    result.minStock = null;
  } else if (input.minStockMode === 'set') {
    const parsed = parseNullableStockBound(input.minStockValue);
    if (parsed === null) {
      return {
        productIds: cleanIds,
        errorMessage: 'Vui lòng nhập giá trị Tồn nhỏ nhất hợp lệ (>= 0).',
      };
    }
    result.minStock = parsed;
  }

  if (input.maxStockMode === 'clear') {
    result.maxStock = null;
  } else if (input.maxStockMode === 'set') {
    const parsed = parseNullableStockBound(input.maxStockValue);
    if (parsed === null) {
      return {
        productIds: cleanIds,
        errorMessage: 'Vui lòng nhập giá trị Tồn lớn nhất hợp lệ (>= 0).',
      };
    }
    result.maxStock = parsed;
  }

  if (
    result.categoryId === undefined &&
    result.vatPercent === undefined &&
    result.baseUnit === undefined &&
    result.isActive === undefined &&
    result.isFeatured === undefined &&
    result.minStock === undefined &&
    result.maxStock === undefined
  ) {
    return {
      productIds: cleanIds,
      errorMessage:
        'Vui lòng chọn ít nhất 1 thay đổi (Nhóm hàng, % VAT, Hiển thị trang chủ, Thường bán / Nổi bật, ĐVT cơ bản, Tồn nhỏ nhất hoặc Tồn lớn nhất).',
    };
  }

  return result;
}

export type BulkCategoryVatMode = 'keep' | 'set' | 'clear';
export type BulkCategoryActiveMode = 'keep' | 'show' | 'hide';
export type BulkCategoryFeaturedMode = 'keep' | 'featured' | 'unfeatured';

export interface BulkCategoryUpdateInput {
  categoryIds: string[];
  vatMode?: BulkCategoryVatMode;
  vatValue?: string;
  activeMode: BulkCategoryActiveMode;
  featuredMode?: BulkCategoryFeaturedMode;
}

export function buildBulkCategoryUpdatePayload(
  input: BulkCategoryUpdateInput,
): {
  categoryIds: string[];
  vatPercent?: number | null;
  isActive?: boolean;
  isFeatured?: boolean;
  errorMessage?: string;
} {
  const cleanIds = Array.from(
    new Set(input.categoryIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (cleanIds.length === 0) {
    return {
      categoryIds: [],
      errorMessage: 'Vui lòng chọn ít nhất 1 nhóm hàng để cập nhật.',
    };
  }

  const result: {
    categoryIds: string[];
    vatPercent?: number | null;
    isActive?: boolean;
    isFeatured?: boolean;
  } = {
    categoryIds: cleanIds,
  };

  const vatMode = input.vatMode ?? 'keep';
  if (vatMode === 'clear') {
    result.vatPercent = null;
  } else if (vatMode === 'set') {
    const rawVat = (input.vatValue ?? '').trim();
    if (!rawVat) {
      return {
        categoryIds: cleanIds,
        errorMessage: 'Vui lòng nhập % thuế GTGT (VAT) hợp lệ từ 0 đến 100.',
      };
    }
    const parsedVat = parseNullableVatPercent(rawVat);
    if (!parsedVat.isValid || parsedVat.value === null) {
      return {
        categoryIds: cleanIds,
        errorMessage: '% thuế GTGT (VAT) phải nằm trong khoảng 0 đến 100.',
      };
    }
    result.vatPercent = parsedVat.value;
  }

  if (input.activeMode === 'show') result.isActive = true;
  else if (input.activeMode === 'hide') result.isActive = false;

  if (input.featuredMode === 'featured') result.isFeatured = true;
  else if (input.featuredMode === 'unfeatured') result.isFeatured = false;

  if (
    result.vatPercent === undefined &&
    result.isActive === undefined &&
    result.isFeatured === undefined
  ) {
    return {
      categoryIds: cleanIds,
      errorMessage:
        'Vui lòng chọn ít nhất 1 thay đổi (% thuế GTGT, Nhóm nổi bật hoặc Trạng thái hiển thị).',
    };
  }

  return result;
}

export function normalizePurchasePaymentMethod(
  raw: CashVoucherPaymentMethod | string | null | undefined,
): 'cash' | 'transfer' {
  return String(raw ?? '').trim().toLowerCase() === 'transfer'
    ? 'transfer'
    : 'cash';
}

export function normalizeOrderVoucherPaymentMethod(
  raw: string | null | undefined,
): 'cash' | 'transfer' {
  const val = String(raw ?? '').trim().toLowerCase();
  return val === 'cash' || val === 'cod' ? 'cash' : 'transfer';
}

export function computeOrderAutoVoucherAmount(input: {
  status?: string | null;
  isPaid?: boolean;
  totalAmount?: number;
  paidAmount?: number;
  manualPaidTotal?: number;
  manualRefundsTotal?: number;
}): number {
  const total = Math.max(0, Number(input.totalAmount) || 0);
  const paid = Math.max(0, Number(input.paidAmount) || 0);
  const manualPaid = Math.max(0, Number(input.manualPaidTotal) || 0);
  const manualRefunds = Math.max(0, Number(input.manualRefundsTotal) || 0);
  const targetPaid =
    input.status === 'cancelled'
      ? 0
      : input.isPaid
        ? Math.max(total, paid)
        : paid;
  if (targetPaid <= 0 && manualRefunds <= 0) {
    return 0;
  }
  return Math.max(
    0,
    Math.round((targetPaid + manualRefunds - manualPaid) * 100) / 100,
  );
}

export function computeRefundAdjustedPayment(input: {
  totalAmount: number;
  currentPaidAmount: number;
  deltaAmount: number;
  mode: 'refund' | 'revert';
}): {
  appliedAmount: number;
  nextPaidAmount: number;
  isPaid: boolean;
} {
  const total = Math.max(0, Number(input.totalAmount) || 0);
  const currentPaid = Math.max(0, Number(input.currentPaidAmount) || 0);
  const delta = Math.max(0, Number(input.deltaAmount) || 0);

  if (input.mode === 'refund') {
    const applied = Math.min(delta, currentPaid);
    const nextPaid = Math.max(0, Math.round((currentPaid - applied) * 100) / 100);
    return {
      appliedAmount: applied,
      nextPaidAmount: nextPaid,
      isPaid: total > 0 && nextPaid >= total,
    };
  }

  const remainingDue = Math.max(0, Math.round((total - currentPaid) * 100) / 100);
  const applied = Math.min(delta, remainingDue);
  const nextPaid = Math.min(total, Math.round((currentPaid + applied) * 100) / 100);
  return {
    appliedAmount: applied,
    nextPaidAmount: nextPaid,
    isPaid: total > 0 && nextPaid >= total,
  };
}

export const STAFF_ORDER_EDIT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const STAFF_CASHBOOK_MAX_AGE_DAYS = 7;

export const STAFF_ALLOWED_CASH_VOUCHER_CATEGORIES: readonly CashVoucherCategory[] = [
  'sales_income',
  'customer_debt',
  'customer_refund',
];

export type StaffBulkOrderAction =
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

export function isOrderCompleted(
  order: Partial<Pick<OrderRecord, 'status' | 'isConfirmed' | 'isDelivered' | 'isPaid'>>,
): boolean {
  return (
    order.status === 'completed' ||
    (Boolean(order.isConfirmed) &&
      Boolean(order.isDelivered) &&
      Boolean(order.isPaid))
  );
}

export function getOrderPermissionLockReason(
  role: UserRole | null | undefined,
  order: Partial<
    Pick<
      OrderRecord,
      'status' | 'isConfirmed' | 'isDelivered' | 'isPaid' | 'createdAtIso' | 'createdAt'
    >
  >,
  now: Date = new Date(),
): string | null {
  if (role === 'admin' || role === 'manager') {
    return null;
  }
  if (!role) {
    return 'Cần đăng nhập để thao tác đơn hàng.';
  }
  if (order.status === 'cancelled') {
    return 'Đơn hàng đã hủy. Chỉ Quản lý hoặc Quản trị viên mới được mở lại hoặc chỉnh sửa.';
  }
  if (isOrderCompleted(order)) {
    return 'Đơn hàng đã hoàn tất. Chỉ Quản lý hoặc Quản trị viên mới được sửa hoặc mở lại.';
  }

  const createdTs = parseOrderTimestamp({
    createdAtIso: order.createdAtIso,
    createdAt: order.createdAt ?? '',
  });
  if (
    createdTs !== null &&
    now.getTime() - createdTs > STAFF_ORDER_EDIT_MAX_AGE_MS
  ) {
    return 'Đơn hàng đã quá 24 giờ kể từ lúc tạo. Chỉ Quản lý hoặc Quản trị viên mới được chỉnh sửa.';
  }

  return null;
}

export function canStaffModifyOrder(
  role: UserRole | null | undefined,
  order: Partial<
    Pick<
      OrderRecord,
      'status' | 'isConfirmed' | 'isDelivered' | 'isPaid' | 'createdAtIso' | 'createdAt'
    >
  >,
  now: Date = new Date(),
): boolean {
  return getOrderPermissionLockReason(role, order, now) === null;
}

export function getOrderStatusTransitionError(
  role: UserRole | null | undefined,
  order: Partial<
    Pick<
      OrderRecord,
      'status' | 'isConfirmed' | 'isDelivered' | 'isPaid' | 'createdAtIso' | 'createdAt'
    >
  >,
  patch: {
    isConfirmed?: boolean;
    isDelivered?: boolean;
    isPaid?: boolean;
    status?: OrderRecord['status'];
  },
  now: Date = new Date(),
): string | null {
  const lockReason = getOrderPermissionLockReason(role, order, now);
  if (lockReason) {
    return lockReason;
  }
  if (role === 'staff') {
    if (patch.status === 'cancelled') {
      return 'Nhân viên không có quyền hủy đơn hàng. Vui lòng liên hệ Quản lý.';
    }
    if (order.isPaid && patch.isPaid === false) {
      return 'Nhân viên không có quyền hủy trạng thái đã thanh toán của đơn hàng.';
    }
  }
  return null;
}

export function canRoleRunBulkOrderAction(
  role: UserRole | null | undefined,
  action: StaffBulkOrderAction,
): boolean {
  if (role === 'admin' || role === 'manager') return true;
  if (role !== 'staff') return false;
  return (
    action === 'confirm' ||
    action === 'deliver' ||
    action === 'pay' ||
    action === 'pay_cash' ||
    action === 'pay_transfer'
  );
}

export function getAllowedFilterVoucherCategoriesForRole(
  role: UserRole | null | undefined,
): CashVoucherCategory[] {
  if (role === 'staff') {
    return [...STAFF_ALLOWED_CASH_VOUCHER_CATEGORIES];
  }
  return Object.keys(CASH_VOUCHER_CATEGORY_LABELS) as CashVoucherCategory[];
}

export function filterCashVouchersForRole(
  vouchers: CashVoucherRecord[],
  role: UserRole | null | undefined,
  currentUserEmail?: string | null,
  now: Date = new Date(),
): CashVoucherRecord[] {
  if (role === 'admin' || role === 'manager') {
    return vouchers;
  }
  if (role !== 'staff') {
    return [];
  }
  const normalizedEmail = (currentUserEmail ?? '').trim().toLowerCase();
  if (!normalizedEmail) {
    return [];
  }
  const minTs = now.getTime() - STAFF_CASHBOOK_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
  const allowedCats = new Set<CashVoucherCategory>(
    STAFF_ALLOWED_CASH_VOUCHER_CATEGORIES,
  );

  return vouchers.filter((voucher) => {
    if (!allowedCats.has(voucher.category)) return false;
    const creator = (voucher.createdByEmail ?? '').trim().toLowerCase();
    if (!creator || creator !== normalizedEmail) return false;
    const rawDate = voucher.voucherDateIso || voucher.createdAt || '';
    if (!rawDate) return false;
    const isoTs = Date.parse(rawDate);
    const parsedTs = Number.isFinite(isoTs)
      ? isoTs
      : resolveValidDate(rawDate)?.getTime() ?? NaN;
    if (!Number.isFinite(parsedTs) || parsedTs < minTs) return false;
    return true;
  });
}

export function scrubProductCostPricesForRole(
  products: Product[],
  role: UserRole | null | undefined,
): Product[] {
  if (canViewProductCostPrice(role)) {
    return products;
  }
  return products.map((product) => {
    if (product.costPrice === undefined) return product;
    const { costPrice: _omitted, ...rest } = product;
    return rest;
  });
}

export function scrubOrderCostPricesForRole(
  orders: OrderRecord[],
  role: UserRole | null | undefined,
): OrderRecord[] {
  if (canViewProductCostPrice(role)) {
    return orders;
  }
  return orders.map((order) => ({
    ...order,
    items: order.items.map((item) => {
      if (item.costPrice === undefined) return item;
      const { costPrice: _omitted, ...rest } = item;
      return rest;
    }),
  }));
}

function extractCustomerPhoneTokens(raw: string | null | undefined): string[] {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return [];
  const parts = trimmed
    .split(/[,;/]+/)
    .map((part) => part.replace(/[\s.-]/g, '').trim())
    .filter(Boolean);
  const tokens: string[] = [];
  for (const part of parts) {
    const digitsOnly = part.replace(/[^\d]/g, '');
    if (digitsOnly.length >= 6) {
      tokens.push(digitsOnly);
    } else {
      tokens.push(part.toLowerCase());
    }
  }
  return Array.from(new Set(tokens));
}

function doCustomerPhonesMatch(
  phoneA: string | null | undefined,
  phoneB: string | null | undefined,
): boolean {
  const tokensA = extractCustomerPhoneTokens(phoneA);
  const tokensB = extractCustomerPhoneTokens(phoneB);
  if (tokensA.length === 0 || tokensB.length === 0) return false;
  const setB = new Set(tokensB);
  return tokensA.some((token) => setB.has(token));
}

export function findCustomerForOrderTarget(
  customers: CustomerRecord[],
  target: {
    customerId?: string | null;
    phone?: string | null;
  },
): CustomerRecord | null {
  const targetId = (target.customerId ?? '').trim();
  if (targetId) {
    const byId = customers.find((c) => c.id === targetId);
    if (byId) return byId;
  }
  if ((target.phone ?? '').trim()) {
    const byPhone = customers.find((c) =>
      doCustomerPhonesMatch(c.phone, target.phone),
    );
    if (byPhone) return byPhone;
  }
  return null;
}

export function doesOrderBelongToCustomer(
  order: Pick<OrderRecord, 'customerId' | 'phone'>,
  customer: Pick<CustomerRecord, 'id' | 'phone'>,
): boolean {
  if (order.customerId) {
    return order.customerId === customer.id;
  }
  return doCustomerPhonesMatch(order.phone, customer.phone);
}

export function getCustomerMergeableUnpaidOrders(
  orders: OrderRecord[],
  customer: Pick<CustomerRecord, 'id' | 'phone'>,
): OrderRecord[] {
  return orders
    .filter(
      (order) =>
        doesOrderBelongToCustomer(order, customer) &&
        order.status !== 'cancelled' &&
        !order.isPaid,
    )
    .sort((a, b) => {
      const tsA = parseOrderTimestamp(a) ?? 0;
      const tsB = parseOrderTimestamp(b) ?? 0;
      return tsA - tsB;
    });
}

export function buildMergedUnpaidOrder(params: {
  customer: CustomerRecord;
  sourceOrders: OrderRecord[];
  existingOrderCodes?: string[];
  now?: Date;
}): {
  order: OrderRecord;
  paidAmountAlready: number;
} {
  const { customer, sourceOrders, existingOrderCodes = [] } = params;
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();

  const mergedItemsMap = new Map<string, CartItem>();
  const extraFees: ExtraFeeItem[] = [];
  let sourceNetProductsTotal = 0;
  let paidAmountAlready = 0;

  for (const src of sourceOrders) {
    for (const item of src.items) {
      const conv = Math.max(0.01, Number(item.conversionFactor ?? 1) || 1);
      const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
      const qty = Math.max(0, Number(item.quantity) || 0);
      if (qty <= 0) continue;

      const prodKey = (item.productId || item.sku || item.name).trim().toUpperCase();
      const mergeKey = `${prodKey}|${item.name.trim()}|${(item.variant ?? 'Tiêu chuẩn').trim()}|${(item.unit ?? 'Cái').trim()}|${unitPrice}|${conv}`;
      const existingItem = mergedItemsMap.get(mergeKey);
      if (existingItem) {
        mergedItemsMap.set(mergeKey, {
          ...existingItem,
          quantity: Number((existingItem.quantity + qty).toFixed(2)),
        });
      } else {
        mergedItemsMap.set(mergeKey, {
          ...item,
          conversionFactor: conv,
          unitPrice,
          quantity: Number(qty.toFixed(2)),
          discountPercent: 0,
          discountAmount: 0,
        });
      }
    }

    const orderFees = normalizeExtraFees(src.extraFees);
    for (const fee of orderFees) {
      extraFees.push({ ...fee });
    }
    const legacyShippingFee = Math.max(0, Math.round(Number(src.shippingFee) || 0));
    if (legacyShippingFee > 0) {
      extraFees.push({
        label: `Phí giao hàng (${src.orderCode || 'đơn cũ'})`,
        amount: legacyShippingFee,
      });
    }

    const orderFeeTotal =
      src.extraFeeTotal !== undefined && src.extraFeeTotal !== null
        ? Math.max(0, Math.round(Number(src.extraFeeTotal) || 0))
        : sumExtraFees(orderFees);
    const orderTotal = Math.max(0, Math.round(Number(src.total) || 0));
    sourceNetProductsTotal += Math.max(
      0,
      orderTotal - orderFeeTotal - legacyShippingFee,
    );
    paidAmountAlready += Math.min(orderTotal, getOrderPaidAmount(src));
  }

  const items = Array.from(mergedItemsMap.values());
  const subtotal = Math.round(
    items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
  );
  const extraFeeTotal = sumExtraFees(extraFees);
  const discountAmount = Math.min(
    subtotal,
    Math.max(0, Math.round(subtotal - sourceNetProductsTotal)),
  );
  const total = Math.max(0, subtotal - discountAmount + extraFeeTotal);

  const isConfirmed = sourceOrders.some((o) =>
    Boolean(o.isConfirmed || o.isDelivered),
  );
  const isDelivered =
    sourceOrders.length > 0 && sourceOrders.every((o) => Boolean(o.isDelivered));
  const status: OrderRecord['status'] = isConfirmed ? 'confirmed' : 'pending';
  const orderType: OrderRecord['orderType'] =
    sourceOrders.length > 0 && sourceOrders.every((o) => o.orderType === 'wholesale')
      ? 'wholesale'
      : 'retail';

  const latestWithAddress = [...sourceOrders]
    .reverse()
    .find((o) => Boolean(o.address?.trim()));
  const customerName =
    customer.fullName.trim() ||
    sourceOrders.find((o) => o.customerName.trim())?.customerName.trim() ||
    customer.phone.trim() ||
    'Khách lẻ';
  const phone =
    customer.phone.trim() ||
    sourceOrders.find((o) => o.phone.trim())?.phone.trim() ||
    '';
  const address =
    customer.defaultAddress.trim() ||
    latestWithAddress?.address.trim() ||
    'Tại quầy';
  const deliveryMethod = sourceOrders.some((o) => o.deliveryMethod === 'delivery')
    ? 'delivery'
    : 'pickup';
  const paymentMethod =
    sourceOrders[sourceOrders.length - 1]?.paymentMethod ?? 'transfer';

  const orderCode = generateUniqueOrderCode(
    now,
    existingOrderCodes,
    customerName,
  );

  return {
    order: {
      orderCode,
      customerId: customer.id.trim() || null,
      createdAt: formatDateTime24hWithWeekday(now),
      createdAtIso: nowIso,
      customerName,
      phone,
      deliveryMethod,
      address,
      note: 'Đơn gộp',
      paymentMethod,
      items,
      subtotal,
      discountAmount,
      shippingFee: 0,
      extraFees,
      extraFeeTotal,
      paidAmount: 0,
      total,
      status,
      isConfirmed,
      isDelivered,
      isPaid: false,
      confirmedAt: isConfirmed ? nowIso : null,
      deliveredAt: isDelivered ? nowIso : null,
      paidAt: null,
      orderType,
      orderSource: 'pos',
      syncedToSupabase: false,
    },
    paidAmountAlready: Math.min(total, Math.max(0, Math.round(paidAmountAlready))),
  };
}

export interface OrderUnpaidMergeInfo {
  customer: CustomerRecord;
  unpaidOrders: OrderRecord[];
  totalRemainingDebt: number;
}

export function buildOrderCustomerMergeLookup(
  orders: OrderRecord[],
  customers: CustomerRecord[] = [],
): Map<string, OrderUnpaidMergeInfo> {
  const result = new Map<string, OrderUnpaidMergeInfo>();
  const cache = new Map<string, OrderUnpaidMergeInfo | null>();

  for (const order of orders) {
    if (order.status === 'cancelled') continue;
    const rowKey = order.id ?? order.orderCode;
    if (!rowKey) continue;

    const matchedCustomer = findCustomerForOrderTarget(customers, {
      customerId: order.customerId,
      phone: order.phone,
    });

    const cleanOrderCustomerId = (order.customerId ?? '').trim();
    const phoneTokens = extractCustomerPhoneTokens(order.phone);
    const hasIdentity =
      Boolean(matchedCustomer) ||
      Boolean(cleanOrderCustomerId) ||
      phoneTokens.length > 0;
    if (!hasIdentity) continue;

    const cacheKey = matchedCustomer
      ? `cust:${matchedCustomer.id}`
      : cleanOrderCustomerId
        ? `id:${cleanOrderCustomerId}`
        : `phone:${[...phoneTokens].sort().join('|')}`;

    let info = cache.get(cacheKey);
    if (info === undefined) {
      const targetCustomer: CustomerRecord = matchedCustomer ?? {
        id: cleanOrderCustomerId,
        phone: order.phone.trim(),
        fullName: order.customerName.trim() || order.phone.trim() || 'Khách hàng',
        defaultAddress: order.address ?? '',
        notes: '',
        totalOrders: 0,
        totalSpent: 0,
        lastOrderAt: '',
      };

      const unpaidOrders = getCustomerMergeableUnpaidOrders(
        orders,
        targetCustomer,
      );
      if (unpaidOrders.length > 1) {
        const totalRemainingDebt = unpaidOrders.reduce(
          (sum, item) => sum + getOrderRemainingDebt(item),
          0,
        );
        info = {
          customer: targetCustomer,
          unpaidOrders,
          totalRemainingDebt,
        };
      } else {
        info = null;
      }
      cache.set(cacheKey, info);
    }

    if (info) {
      result.set(rowKey, info);
    }
  }

  return result;
}

export interface PosTabUnpaidMergeContext {
  customer: CustomerRecord;
  existingUnpaidOrders: OrderRecord[];
  includeActiveTab: boolean;
  activeTabTotal: number;
  totalOrderCount: number;
  totalCombinedAmount: number;
  totalRemainingDebt: number;
}

export function resolvePosTabUnpaidMergeInfo(params: {
  activeTab: PosDraftTab;
  selectedCustomer?: CustomerRecord | null;
  activeSourceOrder?: OrderRecord | null;
  orders: OrderRecord[];
  customers?: CustomerRecord[];
  isActiveTabLocked?: boolean;
  activeTabTotal: number;
}): PosTabUnpaidMergeContext | null {
  const {
    activeTab,
    selectedCustomer = null,
    activeSourceOrder = null,
    orders,
    customers = [],
    isActiveTabLocked = false,
    activeTabTotal,
  } = params;

  const matchedCustomer =
    selectedCustomer ??
    findCustomerForOrderTarget(customers, {
      customerId: activeTab.customerId,
      phone: activeTab.phone,
    });

  const cleanCustomerId = (
    matchedCustomer?.id ??
    activeTab.customerId ??
    ''
  ).trim();
  const phoneTokens = extractCustomerPhoneTokens(
    matchedCustomer?.phone || activeTab.phone,
  );
  const hasIdentity =
    Boolean(matchedCustomer) ||
    Boolean(cleanCustomerId) ||
    phoneTokens.length > 0;

  if (!hasIdentity) {
    return null;
  }

  const targetCustomer: CustomerRecord = matchedCustomer ?? {
    id: cleanCustomerId,
    phone: activeTab.phone.trim(),
    fullName:
      activeTab.customerName.trim() || activeTab.phone.trim() || 'Khách hàng',
    defaultAddress: activeTab.address ?? '',
    notes: '',
    totalOrders: 0,
    totalSpent: 0,
    lastOrderAt: '',
  };

  const allCustomerUnpaid = getCustomerMergeableUnpaidOrders(
    orders,
    targetCustomer,
  );

  const canIncludeActiveTab =
    activeTab.items.length > 0 && !activeTab.isPaid && !isActiveTabLocked;

  if (canIncludeActiveTab) {
    const otherExistingUnpaid = allCustomerUnpaid.filter(
      (order) =>
        !(
          (activeTab.sourceOrderId && order.id === activeTab.sourceOrderId) ||
          (activeTab.sourceOrderCode &&
            order.orderCode === activeTab.sourceOrderCode)
        ),
    );

    if (otherExistingUnpaid.length >= 1) {
      const safeActiveTotal = Math.max(
        0,
        Math.round(Number(activeTabTotal) || 0),
      );
      const activePaidAlready = activeSourceOrder
        ? Math.min(safeActiveTotal, getOrderPaidAmount(activeSourceOrder))
        : 0;
      const activeRemainingDebt = Math.max(
        0,
        safeActiveTotal - activePaidAlready,
      );
      const existingTotal = otherExistingUnpaid.reduce(
        (sum, order) => sum + Math.max(0, Math.round(Number(order.total) || 0)),
        0,
      );
      const existingDebt = otherExistingUnpaid.reduce(
        (sum, order) => sum + getOrderRemainingDebt(order),
        0,
      );

      return {
        customer: targetCustomer,
        existingUnpaidOrders: otherExistingUnpaid,
        includeActiveTab: true,
        activeTabTotal: safeActiveTotal,
        totalOrderCount: 1 + otherExistingUnpaid.length,
        totalCombinedAmount: safeActiveTotal + existingTotal,
        totalRemainingDebt: activeRemainingDebt + existingDebt,
      };
    }
  }

  if (allCustomerUnpaid.length >= 2) {
    return {
      customer: targetCustomer,
      existingUnpaidOrders: allCustomerUnpaid,
      includeActiveTab: false,
      activeTabTotal: 0,
      totalOrderCount: allCustomerUnpaid.length,
      totalCombinedAmount: allCustomerUnpaid.reduce(
        (sum, order) => sum + Math.max(0, Math.round(Number(order.total) || 0)),
        0,
      ),
      totalRemainingDebt: allCustomerUnpaid.reduce(
        (sum, order) => sum + getOrderRemainingDebt(order),
        0,
      ),
    };
  }

  return null;
}

export interface ConsolidatedPurchaseItemsResult {
  items: PurchaseOrderItem[];
  mergedRowCountByKey: number[];
  rawRowCount: number;
  mergedDuplicateGroupsCount: number;
}

export interface PurchaseCompletionItemAnalysis {
  item: PurchaseOrderItem;
  mergedRowCount: number;
  totalGrossCost: number;
  totalDiscountAmount: number;
  netTotalCost: number;
  totalBaseQuantity: number;
  effectiveBaseImportCost: number;
  oldBaseImportCost: number | null;
  costIncreasePercent: number | null;
  sellingPrice: number;
  profitMarginPercent: number;
  isCostIncreaseAlert: boolean;
  isLowMarginAlert: boolean;
  hasAlert: boolean;
}

export interface PurchaseCompletionSummary {
  rawRowCount: number;
  consolidatedItems: PurchaseOrderItem[];
  mergedDuplicateGroupsCount: number;
  totalGrossAmount: number;
  totalDiscountAmount: number;
  itemsTotal: number;
  extraFeeTotal: number;
  totalAmount: number;
  alertItemCount: number;
  costIncreaseAlertCount: number;
  lowMarginAlertCount: number;
  itemsAnalysis: PurchaseCompletionItemAnalysis[];
}

export type PurchaseItemConflictReason =
  | 'name_mismatch'
  | 'barcode_mismatch_for_existing_sku'
  | 'sku_mismatch_for_existing_barcode'
  | 'sku_barcode_split_conflict'
  | 'po_duplicate_code_different_name'
  | 'po_duplicate_code_mismatch'
  | 'missing_sku_for_new_product';

export interface PurchaseItemIdentityResult {
  isNewProduct: boolean;
  matchedProduct: Product | null;
  secondaryMatchedProduct: Product | null;
  cleanSku: string;
  cleanBarcode: string;
  cleanName: string;
  hasCatalogConflict: boolean;
  conflictReason: PurchaseItemConflictReason | null;
  conflictMessage: string | null;
  canConfirmExistingProduct: boolean;
}

export interface PurchaseDraftConflictItem {
  rowIndex: number;
  item: PurchaseOrderItem;
  reason: PurchaseItemConflictReason;
  message: string;
  matchedProduct: Product | null;
  secondaryMatchedProduct: Product | null;
  peerRowIndex: number | null;
  peerItem: PurchaseOrderItem | null;
  canConfirmExistingProduct: boolean;
}

export function normalizePurchaseNameForCompare(name: string): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

export function resolvePurchaseItemIdentity(
  rawItem: {
    productId?: string;
    sku?: string;
    barcode?: string;
    newProductBarcode?: string;
    productName?: string;
    isNewProduct?: boolean;
    identityConfirmed?: boolean;
  },
  products: Product[] = [],
): PurchaseItemIdentityResult {
  const productBySku = new Map<string, Product>();
  const productByBarcode = new Map<string, Product>();
  for (const prod of products) {
    if (prod.sku?.trim()) {
      productBySku.set(prod.sku.trim().toUpperCase(), prod);
    }
    if (prod.barcode?.trim()) {
      productByBarcode.set(prod.barcode.trim().toLowerCase(), prod);
    }
  }

  const cleanSku = (rawItem.sku ?? '').trim().toUpperCase();
  const cleanBarcode = (
    rawItem.barcode ??
    rawItem.newProductBarcode ??
    ''
  ).trim();
  const normBarcode = cleanBarcode.toLowerCase();
  const cleanName = (rawItem.productName ?? '').trim();
  const normName = normalizePurchaseNameForCompare(cleanName);

  const skuMatch = cleanSku ? productBySku.get(cleanSku) ?? null : null;
  const barcodeMatch = normBarcode
    ? productByBarcode.get(normBarcode) ?? null
    : null;

  // Rule: "chỉ tính là hàng mới nếu mã hàng mới hoặc mã vạch mới"
  // When neither SKU nor Barcode exists in catalog, it is strictly a NEW product (never matched by name alone).
  if (!skuMatch && !barcodeMatch) {
    const hasAnyCode = Boolean(cleanSku || cleanBarcode);
    if (!cleanSku && (cleanBarcode || cleanName)) {
      return {
        isNewProduct: true,
        matchedProduct: null,
        secondaryMatchedProduct: null,
        cleanSku,
        cleanBarcode,
        cleanName,
        hasCatalogConflict: true,
        conflictReason: 'missing_sku_for_new_product',
        conflictMessage: cleanBarcode
          ? `Hàng mới có mã vạch "${cleanBarcode}" nhưng chưa có Mã hàng (SKU). Vui lòng nhập Mã hàng (SKU).`
          : `Hàng mới "${cleanName}" chưa có Mã hàng (SKU). Vui lòng nhập Mã hàng (SKU).`,
        canConfirmExistingProduct: false,
      };
    }

    return {
      isNewProduct: hasAnyCode || Boolean(rawItem.isNewProduct),
      matchedProduct: null,
      secondaryMatchedProduct: null,
      cleanSku,
      cleanBarcode,
      cleanName,
      hasCatalogConflict: false,
      conflictReason: null,
      conflictMessage: null,
      canConfirmExistingProduct: false,
    };
  }

  // SKU and Barcode point to 2 DIFFERENT existing products
  if (skuMatch && barcodeMatch && skuMatch.id !== barcodeMatch.id) {
    return {
      isNewProduct: false,
      matchedProduct: skuMatch,
      secondaryMatchedProduct: barcodeMatch,
      cleanSku,
      cleanBarcode,
      cleanName,
      hasCatalogConflict: true,
      conflictReason: 'sku_barcode_split_conflict',
      conflictMessage: `Mã hàng "${cleanSku}" đang thuộc "${skuMatch.name}", nhưng Mã vạch "${cleanBarcode}" lại thuộc "${barcodeMatch.name}" (${barcodeMatch.sku}). Vui lòng sửa lại Mã hàng hoặc Mã vạch.`,
      canConfirmExistingProduct: false,
    };
  }

  const matchedProduct = (skuMatch ?? barcodeMatch)!;
  const matchedCatalogSku = matchedProduct.sku.trim().toUpperCase();
  const matchedCatalogBarcode = (matchedProduct.barcode ?? '').trim();
  const normCatalogBarcode = matchedCatalogBarcode.toLowerCase();
  const normCatalogName = normalizePurchaseNameForCompare(matchedProduct.name);

  const nameDiffers = Boolean(normName && normName !== normCatalogName);
  const skuDiffers = Boolean(cleanSku && cleanSku !== matchedCatalogSku);
  const barcodeDiffers = Boolean(
    normBarcode && normCatalogBarcode && normBarcode !== normCatalogBarcode,
  );

  if (skuDiffers && !rawItem.identityConfirmed) {
    return {
      isNewProduct: false,
      matchedProduct,
      secondaryMatchedProduct: null,
      cleanSku,
      cleanBarcode,
      cleanName,
      hasCatalogConflict: true,
      conflictReason: 'sku_mismatch_for_existing_barcode',
      conflictMessage: `Mã vạch "${cleanBarcode}" đã thuộc về "${matchedProduct.name}" (Mã hàng: ${matchedCatalogSku}) trong kho, nhưng đang nhập Mã hàng "${cleanSku}"${nameDiffers ? ` và Tên "${cleanName}"` : ''}. Cần xác nhận lại hoặc sửa Mã vạch / Mã hàng.`,
      canConfirmExistingProduct: true,
    };
  }

  if (barcodeDiffers && !rawItem.identityConfirmed) {
    return {
      isNewProduct: false,
      matchedProduct,
      secondaryMatchedProduct: null,
      cleanSku,
      cleanBarcode,
      cleanName,
      hasCatalogConflict: true,
      conflictReason: 'barcode_mismatch_for_existing_sku',
      conflictMessage: `Mã hàng "${cleanSku}" đã thuộc về "${matchedProduct.name}" (Mã vạch kho: ${matchedCatalogBarcode}) nhưng đang nhập Mã vạch "${cleanBarcode}"${nameDiffers ? ` và Tên "${cleanName}"` : ''}. Cần xác nhận lại hoặc sửa Mã hàng / Mã vạch.`,
      canConfirmExistingProduct: true,
    };
  }

  if (nameDiffers && !rawItem.identityConfirmed) {
    const codeLabel =
      skuMatch && barcodeMatch
        ? `Mã hàng "${cleanSku}" và Mã vạch "${cleanBarcode}"`
        : skuMatch
          ? `Mã hàng "${cleanSku}"`
          : `Mã vạch "${cleanBarcode}"`;
    return {
      isNewProduct: false,
      matchedProduct,
      secondaryMatchedProduct: null,
      cleanSku,
      cleanBarcode,
      cleanName,
      hasCatalogConflict: true,
      conflictReason: 'name_mismatch',
      conflictMessage: `${codeLabel} trùng với "${matchedProduct.name}" trong kho, nhưng tên hàng đang nhập là "${cleanName}". Cần xác nhận lại, đổi tên hàng hoặc sửa mã hàng / mã vạch.`,
      canConfirmExistingProduct: true,
    };
  }

  return {
    isNewProduct: false,
    matchedProduct,
    secondaryMatchedProduct: null,
    cleanSku,
    cleanBarcode,
    cleanName,
    hasCatalogConflict: false,
    conflictReason: null,
    conflictMessage: null,
    canConfirmExistingProduct: true,
  };
}

export function evaluatePurchaseDraftConflicts(
  items: PurchaseOrderItem[],
  products: Product[] = [],
): PurchaseDraftConflictItem[] {
  const conflicts: PurchaseDraftConflictItem[] = [];
  const conflictRowSet = new Set<number>();

  const identities = items.map((item) =>
    resolvePurchaseItemIdentity(item, products),
  );

  // 1. Catalog conflicts (per row)
  items.forEach((item, idx) => {
    const cleanSku = (item.sku ?? '').trim();
    const cleanBarcode = (item.barcode ?? item.newProductBarcode ?? '').trim();
    const cleanName = (item.productName ?? '').trim();
    const isBlankRow =
      !item.productId &&
      !item.isNewProduct &&
      !cleanSku &&
      !cleanBarcode &&
      !cleanName;
    if (isBlankRow) return;

    const idRes = identities[idx];
    if (idRes.hasCatalogConflict && idRes.conflictReason && idRes.conflictMessage) {
      conflictRowSet.add(idx);
      conflicts.push({
        rowIndex: idx,
        item,
        reason: idRes.conflictReason,
        message: idRes.conflictMessage,
        matchedProduct: idRes.matchedProduct,
        secondaryMatchedProduct: idRes.secondaryMatchedProduct,
        peerRowIndex: null,
        peerItem: null,
        canConfirmExistingProduct: idRes.canConfirmExistingProduct,
      });
    }
  });

  // 2. Intra-PO conflicts between two rows in the same receipt
  for (let i = 0; i < items.length; i += 1) {
    if (conflictRowSet.has(i)) continue;
    const itemI = items[i];
    const idI = identities[i];
    if (!idI.cleanSku && !idI.cleanBarcode && !idI.cleanName) continue;

    for (let j = 0; j < i; j += 1) {
      const itemJ = items[j];
      const idJ = identities[j];
      if (!idJ.cleanSku && !idJ.cleanBarcode && !idJ.cleanName) continue;

      const sameSku = Boolean(idI.cleanSku && idJ.cleanSku && idI.cleanSku === idJ.cleanSku);
      const sameBarcode = Boolean(
        idI.cleanBarcode &&
          idJ.cleanBarcode &&
          idI.cleanBarcode.toLowerCase() === idJ.cleanBarcode.toLowerCase(),
      );
      if (!sameSku && !sameBarcode) continue;

      const normNameI = normalizePurchaseNameForCompare(idI.cleanName);
      const normNameJ = normalizePurchaseNameForCompare(idJ.cleanName);
      const diffName = Boolean(normNameI && normNameJ && normNameI !== normNameJ);

      const diffSku = Boolean(
        idI.cleanSku && idJ.cleanSku && idI.cleanSku !== idJ.cleanSku,
      );
      const diffBarcode = Boolean(
        idI.cleanBarcode &&
          idJ.cleanBarcode &&
          idI.cleanBarcode.toLowerCase() !== idJ.cleanBarcode.toLowerCase(),
      );

      if (diffName) {
        const codeLabel =
          sameSku && sameBarcode
            ? `Mã hàng "${idI.cleanSku}" và Mã vạch "${idI.cleanBarcode}"`
            : sameSku
              ? `Mã hàng "${idI.cleanSku}"`
              : `Mã vạch "${idI.cleanBarcode}"`;
        conflictRowSet.add(i);
        conflicts.push({
          rowIndex: i,
          item: itemI,
          reason: 'po_duplicate_code_different_name',
          message: `Dòng #${i + 1} (${idI.cleanName || 'Chưa nhập tên'}) trùng ${codeLabel} với dòng #${j + 1} (${idJ.cleanName || 'Chưa nhập tên'}) nhưng khác tên hàng. Cần đồng bộ tên hoặc sửa mã hàng / mã vạch.`,
          matchedProduct: idI.matchedProduct ?? idJ.matchedProduct,
          secondaryMatchedProduct: null,
          peerRowIndex: j,
          peerItem: itemJ,
          canConfirmExistingProduct: Boolean(idI.matchedProduct ?? idJ.matchedProduct),
        });
        break;
      }

      if (diffSku || diffBarcode) {
        conflictRowSet.add(i);
        conflicts.push({
          rowIndex: i,
          item: itemI,
          reason: 'po_duplicate_code_mismatch',
          message: `Dòng #${i + 1} trùng ${sameSku ? `Mã hàng "${idI.cleanSku}"` : `Mã vạch "${idI.cleanBarcode}"`} với dòng #${j + 1} nhưng ${diffSku ? 'Mã hàng' : 'Mã vạch'} không khớp nhau.`,
          matchedProduct: idI.matchedProduct ?? idJ.matchedProduct,
          secondaryMatchedProduct: null,
          peerRowIndex: j,
          peerItem: itemJ,
          canConfirmExistingProduct: Boolean(idI.matchedProduct ?? idJ.matchedProduct),
        });
        break;
      }
    }
  }

  return conflicts;
}

export function consolidatePurchaseOrderItems(
  items: PurchaseOrderItem[],
  products: Product[] = [],
): ConsolidatedPurchaseItemsResult {
  const productById = new Map<string, Product>();
  const productBySku = new Map<string, Product>();
  const productByBarcode = new Map<string, Product>();
  for (const prod of products) {
    productById.set(prod.id, prod);
    if (prod.sku?.trim()) {
      productBySku.set(prod.sku.trim().toUpperCase(), prod);
    }
    if (prod.barcode?.trim()) {
      productByBarcode.set(prod.barcode.trim().toLowerCase(), prod);
    }
  }

  const groups: Array<{ key: string; rows: PurchaseOrderItem[] }> = [];
  const groupIndexByKey = new Map<string, number>();

  items.forEach((rawItem, idx) => {
    const cleanId = (rawItem.productId ?? '').trim();
    const cleanSku = (rawItem.sku ?? '').trim().toUpperCase();
    const normBarcode = (
      rawItem.barcode ??
      rawItem.newProductBarcode ??
      ''
    )
      .trim()
      .toLowerCase();
    const matchedProduct =
      (cleanId ? productById.get(cleanId) : undefined) ??
      (cleanSku ? productBySku.get(cleanSku) : undefined) ??
      (normBarcode ? productByBarcode.get(normBarcode) : undefined);

    const groupKey = matchedProduct
      ? `prod:${matchedProduct.id}`
      : cleanId
        ? `id:${cleanId}`
        : cleanSku
          ? `sku:${cleanSku}`
          : normBarcode
            ? `bc:${normBarcode}`
            : `row:${idx}`;

    const existingGroupIdx = groupIndexByKey.get(groupKey);
    if (existingGroupIdx !== undefined) {
      groups[existingGroupIdx].rows.push(rawItem);
    } else {
      groupIndexByKey.set(groupKey, groups.length);
      groups.push({ key: groupKey, rows: [rawItem] });
    }
  });

  const consolidatedItems: PurchaseOrderItem[] = [];
  const mergedRowCountByKey: number[] = [];
  let mergedDuplicateGroupsCount = 0;

  for (const group of groups) {
    const rows = group.rows;
    if (rows.length > 1) {
      mergedDuplicateGroupsCount += 1;
    }

    const first = rows[0];
    const cleanId = (first.productId ?? '').trim();
    const cleanSku = (first.sku ?? '').trim().toUpperCase();
    const normBarcode = (
      first.barcode ??
      first.newProductBarcode ??
      ''
    )
      .trim()
      .toLowerCase();
    const matchedProduct =
      (cleanId ? productById.get(cleanId) : undefined) ??
      (cleanSku ? productBySku.get(cleanSku) : undefined) ??
      (normBarcode ? productByBarcode.get(normBarcode) : undefined);

    const firstConv = Math.max(0.01, Number(first.conversionFactor) || 1);
    const firstUnitNorm = (first.unitLabel || '').trim().toLowerCase();
    const allSamePack = rows.every((r) => {
      const rConv = Math.max(0.01, Number(r.conversionFactor) || 1);
      const rUnitNorm = (r.unitLabel || '').trim().toLowerCase();
      return (
        Math.abs(rConv - firstConv) < 0.001 &&
        (rUnitNorm === firstUnitNorm || (!rUnitNorm && !firstUnitNorm))
      );
    });

    const targetConversionFactor = allSamePack ? firstConv : 1;
    const targetUnitLabel = allSamePack
      ? first.unitLabel.trim() ||
        matchedProduct?.baseUnit?.trim() ||
        matchedProduct?.unit?.trim() ||
        'Cái'
      : matchedProduct?.baseUnit?.trim() ||
        matchedProduct?.unit?.trim() ||
        first.unitLabel.trim() ||
        'Cái';

    let totalTargetQty = 0;
    let totalGross = 0;
    let totalDiscount = 0;
    let resolvedSellingPrice: number | undefined = undefined;
    let newProdSource: PurchaseOrderItem | undefined = undefined;

    for (const row of rows) {
      const qty = Math.max(0, Number(row.quantity) || 0);
      const conv = Math.max(0.01, Number(row.conversionFactor) || 1);
      const unitCost = Math.max(0, Number(row.unitCost) || 0);
      const rawDiscountAmt = Math.max(0, Number(row.discountAmount) || 0);
      const rawDiscountPct = Math.min(100, Math.max(0, Number(row.discountPercent) || 0));
      const resolvedRowDiscount =
        rawDiscountAmt > 0
          ? rawDiscountAmt
          : rawDiscountPct > 0 && unitCost > 0
            ? Number(((unitCost * rawDiscountPct) / 100).toFixed(2))
            : 0;
      const discountAmt = Math.min(unitCost, resolvedRowDiscount);
      totalTargetQty += allSamePack ? qty : qty * conv;
      totalGross += qty * unitCost;
      totalDiscount += qty * discountAmt;

      if (
        row.sellingPrice !== undefined &&
        Number.isFinite(Number(row.sellingPrice))
      ) {
        resolvedSellingPrice = Math.max(0, Number(row.sellingPrice));
      }
      if (row.isNewProduct && !newProdSource) {
        newProdSource = row;
      }
    }

    const cleanTotalQty = Number(totalTargetQty.toFixed(2));
    const totalNet = Math.max(0, totalGross - totalDiscount);
    const avgUnitCost =
      cleanTotalQty > 0 ? Number((totalGross / cleanTotalQty).toFixed(2)) : 0;
    const avgDiscountAmount =
      cleanTotalQty > 0
        ? Math.min(
            avgUnitCost,
            Number((totalDiscount / cleanTotalQty).toFixed(2)),
          )
        : 0;
    const avgNetUnitCost = Math.max(
      0,
      Number((avgUnitCost - avgDiscountAmount).toFixed(2)),
    );
    const avgDiscountPercent =
      avgUnitCost > 0
        ? Math.min(
            100,
            Number(((avgDiscountAmount / avgUnitCost) * 100).toFixed(2)),
          )
        : 0;

    const resolvedBarcode =
      (
        first.barcode ||
        first.newProductBarcode ||
        newProdSource?.barcode ||
        newProdSource?.newProductBarcode ||
        matchedProduct?.barcode ||
        ''
      ).trim() || undefined;
    const resolvedIsNew = matchedProduct
      ? false
      : Boolean(newProdSource ?? first.isNewProduct);

    const mergedItem: PurchaseOrderItem = {
      ...(newProdSource ?? first),
      productId: matchedProduct?.id ?? first.productId,
      sku: matchedProduct?.sku ?? first.sku,
      barcode: resolvedBarcode,
      newProductBarcode: resolvedIsNew ? resolvedBarcode : undefined,
      productName:
        matchedProduct && first.identityConfirmed && first.productName.trim()
          ? first.productName.trim()
          : matchedProduct?.name ?? first.productName,
      unitLabel: targetUnitLabel,
      conversionFactor: targetConversionFactor,
      quantity: cleanTotalQty,
      unitCost: avgUnitCost,
      discountPercent: avgDiscountPercent,
      discountAmount: avgDiscountAmount,
      netUnitCost: avgNetUnitCost,
      sellingPrice:
        resolvedSellingPrice !== undefined
          ? resolvedSellingPrice
          : matchedProduct?.price,
      lineTotal: Math.round(totalNet),
      isNewProduct: resolvedIsNew,
    };

    consolidatedItems.push(mergedItem);
    mergedRowCountByKey.push(rows.length);
  }

  return {
    items: consolidatedItems,
    mergedRowCountByKey,
    rawRowCount: items.length,
    mergedDuplicateGroupsCount,
  };
}

export function analyzePurchaseCompletionSummary(params: {
  items: PurchaseOrderItem[];
  extraFees?: ExtraFeeItem[];
  products: Product[];
  latestCostMap: Map<string, number>;
}): PurchaseCompletionSummary {
  const { items, extraFees = [], products, latestCostMap } = params;
  const consolidated = consolidatePurchaseOrderItems(items, products);

  const productById = new Map<string, Product>();
  const productBySku = new Map<string, Product>();
  for (const prod of products) {
    productById.set(prod.id, prod);
    if (prod.sku?.trim()) {
      productBySku.set(prod.sku.trim().toUpperCase(), prod);
    }
  }

  let totalGrossAmount = 0;
  let totalDiscountAmount = 0;
  let itemsTotal = 0;
  let alertItemCount = 0;
  let costIncreaseAlertCount = 0;
  let lowMarginAlertCount = 0;

  const itemsAnalysis: PurchaseCompletionItemAnalysis[] =
    consolidated.items.map((item, idx) => {
      const qty = Math.max(0, Number(item.quantity) || 0);
      const conv = Math.max(0.01, Number(item.conversionFactor) || 1);
      const unitCost = Math.max(0, Number(item.unitCost) || 0);
      const discountAmt = Math.min(
        unitCost,
        Math.max(0, Number(item.discountAmount) || 0),
      );

      const itemGross = Math.round(qty * unitCost);
      const itemDiscount = Math.round(qty * discountAmt);
      const netTotalCost = Math.max(0, itemGross - itemDiscount);
      const totalBaseQuantity = Math.max(
        0.01,
        Number((qty * conv).toFixed(2)),
      );
      const effectiveBaseImportCost =
        netTotalCost > 0
          ? Number((netTotalCost / totalBaseQuantity).toFixed(2))
          : 0;

      totalGrossAmount += itemGross;
      totalDiscountAmount += itemDiscount;
      itemsTotal += netTotalCost;

      const prod =
        (item.productId ? productById.get(item.productId) : undefined) ??
        (item.sku ? productBySku.get(item.sku.trim().toUpperCase()) : undefined);

      const rawOldCost = prod
        ? latestCostMap.get(prod.id) ?? prod.costPrice ?? 0
        : 0;
      const oldBaseImportCost =
        !item.isNewProduct && rawOldCost > 0 ? rawOldCost : null;

      const costIncreasePercent =
        oldBaseImportCost !== null && oldBaseImportCost > 0
          ? Number(
              (
                ((effectiveBaseImportCost - oldBaseImportCost) /
                  oldBaseImportCost) *
                100
              ).toFixed(2),
            )
          : null;

      const isCostIncreaseAlert =
        oldBaseImportCost !== null &&
        oldBaseImportCost > 0 &&
        (effectiveBaseImportCost - oldBaseImportCost) / oldBaseImportCost >
          0.05;

      const sellingPrice =
        item.sellingPrice !== undefined &&
        Number.isFinite(Number(item.sellingPrice))
          ? Math.max(0, Number(item.sellingPrice))
          : Math.max(0, Number(prod?.price ?? 0));

      const profitMarginPercent =
        sellingPrice > 0
          ? Number(
              (
                ((sellingPrice - effectiveBaseImportCost) / sellingPrice) *
                100
              ).toFixed(2),
            )
          : effectiveBaseImportCost > 0
            ? -100
            : 0;

      const isLowMarginAlert = profitMarginPercent < 10;
      const hasAlert = isCostIncreaseAlert || isLowMarginAlert;

      if (hasAlert) alertItemCount += 1;
      if (isCostIncreaseAlert) costIncreaseAlertCount += 1;
      if (isLowMarginAlert) lowMarginAlertCount += 1;

      return {
        item,
        mergedRowCount: consolidated.mergedRowCountByKey[idx] ?? 1,
        totalGrossCost: itemGross,
        totalDiscountAmount: itemDiscount,
        netTotalCost,
        totalBaseQuantity,
        effectiveBaseImportCost,
        oldBaseImportCost,
        costIncreasePercent,
        sellingPrice,
        profitMarginPercent,
        isCostIncreaseAlert,
        isLowMarginAlert,
        hasAlert,
      };
    });

  const extraFeeTotal = sumExtraFees(extraFees);

  return {
    rawRowCount: consolidated.rawRowCount,
    consolidatedItems: consolidated.items,
    mergedDuplicateGroupsCount: consolidated.mergedDuplicateGroupsCount,
    totalGrossAmount,
    totalDiscountAmount,
    itemsTotal,
    extraFeeTotal,
    totalAmount: itemsTotal + extraFeeTotal,
    alertItemCount,
    costIncreaseAlertCount,
    lowMarginAlertCount,
    itemsAnalysis,
  };
}

export function parsePurchaseIntegerInput(raw: unknown): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 0;
    return Math.max(0, Math.round(raw));
  }
  if (typeof raw === 'string') {
    const digits = raw.replace(/[^\d]/g, '');
    if (!digits) return 0;
    const parsed = parseInt(digits, 10);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  }
  return 0;
}

export function resolvePurchaseRowOnProductSelect(params: {
  currentRow: PurchaseOrderItem;
  product: Product;
  latestCostMap: Map<string, number>;
  latestPricingMap?: Map<string, ProductLatestImportPricing>;
}): PurchaseOrderItem {
  const { currentRow, product, latestCostMap, latestPricingMap } = params;
  const packOpts = getEffectivePurchasePackOptions(product);
  const firstPack = packOpts[0] ?? {
    label: product.baseUnit ?? product.unit ?? 'Cái',
    factor: 1,
  };
  const conversionFactor = Math.max(0.01, firstPack.factor);
  const qty = Math.max(1, Math.round(Number(currentRow.quantity) || 1));

  const preserveManualCost =
    Boolean(currentRow.manualUnitCost) && Number(currentRow.unitCost) > 0;
  let nextUnitCost: number;
  let synced: {
    discountPercent: number;
    discountAmount: number;
    netUnitCost: number;
  };
  if (preserveManualCost) {
    nextUnitCost = Math.max(0, Math.round(Number(currentRow.unitCost)));
    synced =
      currentRow.discountAmount > 0
        ? syncDiscountFromAmount(nextUnitCost, currentRow.discountAmount)
        : syncDiscountFromPercent(nextUnitCost, currentRow.discountPercent || 0);
  } else {
    const resolvedPricing = resolveUnitPricingForPack({
      latestPricing: latestPricingMap?.get(product.id),
      fallbackBaseCost: latestCostMap.get(product.id) ?? product.costPrice ?? 0,
      conversionFactor,
    });
    nextUnitCost = resolvedPricing.unitCost;
    synced = {
      discountPercent: resolvedPricing.discountPercent,
      discountAmount: resolvedPricing.discountAmount,
      netUnitCost: resolvedPricing.netUnitCost,
    };
  }
  const nextSellingPrice = Math.max(0, Math.round(Number(product.price) || 0));
  const { netUnitCost, lineTotal } = computePurchaseLineTotal(
    qty,
    nextUnitCost,
    synced.discountAmount,
  );

  return {
    ...currentRow,
    productId: product.id,
    sku: product.sku,
    barcode: product.barcode ?? '',
    newProductBarcode: undefined,
    productName: product.name,
    unitLabel: firstPack.label,
    conversionFactor,
    quantity: qty,
    unitCost: nextUnitCost,
    manualUnitCost: preserveManualCost,
    discountPercent: synced.discountPercent,
    discountAmount: synced.discountAmount,
    netUnitCost,
    sellingPrice: nextSellingPrice,
    lineTotal,
    isNewProduct: false,
    identityConfirmed: false,
  };
}

export const PURCHASE_DRAFTS_STORAGE_KEY = 'hl_purchase_order_drafts_v1';

export interface PurchaseDraftSupplierFields {
  name: string;
  shortName: string;
  taxCode: string;
  phone: string;
  address: string;
  area: string;
  paymentTerms: string;
  bankAccount: string;
  bankName: string;
  email: string;
  supplyCategory: string;
  notes: string;
}

export interface PurchaseOrderDraft {
  id: string;
  poCode: string;
  supplierMode: 'existing' | 'new';
  selectedSupplierId: string;
  newSupplier: PurchaseDraftSupplierFields;
  note: string;
  updateCostPrice: boolean;
  items: PurchaseOrderItem[];
  extraFees: ExtraFeeItem[];
  paidAmountInput: string;
  isPaidManual: boolean;
  autoCreatePaymentVoucher: boolean;
  purchasePaymentMethod: 'cash' | 'transfer';
  customUomRows?: number[];
  savedAtIso: string;
}

function getSafeStorage(
  customStorage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (customStorage) return customStorage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadStoredPurchaseDrafts(
  customStorage?: Pick<Storage, 'getItem'> | null,
): PurchaseOrderDraft[] {
  const storage =
    customStorage ??
    (typeof window !== 'undefined' && window.localStorage
      ? window.localStorage
      : null);
  if (!storage) return [];
  try {
    const raw = storage.getItem(PURCHASE_DRAFTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is PurchaseOrderDraft =>
          Boolean(entry) &&
          typeof entry === 'object' &&
          typeof (entry as PurchaseOrderDraft).id === 'string' &&
          Array.isArray((entry as PurchaseOrderDraft).items),
      )
      .sort((a, b) => Date.parse(b.savedAtIso) - Date.parse(a.savedAtIso));
  } catch {
    return [];
  }
}

export function saveStoredPurchaseDrafts(
  drafts: PurchaseOrderDraft[],
  customStorage?: Pick<Storage, 'setItem'> | null,
): void {
  const storage =
    customStorage ??
    (typeof window !== 'undefined' && window.localStorage
      ? window.localStorage
      : null);
  if (!storage) return;
  try {
    storage.setItem(PURCHASE_DRAFTS_STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function upsertPurchaseOrderDraft(
  draftInput: Omit<PurchaseOrderDraft, 'id' | 'savedAtIso'> & {
    id?: string;
    savedAtIso?: string;
  },
  customStorage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): { drafts: PurchaseOrderDraft[]; savedDraft: PurchaseOrderDraft } {
  const storage = getSafeStorage(customStorage);
  const existing = loadStoredPurchaseDrafts(storage);
  const nowIso = draftInput.savedAtIso ?? new Date().toISOString();
  const id =
    draftInput.id && draftInput.id.trim()
      ? draftInput.id.trim()
      : `po-draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const savedDraft: PurchaseOrderDraft = {
    ...draftInput,
    id,
    savedAtIso: nowIso,
    extraFees: normalizeExtraFees(draftInput.extraFees),
  };

  const nextDrafts = [
    savedDraft,
    ...existing.filter((entry) => entry.id !== id),
  ].sort((a, b) => Date.parse(b.savedAtIso) - Date.parse(a.savedAtIso));

  saveStoredPurchaseDrafts(nextDrafts, storage);
  return { drafts: nextDrafts, savedDraft };
}

export function removePurchaseOrderDraft(
  draftId: string,
  customStorage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): PurchaseOrderDraft[] {
  const storage = getSafeStorage(customStorage);
  const existing = loadStoredPurchaseDrafts(storage);
  const nextDrafts = existing.filter((entry) => entry.id !== draftId);
  saveStoredPurchaseDrafts(nextDrafts, storage);
  return nextDrafts;
}

export interface PurchaseOrderEditHydrationState {
  poCode: string;
  selectedSupplierId: string;
  preservedSupplierName: string;
  note: string;
  items: PurchaseOrderItem[];
  extraFees: ExtraFeeItem[];
  paidAmountInput: string;
  isPaidManual: boolean;
  autoCreatePaymentVoucher: boolean;
  purchasePaymentMethod: 'cash' | 'transfer';
}

export function canEditPurchaseOrder(
  po: Pick<PurchaseOrderRecord, 'id' | 'status'>,
): { editable: boolean; reason?: string } {
  if (!po.id || !po.id.trim()) {
    return {
      editable: false,
      reason: 'Phiếu nhập chưa có mã định danh từ máy chủ.',
    };
  }
  if (po.status === 'cancelled') {
    return {
      editable: false,
      reason: 'Không thể sửa phiếu nhập hàng đã hủy.',
    };
  }
  return { editable: true };
}

export function buildPurchaseEditHydrationState(params: {
  purchaseOrder: PurchaseOrderRecord;
  products: Product[];
  suppliers: SupplierRecord[];
  cashVouchers?: CashVoucherRecord[];
}): PurchaseOrderEditHydrationState {
  const {
    purchaseOrder,
    products,
    suppliers,
    cashVouchers = [],
  } = params;

  const productById = new Map<string, Product>();
  const productBySku = new Map<string, Product>();
  const productByBarcode = new Map<string, Product>();
  for (const prod of products) {
    productById.set(prod.id, prod);
    if (prod.sku?.trim()) {
      productBySku.set(prod.sku.trim().toUpperCase(), prod);
    }
    if (prod.barcode?.trim()) {
      productByBarcode.set(prod.barcode.trim().toLowerCase(), prod);
    }
  }

  const hydratedItems: PurchaseOrderItem[] = purchaseOrder.items.map((item) => {
    const cleanSku = (item.sku ?? '').trim().toUpperCase();
    const cleanBarcode = (item.barcode ?? item.newProductBarcode ?? '').trim();
    const matchedProd =
      (item.productId ? productById.get(item.productId) : undefined) ??
      (cleanSku ? productBySku.get(cleanSku) : undefined) ??
      (cleanBarcode
        ? productByBarcode.get(cleanBarcode.toLowerCase())
        : undefined);

    const resolvedBarcode =
      cleanBarcode || matchedProd?.barcode?.trim() || '';
    const resolvedUnitCost = Math.max(0, Math.round(Number(item.unitCost) || 0));
    const resolvedDiscountAmt = Math.min(
      resolvedUnitCost,
      Math.max(0, Math.round(Number(item.discountAmount) || 0)),
    );
    const resolvedDiscountPct =
      Number(item.discountPercent) > 0
        ? Math.min(100, Math.max(0, Number(item.discountPercent)))
        : resolvedUnitCost > 0 && resolvedDiscountAmt > 0
          ? Number(((resolvedDiscountAmt / resolvedUnitCost) * 100).toFixed(2))
          : 0;
    const resolvedQty = Math.max(1, Math.round(Number(item.quantity) || 1));
    const resolvedConv = Math.max(0.01, Number(item.conversionFactor) || 1);
    const { netUnitCost, lineTotal } = computePurchaseLineTotal(
      resolvedQty,
      resolvedUnitCost,
      resolvedDiscountAmt,
    );
    const resolvedName =
      (item.productName ?? '').trim() || matchedProd?.name || 'Sản phẩm';
    const nameDiffersFromCatalog = Boolean(
      matchedProd &&
        normalizePurchaseNameForCompare(resolvedName) !==
          normalizePurchaseNameForCompare(matchedProd.name),
    );

    return {
      ...item,
      productId: matchedProd?.id ?? item.productId ?? '',
      sku: (item.sku ?? '').trim() || matchedProd?.sku || '',
      barcode: resolvedBarcode,
      productName: resolvedName,
      unitLabel:
        (item.unitLabel ?? '').trim() ||
        matchedProd?.baseUnit ||
        matchedProd?.unit ||
        'Cái',
      conversionFactor: resolvedConv,
      quantity: resolvedQty,
      unitCost: resolvedUnitCost,
      manualUnitCost: resolvedUnitCost > 0,
      discountPercent: resolvedDiscountPct,
      discountAmount: resolvedDiscountAmt,
      netUnitCost,
      sellingPrice:
        item.sellingPrice !== undefined &&
        Number.isFinite(Number(item.sellingPrice))
          ? Math.max(0, Math.round(Number(item.sellingPrice)))
          : matchedProd?.price,
      lineTotal,
      isNewProduct: !matchedProd && Boolean((item.sku ?? '').trim()),
      identityConfirmed: nameDiffersFromCatalog,
    };
  });

  const matchedSupplier = purchaseOrder.supplierId
    ? suppliers.find((s) => s.id === purchaseOrder.supplierId)
    : undefined;

  const poVouchers = purchaseOrder.id
    ? cashVouchers.filter(
        (v) =>
          v.purchaseOrderId === purchaseOrder.id && v.voucherType === 'payment',
      )
    : [];
  const hasAutoVoucher = poVouchers.some((v) => Boolean(v.isAutoGenerated));
  const hasManualVoucherOnly = poVouchers.length > 0 && !hasAutoVoucher;

  const resolvedPaid = getPurchaseOrderPaidAmount(purchaseOrder);

  return {
    poCode: purchaseOrder.poCode,
    selectedSupplierId: matchedSupplier?.id ?? '',
    preservedSupplierName: matchedSupplier
      ? matchedSupplier.name
      : (purchaseOrder.supplierName ?? '').trim(),
    note: purchaseOrder.note ?? '',
    items: hydratedItems,
    extraFees: normalizeExtraFees(purchaseOrder.extraFees),
    paidAmountInput: String(Math.max(0, Math.round(resolvedPaid))),
    isPaidManual: true,
    autoCreatePaymentVoucher: hasManualVoucherOnly ? false : true,
    purchasePaymentMethod:
      purchaseOrder.paymentMethod === 'transfer' ? 'transfer' : 'cash',
  };
}

export interface CashVoucherOrderLookup {
  byId: Map<string, OrderRecord>;
  byCode: Map<string, OrderRecord>;
}

export function buildCashVoucherOrderLookup(
  orders: OrderRecord[],
): CashVoucherOrderLookup {
  const byId = new Map<string, OrderRecord>();
  const byCode = new Map<string, OrderRecord>();

  for (const order of orders) {
    if (order.id) {
      byId.set(order.id, order);
    }
    const trimmedCode = (order.orderCode ?? '').trim().toUpperCase();
    if (trimmedCode) {
      byCode.set(trimmedCode, order);
      const baseCode = stripOrderCodeCustomerSuffix(trimmedCode).toUpperCase();
      if (baseCode) {
        byCode.set(baseCode, order);
      }
    }
  }

  return { byId, byCode };
}

const WHOLESALE_ORDER_CODE_RE = /^(?:S\d[0-9AB]\d{6}|WS-)/i;
const RETAIL_ORDER_CODE_RE = /^(?:D\d[0-9AB]\d{6}|DH-)/i;
const PURCHASE_ORDER_CODE_RE = /^(?:N\d[0-9AB]\d{6}|PN-|PO-)/i;
const PURCHASE_VOUCHER_CATEGORIES = new Set<CashVoucherCategory>([
  'supplier_debt',
  'purchase_expense',
  'supplier_refund',
]);

export function isRetailOrderCashVoucher(
  voucher: CashVoucherRecord,
  orderLookup: CashVoucherOrderLookup,
): boolean {
  if (voucher.purchaseOrderId && !voucher.orderId) {
    return false;
  }

  const trimmedRelated = (voucher.relatedCode ?? '').trim().toUpperCase();
  const baseRelated = trimmedRelated
    ? stripOrderCodeCustomerSuffix(trimmedRelated).toUpperCase()
    : '';

  const linkedOrder =
    (voucher.orderId ? orderLookup.byId.get(voucher.orderId) : undefined) ??
    (trimmedRelated ? orderLookup.byCode.get(trimmedRelated) : undefined) ??
    (baseRelated ? orderLookup.byCode.get(baseRelated) : undefined);

  if (linkedOrder) {
    return linkedOrder.orderType !== 'wholesale';
  }

  if (PURCHASE_VOUCHER_CATEGORIES.has(voucher.category)) {
    return false;
  }

  const autoStrippedCode = voucher.voucherCode
    ? voucher.voucherCode.trim().replace(/^PT-AUTO-/i, '').toUpperCase()
    : '';
  const codeCandidate = baseRelated || trimmedRelated || autoStrippedCode;

  if (codeCandidate && PURCHASE_ORDER_CODE_RE.test(codeCandidate)) {
    return false;
  }
  if (codeCandidate && WHOLESALE_ORDER_CODE_RE.test(codeCandidate)) {
    return false;
  }
  if (codeCandidate && RETAIL_ORDER_CODE_RE.test(codeCandidate)) {
    return true;
  }

  if (voucher.orderId) {
    return true;
  }

  if (voucher.isAutoGenerated && voucher.category === 'sales_income') {
    return true;
  }

  return false;
}





