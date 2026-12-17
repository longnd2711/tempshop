import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import { AdminPortal } from './components/AdminPortal';
import { CartDrawer } from './components/CartDrawer';
import { CatalogSection } from './components/CatalogSection';
import { FloatingContactButtons } from './components/FloatingContactButtons';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { HeroSection } from './components/HeroSection';
import { ProductModal } from './components/ProductModal';
import { StoreInfoSection } from './components/StoreInfoSection';
import { PRODUCTS } from './data/catalog';
import {
  createCashVoucherInSupabase,
  createWholesaleOrderInSupabase,
  fetchAdminCategories,
  fetchAdminCustomers,
  fetchAdminProducts,
  fetchAdminSuppliers,
  fetchAdminUsers,
  fetchCashVouchers,
  fetchPriceTiers,
  fetchProductTierPrices,
  fetchPurchaseOrders,
  getAdminSessionUser,
  onAdminUserAuthChange,
  recalculateShopMetricsInSupabase,
  signInAdminUser,
  signOutAdminUser,
} from './lib/supabaseAdmin';
import {
  bulkDeleteOrdersAutoStockInSupabase,
  bulkUpdateOrdersInSupabase,
  createOrderInSupabase,
  fetchDeletedOrdersFromSupabase,
  fetchOrdersFromSupabase,
  loadStoredDeletedOrders,
  loadStoredOrders,
  permanentlyDeleteDeletedOrderInSupabase,
  restoreDeletedOrderInSupabase,
  saveStoredDeletedOrders,
  saveStoredOrders,
  updateOrderInSupabase,
  updateOrderStatusInSupabase,
  type BulkOrderAction,
} from './lib/supabaseOrders';
import {
  BACKGROUND_SYNC_INTERVAL_MS,
  fetchCatalogFromSupabase,
  loadCachedCatalog,
  saveCachedCatalog,
} from './lib/supabaseProducts';
import { subscribeToLoggedInRealtimeChanges } from './lib/supabaseRealtime';
import {
  fetchShopSettingsFromSupabase,
  loadCachedShopSettings,
  saveShopSettingsToSupabase,
} from './lib/supabaseSettings';
import type {
  AdminTab,
  AdminUser,
  CartItem,
  CashVoucherRecord,
  CategoryId,
  CategoryNode,
  CustomerRecord,
  DeletedOrderRecord,
  DeliveryMethod,
  OrderLifecycleStatus,
  OrderRecord,
  PaymentMethod,
  PriceTierRecord,
  Product,
  ProductTierPriceRecord,
  PurchaseOrderRecord,
  ShopSettings,
  SortOption,
  SupplierRecord,
  UserProfileRecord,
} from './types/shop';
import {
  buildMergedUnpaidOrder,
  canDeleteOrdersForRole,
  canManageInventory,
  canManageUsers,
  canPermanentlyDeleteDeletedOrdersForRole,
  canRestoreDeletedOrdersForRole,
  canRoleRunBulkOrderAction,
  generateVoucherCode,
  getCustomerMergeableUnpaidOrders,
  getOrderPermissionLockReason,
  getOrderStatusTransitionError,
  normalizeOrderVoucherPaymentMethod,
  parseAdminRouteFromHash,
  resolveAllowedAdminTab,
  scrubOrderCostPricesForRole,
  scrubProductCostPricesForRole,
} from './utils/adminLogic';
import { deriveOrderLifecycleStatus } from './utils/posLogic';
import {
  applyRealtimeOrderRowPatch,
  type RealtimeSyncDomain,
} from './utils/realtimeLogic';
import {
  calculateCartSummary,
  clampCartQuantity,
  clampOrderQuantity,
  extractTopCategories,
  filterAndSortProducts,
  formatVnNumber,
  formatVnd,
  MAX_ORDER_QUANTITY,
  resolveMatchingCategory,
  resolveSellingPackOption,
  type EffectiveSellingPackOption,
} from './utils/shopLogic';

const CART_STORAGE_KEY = 'tiem_an_nhien_cart_v1';
const LAST_ORDER_STORAGE_KEY = 'tiem_an_nhien_last_order_v1';

function getRouteStateFromHash(): { page: 'shop' | 'admin'; tab: AdminTab } {
  if (typeof window === 'undefined') return { page: 'shop', tab: 'orders' };
  return parseAdminRouteFromHash(window.location.hash);
}

function loadStoredCart(): CartItem[] {
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadLastOrder(): OrderRecord | null {
  try {
    const raw = window.localStorage.getItem(LAST_ORDER_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as OrderRecord;
  } catch {
    return null;
  }
}

export default function App() {
  const initialCache = useMemo(() => loadCachedCatalog(), []);
  const initialRoute = useMemo(() => getRouteStateFromHash(), []);

  const [currentPage, setCurrentPage] = useState<'shop' | 'admin'>(
    initialRoute.page,
  );
  const [adminTab, setAdminTab] = useState<AdminTab>(initialRoute.tab);

  const [catalogProducts, setCatalogProducts] = useState<Product[]>(
    () => initialCache?.products ?? PRODUCTS,
  );
  const [categoryTree, setCategoryTree] = useState<CategoryNode[]>(
    () => initialCache?.categories ?? [],
  );
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogNotice, setCatalogNotice] = useState<string | undefined>(
    undefined,
  );

  const [adminUser, setAdminUser] = useState<AdminUser | null>(null);
  const adminUserRef = useRef<AdminUser | null>(adminUser);
  adminUserRef.current = adminUser;
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);

  const [orders, setOrders] = useState<OrderRecord[]>(loadStoredOrders);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [ordersNotice, setOrdersNotice] = useState<string | undefined>(
    undefined,
  );
  const [deletedOrders, setDeletedOrders] = useState<DeletedOrderRecord[]>(
    loadStoredDeletedOrders,
  );
  const [isLoadingDeletedOrders, setIsLoadingDeletedOrders] = useState(false);

  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [isLoadingCustomers, setIsLoadingCustomers] = useState(false);
  const [customersNotice, setCustomersNotice] = useState<string | undefined>(
    undefined,
  );

  const [adminCategories, setAdminCategories] = useState<CategoryNode[]>([]);
  const [adminProducts, setAdminProducts] = useState<Product[]>([]);
  const [isLoadingAdminProducts, setIsLoadingAdminProducts] = useState(false);
  const [adminProductsNotice, setAdminProductsNotice] = useState<
    string | undefined
  >(undefined);

  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRecord[]>(
    [],
  );
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [isLoadingPurchases, setIsLoadingPurchases] = useState(false);
  const [purchasesNotice, setPurchasesNotice] = useState<string | undefined>(
    undefined,
  );

  const [cashVouchers, setCashVouchers] = useState<CashVoucherRecord[]>([]);
  const [isLoadingCashbook, setIsLoadingCashbook] = useState(false);
  const [cashbookNotice, setCashbookNotice] = useState<string | undefined>(
    undefined,
  );

  const [adminUsers, setAdminUsers] = useState<UserProfileRecord[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);
  const [usersNotice, setUsersNotice] = useState<string | undefined>(undefined);

  const [priceTiers, setPriceTiers] = useState<PriceTierRecord[]>([]);
  const [productTierPrices, setProductTierPrices] = useState<
    ProductTierPriceRecord[]
  >([]);
  const [isLoadingPriceTiers, setIsLoadingPriceTiers] = useState(false);
  const [priceTiersNotice, setPriceTiersNotice] = useState<string | undefined>(
    undefined,
  );

  const initialShopSettings = useMemo(() => loadCachedShopSettings(), []);
  const [selectedCategory, setSelectedCategory] = useState<CategoryId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>(
    () => initialShopSettings.defaultCatalogSort ?? 'popular',
  );
  const hasUserChangedSortRef = useRef(false);

  const [cartItems, setCartItems] = useState<CartItem[]>(loadStoredCart);
  const [lastOrder, setLastOrder] = useState<OrderRecord | null>(loadLastOrder);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [activeProduct, setActiveProduct] = useState<Product | null>(null);
  const [pendingProductToEdit, setPendingProductToEdit] = useState<{
    product: Product;
    nonce: number;
  } | null>(null);
  const [shopSettings, setShopSettings] = useState<ShopSettings>(
    initialShopSettings,
  );

  useEffect(() => {
    let mounted = true;
    void fetchShopSettingsFromSupabase().then((settings) => {
      if (mounted) {
        setShopSettings(settings);
        if (!hasUserChangedSortRef.current && settings.defaultCatalogSort) {
          setSortBy(settings.defaultCatalogSort);
        }
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (shopSettings.pageTitle) {
      document.title = shopSettings.pageTitle;
      const ogTitle = document.querySelector('meta[property="og:title"]');
      if (ogTitle) {
        ogTitle.setAttribute('content', shopSettings.pageTitle);
      }
    }
    if (shopSettings.pageDescription) {
      const metaDesc = document.querySelector('meta[name="description"]');
      if (metaDesc) {
        metaDesc.setAttribute('content', shopSettings.pageDescription);
      }
      const ogDesc = document.querySelector('meta[property="og:description"]');
      if (ogDesc) {
        ogDesc.setAttribute('content', shopSettings.pageDescription);
      }
    }
  }, [shopSettings.pageTitle, shopSettings.pageDescription]);

  useEffect(() => {
    const onHashChange = () => {
      const next = getRouteStateFromHash();
      setCurrentPage(next.page);
      setAdminTab(next.tab);
      if (next.page === 'admin') {
        setActiveProduct(null);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const syncCatalog = useCallback(async (showSpinner: boolean) => {
    if (showSpinner) {
      setIsLoadingCatalog(true);
    }
    try {
      const result = await fetchCatalogFromSupabase();
      if (result.source === 'supabase') {
        setCatalogProducts(result.products);
        setCategoryTree(result.categories ?? []);
        setCatalogNotice(undefined);
        saveCachedCatalog({
          products: result.products,
          categories: result.categories,
          syncedAt: result.syncedAt,
          source: 'supabase',
        });
      } else {
        const existingCache = loadCachedCatalog();
        if (existingCache && existingCache.source === 'supabase') {
          setCatalogProducts(existingCache.products);
          setCategoryTree(existingCache.categories ?? []);
        } else {
          setCatalogProducts(result.products);
          setCategoryTree(result.categories ?? []);
          saveCachedCatalog({
            products: result.products,
            categories: result.categories,
            syncedAt: result.syncedAt,
            source: 'demo',
          });
        }
        setCatalogNotice(result.errorMessage);
      }
    } finally {
      if (showSpinner) {
        setIsLoadingCatalog(false);
      }
    }
  }, []);

  const syncOrders = useCallback(
    async (
      roleOverride?: AdminUser['role'],
      options?: { silent?: boolean },
    ) => {
      const showSpinner = !options?.silent;
      if (showSpinner) {
        setIsLoadingOrders(true);
      }
      try {
        const effectiveRole = roleOverride ?? adminUserRef.current?.role;
        const result = await fetchOrdersFromSupabase(effectiveRole);
        setOrders(
          effectiveRole
            ? scrubOrderCostPricesForRole(result.orders, effectiveRole)
            : result.orders,
        );
        setOrdersNotice(result.errorMessage);
      } finally {
        if (showSpinner) {
          setIsLoadingOrders(false);
        }
      }
    },
    [],
  );

  const syncDeletedOrders = useCallback(
    async (
      roleOverride?: AdminUser['role'],
      options?: { silent?: boolean },
    ) => {
      const effectiveRole = roleOverride ?? adminUserRef.current?.role;
      if (!canRestoreDeletedOrdersForRole(effectiveRole)) {
        setDeletedOrders([]);
        return;
      }
      const showSpinner = !options?.silent;
      if (showSpinner) {
        setIsLoadingDeletedOrders(true);
      }
      try {
        const result = await fetchDeletedOrdersFromSupabase();
        setDeletedOrders(result.deletedOrders);
      } finally {
        if (showSpinner) {
          setIsLoadingDeletedOrders(false);
        }
      }
    },
    [],
  );

  const syncCustomers = useCallback(async (options?: { silent?: boolean }) => {
    const showSpinner = !options?.silent;
    if (showSpinner) {
      setIsLoadingCustomers(true);
    }
    try {
      const res = await fetchAdminCustomers();
      setCustomers(res.customers);
      setCustomersNotice(res.errorMessage);
    } finally {
      if (showSpinner) {
        setIsLoadingCustomers(false);
      }
    }
  }, []);

  const syncAdminInventory = useCallback(async (options?: { silent?: boolean }) => {
    const showSpinner = !options?.silent;
    if (showSpinner) {
      setIsLoadingAdminProducts(true);
    }
    try {
      const catRes = await fetchAdminCategories();
      setAdminCategories(catRes.categories);

      const prodRes = await fetchAdminProducts(catRes.categories);
      setAdminProducts(prodRes.products);
      setAdminProductsNotice(prodRes.errorMessage ?? catRes.errorMessage);
    } finally {
      if (showSpinner) {
        setIsLoadingAdminProducts(false);
      }
    }
  }, []);

  const syncSuppliers = useCallback(async () => {
    const res = await fetchAdminSuppliers();
    setSuppliers(res.suppliers);
    if (res.errorMessage) {
      setPurchasesNotice((prev) => prev || res.errorMessage);
    }
  }, []);

  const syncPurchaseOrders = useCallback(async () => {
    setIsLoadingPurchases(true);
    try {
      const [poRes, supRes] = await Promise.all([
        fetchPurchaseOrders(),
        fetchAdminSuppliers(),
      ]);
      setPurchaseOrders(poRes.purchaseOrders);
      setSuppliers(supRes.suppliers);
      setPurchasesNotice(poRes.errorMessage ?? supRes.errorMessage);
    } finally {
      setIsLoadingPurchases(false);
    }
  }, []);

  const syncCashVouchers = useCallback(
    async (
      roleOverride?: AdminUser['role'],
      emailOverride?: string | null,
      options?: { silent?: boolean },
    ) => {
      const showSpinner = !options?.silent;
      if (showSpinner) {
        setIsLoadingCashbook(true);
      }
      try {
        const effectiveRole = roleOverride ?? adminUserRef.current?.role;
        const effectiveEmail =
          emailOverride !== undefined
            ? emailOverride
            : adminUserRef.current?.email;
        const res = await fetchCashVouchers(effectiveRole, effectiveEmail);
        setCashVouchers(res.vouchers);
        setCashbookNotice(res.errorMessage);
      } finally {
        if (showSpinner) {
          setIsLoadingCashbook(false);
        }
      }
    },
    [],
  );

  const syncAdminUsers = useCallback(async () => {
    setIsLoadingUsers(true);
    try {
      const res = await fetchAdminUsers();
      setAdminUsers(res.users);
      setUsersNotice(res.errorMessage);
    } finally {
      setIsLoadingUsers(false);
    }
  }, []);

  const syncPriceTiers = useCallback(async () => {
    setIsLoadingPriceTiers(true);
    try {
      const [tiersRes, prodPricesRes] = await Promise.all([
        fetchPriceTiers(),
        fetchProductTierPrices(),
      ]);
      setPriceTiers(tiersRes.priceTiers);
      setProductTierPrices(prodPricesRes.productTierPrices);
      setPriceTiersNotice(tiersRes.errorMessage ?? prodPricesRes.errorMessage);
    } finally {
      setIsLoadingPriceTiers(false);
    }
  }, []);

  const syncAuthorizedDataForUser = useCallback(
    async (user: AdminUser | null) => {
      if (!user) {
        setCustomers([]);
        setAdminCategories([]);
        setAdminProducts([]);
        setPurchaseOrders([]);
        setSuppliers([]);
        setCashVouchers([]);
        setAdminUsers([]);
        setPriceTiers([]);
        setProductTierPrices([]);
        setDeletedOrders([]);
        return;
      }

      const canViewDeleted = canRestoreDeletedOrdersForRole(user.role);
      if (!canViewDeleted) {
        setDeletedOrders([]);
      }

      await Promise.all([
        syncOrders(user.role),
        ...(canViewDeleted ? [syncDeletedOrders(user.role)] : []),
        syncCustomers(),
        syncCashVouchers(user.role, user.email),
        syncPriceTiers(),
      ]);
      const inventoryAllowed = canManageInventory(user.role);
      const usersAllowed = canManageUsers(user.role);

      const extraTasks: Promise<void>[] = [];
      if (inventoryAllowed) {
        extraTasks.push(syncAdminInventory(), syncPurchaseOrders());
      } else {
        setAdminCategories([]);
        setAdminProducts([]);
        setPurchaseOrders([]);
        setSuppliers([]);
      }

      if (usersAllowed) {
        extraTasks.push(syncAdminUsers());
      } else {
        setAdminUsers([]);
      }

      if (extraTasks.length > 0) {
        await Promise.all(extraTasks);
      }
    },
    [
      syncAdminInventory,
      syncAdminUsers,
      syncCashVouchers,
      syncCustomers,
      syncDeletedOrders,
      syncOrders,
      syncPriceTiers,
      syncPurchaseOrders,
    ],
  );

  useEffect(() => {
    let mounted = true;
    void getAdminSessionUser().then((user) => {
      if (!mounted) return;
      setAdminUser(user);
      setIsCheckingAuth(false);
      void syncAuthorizedDataForUser(user);
      if (user) {
        void syncCatalog(false);
      }
    });

    const unsubscribe = onAdminUserAuthChange((user) => {
      setAdminUser(user);
      setIsCheckingAuth(false);
      void syncAuthorizedDataForUser(user);
      void syncCatalog(false);
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [syncAuthorizedDataForUser, syncCatalog]);

  useEffect(() => {
    if (!initialCache) {
      saveCachedCatalog({
        products: PRODUCTS,
        syncedAt: Date.now(),
        source: 'demo',
      });
    }

    void syncCatalog(false);

    const intervalId = window.setInterval(() => {
      void syncCatalog(false);
    }, BACKGROUND_SYNC_INTERVAL_MS);

    const handleOnline = () => {
      void syncCatalog(false);
      if (adminUser) {
        void syncAuthorizedDataForUser(adminUser);
      }
    };
    window.addEventListener('online', handleOnline);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', handleOnline);
    };
  }, [adminUser, initialCache, syncAuthorizedDataForUser, syncCatalog]);

  useEffect(() => {
    if (!adminUser) return;

    const role = adminUser.role;
    const email = adminUser.email;

    const syncDomains = (domains: Set<RealtimeSyncDomain>) => {
      if (domains.has('orders')) {
        void syncOrders(role, { silent: true });
      }
      if (domains.has('deletedOrders') && canRestoreDeletedOrdersForRole(role)) {
        void syncDeletedOrders(role, { silent: true });
      }
      if (domains.has('customers')) {
        void syncCustomers({ silent: true });
      }
      if (domains.has('cashVouchers')) {
        void syncCashVouchers(role, email, { silent: true });
      }
      if (domains.has('catalog')) {
        void syncCatalog(false);
      }
      if (domains.has('adminInventory') && canManageInventory(role)) {
        void syncAdminInventory({ silent: true });
      }
    };

    const syncAllSilent = () => {
      syncDomains(
        new Set<RealtimeSyncDomain>([
          'orders',
          ...(canRestoreDeletedOrdersForRole(role)
            ? (['deletedOrders'] as const)
            : []),
          'customers',
          'cashVouchers',
          'catalog',
          ...(canManageInventory(role) ? (['adminInventory'] as const) : []),
        ]),
      );
    };

    const unsubscribe = subscribeToLoggedInRealtimeChanges({
      userRole: role,
      onOrderRealtimePatch: (patch) => {
        setOrders((prev) => {
          const next = applyRealtimeOrderRowPatch(prev, patch);
          if (next !== prev) {
            saveStoredOrders(next);
          }
          return next;
        });
      },
      onDomainsChanged: syncDomains,
      onReconnectSync: syncAllSilent,
    });

    let lastVisibilitySyncAt = 0;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const nowMs = Date.now();
        if (nowMs - lastVisibilitySyncAt > 3000) {
          lastVisibilitySyncAt = nowMs;
          syncAllSilent();
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      unsubscribe();
    };
  }, [
    adminUser,
    syncAdminInventory,
    syncCashVouchers,
    syncCatalog,
    syncCustomers,
    syncDeletedOrders,
    syncOrders,
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cartItems));
    } catch {
      // Ignore storage quota errors
    }
  }, [cartItems]);

  useEffect(() => {
    try {
      if (lastOrder) {
        window.localStorage.setItem(
          LAST_ORDER_STORAGE_KEY,
          JSON.stringify(lastOrder),
        );
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [lastOrder]);

  const availableCategories = useMemo(
    () => extractTopCategories(catalogProducts, categoryTree),
    [catalogProducts, categoryTree],
  );

  const filteredProducts = useMemo(
    () =>
      filterAndSortProducts(catalogProducts, {
        category: selectedCategory,
        query: searchQuery,
        sortBy,
        inStockOnly: false,
        categoryTree,
      }),
    [catalogProducts, categoryTree, selectedCategory, searchQuery, sortBy],
  );

  const cartSummary = useMemo(
    () => calculateCartSummary(cartItems, 'delivery'),
    [cartItems],
  );

  const addToCart = (
    product: Product,
    variant: string,
    quantity: number,
    packOption?: EffectiveSellingPackOption,
  ) => {
    if (quantity <= 0) return;
    const safeAdd = clampOrderQuantity(quantity, MAX_ORDER_QUANTITY);
    const resolvedPack = packOption ?? resolveSellingPackOption(product);
    const normalizedPackUnit = resolvedPack.label.trim().toLowerCase();
    setCartItems((prev) => {
      const existingIndex = prev.findIndex(
        (item) =>
          item.productId === product.id &&
          item.variant === variant &&
          item.unit.trim().toLowerCase() === normalizedPackUnit,
      );
      if (existingIndex >= 0) {
        return prev.map((item, idx) =>
          idx === existingIndex
            ? {
                ...item,
                quantity: Math.min(MAX_ORDER_QUANTITY, item.quantity + safeAdd),
              }
            : item,
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          sku: product.sku,
          name: product.name,
          categoryLabel: product.categoryLabel || product.category,
          unit: resolvedPack.label,
          conversionFactor: resolvedPack.factor,
          variant,
          unitPrice: resolvedPack.sellingPrice,
          ...(product.costPrice && product.costPrice > 0
            ? { costPrice: Math.round(product.costPrice * resolvedPack.factor) }
            : {}),
          quantity: safeAdd,
          image: product.image,
        },
      ];
    });
  };

  const handleQuickAdd = (
    product: Product,
    packOption?: EffectiveSellingPackOption,
  ) => {
    const defaultVariant = product.variants[0] ?? 'Tiêu chuẩn';
    addToCart(product, defaultVariant, 1, packOption);
  };

  const matchesCartLine = (
    item: CartItem,
    productId: string,
    variant: string,
    unit?: string,
  ): boolean => {
    if (item.productId !== productId || item.variant !== variant) return false;
    if (unit === undefined) return true;
    return item.unit.trim().toLowerCase() === unit.trim().toLowerCase();
  };

  const handleUpdateQuantity = (
    productId: string,
    variant: string,
    delta: number,
    unit?: string,
  ) => {
    setCartItems((prev) =>
      prev
        .map((item) => {
          if (!matchesCartLine(item, productId, variant, unit)) {
            return item;
          }
          const nextQty = Math.min(MAX_ORDER_QUANTITY, item.quantity + delta);
          return { ...item, quantity: nextQty };
        })
        .filter((item) => item.quantity > 0),
    );
  };

  const handleSetCartItemQuantity = (
    productId: string,
    variant: string,
    quantity: number,
    unit?: string,
  ) => {
    const clamped = clampCartQuantity(quantity, MAX_ORDER_QUANTITY);
    setCartItems((prev) => {
      if (clamped <= 0) {
        return prev.filter(
          (item) => !matchesCartLine(item, productId, variant, unit),
        );
      }
      return prev.map((item) =>
        matchesCartLine(item, productId, variant, unit)
          ? { ...item, quantity: clamped }
          : item,
      );
    });
  };

  const handleRemoveItem = (productId: string, variant: string, unit?: string) => {
    setCartItems((prev) =>
      prev.filter((item) => !matchesCartLine(item, productId, variant, unit)),
    );
  };

  const handleChangeCartItemUnit = (
    productId: string,
    variant: string,
    currentUnit: string,
    nextUnitLabel: string,
  ) => {
    const product = catalogProducts.find((p) => p.id === productId);
    if (!product) return;
    const targetPack = resolveSellingPackOption(product, nextUnitLabel);
    const normalizedTarget = targetPack.label.trim().toLowerCase();

    setCartItems((prev) => {
      const sourceIdx = prev.findIndex((item) =>
        matchesCartLine(item, productId, variant, currentUnit),
      );
      if (sourceIdx < 0) return prev;
      const sourceItem = prev[sourceIdx];
      if (sourceItem.unit.trim().toLowerCase() === normalizedTarget) {
        return prev;
      }

      const duplicateIdx = prev.findIndex(
        (item, idx) =>
          idx !== sourceIdx &&
          item.productId === productId &&
          item.variant === variant &&
          item.unit.trim().toLowerCase() === normalizedTarget,
      );

      if (duplicateIdx >= 0) {
        return prev
          .map((item, idx) =>
            idx === duplicateIdx
              ? {
                  ...item,
                  quantity: Math.min(
                    MAX_ORDER_QUANTITY,
                    item.quantity + sourceItem.quantity,
                  ),
                }
              : item,
          )
          .filter((_, idx) => idx !== sourceIdx);
      }

      return prev.map((item, idx) =>
        idx === sourceIdx
          ? {
              ...item,
              unit: targetPack.label,
              conversionFactor: targetPack.factor,
              unitPrice: targetPack.sellingPrice,
              ...(product.costPrice && product.costPrice > 0
                ? { costPrice: Math.round(product.costPrice * targetPack.factor) }
                : {}),
            }
          : item,
      );
    });
  };

  const handleOrderConfirmed = async (
    order: OrderRecord,
  ): Promise<{ synced: boolean; order?: OrderRecord; errorMessage?: string }> => {
    setLastOrder(order);
    setOrders((prev) => {
      const next = [order, ...prev.filter((o) => o.orderCode !== order.orderCode)];
      saveStoredOrders(next);
      return next;
    });

    const result = await createOrderInSupabase(order);
    if (result.synced) {
      setOrders((prev) => {
        const next = prev.map((o) =>
          o.orderCode === order.orderCode ? result.order : o,
        );
        saveStoredOrders(next);
        return next;
      });
      if (adminUser) {
        void syncOrders();
        void syncCustomers();
        void syncCashVouchers();
        void syncCatalog(false);
        if (canManageInventory(adminUser.role)) {
          void syncAdminInventory();
        }
      }
    }
    return {
      synced: result.synced,
      order: result.order,
      errorMessage: result.errorMessage,
    };
  };

  const handleUpdateOrder = async (
    order: OrderRecord,
  ): Promise<{ synced: boolean; order?: OrderRecord; errorMessage?: string }> => {
    const existingOrder =
      orders.find(
        (o) =>
          (order.id && o.id === order.id) || o.orderCode === order.orderCode,
      ) ?? order;
    const permissionError = getOrderStatusTransitionError(
      adminUser?.role,
      existingOrder,
      {
        isConfirmed: order.isConfirmed,
        isDelivered: order.isDelivered,
        isPaid: order.isPaid,
        status: order.status,
      },
    );
    if (permissionError) {
      setOrdersNotice(permissionError);
      return {
        synced: false,
        order: existingOrder,
        errorMessage: permissionError,
      };
    }

    setOrders((prev) => {
      const exists = prev.some(
        (o) =>
          (order.id && o.id === order.id) || o.orderCode === order.orderCode,
      );
      const next = exists
        ? prev.map((o) =>
            (order.id && o.id === order.id) || o.orderCode === order.orderCode
              ? { ...o, ...order }
              : o,
          )
        : [order, ...prev];
      saveStoredOrders(next);
      return next;
    });

    const result = await updateOrderInSupabase(order);
    if (result.synced) {
      setOrders((prev) => {
        const next = prev.map((o) =>
          o.orderCode === order.orderCode ? result.order : o,
        );
        saveStoredOrders(next);
        return next;
      });
      if (adminUser) {
        void syncOrders();
        void syncCustomers();
        void syncCashVouchers();
        void syncCatalog(false);
        if (canManageInventory(adminUser.role)) {
          void syncAdminInventory();
        }
      }
    }
    return {
      synced: result.synced,
      order: result.order,
      errorMessage: result.errorMessage,
    };
  };

  const handleCreateWholesaleOrder = async (
    order: OrderRecord,
  ): Promise<{ synced: boolean; errorMessage?: string }> => {
    const result = await createWholesaleOrderInSupabase(order);
    if (!result.synced && result.errorMessage) {
      return { synced: false, errorMessage: result.errorMessage };
    }

    setOrders((prev) => {
      const next = [
        result.order,
        ...prev.filter((o) => o.orderCode !== result.order.orderCode),
      ];
      saveStoredOrders(next);
      return next;
    });

    if (adminUser) {
      void syncCatalog(false);
      void syncCustomers();
      void syncCashVouchers();
      if (canManageInventory(adminUser.role)) {
        void syncAdminInventory();
      }
    }
    return { synced: result.synced, errorMessage: result.errorMessage };
  };

  const handleToggleConfirm = async (order: OrderRecord) => {
    const nextConfirmed = !order.isConfirmed;
    const nowIso = new Date().toISOString();
    const nextStatus = deriveOrderLifecycleStatus({
      isConfirmed: nextConfirmed,
      isDelivered: order.isDelivered,
      isPaid: order.isPaid,
      currentStatus: order.status,
    });
    const permError = getOrderStatusTransitionError(adminUser?.role, order, {
      isConfirmed: nextConfirmed,
      status: nextStatus,
    });
    if (permError) {
      setOrdersNotice(permError);
      return;
    }

    setOrders((prev) => {
      const actorEmail = adminUser?.email ?? '';
      const next = prev.map((o) =>
        o.orderCode === order.orderCode
          ? {
              ...o,
              isConfirmed: nextConfirmed,
              status: nextStatus,
              confirmedAt: nextConfirmed ? nowIso : null,
              confirmedByEmail: nextConfirmed ? actorEmail : '',
            }
          : o,
      );
      saveStoredOrders(next);
      return next;
    });

    const res = await updateOrderStatusInSupabase(order, {
      isConfirmed: nextConfirmed,
      status: nextStatus,
    });
    if (res.errorMessage) {
      setOrdersNotice(
        `Đã cập nhật trên máy nhưng chưa lưu lên Supabase (${res.errorMessage}).`,
      );
    } else if (adminUser) {
      void syncCustomers();
    }
  };

  const handleTogglePaid = async (order: OrderRecord) => {
    const nextPaid = !order.isPaid;
    const nextConfirmed = nextPaid ? true : order.isConfirmed;
    const nowIso = new Date().toISOString();
    const nextStatus = deriveOrderLifecycleStatus({
      isConfirmed: nextConfirmed,
      isDelivered: order.isDelivered,
      isPaid: nextPaid,
      currentStatus: order.status,
    });
    const permError = getOrderStatusTransitionError(adminUser?.role, order, {
      isPaid: nextPaid,
      isConfirmed: nextConfirmed,
      status: nextStatus,
    });
    if (permError) {
      setOrdersNotice(permError);
      return;
    }

    setOrders((prev) => {
      const actorEmail = adminUser?.email ?? '';
      const next = prev.map((o) =>
        o.orderCode === order.orderCode
          ? {
              ...o,
              isConfirmed: nextConfirmed,
              confirmedAt:
                nextConfirmed && !o.confirmedAt ? nowIso : o.confirmedAt ?? null,
              confirmedByEmail:
                nextConfirmed && !o.confirmedByEmail
                  ? actorEmail
                  : o.confirmedByEmail ?? '',
              isPaid: nextPaid,
              paidAmount: nextPaid ? o.total : 0,
              paidAt: nextPaid ? nowIso : null,
              paidByEmail: nextPaid ? actorEmail : '',
              status: nextStatus,
            }
          : o,
      );
      saveStoredOrders(next);
      return next;
    });

    const res = await updateOrderStatusInSupabase(order, {
      isPaid: nextPaid,
      ...(nextConfirmed !== order.isConfirmed
        ? { isConfirmed: nextConfirmed }
        : {}),
      status: nextStatus,
    });
    if (res.errorMessage) {
      setOrdersNotice(
        `Đã cập nhật trên máy nhưng chưa lưu lên Supabase (${res.errorMessage}).`,
      );
    } else if (adminUser) {
      void syncCashVouchers();
      void syncCustomers();
    }
  };

  const handleToggleDelivered = async (order: OrderRecord) => {
    const nextDelivered = !order.isDelivered;
    const nextConfirmed = nextDelivered ? true : order.isConfirmed;
    const nowIso = new Date().toISOString();
    const nextStatus = deriveOrderLifecycleStatus({
      isConfirmed: nextConfirmed,
      isDelivered: nextDelivered,
      isPaid: order.isPaid,
      currentStatus: order.status,
    });
    const permError = getOrderStatusTransitionError(adminUser?.role, order, {
      isDelivered: nextDelivered,
      isConfirmed: nextConfirmed,
      status: nextStatus,
    });
    if (permError) {
      setOrdersNotice(permError);
      return;
    }

    setOrders((prev) => {
      const actorEmail = adminUser?.email ?? '';
      const next = prev.map((o) =>
        o.orderCode === order.orderCode
          ? {
              ...o,
              isConfirmed: nextConfirmed,
              confirmedAt:
                nextConfirmed && !o.confirmedAt ? nowIso : o.confirmedAt ?? null,
              confirmedByEmail:
                nextConfirmed && !o.confirmedByEmail
                  ? actorEmail
                  : o.confirmedByEmail ?? '',
              isDelivered: nextDelivered,
              deliveredAt: nextDelivered ? nowIso : null,
              deliveredByEmail: nextDelivered ? actorEmail : '',
              status: nextStatus,
            }
          : o,
      );
      saveStoredOrders(next);
      return next;
    });

    const res = await updateOrderStatusInSupabase(order, {
      isDelivered: nextDelivered,
      ...(nextConfirmed !== order.isConfirmed
        ? { isConfirmed: nextConfirmed }
        : {}),
      status: nextStatus,
    });
    if (res.errorMessage) {
      setOrdersNotice(
        `Đã cập nhật trên máy nhưng chưa lưu lên Supabase (${res.errorMessage}).`,
      );
    } else if (adminUser) {
      void syncCatalog(false);
      void syncCustomers();
      if (canManageInventory(adminUser.role)) {
        void syncAdminInventory();
      }
    }
  };

  const handleBulkUpdateOrders = async (
    targetOrders: OrderRecord[],
    action: BulkOrderAction,
    meta?: {
      note?: string;
      deliveryMethod?: DeliveryMethod;
      paymentMethod?: PaymentMethod;
    },
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    if (targetOrders.length === 0) {
      return { ok: false, errorMessage: 'Chưa chọn đơn hàng nào.' };
    }
    if (!canRoleRunBulkOrderAction(adminUser?.role, action)) {
      const errMsg =
        'Nhân viên không có quyền thực hiện thao tác hàng loạt này. Chỉ Quản lý hoặc Quản trị viên mới được phép.';
      setOrdersNotice(errMsg);
      return { ok: false, errorMessage: errMsg };
    }
    if (adminUser?.role === 'staff') {
      for (const target of targetOrders) {
        const lockReason = getOrderPermissionLockReason('staff', target);
        if (lockReason) {
          const msg = `Không thể cập nhật đơn ${target.orderCode}: ${lockReason}`;
          setOrdersNotice(msg);
          return { ok: false, errorMessage: msg };
        }
      }
    }
    const res = await bulkUpdateOrdersInSupabase(targetOrders, action, meta);
    if (!res.ok) {
      setOrdersNotice(res.errorMessage);
      return { ok: false, errorMessage: res.errorMessage };
    }

    const keySet = new Set(targetOrders.map((o) => o.id || o.orderCode));
    const nowIso = new Date().toISOString();
    const actorEmail = adminUser?.email ?? '';
    setOrders((prev) => {
      const next = prev.map((o) => {
        if (!keySet.has(o.id || o.orderCode)) return o;
        if (action === 'confirm') {
          return {
            ...o,
            isConfirmed: true,
            confirmedAt: o.confirmedAt ?? nowIso,
            confirmedByEmail: o.confirmedByEmail || actorEmail,
            status: deriveOrderLifecycleStatus({
              isConfirmed: true,
              isDelivered: o.isDelivered,
              isPaid: o.isPaid,
              currentStatus: o.status,
            }),
          };
        }
        if (action === 'unconfirm') {
          return {
            ...o,
            isConfirmed: false,
            confirmedAt: null,
            confirmedByEmail: '',
            status: deriveOrderLifecycleStatus({
              isConfirmed: false,
              isDelivered: o.isDelivered,
              isPaid: o.isPaid,
              currentStatus: o.status,
            }),
          };
        }
        if (action === 'deliver') {
          return {
            ...o,
            isConfirmed: true,
            isDelivered: true,
            confirmedAt: o.confirmedAt ?? nowIso,
            deliveredAt: o.deliveredAt ?? nowIso,
            confirmedByEmail: o.confirmedByEmail || actorEmail,
            deliveredByEmail: o.deliveredByEmail || actorEmail,
            status: deriveOrderLifecycleStatus({
              isConfirmed: true,
              isDelivered: true,
              isPaid: o.isPaid,
              currentStatus: o.status,
            }),
          };
        }
        if (action === 'undeliver') {
          return {
            ...o,
            isDelivered: false,
            deliveredAt: null,
            deliveredByEmail: '',
            status: deriveOrderLifecycleStatus({
              isConfirmed: o.isConfirmed,
              isDelivered: false,
              isPaid: o.isPaid,
              currentStatus: o.status,
            }),
          };
        }
        if (action === 'pay') {
          return {
            ...o,
            isPaid: true,
            paidAmount: o.total,
            paidAt: o.paidAt ?? nowIso,
            paidByEmail: o.paidByEmail || actorEmail,
            status: deriveOrderLifecycleStatus({
              isConfirmed: o.isConfirmed,
              isDelivered: o.isDelivered,
              isPaid: true,
              currentStatus: o.status,
            }),
          };
        }
        if (action === 'pay_cash') {
          return {
            ...o,
            isPaid: true,
            paymentMethod: 'cash' as PaymentMethod,
            paidAmount: o.total,
            paidAt: o.paidAt ?? nowIso,
            paidByEmail: o.paidByEmail || actorEmail,
            status: deriveOrderLifecycleStatus({
              isConfirmed: o.isConfirmed,
              isDelivered: o.isDelivered,
              isPaid: true,
              currentStatus: o.status,
            }),
          };
        }
        if (action === 'pay_transfer') {
          return {
            ...o,
            isPaid: true,
            paymentMethod: 'transfer' as PaymentMethod,
            paidAmount: o.total,
            paidAt: o.paidAt ?? nowIso,
            paidByEmail: o.paidByEmail || actorEmail,
            status: deriveOrderLifecycleStatus({
              isConfirmed: o.isConfirmed,
              isDelivered: o.isDelivered,
              isPaid: true,
              currentStatus: o.status,
            }),
          };
        }
        if (action === 'unpay') {
          return {
            ...o,
            isPaid: false,
            paidAmount: 0,
            paidAt: null,
            paidByEmail: '',
            status: deriveOrderLifecycleStatus({
              isConfirmed: o.isConfirmed,
              isDelivered: o.isDelivered,
              isPaid: false,
              currentStatus: o.status,
            }),
          };
        }
        if (action === 'cancel') {
          return { ...o, status: 'cancelled' as OrderLifecycleStatus };
        }
        if (action === 'reopen') {
          return {
            ...o,
            status: deriveOrderLifecycleStatus({
              isConfirmed: o.isConfirmed,
              isDelivered: o.isDelivered,
              isPaid: o.isPaid,
              currentStatus: 'pending',
            }),
          };
        }
        return {
          ...o,
          note: meta?.note !== undefined ? meta.note : o.note,
          deliveryMethod: meta?.deliveryMethod ?? o.deliveryMethod,
          paymentMethod: meta?.paymentMethod ?? o.paymentMethod,
        };
      });
      saveStoredOrders(next);
      return next;
    });

    if (adminUser) {
      await Promise.all([
        syncOrders(),
        syncCatalog(false),
        syncCustomers(),
        syncCashVouchers(),
        ...(canManageInventory(adminUser.role) ? [syncAdminInventory()] : []),
      ]);
    }
    return { ok: true };
  };

  const handleBulkDeleteOrders = async (
    targetOrders: OrderRecord[],
  ): Promise<{
    ok: boolean;
    deletedCount: number;
    adjustedProductCount: number;
    errorMessage?: string;
  }> => {
    if (!canDeleteOrdersForRole(adminUser?.role)) {
      return {
        ok: false,
        deletedCount: 0,
        adjustedProductCount: 0,
        errorMessage:
          'Chỉ Quản lý hoặc Quản trị viên mới có quyền xóa đơn hàng.',
      };
    }
    if (targetOrders.length === 0) {
      return {
        ok: false,
        deletedCount: 0,
        adjustedProductCount: 0,
        errorMessage: 'Chưa chọn đơn hàng nào.',
      };
    }
    const res = await bulkDeleteOrdersAutoStockInSupabase(targetOrders);
    if (!res.ok) {
      return {
        ok: false,
        deletedCount: 0,
        adjustedProductCount: 0,
        errorMessage: res.errorMessage,
      };
    }
    const keySet = new Set(targetOrders.map((o) => o.id || o.orderCode));
    setOrders((prev) => {
      const next = prev.filter((o) => !keySet.has(o.id || o.orderCode));
      saveStoredOrders(next);
      return next;
    });
    setDeletedOrders(loadStoredDeletedOrders());

    if (adminUser) {
      await Promise.all([
        syncOrders(),
        ...(canRestoreDeletedOrdersForRole(adminUser.role)
          ? [syncDeletedOrders()]
          : []),
        syncCatalog(false),
        syncCustomers(),
        syncCashVouchers(),
        ...(canManageInventory(adminUser.role) ? [syncAdminInventory()] : []),
      ]);
    }
    return {
      ok: true,
      deletedCount: res.deletedCount,
      adjustedProductCount: res.adjustedProductCount,
    };
  };

  const handleRestoreDeletedOrder = async (
    deletedOrder: DeletedOrderRecord,
  ): Promise<{
    ok: boolean;
    restoredOrder?: OrderRecord;
    errorMessage?: string;
  }> => {
    if (!canRestoreDeletedOrdersForRole(adminUser?.role)) {
      return {
        ok: false,
        errorMessage:
          'Chỉ Quản lý hoặc Quản trị viên mới có quyền khôi phục đơn hàng đã xóa.',
      };
    }
    const res = await restoreDeletedOrderInSupabase(deletedOrder);
    if (!res.ok || !res.restoredOrder) {
      return res;
    }

    const restored = res.restoredOrder;
    setDeletedOrders((prev) => {
      const next = prev.filter((entry) => entry.id !== deletedOrder.id);
      saveStoredDeletedOrders(next);
      return next;
    });
    setOrders((prev) => {
      const next = [
        restored,
        ...prev.filter(
          (o) =>
            (restored.id ? o.id !== restored.id : true) &&
            o.orderCode !== restored.orderCode,
        ),
      ];
      saveStoredOrders(next);
      return next;
    });

    if (adminUser) {
      await Promise.all([
        syncOrders(),
        syncDeletedOrders(),
        syncCatalog(false),
        syncCustomers(),
        syncCashVouchers(),
        ...(canManageInventory(adminUser.role) ? [syncAdminInventory()] : []),
      ]);
    }
    return { ok: true, restoredOrder: restored };
  };

  const handlePermanentDeleteDeletedOrder = async (
    deletedOrder: DeletedOrderRecord,
  ): Promise<{ ok: boolean; errorMessage?: string }> => {
    if (!canPermanentlyDeleteDeletedOrdersForRole(adminUser?.role)) {
      return {
        ok: false,
        errorMessage:
          'Chỉ Quản trị viên (Admin) mới có quyền xóa vĩnh viễn đơn hàng đã xóa.',
      };
    }

    const res = await permanentlyDeleteDeletedOrderInSupabase(deletedOrder);
    if (!res.ok) {
      return res;
    }

    setDeletedOrders((prev) => {
      const next = prev.filter((entry) => entry.id !== deletedOrder.id);
      saveStoredDeletedOrders(next);
      return next;
    });

    if (adminUser) {
      await syncDeletedOrders();
    }
    return { ok: true };
  };

  const handleMergeCustomerUnpaidOrders = async (
    customer: CustomerRecord,
    sourceOrders: OrderRecord[],
  ): Promise<{
    ok: boolean;
    mergedOrder?: OrderRecord;
    deletedCount?: number;
    errorMessage?: string;
  }> => {
    if (!canDeleteOrdersForRole(adminUser?.role)) {
      return {
        ok: false,
        errorMessage:
          'Chỉ Quản lý hoặc Quản trị viên mới có quyền gộp đơn chưa thanh toán và xóa đơn cũ.',
      };
    }

    const mergeable = getCustomerMergeableUnpaidOrders(sourceOrders, customer);
    if (mergeable.length < 2) {
      return {
        ok: false,
        errorMessage: 'Cần ít nhất 2 đơn chưa thanh toán để thực hiện gộp đơn.',
      };
    }

    const { order: mergedOrderDraft, paidAmountAlready } =
      buildMergedUnpaidOrder({
        customer,
        sourceOrders: mergeable,
        existingOrderCodes: orders.map((o) => o.orderCode),
      });

    const createRes = await createOrderInSupabase(mergedOrderDraft);
    if (!createRes.synced) {
      return {
        ok: false,
        errorMessage:
          createRes.errorMessage ||
          'Không thể tạo đơn gộp mới trên Supabase. Các đơn cũ vẫn được giữ nguyên.',
      };
    }

    const createdOrder = createRes.order;
    const delRes = await bulkDeleteOrdersAutoStockInSupabase(mergeable);
    if (!delRes.ok) {
      if (adminUser) {
        await Promise.all([syncOrders(), syncCatalog(false), syncCustomers()]);
      }
      return {
        ok: false,
        mergedOrder: createdOrder,
        errorMessage: `Đã tạo đơn gộp ${createdOrder.orderCode} nhưng chưa xóa được các đơn cũ (${delRes.errorMessage ?? 'lỗi Supabase'}). Vui lòng kiểm tra lại danh sách đơn.`,
      };
    }

    if (
      paidAmountAlready > 0 &&
      paidAmountAlready < createdOrder.total &&
      createdOrder.id
    ) {
      const sourceCodes = mergeable.map((o) => o.orderCode).join(', ');
      await createCashVoucherInSupabase({
        voucherCode: generateVoucherCode(
          'receipt',
          new Date(),
          cashVouchers.map((v) => v.voucherCode),
          createdOrder.customerName,
        ).slice(0, 40),
        voucherType: 'receipt',
        category: 'customer_debt',
        amount: paidAmountAlready,
        paymentMethod: normalizeOrderVoucherPaymentMethod(
          createdOrder.paymentMethod,
        ),
        customerId: createdOrder.customerId ?? customer.id ?? null,
        orderId: createdOrder.id,
        relatedCode: createdOrder.orderCode,
        counterpartyName: createdOrder.customerName,
        note: `Chuyển tiền đã thanh toán từ các đơn gộp (${sourceCodes})`,
      });
    }

    const deletedKeySet = new Set(mergeable.map((o) => o.id || o.orderCode));
    setOrders((prev) => {
      const next = [
        createdOrder,
        ...prev.filter(
          (o) =>
            !deletedKeySet.has(o.id || o.orderCode) &&
            o.orderCode !== createdOrder.orderCode,
        ),
      ];
      saveStoredOrders(next);
      return next;
    });
    setDeletedOrders(loadStoredDeletedOrders());

    if (adminUser) {
      await Promise.all([
        syncOrders(),
        ...(canRestoreDeletedOrdersForRole(adminUser.role)
          ? [syncDeletedOrders()]
          : []),
        syncCatalog(false),
        syncCustomers(),
        syncCashVouchers(),
        ...(canManageInventory(adminUser.role) ? [syncAdminInventory()] : []),
      ]);
    }

    return {
      ok: true,
      mergedOrder: createdOrder,
      deletedCount: delRes.deletedCount,
    };
  };

  const handleAdminSignIn = async (email: string, password: string) => {
    const res = await signInAdminUser(email, password);
    if (!res.user) {
      return { ok: false, errorMessage: res.errorMessage };
    }
    setAdminUser(res.user);
    const landingTab: AdminTab =
      res.user.role === 'admin' || res.user.role === 'manager'
        ? 'overview'
        : 'pos';
    setAdminTab(landingTab);
    const targetHash =
      landingTab === 'overview' ? '#/admin/overview' : '#/admin/pos';
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    await Promise.all([syncAuthorizedDataForUser(res.user), syncCatalog(false)]);
    return { ok: true };
  };

  const handleAdminSignOut = async () => {
    await signOutAdminUser();
    setAdminUser(null);
    setDeletedOrders([]);
    setCustomers([]);
    setAdminCategories([]);
    setAdminProducts([]);
    setPurchaseOrders([]);
    setSuppliers([]);
    setCashVouchers([]);
    setAdminUsers([]);
    setPriceTiers([]);
    setProductTierPrices([]);
    await syncCatalog(false);
  };

  const handleNavigateShop = () => {
    if (
      window.location.hash.startsWith('#/admin') ||
      window.location.hash.startsWith('#/orders')
    ) {
      window.location.hash = '#hero';
    }
    setCurrentPage('shop');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenAdminPortal = (tab: AdminTab = 'orders') => {
    setActiveProduct(null);
    const targetHash = `#/admin/${tab}`;
    window.location.hash = targetHash;
    setCurrentPage('admin');
    setAdminTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (adminUser) {
      void syncAuthorizedDataForUser(adminUser);
    }
  };

  const handleOpenPos = () => {
    setActiveProduct(null);
    window.location.hash = '#/admin/pos';
    setCurrentPage('admin');
    setAdminTab('pos');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (adminUser) {
      void syncAuthorizedDataForUser(adminUser);
    }
  };

  const handleSelectAdminTab = (tab: AdminTab) => {
    const targetHash = `#/admin/${tab}`;
    window.location.hash = targetHash;
    setAdminTab(tab);
  };

  const handleEditProductInAdmin = (product: Product) => {
    if (!canManageInventory(adminUser?.role)) return;
    setPendingProductToEdit({ product, nonce: Date.now() });
    setActiveProduct(null);
    window.location.hash = '#/admin/products';
    setCurrentPage('admin');
    setAdminTab('products');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (adminUser) {
      void syncAuthorizedDataForUser(adminUser);
    }
  };

  const handleRefreshAdminProducts = async () => {
    await Promise.all([syncAdminInventory(), syncCatalog(false)]);
  };

  const handleRefreshPurchases = async () => {
    await Promise.all([
      syncPurchaseOrders(),
      syncAdminInventory(),
      syncCatalog(false),
    ]);
  };

  const handleRefreshCashbook = async () => {
    await Promise.all([
      syncCashVouchers(),
      syncOrders(),
      syncCustomers(),
      ...(canManageInventory(adminUser?.role) ? [syncPurchaseOrders()] : []),
    ]);
  };

  const handleRefreshBulkData = async () => {
    await Promise.all([
      syncOrders(),
      syncDeletedOrders(),
      syncCustomers(),
      syncCashVouchers(),
      syncPurchaseOrders(),
      syncAdminInventory(),
      syncCatalog(false),
    ]);
  };

  const handleRecalculateMetrics = async () => {
    const res = await recalculateShopMetricsInSupabase();
    if (res.ok) {
      await handleRefreshBulkData();
    }
    return res;
  };

  const handleSaveShopSettings = async (
    nextSettings: ShopSettings,
  ): Promise<{
    success: boolean;
    savedToSupabase: boolean;
    message: string;
    settings: ShopSettings;
  }> => {
    const res = await saveShopSettingsToSupabase(nextSettings);
    setShopSettings(res.settings);
    if (!hasUserChangedSortRef.current && res.settings.defaultCatalogSort) {
      setSortBy(res.settings.defaultCatalogSort);
    }
    return res;
  };

  const handleExploreCatalog = () => {
    const el = document.getElementById('catalog');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleResetFilters = () => {
    setSelectedCategory('all');
    setSearchQuery('');
    hasUserChangedSortRef.current = false;
    setSortBy(shopSettings.defaultCatalogSort ?? 'popular');
  };

  const handleSelectNavCategory = (category: CategoryId) => {
    const resolved = resolveMatchingCategory(category, availableCategories);
    setSelectedCategory(resolved);
    setSearchQuery('');

    if (currentPage !== 'shop') {
      window.location.hash = '#catalog';
      setCurrentPage('shop');
      window.setTimeout(() => {
        document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else {
      document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const isAuthenticated = Boolean(adminUser);
  const hasMobileCartBar =
    !isAuthenticated &&
    currentPage === 'shop' &&
    cartSummary.itemCount > 0 &&
    !isCartOpen;

  const defaultAdminPortalTab: AdminTab =
    !adminUser || adminUser.role === 'admin' || adminUser.role === 'manager'
      ? 'overview'
      : 'orders';

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Header
        categories={availableCategories}
        cartCount={cartSummary.itemCount}
        cartSubtotal={cartSummary.subtotal}
        isAuthenticated={isAuthenticated}
        adminUser={adminUser}
        currentPage={currentPage}
        activeAdminTab={resolveAllowedAdminTab(adminUser?.role, adminTab)}
        shopSettings={shopSettings}
        onOpenCart={() => setIsCartOpen(true)}
        onSelectNavCategory={handleSelectNavCategory}
        onNavigateShop={handleNavigateShop}
        onOpenAdminPortal={() => handleOpenAdminPortal(defaultAdminPortalTab)}
        onSelectAdminTab={(tab) => handleOpenAdminPortal(tab)}
        onOpenPos={handleOpenPos}
        onSignOut={() => void handleAdminSignOut()}
      />

      <main className="flex-1">
        {currentPage === 'admin' ? (
          <AdminPortal
            requestedTab={adminTab}
            adminUser={adminUser}
            isCheckingAuth={isCheckingAuth}
            onSignIn={handleAdminSignIn}
            onSignOut={handleAdminSignOut}
            onSelectTab={handleSelectAdminTab}
            onBackToShop={handleNavigateShop}
            orders={scrubOrderCostPricesForRole(orders, adminUser?.role)}
            deletedOrders={
              canRestoreDeletedOrdersForRole(adminUser?.role)
                ? deletedOrders
                : []
            }
            isLoadingDeletedOrders={isLoadingDeletedOrders}
            posProducts={
              canManageInventory(adminUser?.role) && adminProducts.length > 0
                ? adminProducts.filter((p) => p.isActive !== false)
                : scrubProductCostPricesForRole(catalogProducts, adminUser?.role)
            }
            isLoadingOrders={isLoadingOrders}
            ordersNotice={ordersNotice}
            onRefreshOrders={() => {
              void syncOrders();
              if (canRestoreDeletedOrdersForRole(adminUser?.role)) {
                void syncDeletedOrders();
              }
            }}
            onToggleOrderConfirm={(o) => void handleToggleConfirm(o)}
            onToggleOrderDelivered={(o) => void handleToggleDelivered(o)}
            onToggleOrderPaid={(o) => void handleTogglePaid(o)}
            onCreateOrder={handleOrderConfirmed}
            onUpdateOrder={handleUpdateOrder}
            onBulkUpdateOrders={handleBulkUpdateOrders}
            onBulkDeleteOrders={handleBulkDeleteOrders}
            onRestoreDeletedOrder={handleRestoreDeletedOrder}
            onPermanentDeleteDeletedOrder={handlePermanentDeleteDeletedOrder}
            customers={customers}
            isLoadingCustomers={isLoadingCustomers}
            customersNotice={customersNotice}
            onRefreshCustomers={async () => {
              await syncCustomers();
            }}
            onMergeCustomerUnpaidOrders={handleMergeCustomerUnpaidOrders}
            adminProducts={adminProducts}
            adminCategories={
              adminCategories.length > 0 ? adminCategories : categoryTree
            }
            isLoadingAdminProducts={isLoadingAdminProducts}
            adminProductsNotice={adminProductsNotice}
            onRefreshAdminProducts={handleRefreshAdminProducts}
            pendingProductToEdit={pendingProductToEdit}
            onConsumePendingProductToEdit={() => setPendingProductToEdit(null)}
            purchaseOrders={purchaseOrders}
            suppliers={suppliers}
            isLoadingPurchases={isLoadingPurchases}
            purchasesNotice={purchasesNotice}
            onRefreshPurchases={handleRefreshPurchases}
            onRefreshSuppliers={syncSuppliers}
            cashVouchers={cashVouchers}
            isLoadingCashbook={isLoadingCashbook}
            cashbookNotice={cashbookNotice}
            onRefreshCashbook={handleRefreshCashbook}
            adminUsers={adminUsers}
            isLoadingUsers={isLoadingUsers}
            usersNotice={usersNotice}
            onRefreshUsers={async () => {
              await syncAdminUsers();
              const updated = await getAdminSessionUser();
              if (updated) {
                setAdminUser(updated);
              }
            }}
            priceTiers={priceTiers}
            productTierPrices={productTierPrices}
            isLoadingPriceTiers={isLoadingPriceTiers}
            priceTiersNotice={priceTiersNotice}
            onRefreshPriceTiers={syncPriceTiers}
            onCreateWholesaleOrder={handleCreateWholesaleOrder}
            onRefreshBulkData={handleRefreshBulkData}
            onRecalculateMetrics={handleRecalculateMetrics}
            shopSettings={shopSettings}
            onSaveShopSettings={handleSaveShopSettings}
          />
        ) : (
          <>
            <HeroSection
              shopSettings={shopSettings}
              onExploreCatalog={handleExploreCatalog}
            />

            <CatalogSection
              products={filteredProducts}
              allProducts={catalogProducts}
              allProductsCount={catalogProducts.length}
              categories={availableCategories}
              categoryTree={categoryTree}
              selectedCategory={selectedCategory}
              onSelectCategory={setSelectedCategory}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              sortBy={sortBy}
              onSortChange={(nextSort) => {
                hasUserChangedSortRef.current = true;
                setSortBy(nextSort);
              }}
              cartItems={cartItems}
              onQuickAdd={handleQuickAdd}
              onUpdateQuantity={handleUpdateQuantity}
              onSetQuantity={handleSetCartItemQuantity}
              onOpenDetail={setActiveProduct}
              onResetFilters={handleResetFilters}
              isLoadingCatalog={isLoadingCatalog}
              catalogNotice={catalogNotice}
            />

            <StoreInfoSection
              lastOrder={lastOrder}
              shopSettings={shopSettings}
              onOpenCart={() => setIsCartOpen(true)}
            />
          </>
        )}
      </main>

      <Footer
        isAuthenticated={isAuthenticated}
        shopSettings={shopSettings}
        onOpenAdminPortal={() => handleOpenAdminPortal(defaultAdminPortalTab)}
        onSignOut={() => void handleAdminSignOut()}
      />

      {!isAuthenticated && (
        <FloatingContactButtons
          hasMobileCartBar={hasMobileCartBar}
          shopSettings={shopSettings}
        />
      )}

      {hasMobileCartBar && (
        <div className="md:hidden fixed bottom-3 inset-x-4 z-30">
          <button
            type="button"
            onClick={() => setIsCartOpen(true)}
            className="w-full h-12 px-4 flex items-center justify-between bg-blue-700 hover:bg-blue-800 text-white rounded-xl shadow-lg font-medium text-sm cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">
                Xem giỏ ({formatVnNumber(cartSummary.itemCount, { maximumFractionDigits: 0 })} món)
              </span>
            </span>
            <span className="font-semibold tabular-nums">
              {formatVnd(cartSummary.subtotal)}
            </span>
          </button>
        </div>
      )}

      <ProductModal
        product={currentPage === 'shop' ? activeProduct : null}
        canEditInAdmin={canManageInventory(adminUser?.role)}
        onEditInAdmin={handleEditProductInAdmin}
        onClose={() => setActiveProduct(null)}
        onAddToCart={addToCart}
      />

      <CartDrawer
        isOpen={isCartOpen}
        onClose={() => setIsCartOpen(false)}
        items={cartItems}
        products={catalogProducts}
        orders={orders}
        isAuthenticated={isAuthenticated}
        customers={customers}
        shopSettings={shopSettings}
        onUpdateQuantity={handleUpdateQuantity}
        onSetQuantity={handleSetCartItemQuantity}
        onRemoveItem={handleRemoveItem}
        onChangeItemUnit={handleChangeCartItemUnit}
        onClearCart={() => setCartItems([])}
        onOrderConfirmed={(order) => void handleOrderConfirmed(order)}
      />
    </div>
  );
}
