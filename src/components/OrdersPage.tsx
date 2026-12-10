import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  GitMerge,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import {
  filterDeletedOrders,
  filterOrders,
  type BulkOrderAction,
  type ConfirmFilter,
  type DeliveryFilter,
  type PayFilter,
} from '../lib/supabaseOrders';
import type {
  CategoryNode,
  CustomerRecord,
  DeletedOrderRecord,
  DeliveryMethod,
  OrderNavigationRequest,
  OrderRecord,
  PaymentMethod,
  Product,
  QuickVoucherDraft,
  ShopSettings,
  UserRole,
} from '../types/shop';
import {
  downloadOrderTemplateExcel,
  exportOrdersToExcel,
  parseOrdersImportWorkbook,
} from '../utils/adminExcelLogic';
import {
  buildOrderCustomerMergeLookup,
  canDeleteOrdersForRole,
  canPermanentlyDeleteDeletedOrdersForRole,
  canRestoreDeletedOrdersForRole,
  canRoleRunBulkOrderAction,
  canViewOrderRevenueMetrics,
  canViewRevenueChart,
  clampOrderFromDateForRole,
  doesOrderCountTowardDebt,
  getOrderDefaultDateRangePreset,
  getOrderPaidAmount,
  getOrderPermissionLockReason,
  getOrderQuickDateRangePreset,
  getOrderRemainingDebt,
  getStaffMinOrderDateTime,
  getVisibleOrderQuickPresets,
  parseOrderTimestamp,
  type OrderQuickDatePreset,
  type OrderUnpaidMergeInfo,
} from '../utils/adminLogic';
import {
  getPaymentMethodLabel,
  isCashPaymentMethod,
  isStorefrontSelfOrder,
  resolveOrderDocumentMode,
} from '../utils/posLogic';
import { formatDisplayDateTime, formatVnNumber, formatVnd } from '../utils/shopLogic';
import { executeSmartOrderPrint } from '../utils/lanPrinter';
import { DEFAULT_SHOP_SETTINGS } from '../utils/shopSettings';
import {
  sortRowsByMultiColumns,
  toggleMultiSort,
  type ColumnAccessorMap,
  type SortRule,
} from '../utils/tableSort';
import { AdminExcelToolbar } from './AdminExcelToolbar';
import { RevenueChartCard } from './RevenueChartCard';
import { SortableTableHeader } from './SortableTableHeader';

interface OrdersPageProps {
  orders: OrderRecord[];
  customers?: CustomerRecord[];
  products: Product[];
  categories?: CategoryNode[];
  userRole?: UserRole;
  shopSettings?: ShopSettings;
  isLoading: boolean;
  notice?: string;
  onRefresh: () => void;
  onBackToShop: () => void;
  onOpenPos?: () => void;
  onOpenOrderInPos?: (order: OrderRecord) => void;
  onToggleConfirm: (order: OrderRecord) => void;
  onToggleDelivered: (order: OrderRecord) => void;
  onTogglePaid: (order: OrderRecord) => void;
  onOpenCashVoucher?: (draft: QuickVoucherDraft) => void;
  onViewCustomerOrderHistory?: (target: {
    customerId?: string | null;
    name?: string;
    phone?: string;
  }) => void;
  onEditOrderCustomer?: (order: OrderRecord) => void;
  pendingCustomerFilter?: OrderNavigationRequest | null;
  onClearPendingCustomerFilter?: () => void;
  onCreateOrder: (order: OrderRecord) => Promise<{
    synced: boolean;
    order?: OrderRecord;
    errorMessage?: string;
  }>;
  onBulkUpdateOrders?: (
    orders: OrderRecord[],
    action: BulkOrderAction,
    meta?: {
      note?: string;
      deliveryMethod?: DeliveryMethod;
      paymentMethod?: PaymentMethod;
    },
  ) => Promise<{ ok: boolean; errorMessage?: string }>;
  onBulkDeleteOrders?: (
    orders: OrderRecord[],
  ) => Promise<{
    ok: boolean;
    deletedCount: number;
    adjustedProductCount: number;
    errorMessage?: string;
  }>;
  onMergeCustomerUnpaidOrders?: (
    customer: CustomerRecord,
    sourceOrders: OrderRecord[],
  ) => Promise<{
    ok: boolean;
    mergedOrder?: OrderRecord;
    deletedCount?: number;
    errorMessage?: string;
  }>;
  deletedOrders?: DeletedOrderRecord[];
  isLoadingDeletedOrders?: boolean;
  onRestoreDeletedOrder?: (deletedOrder: DeletedOrderRecord) => Promise<{
    ok: boolean;
    restoredOrder?: OrderRecord;
    errorMessage?: string;
  }>;
  onPermanentDeleteDeletedOrder?: (deletedOrder: DeletedOrderRecord) => Promise<{
    ok: boolean;
    errorMessage?: string;
  }>;
}

export function OrdersPage({
  orders,
  customers = [],
  products,
  categories = [],
  userRole,
  shopSettings = DEFAULT_SHOP_SETTINGS,
  isLoading,
  notice,
  onRefresh,
  onBackToShop,
  onOpenPos,
  onOpenOrderInPos,
  onToggleConfirm,
  onToggleDelivered,
  onTogglePaid,
  onOpenCashVoucher,
  onViewCustomerOrderHistory,
  onEditOrderCustomer,
  pendingCustomerFilter = null,
  onClearPendingCustomerFilter,
  onCreateOrder,
  onBulkUpdateOrders,
  onBulkDeleteOrders,
  onMergeCustomerUnpaidOrders,
  deletedOrders = [],
  isLoadingDeletedOrders = false,
  onRestoreDeletedOrder,
  onPermanentDeleteDeletedOrder,
}: OrdersPageProps) {
  const [query, setQuery] = useState('');
  const [orderViewMode, setOrderViewMode] = useState<'active' | 'deleted'>('active');
  const [restoringDeletedOrderId, setRestoringDeletedOrderId] = useState<string | null>(null);
  const [permanentlyDeletingOrderId, setPermanentlyDeletingOrderId] = useState<string | null>(null);
  const [pendingPermanentDeleteEntry, setPendingPermanentDeleteEntry] =
    useState<DeletedOrderRecord | null>(null);
  const [permanentDeleteError, setPermanentDeleteError] = useState<string | null>(null);
  const [selectedOrderKeys, setSelectedOrderKeys] = useState<string[]>([]);
  const [isBulkMetaOpen, setIsBulkMetaOpen] = useState(false);
  const [bulkNoteInput, setBulkNoteInput] = useState('');
  const [bulkDeliveryInput, setBulkDeliveryInput] = useState<'' | DeliveryMethod>('');
  const [bulkPaymentInput, setBulkPaymentInput] = useState<'' | PaymentMethod>('');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [isBulkSubmitting, setIsBulkSubmitting] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState<string | null>(null);
  const [pendingMergeContext, setPendingMergeContext] =
    useState<OrderUnpaidMergeInfo | null>(null);
  const [isMergingUnpaid, setIsMergingUnpaid] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);

  const defaultDateRange = useMemo(() => getOrderDefaultDateRangePreset(), []);
  const staffMinDateTime = useMemo(() => getStaffMinOrderDateTime(), []);

  const [dateFrom, setDateFrom] = useState(defaultDateRange.from);
  const [dateTo, setDateTo] = useState(defaultDateRange.to);
  const [dateClampNotice, setDateClampNotice] = useState<string | null>(null);
  const [confirmFilter, setConfirmFilter] = useState<ConfirmFilter>('all');
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilter>('all');
  const [payFilter, setPayFilter] = useState<PayFilter>('all');
  const [customerIdFilter, setCustomerIdFilter] = useState<string | null>(null);
  const [customerPhoneFilter, setCustomerPhoneFilter] = useState<string>('');
  const [activeCustomerFilterLabel, setActiveCustomerFilterLabel] = useState<
    string | null
  >(null);
  const [sortRules, setSortRules] = useState<SortRule[]>([]);

  const handleToggleSort = (columnKey: string) => {
    setSortRules((prev) => toggleMultiSort(prev, columnKey));
  };

  useEffect(() => {
    if (!pendingCustomerFilter || !pendingCustomerFilter.nonce) return;
    setCustomerIdFilter(pendingCustomerFilter.customerId ?? null);
    setCustomerPhoneFilter(pendingCustomerFilter.customerPhone ?? '');
    setQuery(pendingCustomerFilter.query ?? '');
    setConfirmFilter(pendingCustomerFilter.confirmFilter ?? 'all');
    setDeliveryFilter(pendingCustomerFilter.deliveryFilter ?? 'all');
    setPayFilter(pendingCustomerFilter.payFilter ?? 'all');
    if (pendingCustomerFilter.resetDates !== false) {
      setDateFrom(userRole === 'staff' ? staffMinDateTime : '');
      setDateTo('');
    }
    setDateClampNotice(null);
    setActiveCustomerFilterLabel(pendingCustomerFilter.label ?? null);
    onClearPendingCustomerFilter?.();
  }, [
    pendingCustomerFilter,
    userRole,
    staffMinDateTime,
    onClearPendingCustomerFilter,
  ]);

  useEffect(() => {
    if (userRole === 'staff') {
      const clamped = clampOrderFromDateForRole(dateFrom, userRole);
      if (clamped !== dateFrom) {
        setDateFrom(clamped);
      }
    }
  }, [userRole, dateFrom]);

  const handleDateFromChange = (nextValue: string) => {
    if (userRole === 'staff') {
      const clamped = clampOrderFromDateForRole(nextValue, userRole);
      if (clamped !== nextValue) {
        setDateFrom(clamped);
        setDateClampNotice(
          'Nhân viên chỉ được xem đơn hàng trong vòng tối đa 1 tuần (7 ngày) gần nhất.',
        );
        return;
      }
    }
    setDateClampNotice(null);
    setDateFrom(nextValue);
  };

  const visibleQuickPresets = useMemo(
    () => getVisibleOrderQuickPresets(userRole),
    [userRole],
  );

  const matchedQuickPreset = useMemo<OrderQuickDatePreset | null>(() => {
    return (
      visibleQuickPresets.find((preset) => {
        const range = getOrderQuickDateRangePreset(preset.id);
        return (
          clampOrderFromDateForRole(range.from, userRole) === dateFrom &&
          range.to === dateTo
        );
      })?.id ?? null
    );
  }, [visibleQuickPresets, dateFrom, dateTo, userRole]);

  const handleApplyQuickDatePreset = (preset: OrderQuickDatePreset) => {
    if (preset === '1m' && userRole === 'staff') return;
    const range = getOrderQuickDateRangePreset(preset);
    setDateFrom(clampOrderFromDateForRole(range.from, userRole));
    setDateTo(range.to);
    setDateClampNotice(null);
  };

  const handleResetOrderFilters = () => {
    const freshDefault = getOrderDefaultDateRangePreset();
    setQuery('');
    setCustomerIdFilter(null);
    setCustomerPhoneFilter('');
    setConfirmFilter('all');
    setDeliveryFilter('all');
    setPayFilter('all');
    setDateFrom(clampOrderFromDateForRole(freshDefault.from, userRole));
    setDateTo(freshDefault.to);
    setDateClampNotice(null);
    setActiveCustomerFilterLabel(null);
    onClearPendingCustomerFilter?.();
  };

  const handleInspectOrderCustomer = (order: OrderRecord) => {
    if (onEditOrderCustomer) {
      onEditOrderCustomer(order);
      return;
    }
    if (onViewCustomerOrderHistory) {
      onViewCustomerOrderHistory({
        customerId: order.customerId ?? null,
        name: order.customerName,
        phone: order.phone,
      });
      return;
    }
    const labelValue =
      [order.customerName.trim(), order.phone.trim()]
        .filter(Boolean)
        .join(' · ') || 'Khách hàng';
    setCustomerIdFilter(order.customerId ?? null);
    setCustomerPhoneFilter(order.phone.trim());
    setQuery(order.customerId ? '' : order.phone.trim() || order.customerName.trim());
    setConfirmFilter('all');
    setDeliveryFilter('all');
    setPayFilter('all');
    setDateFrom(userRole === 'staff' ? staffMinDateTime : '');
    setDateTo('');
    setDateClampNotice(null);
    setActiveCustomerFilterLabel(labelValue);
  };

  const filteredOrders = useMemo(
    () =>
      filterOrders(orders, {
        query,
        customerId: customerIdFilter,
        customerPhone: customerPhoneFilter,
        confirmFilter,
        deliveryFilter,
        payFilter,
        dateFrom,
        dateTo,
        userRole,
      }),
    [
      orders,
      query,
      customerIdFilter,
      customerPhoneFilter,
      confirmFilter,
      deliveryFilter,
      payFilter,
      dateFrom,
      dateTo,
      userRole,
    ],
  );

  const orderSortAccessors = useMemo<ColumnAccessorMap<OrderRecord>>(
    () => ({
      orderCode: (o) => parseOrderTimestamp(o) ?? o.orderCode,
      customerName: (o) => o.customerName || '',
      total: (o) => o.total ?? 0,
      debt: (o) => getOrderRemainingDebt(o),
      status: (o) =>
        (o.isConfirmed ? 1 : 0) + (o.isDelivered ? 2 : 0) + (o.isPaid ? 4 : 0),
    }),
    [],
  );

  const filteredDeletedOrders = useMemo(
    () =>
      filterDeletedOrders(deletedOrders, {
        query,
        dateFrom,
        dateTo,
        userRole,
      }),
    [deletedOrders, query, dateFrom, dateTo, userRole],
  );

  const sortedOrders = useMemo(
    () => sortRowsByMultiColumns(filteredOrders, sortRules, orderSortAccessors),
    [filteredOrders, sortRules, orderSortAccessors],
  );

  const stats = useMemo(() => {
    const totalOrders = filteredOrders.length;
    const unconfirmedCount = filteredOrders.filter((o) => !o.isConfirmed).length;
    const unpaidCount = filteredOrders.filter((o) => !o.isPaid).length;
    const totalRevenue = filteredOrders.reduce((sum, o) => sum + o.total, 0);
    return { totalOrders, unconfirmedCount, unpaidCount, totalRevenue };
  }, [filteredOrders]);

  const showRevenueChart = canViewRevenueChart(userRole);
  const showRevenueKpi = canViewOrderRevenueMetrics(userRole);
  const canDeleteOrders = canDeleteOrdersForRole(userRole);
  const canRestoreDeletedOrders = canRestoreDeletedOrdersForRole(userRole);
  const canPermanentlyDeleteDeleted =
    canPermanentlyDeleteDeletedOrdersForRole(userRole) &&
    Boolean(onPermanentDeleteDeletedOrder);
  const canMergeUnpaidOrders =
    canDeleteOrders && Boolean(onMergeCustomerUnpaidOrders);

  const unpaidMergeLookup = useMemo(
    () => buildOrderCustomerMergeLookup(orders, customers),
    [orders, customers],
  );

  useEffect(() => {
    if (!pendingMergeContext || isMergingUnpaid) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPendingMergeContext(null);
        setMergeError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingMergeContext, isMergingUnpaid]);

  useEffect(() => {
    if (!pendingPermanentDeleteEntry || permanentlyDeletingOrderId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPendingPermanentDeleteEntry(null);
        setPermanentDeleteError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingPermanentDeleteEntry, permanentlyDeletingOrderId]);

  useEffect(() => {
    if (!canRestoreDeletedOrders && orderViewMode === 'deleted') {
      setOrderViewMode('active');
    }
  }, [canRestoreDeletedOrders, orderViewMode]);

  const getOrderKey = (order: OrderRecord) => order.id ?? order.orderCode;
  const selectedKeySet = useMemo(
    () => new Set(selectedOrderKeys),
    [selectedOrderKeys],
  );
  const selectedOrders = useMemo(
    () => sortedOrders.filter((o) => selectedKeySet.has(getOrderKey(o))),
    [sortedOrders, selectedKeySet],
  );
  const allVisibleSelected =
    sortedOrders.length > 0 && selectedOrders.length === sortedOrders.length;

  useEffect(() => {
    setConfirmBulkDelete(false);
  }, [selectedOrderKeys.length]);

  const handleToggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedOrderKeys([]);
    } else {
      setSelectedOrderKeys(sortedOrders.map(getOrderKey));
    }
  };

  const handleToggleSelectOrder = (key: string) => {
    setSelectedOrderKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleRunBulkOrderAction = async (action: BulkOrderAction) => {
    if (!onBulkUpdateOrders || selectedOrders.length === 0) return;
    if (!canRoleRunBulkOrderAction(userRole, action)) {
      setBulkFeedback(
        'Nhân viên không có quyền thực hiện thao tác hàng loạt này.',
      );
      return;
    }
    if (userRole === 'staff') {
      const locked = selectedOrders.find(
        (o) => getOrderPermissionLockReason('staff', o) !== null,
      );
      if (locked) {
        setBulkFeedback(
          `Không thể thao tác đơn ${locked.orderCode}: ${getOrderPermissionLockReason('staff', locked)}`,
        );
        return;
      }
    }
    setIsBulkSubmitting(true);
    setBulkFeedback(null);
    try {
      const res = await onBulkUpdateOrders(selectedOrders, action);
      if (!res.ok) {
        setBulkFeedback(res.errorMessage ?? 'Không thể cập nhật hàng loạt đơn hàng.');
        return;
      }
      const actionLabels: Record<BulkOrderAction, string> = {
        confirm: 'đã xác nhận',
        unconfirm: 'chuyển chưa xác nhận',
        deliver: 'đã giao hàng',
        undeliver: 'chuyển chưa giao',
        pay: 'đã thanh toán',
        pay_cash: 'đã thu tiền mặt',
        pay_transfer: 'đã chuyển khoản',
        unpay: 'chuyển chưa thanh toán',
        cancel: 'đã hủy đơn',
        reopen: 'đã mở lại đơn',
        edit_meta: 'đã cập nhật thông tin',
      };
      setBulkFeedback(
        `Đã cập nhật trạng thái "${actionLabels[action]}" cho ${selectedOrders.length} đơn hàng.`,
      );
      setSelectedOrderKeys([]);
    } finally {
      setIsBulkSubmitting(false);
    }
  };

  const handleApplyBulkMeta = async () => {
    if (!onBulkUpdateOrders || selectedOrders.length === 0) return;
    const meta: {
      note?: string;
      deliveryMethod?: DeliveryMethod;
      paymentMethod?: PaymentMethod;
    } = {};
    if (bulkNoteInput.trim()) meta.note = bulkNoteInput.trim();
    if (bulkDeliveryInput) meta.deliveryMethod = bulkDeliveryInput;
    if (bulkPaymentInput) meta.paymentMethod = bulkPaymentInput;
    if (
      meta.note === undefined &&
      !meta.deliveryMethod &&
      !meta.paymentMethod
    ) {
      setBulkFeedback('Vui lòng nhập ghi chú hoặc chọn hình thức giao/thanh toán để sửa.');
      return;
    }
    setIsBulkSubmitting(true);
    setBulkFeedback(null);
    try {
      const res = await onBulkUpdateOrders(selectedOrders, 'edit_meta', meta);
      if (!res.ok) {
        setBulkFeedback(res.errorMessage ?? 'Không thể sửa hàng loạt thông tin đơn.');
        return;
      }
      setBulkFeedback(`Đã cập nhật thông tin cho ${selectedOrders.length} đơn hàng.`);
      setIsBulkMetaOpen(false);
      setBulkNoteInput('');
      setBulkDeliveryInput('');
      setBulkPaymentInput('');
      setSelectedOrderKeys([]);
    } finally {
      setIsBulkSubmitting(false);
    }
  };

  const handleConfirmBulkDeleteOrders = async () => {
    if (!onBulkDeleteOrders || selectedOrders.length === 0) return;
    setIsBulkSubmitting(true);
    setBulkFeedback(null);
    try {
      const res = await onBulkDeleteOrders(selectedOrders);
      setConfirmBulkDelete(false);
      if (!res.ok) {
        setBulkFeedback(res.errorMessage ?? 'Không thể xóa hàng loạt đơn hàng.');
        return;
      }
      setBulkFeedback(
        `Đã xóa ${res.deletedCount} đơn hàng và tự động hoàn tác tồn kho (${res.adjustedProductCount} sản phẩm).`,
      );
      setSelectedOrderKeys([]);
    } finally {
      setIsBulkSubmitting(false);
    }
  };

  const handleOpenOrderInPos = (order: OrderRecord) => {
    onOpenOrderInPos?.(order);
  };

  const handleRestoreDeletedOrder = async (entry: DeletedOrderRecord) => {
    if (!onRestoreDeletedOrder || restoringDeletedOrderId || permanentlyDeletingOrderId) return;
    setRestoringDeletedOrderId(entry.id);
    setBulkFeedback(null);
    try {
      const res = await onRestoreDeletedOrder(entry);
      if (!res.ok) {
        setBulkFeedback(
          res.errorMessage ?? `Không thể khôi phục đơn ${entry.orderCode}.`,
        );
        return;
      }
      setBulkFeedback(
        `Đã khôi phục đơn ${res.restoredOrder?.orderCode ?? entry.orderCode} về danh sách đang hoạt động (trạng thái: chưa xác nhận, chưa giao hàng, chưa thanh toán).`,
      );
    } finally {
      setRestoringDeletedOrderId(null);
    }
  };

  const handleConfirmPermanentDeleteDeletedOrder = async () => {
    if (
      !onPermanentDeleteDeletedOrder ||
      !canPermanentlyDeleteDeleted ||
      !pendingPermanentDeleteEntry ||
      permanentlyDeletingOrderId ||
      restoringDeletedOrderId
    ) {
      return;
    }
    const target = pendingPermanentDeleteEntry;
    setPermanentDeleteError(null);
    setPermanentlyDeletingOrderId(target.id);
    try {
      const res = await onPermanentDeleteDeletedOrder(target);
      if (!res.ok) {
        setPermanentDeleteError(
          res.errorMessage ??
            `Không thể xóa vĩnh viễn đơn ${target.orderCode}.`,
        );
        return;
      }
      setPendingPermanentDeleteEntry(null);
      setBulkFeedback(
        `Đã xóa vĩnh viễn bản lưu đơn đã xóa ${target.orderCode}.`,
      );
      onRefresh();
    } finally {
      setPermanentlyDeletingOrderId(null);
    }
  };

  const handleConfirmMergeUnpaidOrders = async () => {
    if (
      !onMergeCustomerUnpaidOrders ||
      !pendingMergeContext ||
      pendingMergeContext.unpaidOrders.length < 2 ||
      isMergingUnpaid
    ) {
      return;
    }
    setMergeError(null);
    setIsMergingUnpaid(true);
    try {
      const res = await onMergeCustomerUnpaidOrders(
        pendingMergeContext.customer,
        pendingMergeContext.unpaidOrders,
      );
      if (!res.ok) {
        setMergeError(
          res.errorMessage ?? 'Không thể gộp các đơn chưa thanh toán.',
        );
        return;
      }
      const mergedCount =
        res.deletedCount ?? pendingMergeContext.unpaidOrders.length;
      const customerLabel =
        pendingMergeContext.customer.fullName ||
        pendingMergeContext.customer.phone ||
        'khách hàng';
      setPendingMergeContext(null);
      setBulkFeedback(
        `Đã gộp ${mergedCount} đơn chưa thanh toán của ${customerLabel} thành đơn ${res.mergedOrder?.orderCode ?? ''} (Ghi chú: Đơn gộp).`,
      );
      onRefresh();
    } finally {
      setIsMergingUnpaid(false);
    }
  };

  return (
    <div id="orders-management" className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg md:text-2xl font-bold tracking-tight text-slate-900">
            {showRevenueChart
              ? 'Danh sách đơn & doanh thu'
              : 'Danh sách đơn hàng'}
          </h2>
          <p className="hidden md:block mt-0.5 text-sm text-slate-600">
            Theo dõi xác nhận, giao hàng, thanh toán và bấm vào chi tiết mặt hàng để mở đơn sang tab bán hàng.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenPos && (
            <button
              type="button"
              onClick={onOpenPos}
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Bán hàng nhiều đơn</span>
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading || isLoadingDeletedOrders}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw
              className={`w-4 h-4 shrink-0 ${
                isLoading || isLoadingDeletedOrders ? 'animate-spin' : ''
              }`}
              aria-hidden="true"
            />
            <span>
              {isLoading || isLoadingDeletedOrders
                ? 'Đang tải...'
                : 'Làm mới đơn hàng'}
            </span>
          </button>
        </div>
      </div>

      <>
        <div
          className={`grid grid-cols-2 ${
            showRevenueKpi ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
          } gap-3 sm:gap-4`}
        >
            <div className="p-4 bg-white border border-slate-200 rounded-xl">
              <p className="text-xs font-medium text-slate-500">Tổng số đơn</p>
              <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
                {formatVnNumber(stats.totalOrders, { maximumFractionDigits: 0 })}
              </p>
            </div>
            <div className="p-4 bg-white border border-slate-200 rounded-xl">
              <p className="text-xs font-medium text-slate-500">Chưa xác nhận</p>
              <p className="mt-1 font-display text-2xl font-bold text-amber-700 tabular-nums">
                {formatVnNumber(stats.unconfirmedCount, { maximumFractionDigits: 0 })}
              </p>
            </div>
            <div className="p-4 bg-white border border-slate-200 rounded-xl">
              <p className="text-xs font-medium text-slate-500">Chưa thanh toán</p>
              <p className="mt-1 font-display text-2xl font-bold text-rose-700 tabular-nums">
                {formatVnNumber(stats.unpaidCount, { maximumFractionDigits: 0 })}
              </p>
            </div>
            {showRevenueKpi && (
              <div className="p-4 bg-white border border-slate-200 rounded-xl">
                <p className="text-xs font-medium text-slate-500">Tổng giá trị đơn</p>
                <p className="mt-1 font-display text-xl sm:text-2xl font-bold text-blue-700 tabular-nums">
                  {formatVnd(stats.totalRevenue)}
                </p>
              </div>
            )}
          </div>

          {notice && (
            <div
              role="status"
              className="px-4 py-3 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg"
            >
              {notice}
            </div>
          )}

          {activeCustomerFilterLabel && (
            <div
              role="status"
              className="px-4 py-2.5 text-xs sm:text-sm text-blue-950 bg-blue-50 border border-blue-200 rounded-lg flex flex-wrap items-center justify-between gap-2"
            >
              <span>
                Đang lọc lịch sử mua hàng của khách:{' '}
                <strong>{activeCustomerFilterLabel}</strong>
              </span>
              <button
                type="button"
                onClick={handleResetOrderFilters}
                className="px-2.5 py-1 text-xs font-semibold text-blue-800 bg-white hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer"
              >
                Bỏ lọc khách hàng
              </button>
            </div>
          )}

          {orderViewMode === 'active' && userRole === 'admin' && (
            <AdminExcelToolbar<OrderRecord>
              entityLabel="đơn hàng"
              onDownloadTemplate={downloadOrderTemplateExcel}
              onExportExcel={() => exportOrdersToExcel(orders)}
              exportCount={orders.length}
              parseImportFile={(data, fileName) =>
                parseOrdersImportWorkbook(data, fileName, products, orders)
              }
              previewColumns={[
                { label: 'Mã đơn' },
                { label: 'Khách hàng' },
                { label: 'Số dòng', align: 'right' },
                { label: 'Tổng tiền', align: 'right' },
              ]}
              getPreviewCells={(row) => [
                row.orderCode,
                `${row.customerName || 'Khách lẻ'}${row.phone ? ` (${row.phone})` : ''}`,
                String(row.items.length),
                formatVnd(row.total),
              ]}
              onCommitImport={async (rows) => {
                let successCount = 0;
                let errorCount = 0;
                const errors: string[] = [];
                for (let idx = 0; idx < rows.length; idx++) {
                  const row = rows[idx];
                  const res = await onCreateOrder(row);
                  if (!res.synced) {
                    errorCount += 1;
                    errors.push(
                      `Dòng ${idx + 1} (${row.orderCode}): ${res.errorMessage || 'Chưa đồng bộ được đơn hàng.'}`,
                    );
                  } else {
                    successCount += 1;
                  }
                }
                if (successCount > 0) {
                  onRefresh();
                }
                return { successCount, errorCount, errors };
              }}
            />
          )}

          <div className="space-y-3">
            <div
              role="tablist"
              aria-label="Chế độ xem danh sách đơn hàng"
              className="inline-flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl"
            >
              <button
                type="button"
                role="tab"
                aria-selected={orderViewMode === 'active'}
                data-testid="orders-view-active-tab"
                onClick={() => {
                  setOrderViewMode('active');
                }}
                className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                  orderViewMode === 'active'
                    ? 'bg-white text-blue-800 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Đơn đang hoạt động ({formatVnNumber(orders.length, { maximumFractionDigits: 0 })})
              </button>
              {canRestoreDeletedOrders && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={orderViewMode === 'deleted'}
                  data-testid="orders-view-deleted-tab"
                  onClick={() => {
                    setOrderViewMode('deleted');
                    setSelectedOrderKeys([]);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                    orderViewMode === 'deleted'
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-rose-700'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Đơn đã xóa ({formatVnNumber(deletedOrders.length, { maximumFractionDigits: 0 })})</span>
                </button>
              )}
            </div>

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative w-full lg:w-96">
                <label htmlFor="orders-search" className="sr-only">
                  Tìm đơn theo mã đơn, số điện thoại, tên hoặc sản phẩm
                </label>
                <Search
                  className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="orders-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm mã đơn, SĐT, địa chỉ, sản phẩm..."
                  className="w-full min-h-[44px] pl-10 pr-10 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Xóa từ khóa tìm đơn"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </div>

              {orderViewMode === 'active' && (
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="filter-confirm-status"
                      className="text-xs font-medium text-slate-600 whitespace-nowrap"
                    >
                      Xác nhận:
                    </label>
                    <select
                      id="filter-confirm-status"
                      value={confirmFilter}
                      onChange={(e) =>
                        setConfirmFilter(e.target.value as ConfirmFilter)
                      }
                      className="min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-2 focus:outline-blue-700 cursor-pointer"
                    >
                      <option value="all">Tất cả</option>
                      <option value="unconfirmed">Chưa xác nhận</option>
                      <option value="confirmed">Đã xác nhận</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="filter-delivery-status"
                      className="text-xs font-medium text-slate-600 whitespace-nowrap"
                    >
                      Giao hàng:
                    </label>
                    <select
                      id="filter-delivery-status"
                      value={deliveryFilter}
                      onChange={(e) =>
                        setDeliveryFilter(e.target.value as DeliveryFilter)
                      }
                      className="min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-2 focus:outline-blue-700 cursor-pointer"
                    >
                      <option value="all">Tất cả</option>
                      <option value="undelivered">Chưa giao</option>
                      <option value="delivered">Đã giao</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="filter-pay-status"
                      className="text-xs font-medium text-slate-600 whitespace-nowrap"
                    >
                      Thanh toán:
                    </label>
                    <select
                      id="filter-pay-status"
                      value={payFilter}
                      onChange={(e) => setPayFilter(e.target.value as PayFilter)}
                      className="min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-2 focus:outline-blue-700 cursor-pointer"
                    >
                      <option value="all">Tất cả</option>
                      <option value="unpaid">Chưa thanh toán</option>
                      <option value="paid_cash">Đã thu tiền mặt</option>
                      <option value="paid_transfer">Đã chuyển khoản</option>
                      <option value="paid">Tất cả đã thanh toán</option>
                    </select>
                  </div>
                </div>
              )}
            </div>

            <div className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-2.5">
              <div className="flex flex-col md:flex-row md:items-end gap-3">
                <div className="flex-1 min-w-0">
                  <label
                    htmlFor="orders-date-from"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Từ thời gian phát sinh
                    {userRole === 'staff' && (
                      <span className="ml-1.5 text-[11px] font-normal text-amber-700">
                        (Nhân viên: tối đa 7 ngày gần nhất)
                      </span>
                    )}
                  </label>
                  <input
                    id="orders-date-from"
                    type="datetime-local"
                    value={dateFrom}
                    min={userRole === 'staff' ? staffMinDateTime : undefined}
                    onChange={(e) => handleDateFromChange(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700"
                  />
                </div>

                <div className="flex-1 min-w-0">
                  <label
                    htmlFor="orders-date-to"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Đến thời gian
                  </label>
                  <input
                    id="orders-date-to"
                    type="datetime-local"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] font-medium text-slate-500 mr-1">
                  Thống kê nhanh:
                </span>
                {visibleQuickPresets.map((preset) => {
                  const isActive = matchedQuickPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`orders-quick-preset-${preset.id}`}
                      aria-pressed={isActive}
                      onClick={() => handleApplyQuickDatePreset(preset.id)}
                      className={`min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                        isActive
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-blue-50 hover:text-blue-800 hover:border-blue-300'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {dateClampNotice && (
              <div
                role="status"
                className="px-3.5 py-2 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg flex items-center justify-between gap-2"
              >
                <span>{dateClampNotice}</span>
                <button
                  type="button"
                  onClick={() => setDateClampNotice(null)}
                  aria-label="Đóng thông báo giới hạn thời gian"
                  className="text-amber-700 hover:text-amber-900 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {(bulkFeedback || (orderViewMode === 'active' && selectedOrders.length > 0)) && (
            <div className="p-3.5 bg-blue-50/80 border border-blue-200 rounded-xl space-y-2.5">
              {bulkFeedback && (
                <div
                  role="status"
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-blue-950 bg-white border border-blue-200 rounded-lg"
                >
                  <span>{bulkFeedback}</span>
                  <button
                    type="button"
                    onClick={() => setBulkFeedback(null)}
                    aria-label="Đóng thông báo thao tác"
                    className="p-0.5 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {orderViewMode === 'active' && selectedOrders.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-blue-950">
                    Đã chọn <strong>{selectedOrders.length}</strong> đơn hàng
                  </span>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {onBulkUpdateOrders && (
                      <>
                        {canRoleRunBulkOrderAction(userRole, 'confirm') && (
                          <button
                            type="button"
                            disabled={isBulkSubmitting}
                            onClick={() => void handleRunBulkOrderAction('confirm')}
                            className="px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            Xác nhận
                          </button>
                        )}
                        {canRoleRunBulkOrderAction(userRole, 'deliver') && (
                          <button
                            type="button"
                            disabled={isBulkSubmitting}
                            onClick={() => void handleRunBulkOrderAction('deliver')}
                            className="px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            Đã giao
                          </button>
                        )}
                        {canRoleRunBulkOrderAction(userRole, 'pay_cash') && (
                          <button
                            type="button"
                            disabled={isBulkSubmitting}
                            onClick={() => void handleRunBulkOrderAction('pay_cash')}
                            className="px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            Đã thu tiền mặt
                          </button>
                        )}
                        {canRoleRunBulkOrderAction(userRole, 'pay_transfer') && (
                          <button
                            type="button"
                            disabled={isBulkSubmitting}
                            onClick={() => void handleRunBulkOrderAction('pay_transfer')}
                            className="px-2.5 py-1.5 text-xs font-semibold text-blue-800 bg-white hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            Đã chuyển khoản
                          </button>
                        )}
                        {canRoleRunBulkOrderAction(userRole, 'unpay') && (
                          <button
                            type="button"
                            disabled={isBulkSubmitting}
                            onClick={() => void handleRunBulkOrderAction('unpay')}
                            className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            Chưa thanh toán
                          </button>
                        )}
                        {canRoleRunBulkOrderAction(userRole, 'cancel') && (
                          <button
                            type="button"
                            disabled={isBulkSubmitting}
                            onClick={() => void handleRunBulkOrderAction('cancel')}
                            className="px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            Hủy đơn
                          </button>
                        )}
                        {canRoleRunBulkOrderAction(userRole, 'reopen') && (
                          <button
                            type="button"
                            disabled={isBulkSubmitting}
                            onClick={() => void handleRunBulkOrderAction('reopen')}
                            className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            Mở lại
                          </button>
                        )}
                        {canRoleRunBulkOrderAction(userRole, 'edit_meta') && (
                          <button
                            type="button"
                            disabled={isBulkSubmitting}
                            onClick={() => setIsBulkMetaOpen((prev) => !prev)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            <Pencil className="w-3 h-3" aria-hidden="true" />
                            <span>Sửa thông tin</span>
                          </button>
                        )}
                      </>
                    )}

                    {canDeleteOrders && onBulkDeleteOrders && (
                      confirmBulkDelete ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBulkSubmitting}
                            onClick={() => void handleConfirmBulkDeleteOrders()}
                            className="px-2.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            {isBulkSubmitting
                              ? 'Đang xóa...'
                              : 'Xác nhận xóa & hoàn tồn kho'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmBulkDelete(false)}
                            className="px-2 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBulkSubmitting}
                          onClick={() => setConfirmBulkDelete(true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Xóa hàng loạt</span>
                        </button>
                      )
                    )}

                    <button
                      type="button"
                      onClick={() => setSelectedOrderKeys([])}
                      className="px-2 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Bỏ chọn
                    </button>
                  </div>
                </div>
              )}

              {orderViewMode === 'active' && isBulkMetaOpen && selectedOrders.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-blue-200 items-end">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Ghi chú mới (tùy chọn)
                    </label>
                    <input
                      type="text"
                      value={bulkNoteInput}
                      onChange={(e) => setBulkNoteInput(e.target.value)}
                      placeholder="Giữ nguyên nếu để trống"
                      className="w-full min-h-[36px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Hình thức giao
                    </label>
                    <select
                      value={bulkDeliveryInput}
                      onChange={(e) =>
                        setBulkDeliveryInput(e.target.value as '' | DeliveryMethod)
                      }
                      className="w-full min-h-[36px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="">-- Giữ nguyên --</option>
                      <option value="delivery">Giao tận nơi</option>
                      <option value="pickup">Nhận tại CT2.1111</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Phương thức thanh toán
                    </label>
                    <select
                      value={bulkPaymentInput}
                      onChange={(e) =>
                        setBulkPaymentInput(e.target.value as '' | PaymentMethod)
                      }
                      className="w-full min-h-[36px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="">-- Giữ nguyên --</option>
                      <option value="cash">Tiền mặt</option>
                      <option value="transfer">Chuyển khoản</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isBulkSubmitting}
                      onClick={() => void handleApplyBulkMeta()}
                      className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      Áp dụng
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsBulkMetaOpen(false)}
                      className="min-h-[36px] px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                    >
                      Đóng
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {canRestoreDeletedOrders && orderViewMode === 'deleted' ? (
            <div className="bg-white border border-rose-200 rounded-xl overflow-hidden shadow-xs">
              {filteredDeletedOrders.length === 0 ? (
                <div className="py-14 px-6 text-center">
                  <p className="font-display text-base font-semibold text-slate-900">
                    {deletedOrders.length === 0
                      ? 'Chưa có đơn hàng đã xóa nào được lưu'
                      : 'Không có đơn đã xóa nào khớp bộ lọc'}
                  </p>
                  <p className="mt-1.5 text-sm text-slate-500">
                    {deletedOrders.length === 0
                      ? 'Khi quản trị viên xóa đơn hàng, bản sao lưu lịch sử xóa sẽ hiển thị tại đây để tra cứu và khôi phục nhanh.'
                      : 'Thử xóa từ khóa hoặc đổi khoảng thời gian để tìm lại đơn đã xóa.'}
                  </p>
                  {deletedOrders.length > 0 && (
                    <button
                      type="button"
                      onClick={handleResetOrderFilters}
                      className="mt-5 min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                    >
                      Đặt lại bộ lọc
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table
                    data-testid="deleted-orders-table"
                    className="w-full min-w-[880px] text-left border-collapse"
                  >
                    <thead>
                      <tr className="bg-rose-50/70 border-b border-rose-200 text-xs font-semibold text-slate-700">
                        <th className="py-3.5 px-4">Mã đơn / Thời gian / Tổng tiền</th>
                        <th className="py-3.5 px-4">Khách hàng &amp; Địa chỉ</th>
                        <th className="py-3.5 px-4">Chi tiết mặt hàng</th>
                        <th className="py-3.5 px-4">Thông tin xóa</th>
                        <th className="py-3.5 px-4 text-right whitespace-nowrap">
                          Thao tác
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {filteredDeletedOrders.map((entry) => {
                        const visibleItems = entry.items.slice(0, 3);
                        const hiddenItemCount = Math.max(0, entry.items.length - 3);
                        const isRestoring = restoringDeletedOrderId === entry.id;
                        const isPermanentlyDeleting = permanentlyDeletingOrderId === entry.id;
                        const isRowActionBusy =
                          Boolean(restoringDeletedOrderId) ||
                          Boolean(permanentlyDeletingOrderId);
                        const createdDisplay =
                          formatDisplayDateTime(
                            entry.originalCreatedAtIso,
                            entry.originalCreatedAt,
                          ) || '—';
                        const deletedDisplay =
                          formatDisplayDateTime(
                            entry.deletedAtIso,
                            entry.deletedAt,
                          ) || '—';

                        return (
                          <tr
                            key={entry.id}
                            className="align-top bg-rose-50/15 hover:bg-rose-50/40 transition-colors"
                          >
                            <td className="py-4 px-4 whitespace-nowrap min-w-[205px]">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="font-mono font-semibold text-slate-900">
                                  {entry.orderCode}
                                </p>
                                <span className="inline-block px-1.5 py-0.5 text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200 rounded">
                                  Đã xóa
                                </span>
                                {entry.orderType === 'wholesale' && (
                                  <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                                    Bán buôn
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-slate-600 tabular-nums">
                                Tạo đơn: {createdDisplay}
                              </p>
                              <p className="mt-0.5 text-xs font-medium text-rose-700 tabular-nums">
                                Xóa lúc: {deletedDisplay}
                              </p>
                              <p className="mt-2 pt-1.5 border-t border-slate-200/70 text-sm font-bold text-slate-900 tabular-nums">
                                Tổng: {formatVnd(entry.total)}
                              </p>
                            </td>

                            <td className="py-4 px-4 max-w-[230px]">
                              <p className="font-semibold text-slate-900">
                                {entry.customerName || 'Khách lẻ'}
                              </p>
                              {entry.phone && (
                                <p className="mt-0.5 font-mono text-xs text-slate-700">
                                  {entry.phone}
                                </p>
                              )}
                              {entry.address && (
                                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                                  <span className="font-medium text-slate-700">
                                    {entry.deliveryMethod === 'pickup'
                                      ? 'Nhận tại CT2.1111'
                                      : 'Giao tận nơi'}
                                    :
                                  </span>{' '}
                                  {entry.address}
                                </p>
                              )}
                              {entry.note && (
                                <p className="mt-1 text-xs text-slate-500 italic">
                                  Ghi chú: {entry.note}
                                </p>
                              )}
                            </td>

                            <td className="py-4 px-4 max-w-[270px]">
                              {entry.items.length === 0 ? (
                                <span className="text-xs text-slate-400">
                                  Chưa có chi tiết mặt hàng
                                </span>
                              ) : (
                                <>
                                  <ul className="space-y-1 text-xs text-slate-700">
                                    {visibleItems.map((item, idx) => (
                                      <li
                                        key={`${item.productId}-${item.variant}-${idx}`}
                                        className="flex items-start justify-between gap-2"
                                      >
                                        <span className="leading-snug">
                                          {item.name}
                                          {item.variant &&
                                          item.variant !== 'Tiêu chuẩn'
                                            ? ` (${item.variant})`
                                            : ''}
                                        </span>
                                        <span className="font-mono text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
                                          x{formatVnNumber(item.quantity, { maximumFractionDigits: 2 })}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                  {hiddenItemCount > 0 && (
                                    <p className="mt-1 text-[11px] font-medium text-slate-500">
                                      + {hiddenItemCount} mặt hàng khác...
                                    </p>
                                  )}
                                </>
                              )}
                            </td>

                            <td className="py-4 px-4 text-xs text-slate-700 space-y-1 max-w-[210px]">
                              <p className="truncate" title={entry.deletedByEmail}>
                                <span className="text-slate-500">Người xóa:</span>{' '}
                                <span className="font-medium text-slate-900">
                                  {entry.deletedByEmail || 'Quản trị viên'}
                                </span>
                              </p>
                              <p
                                className={
                                  entry.stockRestored
                                    ? 'text-emerald-700 font-medium'
                                    : 'text-slate-500'
                                }
                              >
                                {entry.stockRestored
                                  ? 'Đã hoàn lại tồn kho khi xóa'
                                  : 'Không phát sinh hoàn tồn kho'}
                              </p>
                              {entry.deletedVouchersCount > 0 && (
                                <p className="text-slate-600">
                                  Đã hủy {entry.deletedVouchersCount} phiếu thu/chi gắn đơn
                                </p>
                              )}
                            </td>

                            <td className="py-4 px-4 whitespace-nowrap text-right">
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                {onRestoreDeletedOrder && (
                                  <button
                                    type="button"
                                    disabled={isRowActionBusy}
                                    onClick={() =>
                                      void handleRestoreDeletedOrder(entry)
                                    }
                                    data-testid={`restore-deleted-order-${entry.orderCode}`}
                                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    <RotateCcw
                                      className={`w-3.5 h-3.5 shrink-0 ${
                                        isRestoring ? 'animate-spin' : ''
                                      }`}
                                      aria-hidden="true"
                                    />
                                    <span>
                                      {isRestoring ? 'Đang khôi phục...' : 'Khôi phục'}
                                    </span>
                                  </button>
                                )}
                                {canPermanentlyDeleteDeleted && (
                                  <button
                                    type="button"
                                    disabled={isRowActionBusy}
                                    onClick={() => {
                                      setPermanentDeleteError(null);
                                      setPendingPermanentDeleteEntry(entry);
                                    }}
                                    data-testid={`permanent-delete-deleted-order-${entry.orderCode}`}
                                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-semibold text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    <Trash2
                                      className="w-3.5 h-3.5 shrink-0"
                                      aria-hidden="true"
                                    />
                                    <span>
                                      {isPermanentlyDeleting
                                        ? 'Đang xóa...'
                                        : 'Xóa vĩnh viễn'}
                                    </span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            {filteredOrders.length === 0 ? (
              <div className="py-14 px-6 text-center">
                <p className="font-display text-base font-semibold text-slate-900">
                  {orders.length === 0
                    ? 'Chưa có đơn hàng nào được ghi nhận'
                    : 'Không có đơn hàng nào khớp bộ lọc'}
                </p>
                <p className="mt-1.5 text-sm text-slate-500">
                  {orders.length === 0
                    ? 'Khi khách xác nhận đặt hàng trong giỏ hàng, thông tin đơn sẽ hiển thị tại bảng này.'
                    : 'Thử xóa từ khóa hoặc đổi khoảng thời gian / trạng thái để xem lại đơn.'}
                </p>
                {orders.length === 0 ? (
                  <button
                    type="button"
                    onClick={onBackToShop}
                    className="mt-5 min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                  >
                    Về trang chọn sản phẩm
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleResetOrderFilters}
                    className="mt-5 min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                  >
                    Đặt lại bộ lọc đơn hàng
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table
                  data-testid="orders-table"
                  className="w-full min-w-[880px] text-left border-collapse"
                >
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3.5 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={handleToggleSelectAllVisible}
                          aria-label="Chọn tất cả đơn hàng đang hiển thị"
                          className="w-4 h-4 accent-blue-700 cursor-pointer"
                        />
                      </th>
                      <SortableTableHeader
                        columnKey="orderCode"
                        label="Mã đơn / Thời gian / Tổng tiền / Công nợ"
                        sortRules={sortRules}
                        onToggleSort={handleToggleSort}
                      />
                      <SortableTableHeader
                        columnKey="customerName"
                        label="Khách hàng & Địa chỉ"
                        sortRules={sortRules}
                        onToggleSort={handleToggleSort}
                      />
                      <th className="py-3.5 px-4">Chi tiết mặt hàng</th>
                      <SortableTableHeader
                        columnKey="status"
                        label="Tình trạng"
                        sortRules={sortRules}
                        onToggleSort={handleToggleSort}
                        className="whitespace-nowrap"
                      />
                      <th className="py-3.5 px-4 text-right whitespace-nowrap">
                        Người thao tác / In đơn
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {sortedOrders.map((order) => {
                      const orderKey = getOrderKey(order);
                      const isSelected = selectedKeySet.has(orderKey);
                      const isStorefront = isStorefrontSelfOrder(order);
                      const isUrgentStorefront =
                        isStorefront &&
                        !order.isConfirmed &&
                        order.status !== 'cancelled';
                      const paidAmount = getOrderPaidAmount(order);
                      const remainingDebt = getOrderRemainingDebt(order);
                      const countsTowardDebt = doesOrderCountTowardDebt(order);
                      const visibleItems = order.items.slice(0, 3);
                      const hiddenItemCount = Math.max(0, order.items.length - 3);
                      const hasActors = Boolean(
                        order.confirmedByEmail ||
                          order.deliveredByEmail ||
                          order.paidByEmail,
                      );

                      return (
                      <tr
                        key={orderKey}
                        data-storefront-order={isStorefront ? 'true' : 'false'}
                        className={`align-top transition-colors ${
                          isUrgentStorefront
                            ? 'border-l-4 border-l-orange-500 bg-orange-50/75 hover:bg-orange-100/60'
                            : isStorefront
                              ? 'border-l-4 border-l-orange-300 bg-orange-50/25 hover:bg-orange-50/60'
                              : isSelected
                                ? 'bg-blue-50/40 hover:bg-slate-50/70'
                                : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td
                          className="py-4 px-3 w-10 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleToggleSelectOrder(orderKey)}
                            aria-label={`Chọn đơn ${order.orderCode}`}
                            className="w-4 h-4 accent-blue-700 cursor-pointer"
                          />
                        </td>

                        <td className="py-4 px-4 whitespace-nowrap min-w-[185px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-mono font-semibold text-slate-900">
                              {order.orderCode}
                            </p>
                            {isStorefront && (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded shadow-xs ${
                                  isUrgentStorefront
                                    ? 'bg-orange-600 text-white'
                                    : 'bg-orange-100 text-orange-900 border border-orange-300'
                                }`}
                              >
                                <ShoppingBag className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>
                                  {isUrgentStorefront
                                    ? 'Khách tự đặt · Mới'
                                    : 'Khách tự đặt'}
                                </span>
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1 mt-1">
                            {order.status === 'cancelled' && (
                              <span className="inline-block px-2 py-0.5 text-[10px] font-semibold bg-rose-50 text-rose-800 border border-rose-200 rounded">
                                Đã hủy
                              </span>
                            )}
                            {order.orderType === 'wholesale' && (
                              <span className="inline-block px-2 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                                Bán buôn · {order.priceTierName || 'Giá sỉ'}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-slate-500 tabular-nums">
                            {formatDisplayDateTime(order.createdAtIso, order.createdAt) ||
                              'Vừa đặt'}
                          </p>
                          <div className="mt-2 pt-1.5 border-t border-slate-200/70 space-y-0.5">
                            <p className="text-sm font-bold text-slate-900 tabular-nums">
                              Tổng: {formatVnd(order.total)}
                            </p>
                            {(order.discountAmount ?? 0) > 0 && (
                              <p className="text-[11px] text-emerald-700 tabular-nums">
                                Giảm: -{formatVnd(order.discountAmount ?? 0)}
                              </p>
                            )}
                            {(order.extraFeeTotal ?? 0) > 0 && (
                              <p className="text-[11px] text-amber-700 tabular-nums">
                                Phụ phí: +{formatVnd(order.extraFeeTotal ?? 0)}
                              </p>
                            )}
                            {order.status === 'cancelled' ? (
                              <p className="text-[11px] text-slate-400">
                                Công nợ: 0đ (Đã hủy)
                              </p>
                            ) : order.isPaid ? (
                              <p className="text-[11px] font-medium text-emerald-700">
                                Công nợ: 0đ
                              </p>
                            ) : !countsTowardDebt ? (
                              <p className="text-[11px] text-slate-500">
                                Công nợ: Chưa tính (đã đặt)
                              </p>
                            ) : paidAmount > 0 ? (
                              <p className="text-[11px] font-semibold text-rose-700 tabular-nums">
                                Đã trả {formatVnd(paidAmount)} · Nợ{' '}
                                {formatVnd(remainingDebt)}
                              </p>
                            ) : (
                              <p className="text-[11px] font-semibold text-rose-700 tabular-nums">
                                Công nợ: {formatVnd(remainingDebt)}
                              </p>
                            )}
                          </div>
                        </td>

                        <td className="py-4 px-4 max-w-[230px]">
                          <button
                            type="button"
                            onClick={() => handleInspectOrderCustomer(order)}
                            title={
                              onEditOrderCustomer
                                ? 'Mở cập nhật thông tin khách hàng'
                                : 'Xem lịch sử mua hàng của khách hàng này'
                            }
                            className="font-semibold text-blue-800 hover:text-blue-900 hover:underline text-left cursor-pointer"
                          >
                            {order.customerName || 'Khách lẻ'}
                          </button>
                          <p className="mt-0.5 font-mono text-xs text-slate-700">
                            {order.phone}
                          </p>
                          <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                            <span className="font-medium text-slate-700">
                              {order.deliveryMethod === 'pickup'
                                ? 'Nhận tại CT2.1111'
                                : 'Giao tận nơi'}
                              :
                            </span>{' '}
                            {order.address}
                          </p>
                          {order.note && (
                            <p className="mt-1 text-xs text-slate-500 italic">
                              Ghi chú: {order.note}
                            </p>
                          )}
                        </td>

                        <td className="py-3 px-3 max-w-[270px]">
                          <button
                            type="button"
                            data-testid="order-items-to-pos"
                            onClick={() => handleOpenOrderInPos(order)}
                            title="Mở đơn hàng để xử lý"
                            aria-label={`Chuyển đơn ${order.orderCode} sang tab bán hàng để xử lý`}
                            className="group w-full text-left p-2 rounded-lg border border-transparent hover:border-blue-200 hover:bg-blue-50/70 transition-colors cursor-pointer"
                          >
                            {order.items.length === 0 ? (
                              <span className="text-xs text-slate-400">
                                Chưa có chi tiết mặt hàng
                              </span>
                            ) : (
                              <>
                                <ul className="space-y-1 text-xs text-slate-700">
                                  {visibleItems.map((item, idx) => (
                                    <li
                                      key={`${item.productId}-${item.variant}-${idx}`}
                                      className="flex items-start justify-between gap-2"
                                    >
                                      <span className="leading-snug group-hover:text-blue-900">
                                        {item.name}
                                        {item.variant &&
                                        item.variant !== 'Tiêu chuẩn'
                                          ? ` (${item.variant})`
                                          : ''}
                                      </span>
                                      <span className="font-mono text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
                                          x{formatVnNumber(item.quantity, { maximumFractionDigits: 2 })}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                                {hiddenItemCount > 0 && (
                                  <p className="mt-1 text-[11px] font-medium text-slate-500">
                                    + {hiddenItemCount} mặt hàng khác...
                                  </p>
                                )}
                              </>
                            )}
                            <span className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 opacity-80 group-hover:opacity-100">
                              <span>Xử lý ở tab bán hàng</span>
                              <ArrowRight className="w-3 h-3" aria-hidden="true" />
                            </span>
                          </button>
                        </td>

                        <td className="py-4 px-4 whitespace-nowrap">
                          {(() => {
                            const rowLockReason = getOrderPermissionLockReason(
                              userRole,
                              order,
                            );
                            const paidLockReason =
                              rowLockReason ??
                              (userRole === 'staff' && order.isPaid
                                ? 'Nhân viên không có quyền hủy trạng thái đã thanh toán.'
                                : null);

                            return (
                              <div className="flex flex-col items-start gap-1.5">
                                <button
                                  type="button"
                                  disabled={Boolean(rowLockReason)}
                                  onClick={() => onToggleConfirm(order)}
                                  aria-pressed={order.isConfirmed}
                                  title={rowLockReason ?? undefined}
                                  className={`inline-flex items-center gap-1.5 w-full max-w-[165px] min-h-[34px] px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                                    rowLockReason
                                      ? 'opacity-65 cursor-not-allowed'
                                      : 'cursor-pointer'
                                  } ${
                                    order.isConfirmed
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                      : isUrgentStorefront
                                        ? 'bg-orange-600 text-white border-orange-600 hover:bg-orange-700'
                                        : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                                  }`}
                                >
                                  {order.isConfirmed ? (
                                    <>
                                      <CheckCircle2
                                        className="w-3.5 h-3.5 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span>Đã xác nhận</span>
                                    </>
                                  ) : (
                                    <>
                                      <Clock
                                        className="w-3.5 h-3.5 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span>Chưa xác nhận</span>
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  disabled={Boolean(rowLockReason)}
                                  onClick={() => onToggleDelivered(order)}
                                  aria-pressed={order.isDelivered}
                                  title={rowLockReason ?? undefined}
                                  className={`inline-flex items-center gap-1.5 w-full max-w-[165px] min-h-[34px] px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                                    rowLockReason
                                      ? 'opacity-65 cursor-not-allowed'
                                      : 'cursor-pointer'
                                  } ${
                                    order.isDelivered
                                      ? 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100'
                                      : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                                  }`}
                                >
                                  <Truck
                                    className="w-3.5 h-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {order.isDelivered ? 'Đã giao' : 'Chưa giao'}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={Boolean(paidLockReason)}
                                  onClick={() => onTogglePaid(order)}
                                  aria-pressed={order.isPaid}
                                  title={
                                    paidLockReason ??
                                    (order.isPaid
                                      ? 'Bấm để hủy thanh toán (cộng lại vào công nợ khách)'
                                      : 'Bấm để xác nhận đã thanh toán')
                                  }
                                  className={`inline-flex items-center gap-1.5 w-full max-w-[165px] min-h-[34px] px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                                    paidLockReason
                                      ? 'opacity-65 cursor-not-allowed'
                                      : 'cursor-pointer'
                                  } ${
                                    order.isPaid
                                      ? isCashPaymentMethod(order.paymentMethod)
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                        : 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                                      : 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                                  }`}
                                >
                                  <Wallet
                                    className="w-3.5 h-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {order.isPaid
                                      ? isCashPaymentMethod(order.paymentMethod)
                                        ? 'Đã thu tiền mặt'
                                        : 'Đã chuyển khoản'
                                      : 'Chưa thanh toán'}
                                  </span>
                                </button>

                                {rowLockReason && (
                                  <span className="text-[11px] font-medium text-amber-800">
                                    Đã khóa chỉnh sửa
                                  </span>
                                )}

                                {!order.isPaid && (
                                  <span className="text-[11px] text-slate-500">
                                    {getPaymentMethodLabel(order.paymentMethod)}
                                  </span>
                                )}
                                {!order.isPaid &&
                                  !rowLockReason &&
                                  countsTowardDebt &&
                                  remainingDebt > 0 &&
                                  onOpenCashVoucher && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onOpenCashVoucher({
                                          voucherType: 'receipt',
                                          category: 'sales_income',
                                          orderId: order.id ?? null,
                                          customerId: order.customerId ?? null,
                                          relatedCode: order.orderCode,
                                          counterpartyName:
                                            order.customerName || order.phone,
                                          amount: remainingDebt,
                                          note: `Thu tiền đơn ${order.orderCode}`,
                                        })
                                      }
                                      className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 cursor-pointer"
                                    >
                                      + Lập phiếu thu
                                    </button>
                                  )}
                              </div>
                            );
                          })()}
                        </td>

                        <td className="py-4 px-4 whitespace-nowrap text-right">
                          <div className="flex flex-col items-end gap-2">
                            {hasActors ? (
                              <div className="space-y-0.5 text-[11px] text-slate-600 text-right max-w-[180px]">
                                {order.confirmedByEmail && (
                                  <p
                                    title={`Xác nhận bởi: ${order.confirmedByEmail}`}
                                    className="truncate"
                                  >
                                    <span className="text-slate-400">XN:</span>{' '}
                                    {order.confirmedByEmail}
                                  </p>
                                )}
                                {order.deliveredByEmail && (
                                  <p
                                    title={`Giao hàng bởi: ${order.deliveredByEmail}`}
                                    className="truncate"
                                  >
                                    <span className="text-slate-400">Giao:</span>{' '}
                                    {order.deliveredByEmail}
                                  </p>
                                )}
                                {order.paidByEmail && (
                                  <p
                                    title={`Thu tiền bởi: ${order.paidByEmail}`}
                                    className="truncate"
                                  >
                                    <span className="text-slate-400">Thu:</span>{' '}
                                    {order.paidByEmail}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                Chưa có người thao tác
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                void executeSmartOrderPrint(
                                  order,
                                  shopSettings,
                                  resolveOrderDocumentMode(order.isDelivered),
                                  { forcePrint: true },
                                ).then((res) => {
                                  if (!res.ok || res.channel !== 'browser') {
                                    setBulkFeedback(res.message);
                                  }
                                });
                              }}
                              title="In hóa đơn bán hàng"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>In đơn hàng</span>
                            </button>

                            {(() => {
                              const rowKey = order.id ?? order.orderCode;
                              const mergeInfo =
                                canMergeUnpaidOrders && order.status !== 'cancelled'
                                  ? unpaidMergeLookup.get(rowKey)
                                  : undefined;
                              if (!mergeInfo) return null;
                              return (
                                <button
                                  type="button"
                                  data-testid={`merge-unpaid-orders-${rowKey}`}
                                  onClick={() => {
                                    setMergeError(null);
                                    setPendingMergeContext(mergeInfo);
                                  }}
                                  title={`Gộp ${mergeInfo.unpaidOrders.length} đơn chưa thanh toán`}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-md cursor-pointer"
                                >
                                  <GitMerge
                                    className="w-3.5 h-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>Gộp đơn chưa thanh toán</span>
                                </button>
                              );
                            })()}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            </div>
          )}

          {orderViewMode === 'active' && showRevenueChart && (
            <RevenueChartCard
              orders={orders}
              userRole={userRole}
              products={products}
              categories={categories}
            />
          )}
        </>

        {pendingMergeContext && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="orders-merge-unpaid-title"
            data-testid="orders-merge-unpaid-dialog"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          >
            <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitMerge className="w-5 h-5 text-amber-700 shrink-0" aria-hidden="true" />
                  <h3
                    id="orders-merge-unpaid-title"
                    className="font-display text-base sm:text-lg font-bold text-slate-900"
                  >
                    Gộp đơn chưa thanh toán
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={isMergingUnpaid}
                  onClick={() => {
                    setPendingMergeContext(null);
                    setMergeError(null);
                  }}
                  aria-label="Đóng hộp thoại gộp đơn"
                  className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3 text-xs sm:text-sm text-slate-700">
                <p>
                  Khách hàng{' '}
                  <strong className="text-slate-900">
                    {pendingMergeContext.customer.fullName ||
                      pendingMergeContext.customer.phone ||
                      'Khách hàng'}
                  </strong>
                  {pendingMergeContext.customer.phone
                    ? ` (${pendingMergeContext.customer.phone})`
                    : ''}{' '}
                  hiện có{' '}
                  <strong className="text-amber-900">
                    {pendingMergeContext.unpaidOrders.length} đơn chưa thanh toán
                  </strong>
                  . Xác nhận gộp thành 1 đơn tổng?
                </p>

                <div className="max-h-52 overflow-y-auto divide-y divide-slate-200 border border-slate-200 rounded-lg bg-slate-50/60 text-xs">
                  {pendingMergeContext.unpaidOrders.map((item) => (
                    <div
                      key={item.id ?? item.orderCode}
                      className="px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-slate-900">
                          {item.orderCode}
                        </span>
                        <span className="text-slate-500 ml-2">
                          {item.createdAt}
                        </span>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <span className="font-semibold text-slate-900">
                          {formatVnd(item.total)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 space-y-1">
                  <div className="flex items-center justify-between">
                    <span>Tổng giá trị các đơn:</span>
                    <strong className="tabular-nums">
                      {formatVnd(
                        pendingMergeContext.unpaidOrders.reduce(
                          (sum, item) => sum + item.total,
                          0,
                        ),
                      )}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Công nợ đang tính:</span>
                    <strong className="tabular-nums text-rose-800">
                      {formatVnd(pendingMergeContext.totalRemainingDebt)}
                    </strong>
                  </div>
                  <p className="pt-1 text-[11px] leading-relaxed text-amber-900">
                    Đơn tổng mới có ghi chú <strong>&quot;Đơn gộp&quot;</strong> và{' '}
                    {pendingMergeContext.unpaidOrders.length} đơn cũ sẽ được chuyển vào lịch sử đơn đã xóa.
                  </p>
                </div>

                {mergeError && (
                  <div
                    role="alert"
                    className="px-3 py-2 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                  >
                    {mergeError}
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isMergingUnpaid}
                  onClick={() => {
                    setPendingMergeContext(null);
                    setMergeError(null);
                  }}
                  className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  data-testid="confirm-orders-merge-unpaid-button"
                  disabled={isMergingUnpaid}
                  onClick={() => void handleConfirmMergeUnpaidOrders()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  <GitMerge className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {isMergingUnpaid ? 'Đang gộp đơn...' : 'Xác nhận gộp đơn'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {pendingPermanentDeleteEntry && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="orders-permanent-delete-title"
            data-testid="orders-permanent-delete-dialog"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          >
            <div className="w-full max-w-md bg-white rounded-2xl border border-rose-200 shadow-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Trash2 className="w-5 h-5 text-rose-700 shrink-0" aria-hidden="true" />
                  <h3
                    id="orders-permanent-delete-title"
                    className="font-display text-base sm:text-lg font-bold text-slate-900"
                  >
                    Xóa vĩnh viễn đơn đã xóa
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={Boolean(permanentlyDeletingOrderId)}
                  onClick={() => {
                    setPendingPermanentDeleteEntry(null);
                    setPermanentDeleteError(null);
                  }}
                  aria-label="Đóng hộp thoại xóa vĩnh viễn"
                  className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3 text-xs sm:text-sm text-slate-700">
                <p>
                  Bạn có chắc chắn muốn xóa vĩnh viễn bản sao lưu đơn{' '}
                  <strong className="font-mono text-slate-900">
                    {pendingPermanentDeleteEntry.orderCode}
                  </strong>{' '}
                  của khách{' '}
                  <strong className="text-slate-900">
                    {pendingPermanentDeleteEntry.customerName || 'Khách lẻ'}
                  </strong>{' '}
                  (<strong className="tabular-nums">{formatVnd(pendingPermanentDeleteEntry.total)}</strong>)?
                </p>

                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 leading-relaxed">
                  Hành động này sẽ xóa hoàn toàn bản lưu trong mục Đơn đã xóa và{' '}
                  <strong>không thể khôi phục lại</strong>. Tồn kho và phiếu thu/chi đã xử lý lúc xóa đơn trước đó không bị thay đổi.
                </div>

                {permanentDeleteError && (
                  <div
                    role="alert"
                    className="px-3 py-2 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                  >
                    {permanentDeleteError}
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={Boolean(permanentlyDeletingOrderId)}
                  onClick={() => {
                    setPendingPermanentDeleteEntry(null);
                    setPermanentDeleteError(null);
                  }}
                  className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  data-testid="confirm-orders-permanent-delete-button"
                  disabled={Boolean(permanentlyDeletingOrderId)}
                  onClick={() => void handleConfirmPermanentDeleteDeletedOrder()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {permanentlyDeletingOrderId
                      ? 'Đang xóa vĩnh viễn...'
                      : 'Xác nhận xóa vĩnh viễn'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
    </div>
  );
}
