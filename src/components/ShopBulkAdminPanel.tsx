import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  ClipboardList,
  Layers,
  PackagePlus,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  adminBulkDeleteOrdersInSupabase,
  adminBulkDeletePurchaseOrdersInSupabase,
  deleteCustomersToGuest,
} from '../lib/supabaseAdmin';
import type {
  CashVoucherRecord,
  CustomerRecord,
  OrderRecord,
  Product,
  PurchaseOrderRecord,
} from '../types/shop';
import {
  calculateOrderBulkStockDelta,
  calculatePurchaseBulkStockDelta,
  CUSTOMER_GROUP_OPTIONS,
  doesPurchaseOrderCountTowardDebt,
  filterCustomersForBulk,
  filterOrdersForBulk,
  filterPurchaseOrdersForBulk,
} from '../utils/adminLogic';
import { isCashPaymentMethod } from '../utils/posLogic';
import { formatVnNumber, formatVnd } from '../utils/shopLogic';
import {
  sortRowsByMultiColumns,
  toggleMultiSort,
  type SortRule,
} from '../utils/tableSort';
import { SortableTableHeader } from './SortableTableHeader';

interface ShopBulkAdminPanelProps {
  orders: OrderRecord[];
  purchaseOrders: PurchaseOrderRecord[];
  customers: CustomerRecord[];
  products: Product[];
  cashVouchers: CashVoucherRecord[];
  isLoading: boolean;
  onRefreshAll: () => Promise<void>;
  onViewCustomerOrderHistory?: (target: {
    customerId?: string | null;
    name?: string;
    phone?: string;
  }) => void;
}

type BulkEntityTab = 'orders' | 'purchases' | 'customers';

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: 'Chờ xử lý',
  confirmed: 'Đã xác nhận',
  shipping: 'Đang giao',
  completed: 'Hoàn tất',
  cancelled: 'Đã hủy',
};

function getOrderKey(order: OrderRecord): string {
  return order.id || order.orderCode;
}

function getPoKey(po: PurchaseOrderRecord): string {
  return po.id || po.poCode;
}

export function ShopBulkAdminPanel({
  orders,
  purchaseOrders,
  customers,
  products,
  cashVouchers,
  isLoading,
  onRefreshAll,
  onViewCustomerOrderHistory,
}: ShopBulkAdminPanelProps) {
  const [entityTab, setEntityTab] = useState<BulkEntityTab>('orders');

  // Order filters & selection
  const [orderQuery, setOrderQuery] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');
  const [orderPaymentFilter, setOrderPaymentFilter] = useState<
    'all' | 'paid' | 'paid_cash' | 'paid_transfer' | 'unpaid'
  >('all');
  const [orderFromDate, setOrderFromDate] = useState('');
  const [orderToDate, setOrderToDate] = useState('');
  const [selectedOrderKeys, setSelectedOrderKeys] = useState<string[]>([]);
  const [orderSortRules, setOrderSortRules] = useState<SortRule[]>([]);

  // Purchase order filters & selection
  const [poQuery, setPoQuery] = useState('');
  const [poPaymentFilter, setPoPaymentFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [poFromDate, setPoFromDate] = useState('');
  const [poToDate, setPoToDate] = useState('');
  const [selectedPoKeys, setSelectedPoKeys] = useState<string[]>([]);
  const [poSortRules, setPoSortRules] = useState<SortRule[]>([]);

  // Customer filters & selection
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerGroupFilter, setCustomerGroupFilter] = useState('all');
  const [onlyZeroOrders, setOnlyZeroOrders] = useState(false);
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<string[]>([]);
  const [customerSortRules, setCustomerSortRules] = useState<SortRule[]>([]);

  // Bulk delete options
  const [adjustStock, setAdjustStock] = useState<boolean>(true);
  const [deleteLinkedVouchers, setDeleteLinkedVouchers] = useState<boolean>(true);

  // Confirm modal & execution state
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const filteredOrders = useMemo(
    () =>
      filterOrdersForBulk(orders, {
        query: orderQuery,
        status: orderStatusFilter,
        paymentState: orderPaymentFilter,
        fromDate: orderFromDate,
        toDate: orderToDate,
      }),
    [orders, orderQuery, orderStatusFilter, orderPaymentFilter, orderFromDate, orderToDate],
  );

  const filteredPurchaseOrders = useMemo(
    () =>
      filterPurchaseOrdersForBulk(purchaseOrders, {
        query: poQuery,
        paymentState: poPaymentFilter,
        fromDate: poFromDate,
        toDate: poToDate,
      }),
    [purchaseOrders, poQuery, poPaymentFilter, poFromDate, poToDate],
  );

  const filteredCustomers = useMemo(
    () =>
      filterCustomersForBulk(customers, {
        query: customerQuery,
        group: customerGroupFilter,
        onlyZeroOrders,
      }),
    [customers, customerQuery, customerGroupFilter, onlyZeroOrders],
  );

  const sortedOrders = useMemo(
    () =>
      sortRowsByMultiColumns(filteredOrders, orderSortRules, {
        orderCode: (o) =>
          (o.createdAtIso ? Date.parse(o.createdAtIso) : NaN) || o.orderCode,
        customerName: (o) => o.customerName || '',
        status: (o) =>
          `${o.status ?? (o.isConfirmed ? 'confirmed' : 'pending')}-${o.isPaid ? 1 : 0}`,
        qty: (o) =>
          o.items.reduce((s, item) => s + (Number(item.quantity) || 0), 0),
        total: (o) => o.total ?? 0,
      }),
    [filteredOrders, orderSortRules],
  );

  const sortedPurchaseOrders = useMemo(
    () =>
      sortRowsByMultiColumns(filteredPurchaseOrders, poSortRules, {
        poCode: (po) =>
          (po.importedAtIso ? Date.parse(po.importedAtIso) : NaN) || po.poCode,
        supplierName: (po) => po.supplierName || '',
        isPaid: (po) => (po.isPaid !== false ? 1 : 0),
        itemCount: (po) => po.itemCount || po.items.length,
        totalAmount: (po) => po.totalAmount,
      }),
    [filteredPurchaseOrders, poSortRules],
  );

  const sortedCustomers = useMemo(
    () =>
      sortRowsByMultiColumns(filteredCustomers, customerSortRules, {
        fullName: (c) => c.fullName || c.phone,
        customerGroup: (c) => c.customerGroup || 'Khách lẻ',
        defaultAddress: (c) => c.defaultAddress || '',
        totalOrders: (c) => c.totalOrders,
        totalSpent: (c) => c.totalSpent,
      }),
    [filteredCustomers, customerSortRules],
  );

  const selectedOrders = useMemo(() => {
    const keySet = new Set(selectedOrderKeys);
    return orders.filter((o) => keySet.has(getOrderKey(o)));
  }, [orders, selectedOrderKeys]);

  const selectedPurchaseOrders = useMemo(() => {
    const keySet = new Set(selectedPoKeys);
    return purchaseOrders.filter((po) => keySet.has(getPoKey(po)));
  }, [purchaseOrders, selectedPoKeys]);

  const selectedCustomers = useMemo(() => {
    const idSet = new Set(selectedCustomerIds);
    return customers.filter((c) => idSet.has(c.id));
  }, [customers, selectedCustomerIds]);

  const orderStockPreview = useMemo(
    () => calculateOrderBulkStockDelta(selectedOrders, products),
    [selectedOrders, products],
  );

  const poStockPreview = useMemo(
    () => calculatePurchaseBulkStockDelta(selectedPurchaseOrders, products),
    [selectedPurchaseOrders, products],
  );

  const linkedOrderVouchersCount = useMemo(() => {
    if (selectedOrders.length === 0) return 0;
    const orderIdSet = new Set(selectedOrders.map((o) => o.id).filter(Boolean));
    return cashVouchers.filter((v) => v.orderId && orderIdSet.has(v.orderId)).length;
  }, [cashVouchers, selectedOrders]);

  const linkedPoVouchersCount = useMemo(() => {
    if (selectedPurchaseOrders.length === 0) return 0;
    const poIdSet = new Set(selectedPurchaseOrders.map((p) => p.id).filter(Boolean));
    return cashVouchers.filter(
      (v) => v.purchaseOrderId && poIdSet.has(v.purchaseOrderId),
    ).length;
  }, [cashVouchers, selectedPurchaseOrders]);

  const activeSelectionCount =
    entityTab === 'orders'
      ? selectedOrders.length
      : entityTab === 'purchases'
        ? selectedPurchaseOrders.length
        : selectedCustomers.length;

  const activeStockPreview =
    entityTab === 'orders'
      ? orderStockPreview
      : entityTab === 'purchases'
        ? poStockPreview
        : [];

  const toggleSelectAllFiltered = () => {
    if (entityTab === 'orders') {
      const visibleKeys = filteredOrders.map(getOrderKey);
      const allSelected =
        visibleKeys.length > 0 &&
        visibleKeys.every((k) => selectedOrderKeys.includes(k));
      if (allSelected) {
        const visibleSet = new Set(visibleKeys);
        setSelectedOrderKeys((prev) => prev.filter((k) => !visibleSet.has(k)));
      } else {
        setSelectedOrderKeys((prev) => Array.from(new Set([...prev, ...visibleKeys])));
      }
      return;
    }

    if (entityTab === 'purchases') {
      const visibleKeys = filteredPurchaseOrders.map(getPoKey);
      const allSelected =
        visibleKeys.length > 0 &&
        visibleKeys.every((k) => selectedPoKeys.includes(k));
      if (allSelected) {
        const visibleSet = new Set(visibleKeys);
        setSelectedPoKeys((prev) => prev.filter((k) => !visibleSet.has(k)));
      } else {
        setSelectedPoKeys((prev) => Array.from(new Set([...prev, ...visibleKeys])));
      }
      return;
    }

    const visibleIds = filteredCustomers.map((c) => c.id);
    const allSelected =
      visibleIds.length > 0 &&
      visibleIds.every((id) => selectedCustomerIds.includes(id));
    if (allSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedCustomerIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedCustomerIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const clearSelectionForTab = (tab: BulkEntityTab = entityTab) => {
    if (tab === 'orders') setSelectedOrderKeys([]);
    else if (tab === 'purchases') setSelectedPoKeys([]);
    else setSelectedCustomerIds([]);
  };

  const handleSwitchTab = (next: BulkEntityTab) => {
    setEntityTab(next);
    setFeedback(null);
    setIsConfirmOpen(false);
  };

  const handleConfirmBulkDelete = async () => {
    if (activeSelectionCount === 0 || isDeleting) return;
    setIsDeleting(true);
    setFeedback(null);

    try {
      if (entityTab === 'orders') {
        const res = await adminBulkDeleteOrdersInSupabase({
          orderIds: selectedOrders.map((o) => o.id || '').filter(Boolean),
          orderCodes: selectedOrders.map((o) => o.orderCode).filter(Boolean),
          adjustStock,
          deleteLinkedVouchers,
        });
        if (!res.ok) {
          setFeedback({
            type: 'error',
            message: res.errorMessage ?? 'Không thể xóa hàng loạt đơn hàng.',
          });
          setIsConfirmOpen(false);
          return;
        }
        setSelectedOrderKeys([]);
        setIsConfirmOpen(false);
        await onRefreshAll();
        setFeedback({
          type: 'success',
          message: `Đã xóa ${res.deletedCount} đơn hàng${
            adjustStock
              ? ` · Đã cộng lại tồn kho cho ${res.adjustedProductCount} sản phẩm`
              : ' · Không thay đổi tồn kho'
          }${
            res.deletedVoucherCount > 0
              ? ` · Đã xóa ${res.deletedVoucherCount} phiếu thu/chi liên kết`
              : ''
          }.`,
        });
        return;
      }

      if (entityTab === 'purchases') {
        const res = await adminBulkDeletePurchaseOrdersInSupabase({
          poIds: selectedPurchaseOrders.map((po) => po.id || '').filter(Boolean),
          adjustStock,
          deleteLinkedVouchers,
        });
        if (!res.ok) {
          setFeedback({
            type: 'error',
            message: res.errorMessage ?? 'Không thể xóa hàng loạt phiếu nhập hàng.',
          });
          setIsConfirmOpen(false);
          return;
        }
        setSelectedPoKeys([]);
        setIsConfirmOpen(false);
        await onRefreshAll();
        setFeedback({
          type: 'success',
          message: `Đã xóa ${res.deletedCount} phiếu nhập hàng${
            adjustStock
              ? ` · Đã trừ tồn kho hoàn tác cho ${res.adjustedProductCount} sản phẩm`
              : ' · Không thay đổi tồn kho'
          }${
            res.deletedVoucherCount > 0
              ? ` · Đã xóa ${res.deletedVoucherCount} phiếu chi liên kết`
              : ''
          }.`,
        });
        return;
      }

      const res = await deleteCustomersToGuest(
        selectedCustomers.map((c) => c.id),
      );
      if (res.errorMessage) {
        setFeedback({
          type: 'error',
          message: res.errorMessage,
        });
        setIsConfirmOpen(false);
        return;
      }
      setSelectedCustomerIds([]);
      setIsConfirmOpen(false);
      await onRefreshAll();
      setFeedback({
        type: 'success',
        message: `Đã xóa ${res.deletedCount} khách hàng${
          res.unlinkedOrders > 0
            ? ` (đã chuyển ${res.unlinkedOrders} đơn lịch sử về Khách lẻ)`
            : ''
        }.`,
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const isAllVisibleSelected = useMemo(() => {
    if (entityTab === 'orders') {
      return (
        filteredOrders.length > 0 &&
        filteredOrders.every((o) => selectedOrderKeys.includes(getOrderKey(o)))
      );
    }
    if (entityTab === 'purchases') {
      return (
        filteredPurchaseOrders.length > 0 &&
        filteredPurchaseOrders.every((po) => selectedPoKeys.includes(getPoKey(po)))
      );
    }
    return (
      filteredCustomers.length > 0 &&
      filteredCustomers.every((c) => selectedCustomerIds.includes(c.id))
    );
  }, [
    entityTab,
    filteredOrders,
    filteredPurchaseOrders,
    filteredCustomers,
    selectedOrderKeys,
    selectedPoKeys,
    selectedCustomerIds,
  ]);

  return (
    <div className="space-y-5">
      {/* Header & Admin warning */}
      <div className="p-4 sm:p-5 bg-white border border-slate-200 rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-md">
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Khu vực quản trị nâng cao (Chỉ Admin)</span>
          </div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">
            Quản lý shop hàng loạt
          </h2>
          <p className="text-xs sm:text-sm text-slate-600">
            Chọn lọc và xóa hàng loạt đơn hàng, phiếu nhập hàng hoặc khách hàng. Hỗ trợ tùy chọn{' '}
            <strong>có hoặc không điều chỉnh tồn kho</strong> trước khi thực thi.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRefreshAll()}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 self-start lg:self-auto"
        >
          <RefreshCw
            className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Làm mới dữ liệu</span>
        </button>
      </div>

      {/* Entity Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            {
              id: 'orders',
              label: 'Đơn hàng',
              count: orders.length,
              selected: selectedOrderKeys.length,
              icon: ClipboardList,
            },
            {
              id: 'purchases',
              label: 'Phiếu nhập hàng',
              count: purchaseOrders.length,
              selected: selectedPoKeys.length,
              icon: PackagePlus,
            },
            {
              id: 'customers',
              label: 'Khách hàng',
              count: customers.length,
              selected: selectedCustomerIds.length,
              icon: Users,
            },
          ] as Array<{
            id: BulkEntityTab;
            label: string;
            count: number;
            selected: number;
            icon: typeof ClipboardList;
          }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = entityTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSwitchTab(tab.id)}
              className={`inline-flex items-center gap-2 min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg border transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 text-[11px] rounded font-mono tabular-nums ${
                  active ? 'bg-slate-700 text-slate-100' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {tab.count}
              </span>
              {tab.selected > 0 && (
                <span className="px-1.5 py-0.5 text-[11px] rounded bg-rose-600 text-white font-mono tabular-nums">
                  -{tab.selected}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`px-4 py-3 text-sm rounded-xl border flex items-center justify-between gap-3 ${
            feedback.type === 'error'
              ? 'bg-rose-50 text-rose-800 border-rose-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Đóng thông báo"
            className="p-1 text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Filters Card */}
      <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3">
        {entityTab === 'orders' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <div className="lg:col-span-2 relative">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={orderQuery}
                onChange={(e) => setOrderQuery(e.target.value)}
                placeholder="Tìm mã đơn, tên khách, SĐT, ghi chú..."
                aria-label="Tìm kiếm đơn hàng để quản lý hàng loạt"
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <select
              value={orderStatusFilter}
              onChange={(e) => setOrderStatusFilter(e.target.value)}
              aria-label="Lọc trạng thái đơn hàng"
              className="min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 cursor-pointer"
            >
              <option value="all">Tất cả trạng thái</option>
              <option value="pending">Chờ xử lý</option>
              <option value="confirmed">Đã xác nhận</option>
              <option value="shipping">Đang giao</option>
              <option value="completed">Hoàn tất</option>
              <option value="cancelled">Đã hủy</option>
            </select>

            <select
              value={orderPaymentFilter}
              onChange={(e) =>
                setOrderPaymentFilter(
                  e.target.value as
                    | 'all'
                    | 'paid'
                    | 'paid_cash'
                    | 'paid_transfer'
                    | 'unpaid',
                )
              }
              aria-label="Lọc thanh toán đơn hàng"
              className="min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 cursor-pointer"
            >
              <option value="all">Tất cả thanh toán</option>
              <option value="unpaid">Chưa thanh toán / Còn nợ</option>
              <option value="paid_cash">Đã thu tiền mặt</option>
              <option value="paid_transfer">Đã chuyển khoản</option>
              <option value="paid">Tất cả đã thanh toán</option>
            </select>

            <input
              type="date"
              value={orderFromDate}
              onChange={(e) => setOrderFromDate(e.target.value)}
              aria-label="Từ ngày đơn hàng"
              className="min-h-[38px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700"
            />
            <input
              type="date"
              value={orderToDate}
              onChange={(e) => setOrderToDate(e.target.value)}
              aria-label="Đến ngày đơn hàng"
              className="min-h-[38px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700"
            />
          </div>
        )}

        {entityTab === 'purchases' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <div className="lg:col-span-2 relative">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={poQuery}
                onChange={(e) => setPoQuery(e.target.value)}
                placeholder="Tìm mã phiếu nhập, nhà cung cấp, người lập..."
                aria-label="Tìm kiếm phiếu nhập hàng"
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <select
              value={poPaymentFilter}
              onChange={(e) =>
                setPoPaymentFilter(e.target.value as 'all' | 'paid' | 'unpaid')
              }
              aria-label="Lọc thanh toán phiếu nhập"
              className="min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 cursor-pointer"
            >
              <option value="all">Tất cả thanh toán</option>
              <option value="paid">Đã thanh toán đủ</option>
              <option value="unpaid">Còn nợ NCC</option>
            </select>

            <input
              type="date"
              value={poFromDate}
              onChange={(e) => setPoFromDate(e.target.value)}
              aria-label="Từ ngày nhập hàng"
              className="min-h-[38px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700"
            />
            <input
              type="date"
              value={poToDate}
              onChange={(e) => setPoToDate(e.target.value)}
              aria-label="Đến ngày nhập hàng"
              className="min-h-[38px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700"
            />
          </div>
        )}

        {entityTab === 'customers' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-center">
            <div className="lg:col-span-2 relative">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={customerQuery}
                onChange={(e) => setCustomerQuery(e.target.value)}
                placeholder="Tìm tên khách, SĐT, địa chỉ, khu vực..."
                aria-label="Tìm kiếm khách hàng"
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <select
              value={customerGroupFilter}
              onChange={(e) => setCustomerGroupFilter(e.target.value)}
              aria-label="Lọc nhóm khách hàng"
              className="min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 cursor-pointer"
            >
              <option value="all">Tất cả nhóm khách</option>
              {CUSTOMER_GROUP_OPTIONS.map((grp) => (
                <option key={grp} value={grp}>
                  {grp}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyZeroOrders}
                onChange={(e) => setOnlyZeroOrders(e.target.checked)}
                className="w-4 h-4 accent-blue-700 cursor-pointer"
              />
              <span>Chỉ khách 0 đơn hàng</span>
            </label>
          </div>
        )}

        {/* Action & Stock Adjustment Option Bar */}
        <div className="pt-3 border-t border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={toggleSelectAllFiltered}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer"
            >
              {isAllVisibleSelected ? (
                <CheckSquare className="w-4 h-4 text-blue-700" aria-hidden="true" />
              ) : (
                <Square className="w-4 h-4 text-slate-500" aria-hidden="true" />
              )}
              <span>
                {isAllVisibleSelected ? 'Bỏ chọn trang lọc' : 'Chọn tất cả đang lọc'}
              </span>
            </button>

            {activeSelectionCount > 0 && (
              <button
                type="button"
                onClick={() => clearSelectionForTab()}
                className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg cursor-pointer"
              >
                Bỏ chọn ({activeSelectionCount})
              </button>
            )}

            {entityTab !== 'customers' && (
              <div
                role="radiogroup"
                aria-label="Tùy chọn điều chỉnh tồn kho khi xóa"
                className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={adjustStock}
                  onClick={() => setAdjustStock(true)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    adjustStock
                      ? 'bg-blue-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Có điều chỉnh tồn kho (
                  {entityTab === 'orders' ? '+cộng lại' : '-trừ lại'})
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!adjustStock}
                  onClick={() => setAdjustStock(false)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    !adjustStock
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Không điều chỉnh tồn kho
                </button>
              </div>
            )}

            {entityTab !== 'customers' && (
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deleteLinkedVouchers}
                  onChange={(e) => setDeleteLinkedVouchers(e.target.checked)}
                  className="w-4 h-4 accent-blue-700 cursor-pointer"
                />
                <span>Xóa phiếu thu/chi liên kết</span>
              </label>
            )}
          </div>

          <button
            type="button"
            disabled={activeSelectionCount === 0 || isDeleting}
            onClick={() => setIsConfirmOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
          >
            <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Xóa hàng loạt ({activeSelectionCount})</span>
          </button>
        </div>
      </div>

      {/* Data Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {entityTab === 'orders' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3 w-10">
                    <input
                      type="checkbox"
                      checked={isAllVisibleSelected}
                      onChange={toggleSelectAllFiltered}
                      aria-label="Chọn tất cả đơn hàng đang hiển thị"
                      className="w-4 h-4 accent-blue-700 cursor-pointer"
                    />
                  </th>
                  <SortableTableHeader
                    columnKey="orderCode"
                    label="Mã đơn & Ngày"
                    sortRules={orderSortRules}
                    onToggleSort={(key) =>
                      setOrderSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="customerName"
                    label="Khách hàng"
                    sortRules={orderSortRules}
                    onToggleSort={(key) =>
                      setOrderSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="status"
                    label="Trạng thái"
                    sortRules={orderSortRules}
                    onToggleSort={(key) =>
                      setOrderSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="qty"
                    label="SL SP"
                    align="right"
                    sortRules={orderSortRules}
                    onToggleSort={(key) =>
                      setOrderSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="total"
                    label="Tổng tiền"
                    align="right"
                    sortRules={orderSortRules}
                    onToggleSort={(key) =>
                      setOrderSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs sm:text-sm">
                {sortedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 px-4 text-center text-slate-500">
                      Không có đơn hàng nào khớp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  sortedOrders.map((order) => {
                    const key = getOrderKey(order);
                    const checked = selectedOrderKeys.includes(key);
                    const statusKey =
                      order.status ?? (order.isConfirmed ? 'confirmed' : 'pending');
                    const totalQty = order.items.reduce(
                      (s, item) => s + (Number(item.quantity) || 0),
                      0,
                    );
                    return (
                      <tr
                        key={key}
                        onClick={() =>
                          setSelectedOrderKeys((prev) =>
                            checked ? prev.filter((k) => k !== key) : [...prev, key],
                          )
                        }
                        className={`cursor-pointer transition-colors ${
                          checked ? 'bg-rose-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td
                          className="py-2.5 px-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedOrderKeys((prev) =>
                                checked
                                  ? prev.filter((k) => k !== key)
                                  : [...prev, key],
                              )
                            }
                            aria-label={`Chọn đơn hàng ${order.orderCode}`}
                            className="w-4 h-4 accent-rose-600 cursor-pointer"
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="font-mono font-semibold text-slate-900">
                            {order.orderCode}
                          </p>
                          <p className="text-[11px] text-slate-500">{order.createdAt}</p>
                        </td>
                        <td className="py-2.5 px-3">
                          {onViewCustomerOrderHistory ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onViewCustomerOrderHistory({
                                  customerId: order.customerId ?? null,
                                  name: order.customerName,
                                  phone: order.phone,
                                });
                              }}
                              title="Xem lịch sử mua hàng của khách hàng này"
                              className="font-medium text-blue-800 hover:text-blue-900 hover:underline text-left cursor-pointer"
                            >
                              {order.customerName || 'Khách lẻ'}
                            </button>
                          ) : (
                            <p className="font-medium text-slate-900">
                              {order.customerName || 'Khách lẻ'}
                            </p>
                          )}
                          {order.phone && (
                            <p className="text-[11px] font-mono text-slate-500">
                              {order.phone}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="inline-block px-2 py-0.5 text-[11px] font-semibold rounded bg-slate-100 text-slate-700">
                            {ORDER_STATUS_LABELS[statusKey] ?? statusKey}
                          </span>
                          <span
                            className={`ml-1.5 inline-block px-2 py-0.5 text-[11px] font-semibold rounded ${
                              order.isPaid
                                ? isCashPaymentMethod(order.paymentMethod)
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-blue-50 text-blue-700'
                                : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {order.isPaid
                              ? isCashPaymentMethod(order.paymentMethod)
                                ? 'Đã thu tiền mặt'
                                : 'Đã chuyển khoản'
                              : 'Chưa thanh toán'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {totalQty}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatVnd(order.total)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {entityTab === 'purchases' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3 w-10">
                    <input
                      type="checkbox"
                      checked={isAllVisibleSelected}
                      onChange={toggleSelectAllFiltered}
                      aria-label="Chọn tất cả phiếu nhập đang hiển thị"
                      className="w-4 h-4 accent-blue-700 cursor-pointer"
                    />
                  </th>
                  <SortableTableHeader
                    columnKey="poCode"
                    label="Mã phiếu nhập & Ngày"
                    sortRules={poSortRules}
                    onToggleSort={(key) =>
                      setPoSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="supplierName"
                    label="Nhà cung cấp"
                    sortRules={poSortRules}
                    onToggleSort={(key) =>
                      setPoSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="isPaid"
                    label="Thanh toán"
                    sortRules={poSortRules}
                    onToggleSort={(key) =>
                      setPoSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="itemCount"
                    label="Dòng hàng"
                    align="right"
                    sortRules={poSortRules}
                    onToggleSort={(key) =>
                      setPoSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="totalAmount"
                    label="Tổng tiền"
                    align="right"
                    sortRules={poSortRules}
                    onToggleSort={(key) =>
                      setPoSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs sm:text-sm">
                {sortedPurchaseOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 px-4 text-center text-slate-500">
                      Không có phiếu nhập hàng nào khớp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  sortedPurchaseOrders.map((po) => {
                    const key = getPoKey(po);
                    const checked = selectedPoKeys.includes(key);
                    const isPaid = po.isPaid !== false;
                    const countsDebt = doesPurchaseOrderCountTowardDebt(po);
                    return (
                      <tr
                        key={key}
                        onClick={() =>
                          setSelectedPoKeys((prev) =>
                            checked ? prev.filter((k) => k !== key) : [...prev, key],
                          )
                        }
                        className={`cursor-pointer transition-colors ${
                          checked ? 'bg-rose-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td
                          className="py-2.5 px-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedPoKeys((prev) =>
                                checked
                                  ? prev.filter((k) => k !== key)
                                  : [...prev, key],
                              )
                            }
                            aria-label={`Chọn phiếu nhập ${po.poCode}`}
                            className="w-4 h-4 accent-rose-600 cursor-pointer"
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="font-mono font-semibold text-slate-900">
                            {po.poCode}
                          </p>
                          <p className="text-[11px] text-slate-500">{po.importedAt}</p>
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="font-medium text-slate-900">
                            {po.supplierName || 'Chưa gắn NCC'}
                          </p>
                          {po.note && (
                            <p className="text-[11px] text-slate-500 truncate max-w-[260px]">
                              {po.note}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`text-[11px] font-semibold ${
                              po.status === 'cancelled' || !countsDebt
                                ? 'text-slate-500'
                                : isPaid
                                  ? 'text-emerald-700'
                                  : 'text-amber-800'
                            }`}
                          >
                            {po.status === 'cancelled'
                              ? 'Đã hủy'
                              : !countsDebt
                                ? 'Đã đặt (chưa tính nợ)'
                                : isPaid
                                  ? 'Đã chi đủ'
                                  : 'Còn nợ NCC'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {po.itemCount || po.items.length}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatVnd(po.totalAmount)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {entityTab === 'customers' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3 w-10">
                    <input
                      type="checkbox"
                      checked={isAllVisibleSelected}
                      onChange={toggleSelectAllFiltered}
                      aria-label="Chọn tất cả khách hàng đang hiển thị"
                      className="w-4 h-4 accent-blue-700 cursor-pointer"
                    />
                  </th>
                  <SortableTableHeader
                    columnKey="fullName"
                    label="Khách hàng & SĐT"
                    sortRules={customerSortRules}
                    onToggleSort={(key) =>
                      setCustomerSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="customerGroup"
                    label="Nhóm"
                    sortRules={customerSortRules}
                    onToggleSort={(key) =>
                      setCustomerSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="defaultAddress"
                    label="Địa chỉ"
                    sortRules={customerSortRules}
                    onToggleSort={(key) =>
                      setCustomerSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="totalOrders"
                    label="Số đơn"
                    align="right"
                    sortRules={customerSortRules}
                    onToggleSort={(key) =>
                      setCustomerSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                  <SortableTableHeader
                    columnKey="totalSpent"
                    label="Tổng chi tiêu"
                    align="right"
                    sortRules={customerSortRules}
                    onToggleSort={(key) =>
                      setCustomerSortRules((prev) => toggleMultiSort(prev, key))
                    }
                  />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs sm:text-sm">
                {sortedCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 px-4 text-center text-slate-500">
                      Không có khách hàng nào khớp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  sortedCustomers.map((customer) => {
                    const checked = selectedCustomerIds.includes(customer.id);
                    return (
                      <tr
                        key={customer.id}
                        onClick={() =>
                          setSelectedCustomerIds((prev) =>
                            checked
                              ? prev.filter((id) => id !== customer.id)
                              : [...prev, customer.id],
                          )
                        }
                        className={`cursor-pointer transition-colors ${
                          checked ? 'bg-rose-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td
                          className="py-2.5 px-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedCustomerIds((prev) =>
                                checked
                                  ? prev.filter((id) => id !== customer.id)
                                  : [...prev, customer.id],
                              )
                            }
                            aria-label={`Chọn khách hàng ${customer.fullName || customer.phone}`}
                            className="w-4 h-4 accent-rose-600 cursor-pointer"
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          {onViewCustomerOrderHistory ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onViewCustomerOrderHistory(customer);
                              }}
                              title="Xem lịch sử mua hàng của khách hàng này"
                              className="font-medium text-blue-800 hover:text-blue-900 hover:underline text-left cursor-pointer"
                            >
                              {customer.fullName || 'Chưa có tên'}
                            </button>
                          ) : (
                            <p className="font-medium text-slate-900">
                              {customer.fullName || 'Chưa có tên'}
                            </p>
                          )}
                          <p className="text-[11px] font-mono text-slate-500">
                            {customer.phone}
                          </p>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="inline-block px-2 py-0.5 text-[11px] font-semibold rounded bg-slate-100 text-slate-700">
                            {customer.customerGroup || 'Khách lẻ'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 max-w-[260px] truncate">
                          {customer.defaultAddress || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {formatVnNumber(customer.totalOrders, { maximumFractionDigits: 0 })}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatVnd(customer.totalSpent)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirmation Modal */}
      {isConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-delete-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h3
                    id="bulk-delete-modal-title"
                    className="font-display text-base sm:text-lg font-bold text-slate-900"
                  >
                    Xác nhận xóa hàng loạt{' '}
                    {entityTab === 'orders'
                      ? `${selectedOrders.length} đơn hàng`
                      : entityTab === 'purchases'
                        ? `${selectedPurchaseOrders.length} phiếu nhập hàng`
                        : `${selectedCustomers.length} khách hàng`}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Hành động này sẽ xóa vĩnh viễn dữ liệu đã chọn khỏi Supabase.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setIsConfirmOpen(false)}
                aria-label="Đóng hộp thoại xác nhận"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {entityTab !== 'customers' && (
                <div
                  className={`p-3.5 rounded-xl border text-xs sm:text-sm ${
                    adjustStock
                      ? 'bg-blue-50 border-blue-200 text-blue-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <p className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {adjustStock
                        ? entityTab === 'orders'
                          ? 'Chế độ: CÓ điều chỉnh tồn kho (+ cộng lại số lượng sản phẩm từ các đơn không bị hủy)'
                          : 'Chế độ: CÓ điều chỉnh tồn kho (- trừ lại số lượng quy đổi đã nhập từ các phiếu nhập)'
                        : 'Chế độ: KHÔNG điều chỉnh tồn kho (chỉ xóa chứng từ, giữ nguyên tồn kho hiện tại)'}
                    </span>
                  </p>
                  {deleteLinkedVouchers && (
                    <p className="mt-1 text-xs opacity-90">
                      Phiếu thu/chi liên kết sẽ xóa cùng lúc:{' '}
                      <strong>
                        {entityTab === 'orders'
                          ? linkedOrderVouchersCount
                          : linkedPoVouchersCount}{' '}
                        phiếu
                      </strong>
                      .
                    </p>
                  )}
                </div>
              )}

              {entityTab === 'customers' && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-900">
                  Xóa {selectedCustomers.length} khách hàng đã chọn khỏi danh bạ. Các đơn
                  hàng cũ liên quan vẫn được giữ lại và chuyển thành{' '}
                  <strong>Khách lẻ</strong>.
                </div>
              )}

              {entityTab !== 'customers' && adjustStock && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                    Xem trước thay đổi tồn kho ({activeStockPreview.length} sản phẩm)
                  </div>
                  {activeStockPreview.length === 0 ? (
                    <p className="p-4 text-xs text-slate-500 text-center">
                      Không có sản phẩm nào trong danh sách chọn cần điều chỉnh tồn kho.
                    </p>
                  ) : (
                    <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
                      {activeStockPreview.map((line) => (
                        <div
                          key={line.productId}
                          className="px-3.5 py-2 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-slate-900 truncate">
                              {line.productName}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500">
                              {line.sku} · {formatVnNumber(line.affectedDocCount, { maximumFractionDigits: 0 })} chứng từ
                            </p>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <span className="text-slate-500">
                              {formatVnNumber(line.currentStock, { maximumFractionDigits: 2 })}
                            </span>
                            <span
                              className={`mx-1.5 font-bold ${
                                line.deltaQty >= 0
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                              }`}
                            >
                              {line.deltaQty >= 0
                                ? `+${formatVnNumber(line.deltaQty, { maximumFractionDigits: 2 })}`
                                : formatVnNumber(line.deltaQty, { maximumFractionDigits: 2 })}
                            </span>
                            <span className="font-bold text-slate-900">
                              → {formatVnNumber(line.projectedStock, { maximumFractionDigits: 2 })} {line.unit}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setIsConfirmOpen(false)}
                className="min-h-[40px] px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmBulkDelete()}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{isDeleting ? 'Đang xóa...' : 'Xác nhận xóa vĩnh viễn'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
