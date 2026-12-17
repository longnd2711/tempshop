import * as XLSX from 'xlsx';
import type {
  CartItem,
  ExtraFeeItem,
  OrderRecord,
  PriceTierRecord,
  Product,
  ProductTierPriceRecord,
  WholesaleDraftTab,
  WholesaleOrderItemDraft,
} from '../types/shop';
import {
  getEffectivePurchasePackOptions,
  normalizeExtraFees,
  sumExtraFees,
} from './adminLogic';
import { deriveOrderLifecycleStatus } from './posLogic';
import {
  applyCustomerNameToOrderCode,
  calculateVndFromPercent,
  formatDateTime24hWithWeekday,
  formatOrderCustomerSlug,
  generateUniqueTimestampCode,
  parseClampedPercent,
} from './shopLogic';

export const WHOLESALE_TABS_STORAGE_KEY = 'vpp_huong_long_wholesale_tabs_v1';

export const DEFAULT_PRICE_TIERS: PriceTierRecord[] = [
  {
    id: 'tier-retail',
    code: 'retail',
    name: 'Bán lẻ',
    discountPercent: 0,
    sortOrder: 1,
    isDefault: true,
    isActive: true,
    notes: 'Giá bán lẻ niêm yết chuẩn',
  },
  {
    id: 'tier-wholesale',
    code: 'wholesale',
    name: 'Khách sỉ',
    discountPercent: 10,
    sortOrder: 2,
    isDefault: false,
    isActive: true,
    notes: 'Áp dụng cho khách mua sỉ thường xuyên',
  },
  {
    id: 'tier-enterprise',
    code: 'enterprise',
    name: 'Doanh nghiệp',
    discountPercent: 12,
    sortOrder: 3,
    isDefault: false,
    isActive: true,
    notes: 'Công ty, trường học, văn phòng đặt định kỳ',
  },
  {
    id: 'tier-agent-1',
    code: 'agent_1',
    name: 'Đại lý cấp 1',
    discountPercent: 18,
    sortOrder: 4,
    isDefault: false,
    isActive: true,
    notes: 'Đại lý phân phối lớn, đơn hàng số lượng cao',
  },
  {
    id: 'tier-agent-2',
    code: 'agent_2',
    name: 'Đại lý cấp 2',
    discountPercent: 14,
    sortOrder: 5,
    isDefault: false,
    isActive: true,
    notes: 'Đại lý tuyến dưới / cửa hàng tạp hóa',
  },
];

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

export function buildProductTierPriceMap(
  records: ProductTierPriceRecord[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of records) {
    if (!r.productId || !r.priceTierId) continue;
    map.set(`${r.productId}::${r.priceTierId}`, Math.max(0, Number(r.price) || 0));
  }
  return map;
}

export function resolveTierBaseUnitPrice(
  product: Pick<Product, 'id' | 'price'>,
  tier: PriceTierRecord | undefined,
  tierPriceMap: Map<string, number>,
): { unitPrice: number; source: 'custom' | 'discount' | 'retail' } {
  const retailPrice = Math.max(0, Math.round(Number(product.price) || 0));
  if (!tier) {
    return { unitPrice: retailPrice, source: 'retail' };
  }

  const customKey = `${product.id}::${tier.id}`;
  if (tierPriceMap.has(customKey)) {
    const customPrice = Math.max(0, Math.round(tierPriceMap.get(customKey) ?? 0));
    return { unitPrice: customPrice, source: 'custom' };
  }

  const rawPct = Math.min(100, Math.max(0, Number(tier.discountPercent) || 0));
  const pct = Math.round(rawPct * 100 * (1 + Number.EPSILON)) / 100;
  if (pct > 0 && retailPrice > 0) {
    return {
      unitPrice: Math.max(0, Math.round(retailPrice * (1 - pct / 100))),
      source: 'discount',
    };
  }

  return { unitPrice: retailPrice, source: 'retail' };
}

export function resolveWholesalePackUnitPrice(
  product: Pick<Product, 'id' | 'price'>,
  tier: PriceTierRecord | undefined,
  packOrFactor: number | { factor: number; sellingPrice?: number | null },
  tierPriceMap: Map<string, number>,
): number {
  const factor =
    typeof packOrFactor === 'number'
      ? packOrFactor
      : Number(packOrFactor?.factor ?? 1);
  const safeConv = Math.max(0.01, Number(factor) || 1);

  if (tier) {
    const customKey = `${product.id}::${tier.id}`;
    if (tierPriceMap.has(customKey)) {
      const customBasePrice = Math.max(0, Math.round(tierPriceMap.get(customKey) ?? 0));
      return Math.max(0, Math.round(customBasePrice * safeConv));
    }
  }

  const rawPackPrice =
    typeof packOrFactor === 'object' && packOrFactor !== null
      ? packOrFactor.sellingPrice
      : undefined;
  if (
    rawPackPrice !== null &&
    rawPackPrice !== undefined &&
    Number.isFinite(Number(rawPackPrice)) &&
    Number(rawPackPrice) > 0
  ) {
    const cleanPackPrice = Math.round(Number(rawPackPrice));
    const pct = tier ? parseClampedPercent(tier.discountPercent) : 0;
    if (pct > 0) {
      return Math.max(
        0,
        cleanPackPrice - calculateVndFromPercent(cleanPackPrice, pct),
      );
    }
    return cleanPackPrice;
  }

  const { unitPrice } = resolveTierBaseUnitPrice(product, tier, tierPriceMap);
  return Math.max(0, Math.round(unitPrice * safeConv));
}

export function computeWholesaleLineTotal(input: {
  quantity: number;
  unitPrice: number;
  discountAmount: number;
}): number {
  const qty = Math.max(0, Number(input.quantity) || 0);
  const price = Math.max(0, Math.round(Number(input.unitPrice) || 0));
  const discount = Math.min(
    price,
    Math.max(0, Math.round(Number(input.discountAmount) || 0)),
  );
  return Math.max(0, Math.round(qty * (price - discount)));
}

export interface WholesaleOrderTotals {
  grossSubtotal: number;
  lineDiscountTotal: number;
  netItemsSubtotal: number;
  orderDiscountAmount: number;
  extraFeeTotal: number;
  total: number;
  totalBaseUnits: number;
  estimatedCost: number;
  estimatedProfit: number;
}

export function calculateWholesaleOrderTotals(
  items: WholesaleOrderItemDraft[],
  orderDiscountAmountInput: number,
  extraFees?: ExtraFeeItem[],
): WholesaleOrderTotals {
  let grossSubtotal = 0;
  let netItemsSubtotal = 0;
  let totalBaseUnits = 0;
  let estimatedCost = 0;

  for (const item of items) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const conv = Math.max(0.01, Number(item.conversionFactor) || 1);
    const price = Math.max(0, Math.round(Number(item.unitPrice) || 0));
    const disc = Math.min(
      price,
      Math.max(0, Math.round(Number(item.discountAmount) || 0)),
    );
    const costPerBase = Math.max(0, Number(item.costPrice) || 0);

    grossSubtotal += Math.round(qty * price);
    netItemsSubtotal += Math.round(qty * (price - disc));
    totalBaseUnits += Number((qty * conv).toFixed(2));
    estimatedCost += Math.round(qty * conv * costPerBase);
  }

  const lineDiscountTotal = Math.max(0, grossSubtotal - netItemsSubtotal);
  const orderDiscountAmount = Math.min(
    netItemsSubtotal,
    Math.max(0, Math.round(Number(orderDiscountAmountInput) || 0)),
  );
  const extraFeeTotal = sumExtraFees(extraFees);
  const total = Math.max(0, netItemsSubtotal - orderDiscountAmount) + extraFeeTotal;
  const estimatedProfit = netItemsSubtotal - orderDiscountAmount - estimatedCost;

  return {
    grossSubtotal,
    lineDiscountTotal,
    netItemsSubtotal,
    orderDiscountAmount,
    extraFeeTotal,
    total,
    totalBaseUnits: Number(totalBaseUnits.toFixed(2)),
    estimatedCost,
    estimatedProfit,
  };
}

export function applyPriceTierToWholesaleItems(
  items: WholesaleOrderItemDraft[],
  productsById: Map<string, Product>,
  tier: PriceTierRecord | undefined,
  tierPriceMap: Map<string, number>,
): WholesaleOrderItemDraft[] {
  return items.map((item) => {
    const product = productsById.get(item.productId);
    if (!product) return item;
    const packOptions = getEffectivePurchasePackOptions(product);
    const matchedPack =
      packOptions.find(
        (opt) =>
          opt.label.trim().toLowerCase() === item.unitLabel.trim().toLowerCase(),
      ) ??
      packOptions.find(
        (opt) => Math.abs(opt.factor - Number(item.conversionFactor)) < 0.01,
      );
    const nextPrice = resolveWholesalePackUnitPrice(
      product,
      tier,
      matchedPack ?? item.conversionFactor,
      tierPriceMap,
    );
    const nextDiscountPct = Math.min(100, Math.max(0, Number(item.discountPercent) || 0));
    const nextDiscountAmt =
      nextDiscountPct > 0 ? Math.round((nextPrice * nextDiscountPct) / 100) : 0;
    return {
      ...item,
      unitPrice: nextPrice,
      discountAmount: Math.min(nextPrice, nextDiscountAmt),
    };
  });
}

export function generateWholesaleOrderCode(
  now: Date = new Date(),
  existingCodes: string[] = [],
  customerName?: string | null,
): string {
  return generateUniqueTimestampCode({
    prefix: 'S',
    now,
    existingCodes,
    suffix: formatOrderCustomerSlug(customerName),
  });
}

export function syncWholesaleTabOrderCodeWithCustomer(
  orderCode: string,
  customerName: string,
): string {
  const trimmed = (orderCode ?? '').trim();
  if (!trimmed) {
    return generateWholesaleOrderCode(new Date(), [], customerName);
  }
  if (/^S\d[0-9AB]\d{6}(?:-\d+)?(?:\s+.*)?$/i.test(trimmed)) {
    return applyCustomerNameToOrderCode(trimmed, customerName);
  }
  return orderCode;
}

export function createNewWholesaleTab(
  index: number,
  defaultPriceTierId: string,
  existingCodes: string[] = [],
  now: Date = new Date(),
): WholesaleDraftTab {
  return {
    id: `ws-tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: `Phiếu sỉ ${index}`,
    orderCode: generateWholesaleOrderCode(now, existingCodes),
    customerId: null,
    customerName: '',
    phone: '',
    address: '',
    note: '',
    priceTierId: defaultPriceTierId,
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    items: [],
    discountPercent: 0,
    discountAmount: 0,
    extraFees: [],
    paidAmount: null,
    createdAtIso: now.toISOString(),
  };
}

export function loadWholesaleTabsState(
  defaultPriceTierId: string,
  storage: StorageLike | null = getDefaultStorage(),
): { tabs: WholesaleDraftTab[]; activeTabId: string } {
  if (storage) {
    try {
      const raw = storage.getItem(WHOLESALE_TABS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          tabs?: WholesaleDraftTab[];
          activeTabId?: string;
        };
        if (Array.isArray(parsed.tabs) && parsed.tabs.length > 0) {
          const validTabs = parsed.tabs.map((tab, idx) => ({
            ...tab,
            id: tab.id || `ws-tab-${idx + 1}`,
            label: tab.label || `Phiếu sỉ ${idx + 1}`,
            orderCode: tab.orderCode || generateWholesaleOrderCode(),
            priceTierId: tab.priceTierId || defaultPriceTierId,
            items: Array.isArray(tab.items) ? tab.items : [],
            extraFees: normalizeExtraFees(tab.extraFees),
            discountPercent: Number(tab.discountPercent) || 0,
            discountAmount: Number(tab.discountAmount) || 0,
            paidAmount:
              tab.paidAmount !== null &&
              tab.paidAmount !== undefined &&
              Number.isFinite(Number(tab.paidAmount))
                ? Math.max(0, Number(tab.paidAmount))
                : null,
          }));
          const activeId =
            parsed.activeTabId && validTabs.some((t) => t.id === parsed.activeTabId)
              ? parsed.activeTabId
              : validTabs[0].id;
          return { tabs: validTabs, activeTabId: activeId };
        }
      }
    } catch {
      // Ignore corrupted localStorage
    }
  }

  const first = createNewWholesaleTab(1, defaultPriceTierId);
  return { tabs: [first], activeTabId: first.id };
}

export function saveWholesaleTabsState(
  state: { tabs: WholesaleDraftTab[]; activeTabId: string },
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(WHOLESALE_TABS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function buildOrderRecordFromWholesaleTab(
  tab: WholesaleDraftTab,
  priceTierName: string,
  options: { markCompleted: boolean; now?: Date },
): OrderRecord {
  const now = options.now ?? new Date();
  const totals = calculateWholesaleOrderTotals(
    tab.items,
    tab.discountAmount,
    tab.extraFees,
  );
  const cleanExtraFees = normalizeExtraFees(tab.extraFees);
  const safePaid =
    tab.paidAmount === null || tab.paidAmount === undefined
      ? options.markCompleted
        ? totals.total
        : 0
      : Math.min(totals.total, Math.max(0, Math.round(tab.paidAmount)));
  const isPaid = totals.total > 0 ? safePaid >= totals.total : options.markCompleted;

  const cartItems: CartItem[] = tab.items.map((item) => {
    const netUnitPrice = Math.max(
      0,
      Math.round((Number(item.unitPrice) || 0) - (Number(item.discountAmount) || 0)),
    );
    const conv = Math.max(0.01, Number(item.conversionFactor) || 1);
    const snapshotCostPerSoldUnit = Math.max(
      0,
      Math.round((Number(item.costPrice) || 0) * conv),
    );
    return {
      productId: item.productId,
      sku: item.sku,
      name: item.name,
      categoryLabel: item.categoryLabel,
      unit: item.unitLabel,
      variant: item.variant || 'Tiêu chuẩn',
      unitPrice: netUnitPrice,
      costPrice: snapshotCostPerSoldUnit,
      quantity: item.quantity,
      conversionFactor: conv,
      discountPercent: Math.max(0, Number(item.discountPercent) || 0),
      discountAmount: Math.max(0, Number(item.discountAmount) || 0),
      image: item.image,
    };
  });

  const isoNow = now.toISOString();
  return {
    orderCode:
      tab.orderCode.trim() ||
      generateWholesaleOrderCode(now, [], tab.customerName),
    customerId: tab.customerId ?? null,
    createdAt: formatDateTime24hWithWeekday(now),
    createdAtIso: isoNow,
    customerName: tab.customerName.trim() || 'Khách sỉ',
    phone: tab.phone.replace(/[\s.-]/g, '').trim(),
    address:
      tab.address.trim() ||
      (tab.deliveryMethod === 'pickup' ? 'Nhận tại kho / quầy' : ''),
    note: tab.note.trim(),
    deliveryMethod: tab.deliveryMethod,
    paymentMethod: tab.paymentMethod,
    items: cartItems,
    subtotal: totals.netItemsSubtotal,
    discountAmount: totals.orderDiscountAmount,
    shippingFee: 0,
    extraFees: cleanExtraFees,
    extraFeeTotal: totals.extraFeeTotal,
    paidAmount: safePaid,
    total: totals.total,
    status: deriveOrderLifecycleStatus({
      isConfirmed: true,
      isDelivered: options.markCompleted,
      isPaid,
      currentStatus: 'confirmed',
    }),
    isConfirmed: true,
    isDelivered: options.markCompleted,
    isPaid,
    confirmedAt: isoNow,
    deliveredAt: options.markCompleted ? isoNow : null,
    paidAt: isPaid ? isoNow : null,
    orderType: 'wholesale',
    priceTierId: tab.priceTierId || null,
    priceTierName,
  };
}

export function exportWholesaleDraftToExcel(
  tab: WholesaleDraftTab,
  priceTierName: string,
): void {
  const totals = calculateWholesaleOrderTotals(
    tab.items,
    tab.discountAmount,
    tab.extraFees,
  );
  const rows = tab.items.map((item, idx) => {
    const netUnit = Math.max(0, item.unitPrice - item.discountAmount);
    return {
      STT: idx + 1,
      'Mã SKU': item.sku,
      'Tên sản phẩm': item.name,
      'Đơn vị tính': item.unitLabel,
      'Quy đổi': item.conversionFactor,
      'Số lượng': item.quantity,
      'Đơn giá gốc': item.unitPrice,
      'Chiết khấu/ĐV': item.discountAmount,
      'Đơn giá sau CK': netUnit,
      'Thành tiền': computeWholesaleLineTotal({
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountAmount: item.discountAmount,
      }),
    };
  });

  const summaryRows = [
    {},
    { 'Tên sản phẩm': `Mã phiếu: ${tab.orderCode}`, 'Đơn giá sau CK': 'Tổng tiền hàng', 'Thành tiền': totals.netItemsSubtotal },
    { 'Tên sản phẩm': `Khách hàng: ${tab.customerName || 'Khách sỉ'} (${tab.phone || '—'})`, 'Đơn giá sau CK': 'Giảm thêm đơn', 'Thành tiền': totals.orderDiscountAmount },
    { 'Tên sản phẩm': `Bảng giá: ${priceTierName}`, 'Đơn giá sau CK': 'Phụ phí', 'Thành tiền': totals.extraFeeTotal },
    { 'Tên sản phẩm': `Địa chỉ: ${tab.address || '—'}`, 'Đơn giá sau CK': 'TỔNG THANH TOÁN', 'Thành tiền': totals.total },
  ];

  const ws = XLSX.utils.json_to_sheet([...rows, ...summaryRows]);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 15 },
    { wch: 36 },
    { wch: 14 },
    { wch: 10 },
    { wch: 10 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'PhieuXuatSi');
  XLSX.writeFile(wb, `${tab.orderCode || 'xuat-ban-buon'}.xlsx`);
}
