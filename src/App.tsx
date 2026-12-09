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
  fetchOrdersFromSupabase,
  loadStoredOrders,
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
  canManageInventory,
  canManageUsers,
  parseAdminRouteFromHash,
  resolveAllowedAdminTab,
} from './utils/adminLogic';
import { deriveOrderLifecycleStatus } from './utils/posLogic';
import {
  calculateCartSummary,
  clampCartQuantity,
  clampOrderQuantity,
  extractTopCategories,
  filterAndSortProducts,
  formatVnd,
  MAX_ORDER_QUANTITY,
  resolveMatchingCategory,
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
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);

  const [orders, setOrders] = useState<OrderRecord[]>(loadStoredOrders);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [ordersNotice, setOrdersNotice] = useState<string | undefined>(
    undefined,
  );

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

  const syncOrders = useCallback(async () => {
    setIsLoadingOrders(true);
    try {
      const result = await fetchOrdersFromSupabase();
      setOrders(result.orders);
      setOrdersNotice(result.errorMessage);
    } finally {
      setIsLoadingOrders(false);
    }
  }, []);

  const syncCustomers = useCallback(async () => {
    setIsLoadingCustomers(true);
    try {
      const res = await fetchAdminCustomers();
      setCustomers(res.customers);
      setCustomersNotice(res.errorMessage);
    } finally {
      setIsLoadingCustomers(false);
    }
  }, []);

  const syncAdminInventory = useCallback(async () => {
    setIsLoadingAdminProducts(true);
    try {
      const catRes = await fetchAdminCategories();
      setAdminCategories(catRes.categories);

      const prodRes = await fetchAdminProducts(catRes.categories);
      setAdminProducts(prodRes.products);
      setAdminProductsNotice(prodRes.errorMessage ?? catRes.errorMessage);
    } finally {
      setIsLoadingAdminProducts(false);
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

  const syncCashVouchers = useCallback(async () => {
    setIsLoadingCashbook(true);
    try {
      const res = await fetchCashVouchers();
      setCashVouchers(res.vouchers);
      setCashbookNotice(res.errorMessage);
    } finally {
      setIsLoadingCashbook(false);
    }
  }, []);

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
        return;
      }

      await Promise.all([
        syncOrders(),
        syncCustomers(),
        syncCashVouchers(),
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

  const addToCart = (product: Product, variant: string, quantity: number) => {
    if (quantity <= 0) return;
    const safeAdd = clampOrderQuantity(quantity, MAX_ORDER_QUANTITY);
    setCartItems((prev) => {
      const existingIndex = prev.findIndex(
        (item) => item.productId === product.id && item.variant === variant,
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
          unit: product.unit,
          variant,
          unitPrice: product.price,
          quantity: safeAdd,
          image: product.image,
        },
      ];
    });
  };

  const handleQuickAdd = (product: Product) => {
    const defaultVariant = product.variants[0] ?? 'Tiêu chuẩn';
    addToCart(product, defaultVariant, 1);
  };

  const handleUpdateQuantity = (
    productId: string,
    variant: string,
    delta: number,
  ) => {
    setCartItems((prev) =>
      prev
        .map((item) => {
          if (item.productId !== productId || item.variant !== variant) {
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
  ) => {
    const clamped = clampCartQuantity(quantity, MAX_ORDER_QUANTITY);
    setCartItems((prev) => {
      if (clamped <= 0) {
        return prev.filter(
          (item) => !(item.productId === productId && item.variant === variant),
        );
      }
      return prev.map((item) =>
        item.productId === productId && item.variant === variant
          ? { ...item, quantity: clamped }
          : item,
      );
    });
  };

  const handleRemoveItem = (productId: string, variant: string) => {
    setCartItems((prev) =>
      prev.filter(
        (item) => !(item.productId === productId && item.variant === variant),
      ),
    );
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

    if (adminUser) {
      await Promise.all([
        syncOrders(),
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
            orders={orders}
            posProducts={
              adminProducts.length > 0
                ? adminProducts.filter((p) => p.isActive !== false)
                : catalogProducts
            }
            isLoadingOrders={isLoadingOrders}
            ordersNotice={ordersNotice}
            onRefreshOrders={() => void syncOrders()}
            onToggleOrderConfirm={(o) => void handleToggleConfirm(o)}
            onToggleOrderDelivered={(o) => void handleToggleDelivered(o)}
            onToggleOrderPaid={(o) => void handleTogglePaid(o)}
            onCreateOrder={handleOrderConfirmed}
            onUpdateOrder={handleUpdateOrder}
            onBulkUpdateOrders={handleBulkUpdateOrders}
            onBulkDeleteOrders={handleBulkDeleteOrders}
            customers={customers}
            isLoadingCustomers={isLoadingCustomers}
            customersNotice={customersNotice}
            onRefreshCustomers={syncCustomers}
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

      <FloatingContactButtons
        hasMobileCartBar={hasMobileCartBar}
        shopSettings={shopSettings}
      />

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
                Xem giỏ ({cartSummary.itemCount} món)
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
        orders={orders}
        isAuthenticated={isAuthenticated}
        customers={customers}
        shopSettings={shopSettings}
        onUpdateQuantity={handleUpdateQuantity}
        onSetQuantity={handleSetCartItemQuantity}
        onRemoveItem={handleRemoveItem}
        onClearCart={() => setCartItems([])}
        onOrderConfirmed={(order) => void handleOrderConfirmed(order)}
      />
    </div>
  );
}
