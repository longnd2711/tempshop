import type {
  CartItem,
  CategoryNode,
  CustomerRecord,
  DeletedOrderRecord,
  ExtraFeeItem,
  OrderLifecycleStatus,
  OrderRecord,
  PaymentMethod,
  PosDraftTab,
  Product,
  PurchasePackOption,
} from '../types/shop';
import {
  applyCustomerNameToOrderCode,
  buildCategoryDescendantSet,
  buildCategorySidebarTree,
  extractCategories,
  formatDateTime24hWithWeekday,
  formatVnNumber,
  generateOrderCode,
  generateUniqueOrderCode,
  getEffectiveSellingPackOptions,
  normalizeCategoryKey,
  normalizeVietnameseText,
  resolveSellingPackOption,
  resolveSellingPackUnitPrice,
  searchAndRankProducts,
  sortProductsByNewest,
  type CategorySidebarGroup,
} from './shopLogic';
import {
  normalizeExtraFees,
  parseOrderTimestamp,
  sumExtraFees,
} from './adminLogic';

export function isOrderCompleted(
  order: Pick<OrderRecord, 'status' | 'isConfirmed' | 'isDelivered' | 'isPaid'>,
): boolean {
  return (
    order.status !== 'cancelled' &&
    Boolean(order.isConfirmed) &&
    Boolean(order.isDelivered) &&
    Boolean(order.isPaid)
  );
}

export function isStorefrontSelfOrder(
  order: Pick<
    OrderRecord,
    | 'orderSource'
    | 'orderType'
    | 'status'
    | 'isConfirmed'
    | 'isDelivered'
    | 'isPaid'
    | 'confirmedByEmail'
    | 'deliveredByEmail'
    | 'paidByEmail'
    | 'phone'
  >,
): boolean {
  if (order.orderType === 'wholesale' || order.orderSource === 'wholesale') {
    return false;
  }
  if (order.orderSource === 'storefront') {
    return true;
  }
  if (order.orderSource === 'pos') {
    return false;
  }
  return (
    order.status !== 'cancelled' &&
    !order.isConfirmed &&
    !order.isDelivered &&
    !order.isPaid &&
    !(order.confirmedByEmail ?? '').trim() &&
    !(order.deliveredByEmail ?? '').trim() &&
    !(order.paidByEmail ?? '').trim() &&
    Boolean((order.phone ?? '').trim())
  );
}

export function deriveOrderLifecycleStatus(input: {
  isConfirmed?: boolean;
  isDelivered?: boolean;
  isPaid?: boolean;
  currentStatus?: OrderLifecycleStatus | null;
}): OrderLifecycleStatus {
  if (input.currentStatus === 'cancelled') {
    return 'cancelled';
  }
  const confirmed = Boolean(input.isConfirmed);
  const delivered = Boolean(input.isDelivered);
  const paid = Boolean(input.isPaid);
  if (confirmed && delivered && paid) {
    return 'completed';
  }
  if (input.currentStatus === 'shipping' && confirmed) {
    return 'shipping';
  }
  if (confirmed) {
    return 'confirmed';
  }
  return 'pending';
}

export function normalizePaymentMethod(raw: unknown): PaymentMethod {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (val === 'cash') return 'cash';
  if (val === 'cod') return 'cod';
  return 'transfer';
}

export function isCashPaymentMethod(raw: unknown): boolean {
  const method = normalizePaymentMethod(raw);
  return method === 'cash' || method === 'cod';
}

export function getPaymentMethodLabel(raw: unknown): string {
  const method = normalizePaymentMethod(raw);
  if (method === 'cash') return 'Tiền mặt';
  if (method === 'cod') return 'Tiền mặt (COD)';
  return 'Chuyển khoản QR';
}

export function resolveOrderDocumentMode(
  _isDelivered?: boolean,
): 'invoice' {
  return 'invoice';
}

export function syncPosTabOrderCodeWithCustomer(
  tab: Pick<PosDraftTab, 'orderCode' | 'sourceOrderCode'>,
  customerName: string,
): string {
  if (tab.sourceOrderCode) {
    return tab.orderCode;
  }
  return applyCustomerNameToOrderCode(tab.orderCode, customerName);
}

export const POS_TABS_STORAGE_KEY = 'vpp_huong_long_pos_tabs_v1';

const IGNORED_POS_ADDRESSES = new Set([
  'tại quầy',
  'tai quay',
  'nhận tại ct2.1111',
]);

export function splitCustomerAddresses(raw: string | null | undefined): string[] {
  if (!raw || typeof raw !== 'string') return [];
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const segment of raw.split(';')) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (IGNORED_POS_ADDRESSES.has(key) || seen.has(key)) continue;
    seen.add(key);
    parts.push(trimmed);
  }
  return parts;
}

export function mergeCustomerAddresses(
  existing: string | null | undefined,
  incoming: string | null | undefined,
): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const addr of [
    ...splitCustomerAddresses(existing),
    ...splitCustomerAddresses(incoming),
  ]) {
    const key = addr.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      parts.push(addr);
    }
  }
  return parts.join('; ');
}

export function rankCustomerMatchesForQuery(
  customers: CustomerRecord[],
  rawQuery: string,
  limit: number = 8,
): CustomerRecord[] {
  const normQuery = normalizeVietnameseText(rawQuery);
  if (!normQuery) {
    return customers.slice(0, limit);
  }

  const scored: Array<{ customer: CustomerRecord; score: number }> = [];
  for (const customer of customers) {
    const normName = normalizeVietnameseText(customer.fullName || '');
    const normPhone = normalizeVietnameseText(customer.phone || '');
    const normAddress = normalizeVietnameseText(customer.defaultAddress || '');
    const normNotes = normalizeVietnameseText(customer.notes || '');

    let score = -1;
    if (
      (normName && normName === normQuery) ||
      (normPhone && normPhone === normQuery)
    ) {
      score = 0;
    } else if (
      (normName && normName.startsWith(normQuery)) ||
      (normPhone && normPhone.startsWith(normQuery))
    ) {
      score = 1;
    } else if (
      (normName && normName.includes(normQuery)) ||
      (normPhone && normPhone.includes(normQuery))
    ) {
      score = 2;
    } else if (
      normAddress.includes(normQuery) ||
      normNotes.includes(normQuery)
    ) {
      score = 3;
    }

    if (score >= 0) {
      scored.push({ customer, score });
    }
  }

  scored.sort(
    (a, b) =>
      a.score - b.score ||
      (b.customer.totalOrders ?? 0) - (a.customer.totalOrders ?? 0) ||
      (a.customer.fullName || '').localeCompare(b.customer.fullName || '', 'vi'),
  );
  return scored.slice(0, limit).map((entry) => entry.customer);
}

export interface PosStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

function getDefaultPosStorage(): PosStorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function createPosTabId(now: number = Date.now()): string {
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `pos-${now}-${rand}`;
}

export function createNewPosTab(
  indexNumber: number = 1,
  now: Date = new Date(),
  _dailySequence: number = indexNumber,
  existingOrderCodes: string[] = [],
): PosDraftTab {
  const nowIso = now.toISOString();
  return {
    id: createPosTabId(now.getTime()),
    label: `Đơn ${indexNumber}`,
    orderCode: generateUniqueOrderCode(now, existingOrderCodes),
    sourceOrderId: null,
    sourceOrderCode: null,
    items: [],
    customerId: null,
    customerName: '',
    phone: '',
    address: '',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    discountPercent: 0,
    discountAmount: 0,
    extraFees: [],
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
    createdAtIso: nowIso,
    openedAtIso: nowIso,
    lastActivityAtIso: nowIso,
  };
}

export function isPosTabBlank(tab: PosDraftTab): boolean {
  return (
    tab.items.length === 0 &&
    sumExtraFees(tab.extraFees) === 0 &&
    !tab.sourceOrderCode &&
    !tab.sourceOrderId &&
    !tab.phone.trim() &&
    !tab.note.trim() &&
    (tab.customerName.trim() === '' ||
      tab.customerName.trim().toLowerCase() === 'khách lẻ')
  );
}

export function openOrderInPosTabs(
  tabs: PosDraftTab[],
  activeTabId: string,
  order: OrderRecord,
  now: Date = new Date(),
): {
  tabs: PosDraftTab[];
  activeTabId: string;
} {
  const nowIso = now.toISOString();
  const existing = tabs.find(
    (t) =>
      (t.sourceOrderCode && t.sourceOrderCode === order.orderCode) ||
      t.orderCode === order.orderCode,
  );
  if (existing) {
    return {
      tabs: tabs.map((t) =>
        t.id === existing.id
          ? {
              ...t,
              openedAtIso: t.openedAtIso || nowIso,
              lastActivityAtIso: nowIso,
            }
          : t,
      ),
      activeTabId: existing.id,
    };
  }

  const subtotal = order.items.reduce(
    (sum, item) =>
      sum +
      Math.round(
        Math.max(0, Math.round(Number(item.unitPrice) || 0)) *
          Math.max(0, Number(item.quantity) || 0),
      ),
    0,
  );
  const discountState = syncOrderDiscountFromAmount(
    subtotal,
    Number(order.discountAmount ?? 0),
  );

  const blankActive = tabs.find((t) => t.id === activeTabId && isPosTabBlank(t));
  const targetId = blankActive ? blankActive.id : createPosTabId(now.getTime());

  const populatedTab: PosDraftTab = {
    id: targetId,
    label: order.orderCode,
    orderCode: order.orderCode,
    sourceOrderId: order.id ?? null,
    sourceOrderCode: order.orderCode,
    items: order.items.map((item) => ({ ...item })),
    customerId: order.customerId ?? null,
    customerName:
      order.customerName === 'Khách lẻ' ? '' : order.customerName || '',
    phone: order.phone || '',
    address: order.address === 'Tại quầy' ? '' : order.address || '',
    note: order.note || '',
    deliveryMethod: 'delivery',
    paymentMethod: normalizePaymentMethod(order.paymentMethod),
    discountPercent: discountState.discountPercent,
    discountAmount: discountState.discountAmount,
    extraFees: normalizeExtraFees(order.extraFees),
    isConfirmed: order.isConfirmed,
    isDelivered: order.isDelivered,
    isPaid: order.isPaid,
    createdAtIso: order.createdAtIso || nowIso,
    openedAtIso: nowIso,
    lastActivityAtIso: nowIso,
  };

  if (blankActive) {
    return {
      tabs: tabs.map((t) => (t.id === blankActive.id ? populatedTab : t)),
      activeTabId: blankActive.id,
    };
  }

  return {
    tabs: [...tabs, populatedTab],
    activeTabId: populatedTab.id,
  };
}

export function formatPosTabDisplayTitle(
  tab: Pick<PosDraftTab, 'customerName' | 'phone'>,
  index: number,
): string {
  const cleanName = tab.customerName.trim();
  const cleanPhone = tab.phone.trim();
  if (cleanName && cleanName.toLowerCase() !== 'khách lẻ') {
    return `Đơn ${index + 1} · ${cleanName}`;
  }
  if (cleanPhone) {
    return `Đơn ${index + 1} · ${cleanPhone}`;
  }
  return `Đơn ${index + 1} (Khách lẻ)`;
}

export function calculatePosOrderTotals(
  items: CartItem[],
  discountAmountInput: number,
  extraFees: ExtraFeeItem[] = [],
): {
  itemCount: number;
  subtotal: number;
  discountAmount: number;
  discountPercent: number;
  extraFeeTotal: number;
  total: number;
} {
  const itemCount = items.reduce(
    (sum, item) => sum + Math.max(0, Number(item.quantity) || 0),
    0,
  );
  const roundedSubtotal = items.reduce(
    (sum, item) =>
      sum +
      Math.round(
        Math.max(0, Math.round(Number(item.unitPrice) || 0)) *
          Math.max(0, Number(item.quantity) || 0),
      ),
    0,
  );
  const clampedDiscount = Math.min(
    roundedSubtotal,
    Math.max(0, Math.round(Number(discountAmountInput) || 0)),
  );
  const discountPercent =
    roundedSubtotal > 0
      ? Math.round(((clampedDiscount / roundedSubtotal) * 100) * 100 * (1 + Number.EPSILON)) / 100
      : 0;
  const extraFeeTotal = sumExtraFees(extraFees);
  const total = Math.max(0, roundedSubtotal - clampedDiscount) + extraFeeTotal;

  return {
    itemCount: Number(itemCount.toFixed(2)),
    subtotal: roundedSubtotal,
    discountAmount: clampedDiscount,
    discountPercent,
    extraFeeTotal,
    total,
  };
}

export function syncOrderDiscountFromPercent(
  subtotalInput: number,
  percentInput: number,
): {
  discountPercent: number;
  discountAmount: number;
  total: number;
} {
  const subtotal = Math.max(0, Math.round(Number(subtotalInput) || 0));
  const rawPct = Math.min(100, Math.max(0, Number(percentInput) || 0));
  const pct = Math.round(rawPct * 100 * (1 + Number.EPSILON)) / 100;
  const discountAmount = Math.round((subtotal * pct) / 100);
  return {
    discountPercent: pct,
    discountAmount,
    total: Math.max(0, subtotal - discountAmount),
  };
}

export function syncOrderDiscountFromAmount(
  subtotalInput: number,
  amountInput: number,
): {
  discountPercent: number;
  discountAmount: number;
  total: number;
} {
  const subtotal = Math.max(0, Math.round(Number(subtotalInput) || 0));
  const rawAmt = Math.max(0, Math.round(Number(amountInput) || 0));
  const discountAmount = subtotal > 0 ? Math.min(subtotal, rawAmt) : 0;
  const discountPercent =
    subtotal > 0
      ? Math.round(((discountAmount / subtotal) * 100) * 100 * (1 + Number.EPSILON)) / 100
      : 0;
  return {
    discountPercent,
    discountAmount,
    total: Math.max(0, subtotal - discountAmount),
  };
}

export function addPosItemToDraft(
  items: CartItem[],
  product: Product,
  variant: string,
  quantityInput: number = 1,
  packOption?: Pick<PurchasePackOption, 'label' | 'factor' | 'sellingPrice'> | null,
): CartItem[] {
  const qty = Number(quantityInput);
  if (!Number.isFinite(qty) || qty <= 0) return items;
  const resolvedVariant = variant.trim() || product.variants[0] || 'Tiêu chuẩn';

  const resolvedPack = packOption
    ? {
        label: packOption.label.trim() || product.unit || product.baseUnit || 'Cái',
        factor: Math.max(0.01, Number(packOption.factor) || 1),
        sellingPrice:
          packOption.sellingPrice !== null && packOption.sellingPrice !== undefined
            ? Number(packOption.sellingPrice)
            : resolveSellingPackUnitPrice(product, packOption),
      }
    : resolveSellingPackOption(product);

  const unitLabel = resolvedPack.label;
  const conversionFactor = Math.max(0.01, Number(resolvedPack.factor) || 1);
  const unitPrice = Math.max(0, Math.round(resolvedPack.sellingPrice));
  const baseCost = Math.max(0, Number(product.costPrice) || 0);
  const costPrice = Math.max(0, Math.round(baseCost * conversionFactor));

  const existingIndex = items.findIndex(
    (item) =>
      item.productId === product.id &&
      item.variant === resolvedVariant &&
      (item.unit || '').trim().toLowerCase() === unitLabel.trim().toLowerCase(),
  );
  if (existingIndex >= 0) {
    return items.map((item, idx) =>
      idx === existingIndex
        ? { ...item, quantity: Number((item.quantity + qty).toFixed(2)) }
        : item,
    );
  }

  return [
    ...items,
    {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      categoryLabel: product.categoryLabel || product.category,
      unit: unitLabel,
      variant: resolvedVariant,
      unitPrice,
      costPrice,
      conversionFactor,
      quantity: Number(qty.toFixed(2)),
      image: product.image,
    },
  ];
}

export function setPosItemQuantity(
  items: CartItem[],
  productId: string,
  variant: string,
  quantityInput: number,
  unit?: string,
): CartItem[] {
  const cleanUnit = unit?.trim().toLowerCase();
  const matchesTarget = (item: CartItem) =>
    item.productId === productId &&
    item.variant === variant &&
    (cleanUnit === undefined ||
      (item.unit || '').trim().toLowerCase() === cleanUnit);

  const qty = Number(quantityInput);
  if (!Number.isFinite(qty) || qty <= 0) {
    return items.filter((item) => !matchesTarget(item));
  }
  return items.map((item) =>
    matchesTarget(item) ? { ...item, quantity: Number(qty.toFixed(2)) } : item,
  );
}

export function changePosItemPack(
  items: CartItem[],
  product: Product,
  target: { productId: string; variant: string; unit: string },
  nextUnitLabel: string,
): CartItem[] {
  const pack = resolveSellingPackOption(product, nextUnitLabel);
  const targetIdx = items.findIndex(
    (item) =>
      item.productId === target.productId &&
      item.variant === target.variant &&
      (item.unit || '').trim().toLowerCase() === target.unit.trim().toLowerCase(),
  );
  if (targetIdx < 0) return items;

  const targetItem = items[targetIdx];
  const baseCost = Math.max(0, Number(product.costPrice) || 0);
  const nextCost = Math.max(0, Math.round(baseCost * pack.factor));

  const duplicateIdx = items.findIndex(
    (item, idx) =>
      idx !== targetIdx &&
      item.productId === target.productId &&
      item.variant === target.variant &&
      (item.unit || '').trim().toLowerCase() === pack.label.trim().toLowerCase(),
  );

  if (duplicateIdx >= 0) {
    return items
      .map((item, idx) =>
        idx === duplicateIdx
          ? {
              ...item,
              quantity: Number((item.quantity + targetItem.quantity).toFixed(2)),
            }
          : item,
      )
      .filter((_, idx) => idx !== targetIdx);
  }

  return items.map((item, idx) =>
    idx === targetIdx
      ? {
          ...item,
          unit: pack.label,
          conversionFactor: pack.factor,
          unitPrice: pack.sellingPrice,
          costPrice: nextCost,
        }
      : item,
  );
}

export interface AutoConvertPosItemPacksResult {
  items: CartItem[];
  converted: boolean;
  summaryText?: string;
}

export function autoConvertPosItemPacks(
  items: CartItem[],
  product: Product,
  variant: string,
): AutoConvertPosItemPacksResult {
  const resolvedVariant = variant.trim() || product.variants[0] || 'Tiêu chuẩn';
  const rawPacks = getEffectiveSellingPackOptions(product).filter(
    (opt) => Number.isFinite(opt.factor) && opt.factor > 0,
  );

  if (rawPacks.length <= 1) {
    return { items, converted: false };
  }

  const groupIndices: number[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    if (it.productId === product.id && it.variant === resolvedVariant) {
      groupIndices.push(i);
    }
  }
  if (groupIndices.length === 0) {
    return { items, converted: false };
  }

  // Deduplicate pack options that share the exact same conversion factor
  // (preferring a label that is already present in the current cart group)
  const existingLabelSet = new Set(
    groupIndices.map((idx) => (items[idx].unit || '').trim().toLowerCase()),
  );
  const packByFactor = new Map<number, (typeof rawPacks)[number]>();
  for (const opt of rawPacks) {
    const factorKey = Number(opt.factor.toFixed(4));
    const current = packByFactor.get(factorKey);
    if (
      !current ||
      existingLabelSet.has((opt.label || '').trim().toLowerCase())
    ) {
      packByFactor.set(factorKey, opt);
    }
  }

  const sortedPacks = Array.from(packByFactor.values()).sort(
    (a, b) => b.factor - a.factor,
  );
  if (sortedPacks.length <= 1) {
    return { items, converted: false };
  }

  const knownLabelSet = new Set(
    sortedPacks.map((opt) => (opt.label || '').trim().toLowerCase()),
  );
  const pooledIndices = groupIndices.filter((idx) =>
    knownLabelSet.has((items[idx].unit || '').trim().toLowerCase()),
  );
  if (pooledIndices.length === 0) {
    return { items, converted: false };
  }

  const pooledIndexSet = new Set(pooledIndices);
  const existingPriceByUnit = new Map<string, number>();
  let totalBaseQty = 0;

  for (const idx of pooledIndices) {
    const it = items[idx];
    const unitKey = (it.unit || '').trim().toLowerCase();
    const conv = Math.max(0.01, Number(it.conversionFactor) || 1);
    totalBaseQty += it.quantity * conv;
    if (!existingPriceByUnit.has(unitKey)) {
      existingPriceByUnit.set(unitKey, it.unitPrice);
    }
  }
  totalBaseQty = Number(totalBaseQty.toFixed(4));

  if (!Number.isFinite(totalBaseQty) || totalBaseQty <= 0) {
    return { items, converted: false };
  }

  const allocated: Array<{ pack: (typeof sortedPacks)[number]; qty: number }> = [];
  let remaining = totalBaseQty;

  for (let i = 0; i < sortedPacks.length - 1; i += 1) {
    const pack = sortedPacks[i];
    const count = Math.floor((remaining + 1e-9) / pack.factor);
    if (count > 0) {
      allocated.push({ pack, qty: count });
      remaining = Math.max(0, Number((remaining - count * pack.factor).toFixed(4)));
    }
  }

  const smallestPack = sortedPacks[sortedPacks.length - 1];
  if (remaining > 1e-6) {
    const remQty = Number((remaining / smallestPack.factor).toFixed(2));
    if (remQty > 0) {
      allocated.push({ pack: smallestPack, qty: remQty });
    }
  }

  if (allocated.length === 0) {
    return { items, converted: false };
  }

  // Check if current pooled lines already match the allocated pack breakdown
  const currentSignature = pooledIndices
    .map((idx) => {
      const it = items[idx];
      return `${(it.unit || '').trim().toLowerCase()}:${Number(it.quantity.toFixed(2))}`;
    })
    .join('|');
  const nextSignature = allocated
    .map((entry) => `${entry.pack.label.trim().toLowerCase()}:${Number(entry.qty.toFixed(2))}`)
    .join('|');

  if (currentSignature === nextSignature) {
    return { items, converted: false };
  }

  const baseCost = Math.max(0, Number(product.costPrice) || 0);
  const convertedItems: CartItem[] = allocated.map(({ pack, qty }) => {
    const unitKey = pack.label.trim().toLowerCase();
    const preservedPrice = existingPriceByUnit.get(unitKey);
    const unitPrice =
      preservedPrice !== undefined
        ? Math.max(0, Math.round(preservedPrice))
        : Math.max(0, Math.round(pack.sellingPrice));
    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      categoryLabel: product.categoryLabel || product.category,
      unit: pack.label,
      variant: resolvedVariant,
      unitPrice,
      costPrice: Math.max(0, Math.round(baseCost * pack.factor)),
      conversionFactor: pack.factor,
      quantity: Number(qty.toFixed(2)),
      image: product.image,
    };
  });

  const insertAt = pooledIndices[0];
  const nextItems: CartItem[] = [];
  for (let i = 0; i < items.length; i += 1) {
    if (i === insertAt) {
      nextItems.push(...convertedItems);
    }
    if (!pooledIndexSet.has(i)) {
      nextItems.push(items[i]);
    }
  }

  const breakdownText = convertedItems
    .map(
      (it) =>
        `${formatVnNumber(it.quantity, { maximumFractionDigits: 2 })} ${it.unit}`,
    )
    .join(' + ');

  return {
    items: nextItems,
    converted: true,
    summaryText: `Đã tự quy đổi ${product.name}: ${breakdownText}`,
  };
}


export function findExactProductByCode(
  products: Product[],
  rawCode: string,
): Product | null {
  const clean = rawCode.trim().toLowerCase();
  if (!clean) return null;

  const byBarcode = products.find(
    (p) => (p.barcode ?? '').trim().toLowerCase() === clean,
  );
  if (byBarcode) return byBarcode;

  const bySku = products.find(
    (p) => (p.sku ?? '').trim().toLowerCase() === clean,
  );
  return bySku ?? null;
}

export function searchPosProducts(
  products: Product[],
  rawQuery: string,
): Product[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return sortProductsByNewest(products);
  }
  return searchAndRankProducts(products, trimmed, {
    includeExtraFields: false,
    secondaryComparator: (a, b) => a.name.localeCompare(b.name, 'vi'),
  });
}

export function buildPosMainCategoryGroups(
  products: Product[],
  categoryTree: CategoryNode[] = [],
  maxMainGroups: number = 4,
): {
  primaryGroups: CategorySidebarGroup[];
  overflowGroups: CategorySidebarGroup[];
  allGroups: CategorySidebarGroup[];
} {
  const flatCategories = extractCategories(products);
  const groups = buildCategorySidebarTree(products, flatCategories, categoryTree);
  const hasStructuredTree = categoryTree.some(
    (node) => node.isActive && !node.parentId,
  );
  const orderedGroups = hasStructuredTree
    ? groups
    : [...groups].sort(
        (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'),
      );

  const safeLimit = Math.max(1, Math.floor(maxMainGroups));
  return {
    primaryGroups: orderedGroups.slice(0, safeLimit),
    overflowGroups: orderedGroups.slice(safeLimit),
    allGroups: orderedGroups,
  };
}

export function shouldHidePosFilterOnCategorySelect(
  selectedCategory: string,
  allGroups: CategorySidebarGroup[],
): boolean {
  const clean = (selectedCategory || 'all').trim();
  if (!clean || clean === 'all' || normalizeCategoryKey(clean) === 'all') {
    return true;
  }
  const normSelected = normalizeCategoryKey(clean);
  const isParentGroup = allGroups.some(
    (group) => normalizeCategoryKey(group.name) === normSelected,
  );
  return !isParentGroup;
}

export function filterPosProductsByCategoryAndQuery(
  products: Product[],
  selectedCategory: string,
  categoryTree: CategoryNode[] = [],
  rawQuery: string = '',
): Product[] {
  const cleanCategory = (selectedCategory || 'all').trim();
  const normSelected = normalizeCategoryKey(cleanCategory);

  let base = products;
  if (cleanCategory && cleanCategory !== 'all' && normSelected !== 'all') {
    const descendants =
      categoryTree.length > 0
        ? buildCategoryDescendantSet(categoryTree, cleanCategory)
        : null;
    base = products.filter((product) => {
      const prodCat = (product.category || product.categoryLabel || '').trim();
      const normProdCat = normalizeCategoryKey(prodCat);
      const matchesTree =
        descendants !== null &&
        ((product.categoryId && descendants.ids.has(product.categoryId)) ||
          descendants.keys.has(normProdCat));
      const matchesDirect =
        normProdCat === normSelected ||
        normSelected === normalizeCategoryKey(product.categoryLabel || '');
      return matchesTree || matchesDirect;
    });
  }

  return searchPosProducts(base, rawQuery);
}

export type PosIncompleteOrderFilter =
  | 'all'
  | 'unconfirmed'
  | 'undelivered'
  | 'unpaid';

export function getIncompletePosOrders(
  orders: OrderRecord[],
  options: {
    filter?: PosIncompleteOrderFilter;
    query?: string;
  } = {},
): OrderRecord[] {
  const filter = options.filter ?? 'all';
  const normQuery = normalizeVietnameseText(options.query ?? '');

  const filtered = orders.filter((order) => {
    if (order.status === 'cancelled' || isOrderCompleted(order)) {
      return false;
    }
    if (filter === 'unconfirmed' && order.isConfirmed) return false;
    if (filter === 'undelivered' && order.isDelivered) return false;
    if (filter === 'unpaid' && order.isPaid) return false;

    if (normQuery) {
      const haystacks = [
        order.orderCode,
        order.customerName,
        order.phone,
        order.address,
        order.note,
      ]
        .map((v) => normalizeVietnameseText(v ?? ''))
        .join(' ');
      if (!haystacks.includes(normQuery)) {
        return false;
      }
    }
    return true;
  });

  return filtered.sort((a, b) => {
    const timeA = parseOrderTimestamp(a) ?? 0;
    const timeB = parseOrderTimestamp(b) ?? 0;
    return timeB - timeA;
  });
}

export function getRecentCompletedPosOrders(
  orders: OrderRecord[],
  limit: number = 5,
): OrderRecord[] {
  const safeLimit = Math.max(0, Math.floor(limit));
  return orders
    .filter((order) => order.status !== 'cancelled' && isOrderCompleted(order))
    .sort((a, b) => {
      const timeA = parseOrderTimestamp(a) ?? 0;
      const timeB = parseOrderTimestamp(b) ?? 0;
      return timeB - timeA;
    })
    .slice(0, safeLimit);
}

export function resolvePosQtyInputCommit(rawValue: string): {
  valid: boolean;
  quantity: number;
} {
  const trimmed = rawValue.trim().replace(',', '.');
  if (!trimmed) {
    return { valid: true, quantity: 1 };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    return { valid: false, quantity: 1 };
  }
  return { valid: true, quantity: Number(num.toFixed(2)) };
}

export type PosQtyInputAnalysis =
  | { kind: 'qty' }
  | { kind: 'barcode-scan'; product: Product }
  | { kind: 'switch-to-search'; query: string };

export function analyzePosQtyInputChange(
  rawValue: string,
  products: Product[],
): PosQtyInputAnalysis {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { kind: 'qty' };
  }

  // If user enters non-numeric text (product name or alphanumeric SKU),
  // switch immediately back to search while preserving what they typed.
  const isNumericInput = /^[0-9]+([.,][0-9]*)?$/.test(trimmed);
  if (!isNumericInput) {
    const matchedCode = findExactProductByCode(products, trimmed);
    if (matchedCode) {
      return { kind: 'barcode-scan', product: matchedCode };
    }
    return { kind: 'switch-to-search', query: rawValue };
  }

  // If a numeric barcode scanner fires straight into the quantity input,
  // numeric barcodes are >= 5 digits and match a catalog product barcode/SKU.
  if (trimmed.length >= 5) {
    const matchedCode = findExactProductByCode(products, trimmed);
    if (matchedCode) {
      return { kind: 'barcode-scan', product: matchedCode };
    }
  }

  return { kind: 'qty' };
}

export type PosPostAddTrigger =
  | 'commit-pending'
  | 'quick-add'
  | 'chained-barcode-scan'
  | 'switch-to-search';

export function resolvePosPostAddFocusTarget(
  trigger: PosPostAddTrigger,
): 'search' | 'qty' {
  return trigger === 'chained-barcode-scan' ? 'qty' : 'search';
}

export function buildOrderRecordFromPosTab(
  tab: PosDraftTab,
  options: {
    markConfirmedAndPaid?: boolean;
    completionMode?: 'cash' | 'transfer';
    markConfirmedUnpaid?: boolean;
    now?: Date;
  },
): OrderRecord {
  const now = options.now ?? new Date();
  const normalizedFees = normalizeExtraFees(tab.extraFees);
  const totals = calculatePosOrderTotals(
    tab.items,
    tab.discountAmount,
    normalizedFees,
  );
  const nowIso = now.toISOString();
  const resolvedCompletionMode: 'cash' | 'transfer' | null =
    options.completionMode ?? (options.markConfirmedAndPaid ? 'cash' : null);

  const isDelivered = resolvedCompletionMode
    ? true
    : Boolean(tab.isDelivered);
  const isPaid = resolvedCompletionMode ? true : Boolean(tab.isPaid);
  const isConfirmed = resolvedCompletionMode
    ? true
    : Boolean(tab.isConfirmed) ||
      Boolean(options.markConfirmedUnpaid) ||
      isDelivered ||
      isPaid;
  const status = deriveOrderLifecycleStatus({
    isConfirmed,
    isDelivered,
    isPaid,
    currentStatus: resolvedCompletionMode ? 'completed' : undefined,
  });

  const resolvedPaymentMethod: PaymentMethod = resolvedCompletionMode
    ? resolvedCompletionMode
    : normalizePaymentMethod(tab.paymentMethod);

  const baseOrderCode = tab.orderCode.trim() || generateOrderCode(now);
  const resolvedOrderCode = tab.sourceOrderCode
    ? baseOrderCode
    : applyCustomerNameToOrderCode(baseOrderCode, tab.customerName);

  return {
    id: tab.sourceOrderId ?? undefined,
    orderCode: resolvedOrderCode,
    customerId: tab.customerId ?? null,
    createdAt: formatDateTime24hWithWeekday(now),
    createdAtIso: tab.sourceOrderCode ? tab.createdAtIso || nowIso : nowIso,
    customerName: tab.customerName.trim() || 'Khách lẻ',
    phone: tab.phone.replace(/[\s.-]/g, '').trim(),
    address: tab.address.trim(),
    note: tab.note.trim(),
    deliveryMethod: 'delivery',
    paymentMethod: resolvedPaymentMethod,
    items: tab.items,
    subtotal: totals.subtotal,
    discountAmount: totals.discountAmount,
    shippingFee: 0,
    extraFees: normalizedFees,
    extraFeeTotal: totals.extraFeeTotal,
    paidAmount: isPaid ? totals.total : 0,
    total: totals.total,
    status,
    isConfirmed,
    isDelivered,
    isPaid,
    confirmedAt: isConfirmed ? nowIso : null,
    deliveredAt: isDelivered ? nowIso : null,
    paidAt: isPaid ? nowIso : null,
    orderSource: 'pos',
    syncedToSupabase: false,
  };
}

export function buildCompletedPosOrderRecord(
  order: OrderRecord,
  paymentMethod: 'cash' | 'transfer',
  now: Date = new Date(),
): OrderRecord {
  const nowIso = now.toISOString();
  const totalAmount = Math.max(0, Math.round(Number(order.total) || 0));
  return {
    ...order,
    deliveryMethod: order.deliveryMethod || 'delivery',
    paymentMethod,
    paidAmount: totalAmount,
    status: 'completed',
    isConfirmed: true,
    isDelivered: true,
    isPaid: true,
    confirmedAt: order.confirmedAt || nowIso,
    deliveredAt: order.deliveredAt || nowIso,
    paidAt: nowIso,
  };
}

export function resolvePosScannedProduct(
  rawCode: string,
  products: Product[],
): { exact: Product | null; cleanedCode: string } {
  const cleanedCode = rawCode.replace(/[\r\n]+/g, '').trim();
  if (!cleanedCode) {
    return { exact: null, cleanedCode: '' };
  }
  const exact = findExactProductByCode(products, cleanedCode);
  return { exact, cleanedCode };
}

export function resolvePosListHighlightIndex(
  currentIndex: number,
  listLength: number,
  direction: 'up' | 'down',
  allowNone: boolean = false,
): number {
  if (listLength <= 0) return -1;
  if (direction === 'down') {
    if (currentIndex < 0) return 0;
    return currentIndex + 1 >= listLength ? 0 : currentIndex + 1;
  }
  if (currentIndex < 0) {
    return listLength - 1;
  }
  if (currentIndex === 0) {
    return allowNone ? -1 : listLength - 1;
  }
  return currentIndex - 1;
}

export function resolvePosSearchEnterAction(params: {
  query: string;
  filteredProducts: Product[];
  allProducts: Product[];
  highlightedIndex: number;
  hasUserNavigated: boolean;
}): {
  product: Product | null;
  trigger: 'barcode-enter' | 'keyboard-enter';
} {
  const {
    query,
    filteredProducts,
    allProducts,
    highlightedIndex,
    hasUserNavigated,
  } = params;

  const exact = findExactProductByCode(allProducts, query);
  if (!hasUserNavigated && exact) {
    return { product: exact, trigger: 'barcode-enter' };
  }

  if (
    hasUserNavigated &&
    highlightedIndex >= 0 &&
    highlightedIndex < filteredProducts.length
  ) {
    return {
      product: filteredProducts[highlightedIndex],
      trigger: 'keyboard-enter',
    };
  }

  if (exact) {
    return { product: exact, trigger: 'barcode-enter' };
  }

  const fallback =
    highlightedIndex >= 0 && highlightedIndex < filteredProducts.length
      ? filteredProducts[highlightedIndex]
      : query.trim()
        ? filteredProducts[0] ?? null
        : null;

  return {
    product: fallback,
    trigger: 'keyboard-enter',
  };
}

export function getRecentDeletedPosOrders(
  deletedOrders: DeletedOrderRecord[],
  limit: number = 5,
): DeletedOrderRecord[] {
  return [...deletedOrders]
    .sort((a, b) => {
      const timeA = Date.parse(a.deletedAtIso) || 0;
      const timeB = Date.parse(b.deletedAtIso) || 0;
      return timeB - timeA;
    })
    .slice(0, Math.max(1, limit));
}

export function closePosTab(
  tabs: PosDraftTab[],
  activeTabId: string,
  tabIdToClose: string,
  now: Date = new Date(),
  nextDailySequence: number = 1,
  existingOrderCodes: string[] = [],
): {
  tabs: PosDraftTab[];
  activeTabId: string;
} {
  const remaining = tabs.filter((tab) => tab.id !== tabIdToClose);
  if (remaining.length === 0) {
    const fresh = createNewPosTab(1, now, nextDailySequence, existingOrderCodes);
    return { tabs: [fresh], activeTabId: fresh.id };
  }

  if (activeTabId !== tabIdToClose) {
    return { tabs: remaining, activeTabId };
  }

  const closedIdx = tabs.findIndex((tab) => tab.id === tabIdToClose);
  const fallbackIdx = Math.min(Math.max(0, closedIdx), remaining.length - 1);
  return {
    tabs: remaining,
    activeTabId: remaining[fallbackIdx].id,
  };
}

export function normalizePosDraftTab(
  raw: Partial<PosDraftTab>,
  index: number,
): PosDraftTab {
  const fallback = createNewPosTab(index + 1);
  const items = Array.isArray(raw.items) ? raw.items : [];
  const subtotal = items.reduce(
    (sum, item) =>
      sum +
      Math.max(0, Number(item.unitPrice) || 0) *
        Math.max(0, Number(item.quantity) || 0),
    0,
  );
  const discountState = syncOrderDiscountFromAmount(
    subtotal,
    Number(raw.discountAmount ?? 0),
  );

  const rawCustomerName =
    typeof raw.customerName === 'string'
      ? raw.customerName
      : fallback.customerName;
  const isLegacyWalkInDraft =
    rawCustomerName === 'Khách lẻ' && !raw.sourceOrderCode && !raw.phone;
  const rawAddress =
    typeof raw.address === 'string' ? raw.address : fallback.address;

  const nowIso = new Date().toISOString();
  const validOpenedAtIso =
    typeof raw.openedAtIso === 'string' && !Number.isNaN(Date.parse(raw.openedAtIso))
      ? raw.openedAtIso
      : nowIso;
  const validLastActivityAtIso =
    typeof raw.lastActivityAtIso === 'string' &&
    !Number.isNaN(Date.parse(raw.lastActivityAtIso))
      ? raw.lastActivityAtIso
      : validOpenedAtIso;

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : fallback.id,
    label:
      typeof raw.label === 'string' && raw.label.trim()
        ? raw.label
        : fallback.label,
    orderCode:
      typeof raw.orderCode === 'string' && raw.orderCode.trim()
        ? raw.orderCode
        : fallback.orderCode,
    sourceOrderId:
      typeof raw.sourceOrderId === 'string' && raw.sourceOrderId.trim()
        ? raw.sourceOrderId
        : null,
    sourceOrderCode:
      typeof raw.sourceOrderCode === 'string' && raw.sourceOrderCode.trim()
        ? raw.sourceOrderCode
        : null,
    items,
    customerId: raw.customerId ?? null,
    customerName: isLegacyWalkInDraft ? '' : rawCustomerName,
    phone: typeof raw.phone === 'string' ? raw.phone : '',
    address: rawAddress === 'Tại quầy' ? '' : rawAddress,
    note: typeof raw.note === 'string' ? raw.note : '',
    deliveryMethod: 'delivery',
    paymentMethod: normalizePaymentMethod(raw.paymentMethod),
    discountPercent: discountState.discountPercent,
    discountAmount: discountState.discountAmount,
    extraFees: normalizeExtraFees(raw.extraFees),
    isConfirmed: Boolean(raw.isConfirmed),
    isDelivered: Boolean(raw.isDelivered),
    isPaid: Boolean(raw.isPaid),
    createdAtIso:
      typeof raw.createdAtIso === 'string' && raw.createdAtIso
        ? raw.createdAtIso
        : fallback.createdAtIso,
    openedAtIso: validOpenedAtIso,
    lastActivityAtIso: validLastActivityAtIso,
  };
}

export function loadPosTabsState(
  storage: PosStorageLike | null = getDefaultPosStorage(),
): {
  tabs: PosDraftTab[];
  activeTabId: string;
} {
  if (typeof window !== 'undefined') {
    try {
      const sessionActive = sessionStorage.getItem('vpp_pos_session_active');
      if (!sessionActive) {
        if (storage && typeof storage.removeItem === 'function') {
          storage.removeItem(POS_TABS_STORAGE_KEY);
        } else if (typeof window !== 'undefined') {
          window.localStorage.removeItem(POS_TABS_STORAGE_KEY);
        }
        sessionStorage.setItem('vpp_pos_session_active', '1');
      }
    } catch {
      // Ignore sessionStorage errors
    }
  }
  if (!storage) {
    const initial = createNewPosTab(1);
    return { tabs: [initial], activeTabId: initial.id };
  }
  try {
    const raw = storage.getItem(POS_TABS_STORAGE_KEY);
    if (!raw) {
      const initial = createNewPosTab(1);
      return { tabs: [initial], activeTabId: initial.id };
    }
    const parsed = JSON.parse(raw) as {
      tabs?: Array<Partial<PosDraftTab>>;
      activeTabId?: string;
    };
    if (!parsed || !Array.isArray(parsed.tabs) || parsed.tabs.length === 0) {
      const initial = createNewPosTab(1);
      return { tabs: [initial], activeTabId: initial.id };
    }
    const tabs = parsed.tabs.map((tab, idx) => normalizePosDraftTab(tab, idx));
    const activeExists = tabs.some((tab) => tab.id === parsed.activeTabId);
    return {
      tabs,
      activeTabId: activeExists ? (parsed.activeTabId as string) : tabs[0].id,
    };
  } catch {
    const initial = createNewPosTab(1);
    return { tabs: [initial], activeTabId: initial.id };
  }
}

export function savePosTabsState(
  tabs: PosDraftTab[],
  activeTabId: string,
  storage: PosStorageLike | null = getDefaultPosStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(
      POS_TABS_STORAGE_KEY,
      JSON.stringify({ tabs, activeTabId }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export const POS_ORDER_AUTO_CLOSE_TIMEOUT_MS = 5 * 60 * 1000;

export function getPosTabLastActivityTimestamp(
  tab: Pick<PosDraftTab, 'lastActivityAtIso' | 'openedAtIso' | 'createdAtIso' | 'sourceOrderCode'>,
): number | null {
  const candidates = tab.sourceOrderCode
    ? [tab.lastActivityAtIso, tab.openedAtIso]
    : [tab.lastActivityAtIso, tab.openedAtIso, tab.createdAtIso];
  for (const iso of candidates) {
    if (typeof iso === 'string' && iso.trim()) {
      const parsed = Date.parse(iso);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return null;
}

export function touchPosTabActivity(
  tab: PosDraftTab,
  now: Date = new Date(),
): PosDraftTab {
  const nowIso = now.toISOString();
  return {
    ...tab,
    openedAtIso: tab.openedAtIso || nowIso,
    lastActivityAtIso: nowIso,
  };
}

export function isPosTabEligibleForAutoClose(tab: PosDraftTab): boolean {
  return !isPosTabBlank(tab);
}

export function getPosTabRemainingAutoCloseMs(
  tab: PosDraftTab,
  nowMs: number = Date.now(),
  timeoutMs: number = POS_ORDER_AUTO_CLOSE_TIMEOUT_MS,
): number | null {
  if (!isPosTabEligibleForAutoClose(tab)) {
    return null;
  }
  const safeTimeout = Math.max(1000, Math.round(timeoutMs));
  const lastTs = getPosTabLastActivityTimestamp(tab);
  if (lastTs === null) {
    return safeTimeout;
  }
  const elapsed = Math.max(0, nowMs - lastTs);
  return Math.max(0, safeTimeout - elapsed);
}

export function isPosTabAutoCloseExpired(
  tab: PosDraftTab,
  nowMs: number = Date.now(),
  timeoutMs: number = POS_ORDER_AUTO_CLOSE_TIMEOUT_MS,
): boolean {
  if (!isPosTabEligibleForAutoClose(tab)) {
    return false;
  }
  const lastTs = getPosTabLastActivityTimestamp(tab);
  if (lastTs === null) {
    return false;
  }
  const safeTimeout = Math.max(1000, Math.round(timeoutMs));
  return nowMs - lastTs >= safeTimeout;
}

export function findExpiredPosTabs(
  tabs: PosDraftTab[],
  nowMs: number = Date.now(),
  timeoutMs: number = POS_ORDER_AUTO_CLOSE_TIMEOUT_MS,
): PosDraftTab[] {
  return tabs.filter((tab) =>
    isPosTabAutoCloseExpired(tab, nowMs, timeoutMs),
  );
}

export function formatPosAutoCloseCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function hasPosTabUnsavedChanges(
  tab: PosDraftTab,
  sourceOrder: OrderRecord | null | undefined,
): boolean {
  if (!tab.sourceOrderCode && !tab.sourceOrderId) {
    return !isPosTabBlank(tab);
  }
  if (!sourceOrder) {
    return true;
  }

  if (
    Boolean(tab.isConfirmed) !== Boolean(sourceOrder.isConfirmed) ||
    Boolean(tab.isDelivered) !== Boolean(sourceOrder.isDelivered) ||
    Boolean(tab.isPaid) !== Boolean(sourceOrder.isPaid)
  ) {
    return true;
  }

  if (
    normalizePaymentMethod(tab.paymentMethod) !==
    normalizePaymentMethod(sourceOrder.paymentMethod)
  ) {
    return true;
  }

  if (
    Math.round(Number(tab.discountAmount) || 0) !==
    Math.round(Number(sourceOrder.discountAmount) || 0)
  ) {
    return true;
  }

  const tabCustomer = tab.customerName.trim() || 'Khách lẻ';
  const sourceCustomer = (sourceOrder.customerName || '').trim() || 'Khách lẻ';
  if (tabCustomer !== sourceCustomer) {
    return true;
  }

  const tabPhone = tab.phone.replace(/[\s.-]/g, '').trim();
  const sourcePhone = (sourceOrder.phone || '').replace(/[\s.-]/g, '').trim();
  if (tabPhone !== sourcePhone) {
    return true;
  }

  const tabAddr = tab.address.trim();
  const sourceAddr =
    sourceOrder.address === 'Tại quầy' ? '' : (sourceOrder.address || '').trim();
  if (tabAddr !== sourceAddr) {
    return true;
  }

  if (tab.note.trim() !== (sourceOrder.note || '').trim()) {
    return true;
  }

  const tabFees = normalizeExtraFees(tab.extraFees);
  const sourceFees = normalizeExtraFees(sourceOrder.extraFees);
  if (tabFees.length !== sourceFees.length) {
    return true;
  }
  for (let i = 0; i < tabFees.length; i += 1) {
    if (
      tabFees[i].label !== sourceFees[i].label ||
      tabFees[i].amount !== sourceFees[i].amount
    ) {
      return true;
    }
  }

  if (tab.items.length !== sourceOrder.items.length) {
    return true;
  }
  for (let i = 0; i < tab.items.length; i += 1) {
    const a = tab.items[i];
    const b = sourceOrder.items[i];
    if (
      a.productId !== b.productId ||
      (a.variant || 'Tiêu chuẩn') !== (b.variant || 'Tiêu chuẩn') ||
      Number(a.quantity) !== Number(b.quantity) ||
      Math.round(Number(a.unitPrice) || 0) !==
        Math.round(Number(b.unitPrice) || 0) ||
      (a.unit || '') !== (b.unit || '') ||
      Math.max(0.01, Number(a.conversionFactor ?? 1) || 1) !==
        Math.max(0.01, Number(b.conversionFactor ?? 1) || 1)
    ) {
      return true;
    }
  }

  return false;
}

export type PosTabAutoCloseAction =
  | 'skip'
  | 'close_readonly'
  | 'close_empty_draft'
  | 'close_unchanged'
  | 'save_and_close';

export function resolvePosTabAutoCloseAction(params: {
  tab: PosDraftTab;
  sourceOrder?: OrderRecord | null;
  isLocked: boolean;
}): PosTabAutoCloseAction {
  const { tab, sourceOrder, isLocked } = params;
  if (isPosTabBlank(tab)) {
    return 'skip';
  }
  if (isLocked) {
    return 'close_readonly';
  }
  if (tab.items.length === 0) {
    return 'close_empty_draft';
  }
  if (
    (tab.sourceOrderCode || tab.sourceOrderId) &&
    sourceOrder &&
    !hasPosTabUnsavedChanges(tab, sourceOrder)
  ) {
    return 'close_unchanged';
  }
  return 'save_and_close';
}

export interface PosViewportScrollParams {
  sectionTop: number;
  sectionBottom: number;
  currentScrollY: number;
  viewportHeight: number;
  headerHeight: number;
  bottomBarReserve: number;
  mode: 'product-top' | 'order-top' | 'customer-focus';
}

export function computePosSectionScrollTarget(
  params: PosViewportScrollParams,
): number | null {
  const {
    sectionTop,
    sectionBottom,
    currentScrollY,
    viewportHeight,
    headerHeight,
    bottomBarReserve,
    mode,
  } = params;

  if (
    !Number.isFinite(sectionTop) ||
    !Number.isFinite(sectionBottom) ||
    !Number.isFinite(currentScrollY) ||
    !Number.isFinite(viewportHeight) ||
    viewportHeight <= 0
  ) {
    return null;
  }

  const safeHeader = Math.max(0, headerHeight);
  const topLimit = safeHeader + 8;

  if (mode === 'product-top' || mode === 'order-top') {
    if (sectionTop >= safeHeader - 8 && sectionTop <= safeHeader + 36) {
      return null;
    }
    return Math.max(0, Math.round(currentScrollY + sectionTop - topLimit));
  }

  const bottomLimit = Math.max(topLimit + 120, viewportHeight - Math.max(0, bottomBarReserve));
  const usableHeight = bottomLimit - topLimit;
  const sectionHeight = Math.max(0, sectionBottom - sectionTop);

  if (
    sectionTop >= topLimit &&
    (sectionHeight <= usableHeight
      ? sectionBottom <= bottomLimit
      : sectionTop <= topLimit + 36)
  ) {
    return null;
  }

  if (
    sectionTop < topLimit ||
    sectionTop >= bottomLimit ||
    sectionHeight > usableHeight
  ) {
    return Math.max(0, Math.round(currentScrollY + sectionTop - topLimit));
  }

  const maxUpwardShift = Math.max(0, sectionTop - topLimit);
  const neededShift = sectionBottom - (bottomLimit - 12);
  const delta = Math.min(maxUpwardShift, neededShift);
  if (delta <= 4) {
    return null;
  }
  return Math.max(0, Math.round(currentScrollY + delta));
}

export type PosQuickJumpSectionId =
  | 'search'
  | 'order'
  | 'incomplete'
  | 'completed'
  | 'deleted';

export interface PosQuickJumpAnchor {
  id: PosQuickJumpSectionId;
  label: string;
  rectTop: number;
}

export interface PosQuickJumpStop {
  id: PosQuickJumpSectionId;
  label: string;
  targetScrollY: number;
}

export interface PosQuickJumpResolution {
  stops: PosQuickJumpStop[];
  upStop: PosQuickJumpStop | null;
  downStop: PosQuickJumpStop | null;
  canGoUp: boolean;
  canGoDown: boolean;
}

export function resolvePosQuickJumpTarget(params: {
  anchors: PosQuickJumpAnchor[];
  currentScrollY: number;
  headerHeight: number;
  maxScrollY: number;
}): PosQuickJumpResolution {
  const { anchors, currentScrollY, headerHeight, maxScrollY } = params;
  const safeCurrentScrollY = Number.isFinite(currentScrollY)
    ? Math.max(0, currentScrollY)
    : 0;
  const safeHeader = Number.isFinite(headerHeight)
    ? Math.max(0, headerHeight)
    : 0;
  const safeMaxScrollY = Number.isFinite(maxScrollY)
    ? Math.max(0, Math.round(maxScrollY))
    : Number.MAX_SAFE_INTEGER;
  const topOffset = safeHeader + 8;

  const rawStops = anchors
    .filter((anchor) => Number.isFinite(anchor.rectTop))
    .map((anchor) => {
      const rawScrollY = Math.max(
        0,
        Math.round(safeCurrentScrollY + anchor.rectTop - topOffset),
      );
      return {
        id: anchor.id,
        label: anchor.label,
        targetScrollY: Math.min(safeMaxScrollY, rawScrollY),
      };
    })
    .sort((a, b) => a.targetScrollY - b.targetScrollY);

  const stops: PosQuickJumpStop[] = [];
  for (const candidate of rawStops) {
    const previous = stops[stops.length - 1];
    if (!previous || candidate.targetScrollY - previous.targetScrollY > 40) {
      stops.push(candidate);
    }
  }

  if (stops.length === 0) {
    return {
      stops: [],
      upStop: null,
      downStop: null,
      canGoUp: false,
      canGoDown: false,
    };
  }

  const firstStop = stops[0];
  if (safeCurrentScrollY <= firstStop.targetScrollY + 28) {
    const downStop = stops[1] ?? null;
    return {
      stops,
      upStop: null,
      downStop,
      canGoUp: false,
      canGoDown: downStop !== null,
    };
  }

  const upTolerance = 48;
  const downTolerance = 28;

  let upStop: PosQuickJumpStop | null = null;
  for (let i = stops.length - 1; i >= 0; i -= 1) {
    if (stops[i].targetScrollY < safeCurrentScrollY - upTolerance) {
      upStop = stops[i];
      break;
    }
  }

  let downStop: PosQuickJumpStop | null = null;
  for (let i = 0; i < stops.length; i += 1) {
    if (stops[i].targetScrollY > safeCurrentScrollY + downTolerance) {
      downStop = stops[i];
      break;
    }
  }

  return {
    stops,
    upStop,
    downStop,
    canGoUp: upStop !== null,
    canGoDown: downStop !== null,
  };
}

