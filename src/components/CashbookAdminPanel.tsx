import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Check,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  bulkDeleteCashVouchersInSupabase,
  createCashVoucherInSupabase,
  deleteCashVoucherInSupabase,
  type CreateCashVoucherInput,
} from '../lib/supabaseAdmin';
import { isValidUuid } from '../lib/supabaseOrders';
import type {
  CashVoucherCategory,
  CashVoucherPaymentMethod,
  CashVoucherRecord,
  CashVoucherType,
  CustomerRecord,
  OrderRecord,
  PurchaseOrderRecord,
  QuickVoucherDraft,
  SupplierRecord,
  UserRole,
} from '../types/shop';
import {
  downloadCashbookTemplateExcel,
  exportCashbookToExcel,
  parseCashbookImportWorkbook,
} from '../utils/adminExcelLogic';
import {
  CASH_VOUCHER_CATEGORY_LABELS,
  buildCashVoucherOrderLookup,
  calculateCashbookSummary,
  calculateCustomerDebtMap,
  calculateSupplierDebtMap,
  canManageInventory,
  canStaffModifyOrder,
  canViewShopCashbookSummary,
  filterCashVouchersForRole,
  formatDateTimeLocalInput,
  formatVoucherCounterpartySlug,
  generateVoucherCode,
  getAllowedFilterVoucherCategoriesForRole,
  getAllowedVoucherCategoriesForRole,
  getOrderPaidAmount,
  getOrderRemainingDebt,
  getPurchaseOrderPaidAmount,
  getPurchaseOrderRemainingDebt,
  isRetailOrderCashVoucher,
} from '../utils/adminLogic';
import {
  applyCustomerNameToOrderCode,
  formatVnNumber,
  formatVnd,
  normalizeVietnameseText,
  sanitizeIntegerVndInput,
} from '../utils/shopLogic';
import {
  sortRowsByMultiColumns,
  toggleMultiSort,
  type SortRule,
} from '../utils/tableSort';
import { AdminExcelToolbar } from './AdminExcelToolbar';
import { SortableTableHeader } from './SortableTableHeader';

interface CashbookAdminPanelProps {
  vouchers: CashVoucherRecord[];
  orders: OrderRecord[];
  customers: CustomerRecord[];
  purchaseOrders: PurchaseOrderRecord[];
  suppliers: SupplierRecord[];
  userRole: UserRole;
  currentUserEmail?: string;
  isLoading: boolean;
  notice?: string;
  initialDraft?: QuickVoucherDraft | null;
  onConsumeInitialDraft?: () => void;
  onRefresh: () => Promise<void>;
  onViewCustomerOrderHistory?: (target: {
    customerId?: string | null;
    name?: string;
    phone?: string;
  }) => void;
}

type CashbookSubTab = 'vouchers' | 'customer-debt' | 'supplier-debt';

const NO_SPINNER_CLASS =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Tiền mặt',
  transfer: 'Chuyển khoản',
  cod: 'COD / Thu hộ',
};

export function CashbookAdminPanel({
  vouchers,
  orders,
  customers,
  purchaseOrders,
  suppliers,
  userRole,
  currentUserEmail,
  isLoading,
  notice,
  initialDraft,
  onConsumeInitialDraft,
  onRefresh,
  onViewCustomerOrderHistory,
}: CashbookAdminPanelProps) {
  const isManagerOrAdmin = canManageInventory(userRole);
  const showShopSummary = canViewShopCashbookSummary(userRole);
  const allowedFilterCategories = useMemo(
    () => getAllowedFilterVoucherCategoriesForRole(userRole),
    [userRole],
  );
  const roleScopedVouchers = useMemo(
    () => filterCashVouchersForRole(vouchers, userRole, currentUserEmail),
    [vouchers, userRole, currentUserEmail],
  );
  const [subTab, setSubTab] = useState<CashbookSubTab>('vouchers');

  useEffect(() => {
    if (!isManagerOrAdmin && subTab === 'supplier-debt') {
      setSubTab('vouchers');
    }
  }, [isManagerOrAdmin, subTab]);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | CashVoucherType>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | CashVoucherCategory>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showRetailOrderVouchers, setShowRetailOrderVouchers] = useState(false);
  const [voucherSortRules, setVoucherSortRules] = useState<SortRule[]>([]);
  const [customerDebtSortRules, setCustomerDebtSortRules] = useState<SortRule[]>([]);
  const [supplierDebtSortRules, setSupplierDebtSortRules] = useState<SortRule[]>([]);

  useEffect(() => {
    if (
      categoryFilter !== 'all' &&
      !allowedFilterCategories.includes(categoryFilter)
    ) {
      setCategoryFilter('all');
    }
  }, [categoryFilter, allowedFilterCategories]);

  // Modal create state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [voucherType, setVoucherType] = useState<CashVoucherType>('receipt');
  const [voucherCode, setVoucherCode] = useState(() =>
    generateVoucherCode('receipt', new Date(), []),
  );
  const [isCodeManual, setIsCodeManual] = useState(false);
  const [category, setCategory] = useState<CashVoucherCategory>('customer_debt');
  const [amountInput, setAmountInput] = useState('');
  const [paymentMethod, setPaymentMethod] =
    useState<CashVoucherPaymentMethod>('cash');
  const [customerId, setCustomerId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [orderId, setOrderId] = useState('');
  const [purchaseOrderId, setPurchaseOrderId] = useState('');
  const [relatedCode, setRelatedCode] = useState('');
  const [counterpartyName, setCounterpartyName] = useState('');
  const [note, setNote] = useState('');
  const [voucherDateLocal, setVoucherDateLocal] = useState(() =>
    formatDateTimeLocalInput(new Date()),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [selectedVoucherIds, setSelectedVoucherIds] = useState<string[]>([]);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const existingVoucherCodes = useMemo(
    () => roleScopedVouchers.map((v) => v.voucherCode),
    [roleScopedVouchers],
  );

  const summary = useMemo(
    () => calculateCashbookSummary(orders, purchaseOrders, roleScopedVouchers),
    [orders, purchaseOrders, roleScopedVouchers],
  );

  const customerDebtMap = useMemo(
    () => calculateCustomerDebtMap(orders, customers),
    [orders, customers],
  );

  const supplierDebtMap = useMemo(
    () => calculateSupplierDebtMap(purchaseOrders, suppliers),
    [purchaseOrders, suppliers],
  );

  const openCreateModal = (draft?: QuickVoucherDraft) => {
    const nextType: CashVoucherType = draft?.voucherType ?? 'receipt';
    const allowedCats = getAllowedVoucherCategoriesForRole(userRole, nextType);
    const nextCategory =
      draft?.category && allowedCats.includes(draft.category)
        ? draft.category
        : allowedCats[0] ?? 'customer_debt';

    setVoucherType(nextType);
    setCategory(nextCategory);
    setIsCodeManual(false);
    setVoucherCode(
      generateVoucherCode(
        nextType,
        new Date(),
        existingVoucherCodes,
        draft?.counterpartyName,
      ),
    );
    setAmountInput(
      draft?.amount !== undefined && draft.amount > 0
        ? String(Math.round(draft.amount))
        : '',
    );
    setPaymentMethod(draft?.paymentMethod ?? 'cash');
    setCustomerId(draft?.customerId ?? '');
    setSupplierId(draft?.supplierId ?? '');
    setOrderId(draft?.orderId ?? '');
    setPurchaseOrderId(draft?.purchaseOrderId ?? '');
    setRelatedCode(draft?.relatedCode ?? '');
    setCounterpartyName(draft?.counterpartyName ?? '');
    setNote(draft?.note ?? '');
    setVoucherDateLocal(formatDateTimeLocalInput(new Date()));
    setFormError(null);
    setIsCreateOpen(true);
  };

  useEffect(() => {
    if (initialDraft) {
      openCreateModal(initialDraft);
      onConsumeInitialDraft?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDraft]);

  const syncVoucherCodeWithCounterparty = (nextCounterparty: string) => {
    if (isCodeManual) return;
    setVoucherCode((prev) => {
      if (!/^[TC]\d[0-9AB]\d{6}(?:-\d+)?(?:\s+.*)?$/i.test(prev.trim())) {
        return prev;
      }
      return applyCustomerNameToOrderCode(
        prev,
        formatVoucherCounterpartySlug(nextCounterparty),
      );
    });
  };

  const handleVoucherTypeChange = (nextType: CashVoucherType) => {
    setVoucherType(nextType);
    const allowed = getAllowedVoucherCategoriesForRole(userRole, nextType);
    setCategory(allowed[0]);
    if (!isCodeManual) {
      setVoucherCode(
        generateVoucherCode(
          nextType,
          new Date(),
          existingVoucherCodes,
          counterpartyName,
        ),
      );
    }
    setOrderId('');
    setPurchaseOrderId('');
  };

  const allowedCategoriesForModal = useMemo(
    () => getAllowedVoucherCategoriesForRole(userRole, voucherType),
    [userRole, voucherType],
  );

  const isCustomerCategory =
    category === 'customer_debt' ||
    category === 'sales_income' ||
    category === 'customer_refund';
  const isSupplierCategory =
    category === 'supplier_debt' ||
    category === 'purchase_expense' ||
    category === 'supplier_refund';
  const isCustomerRefundCategory = category === 'customer_refund';
  const isSupplierRefundCategory = category === 'supplier_refund';

  const selectableOrdersForModal = useMemo(() => {
    return orders.filter((o) => {
      if (o.status === 'cancelled') return false;
      if (customerId && o.customerId !== customerId) return false;
      if (isCustomerRefundCategory) {
        if (userRole === 'staff' && !canStaffModifyOrder(userRole, o)) {
          return false;
        }
        return getOrderPaidAmount(o) > 0 || o.isPaid;
      }
      return getOrderRemainingDebt(o) > 0;
    });
  }, [orders, customerId, isCustomerRefundCategory, userRole]);

  const selectablePosForModal = useMemo(() => {
    return purchaseOrders.filter((po) => {
      if (supplierId && po.supplierId !== supplierId) return false;
      if (isSupplierRefundCategory) {
        return getPurchaseOrderPaidAmount(po) > 0 || po.isPaid;
      }
      return getPurchaseOrderRemainingDebt(po) > 0;
    });
  }, [purchaseOrders, supplierId, isSupplierRefundCategory]);

  const voucherOrderLookup = useMemo(
    () => buildCashVoucherOrderLookup(orders),
    [orders],
  );

  const retailOrderVoucherCount = useMemo(
    () =>
      roleScopedVouchers.reduce(
        (count, v) =>
          count + (isRetailOrderCashVoucher(v, voucherOrderLookup) ? 1 : 0),
        0,
      ),
    [roleScopedVouchers, voucherOrderLookup],
  );

  const filteredVouchers = useMemo(() => {
    const norm = normalizeVietnameseText(searchQuery);
    const fromMs = dateFrom ? new Date(dateFrom).getTime() : NaN;
    const toMs = dateTo ? new Date(dateTo).getTime() + 59_999 : NaN;

    return roleScopedVouchers.filter((v) => {
      if (
        !showRetailOrderVouchers &&
        isRetailOrderCashVoucher(v, voucherOrderLookup)
      ) {
        return false;
      }
      if (typeFilter !== 'all' && v.voucherType !== typeFilter) return false;
      if (categoryFilter !== 'all' && v.category !== categoryFilter) return false;
      if (Number.isFinite(fromMs) || Number.isFinite(toMs)) {
        const ts = v.voucherDateIso ? Date.parse(v.voucherDateIso) : NaN;
        if (!Number.isFinite(ts)) return false;
        if (Number.isFinite(fromMs) && ts < fromMs) return false;
        if (Number.isFinite(toMs) && ts > toMs) return false;
      }
      if (!norm) return true;
      const hay = normalizeVietnameseText(
        `${v.voucherCode} ${v.counterpartyName} ${v.relatedCode} ${v.note} ${CASH_VOUCHER_CATEGORY_LABELS[v.category] ?? v.category}`,
      );
      return hay.includes(norm);
    });
  }, [
    roleScopedVouchers,
    voucherOrderLookup,
    showRetailOrderVouchers,
    searchQuery,
    typeFilter,
    categoryFilter,
    dateFrom,
    dateTo,
  ]);

  const customerDebtRows = useMemo(() => {
    const norm = normalizeVietnameseText(searchQuery);
    return customers
      .map((c) => ({
        customer: c,
        debt: customerDebtMap.get(c.id) ?? {
          customerId: c.id,
          totalOrderAmount: 0,
          totalPaidAmount: 0,
          debtAmount: 0,
          unpaidOrderCount: 0,
        },
      }))
      .filter((row) => row.debt.debtAmount > 0 || row.debt.unpaidOrderCount > 0)
      .filter((row) => {
        if (!norm) return true;
        return normalizeVietnameseText(
          `${row.customer.fullName} ${row.customer.phone} ${row.customer.area ?? ''} ${row.customer.customerGroup ?? ''}`,
        ).includes(norm);
      })
      .sort((a, b) => b.debt.debtAmount - a.debt.debtAmount);
  }, [customers, customerDebtMap, searchQuery]);

  const supplierDebtRows = useMemo(() => {
    const norm = normalizeVietnameseText(searchQuery);
    return suppliers
      .map((s) => ({
        supplier: s,
        debt: supplierDebtMap.get(s.id) ?? {
          supplierId: s.id,
          totalPurchaseAmount: 0,
          totalPaidAmount: 0,
          debtAmount: 0,
          unpaidPoCount: 0,
        },
      }))
      .filter((row) => row.debt.debtAmount > 0 || row.debt.unpaidPoCount > 0)
      .filter((row) => {
        if (!norm) return true;
        return normalizeVietnameseText(
          `${row.supplier.name} ${row.supplier.shortName ?? ''} ${row.supplier.phone} ${row.supplier.area ?? ''}`,
        ).includes(norm);
      })
      .sort((a, b) => b.debt.debtAmount - a.debt.debtAmount);
  }, [suppliers, supplierDebtMap, searchQuery]);

  const sortedVouchers = useMemo(
    () =>
      sortRowsByMultiColumns(filteredVouchers, voucherSortRules, {
        voucherCode: (v) =>
          (v.voucherDateIso ? Date.parse(v.voucherDateIso) : NaN) ||
          v.voucherCode,
        category: (v) => `${v.voucherType}-${v.category}`,
        counterpartyName: (v) => v.counterpartyName || '',
        paymentMethod: (v) => v.paymentMethod,
        amount: (v) =>
          v.voucherType === 'receipt' ? v.amount : -v.amount,
        note: (v) => v.note || '',
      }),
    [filteredVouchers, voucherSortRules],
  );

  const sortedCustomerDebtRows = useMemo(
    () =>
      sortRowsByMultiColumns(customerDebtRows, customerDebtSortRules, {
        customerName: (r) => r.customer.fullName || r.customer.phone,
        area: (r) => r.customer.area || '',
        unpaidOrderCount: (r) => r.debt.unpaidOrderCount,
        totalOrderAmount: (r) => r.debt.totalOrderAmount,
        totalPaidAmount: (r) => r.debt.totalPaidAmount,
        debtAmount: (r) => r.debt.debtAmount,
      }),
    [customerDebtRows, customerDebtSortRules],
  );

  const sortedSupplierDebtRows = useMemo(
    () =>
      sortRowsByMultiColumns(supplierDebtRows, supplierDebtSortRules, {
        supplierName: (r) => r.supplier.name,
        area: (r) => r.supplier.area || '',
        unpaidPoCount: (r) => r.debt.unpaidPoCount,
        totalPurchaseAmount: (r) => r.debt.totalPurchaseAmount,
        totalPaidAmount: (r) => r.debt.totalPaidAmount,
        debtAmount: (r) => r.debt.debtAmount,
      }),
    [supplierDebtRows, supplierDebtSortRules],
  );

  const handleSubmitVoucher = async (e: FormEvent) => {
    e.preventDefault();
    const amount = Math.round(Number(amountInput) || 0);
    if (!voucherCode.trim()) {
      setFormError('Vui lòng nhập Mã phiếu thu/chi.');
      return;
    }
    if (amount <= 0) {
      setFormError('Số tiền phiếu phải lớn hơn 0 đ.');
      return;
    }
    if (
      userRole === 'staff' &&
      !getAllowedVoucherCategoriesForRole('staff', voucherType).includes(category)
    ) {
      setFormError(
        'Nhân viên chỉ được lập phiếu thu/chi gắn khách hàng (Thu tiền bán hàng, Thu nợ khách, Hoàn tiền khách).',
      );
      return;
    }
    if (userRole === 'staff' && isCustomerRefundCategory && orderId) {
      const targetOrder = orders.find((o) => o.id === orderId);
      if (targetOrder && !canStaffModifyOrder('staff', targetOrder)) {
        setFormError(
          'Không thể hoàn tiền cho đơn hàng đã hoàn tất, đã hủy hoặc quá 24 giờ. Vui lòng nhờ Quản lý xử lý.',
        );
        return;
      }
    }

    setFormError(null);
    setIsSubmitting(true);
    try {
      const dateIso = voucherDateLocal
        ? new Date(voucherDateLocal).toISOString()
        : new Date().toISOString();

      const res = await createCashVoucherInSupabase({
        voucherCode: voucherCode.trim(),
        voucherType,
        category,
        amount,
        paymentMethod,
        customerId: isCustomerCategory && customerId ? customerId : null,
        supplierId: isSupplierCategory && supplierId ? supplierId : null,
        orderId: isCustomerCategory && orderId ? orderId : null,
        purchaseOrderId:
          isSupplierCategory && purchaseOrderId ? purchaseOrderId : null,
        relatedCode: relatedCode.trim(),
        counterpartyName: counterpartyName.trim(),
        note: note.trim(),
        voucherDateIso: dateIso,
      });

      if (res.errorMessage) {
        setFormError(res.errorMessage);
        return;
      }

      setIsCreateOpen(false);
      setFeedback(
        `Đã lập ${voucherType === 'receipt' ? 'Phiếu thu' : 'Phiếu chi'} ${res.voucherCode ?? voucherCode.trim()} (${formatVnd(amount)}) và tự động cập nhật công nợ/chi phí liên quan.`,
      );
      await onRefresh();
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedVoucherSet = useMemo(
    () => new Set(selectedVoucherIds),
    [selectedVoucherIds],
  );
  const selectableVouchers = useMemo(
    () => filteredVouchers.filter((v) => isValidUuid(v.id)),
    [filteredVouchers],
  );
  const selectedVisibleVouchers = useMemo(
    () => selectableVouchers.filter((v) => selectedVoucherSet.has(v.id)),
    [selectableVouchers, selectedVoucherSet],
  );
  const allVouchersSelected =
    selectableVouchers.length > 0 &&
    selectedVisibleVouchers.length === selectableVouchers.length;

  const handleToggleAllVouchers = () => {
    if (allVouchersSelected) {
      setSelectedVoucherIds([]);
    } else {
      setSelectedVoucherIds(selectableVouchers.map((v) => v.id));
    }
  };

  const handleToggleVoucher = (id: string) => {
    setSelectedVoucherIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleBulkDeleteVouchers = async () => {
    const ids = selectedVisibleVouchers.map((v) => v.id);
    if (ids.length === 0) return;
    setIsBulkDeleting(true);
    try {
      const res = await bulkDeleteCashVouchersInSupabase(ids);
      setConfirmBulkDelete(false);
      if (res.errorMessage) {
        setFeedback(`Lỗi xóa hàng loạt phiếu thu/chi: ${res.errorMessage}`);
        return;
      }
      setFeedback(
        `Đã xóa ${res.deletedCount} phiếu thu/chi và tự động hoàn tác công nợ liên quan.`,
      );
      setSelectedVoucherIds([]);
      await onRefresh();
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const handleDeleteVoucher = async (voucher: CashVoucherRecord) => {
    setIsDeleting(true);
    try {
      const res = await deleteCashVoucherInSupabase(voucher.id);
      setConfirmDeleteId(null);
      if (!res.ok) {
        setFeedback(`Không thể xóa phiếu ${voucher.voucherCode}: ${res.errorMessage}`);
        return;
      }
      setFeedback(
        `Đã xóa phiếu ${voucher.voucherCode} và hoàn tác phân bổ công nợ tương ứng.`,
      );
      await onRefresh();
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div id="cashbook-management" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Thu Chi &amp; Công nợ
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            Lập phiếu thu/chi, tự động trừ công nợ đơn bán - đơn nhập và tổng hợp chi phí phát sinh.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={isLoading}
            className="inline-flex items-center justify-center gap-2 min-h-[40px] px-3.5 py-2 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            <RefreshCw
              className={`w-4 h-4 shrink-0 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Làm mới</span>
          </button>

          <button
            type="button"
            onClick={() =>
              openCreateModal({
                voucherType: 'receipt',
                category: 'customer_debt',
              })
            }
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <ArrowDownLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Lập phiếu thu</span>
          </button>

          <button
            type="button"
            onClick={() =>
              openCreateModal({
                voucherType: 'payment',
                category: isManagerOrAdmin ? 'operating_expense' : 'customer_refund',
              })
            }
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Lập phiếu chi</span>
          </button>
        </div>
      </div>

      {/* KPI Cards (chỉ hiển thị cho Quản lý / Quản trị viên) */}
      {showShopSummary ? (
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          <div className="p-4 bg-white border border-slate-200 rounded-xl">
            <p className="text-xs font-medium text-slate-500">Tổng thu (T)</p>
            <p className="mt-1 font-display text-lg sm:text-xl font-bold text-emerald-700 tabular-nums">
              {formatVnd(summary.totalReceipts)}
            </p>
          </div>
          <div className="p-4 bg-white border border-slate-200 rounded-xl">
            <p className="text-xs font-medium text-slate-500">Tổng chi (C)</p>
            <p className="mt-1 font-display text-lg sm:text-xl font-bold text-rose-700 tabular-nums">
              {formatVnd(summary.totalPayments)}
            </p>
          </div>
          <div className="p-4 bg-white border border-slate-200 rounded-xl">
            <p className="text-xs font-medium text-slate-500">Chênh lệch thu chi</p>
            <p
              className={`mt-1 font-display text-lg sm:text-xl font-bold tabular-nums ${
                summary.netCashflow >= 0 ? 'text-blue-700' : 'text-rose-700'
              }`}
            >
              {summary.netCashflow < 0 ? '-' : ''}
              {formatVnd(Math.abs(summary.netCashflow))}
            </p>
          </div>
          <div className="p-4 bg-white border border-slate-200 rounded-xl">
            <p className="text-xs font-medium text-slate-500">Phải thu khách hàng</p>
            <p className="mt-1 font-display text-lg sm:text-xl font-bold text-amber-700 tabular-nums">
              {formatVnd(summary.totalReceivable)}
            </p>
          </div>
          <div className="p-4 bg-white border border-slate-200 rounded-xl">
            <p className="text-xs font-medium text-slate-500">Phải trả NCC</p>
            <p className="mt-1 font-display text-lg sm:text-xl font-bold text-purple-700 tabular-nums">
              {formatVnd(summary.totalPayable)}
            </p>
          </div>
          <div className="p-4 bg-white border border-slate-200 rounded-xl">
            <p className="text-xs font-medium text-slate-500">Chi phí &amp; Phụ phí</p>
            <p className="mt-1 font-display text-lg sm:text-xl font-bold text-slate-800 tabular-nums">
              {formatVnd(summary.operatingAndExtraExpenses)}
            </p>
          </div>
        </div>
      ) : (
        <div
          data-testid="cashbook-staff-scope-banner"
          className="px-4 py-3 text-xs sm:text-sm text-blue-950 bg-blue-50/80 border border-blue-200 rounded-xl"
        >
          Tài khoản nhân viên chỉ xem các{' '}
          <strong>phiếu thu/chi khách hàng do chính bạn lập trong 7 ngày gần nhất</strong>{' '}
          và hỗ trợ thu nợ khách hàng; số liệu tổng quỹ và công nợ nhà cung cấp được ẩn.
        </div>
      )}

      {(notice || feedback) && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg"
        >
          <span>{feedback || notice}</span>
          {feedback && (
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Đóng thông báo"
              className="p-1 text-amber-700 hover:text-amber-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setSubTab('vouchers')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            subTab === 'vouchers'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Wallet className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Sổ Thu Chi ({formatVnNumber(roleScopedVouchers.length, { maximumFractionDigits: 0 })})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('customer-debt')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            subTab === 'customer-debt'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Công nợ Khách hàng ({formatVnNumber(customerDebtRows.length, { maximumFractionDigits: 0 })})</span>
        </button>

        {isManagerOrAdmin && (
          <button
            type="button"
            onClick={() => setSubTab('supplier-debt')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
              subTab === 'supplier-debt'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Công nợ NCC ({formatVnNumber(supplierDebtRows.length, { maximumFractionDigits: 0 })})</span>
          </button>
        )}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div className="relative w-full lg:w-80">
          <label htmlFor="cashbook-search" className="sr-only">
            Tìm mã phiếu, đối tượng, mã đơn hoặc ghi chú
          </label>
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            id="cashbook-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm mã phiếu, tên khách/NCC, mã đơn..."
            className="w-full min-h-[40px] pl-10 pr-8 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
          />
        </div>

        {subTab === 'vouchers' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Lọc loại phiếu"
              value={typeFilter}
              onChange={(e) =>
                setTypeFilter(e.target.value as 'all' | CashVoucherType)
              }
              className="min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800"
            >
              <option value="all">Tất cả loại phiếu</option>
              <option value="receipt">Phiếu thu (T)</option>
              <option value="payment">Phiếu chi (C)</option>
            </select>

            <select
              aria-label="Lọc hạng mục thu chi"
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as 'all' | CashVoucherCategory)
              }
              className="min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800"
            >
              <option value="all">Tất cả hạng mục</option>
              {allowedFilterCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {CASH_VOUCHER_CATEGORY_LABELS[cat] ?? cat}
                </option>
              ))}
            </select>

            <input
              type="datetime-local"
              aria-label="Từ ngày"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="min-h-[40px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800"
            />
            <input
              type="datetime-local"
              aria-label="Đến ngày"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="min-h-[40px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800"
            />

            <label className="inline-flex items-center gap-2 min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg cursor-pointer select-none hover:bg-slate-50 transition-colors">
              <input
                type="checkbox"
                data-testid="cashbook-show-retail-vouchers-checkbox"
                checked={showRetailOrderVouchers}
                onChange={(e) => setShowRetailOrderVouchers(e.target.checked)}
                className="w-4 h-4 accent-blue-700 cursor-pointer shrink-0"
              />
              <span className="whitespace-nowrap">
                Hiện phiếu đơn bán lẻ
                {retailOrderVoucherCount > 0 ? (
                  <span className="ml-1 font-mono text-xs text-slate-500 tabular-nums">
                    ({formatVnNumber(retailOrderVoucherCount, { maximumFractionDigits: 0 })})
                  </span>
                ) : null}
              </span>
            </label>
          </div>
        )}
      </div>

      {/* Sub-tab content */}
      {subTab === 'vouchers' ? (
        <div className="space-y-3">
          {userRole === 'admin' && (
            <AdminExcelToolbar<CreateCashVoucherInput>
              entityLabel="phiếu thu chi"
              onDownloadTemplate={downloadCashbookTemplateExcel}
              onExportExcel={() => exportCashbookToExcel(vouchers)}
              exportCount={vouchers.length}
              parseImportFile={(data, fileName) =>
                parseCashbookImportWorkbook(data, fileName, {
                  customers,
                  suppliers,
                  orders,
                  purchaseOrders,
                  existingVouchers: vouchers,
                })
              }
              previewColumns={[
                { label: 'Mã phiếu' },
                { label: 'Loại' },
                { label: 'Hạng mục' },
                { label: 'Số tiền', align: 'right' },
                { label: 'Đối tượng' },
              ]}
              getPreviewCells={(row) => [
                row.voucherCode || '(Tự tạo)',
                row.voucherType === 'receipt' ? 'Phiếu thu' : 'Phiếu chi',
                CASH_VOUCHER_CATEGORY_LABELS[row.category] ?? row.category,
                formatVnd(row.amount),
                row.counterpartyName || '—',
              ]}
              onCommitImport={async (rows) => {
                let successCount = 0;
                let errorCount = 0;
                const errors: string[] = [];
                for (let idx = 0; idx < rows.length; idx++) {
                  const row = rows[idx];
                  const res = await createCashVoucherInSupabase(row);
                  if (res.errorMessage) {
                    errorCount += 1;
                    errors.push(
                      `Dòng ${idx + 1} (${row.voucherCode || row.counterpartyName || ''}): ${res.errorMessage}`,
                    );
                  } else {
                    successCount += 1;
                  }
                }
                if (successCount > 0) {
                  await onRefresh();
                }
                return { successCount, errorCount, errors };
              }}
            />
          )}

          {isManagerOrAdmin && selectedVisibleVouchers.length > 0 && (
            <div className="p-3 bg-rose-50/70 border border-rose-200 rounded-xl flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-rose-950">
                Đã chọn <strong>{selectedVisibleVouchers.length}</strong> phiếu thu/chi
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {confirmBulkDelete ? (
                  <>
                    <button
                      type="button"
                      disabled={isBulkDeleting}
                      onClick={() => void handleBulkDeleteVouchers()}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-60"
                    >
                      {isBulkDeleting
                        ? 'Đang xóa...'
                        : 'Xác nhận xóa & hoàn tác công nợ'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBulkDelete(false)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                    >
                      Hủy
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={isBulkDeleting}
                    onClick={() => setConfirmBulkDelete(true)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-white hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Xóa hàng loạt</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedVoucherIds([]);
                    setConfirmBulkDelete(false);
                  }}
                  className="px-2 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
          {filteredVouchers.length === 0 ? (
            <div className="py-12 px-6 text-center">
              <Wallet className="w-9 h-9 text-slate-300 mx-auto mb-2.5" aria-hidden="true" />
              <p className="font-display text-base font-semibold text-slate-900">
                Chưa có phiếu thu chi nào phù hợp
              </p>
              <p className="mt-1 text-sm text-slate-500">
                {!showRetailOrderVouchers && retailOrderVoucherCount > 0
                  ? `Đang ẩn ${formatVnNumber(retailOrderVoucherCount, { maximumFractionDigits: 0 })} phiếu thu chi từ đơn hàng bán lẻ. Tích chọn "Hiện phiếu đơn bán lẻ" ở bộ lọc để xem lại.`
                  : 'Nhấn "Lập phiếu thu" hoặc "Lập phiếu chi" để ghi nhận giao dịch và tự động cập nhật công nợ.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    {isManagerOrAdmin && (
                      <th className="py-3 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={allVouchersSelected}
                          onChange={handleToggleAllVouchers}
                          aria-label="Chọn tất cả phiếu thu chi"
                          className="w-4 h-4 accent-blue-700 cursor-pointer"
                        />
                      </th>
                    )}
                    <SortableTableHeader
                      columnKey="voucherCode"
                      label="Mã phiếu / Ngày"
                      sortRules={voucherSortRules}
                      onToggleSort={(key) =>
                        setVoucherSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="category"
                      label="Loại / Hạng mục"
                      sortRules={voucherSortRules}
                      onToggleSort={(key) =>
                        setVoucherSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="counterpartyName"
                      label="Đối tượng / Mã liên quan"
                      sortRules={voucherSortRules}
                      onToggleSort={(key) =>
                        setVoucherSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="paymentMethod"
                      label="Hình thức"
                      sortRules={voucherSortRules}
                      onToggleSort={(key) =>
                        setVoucherSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="amount"
                      label="Số tiền"
                      align="right"
                      sortRules={voucherSortRules}
                      onToggleSort={(key) =>
                        setVoucherSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="note"
                      label="Ghi chú / Người lập"
                      sortRules={voucherSortRules}
                      onToggleSort={(key) =>
                        setVoucherSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    {isManagerOrAdmin && (
                      <th className="py-3 px-4 text-right">Thao tác</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {sortedVouchers.map((v) => {
                    const isReceipt = v.voucherType === 'receipt';
                    const isSelectable = isValidUuid(v.id);
                    const isChecked = isSelectable && selectedVoucherSet.has(v.id);
                    const isCustomerCounterparty =
                      Boolean(onViewCustomerOrderHistory) &&
                      Boolean(v.counterpartyName?.trim()) &&
                      (Boolean(v.customerId) ||
                        v.category === 'customer_debt' ||
                        v.category === 'sales_income' ||
                        v.category === 'customer_refund');
                    return (
                      <tr
                        key={v.id || v.voucherCode}
                        className={`hover:bg-slate-50/70 align-top ${
                          isChecked ? 'bg-blue-50/40' : ''
                        }`}
                      >
                        {isManagerOrAdmin && (
                          <td className="py-3.5 px-3 w-10 text-center">
                            <input
                              type="checkbox"
                              disabled={!isSelectable}
                              checked={isChecked}
                              onChange={() => handleToggleVoucher(v.id)}
                              aria-label={`Chọn phiếu ${v.voucherCode}`}
                              className="w-4 h-4 accent-blue-700 cursor-pointer disabled:opacity-40"
                            />
                          </td>
                        )}
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <p className="font-mono font-semibold text-slate-900">
                            {v.voucherCode}
                          </p>
                          <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                            {v.voucherDate || 'Vừa lập'}
                          </p>
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded border ${
                              isReceipt
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-rose-50 text-rose-800 border-rose-200'
                            }`}
                          >
                            {isReceipt ? (
                              <ArrowDownLeft className="w-3 h-3" aria-hidden="true" />
                            ) : (
                              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                            )}
                            <span>{isReceipt ? 'Phiếu thu' : 'Phiếu chi'}</span>
                          </span>
                          <p className="text-xs font-medium text-slate-700 mt-1">
                            {CASH_VOUCHER_CATEGORY_LABELS[v.category] ?? v.category}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-xs">
                          {isCustomerCounterparty ? (
                            <button
                              type="button"
                              onClick={() =>
                                onViewCustomerOrderHistory?.({
                                  customerId: v.customerId ?? null,
                                  name: v.counterpartyName,
                                })
                              }
                              title="Xem lịch sử mua hàng của khách hàng này"
                              className="font-semibold text-blue-800 hover:text-blue-900 hover:underline text-left cursor-pointer"
                            >
                              {v.counterpartyName}
                            </button>
                          ) : (
                            <p className="font-semibold text-slate-900">
                              {v.counterpartyName || '—'}
                            </p>
                          )}
                          {v.relatedCode && (
                            <p className="font-mono text-blue-700 mt-0.5">
                              Mã đơn: {v.relatedCode}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                          {PAYMENT_METHOD_LABELS[v.paymentMethod] ?? v.paymentMethod}
                        </td>
                        <td
                          className={`py-3.5 px-4 text-right font-bold tabular-nums whitespace-nowrap ${
                            isReceipt ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {isReceipt ? '+' : '-'}
                          {formatVnd(v.amount)}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 max-w-[240px]">
                          <p>{v.note || '—'}</p>
                          {v.createdByEmail && (
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              {v.createdByEmail}
                            </p>
                          )}
                        </td>
                        {isManagerOrAdmin && (
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            {confirmDeleteId === v.id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => void handleDeleteVoucher(v)}
                                  className="px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer disabled:opacity-60"
                                >
                                  Xác nhận xóa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                                >
                                  Hủy
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(v.id)}
                                aria-label={`Xóa phiếu ${v.voucherCode}`}
                                className="inline-flex items-center p-1.5 text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </div>
      ) : subTab === 'customer-debt' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
          {customerDebtRows.length === 0 ? (
            <div className="py-12 px-6 text-center">
              <p className="font-display text-base font-semibold text-slate-900">
                Hiện không có khách hàng nào còn công nợ
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[840px] text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <SortableTableHeader
                      columnKey="customerName"
                      label="Khách hàng / Nhóm"
                      sortRules={customerDebtSortRules}
                      onToggleSort={(key) =>
                        setCustomerDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="area"
                      label="Khu vực"
                      sortRules={customerDebtSortRules}
                      onToggleSort={(key) =>
                        setCustomerDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="unpaidOrderCount"
                      label="Đơn chưa thanh toán"
                      align="center"
                      sortRules={customerDebtSortRules}
                      onToggleSort={(key) =>
                        setCustomerDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="totalOrderAmount"
                      label="Tổng đã mua"
                      align="right"
                      sortRules={customerDebtSortRules}
                      onToggleSort={(key) =>
                        setCustomerDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="totalPaidAmount"
                      label="Đã trả"
                      align="right"
                      sortRules={customerDebtSortRules}
                      onToggleSort={(key) =>
                        setCustomerDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="debtAmount"
                      label="Còn nợ"
                      align="right"
                      sortRules={customerDebtSortRules}
                      onToggleSort={(key) =>
                        setCustomerDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <th className="py-3 px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {sortedCustomerDebtRows.map(({ customer, debt }) => (
                    <tr key={customer.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4">
                        {onViewCustomerOrderHistory ? (
                          <button
                            type="button"
                            onClick={() =>
                              onViewCustomerOrderHistory({
                                customerId: customer.id,
                                name: customer.fullName,
                                phone: customer.phone,
                              })
                            }
                            title="Xem lịch sử mua hàng của khách hàng này"
                            className="font-semibold text-blue-800 hover:text-blue-900 hover:underline text-left cursor-pointer"
                          >
                            {customer.fullName || 'Khách hàng'}
                          </button>
                        ) : (
                          <p className="font-semibold text-slate-900">
                            {customer.fullName || 'Khách hàng'}
                          </p>
                        )}
                        <p className="text-xs font-mono text-slate-600">
                          {customer.phone}
                          {customer.customerGroup
                            ? ` · ${customer.customerGroup}`
                            : ''}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        {customer.area || '—'}
                      </td>
                      <td className="py-3.5 px-4 text-center tabular-nums font-semibold text-amber-700">
                        {formatVnNumber(debt.unpaidOrderCount, { maximumFractionDigits: 0 })} đơn
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums text-slate-700">
                        {formatVnd(debt.totalOrderAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums text-emerald-700">
                        {formatVnd(debt.totalPaidAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums font-bold text-rose-700">
                        {formatVnd(debt.debtAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            openCreateModal({
                              voucherType: 'receipt',
                              category: 'customer_debt',
                              customerId: customer.id,
                              counterpartyName: customer.fullName || customer.phone,
                              amount: debt.debtAmount,
                              note: `Thu công nợ khách ${customer.fullName || customer.phone}`,
                            })
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Thu nợ</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
          {supplierDebtRows.length === 0 ? (
            <div className="py-12 px-6 text-center">
              <p className="font-display text-base font-semibold text-slate-900">
                Hiện không còn công nợ phải trả nhà cung cấp
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[840px] text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <SortableTableHeader
                      columnKey="supplierName"
                      label="Nhà cung cấp"
                      sortRules={supplierDebtSortRules}
                      onToggleSort={(key) =>
                        setSupplierDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="area"
                      label="Khu vực / Điều khoản"
                      sortRules={supplierDebtSortRules}
                      onToggleSort={(key) =>
                        setSupplierDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="unpaidPoCount"
                      label="Phiếu chưa trả hết"
                      align="center"
                      sortRules={supplierDebtSortRules}
                      onToggleSort={(key) =>
                        setSupplierDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="totalPurchaseAmount"
                      label="Tổng tiền nhập"
                      align="right"
                      sortRules={supplierDebtSortRules}
                      onToggleSort={(key) =>
                        setSupplierDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="totalPaidAmount"
                      label="Đã trả"
                      align="right"
                      sortRules={supplierDebtSortRules}
                      onToggleSort={(key) =>
                        setSupplierDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="debtAmount"
                      label="Còn nợ NCC"
                      align="right"
                      sortRules={supplierDebtSortRules}
                      onToggleSort={(key) =>
                        setSupplierDebtSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <th className="py-3 px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {sortedSupplierDebtRows.map(({ supplier, debt }) => (
                    <tr key={supplier.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-slate-900">
                          {supplier.name}
                        </p>
                        <p className="text-xs font-mono text-slate-500">
                          {supplier.shortName ? `[${supplier.shortName}] ` : ''}
                          {supplier.phone}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        <p>{supplier.area || '—'}</p>
                        {supplier.paymentTerms && (
                          <p className="text-slate-500">{supplier.paymentTerms}</p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center tabular-nums font-semibold text-amber-700">
                        {formatVnNumber(debt.unpaidPoCount, { maximumFractionDigits: 0 })} phiếu
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums text-slate-700">
                        {formatVnd(debt.totalPurchaseAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums text-emerald-700">
                        {formatVnd(debt.totalPaidAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums font-bold text-rose-700">
                        {formatVnd(debt.debtAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            openCreateModal({
                              voucherType: 'payment',
                              category: 'supplier_debt',
                              supplierId: supplier.id,
                              counterpartyName: supplier.name,
                              amount: debt.debtAmount,
                              note: `Trả công nợ NCC ${supplier.name}`,
                            })
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Chi trả nợ</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Create Voucher Modal */}
      {isCreateOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="voucher-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3
                id="voucher-modal-title"
                className="font-display text-lg font-bold text-slate-900"
              >
                {voucherType === 'receipt'
                  ? 'Lập phiếu thu mới (T)'
                  : 'Lập phiếu chi mới (C)'}
              </h3>
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                aria-label="Đóng biểu mẫu phiếu thu chi"
                className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              noValidate
              onSubmit={(e) => void handleSubmitVoucher(e)}
              className="p-6 space-y-4 overflow-y-auto"
            >
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleVoucherTypeChange('receipt')}
                  className={`min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg border transition-colors cursor-pointer ${
                    voucherType === 'receipt'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Phiếu thu (Thu tiền)
                </button>
                <button
                  type="button"
                  onClick={() => handleVoucherTypeChange('payment')}
                  className={`min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg border transition-colors cursor-pointer ${
                    voucherType === 'payment'
                      ? 'bg-rose-700 text-white border-rose-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Phiếu chi (Chi tiền)
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="voucher-code-input"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Mã phiếu *
                  </label>
                  <input
                    id="voucher-code-input"
                    type="text"
                    required
                    value={voucherCode}
                    placeholder={voucherType === 'receipt' ? 'T6C140830' : 'C6C140830'}
                    onChange={(e) => {
                      setVoucherCode(e.target.value);
                      setIsCodeManual(true);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label
                    htmlFor="voucher-date-input"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Ngày giờ chứng từ
                  </label>
                  <input
                    id="voucher-date-input"
                    type="datetime-local"
                    value={voucherDateLocal}
                    onChange={(e) => setVoucherDateLocal(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="voucher-category-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Hạng mục thu / chi *
                  </label>
                  <select
                    id="voucher-category-select"
                    value={category}
                    onChange={(e) => {
                      const nextCategory = e.target.value as CashVoucherCategory;
                      setCategory(nextCategory);
                      setOrderId('');
                      setPurchaseOrderId('');
                      setRelatedCode('');
                    }}
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    {allowedCategoriesForModal.map((cat) => (
                      <option key={cat} value={cat}>
                        {CASH_VOUCHER_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="voucher-method-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Hình thức thanh toán
                  </label>
                  <select
                    id="voucher-method-select"
                    value={paymentMethod}
                    onChange={(e) =>
                      setPaymentMethod(e.target.value as CashVoucherPaymentMethod)
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="cash">Tiền mặt</option>
                    <option value="transfer">Chuyển khoản</option>
                    <option value="cod">COD / Thu hộ</option>
                  </select>
                </div>
              </div>

              {isCustomerCategory && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <div>
                    <label
                      htmlFor="voucher-customer-select"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      {isCustomerRefundCategory
                        ? 'Chọn khách hàng được hoàn tiền'
                        : 'Chọn khách hàng (để tự động trừ công nợ)'}
                    </label>
                    <select
                      id="voucher-customer-select"
                      value={customerId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setCustomerId(nextId);
                        setOrderId('');
                        const c = customers.find((item) => item.id === nextId);
                        if (c) {
                          const nextName = c.fullName || c.phone;
                          setCounterpartyName(nextName);
                          syncVoucherCodeWithCounterparty(nextName);
                          if (!isCustomerRefundCategory) {
                            const debt =
                              customerDebtMap.get(c.id)?.debtAmount ?? 0;
                            if (debt > 0 && !amountInput) {
                              setAmountInput(String(debt));
                            }
                          }
                        }
                      }}
                      className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="">-- Khách lẻ / Tự nhập tên --</option>
                      {customers.map((c) => {
                        const d = customerDebtMap.get(c.id)?.debtAmount ?? 0;
                        return (
                          <option key={c.id} value={c.id}>
                            {c.fullName || 'Khách hàng'} ({c.phone})
                            {d > 0 ? ` — Nợ: ${formatVnd(d)}` : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {selectableOrdersForModal.length > 0 && (
                    <div>
                      <label
                        htmlFor="voucher-order-select"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        {isCustomerRefundCategory
                          ? 'Gắn vào đơn hàng cần hoàn tiền (tùy chọn)'
                          : 'Gắn trực tiếp vào đơn hàng chưa trả hết (tùy chọn)'}
                      </label>
                      <select
                        id="voucher-order-select"
                        value={orderId}
                        onChange={(e) => {
                          const nextOrderId = e.target.value;
                          setOrderId(nextOrderId);
                          const ord = orders.find((o) => o.id === nextOrderId);
                          if (ord) {
                            setRelatedCode(ord.orderCode);
                            const targetAmount = isCustomerRefundCategory
                              ? getOrderPaidAmount(ord)
                              : getOrderRemainingDebt(ord);
                            if (targetAmount > 0) {
                              setAmountInput(String(targetAmount));
                            }
                            if (!counterpartyName) {
                              const nextName = ord.customerName || ord.phone;
                              setCounterpartyName(nextName);
                              syncVoucherCodeWithCounterparty(nextName);
                            }
                          }
                        }}
                        className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="">
                          {isCustomerRefundCategory
                            ? '-- Không gắn đơn cụ thể (chi hoàn tiền chung) --'
                            : '-- Tự động phân bổ các đơn cũ nhất của khách --'}
                        </option>
                        {selectableOrdersForModal.map((o) => (
                          <option key={o.id ?? o.orderCode} value={o.id ?? ''}>
                            {isCustomerRefundCategory
                              ? `${o.orderCode} · Đã thu ${formatVnd(getOrderPaidAmount(o))}`
                              : `${o.orderCode} · Còn nợ ${formatVnd(getOrderRemainingDebt(o))}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {isSupplierCategory && isManagerOrAdmin && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <div>
                    <label
                      htmlFor="voucher-supplier-select"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      {isSupplierRefundCategory
                        ? 'Chọn nhà cung cấp hoàn tiền'
                        : 'Chọn nhà cung cấp (để tự động trừ nợ NCC)'}
                    </label>
                    <select
                      id="voucher-supplier-select"
                      value={supplierId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setSupplierId(nextId);
                        setPurchaseOrderId('');
                        const s = suppliers.find((item) => item.id === nextId);
                        if (s) {
                          setCounterpartyName(s.name);
                          syncVoucherCodeWithCounterparty(s.name);
                          if (!isSupplierRefundCategory) {
                            const debt =
                              supplierDebtMap.get(s.id)?.debtAmount ?? 0;
                            if (debt > 0 && !amountInput) {
                              setAmountInput(String(debt));
                            }
                          }
                        }
                      }}
                      className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="">-- Chọn nhà cung cấp --</option>
                      {suppliers.map((s) => {
                        const d = supplierDebtMap.get(s.id)?.debtAmount ?? 0;
                        return (
                          <option key={s.id} value={s.id}>
                            {s.name}
                            {d > 0 ? ` — Còn nợ: ${formatVnd(d)}` : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {selectablePosForModal.length > 0 && (
                    <div>
                      <label
                        htmlFor="voucher-po-select"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        {isSupplierRefundCategory
                          ? 'Gắn vào phiếu nhập hàng được NCC hoàn tiền (tùy chọn)'
                          : 'Gắn vào phiếu nhập hàng (tùy chọn)'}
                      </label>
                      <select
                        id="voucher-po-select"
                        value={purchaseOrderId}
                        onChange={(e) => {
                          const nextPoId = e.target.value;
                          setPurchaseOrderId(nextPoId);
                          const po = purchaseOrders.find((p) => p.id === nextPoId);
                          if (po) {
                            setRelatedCode(po.poCode);
                            const targetAmount = isSupplierRefundCategory
                              ? getPurchaseOrderPaidAmount(po)
                              : getPurchaseOrderRemainingDebt(po);
                            if (targetAmount > 0) {
                              setAmountInput(String(targetAmount));
                            }
                            if (!counterpartyName) {
                              setCounterpartyName(po.supplierName);
                              syncVoucherCodeWithCounterparty(po.supplierName);
                            }
                          }
                        }}
                        className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="">
                          {isSupplierRefundCategory
                            ? '-- Không gắn phiếu nhập cụ thể --'
                            : '-- Tự động phân bổ theo phiếu cũ nhất --'}
                        </option>
                        {selectablePosForModal.map((po) => (
                          <option key={po.id ?? po.poCode} value={po.id ?? ''}>
                            {isSupplierRefundCategory
                              ? `${po.poCode} · Đã trả ${formatVnd(getPurchaseOrderPaidAmount(po))}`
                              : `${po.poCode} · Còn nợ ${formatVnd(getPurchaseOrderRemainingDebt(po))}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="voucher-amount-input"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Số tiền (đ) *
                  </label>
                  <input
                    id="voucher-amount-input"
                    type="text"
                    inputMode="numeric"
                    value={amountInput}
                    onChange={(e) =>
                      setAmountInput(sanitizeIntegerVndInput(e.target.value))
                    }
                    placeholder="VD: 500000"
                    className={`w-full min-h-[40px] px-3 py-2 text-sm font-mono font-bold text-slate-900 border border-slate-300 rounded-lg ${NO_SPINNER_CLASS}`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="voucher-counterparty-input"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Tên người nộp / nhận
                  </label>
                  <input
                    id="voucher-counterparty-input"
                    type="text"
                    value={counterpartyName}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setCounterpartyName(nextName);
                      syncVoucherCodeWithCounterparty(nextName);
                    }}
                    placeholder="VD: Chị Lan / Shipper / Điện lực..."
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="voucher-note-input"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Diễn giải / Ghi chú chứng từ
                </label>
                <textarea
                  id="voucher-note-input"
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="VD: Thu tiền công nợ tháng 11, phí gửi xe nhận hàng bến xe..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              {formError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                >
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className={`inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-sm font-semibold text-white rounded-lg cursor-pointer disabled:opacity-60 ${
                    voucherType === 'receipt'
                      ? 'bg-emerald-700 hover:bg-emerald-800'
                      : 'bg-rose-700 hover:bg-rose-800'
                  }`}
                >
                  <Check className="w-4 h-4" aria-hidden="true" />
                  <span>{isSubmitting ? 'Đang lưu...' : 'Lưu phiếu'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
