import type {
  CashVoucherRecord,
  CustomerRecord,
  OrderRecord,
  Product,
  PurchaseOrderRecord,
  SupplierRecord,
} from '../types/shop';
import {
  calculateCustomerDebtMap,
  calculateSupplierDebtMap,
  getPurchaseOrderRemainingDebt,
  matchesProductStockFilter,
  parseOrderTimestamp,
} from './adminLogic';
import { isCashPaymentMethod } from './posLogic';

export type OverviewPeriodPreset =
  | 'today'
  | '7d'
  | 'month'
  | 'quarter'
  | 'year'
  | 'custom';

export type OverviewAccountingMode = 'confirmed' | 'paid';

export type OverviewChartGranularity = 'hour' | 'day' | 'month';

export interface OverviewDateRange {
  preset: OverviewPeriodPreset;
  startMs: number;
  endMs: number;
  prevStartMs: number;
  prevEndMs: number;
  rangeLabel: string;
  prevRangeLabel: string;
  granularity: OverviewChartGranularity;
  customInvalid: boolean;
}

export interface OverviewTrendBucket {
  key: string;
  label: string;
  fullLabel: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  netProfit: number;
  orderCount: number;
}

export interface OverviewExpenseBreakdownItem {
  key: 'shipping_fee' | 'operating_expense' | 'po_extra_fee' | 'other_expense';
  label: string;
  amount: number;
  sharePercent: number;
}

export interface OverviewTopDebtorCustomer {
  customerId: string;
  name: string;
  phone: string;
  debtAmount: number;
  unpaidOrderCount: number;
  totalSpent: number;
}

export interface OverviewTopCreditorSupplier {
  supplierId: string;
  name: string;
  phone: string;
  debtAmount: number;
  unpaidPoCount: number;
  totalPurchaseAmount: number;
}

export interface OverviewDashboardMetrics {
  range: OverviewDateRange;
  accountingMode: OverviewAccountingMode;
  netRevenue: number;
  prevNetRevenue: number;
  revenueChangePercent: number | null;
  retailRevenue: number;
  wholesaleRevenue: number;
  qualifyingOrderCount: number;
  cogs: number;
  prevCogs: number;
  grossProfit: number;
  prevGrossProfit: number;
  grossMarginPercent: number;
  operatingExpenses: number;
  prevOperatingExpenses: number;
  otherIncome: number;
  customerRefunds: number;
  estimatedNetProfit: number;
  prevEstimatedNetProfit: number;
  netProfitChangePercent: number | null;
  allTimeCashBalance: number;
  allTimeTransferBalance: number;
  allTimeTotalFund: number;
  periodReceiptsTotal: number;
  periodPaymentsTotal: number;
  periodNetCashflow: number;
  periodNetCash: number;
  periodNetTransfer: number;
  periodReceiptsCash: number;
  periodReceiptsTransfer: number;
  receiptCashPercent: number;
  receiptTransferPercent: number;
  expenseBreakdown: OverviewExpenseBreakdownItem[];
  trendBuckets: OverviewTrendBucket[];
  totalReceivable: number;
  indebtedCustomerCount: number;
  topCustomerDebtors: OverviewTopDebtorCustomer[];
  totalPayable: number;
  indebtedSupplierCount: number;
  topSupplierCreditors: OverviewTopCreditorSupplier[];
  totalInventoryValue: number;
  totalStockUnits: number;
  belowMinStockCount: number;
  outOfStockCount: number;
  unconfirmedOrdersCount: number;
  undeliveredOrdersCount: number;
  unpaidOrdersCount: number;
  unpaidPurchaseOrdersCount: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDateShort(date: Date): string {
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}`;
}

function formatDateFull(date: Date): string {
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function formatIsoDateInput(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseTimestampAny(iso?: string, display?: string): number | null {
  if (iso) {
    const ts = Date.parse(iso);
    if (Number.isFinite(ts)) return ts;
  }
  if (!display) return null;
  return parseOrderTimestamp({ createdAtIso: iso, createdAt: display });
}

export function resolveOverviewDateRange(
  preset: OverviewPeriodPreset,
  customFrom: string = '',
  customTo: string = '',
  nowInput: Date = new Date(),
): OverviewDateRange {
  const now = new Date(nowInput.getTime());
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();

  if (preset === 'today') {
    const start = new Date(y, m, d, 0, 0, 0, 0);
    const end = new Date(y, m, d, 23, 59, 59, 999);
    const prevStart = new Date(y, m, d - 1, 0, 0, 0, 0);
    const prevEnd = new Date(y, m, d - 1, 23, 59, 59, 999);
    return {
      preset,
      startMs: start.getTime(),
      endMs: end.getTime(),
      prevStartMs: prevStart.getTime(),
      prevEndMs: prevEnd.getTime(),
      rangeLabel: `Hôm nay (${formatDateFull(start)})`,
      prevRangeLabel: `Hôm qua (${formatDateFull(prevStart)})`,
      granularity: 'hour',
      customInvalid: false,
    };
  }

  if (preset === '7d') {
    const start = new Date(y, m, d - 6, 0, 0, 0, 0);
    const end = new Date(y, m, d, 23, 59, 59, 999);
    const prevStart = new Date(y, m, d - 13, 0, 0, 0, 0);
    const prevEnd = new Date(y, m, d - 7, 23, 59, 59, 999);
    return {
      preset,
      startMs: start.getTime(),
      endMs: end.getTime(),
      prevStartMs: prevStart.getTime(),
      prevEndMs: prevEnd.getTime(),
      rangeLabel: `7 ngày (${formatDateShort(start)} – ${formatDateShort(end)})`,
      prevRangeLabel: `${formatDateShort(prevStart)} – ${formatDateShort(prevEnd)}`,
      granularity: 'day',
      customInvalid: false,
    };
  }

  if (preset === 'quarter') {
    const quarterStartMonth = Math.floor(m / 3) * 3;
    const start = new Date(y, quarterStartMonth, 1, 0, 0, 0, 0);
    const end = new Date(y, quarterStartMonth + 3, 0, 23, 59, 59, 999);
    const prevStart = new Date(y, quarterStartMonth - 3, 1, 0, 0, 0, 0);
    const prevEnd = new Date(y, quarterStartMonth, 0, 23, 59, 59, 999);
    const qNum = Math.floor(m / 3) + 1;
    const prevQNum = qNum === 1 ? 4 : qNum - 1;
    const prevYear = qNum === 1 ? y - 1 : y;
    return {
      preset,
      startMs: start.getTime(),
      endMs: end.getTime(),
      prevStartMs: prevStart.getTime(),
      prevEndMs: prevEnd.getTime(),
      rangeLabel: `Quý ${qNum}/${y}`,
      prevRangeLabel: `Quý ${prevQNum}/${prevYear}`,
      granularity: 'month',
      customInvalid: false,
    };
  }

  if (preset === 'year') {
    const start = new Date(y, 0, 1, 0, 0, 0, 0);
    const end = new Date(y, 11, 31, 23, 59, 59, 999);
    const prevStart = new Date(y - 1, 0, 1, 0, 0, 0, 0);
    const prevEnd = new Date(y - 1, 11, 31, 23, 59, 59, 999);
    return {
      preset,
      startMs: start.getTime(),
      endMs: end.getTime(),
      prevStartMs: prevStart.getTime(),
      prevEndMs: prevEnd.getTime(),
      rangeLabel: `Năm ${y}`,
      prevRangeLabel: `Năm ${y - 1}`,
      granularity: 'month',
      customInvalid: false,
    };
  }

  if (preset === 'custom') {
    const parsedFrom = customFrom ? new Date(`${customFrom}T00:00:00`) : null;
    const parsedTo = customTo ? new Date(`${customTo}T23:59:59.999`) : null;
    if (
      parsedFrom &&
      parsedTo &&
      Number.isFinite(parsedFrom.getTime()) &&
      Number.isFinite(parsedTo.getTime()) &&
      parsedFrom.getTime() <= parsedTo.getTime()
    ) {
      const spanMs = parsedTo.getTime() - parsedFrom.getTime() + 1;
      const spanDays = Math.ceil(spanMs / 86_400_000);
      const prevEnd = new Date(parsedFrom.getTime() - 1);
      const prevStart = new Date(parsedFrom.getTime() - spanMs);
      return {
        preset,
        startMs: parsedFrom.getTime(),
        endMs: parsedTo.getTime(),
        prevStartMs: prevStart.getTime(),
        prevEndMs: prevEnd.getTime(),
        rangeLabel: `${formatDateFull(parsedFrom)} – ${formatDateFull(parsedTo)}`,
        prevRangeLabel: `${formatDateFull(prevStart)} – ${formatDateFull(prevEnd)}`,
        granularity: spanDays <= 2 ? 'hour' : spanDays <= 62 ? 'day' : 'month',
        customInvalid: false,
      };
    }

    const fallbackStart = new Date(y, m, 1, 0, 0, 0, 0);
    const fallbackEnd = new Date(y, m + 1, 0, 23, 59, 59, 999);
    const prevStart = new Date(y, m - 1, 1, 0, 0, 0, 0);
    const prevEnd = new Date(y, m, 0, 23, 59, 59, 999);
    return {
      preset,
      startMs: fallbackStart.getTime(),
      endMs: fallbackEnd.getTime(),
      prevStartMs: prevStart.getTime(),
      prevEndMs: prevEnd.getTime(),
      rangeLabel: 'Khoảng ngày chưa hợp lệ',
      prevRangeLabel: '',
      granularity: 'day',
      customInvalid: true,
    };
  }

  // 'month' default
  const start = new Date(y, m, 1, 0, 0, 0, 0);
  const end = new Date(y, m + 1, 0, 23, 59, 59, 999);
  const prevStart = new Date(y, m - 1, 1, 0, 0, 0, 0);
  const prevEnd = new Date(y, m, 0, 23, 59, 59, 999);
  return {
    preset: 'month',
    startMs: start.getTime(),
    endMs: end.getTime(),
    prevStartMs: prevStart.getTime(),
    prevEndMs: prevEnd.getTime(),
    rangeLabel: `Tháng ${pad2(m + 1)}/${y}`,
    prevRangeLabel: `Tháng ${pad2(prevStart.getMonth() + 1)}/${prevStart.getFullYear()}`,
    granularity: 'day',
    customInvalid: false,
  };
}

export function isOrderIncludedInAccountingMode(
  order: Pick<OrderRecord, 'status' | 'isConfirmed' | 'isDelivered' | 'isPaid'>,
  mode: OverviewAccountingMode,
): boolean {
  if (order.status === 'cancelled') return false;
  if (mode === 'paid') {
    return Boolean(order.isPaid);
  }
  return (
    Boolean(order.isConfirmed) ||
    Boolean(order.isDelivered) ||
    Boolean(order.isPaid) ||
    order.status === 'confirmed' ||
    order.status === 'shipping' ||
    order.status === 'completed'
  );
}

function buildOrderCostLookup(products: readonly Product[]): {
  byId: Map<string, Product>;
  bySku: Map<string, Product>;
} {
  const byId = new Map<string, Product>();
  const bySku = new Map<string, Product>();
  for (const p of products) {
    if (p.id) byId.set(p.id, p);
    if (p.sku) bySku.set(p.sku.trim().toUpperCase(), p);
  }
  return { byId, bySku };
}

export function computeOrderCogs(
  order: OrderRecord,
  lookup: { byId: Map<string, Product>; bySku: Map<string, Product> },
): number {
  let cogs = 0;
  for (const item of order.items) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    if (qty <= 0) continue;
    if (
      item.costPrice !== undefined &&
      item.costPrice !== null &&
      Number.isFinite(Number(item.costPrice))
    ) {
      cogs += Math.max(0, Number(item.costPrice)) * qty;
      continue;
    }
    const matched =
      (item.productId ? lookup.byId.get(item.productId) : undefined) ??
      (item.sku ? lookup.bySku.get(item.sku.trim().toUpperCase()) : undefined);
    const baseCost = Math.max(0, Number(matched?.costPrice ?? 0) || 0);
    const conv = Math.max(0.01, Number(item.conversionFactor ?? 1) || 1);
    cogs += baseCost * conv * qty;
  }
  return Math.round(cogs);
}

function computePercentChange(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Number((((current - previous) / Math.abs(previous)) * 100).toFixed(1));
}

function bucketKeyForTimestamp(
  ts: number,
  granularity: OverviewChartGranularity,
): string {
  const dt = new Date(ts);
  if (granularity === 'hour') {
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}-${pad2(dt.getHours())}`;
  }
  if (granularity === 'day') {
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`;
}

function buildEmptyTrendBuckets(range: OverviewDateRange): OverviewTrendBucket[] {
  const buckets: OverviewTrendBucket[] = [];
  const start = new Date(range.startMs);
  const end = new Date(range.endMs);

  if (range.granularity === 'hour') {
    const cursor = new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate(),
      start.getHours(),
      0,
      0,
      0,
    );
    let safety = 0;
    while (cursor.getTime() <= range.endMs && safety < 72) {
      buckets.push({
        key: bucketKeyForTimestamp(cursor.getTime(), 'hour'),
        label: `${pad2(cursor.getHours())}h`,
        fullLabel: `${pad2(cursor.getHours())}:00 (${formatDateShort(cursor)})`,
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        netProfit: 0,
        orderCount: 0,
      });
      cursor.setHours(cursor.getHours() + 1);
      safety += 1;
    }
    return buckets;
  }

  if (range.granularity === 'day') {
    const cursor = new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate(),
      0,
      0,
      0,
      0,
    );
    let safety = 0;
    while (cursor.getTime() <= range.endMs && safety < 90) {
      buckets.push({
        key: bucketKeyForTimestamp(cursor.getTime(), 'day'),
        label: formatDateShort(cursor),
        fullLabel: formatDateFull(cursor),
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        netProfit: 0,
        orderCount: 0,
      });
      cursor.setDate(cursor.getDate() + 1);
      safety += 1;
    }
    return buckets;
  }

  const cursor = new Date(start.getFullYear(), start.getMonth(), 1, 0, 0, 0, 0);
  const endMonthMs = new Date(end.getFullYear(), end.getMonth(), 1).getTime();
  let safety = 0;
  while (cursor.getTime() <= endMonthMs && safety < 48) {
    buckets.push({
      key: bucketKeyForTimestamp(cursor.getTime(), 'month'),
      label: `T${cursor.getMonth() + 1}/${String(cursor.getFullYear()).slice(-2)}`,
      fullLabel: `Tháng ${pad2(cursor.getMonth() + 1)}/${cursor.getFullYear()}`,
      revenue: 0,
      cogs: 0,
      grossProfit: 0,
      netProfit: 0,
      orderCount: 0,
    });
    cursor.setMonth(cursor.getMonth() + 1);
    safety += 1;
  }
  return buckets;
}

export interface ComputeOverviewMetricsInput {
  orders: readonly OrderRecord[];
  purchaseOrders: readonly PurchaseOrderRecord[];
  vouchers: readonly CashVoucherRecord[];
  products: readonly Product[];
  customers: readonly CustomerRecord[];
  suppliers: readonly SupplierRecord[];
  preset: OverviewPeriodPreset;
  accountingMode: OverviewAccountingMode;
  customFrom?: string;
  customTo?: string;
  now?: Date;
}

export function computeOverviewMetrics(
  input: ComputeOverviewMetricsInput,
): OverviewDashboardMetrics {
  const range = resolveOverviewDateRange(
    input.preset,
    input.customFrom ?? '',
    input.customTo ?? '',
    input.now ?? new Date(),
  );
  const productLookup = buildOrderCostLookup(input.products);

  const trendBuckets = buildEmptyTrendBuckets(range);
  const bucketByKey = new Map<string, OverviewTrendBucket>(
    trendBuckets.map((b) => [b.key, b]),
  );

  let netRevenue = 0;
  let prevNetRevenue = 0;
  let retailRevenue = 0;
  let wholesaleRevenue = 0;
  let qualifyingOrderCount = 0;
  let cogs = 0;
  let prevCogs = 0;

  let unconfirmedOrdersCount = 0;
  let undeliveredOrdersCount = 0;
  let unpaidOrdersCount = 0;

  for (const order of input.orders) {
    if (order.status !== 'cancelled') {
      if (!order.isConfirmed) unconfirmedOrdersCount += 1;
      if (!order.isDelivered) undeliveredOrdersCount += 1;
      if (!order.isPaid) unpaidOrdersCount += 1;
    }

    if (!isOrderIncludedInAccountingMode(order, input.accountingMode)) {
      continue;
    }

    const ts = parseOrderTimestamp(order);
    if (ts === null) continue;

    const orderRev = Math.max(0, Math.round(Number(order.total) || 0));
    const orderCogs = computeOrderCogs(order, productLookup);

    if (ts >= range.startMs && ts <= range.endMs) {
      netRevenue += orderRev;
      cogs += orderCogs;
      qualifyingOrderCount += 1;
      if (order.orderType === 'wholesale') {
        wholesaleRevenue += orderRev;
      } else {
        retailRevenue += orderRev;
      }

      const bucket = bucketByKey.get(bucketKeyForTimestamp(ts, range.granularity));
      if (bucket) {
        bucket.revenue += orderRev;
        bucket.cogs += orderCogs;
        bucket.orderCount += 1;
      }
    } else if (ts >= range.prevStartMs && ts <= range.prevEndMs) {
      prevNetRevenue += orderRev;
      prevCogs += orderCogs;
    }
  }

  let shippingFeeExpense = 0;
  let operatingExpense = 0;
  let otherExpense = 0;
  let purchaseExtraFee = 0;
  let prevOperatingExpenses = 0;

  let otherIncome = 0;
  let prevOtherIncome = 0;
  let customerRefunds = 0;
  let prevCustomerRefunds = 0;

  let allTimeCashBalance = 0;
  let allTimeTransferBalance = 0;
  let periodReceiptsCash = 0;
  let periodReceiptsTransfer = 0;
  let periodPaymentsCash = 0;
  let periodPaymentsTransfer = 0;

  for (const po of input.purchaseOrders) {
    const ts = parseTimestampAny(po.importedAtIso, po.importedAt);
    if (ts === null) continue;
    const extraFee = Math.max(0, Math.round(Number(po.extraFeeTotal) || 0));
    if (extraFee <= 0) continue;

    if (ts >= range.startMs && ts <= range.endMs) {
      purchaseExtraFee += extraFee;
      const bucket = bucketByKey.get(bucketKeyForTimestamp(ts, range.granularity));
      if (bucket) {
        bucket.netProfit -= extraFee;
      }
    } else if (ts >= range.prevStartMs && ts <= range.prevEndMs) {
      prevOperatingExpenses += extraFee;
    }
  }

  for (const v of input.vouchers) {
    const amt = Math.max(0, Math.round(Number(v.amount) || 0));
    if (amt <= 0) continue;
    const isCash = isCashPaymentMethod(v.paymentMethod);

    if (v.voucherType === 'receipt') {
      if (isCash) allTimeCashBalance += amt;
      else allTimeTransferBalance += amt;
    } else {
      if (isCash) allTimeCashBalance -= amt;
      else allTimeTransferBalance -= amt;
    }

    const ts = parseTimestampAny(v.voucherDateIso, v.voucherDate);
    if (ts === null) continue;

    if (ts >= range.startMs && ts <= range.endMs) {
      if (v.voucherType === 'receipt') {
        if (isCash) periodReceiptsCash += amt;
        else periodReceiptsTransfer += amt;
        if (v.category === 'other_income') {
          otherIncome += amt;
          const bucket = bucketByKey.get(bucketKeyForTimestamp(ts, range.granularity));
          if (bucket) bucket.netProfit += amt;
        }
      } else {
        if (isCash) periodPaymentsCash += amt;
        else periodPaymentsTransfer += amt;

        if (v.category === 'shipping_fee') {
          shippingFeeExpense += amt;
          const bucket = bucketByKey.get(bucketKeyForTimestamp(ts, range.granularity));
          if (bucket) bucket.netProfit -= amt;
        } else if (v.category === 'operating_expense') {
          operatingExpense += amt;
          const bucket = bucketByKey.get(bucketKeyForTimestamp(ts, range.granularity));
          if (bucket) bucket.netProfit -= amt;
        } else if (v.category === 'other_expense') {
          otherExpense += amt;
          const bucket = bucketByKey.get(bucketKeyForTimestamp(ts, range.granularity));
          if (bucket) bucket.netProfit -= amt;
        } else if (v.category === 'customer_refund') {
          customerRefunds += amt;
          const bucket = bucketByKey.get(bucketKeyForTimestamp(ts, range.granularity));
          if (bucket) bucket.netProfit -= amt;
        }
      }
    } else if (ts >= range.prevStartMs && ts <= range.prevEndMs) {
      if (v.voucherType === 'receipt' && v.category === 'other_income') {
        prevOtherIncome += amt;
      } else if (v.voucherType === 'payment') {
        if (
          v.category === 'shipping_fee' ||
          v.category === 'operating_expense' ||
          v.category === 'other_expense'
        ) {
          prevOperatingExpenses += amt;
        } else if (v.category === 'customer_refund') {
          prevCustomerRefunds += amt;
        }
      }
    }
  }

  for (const bucket of trendBuckets) {
    bucket.grossProfit = bucket.revenue - bucket.cogs;
    // netProfit currently accumulated (+otherIncome - operating - refunds), add grossProfit now
    bucket.netProfit = bucket.grossProfit + bucket.netProfit;
  }

  const grossProfit = netRevenue - cogs;
  const prevGrossProfit = prevNetRevenue - prevCogs;
  const grossMarginPercent =
    netRevenue > 0 ? Number(((grossProfit / netRevenue) * 100).toFixed(1)) : 0;

  const operatingExpenses =
    shippingFeeExpense + operatingExpense + purchaseExtraFee + otherExpense;

  const estimatedNetProfit =
    grossProfit + otherIncome - operatingExpenses - customerRefunds;
  const prevEstimatedNetProfit =
    prevGrossProfit + prevOtherIncome - prevOperatingExpenses - prevCustomerRefunds;

  const periodReceiptsTotal = periodReceiptsCash + periodReceiptsTransfer;
  const periodPaymentsTotal = periodPaymentsCash + periodPaymentsTransfer;
  const periodNetCash = periodReceiptsCash - periodPaymentsCash;
  const periodNetTransfer = periodReceiptsTransfer - periodPaymentsTransfer;
  const periodNetCashflow = periodReceiptsTotal - periodPaymentsTotal;

  const receiptCashPercent =
    periodReceiptsTotal > 0
      ? Number(((periodReceiptsCash / periodReceiptsTotal) * 100).toFixed(1))
      : 0;
  const receiptTransferPercent =
    periodReceiptsTotal > 0
      ? Number((100 - receiptCashPercent).toFixed(1))
      : 0;

  const expenseBreakdown: OverviewExpenseBreakdownItem[] = (
    [
      { key: 'shipping_fee', label: 'Chi phí vận chuyển / Ship', amount: shippingFeeExpense },
      { key: 'operating_expense', label: 'Chi phí vận hành / Mặt bằng', amount: operatingExpense },
      { key: 'po_extra_fee', label: 'Phụ phí nhập hàng', amount: purchaseExtraFee },
      { key: 'other_expense', label: 'Chi phí khác', amount: otherExpense },
    ] as const
  ).map((item) => ({
    key: item.key,
    label: item.label,
    amount: item.amount,
    sharePercent:
      operatingExpenses > 0
        ? Number(((item.amount / operatingExpenses) * 100).toFixed(1))
        : 0,
  }));

  // Debt snapshots
  const customerDebtMap = calculateCustomerDebtMap(
    input.orders as OrderRecord[],
    input.customers as CustomerRecord[],
  );
  let totalReceivable = 0;
  let indebtedCustomerCount = 0;
  const topCustomerDebtors: OverviewTopDebtorCustomer[] = [];

  for (const c of input.customers) {
    const summary = customerDebtMap.get(c.id);
    const debtAmount = summary?.debtAmount ?? 0;
    if (debtAmount > 0) {
      totalReceivable += debtAmount;
      indebtedCustomerCount += 1;
      topCustomerDebtors.push({
        customerId: c.id,
        name: c.fullName || c.phone || 'Khách hàng',
        phone: c.phone || '',
        debtAmount,
        unpaidOrderCount: summary?.unpaidOrderCount ?? 0,
        totalSpent: c.totalSpent || summary?.totalOrderAmount || 0,
      });
    }
  }
  // Include unpaid orders without a matched customer profile in totalReceivable
  for (const order of input.orders) {
    if (order.status === 'cancelled' || order.isPaid) continue;
    if (!order.customerId) {
      const paid = Math.max(0, Math.round(Number(order.paidAmount) || 0));
      const total = Math.max(0, Math.round(Number(order.total) || 0));
      totalReceivable += Math.max(0, total - paid);
    }
  }
  topCustomerDebtors.sort((a, b) => b.debtAmount - a.debtAmount);

  const supplierDebtMap = calculateSupplierDebtMap(
    input.purchaseOrders as PurchaseOrderRecord[],
    input.suppliers as SupplierRecord[],
  );
  let totalPayable = 0;
  let indebtedSupplierCount = 0;
  const topSupplierCreditors: OverviewTopCreditorSupplier[] = [];

  for (const s of input.suppliers) {
    const summary = supplierDebtMap.get(s.id);
    const debtAmount = summary?.debtAmount ?? 0;
    if (debtAmount > 0) {
      totalPayable += debtAmount;
      indebtedSupplierCount += 1;
      topSupplierCreditors.push({
        supplierId: s.id,
        name: s.name,
        phone: s.phone || '',
        debtAmount,
        unpaidPoCount: summary?.unpaidPoCount ?? 0,
        totalPurchaseAmount: summary?.totalPurchaseAmount ?? 0,
      });
    }
  }
  let unpaidPurchaseOrdersCount = 0;
  for (const po of input.purchaseOrders) {
    const debt = getPurchaseOrderRemainingDebt(po);
    if (debt > 0) {
      unpaidPurchaseOrdersCount += 1;
      if (!po.supplierId) {
        totalPayable += debt;
      }
    }
  }
  topSupplierCreditors.sort((a, b) => b.debtAmount - a.debtAmount);

  // Inventory snapshot
  let totalInventoryValue = 0;
  let totalStockUnits = 0;
  let belowMinStockCount = 0;
  let outOfStockCount = 0;
  for (const p of input.products) {
    const stock = Math.max(0, Number(p.stock) || 0);
    const cost = Math.max(0, Number(p.costPrice) || 0);
    totalStockUnits += stock;
    totalInventoryValue += Math.round(stock * cost);
    if (matchesProductStockFilter(p, 'below-min')) {
      belowMinStockCount += 1;
    }
    if (matchesProductStockFilter(p, 'out-of-stock')) {
      outOfStockCount += 1;
    }
  }

  return {
    range,
    accountingMode: input.accountingMode,
    netRevenue,
    prevNetRevenue,
    revenueChangePercent: computePercentChange(netRevenue, prevNetRevenue),
    retailRevenue,
    wholesaleRevenue,
    qualifyingOrderCount,
    cogs,
    prevCogs,
    grossProfit,
    prevGrossProfit,
    grossMarginPercent,
    operatingExpenses,
    prevOperatingExpenses,
    otherIncome,
    customerRefunds,
    estimatedNetProfit,
    prevEstimatedNetProfit,
    netProfitChangePercent: computePercentChange(
      estimatedNetProfit,
      prevEstimatedNetProfit,
    ),
    allTimeCashBalance,
    allTimeTransferBalance,
    allTimeTotalFund: allTimeCashBalance + allTimeTransferBalance,
    periodReceiptsTotal,
    periodPaymentsTotal,
    periodNetCashflow,
    periodNetCash,
    periodNetTransfer,
    periodReceiptsCash,
    periodReceiptsTransfer,
    receiptCashPercent,
    receiptTransferPercent,
    expenseBreakdown,
    trendBuckets,
    totalReceivable,
    indebtedCustomerCount,
    topCustomerDebtors: topCustomerDebtors.slice(0, 5),
    totalPayable,
    indebtedSupplierCount,
    topSupplierCreditors: topSupplierCreditors.slice(0, 5),
    totalInventoryValue,
    totalStockUnits,
    belowMinStockCount,
    outOfStockCount,
    unconfirmedOrdersCount,
    undeliveredOrdersCount,
    unpaidOrdersCount,
    unpaidPurchaseOrdersCount,
  };
}
