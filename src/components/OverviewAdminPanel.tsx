import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Clock,
  CreditCard,
  Landmark,
  PackageCheck,
  Receipt,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  CashVoucherRecord,
  CustomerRecord,
  OrderNavigationRequest,
  OrderRecord,
  Product,
  ProductStockFilter,
  PurchaseNavigationRequest,
  PurchaseOrderRecord,
  QuickVoucherDraft,
  SupplierRecord,
} from '../types/shop';
import {
  computeOverviewMetrics,
  formatIsoDateInput,
  type OverviewAccountingMode,
  type OverviewPeriodPreset,
} from '../utils/overviewAnalytics';
import { formatVnNumber, formatVnd } from '../utils/shopLogic';

interface OverviewAdminPanelProps {
  orders: OrderRecord[];
  purchaseOrders: PurchaseOrderRecord[];
  cashVouchers: CashVoucherRecord[];
  products: Product[];
  customers: CustomerRecord[];
  suppliers: SupplierRecord[];
  isLoading?: boolean;
  onRecalculateMetrics?: () => Promise<{
    ok: boolean;
    productsUpdated: number;
    ordersUpdated: number;
    customersUpdated: number;
    purchaseOrdersUpdated: number;
    errorMessage?: string;
  }>;
  onNavigateOrders: (req: Omit<OrderNavigationRequest, 'nonce'>) => void;
  onNavigatePurchases: (req: Omit<PurchaseNavigationRequest, 'nonce'>) => void;
  onNavigateProducts: (stockFilter: ProductStockFilter) => void;
  onOpenCashVoucher: (draft: QuickVoucherDraft) => void;
  onViewCustomerOrderHistory: (target: {
    customerId?: string | null;
    name?: string;
    phone?: string;
  }) => void;
}

const PERIOD_PRESETS: Array<{ id: OverviewPeriodPreset; label: string }> = [
  { id: 'today', label: 'Hôm nay' },
  { id: '7d', label: '7 ngày' },
  { id: 'month', label: 'Tháng này' },
  { id: 'quarter', label: 'Quý này' },
  { id: 'year', label: 'Năm nay' },
  { id: 'custom', label: 'Tùy chỉnh ngày' },
];

const EXPENSE_COLOR_CLASSES: Record<
  'shipping_fee' | 'operating_expense' | 'po_extra_fee' | 'other_expense',
  string
> = {
  shipping_fee: 'fill-blue-600',
  operating_expense: 'fill-amber-500',
  po_extra_fee: 'fill-indigo-600',
  other_expense: 'fill-slate-500',
};

function formatCompactAxisVnd(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}${formatVnNumber(abs / 1_000_000_000, { maximumFractionDigits: 1 })} tỷ`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${formatVnNumber(abs / 1_000_000, { maximumFractionDigits: 1 })} tr`;
  }
  if (abs >= 1_000) {
    return `${sign}${formatVnNumber(Math.round(abs / 1_000), { maximumFractionDigits: 0 })}k`;
  }
  return `${sign}${formatVnNumber(abs, { maximumFractionDigits: 0 })}`;
}

export function OverviewAdminPanel({
  orders,
  purchaseOrders,
  cashVouchers,
  products,
  customers,
  suppliers,
  isLoading = false,
  onRecalculateMetrics,
  onNavigateOrders,
  onNavigatePurchases,
  onNavigateProducts,
  onOpenCashVoucher,
  onViewCustomerOrderHistory,
}: OverviewAdminPanelProps) {
  const [preset, setPreset] = useState<OverviewPeriodPreset>('month');
  const [accountingMode, setAccountingMode] =
    useState<OverviewAccountingMode>('confirmed');
  const [customFrom, setCustomFrom] = useState<string>(() => {
    const now = new Date();
    return formatIsoDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [customTo, setCustomTo] = useState<string>(() =>
    formatIsoDateInput(new Date()),
  );
  const [hoveredBucketIndex, setHoveredBucketIndex] = useState<number | null>(
    null,
  );
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [recalculateNotice, setRecalculateNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const metrics = useMemo(
    () =>
      computeOverviewMetrics({
        orders,
        purchaseOrders,
        vouchers: cashVouchers,
        products,
        customers,
        suppliers,
        preset,
        accountingMode,
        customFrom,
        customTo,
      }),
    [
      orders,
      purchaseOrders,
      cashVouchers,
      products,
      customers,
      suppliers,
      preset,
      accountingMode,
      customFrom,
      customTo,
    ],
  );

  const handleRecalculate = async () => {
    if (!onRecalculateMetrics) return;
    setIsRecalculating(true);
    setRecalculateNotice(null);
    try {
      const res = await onRecalculateMetrics();
      if (!res.ok) {
        setRecalculateNotice({
          type: 'error',
          message:
            res.errorMessage ?? 'Không thể đối soát số liệu toàn hệ thống.',
        });
      } else {
        setRecalculateNotice({
          type: 'success',
          message: `Đã đối soát xong: ${res.productsUpdated} sản phẩm, ${res.ordersUpdated} đơn hàng, ${res.customersUpdated} khách hàng, ${res.purchaseOrdersUpdated} phiếu nhập.`,
        });
      }
    } catch (err) {
      setRecalculateNotice({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Lỗi không xác định khi đối soát số liệu.',
      });
    } finally {
      setIsRecalculating(false);
    }
  };

  // Interactive SVG Chart Geometry
  const chartModel = useMemo(() => {
    const buckets = metrics.trendBuckets;
    const width = 840;
    const height = 240;
    const padLeft = 58;
    const padRight = 18;
    const padTop = 18;
    const padBottom = 34;
    const innerWidth = width - padLeft - padRight;
    const innerHeight = height - padTop - padBottom;

    let maxVal = 0;
    let minVal = 0;
    for (const b of buckets) {
      maxVal = Math.max(maxVal, b.revenue, b.cogs, b.netProfit);
      minVal = Math.min(minVal, b.netProfit, 0);
    }
    if (maxVal === 0 && minVal === 0) {
      maxVal = 1_000_000;
    }
    const rawSpan = Math.max(1, maxVal - minVal);
    const topMax = maxVal + rawSpan * 0.08;
    const bottomMin = minVal < 0 ? minVal - rawSpan * 0.08 : 0;
    const totalSpan = Math.max(1, topMax - bottomMin);

    const toY = (val: number) =>
      padTop + ((topMax - val) / totalSpan) * innerHeight;
    const zeroY = toY(0);

    const count = Math.max(1, buckets.length);
    const slotW = innerWidth / count;
    const barW = Math.min(14, Math.max(3, slotW * 0.3));
    const labelStep = count <= 14 ? 1 : count <= 24 ? 2 : Math.ceil(count / 10);

    const gridValues = [topMax, topMax * 0.5, 0];
    if (bottomMin < 0) {
      gridValues.push(bottomMin);
    }

    const linePoints = buckets
      .map((b, i) => {
        const cx = padLeft + i * slotW + slotW / 2;
        return `${cx.toFixed(1)},${toY(b.netProfit).toFixed(1)}`;
      })
      .join(' ');

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      padBottom,
      innerWidth,
      innerHeight,
      slotW,
      barW,
      labelStep,
      zeroY,
      toY,
      gridValues,
      linePoints,
    };
  }, [metrics.trendBuckets]);

  const activeBucket =
    hoveredBucketIndex !== null &&
    hoveredBucketIndex >= 0 &&
    hoveredBucketIndex < metrics.trendBuckets.length
      ? metrics.trendBuckets[hoveredBucketIndex]
      : null;

  const renderTrendDelta = (
    pct: number | null,
    labelSuffix: string = 'kỳ trước',
  ) => {
    if (pct === null) {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 bg-slate-100 rounded-md">
          Kỳ trước = 0
        </span>
      );
    }
    const isPositive = pct > 0;
    const isNegative = pct < 0;
    return (
      <span
        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] font-semibold rounded-md tabular-nums ${
          isPositive
            ? 'bg-emerald-50 text-emerald-700'
            : isNegative
              ? 'bg-rose-50 text-rose-700'
              : 'bg-slate-100 text-slate-600'
        }`}
      >
        {isPositive ? (
          <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
        ) : isNegative ? (
          <ArrowDownRight className="w-3 h-3" aria-hidden="true" />
        ) : null}
        <span>
          {isPositive ? '+' : ''}
          {formatVnNumber(pct, { maximumFractionDigits: 1 })}% vs {labelSuffix}
        </span>
      </span>
    );
  };

  return (
    <div id="overview-admin-panel" className="space-y-6">
      {/* Header & Block 1: Top Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">
              Tổng quan Hoạt động &amp; Lợi nhuận
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              Theo dõi doanh thu, giá vốn, chi phí vận hành, dòng tiền quỹ, công
              nợ và các đầu việc cần xử lý ({metrics.range.rangeLabel}).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onRecalculateMetrics && (
              <button
                type="button"
                disabled={isRecalculating || isLoading}
                onClick={() => void handleRecalculate()}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-4 h-4 shrink-0 ${isRecalculating ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {isRecalculating
                    ? 'Đang đối soát...'
                    : 'Đối soát số liệu toàn hệ thống'}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-3 border-t border-slate-200">
          {/* Quick Period Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            {PERIOD_PRESETS.map((p) => {
              const selected = preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setPreset(p.id);
                    setHoveredBucketIndex(null);
                  }}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                    selected
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}

            {preset === 'custom' && (
              <div className="flex flex-wrap items-center gap-2 ml-0 sm:ml-2">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                  <span>Từ</span>
                  <input
                    type="date"
                    aria-label="Từ ngày"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    className="min-h-[36px] px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                  <span>Đến</span>
                  <input
                    type="date"
                    aria-label="Đến ngày"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                    className="min-h-[36px] px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Accounting Mode Toggle */}
          <div
            role="group"
            aria-label="Chế độ ghi nhận doanh thu"
            className="inline-flex flex-wrap p-1 bg-slate-100 border border-slate-200 rounded-lg self-start xl:self-auto"
          >
            <button
              type="button"
              onClick={() => setAccountingMode('confirmed')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                accountingMode === 'confirmed'
                  ? 'bg-white text-slate-900 border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Theo đơn đã xác nhận / giao
            </button>
            <button
              type="button"
              onClick={() => setAccountingMode('paid')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                accountingMode === 'paid'
                  ? 'bg-white text-slate-900 border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Theo đơn đã hoàn tất thanh toán
            </button>
          </div>
        </div>

        {metrics.range.customInvalid && (
          <div
            role="alert"
            className="px-3.5 py-2.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg"
          >
            Khoảng ngày tùy chỉnh chưa hợp lệ (ngày bắt đầu phải nhỏ hơn hoặc
            bằng ngày kết thúc). Đang tạm hiển thị số liệu tháng hiện tại.
          </div>
        )}

        {recalculateNotice && (
          <div
            role={recalculateNotice.type === 'error' ? 'alert' : 'status'}
            className={`px-3.5 py-2.5 text-xs font-medium rounded-lg border ${
              recalculateNotice.type === 'error'
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {recalculateNotice.message}
          </div>
        )}
      </div>

      {/* Block 2: 5 Core Financial KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3.5">
        {/* KPI 1: Doanh thu thuần */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Doanh thu thuần ({formatVnNumber(metrics.qualifyingOrderCount, { maximumFractionDigits: 0 })} đơn)
            </span>
            <span className="w-8 h-8 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div>
            <p className="font-display text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
              {formatVnd(metrics.netRevenue)}
            </p>
            <div className="mt-1.5">
              {renderTrendDelta(metrics.revenueChangePercent)}
            </div>
          </div>
          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 flex items-center justify-between gap-2 tabular-nums">
            <span>Lẻ: {formatVnd(metrics.retailRevenue)}</span>
            <span>Sỉ: {formatVnd(metrics.wholesaleRevenue)}</span>
          </div>
        </div>

        {/* KPI 2: Giá vốn & Lợi nhuận gộp */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Lợi nhuận gộp (Lãi gộp)
            </span>
            <span className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div>
            <p
              className={`font-display text-xl sm:text-2xl font-bold tabular-nums ${
                metrics.grossProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {formatVnd(metrics.grossProfit)}
            </p>
            <div className="mt-1.5 flex items-center gap-2">
              <span className="inline-flex px-1.5 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 rounded-md tabular-nums">
                Biên lãi: {formatVnNumber(metrics.grossMarginPercent, { maximumFractionDigits: 1 })}%
              </span>
            </div>
          </div>
          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 flex items-center justify-between gap-2 tabular-nums">
            <span>Giá vốn (COGS):</span>
            <strong className="text-slate-800">{formatVnd(metrics.cogs)}</strong>
          </div>
        </div>

        {/* KPI 3: Chi phí vận hành & phụ phí */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Chi phí vận hành &amp; phụ phí
            </span>
            <span className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <Receipt className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div>
            <p className="font-display text-xl sm:text-2xl font-bold text-amber-800 tabular-nums">
              {formatVnd(metrics.operatingExpenses)}
            </p>
            <p className="mt-1.5 text-[11px] text-slate-500">
              Gồm ship, vận hành, phụ phí nhập hàng &amp; chi khác
            </p>
          </div>
          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 flex items-center justify-between gap-2 tabular-nums">
            <span>Thu khác: +{formatVnd(metrics.otherIncome)}</span>
            <span>Hoàn tiền: -{formatVnd(metrics.customerRefunds)}</span>
          </div>
        </div>

        {/* KPI 4: Lợi nhuận ròng ước tính */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Lợi nhuận ròng ước tính
            </span>
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                metrics.estimatedNetProfit >= 0
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-rose-50 text-rose-700'
              }`}
            >
              <Landmark className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div>
            <p
              className={`font-display text-xl sm:text-2xl font-bold tabular-nums ${
                metrics.estimatedNetProfit >= 0
                  ? 'text-slate-900'
                  : 'text-rose-700'
              }`}
            >
              {formatVnd(metrics.estimatedNetProfit)}
            </p>
            <div className="mt-1.5">
              {renderTrendDelta(metrics.netProfitChangePercent)}
            </div>
          </div>
          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500">
            Lãi gộp + Thu khác - Chi phí VH - Hoàn tiền
          </div>
        </div>

        {/* KPI 5: Tổng quỹ tiền & Dòng tiền ròng */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Tổng quỹ &amp; Dòng tiền kỳ này
            </span>
            <span className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div>
            <p className="font-display text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
              {formatVnd(metrics.allTimeTotalFund)}
            </p>
            <p className="mt-1 text-[11px] font-medium text-slate-600 tabular-nums">
              Trong kỳ:{' '}
              <strong
                className={
                  metrics.periodNetCashflow >= 0
                    ? 'text-emerald-700'
                    : 'text-rose-700'
                }
              >
                {metrics.periodNetCashflow >= 0 ? '+' : ''}
                {formatVnd(metrics.periodNetCashflow)}
              </strong>
            </p>
          </div>
          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 flex items-center justify-between gap-2 tabular-nums">
            <span>Tiền mặt: {formatVnd(metrics.allTimeCashBalance)}</span>
            <span>CK: {formatVnd(metrics.allTimeTransferBalance)}</span>
          </div>
        </div>
      </div>

      {/* Block 3: Trend Chart & Cost Structure */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Trend Chart */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                Xu hướng Doanh thu – Giá vốn – Lãi ròng
              </h3>
              <p className="text-xs text-slate-500">
                Di chuột hoặc chạm vào từng mốc thời gian để xem chi tiết số liệu.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 inline-block" />
                <span>Doanh thu</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-400 inline-block" />
                <span>Giá vốn</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-emerald-600 inline-block" />
                <span>Lãi ròng</span>
              </span>
            </div>
          </div>

          <div className="min-h-[34px] px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2 tabular-nums">
            {activeBucket ? (
              <>
                <span className="font-semibold text-slate-900">
                  {activeBucket.fullLabel} ({formatVnNumber(activeBucket.orderCount, { maximumFractionDigits: 0 })} đơn)
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    Doanh thu:{' '}
                    <strong className="text-blue-700">
                      {formatVnd(activeBucket.revenue)}
                    </strong>
                  </span>
                  <span>
                    Giá vốn:{' '}
                    <strong className="text-amber-700">
                      {formatVnd(activeBucket.cogs)}
                    </strong>
                  </span>
                  <span>
                    Lãi gộp:{' '}
                    <strong className="text-slate-900">
                      {formatVnd(activeBucket.grossProfit)}
                    </strong>
                  </span>
                  <span>
                    Lãi ròng:{' '}
                    <strong
                      className={
                        activeBucket.netProfit >= 0
                          ? 'text-emerald-700'
                          : 'text-rose-700'
                      }
                    >
                      {formatVnd(activeBucket.netProfit)}
                    </strong>
                  </span>
                </div>
              </>
            ) : (
              <>
                <span className="font-medium text-slate-600">
                  Toàn kỳ: {metrics.range.rangeLabel}
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    Doanh thu:{' '}
                    <strong className="text-blue-700">
                      {formatVnd(metrics.netRevenue)}
                    </strong>
                  </span>
                  <span>
                    Giá vốn:{' '}
                    <strong className="text-amber-700">
                      {formatVnd(metrics.cogs)}
                    </strong>
                  </span>
                  <span>
                    Lãi ròng:{' '}
                    <strong
                      className={
                        metrics.estimatedNetProfit >= 0
                          ? 'text-emerald-700'
                          : 'text-rose-700'
                      }
                    >
                      {formatVnd(metrics.estimatedNetProfit)}
                    </strong>
                  </span>
                </div>
              </>
            )}
          </div>

          {metrics.trendBuckets.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Chưa có dữ liệu biểu đồ cho khoảng thời gian này.
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${chartModel.width} ${chartModel.height}`}
                className="w-full min-w-[540px] h-60 select-none"
                role="img"
                aria-label="Biểu đồ xu hướng doanh thu, giá vốn và lợi nhuận ròng"
              >
                {/* Horizontal grid lines & Y axis labels */}
                {chartModel.gridValues.map((val, idx) => {
                  const y = chartModel.toY(val);
                  return (
                    <g key={`grid-${idx}`}>
                      <line
                        x1={chartModel.padLeft}
                        x2={chartModel.width - chartModel.padRight}
                        y1={y}
                        y2={y}
                        stroke={val === 0 ? '#cbd5e1' : '#e2e8f0'}
                        strokeDasharray={val === 0 ? undefined : '3 3'}
                        strokeWidth={1}
                      />
                      <text
                        x={chartModel.padLeft - 8}
                        y={y + 4}
                        textAnchor="end"
                        className="fill-slate-500 text-[10px] tabular-nums"
                      >
                        {formatCompactAxisVnd(val)}
                      </text>
                    </g>
                  );
                })}

                {/* Grouped bars per bucket */}
                {metrics.trendBuckets.map((bucket, idx) => {
                  const slotX = chartModel.padLeft + idx * chartModel.slotW;
                  const centerX = slotX + chartModel.slotW / 2;
                  const revY = chartModel.toY(bucket.revenue);
                  const cogsY = chartModel.toY(bucket.cogs);
                  const revH = Math.max(0, chartModel.zeroY - revY);
                  const cogsH = Math.max(0, chartModel.zeroY - cogsY);
                  const isActive = hoveredBucketIndex === idx;

                  return (
                    <g
                      key={bucket.key}
                      onMouseEnter={() => setHoveredBucketIndex(idx)}
                      onMouseLeave={() => setHoveredBucketIndex(null)}
                      onClick={() =>
                        setHoveredBucketIndex(isActive ? null : idx)
                      }
                      className="cursor-pointer"
                    >
                      <rect
                        x={slotX}
                        y={chartModel.padTop}
                        width={chartModel.slotW}
                        height={chartModel.innerHeight}
                        className={
                          isActive ? 'fill-slate-100/80' : 'fill-transparent'
                        }
                      />
                      {/* Revenue Bar */}
                      <rect
                        x={centerX - chartModel.barW - 1}
                        y={revY}
                        width={chartModel.barW}
                        height={revH}
                        rx={2}
                        className={isActive ? 'fill-blue-700' : 'fill-blue-600'}
                      />
                      {/* COGS Bar */}
                      <rect
                        x={centerX + 1}
                        y={cogsY}
                        width={chartModel.barW}
                        height={cogsH}
                        rx={2}
                        className={
                          isActive ? 'fill-amber-500' : 'fill-amber-400'
                        }
                      />
                      {idx % chartModel.labelStep === 0 && (
                        <text
                          x={centerX}
                          y={chartModel.height - 10}
                          textAnchor="middle"
                          className={`text-[10px] tabular-nums ${
                            isActive
                              ? 'fill-slate-900 font-bold'
                              : 'fill-slate-500'
                          }`}
                        >
                          {bucket.label}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Net profit polyline */}
                {metrics.trendBuckets.length > 1 && (
                  <polyline
                    fill="none"
                    stroke="#059669"
                    strokeWidth={2.2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={chartModel.linePoints}
                    className="pointer-events-none"
                  />
                )}

                {/* Net profit dots */}
                {metrics.trendBuckets.map((bucket, idx) => {
                  const centerX =
                    chartModel.padLeft +
                    idx * chartModel.slotW +
                    chartModel.slotW / 2;
                  const cy = chartModel.toY(bucket.netProfit);
                  const isActive = hoveredBucketIndex === idx;
                  return (
                    <circle
                      key={`dot-${bucket.key}`}
                      cx={centerX}
                      cy={cy}
                      r={isActive ? 4.5 : 2.8}
                      className={`pointer-events-none ${
                        bucket.netProfit >= 0
                          ? 'fill-emerald-600 stroke-white'
                          : 'fill-rose-600 stroke-white'
                      }`}
                      strokeWidth={1.5}
                    />
                  );
                })}
              </svg>
            </div>
          )}
        </div>

        {/* Right: Cost Structure & Payment Channels */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-slate-900">
                Cơ cấu Chi phí vận hành
              </h3>
              <span className="text-xs font-bold text-slate-900 tabular-nums">
                {formatVnd(metrics.operatingExpenses)}
              </span>
            </div>

            <div className="space-y-2.5">
              {metrics.expenseBreakdown.map((row) => (
                <div key={row.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-700 truncate">
                      {row.label}
                    </span>
                    <span className="font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatVnd(row.amount)} ({formatVnNumber(row.sharePercent, { maximumFractionDigits: 1 })}%)
                    </span>
                  </div>
                  <svg
                    viewBox="0 0 100 6"
                    preserveAspectRatio="none"
                    className="w-full h-1.5 rounded-full bg-slate-100 block"
                    aria-hidden="true"
                  >
                    <rect
                      x={0}
                      y={0}
                      width={Math.max(0, Math.min(100, row.sharePercent))}
                      height={6}
                      rx={3}
                      className={EXPENSE_COLOR_CLASSES[row.key]}
                    />
                  </svg>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-slate-900">
                Tỷ trọng Thu theo kênh
              </h3>
              <span className="text-xs font-bold text-emerald-700 tabular-nums">
                {formatVnd(metrics.periodReceiptsTotal)}
              </span>
            </div>

            <div className="space-y-2.5">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                    <BanknoteIcon />
                    <span>Tiền mặt</span>
                  </span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {formatVnd(metrics.periodReceiptsCash)} (
                    {formatVnNumber(metrics.receiptCashPercent, { maximumFractionDigits: 1 })}%)
                  </span>
                </div>
                <svg
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  className="w-full h-1.5 rounded-full bg-slate-100 block"
                  aria-hidden="true"
                >
                  <rect
                    x={0}
                    y={0}
                    width={Math.max(0, Math.min(100, metrics.receiptCashPercent))}
                    height={6}
                    rx={3}
                    className="fill-emerald-600"
                  />
                </svg>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                    <CreditCard
                      className="w-3.5 h-3.5 text-blue-600"
                      aria-hidden="true"
                    />
                    <span>Chuyển khoản</span>
                  </span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {formatVnd(metrics.periodReceiptsTransfer)} (
                    {formatVnNumber(metrics.receiptTransferPercent, { maximumFractionDigits: 1 })}%)
                  </span>
                </div>
                <svg
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  className="w-full h-1.5 rounded-full bg-slate-100 block"
                  aria-hidden="true"
                >
                  <rect
                    x={0}
                    y={0}
                    width={Math.max(
                      0,
                      Math.min(100, metrics.receiptTransferPercent),
                    )}
                    height={6}
                    rx={3}
                    className="fill-blue-600"
                  />
                </svg>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-600 tabular-nums">
              <span>Tổng chi kỳ này:</span>
              <strong className="text-rose-700">
                -{formatVnd(metrics.periodPaymentsTotal)}
              </strong>
            </div>
          </div>
        </div>
      </div>

      {/* Block 4: Debt & Inventory Health */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Card 1: Phải thu Khách hàng */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-600">
                Phải thu Khách hàng ({formatVnNumber(metrics.indebtedCustomerCount, { maximumFractionDigits: 0 })} khách)
              </p>
              <p className="font-display text-xl font-bold text-rose-700 tabular-nums mt-0.5">
                {formatVnd(metrics.totalReceivable)}
              </p>
            </div>
            <span className="w-8 h-8 rounded-lg bg-rose-50 text-rose-700 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>

          {metrics.topCustomerDebtors.length === 0 ? (
            <p className="text-xs text-slate-500 py-3">
              Hiện không có khách hàng đang ghi nợ.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {metrics.topCustomerDebtors.map((debtor) => (
                <li
                  key={debtor.customerId}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() =>
                        onViewCustomerOrderHistory({
                          customerId: debtor.customerId,
                          name: debtor.name,
                          phone: debtor.phone,
                        })
                      }
                      title="Xem lịch sử mua hàng của khách hàng này"
                      className="font-semibold text-blue-800 hover:text-blue-900 hover:underline text-left truncate block max-w-full cursor-pointer"
                    >
                      {debtor.name}
                    </button>
                    <p className="text-[11px] text-slate-500 font-mono truncate">
                      {debtor.phone || 'Chưa có SĐT'} ·{' '}
                      {formatVnNumber(debtor.unpaidOrderCount, { maximumFractionDigits: 0 })} đơn nợ
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold text-rose-700 tabular-nums">
                      {formatVnd(debtor.debtAmount)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCashVoucher({
                          voucherType: 'receipt',
                          category: 'customer_debt',
                          customerId: debtor.customerId,
                          counterpartyName: debtor.name,
                          amount: debtor.debtAmount,
                          note: `Thu nợ khách hàng ${debtor.name}`,
                        })
                      }
                      className="px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md whitespace-nowrap cursor-pointer"
                    >
                      Thu nợ
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Card 2: Phải trả Nhà cung cấp */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-600">
                Phải trả Nhà cung cấp ({formatVnNumber(metrics.indebtedSupplierCount, { maximumFractionDigits: 0 })} NCC)
              </p>
              <p className="font-display text-xl font-bold text-amber-800 tabular-nums mt-0.5">
                {formatVnd(metrics.totalPayable)}
              </p>
            </div>
            <span className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <Truck className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>

          {metrics.topSupplierCreditors.length === 0 ? (
            <p className="text-xs text-slate-500 py-3">
              Hiện không có công nợ phải trả nhà cung cấp.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {metrics.topSupplierCreditors.map((sup) => (
                <li
                  key={sup.supplierId}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">
                      {sup.name}
                    </p>
                    <p className="text-[11px] text-slate-500 font-mono truncate">
                      {sup.phone || 'Chưa có SĐT'} ·{' '}
                      {formatVnNumber(sup.unpaidPoCount, { maximumFractionDigits: 0 })} phiếu
                      nợ
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold text-amber-800 tabular-nums">
                      {formatVnd(sup.debtAmount)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCashVoucher({
                          voucherType: 'payment',
                          category: 'supplier_debt',
                          supplierId: sup.supplierId,
                          counterpartyName: sup.name,
                          amount: sup.debtAmount,
                          note: `Chi trả nợ NCC ${sup.name}`,
                        })
                      }
                      className="px-2 py-1 text-[11px] font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md whitespace-nowrap cursor-pointer"
                    >
                      Trả nợ
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Card 3: Giá trị kho & Cảnh báo tồn */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-slate-600">
                  Giá trị kho hiện tại ({formatVnNumber(metrics.totalStockUnits, { maximumFractionDigits: 2 })} ĐV)
                </p>
                <p className="font-display text-xl font-bold text-blue-700 tabular-nums mt-0.5">
                  {formatVnd(metrics.totalInventoryValue)}
                </p>
              </div>
              <span className="w-8 h-8 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                <PackageCheck className="w-4 h-4" aria-hidden="true" />
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Tính theo tổng (Tồn kho × Giá nhập) trên {formatVnNumber(products.length, { maximumFractionDigits: 0 })} SKU.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => onNavigateProducts('below-min')}
              className="p-3 text-left bg-amber-50/80 hover:bg-amber-100/80 border border-amber-200 rounded-xl transition-colors cursor-pointer"
            >
              <span className="text-[11px] font-medium text-amber-900 block">
                Dưới tồn tối thiểu
              </span>
              <span className="mt-0.5 font-display text-lg font-bold text-amber-800 tabular-nums block">
                {formatVnNumber(metrics.belowMinStockCount, { maximumFractionDigits: 0 })} SKU
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateProducts('out-of-stock')}
              className="p-3 text-left bg-rose-50/80 hover:bg-rose-100/80 border border-rose-200 rounded-xl transition-colors cursor-pointer"
            >
              <span className="text-[11px] font-medium text-rose-900 block">
                Đã hết hàng (&lt;= 0)
              </span>
              <span className="mt-0.5 font-display text-lg font-bold text-rose-700 tabular-nums block">
                {formatVnNumber(metrics.outOfStockCount, { maximumFractionDigits: 0 })} SKU
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              onNavigatePurchases({ subTab: 'need-import' })
            }
            className="w-full min-h-[38px] px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors cursor-pointer"
          >
            Xem đề xuất hàng cần nhập kho →
          </button>
        </div>
      </div>

      {/* Block 5: Live Action Queue */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-600" aria-hidden="true" />
            <h3 className="font-display text-base font-bold text-slate-900">
              Tình trạng Vận hành Tức thì (Cần xử lý)
            </h3>
          </div>
          <span className="text-xs text-slate-500">
            Bấm vào từng mục để mở danh sách lọc tương ứng
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() =>
              onNavigateOrders({
                query: '',
                confirmFilter: 'unconfirmed',
                deliveryFilter: 'all',
                payFilter: 'all',
                resetDates: true,
                label: 'Đơn chưa xác nhận',
              })
            }
            className="p-3.5 text-left bg-slate-50 hover:bg-amber-50/70 border border-slate-200 hover:border-amber-300 rounded-xl transition-colors flex items-center justify-between gap-3 cursor-pointer"
          >
            <div>
              <span className="text-xs font-medium text-slate-600 block">
                Đơn chưa xác nhận
              </span>
              <span className="mt-1 font-display text-2xl font-bold text-amber-800 tabular-nums block">
                {formatVnNumber(metrics.unconfirmedOrdersCount, { maximumFractionDigits: 0 })}
              </span>
            </div>
            <ShoppingBag
              className="w-5 h-5 text-amber-700 shrink-0"
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={() =>
              onNavigateOrders({
                query: '',
                confirmFilter: 'all',
                deliveryFilter: 'undelivered',
                payFilter: 'all',
                resetDates: true,
                label: 'Đơn chưa giao hàng',
              })
            }
            className="p-3.5 text-left bg-slate-50 hover:bg-blue-50/70 border border-slate-200 hover:border-blue-300 rounded-xl transition-colors flex items-center justify-between gap-3 cursor-pointer"
          >
            <div>
              <span className="text-xs font-medium text-slate-600 block">
                Đơn chưa giao hàng
              </span>
              <span className="mt-1 font-display text-2xl font-bold text-blue-700 tabular-nums block">
                {formatVnNumber(metrics.undeliveredOrdersCount, { maximumFractionDigits: 0 })}
              </span>
            </div>
            <Truck className="w-5 h-5 text-blue-700 shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() =>
              onNavigateOrders({
                query: '',
                confirmFilter: 'all',
                deliveryFilter: 'all',
                payFilter: 'unpaid',
                resetDates: true,
                label: 'Đơn chưa thanh toán',
              })
            }
            className="p-3.5 text-left bg-slate-50 hover:bg-rose-50/70 border border-slate-200 hover:border-rose-300 rounded-xl transition-colors flex items-center justify-between gap-3 cursor-pointer"
          >
            <div>
              <span className="text-xs font-medium text-slate-600 block">
                Đơn chưa thanh toán
              </span>
              <span className="mt-1 font-display text-2xl font-bold text-rose-700 tabular-nums block">
                {formatVnNumber(metrics.unpaidOrdersCount, { maximumFractionDigits: 0 })}
              </span>
            </div>
            <AlertTriangle
              className="w-5 h-5 text-rose-700 shrink-0"
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={() =>
              onNavigatePurchases({
                subTab: 'history',
                paymentFilter: 'unpaid',
              })
            }
            className="p-3.5 text-left bg-slate-50 hover:bg-indigo-50/70 border border-slate-200 hover:border-indigo-300 rounded-xl transition-colors flex items-center justify-between gap-3 cursor-pointer"
          >
            <div>
              <span className="text-xs font-medium text-slate-600 block">
                Phiếu nhập còn nợ NCC
              </span>
              <span className="mt-1 font-display text-2xl font-bold text-indigo-800 tabular-nums block">
                {formatVnNumber(metrics.unpaidPurchaseOrdersCount, { maximumFractionDigits: 0 })}
              </span>
            </div>
            <Receipt
              className="w-5 h-5 text-indigo-700 shrink-0"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>
    </div>
  );
}

function BanknoteIcon() {
  return <Wallet className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />;
}
