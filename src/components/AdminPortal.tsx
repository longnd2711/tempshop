import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Briefcase,
  Building2,
  ClipboardList,
  Layers,
  Lock,
  LogOut,
  Package,
  PackagePlus,
  PlusSquare,
  RefreshCw,
  Settings,
  ShieldCheck,
  Truck,
  UserCheck,
  UserCog,
  Users,
  Wallet,
} from 'lucide-react';
import type { BulkOrderAction } from '../lib/supabaseOrders';
import { APP_BUILD_TIME } from '../utils/buildInfo';
import type {
  AdminTab,
  AdminUser,
  CashVoucherRecord,
  CategoryNode,
  CustomerEditRequest,
  CustomerRecord,
  DeletedOrderRecord,
  DeliveryMethod,
  OrderNavigationRequest,
  OrderRecord,
  PaymentMethod,
  PriceTierRecord,
  Product,
  ProductStockFilter,
  ProductTierPriceRecord,
  PurchaseNavigationRequest,
  PurchaseOrderRecord,
  QuickVoucherDraft,
  ShopSettings,
  SupplierRecord,
  UserProfileRecord,
} from '../types/shop';
import {
  canAccessAdminTab,
  canBulkManageShop,
  canManageInventory,
  canManageOverview,
  canManageShopSettings,
  canManageUsers,
  canManageWholesale,
  resolveAllowedAdminTab,
} from '../utils/adminLogic';
import {
  findExpiredPosTabs,
  loadPosTabsState,
  POS_ORDER_AUTO_CLOSE_TIMEOUT_MS,
  savePosTabsState,
} from '../utils/posLogic';
import {
  closeProcessedPosTabs,
  formatPosAutoCloseSummaryMessage,
  processExpiredPosTab,
  type AutoCloseExpiredPosTabOutcome,
} from '../utils/posAutoClose';
import { DEFAULT_SHOP_SETTINGS } from '../utils/shopSettings';
import { upsertAdminProduct } from '../lib/supabaseAdmin';
import { CashbookAdminPanel } from './CashbookAdminPanel';
import { CustomersAdminPanel } from './CustomersAdminPanel';
import { OrdersPage } from './OrdersPage';
import { OverviewAdminPanel } from './OverviewAdminPanel';
import { ProductsAdminPanel } from './ProductsAdminPanel';
import { PurchasesAdminPanel } from './PurchasesAdminPanel';
import { ShopBulkAdminPanel } from './ShopBulkAdminPanel';
import { ShopSettingsAdminPanel } from './ShopSettingsAdminPanel';
import { StaffPosPanel } from './StaffPosPanel';
import { UsersAdminPanel } from './UsersAdminPanel';
import { WholesaleExportPanel } from './WholesaleExportPanel';

interface AdminPortalProps {
  requestedTab: AdminTab;
  adminUser: AdminUser | null;
  isCheckingAuth: boolean;
  onSignIn: (
    email: string,
    password: string,
  ) => Promise<{ ok: boolean; errorMessage?: string }>;
  onSignOut: () => Promise<void>;
  onSelectTab: (tab: AdminTab) => void;
  onBackToShop: () => void;

  orders: OrderRecord[];
  deletedOrders?: DeletedOrderRecord[];
  isLoadingDeletedOrders?: boolean;
  posProducts: Product[];
  isLoadingOrders: boolean;
  ordersNotice?: string;
  onRefreshOrders: () => void;
  onToggleOrderConfirm: (order: OrderRecord) => void;
  onToggleOrderDelivered: (order: OrderRecord) => void;
  onToggleOrderPaid: (order: OrderRecord) => void;
  onCreateOrder: (order: OrderRecord) => Promise<{
    synced: boolean;
    order?: OrderRecord;
    errorMessage?: string;
  }>;
  onUpdateOrder: (order: OrderRecord) => Promise<{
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
  onRestoreDeletedOrder?: (
    deletedOrder: DeletedOrderRecord,
  ) => Promise<{
    ok: boolean;
    restoredOrder?: OrderRecord;
    errorMessage?: string;
  }>;
  onPermanentDeleteDeletedOrder?: (
    deletedOrder: DeletedOrderRecord,
  ) => Promise<{
    ok: boolean;
    errorMessage?: string;
  }>;

  customers: CustomerRecord[];
  isLoadingCustomers: boolean;
  customersNotice?: string;
  onRefreshCustomers: () => Promise<void>;
  onMergeCustomerUnpaidOrders?: (
    customer: CustomerRecord,
    sourceOrders: OrderRecord[],
  ) => Promise<{
    ok: boolean;
    mergedOrder?: OrderRecord;
    deletedCount?: number;
    errorMessage?: string;
  }>;

  adminProducts: Product[];
  adminCategories: CategoryNode[];
  isLoadingAdminProducts: boolean;
  adminProductsNotice?: string;
  onRefreshAdminProducts: () => Promise<void>;
  pendingProductToEdit?: { product: Product; nonce: number } | null;
  onConsumePendingProductToEdit?: () => void;

  purchaseOrders: PurchaseOrderRecord[];
  suppliers: SupplierRecord[];
  isLoadingPurchases: boolean;
  purchasesNotice?: string;
  onRefreshPurchases: () => Promise<void>;
  onRefreshSuppliers: () => Promise<void>;

  cashVouchers: CashVoucherRecord[];
  isLoadingCashbook: boolean;
  cashbookNotice?: string;
  onRefreshCashbook: () => Promise<void>;

  adminUsers: UserProfileRecord[];
  isLoadingUsers: boolean;
  usersNotice?: string;
  onRefreshUsers: () => Promise<void>;

  priceTiers: PriceTierRecord[];
  productTierPrices: ProductTierPriceRecord[];
  isLoadingPriceTiers?: boolean;
  priceTiersNotice?: string;
  onRefreshPriceTiers: () => Promise<void>;
  onCreateWholesaleOrder: (order: OrderRecord) => Promise<{
    synced: boolean;
    errorMessage?: string;
  }>;

  onRefreshBulkData?: () => Promise<void>;
  onRecalculateMetrics?: () => Promise<{
    ok: boolean;
    productsUpdated: number;
    ordersUpdated: number;
    customersUpdated: number;
    purchaseOrdersUpdated: number;
    errorMessage?: string;
  }>;

  shopSettings?: ShopSettings;
  onSaveShopSettings?: (nextSettings: ShopSettings) => Promise<{
    success: boolean;
    savedToSupabase: boolean;
    message: string;
    settings: ShopSettings;
  }>;
}

const TAB_CONFIG: Array<{
  id: AdminTab;
  label: string;
  icon: typeof ClipboardList;
}> = [
  { id: 'overview', label: 'Tổng quan', icon: BarChart3 },
  { id: 'pos', label: 'Bán hàng nhiều đơn', icon: PlusSquare },
  { id: 'orders', label: 'Danh sách đơn & doanh thu', icon: ClipboardList },
  { id: 'wholesale', label: 'Xuất bán buôn', icon: Truck },
  { id: 'customers', label: 'Khách hàng', icon: Users },
  { id: 'products', label: 'Quản lý hàng hóa', icon: Package },
  { id: 'purchases', label: 'Nhập hàng', icon: PackagePlus },
  { id: 'suppliers', label: 'Nhà cung cấp', icon: Building2 },
  { id: 'cashbook', label: 'Thu Chi & Công nợ', icon: Wallet },
  { id: 'users', label: 'Người dùng', icon: UserCog },
  { id: 'bulk', label: 'Quản lý hàng loạt', icon: Layers },
  { id: 'settings', label: 'Cài đặt shop', icon: Settings },
];

export function AdminPortal({
  requestedTab,
  adminUser,
  isCheckingAuth,
  onSignIn,
  onSignOut,
  onSelectTab,
  onBackToShop,
  orders,
  deletedOrders = [],
  isLoadingDeletedOrders = false,
  posProducts,
  isLoadingOrders,
  ordersNotice,
  onRefreshOrders,
  onToggleOrderConfirm,
  onToggleOrderDelivered,
  onToggleOrderPaid,
  onCreateOrder,
  onUpdateOrder,
  onBulkUpdateOrders,
  onBulkDeleteOrders,
  onRestoreDeletedOrder,
  onPermanentDeleteDeletedOrder,
  customers,
  isLoadingCustomers,
  customersNotice,
  onRefreshCustomers,
  onMergeCustomerUnpaidOrders,
  adminProducts,
  adminCategories,
  isLoadingAdminProducts,
  adminProductsNotice,
  onRefreshAdminProducts,
  pendingProductToEdit = null,
  onConsumePendingProductToEdit,
  purchaseOrders,
  suppliers,
  isLoadingPurchases,
  purchasesNotice,
  onRefreshPurchases,
  onRefreshSuppliers,
  cashVouchers,
  isLoadingCashbook,
  cashbookNotice,
  onRefreshCashbook,
  adminUsers,
  isLoadingUsers,
  usersNotice,
  onRefreshUsers,
  priceTiers,
  productTierPrices,
  isLoadingPriceTiers = false,
  priceTiersNotice,
  onRefreshPriceTiers,
  onCreateWholesaleOrder,
  onRefreshBulkData,
  onRecalculateMetrics,
  shopSettings = DEFAULT_SHOP_SETTINGS,
  onSaveShopSettings,
}: AdminPortalProps) {
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isSubmittingLogin, setIsSubmittingLogin] = useState(false);
  const [pendingVoucherDraft, setPendingVoucherDraft] =
    useState<QuickVoucherDraft | null>(null);
  const [pendingOrderNav, setPendingOrderNav] =
    useState<OrderNavigationRequest | null>(null);
  const [pendingPurchaseNav, setPendingPurchaseNav] =
    useState<PurchaseNavigationRequest | null>(null);
  const [pendingProductStockFilter, setPendingProductStockFilter] = useState<{
    stockFilter: ProductStockFilter;
    nonce: number;
  } | null>(null);
  const [posDraftTabCount, setPosDraftTabCount] = useState<number>(
    () => loadPosTabsState().tabs.length,
  );
  const [pendingOrderToLoadForPos, setPendingOrderToLoadForPos] = useState<{
    order: OrderRecord;
    nonce: number;
  } | null>(null);
  const [pendingCustomerToEdit, setPendingCustomerToEdit] =
    useState<CustomerEditRequest | null>(null);
  const [pendingPosAutoCloseNotice, setPendingPosAutoCloseNotice] = useState<{
    type: 'success' | 'warning';
    text: string;
  } | null>(null);

  const handleUpdateProductPriceFromPos = async (
    productId: string,
    newPrice: number,
  ): Promise<{ success: boolean; errorMessage?: string }> => {
    const targetProduct =
      adminProducts.find((p) => p.id === productId) ||
      posProducts.find((p) => p.id === productId);
    if (!targetProduct) {
      return { success: false, errorMessage: 'Không tìm thấy sản phẩm trong hệ thống' };
    }
    const res = await upsertAdminProduct({
      id: targetProduct.id,
      categoryId: targetProduct.categoryId || null,
      sku: targetProduct.sku,
      barcode: targetProduct.barcode || '',
      name: targetProduct.name,
      brand: targetProduct.brand || '',
      sellingPrice: newPrice,
      costPrice: targetProduct.costPrice || 0,
      vatPercent: targetProduct.vatPercent ?? null,
      stockQuantity: targetProduct.stock || 0,
      purchasePackOptions: targetProduct.purchasePackOptions || [],
      minStock: targetProduct.minStock ?? null,
      maxStock: targetProduct.maxStock ?? null,
      baseUnit: targetProduct.baseUnit || targetProduct.unit || 'Cái',
      unit: targetProduct.unit || 'Cái',
      conversionRate: targetProduct.conversionRate || 1,
      variants: targetProduct.variants || [],
      imageUrls: targetProduct.images || (targetProduct.image ? [targetProduct.image] : []),
      isActive: true,
      isFeatured: targetProduct.isFeatured || false,
    });
    if (res.product) {
      await onRefreshAdminProducts?.();
    }
    return {
      success: !res.errorMessage,
      errorMessage: res.errorMessage,
    };
  };

  const currentAdminTab = adminUser
    ? resolveAllowedAdminTab(adminUser.role, requestedTab)
    : null;

  const backgroundAutoCloseRef = useRef({
    orders,
    customers,
    adminUser,
    onCreateOrder,
    onUpdateOrder,
    onRefreshCustomers,
  });
  backgroundAutoCloseRef.current = {
    orders,
    customers,
    adminUser,
    onCreateOrder,
    onUpdateOrder,
    onRefreshCustomers,
  };
  const isRunningBackgroundPosAutoCloseRef = useRef(false);

  useEffect(() => {
    if (!adminUser || currentAdminTab === 'pos') return;
    let isCancelled = false;

    const checkBackgroundPosTabs = async () => {
      if (isRunningBackgroundPosAutoCloseRef.current) return;
      const stored = loadPosTabsState();
      const expired = findExpiredPosTabs(
        stored.tabs,
        Date.now(),
        POS_ORDER_AUTO_CLOSE_TIMEOUT_MS,
      );
      if (expired.length === 0) return;

      isRunningBackgroundPosAutoCloseRef.current = true;
      try {
        const ctx = backgroundAutoCloseRef.current;
        const outcomes: AutoCloseExpiredPosTabOutcome[] = [];
        for (const tab of expired) {
          if (isCancelled) break;
          const outcome = await processExpiredPosTab({
            tab,
            orders: ctx.orders,
            customers: ctx.customers,
            userRole: ctx.adminUser?.role,
            onCreateOrder: ctx.onCreateOrder,
            onUpdateOrder: ctx.onUpdateOrder,
            onRefreshCustomers: ctx.onRefreshCustomers,
          });
          if (outcome) {
            outcomes.push(outcome);
          }
        }
        if (isCancelled || outcomes.length === 0) return;

        const latestStored = loadPosTabsState();
        const nextState = closeProcessedPosTabs({
          tabs: latestStored.tabs,
          activeTabId: latestStored.activeTabId,
          closedTabIds: outcomes.map((o) => o.tabId),
          orders: backgroundAutoCloseRef.current.orders,
          now: new Date(),
        });
        savePosTabsState(nextState.tabs, nextState.activeTabId);
        setPosDraftTabCount(nextState.tabs.length);

        const summary = formatPosAutoCloseSummaryMessage(outcomes);
        if (summary) {
          setPendingPosAutoCloseNotice(summary);
        }
      } finally {
        isRunningBackgroundPosAutoCloseRef.current = false;
      }
    };

    void checkBackgroundPosTabs();
    const interval = window.setInterval(() => {
      void checkBackgroundPosTabs();
    }, 5000);

    return () => {
      isCancelled = true;
      window.clearInterval(interval);
    };
  }, [adminUser, currentAdminTab]);

  const handleOpenOrderInPos = (order: OrderRecord) => {
    setPendingOrderToLoadForPos((prev) => ({
      order,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    onSelectTab('pos');
  };

  const handleOpenCashVoucher = (draft: QuickVoucherDraft) => {
    setPendingVoucherDraft(draft);
    onSelectTab('cashbook');
  };

  const handleViewCustomerOrderHistory = (
    target:
      | CustomerRecord
      | { customerId?: string | null; name?: string; phone?: string },
  ) => {
    const customerId = 'id' in target ? target.id : (target.customerId ?? null);
    const fullName = 'fullName' in target ? target.fullName : (target.name ?? '');
    const phone = target.phone ?? '';
    const queryValue = customerId ? '' : phone.trim() || fullName.trim();
    const labelValue =
      [fullName.trim(), phone.trim()].filter(Boolean).join(' · ') || 'Khách hàng';
    setPendingOrderNav({
      customerId,
      customerPhone: phone.trim(),
      query: queryValue,
      label: labelValue,
      confirmFilter: 'all',
      deliveryFilter: 'all',
      payFilter: 'all',
      resetDates: true,
      nonce: Date.now(),
    });
    onSelectTab('orders');
  };

  const handleEditOrderCustomer = (order: OrderRecord) => {
    setPendingCustomerToEdit((prev) => ({
      customerId: order.customerId ?? null,
      customerName: order.customerName,
      phone: order.phone,
      address: order.address,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    onSelectTab('customers');
  };

  const handleNavigateOrders = (req: Omit<OrderNavigationRequest, 'nonce'>) => {
    setPendingOrderNav({ ...req, nonce: Date.now() });
    onSelectTab('orders');
  };

  const handleNavigatePurchases = (
    req: Omit<PurchaseNavigationRequest, 'nonce'>,
  ) => {
    setPendingPurchaseNav({ ...req, nonce: Date.now() });
    onSelectTab('purchases');
  };

  const handleNavigateProducts = (stockFilter: ProductStockFilter) => {
    setPendingProductStockFilter({ stockFilter, nonce: Date.now() });
    onSelectTab('products');
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!loginEmail.trim() || !loginPassword) {
      setLoginError('Vui lòng nhập đầy đủ email và mật khẩu.');
      return;
    }
    setLoginError(null);
    setIsSubmittingLogin(true);
    try {
      const res = await onSignIn(loginEmail, loginPassword);
      if (!res.ok) {
        setLoginError(res.errorMessage ?? 'Đăng nhập không thành công.');
      } else {
        setLoginPassword('');
      }
    } finally {
      setIsSubmittingLogin(false);
    }
  };

  if (isCheckingAuth) {
    return (
      <section className="py-12 min-h-[70vh]">
        <div className="max-w-md mx-auto px-4">
          <div className="p-8 bg-white border border-slate-200 rounded-2xl text-center">
            <p className="text-sm text-slate-600">
              Đang kiểm tra phiên đăng nhập Trang quản lý...
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (!adminUser) {
    return (
      <section id="admin-login" className="py-10 sm:py-16 min-h-[70vh]">
        <div className="max-w-md mx-auto px-4">
          <button
            type="button"
            onClick={onBackToShop}
            className="inline-flex items-center gap-1.5 min-h-[38px] text-sm font-medium text-blue-700 hover:text-blue-800 cursor-pointer mb-4"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Quay lại trang cửa hàng</span>
          </button>

          <div className="p-6 sm:p-8 bg-white border border-slate-200 rounded-2xl shadow-xs">
            <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center mb-4">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </div>

            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              Đăng nhập Trang quản lý
            </h1>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Nhân viên (<strong>staff</strong>) quản lý đơn hàng và khách hàng. Quản lý (<strong>manager</strong>) có thêm quyền xuất bán buôn, hàng hóa và nhập hàng (không xem/sửa người dùng). Quản trị (<strong>admin</strong>) có toàn quyền hệ thống.
            </p>

            <form
              onSubmit={(e) => void handleLoginSubmit(e)}
              noValidate
              className="mt-6 space-y-4"
            >
              <div>
                <label
                  htmlFor="admin-email"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Email tài khoản
                </label>
                <input
                  id="admin-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="staff@vpphuonglong.vn"
                  className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-password"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Mật khẩu
                </label>
                <input
                  id="admin-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Nhập mật khẩu"
                  className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
                />
              </div>

              {loginError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                >
                  {loginError}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmittingLogin}
                className="w-full min-h-[44px] px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                {isSubmittingLogin ? 'Đang đăng nhập...' : 'Đăng nhập Trang quản lý'}
              </button>
            </form>
          </div>
        </div>
      </section>
    );
  }

  const activeTab = resolveAllowedAdminTab(adminUser.role, requestedTab);
  const isDeniedRequestedTab = !canAccessAdminTab(adminUser.role, requestedTab);

  return (
    <section
      id="admin-portal"
      className="py-4 md:py-10 lg:py-12 min-h-[70vh]"
    >
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 space-y-4 md:space-y-6">
        <div className="hidden md:flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <button
              type="button"
              onClick={onBackToShop}
              className="inline-flex items-center gap-1.5 min-h-[38px] text-sm font-medium text-blue-700 hover:text-blue-800 cursor-pointer mb-2"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Quay lại trang cửa hàng</span>
            </button>

            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Trang quản lý
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <span>
                Tài khoản:{' '}
                <strong className="font-medium text-slate-900">
                  {adminUser.email}
                </strong>
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold rounded-md border ${
                  adminUser.role === 'admin'
                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                    : adminUser.role === 'manager'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                {adminUser.role === 'admin' ? (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Quản trị (Admin)</span>
                  </>
                ) : adminUser.role === 'manager' ? (
                  <>
                    <Briefcase className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Quản lý (Manager)</span>
                  </>
                ) : (
                  <>
                    <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Nhân viên (Staff)</span>
                  </>
                )}
              </span>
            </div>
          </div>

          <div className="flex flex-col items-start sm:items-end gap-1 shrink-0 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[40px] px-4 py-2 text-sm font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Đăng xuất</span>
            </button>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums select-none">
              {APP_BUILD_TIME}
            </span>
          </div>
        </div>

        <nav
          role="tablist"
          aria-label="Chức năng Trang quản lý"
          className="hidden md:flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3"
        >
          {TAB_CONFIG.filter((tab) =>
            canAccessAdminTab(adminUser.role, tab.id),
          ).map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={isSelected}
                onClick={() => onSelectTab(tab.id)}
                className={`inline-flex items-center gap-2 min-h-[42px] px-4 py-2 text-sm font-semibold rounded-lg border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {isDeniedRequestedTab && (
          <div
            role="alert"
            className="px-4 py-3 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg"
          >
            {adminUser.role === 'manager' ? (
              <>
                Tài khoản Quản lý (<strong>manager</strong>) không có quyền truy cập{' '}
                <strong>Người dùng</strong>, <strong>Quản lý hàng loạt</strong> hoặc{' '}
                <strong>Cài đặt shop</strong>. Các mục này chỉ dành cho Quản trị (
                <strong>admin</strong>).
              </>
            ) : (
              <>
                Tài khoản nhân viên (<strong>staff</strong>) chỉ có quyền truy cập{' '}
                <strong>Bán hàng nhiều đơn</strong>,{' '}
                <strong>Danh sách đơn &amp; doanh thu</strong>,{' '}
                <strong>Khách hàng</strong> và <strong>Thu Chi &amp; Công nợ</strong>. Các mục{' '}
                <strong>Tổng quan</strong>,{' '}
                <strong>Xuất bán buôn</strong>,{' '}
                <strong>Quản lý hàng hóa</strong>, <strong>Nhập hàng</strong>,{' '}
                <strong>Người dùng</strong>, <strong>Quản lý hàng loạt</strong> và{' '}
                <strong>Cài đặt shop</strong> không nằm trong quyền của nhân viên.
              </>
            )}
          </div>
        )}

        {activeTab === 'overview' && canManageOverview(adminUser.role) && (
          <OverviewAdminPanel
            orders={orders}
            purchaseOrders={purchaseOrders}
            cashVouchers={cashVouchers}
            products={adminProducts.length > 0 ? adminProducts : posProducts}
            customers={customers}
            suppliers={suppliers}
            isLoading={
              isLoadingOrders ||
              isLoadingPurchases ||
              isLoadingCashbook ||
              isLoadingAdminProducts ||
              isLoadingCustomers
            }
            onRecalculateMetrics={onRecalculateMetrics}
            onNavigateOrders={handleNavigateOrders}
            onNavigatePurchases={handleNavigatePurchases}
            onNavigateProducts={handleNavigateProducts}
            onOpenCashVoucher={handleOpenCashVoucher}
            onViewCustomerOrderHistory={handleViewCustomerOrderHistory}
          />
        )}

        {activeTab === 'pos' && (
          <div id="pos-management" className="md:space-y-4">
            <div className="hidden md:flex md:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                  Bán hàng nhiều đơn ({posDraftTabCount})
                </h2>
                <p className="mt-0.5 text-sm text-slate-600">
                  Lên đơn nhanh nhiều tab song song, quét mã vạch và xử lý danh sách đơn hàng chưa hoàn tất ở ngay bên dưới.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectTab('orders')}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ClipboardList className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Danh sách đơn &amp; doanh thu</span>
                </button>
                <button
                  type="button"
                  onClick={onRefreshOrders}
                  disabled={isLoadingOrders}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-4 h-4 shrink-0 ${isLoadingOrders ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{isLoadingOrders ? 'Đang tải...' : 'Làm mới đơn'}</span>
                </button>
              </div>
            </div>

            <StaffPosPanel
              products={posProducts}
              categories={adminCategories}
              customers={customers}
              orders={orders}
              deletedOrders={deletedOrders}
              userRole={adminUser.role}
              shopSettings={shopSettings}
              pendingOrderToLoad={pendingOrderToLoadForPos}
              onConsumePendingOrderToLoad={() => setPendingOrderToLoadForPos(null)}
              onCreateOrder={onCreateOrder}
              onUpdateOrder={onUpdateOrder}
              onRestoreDeletedOrder={onRestoreDeletedOrder}
              onMergeCustomerUnpaidOrders={onMergeCustomerUnpaidOrders}
              onRefreshOrders={onRefreshOrders}
              isRefreshingOrders={isLoadingOrders}
              onRefreshCustomers={onRefreshCustomers}
              onDraftTabCountChange={setPosDraftTabCount}
              onViewCustomerOrderHistory={(order) =>
                handleViewCustomerOrderHistory(order)
              }
              autoCloseNotice={pendingPosAutoCloseNotice}
              onConsumeAutoCloseNotice={() => setPendingPosAutoCloseNotice(null)}
              onUpdateProductPrice={handleUpdateProductPriceFromPos}
            />
          </div>
        )}

        {activeTab === 'orders' && (
          <OrdersPage
            orders={orders}
            customers={customers}
            deletedOrders={deletedOrders}
            isLoadingDeletedOrders={isLoadingDeletedOrders}
            products={posProducts}
            categories={adminCategories}
            userRole={adminUser.role}
            shopSettings={shopSettings}
            isLoading={isLoadingOrders}
            notice={ordersNotice}
            onRefresh={onRefreshOrders}
            onBackToShop={onBackToShop}
            onOpenPos={() => onSelectTab('pos')}
            onOpenOrderInPos={handleOpenOrderInPos}
            onToggleConfirm={onToggleOrderConfirm}
            onToggleDelivered={onToggleOrderDelivered}
            onTogglePaid={onToggleOrderPaid}
            onCreateOrder={onCreateOrder}
            onBulkUpdateOrders={onBulkUpdateOrders}
            onBulkDeleteOrders={onBulkDeleteOrders}
            onMergeCustomerUnpaidOrders={onMergeCustomerUnpaidOrders}
            onRestoreDeletedOrder={onRestoreDeletedOrder}
            onPermanentDeleteDeletedOrder={onPermanentDeleteDeletedOrder}
            onOpenCashVoucher={handleOpenCashVoucher}
            onViewCustomerOrderHistory={handleViewCustomerOrderHistory}
            onEditOrderCustomer={handleEditOrderCustomer}
            pendingCustomerFilter={pendingOrderNav}
            onClearPendingCustomerFilter={() => setPendingOrderNav(null)}
          />
        )}

        {activeTab === 'wholesale' && canManageWholesale(adminUser.role) && (
          <WholesaleExportPanel
            products={adminProducts.length > 0 ? adminProducts : posProducts}
            customers={customers}
            orders={orders}
            userRole={adminUser.role}
            shopSettings={shopSettings}
            priceTiers={priceTiers}
            productTierPrices={productTierPrices}
            isLoading={isLoadingPriceTiers || isLoadingAdminProducts}
            notice={priceTiersNotice}
            onCreateWholesaleOrder={onCreateWholesaleOrder}
            onBulkUpdateOrders={onBulkUpdateOrders}
            onBulkDeleteOrders={onBulkDeleteOrders}
            onRefreshOrders={onRefreshOrders}
            onRefreshPriceTiers={onRefreshPriceTiers}
            onRefreshProducts={onRefreshAdminProducts}
            onViewCustomerOrderHistory={handleViewCustomerOrderHistory}
          />
        )}

        {activeTab === 'customers' && (
          <CustomersAdminPanel
            customers={customers}
            orders={orders}
            priceTiers={priceTiers}
            userRole={adminUser.role}
            isLoading={isLoadingCustomers}
            notice={customersNotice}
            onRefresh={onRefreshCustomers}
            onOpenCashVoucher={handleOpenCashVoucher}
            onViewCustomerOrderHistory={handleViewCustomerOrderHistory}
            pendingCustomerToEdit={pendingCustomerToEdit}
            onConsumePendingCustomerToEdit={() => setPendingCustomerToEdit(null)}
            onMergeCustomerUnpaidOrders={onMergeCustomerUnpaidOrders}
          />
        )}

        {activeTab === 'products' && canManageInventory(adminUser.role) && (
          <ProductsAdminPanel
            products={adminProducts}
            categories={adminCategories}
            userRole={adminUser.role}
            isLoading={isLoadingAdminProducts}
            notice={adminProductsNotice}
            pendingProductToEdit={pendingProductToEdit}
            onConsumePendingProductToEdit={onConsumePendingProductToEdit}
            pendingStockFilter={pendingProductStockFilter}
            onConsumePendingStockFilter={() =>
              setPendingProductStockFilter(null)
            }
            onRefresh={onRefreshAdminProducts}
          />
        )}

        {activeTab === 'purchases' && canManageInventory(adminUser.role) && (
          <PurchasesAdminPanel
            purchaseOrders={purchaseOrders}
            suppliers={suppliers}
            products={adminProducts}
            categories={adminCategories}
            cashVouchers={cashVouchers}
            userRole={adminUser.role}
            isLoading={isLoadingPurchases}
            notice={purchasesNotice}
            pendingNavigation={pendingPurchaseNav}
            onConsumePendingNavigation={() => setPendingPurchaseNav(null)}
            onRefresh={onRefreshPurchases}
            onRefreshProducts={onRefreshAdminProducts}
            onRefreshSuppliers={onRefreshSuppliers}
            onRefreshCashbook={onRefreshCashbook}
            onOpenCashVoucher={handleOpenCashVoucher}
          />
        )}

        {activeTab === 'suppliers' && canManageInventory(adminUser.role) && (
          <PurchasesAdminPanel
            purchaseOrders={purchaseOrders}
            suppliers={suppliers}
            products={adminProducts}
            categories={adminCategories}
            cashVouchers={cashVouchers}
            userRole={adminUser.role}
            isLoading={isLoadingPurchases}
            notice={purchasesNotice}
            pendingNavigation={{ subTab: 'suppliers', nonce: 1 }}
            onConsumePendingNavigation={() => {}}
            onRefresh={onRefreshPurchases}
            onRefreshProducts={onRefreshAdminProducts}
            onRefreshSuppliers={onRefreshSuppliers}
            onRefreshCashbook={onRefreshCashbook}
            onOpenCashVoucher={handleOpenCashVoucher}
          />
        )}

        {activeTab === 'cashbook' && (
          <CashbookAdminPanel
            vouchers={cashVouchers}
            orders={orders}
            customers={customers}
            purchaseOrders={purchaseOrders}
            suppliers={suppliers}
            userRole={adminUser.role}
            currentUserEmail={adminUser.email}
            isLoading={isLoadingCashbook}
            notice={cashbookNotice}
            initialDraft={pendingVoucherDraft}
            onConsumeInitialDraft={() => setPendingVoucherDraft(null)}
            onRefresh={onRefreshCashbook}
            onViewCustomerOrderHistory={handleViewCustomerOrderHistory}
          />
        )}

        {activeTab === 'users' && canManageUsers(adminUser.role) && (
          <UsersAdminPanel
            users={adminUsers}
            currentUser={adminUser}
            isLoading={isLoadingUsers}
            notice={usersNotice}
            onRefresh={onRefreshUsers}
          />
        )}

        {activeTab === 'bulk' && canBulkManageShop(adminUser.role) && (
          <ShopBulkAdminPanel
            orders={orders}
            purchaseOrders={purchaseOrders}
            customers={customers}
            products={adminProducts.length > 0 ? adminProducts : posProducts}
            cashVouchers={cashVouchers}
            isLoading={
              isLoadingOrders ||
              isLoadingPurchases ||
              isLoadingCustomers ||
              isLoadingAdminProducts ||
              isLoadingCashbook
            }
            onViewCustomerOrderHistory={handleViewCustomerOrderHistory}
            onRefreshAll={async () => {
              if (onRefreshBulkData) {
                await onRefreshBulkData();
                return;
              }
              await Promise.all([
                onRefreshCustomers(),
                onRefreshPurchases(),
                onRefreshAdminProducts(),
                onRefreshCashbook(),
              ]);
              onRefreshOrders();
            }}
          />
        )}

        {activeTab === 'settings' && canManageShopSettings(adminUser.role) && (
          <ShopSettingsAdminPanel
            settings={shopSettings}
            onSaveSettings={
              onSaveShopSettings ??
              (async (nextSettings) => ({
                success: false,
                savedToSupabase: false,
                message: 'Chưa kết nối trình lưu cài đặt shop.',
                settings: nextSettings,
              }))
            }
          />
        )}
      </div>
    </section>
  );
}
