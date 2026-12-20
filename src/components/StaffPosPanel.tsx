import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Banknote,
  Barcode,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CornerDownLeft,
  Filter,
  GitMerge,
  History,
  ImageDown,
  Minus,
  Percent,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
  Truck,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  CartItem,
  CategoryNode,
  CheckoutErrors,
  CustomerRecord,
  DeletedOrderRecord,
  ExtraFeeItem,
  OrderRecord,
  PosDraftTab,
  Product,
  ShopSettings,
  UserRole,
} from '../types/shop';
import { upsertPosCustomerInSupabase } from '../lib/supabaseAdmin';
import {
  EXTRA_FEE_PRESETS,
  buildOrderCustomerMergeLookup,
  canDeleteOrdersForRole,
  canRestoreDeletedOrdersForRole,
  getOrderPaidAmount,
  getOrderPermissionLockReason,
  getOrderRemainingDebt,
  normalizeExtraFees,
  resolvePosTabUnpaidMergeInfo,
  type PosTabUnpaidMergeContext,
} from '../utils/adminLogic';
import {
  addPosItemToDraft,
  analyzePosQtyInputChange,
  autoConvertPosItemPacks,
  buildCompletedPosOrderRecord,
  buildOrderRecordFromPosTab,
  buildPosMainCategoryGroups,
  calculatePosOrderTotals,
  changePosItemPack,
  closePosTab,
  computePosSectionScrollTarget,
  createNewPosTab,
  filterPosProductsByCategoryAndQuery,
  findExactProductByCode,
  findExpiredPosTabs,
  formatPosAutoCloseCountdown,
  formatPosTabDisplayTitle,
  getIncompletePosOrders,
  getPaymentMethodLabel,
  getPosTabRemainingAutoCloseMs,
  getRecentCompletedPosOrders,
  getRecentDeletedPosOrders,
  isCashPaymentMethod,
  isPosTabAutoCloseExpired,
  isPosTabBlank,
  isPosTabEligibleForAutoClose,
  isStorefrontSelfOrder,
  loadPosTabsState,
  openOrderInPosTabs,
  POS_ORDER_AUTO_CLOSE_TIMEOUT_MS,
  rankCustomerMatchesForQuery,
  resolveOrderDocumentMode,
  resolvePosListHighlightIndex,
  resolvePosPostAddFocusTarget,
  resolvePosQtyInputCommit,
  resolvePosQuickJumpTarget,
  resolvePosScannedProduct,
  resolvePosSearchEnterAction,
  savePosTabsState,
  setPosItemQuantity,
  shouldHidePosFilterOnCategorySelect,
  splitCustomerAddresses,
  syncOrderDiscountFromAmount,
  syncOrderDiscountFromPercent,
  syncPosTabOrderCodeWithCustomer,
  touchPosTabActivity,
  type PosIncompleteOrderFilter,
  type PosPostAddTrigger,
  type PosQuickJumpAnchor,
  type PosQuickJumpResolution,
} from '../utils/posLogic';
import {
  closeProcessedPosTabs,
  formatPosAutoCloseSummaryMessage,
  processExpiredPosTab,
  type AutoCloseExpiredPosTabOutcome,
} from '../utils/posAutoClose';
import {
  customerPhoneMatchesQuery,
  formatDisplayDateTime,
  formatVnNumber,
  formatVnd,
  generateUniqueOrderCode,
  getEffectiveSellingPackOptions,
  normalizeCategoryKey,
  normalizeCustomerPhoneInput,
  parseClampedPercent,
  resolveSellingPackOption,
  sanitizeDecimalDraftInput,
  sanitizeIntegerVndInput,
  sanitizePercentDraftInput,
  stripOrderCodeCustomerSuffix,
  validateCheckoutForm,
  type EffectiveSellingPackOption,
} from '../utils/shopLogic';
import { executeSmartOrderPrint } from '../utils/lanPrinter';
import { DEFAULT_SHOP_SETTINGS } from '../utils/shopSettings';
import { downloadOrderReceiptImage } from '../utils/orderReceiptImage';
import { BankTransferQR } from './BankTransferQR';
import { PosCameraScannerModal } from './PosCameraScannerModal';
import { SafeImage } from './SafeImage';

interface StaffPosPanelProps {
  products: Product[];
  categories?: CategoryNode[];
  customers: CustomerRecord[];
  orders?: OrderRecord[];
  deletedOrders?: DeletedOrderRecord[];
  userRole?: UserRole;
  shopSettings?: ShopSettings;
  pendingOrderToLoad?: {
    order: OrderRecord;
    nonce: number;
  } | null;
  onConsumePendingOrderToLoad?: () => void;
  onCreateOrder: (order: OrderRecord) => Promise<{
    synced: boolean;
    order?: OrderRecord;
    errorMessage?: string;
  }>;
  onUpdateOrder?: (order: OrderRecord) => Promise<{
    synced: boolean;
    order?: OrderRecord;
    errorMessage?: string;
  }>;
  onRestoreDeletedOrder?: (
    deletedOrder: DeletedOrderRecord,
  ) => Promise<{
    ok: boolean;
    restoredOrder?: OrderRecord;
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
  onRefreshOrders?: () => void;
  isRefreshingOrders?: boolean;
  onRefreshCustomers?: () => Promise<void> | void;
  onDraftTabCountChange?: (count: number) => void;
  onViewCustomerOrderHistory?: (order: OrderRecord) => void;
  autoCloseNotice?: {
    type: 'success' | 'warning';
    text: string;
  } | null;
  onConsumeAutoCloseNotice?: () => void;
  autoCloseTimeoutMs?: number;
  onUpdateProductPrice?: (
    productId: string,
    newPrice: number,
  ) => Promise<{ success: boolean; errorMessage?: string }>;
}

export function StaffPosPanel({
  products,
  categories = [],
  customers,
  orders = [],
  deletedOrders = [],
  userRole,
  shopSettings = DEFAULT_SHOP_SETTINGS,
  pendingOrderToLoad = null,
  onConsumePendingOrderToLoad,
  onCreateOrder,
  onUpdateOrder,
  onRestoreDeletedOrder,
  onMergeCustomerUnpaidOrders,
  onRefreshOrders,
  isRefreshingOrders = false,
  onRefreshCustomers,
  onDraftTabCountChange,
  onViewCustomerOrderHistory,
  autoCloseNotice = null,
  onConsumeAutoCloseNotice,
  autoCloseTimeoutMs = POS_ORDER_AUTO_CLOSE_TIMEOUT_MS,
  onUpdateProductPrice,
}: StaffPosPanelProps) {
  const initialState = useMemo(() => loadPosTabsState(), []);
  const [tabs, setTabs] = useState<PosDraftTab[]>(initialState.tabs);
  const [activeTabId, setActiveTabId] = useState<string>(
    initialState.activeTabId,
  );
  const lastLoadedNonceRef = useRef<number>(0);
  const tabsStateRef = useRef<{ tabs: PosDraftTab[]; activeTabId: string }>({
    tabs: initialState.tabs,
    activeTabId: initialState.activeTabId,
  });
  tabsStateRef.current = { tabs, activeTabId };

  const [productQuery, setProductQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [highlightedProductIdx, setHighlightedProductIdx] = useState<number>(0);
  const [hasArrowNavigatedProducts, setHasArrowNavigatedProducts] =
    useState(false);
  const [incompleteOrderFilter, setIncompleteOrderFilter] =
    useState<PosIncompleteOrderFilter>('all');
  const [incompleteOrderQuery, setIncompleteOrderQuery] = useState('');
  const [pendingProduct, setPendingProduct] = useState<Product | null>(null);
  const [pendingVariant, setPendingVariant] = useState<string>('Tiêu chuẩn');
  const [pendingUnit, setPendingUnit] = useState<string>('');
  const [pendingQtyInput, setPendingQtyInput] = useState<string>('');
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);
  const [completingOrderCode, setCompletingOrderCode] = useState<string | null>(
    null,
  );
  const [restoringDeletedOrderId, setRestoringDeletedOrderId] = useState<
    string | null
  >(null);
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);

  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [highlightedCustomerIdx, setHighlightedCustomerIdx] =
    useState<number>(-1);
  const [addressManuallyEditedByTab, setAddressManuallyEditedByTab] = useState<
    Record<string, boolean>
  >({});
  const [showCustomerDetailsByTab, setShowCustomerDetailsByTab] = useState<
    Record<string, boolean>
  >({});
  const [showAdjustmentsByTab, setShowAdjustmentsByTab] = useState<
    Record<string, boolean>
  >({});
  const [isMobileQrOpen, setIsMobileQrOpen] = useState(false);
  const [lineQtyDraftMap, setLineQtyDraftMap] = useState<Record<string, string>>(
    {},
  );
  const [linePriceDraftMap, setLinePriceDraftMap] = useState<
    Record<string, string>
  >({});

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasOpenDrafts = tabs.some(
        (t) => t.items.length > 0 && !t.sourceOrderCode,
      );
      if (hasOpenDrafts) {
        e.preventDefault();
        e.returnValue =
          'Bạn có các đơn hàng POS đang mở. Bạn có chắc muốn rời đi không?';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [tabs]);

  const handleUpdateLineUnitPrice = async (item: CartItem, newPrice: number) => {
    const cleanPrice = Math.max(0, Math.round(Number(newPrice) || 0));
    const updatedItems = activeTab.items.map((i) =>
      i.productId === item.productId &&
      i.variant === item.variant &&
      i.unit === item.unit
        ? { ...i, unitPrice: cleanPrice }
        : i,
    );
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTab.id
          ? {
              ...t,
              items: updatedItems,
              lastActivityAtIso: new Date().toISOString(),
            }
          : t,
      ),
    );
  };

  const commitLineUnitPrice = async (item: CartItem, rawValue: string) => {
    const parsed = Number(rawValue);
    if (rawValue.trim() === '' || !Number.isFinite(parsed) || parsed < 0) return;
    const cleanPrice = Math.round(parsed);
    await handleUpdateLineUnitPrice(item, cleanPrice);

    if (
      (userRole === 'admin' || userRole === 'manager') &&
      onUpdateProductPrice &&
      item.productId
    ) {
      const shouldUpdateSystem = window.confirm(
        `Bạn có muốn cập nhật giá bán mới (${formatVnd(cleanPrice)}/${item.unit}) cho sản phẩm "${item.name}" trên toàn hệ thống hay không?`,
      );
      if (shouldUpdateSystem) {
        const res = await onUpdateProductPrice(item.productId, cleanPrice);
        if (!res.success) {
          setSubmitMessage({
            type: 'warning',
            text: `Không thể cập nhật giá toàn hệ thống: ${res.errorMessage || 'Lỗi kết nối'}`,
          });
        } else {
          setSubmitMessage({
            type: 'success',
            text: `Đã cập nhật giá bán mới cho "${item.name}" trên toàn hệ thống.`,
          });
        }
      }
    }
  };
  const [discountPercentDraftByTab, setDiscountPercentDraftByTab] = useState<
    Record<string, string | null>
  >({});
  const [customFeeLabel, setCustomFeeLabel] = useState('');
  const [customFeeAmount, setCustomFeeAmount] = useState('');
  const [errors, setErrors] = useState<CheckoutErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isExportingImage, setIsExportingImage] = useState(false);
  const [isPrintingOnly, setIsPrintingOnly] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [pendingPosMerge, setPendingPosMerge] =
    useState<PosTabUnpaidMergeContext | null>(null);
  const [isMergingPosOrders, setIsMergingPosOrders] = useState(false);
  const [posMergeError, setPosMergeError] = useState<string | null>(null);
  const [autoCloseNowMs, setAutoCloseNowMs] = useState<number>(() => Date.now());
  const autoClosingTabIdsRef = useRef<Set<string>>(new Set());
  const isBusyRef = useRef<boolean>(false);
  isBusyRef.current =
    isSubmitting || isExportingImage || isPrintingOnly || isMergingPosOrders;

  const autoCloseContextRef = useRef({
    orders,
    customers,
    userRole,
    onCreateOrder,
    onUpdateOrder,
    onRefreshCustomers,
    autoCloseTimeoutMs,
  });
  autoCloseContextRef.current = {
    orders,
    customers,
    userRole,
    onCreateOrder,
    onUpdateOrder,
    onRefreshCustomers,
    autoCloseTimeoutMs,
  };

  const searchInputRef = useRef<HTMLInputElement>(null);
  const qtyInputRef = useRef<HTMLInputElement>(null);
  const customerNameInputRef = useRef<HTMLInputElement>(null);
  const customerComboboxRef = useRef<HTMLDivElement>(null);
  const productSectionRef = useRef<HTMLDivElement>(null);
  const orderFormRef = useRef<HTMLFormElement>(null);
  const incompleteOrdersSectionRef = useRef<HTMLDivElement>(null);
  const completedOrdersSectionRef = useRef<HTMLDivElement>(null);
  const deletedOrdersSectionRef = useRef<HTMLDivElement>(null);
  const customerSectionRef = useRef<HTMLDivElement>(null);
  const actionBarRef = useRef<HTMLDivElement>(null);
  const suppressSearchAutoScrollRef = useRef(false);
  const productRowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const customerOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [quickJumpNav, setQuickJumpNav] = useState<PosQuickJumpResolution>({
    stops: [],
    upStop: null,
    downStop: null,
    canGoUp: false,
    canGoDown: false,
  });

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );

  useEffect(() => {
    savePosTabsState(tabs, activeTab.id);
    onDraftTabCountChange?.(tabs.length);
  }, [tabs, activeTab.id, onDraftTabCountChange]);

  useEffect(() => {
    if (!autoCloseNotice) return;
    setSubmitMessage(autoCloseNotice);
    onConsumeAutoCloseNotice?.();
  }, [autoCloseNotice, onConsumeAutoCloseNotice]);

  useEffect(() => {
    setErrors({});
    setShowCustomerDropdown(false);
    setIsMobileQrOpen(false);
  }, [activeTab.id]);

  // Keep untouched blank draft tabs synchronized if loaded orders already use their minute code
  useEffect(() => {
    if (orders.length === 0) return;
    const now = new Date();
    const takenBaseCodes = new Set(
      orders
        .map((o) => stripOrderCodeCustomerSuffix(o.orderCode).toUpperCase())
        .filter(Boolean),
    );
    setTabs((prevTabs) => {
      let changed = false;
      const orderCodes = orders.map((o) => o.orderCode);
      const updated = prevTabs.map((tab, idx) => {
        if (tab.sourceOrderCode || !isPosTabBlank(tab)) return tab;
        const base = stripOrderCodeCustomerSuffix(tab.orderCode).toUpperCase();
        if (!base || !takenBaseCodes.has(base)) return tab;
        const siblingCodes = prevTabs
          .slice(0, idx)
          .map((t) => t.orderCode);
        const nextCode = generateUniqueOrderCode(now, [...orderCodes, ...siblingCodes]);
        if (nextCode === tab.orderCode) return tab;
        changed = true;
        return { ...tab, orderCode: nextCode };
      });
      return changed ? updated : prevTabs;
    });
  }, [orders]);

  useEffect(() => {
    if (!showCustomerDropdown) return;
    const handlePointerDownOutside = (event: MouseEvent) => {
      if (
        customerComboboxRef.current &&
        !customerComboboxRef.current.contains(event.target as Node)
      ) {
        setShowCustomerDropdown(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDownOutside);
    return () => {
      document.removeEventListener('mousedown', handlePointerDownOutside);
    };
  }, [showCustomerDropdown]);

  useEffect(() => {
    if (
      !pendingOrderToLoad ||
      pendingOrderToLoad.nonce === lastLoadedNonceRef.current
    ) {
      return;
    }
    lastLoadedNonceRef.current = pendingOrderToLoad.nonce;
    const current = tabsStateRef.current;
    const next = openOrderInPosTabs(
      current.tabs,
      current.activeTabId,
      pendingOrderToLoad.order,
    );
    setTabs(next.tabs);
    setActiveTabId(next.activeTabId);
    if (pendingOrderToLoad.order.address.trim()) {
      setAddressManuallyEditedByTab((prev) => ({
        ...prev,
        [next.activeTabId]: true,
      }));
    }
    setPendingProduct(null);
    setPendingQtyInput('');
    setProductQuery('');
    setSubmitMessage({
      type: 'success',
      text: `Đã mở đơn ${pendingOrderToLoad.order.orderCode} sang tab bán hàng để xử lý.`,
    });
    onConsumePendingOrderToLoad?.();
    window.requestAnimationFrame(() => {
      alignPosSection('order-top');
    });
  }, [pendingOrderToLoad, onConsumePendingOrderToLoad]);

  const categoryGroupsState = useMemo(
    () => buildPosMainCategoryGroups(products, categories, 4),
    [products, categories],
  );

  const selectedParentGroup = useMemo(() => {
    if (categoryFilter === 'all') return null;
    const normSelected = normalizeCategoryKey(categoryFilter);
    return (
      categoryGroupsState.allGroups.find(
        (group) =>
          normalizeCategoryKey(group.name) === normSelected ||
          group.children.some(
            (child) => normalizeCategoryKey(child.name) === normSelected,
          ),
      ) ?? null
    );
  }, [categoryFilter, categoryGroupsState.allGroups]);

  const filteredProducts = useMemo(
    () =>
      filterPosProductsByCategoryAndQuery(
        products,
        categoryFilter,
        categories,
        productQuery,
      ),
    [products, categoryFilter, categories, productQuery],
  );

  const totalIncompleteOrderCount = useMemo(
    () => getIncompletePosOrders(orders).length,
    [orders],
  );

  const incompleteOrders = useMemo(
    () =>
      getIncompletePosOrders(orders, {
        filter: incompleteOrderFilter,
        query: incompleteOrderQuery,
      }),
    [orders, incompleteOrderFilter, incompleteOrderQuery],
  );

  const recentCompletedOrders = useMemo(
    () => getRecentCompletedPosOrders(orders, 5),
    [orders],
  );

  const recentDeletedOrders = useMemo(
    () => getRecentDeletedPosOrders(deletedOrders, 5),
    [deletedOrders],
  );

  const matchingCustomers = useMemo(() => {
    const query = activeTab.customerName.trim() || activeTab.phone.trim();
    return rankCustomerMatchesForQuery(customers, query, 8);
  }, [customers, activeTab.customerName, activeTab.phone]);

  useEffect(() => {
    setHighlightedProductIdx(0);
    setHasArrowNavigatedProducts(false);
  }, [productQuery, categoryFilter, filteredProducts.length]);

  useEffect(() => {
    if (!hasArrowNavigatedProducts) return;
    productRowRefs.current[highlightedProductIdx]?.scrollIntoView({
      block: 'nearest',
    });
  }, [highlightedProductIdx, hasArrowNavigatedProducts]);

  useEffect(() => {
    setHighlightedCustomerIdx(-1);
  }, [activeTab.customerName, matchingCustomers.length, showCustomerDropdown]);

  useEffect(() => {
    if (!showCustomerDropdown || highlightedCustomerIdx < 0) return;
    customerOptionRefs.current[highlightedCustomerIdx]?.scrollIntoView({
      block: 'nearest',
    });
  }, [highlightedCustomerIdx, showCustomerDropdown]);

  const activeSourceOrder = useMemo(() => {
    if (!activeTab.sourceOrderId && !activeTab.sourceOrderCode) return null;
    return (
      orders.find(
        (o) =>
          (activeTab.sourceOrderId && o.id === activeTab.sourceOrderId) ||
          (activeTab.sourceOrderCode && o.orderCode === activeTab.sourceOrderCode),
      ) ?? null
    );
  }, [orders, activeTab.sourceOrderId, activeTab.sourceOrderCode]);

  const canRestoreDeleted = canRestoreDeletedOrdersForRole(userRole);
  const posEditLockReason = useMemo(() => {
    if (!activeTab.sourceOrderCode && !activeTab.sourceOrderId) return null;
    const targetOrder = activeSourceOrder ?? {
      isConfirmed: activeTab.isConfirmed,
      isDelivered: activeTab.isDelivered,
      isPaid: activeTab.isPaid,
      createdAtIso: activeTab.createdAtIso,
    };
    return getOrderPermissionLockReason(userRole, targetOrder);
  }, [
    userRole,
    activeTab.sourceOrderCode,
    activeTab.sourceOrderId,
    activeTab.isConfirmed,
    activeTab.isDelivered,
    activeTab.isPaid,
    activeTab.createdAtIso,
    activeSourceOrder,
  ]);
  const isPosOrderLocked = Boolean(posEditLockReason);

  const selectedCustomerRecord = useMemo(() => {
    const cleanPhone = activeTab.phone.replace(/[\s.-]/g, '').trim();
    if (activeTab.customerId) {
      const byId = customers.find((c) => c.id === activeTab.customerId);
      if (byId) return byId;
    }
    if (cleanPhone.length >= 4) {
      return (
        customers.find(
          (c) => c.phone === cleanPhone || customerPhoneMatchesQuery(c.phone, cleanPhone),
        ) ?? null
      );
    }
    return null;
  }, [customers, activeTab.customerId, activeTab.phone]);

  const savedCustomerAddresses = useMemo(
    () => splitCustomerAddresses(selectedCustomerRecord?.defaultAddress),
    [selectedCustomerRecord],
  );

  const totals = useMemo(
    () =>
      calculatePosOrderTotals(
        activeTab.items,
        activeTab.discountAmount,
        activeTab.extraFees,
      ),
    [activeTab.items, activeTab.discountAmount, activeTab.extraFees],
  );

  const canMergeUnpaidOrders =
    canDeleteOrdersForRole(userRole) && Boolean(onMergeCustomerUnpaidOrders);

  const unpaidMergeLookup = useMemo(
    () => buildOrderCustomerMergeLookup(orders, customers),
    [orders, customers],
  );

  const activeTabMergeContext = useMemo(() => {
    if (!canMergeUnpaidOrders) return null;
    return resolvePosTabUnpaidMergeInfo({
      activeTab,
      selectedCustomer: selectedCustomerRecord,
      activeSourceOrder,
      orders,
      customers,
      isActiveTabLocked: isPosOrderLocked,
      activeTabTotal: totals.total,
    });
  }, [
    canMergeUnpaidOrders,
    activeTab,
    selectedCustomerRecord,
    activeSourceOrder,
    orders,
    customers,
    isPosOrderLocked,
    totals.total,
  ]);

  useEffect(() => {
    if (!pendingPosMerge || isMergingPosOrders) return;
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPendingPosMerge(null);
        setPosMergeError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingPosMerge, isMergingPosOrders]);

  const hasEligibleAutoCloseTab = useMemo(
    () => tabs.some((tab) => isPosTabEligibleForAutoClose(tab)),
    [tabs],
  );

  const remainingAutoCloseMs = useMemo(
    () =>
      getPosTabRemainingAutoCloseMs(
        activeTab,
        autoCloseNowMs,
        autoCloseTimeoutMs,
      ),
    [activeTab, autoCloseNowMs, autoCloseTimeoutMs],
  );

  useEffect(() => {
    let isCancelled = false;

    const checkAndAutoCloseExpiredTabs = async () => {
      const nowMs = Date.now();
      if (hasEligibleAutoCloseTab) {
        setAutoCloseNowMs(nowMs);
      }
      if (isBusyRef.current) return;

      const ctx = autoCloseContextRef.current;
      const expired = findExpiredPosTabs(
        tabsStateRef.current.tabs,
        nowMs,
        ctx.autoCloseTimeoutMs,
      ).filter((tab) => !autoClosingTabIdsRef.current.has(tab.id));

      if (expired.length === 0) return;

      for (const tab of expired) {
        autoClosingTabIdsRef.current.add(tab.id);
      }

      const outcomes: AutoCloseExpiredPosTabOutcome[] = [];
      try {
        for (const expiredTab of expired) {
          if (isCancelled) break;
          const outcome = await processExpiredPosTab({
            tab: expiredTab,
            orders: ctx.orders,
            customers: ctx.customers,
            userRole: ctx.userRole,
            onCreateOrder: ctx.onCreateOrder,
            onUpdateOrder: ctx.onUpdateOrder,
            onRefreshCustomers: ctx.onRefreshCustomers,
          });
          if (outcome) {
            outcomes.push(outcome);
          }
        }

        if (isCancelled || outcomes.length === 0) return;

        const closedIds = outcomes.map((o) => o.tabId);
        const latestState = tabsStateRef.current;
        const activeWasClosed = closedIds.includes(latestState.activeTabId);
        const nextState = closeProcessedPosTabs({
          tabs: latestState.tabs,
          activeTabId: latestState.activeTabId,
          closedTabIds: closedIds,
          orders: autoCloseContextRef.current.orders,
          now: new Date(),
        });

        setTabs(nextState.tabs);
        setActiveTabId(nextState.activeTabId);
        if (activeWasClosed) {
          setPendingProduct(null);
          setPendingQtyInput('');
          setProductQuery('');
          setCategoryFilter('all');
          setIsMobileFilterOpen(false);
          setIsMobileQrOpen(false);
          setPendingPosMerge(null);
          setPosMergeError(null);
        }

        const summaryMessage = formatPosAutoCloseSummaryMessage(outcomes);
        if (summaryMessage) {
          setSubmitMessage(summaryMessage);
        }
      } finally {
        for (const tab of expired) {
          autoClosingTabIdsRef.current.delete(tab.id);
        }
      }
    };

    void checkAndAutoCloseExpiredTabs();
    const timer = window.setInterval(() => {
      void checkAndAutoCloseExpiredTabs();
    }, 1000);

    return () => {
      isCancelled = true;
      window.clearInterval(timer);
    };
  }, [hasEligibleAutoCloseTab, autoCloseTimeoutMs]);

  const touchActiveTabActivity = () => {
    const now = new Date();
    setAutoCloseNowMs(now.getTime());
    setTabs((prevTabs) => {
      let changed = false;
      const updated = prevTabs.map((tab) => {
        if (tab.id !== activeTab.id || isPosTabBlank(tab)) {
          return tab;
        }
        changed = true;
        return touchPosTabActivity(tab, now);
      });
      return changed ? updated : prevTabs;
    });
  };

  const handleExtendActiveTabTimer = () => {
    const now = new Date();
    setAutoCloseNowMs(now.getTime());
    setTabs((prevTabs) =>
      prevTabs.map((tab) =>
        tab.id === activeTab.id ? touchPosTabActivity(tab, now) : tab,
      ),
    );
  };

  const handleSelectPosTab = (tabId: string) => {
    const now = new Date();
    setAutoCloseNowMs(now.getTime());
    setActiveTabId(tabId);
    setTabs((prevTabs) =>
      prevTabs.map((tab) => {
        if (
          tab.id !== tabId ||
          isPosTabBlank(tab) ||
          isPosTabAutoCloseExpired(tab, now.getTime(), autoCloseTimeoutMs)
        ) {
          return tab;
        }
        return touchPosTabActivity(tab, now);
      }),
    );
  };

  const updateActiveTab = (updater: (prev: PosDraftTab) => PosDraftTab) => {
    const now = new Date();
    setAutoCloseNowMs(now.getTime());
    setTabs((prevTabs) =>
      prevTabs.map((tab) =>
        tab.id === activeTab.id
          ? touchPosTabActivity(updater(tab), now)
          : tab,
      ),
    );
  };

  const getStickyHeaderHeight = () => {
    if (typeof window === 'undefined') return 64;
    const headerEl = document.querySelector('header');
    return headerEl
      ? Math.round(headerEl.getBoundingClientRect().height)
      : window.innerWidth >= 768
        ? 64
        : 56;
  };

  const alignPosSection = (
    mode: 'product-top' | 'order-top' | 'customer-focus',
  ) => {
    if (typeof window === 'undefined') return;
    window.requestAnimationFrame(() => {
      const targetEl =
        mode === 'product-top'
          ? productSectionRef.current
          : mode === 'order-top'
            ? orderFormRef.current
            : customerSectionRef.current;
      if (!targetEl) return;
      const rect = targetEl.getBoundingClientRect();
      const headerHeight = getStickyHeaderHeight();
      const actionBarHeight = actionBarRef.current
        ? Math.round(actionBarRef.current.getBoundingClientRect().height) + 20
        : window.innerWidth >= 1024
          ? 88
          : 128;
      const targetScrollY = computePosSectionScrollTarget({
        sectionTop: rect.top,
        sectionBottom: rect.bottom,
        currentScrollY: window.scrollY,
        viewportHeight: window.innerHeight,
        headerHeight,
        bottomBarReserve: actionBarHeight,
        mode,
      });
      if (targetScrollY !== null) {
        window.scrollTo({ top: targetScrollY, behavior: 'smooth' });
      }
    });
  };

  const computeLiveQuickJump = (): PosQuickJumpResolution => {
    if (typeof window === 'undefined') {
      return {
        stops: [],
        upStop: null,
        downStop: null,
        canGoUp: false,
        canGoDown: false,
      };
    }

    const anchors: PosQuickJumpAnchor[] = [];
    if (productSectionRef.current) {
      anchors.push({
        id: 'search',
        label: 'Tìm kiếm hàng',
        rectTop: productSectionRef.current.getBoundingClientRect().top,
      });
    }
    if (orderFormRef.current) {
      anchors.push({
        id: 'order',
        label: 'Nội dung đơn hàng',
        rectTop: orderFormRef.current.getBoundingClientRect().top,
      });
    }
    if (incompleteOrdersSectionRef.current) {
      anchors.push({
        id: 'incomplete',
        label: 'Đơn chưa hoàn tất',
        rectTop: incompleteOrdersSectionRef.current.getBoundingClientRect().top,
      });
    }
    if (completedOrdersSectionRef.current) {
      anchors.push({
        id: 'completed',
        label: 'Đơn hoàn tất gần đây',
        rectTop: completedOrdersSectionRef.current.getBoundingClientRect().top,
      });
    }
    if (deletedOrdersSectionRef.current) {
      anchors.push({
        id: 'deleted',
        label: 'Đơn đã xóa gần đây',
        rectTop: deletedOrdersSectionRef.current.getBoundingClientRect().top,
      });
    }

    const maxScrollY = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight,
    );

    return resolvePosQuickJumpTarget({
      anchors,
      currentScrollY: window.scrollY,
      headerHeight: getStickyHeaderHeight(),
      maxScrollY,
    });
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let frameId: number | null = null;
    const scheduleSync = () => {
      if (frameId !== null) return;
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        setQuickJumpNav(computeLiveQuickJump());
      });
    };

    scheduleSync();
    window.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', scheduleSync, { passive: true });
    return () => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }
      window.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
    };
  }, [
    tabs.length,
    activeTab.id,
    activeTab.items.length,
    incompleteOrders.length,
    recentCompletedOrders.length,
    recentDeletedOrders.length,
    canRestoreDeleted,
    showCustomerDetailsByTab,
    errors.phone,
    errors.address,
  ]);

  const handlePosQuickJump = (direction: 'up' | 'down') => {
    if (typeof window === 'undefined') return;
    const live = computeLiveQuickJump();
    setQuickJumpNav(live);
    const target = direction === 'up' ? live.upStop : live.downStop;
    if (!target) return;
    window.scrollTo({ top: target.targetScrollY, behavior: 'smooth' });
  };

  const focusSearchInput = () => {
    suppressSearchAutoScrollRef.current = true;
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true });
      window.setTimeout(() => {
        suppressSearchAutoScrollRef.current = false;
      }, 60);
    });
  };

  const handleProductSearchFocus = () => {
    if (suppressSearchAutoScrollRef.current) {
      suppressSearchAutoScrollRef.current = false;
      return;
    }
    alignPosSection('product-top');
  };

  const handleProductSearchClick = () => {
    alignPosSection('product-top');
  };

  const focusQtyInput = () => {
    window.requestAnimationFrame(() => {
      qtyInputRef.current?.focus();
    });
  };

  const handleAddTab = () => {
    const now = new Date();
    const existingCodes = [
      ...orders.map((o) => o.orderCode),
      ...tabs.map((t) => t.orderCode),
    ];
    const nextTab = createNewPosTab(tabs.length + 1, now, 1, existingCodes);
    setTabs((prev) => [...prev, nextTab]);
    setActiveTabId(nextTab.id);
    setPendingProduct(null);
    setPendingQtyInput('');
    setProductQuery('');
    setSubmitMessage(null);
    focusSearchInput();
  };

  const handleCloseTab = (tabId: string) => {
    const now = new Date();
    const existingCodes = [
      ...orders.map((o) => o.orderCode),
      ...tabs.filter((t) => t.id !== tabId).map((t) => t.orderCode),
    ];
    const next = closePosTab(tabs, activeTab.id, tabId, now, 1, existingCodes);
    setTabs(next.tabs);
    setActiveTabId(next.activeTabId);
    setPendingProduct(null);
    setPendingQtyInput('');
  };

  const handleSelectCategoryFilter = (
    nextCategory: string,
    isChildCategory: boolean = false,
  ) => {
    touchActiveTabActivity();
    setCategoryFilter(nextCategory);
    if (
      isChildCategory ||
      shouldHidePosFilterOnCategorySelect(nextCategory, categoryGroupsState.allGroups)
    ) {
      setIsMobileFilterOpen(false);
    }
  };

  const commitProductToActiveTab = (
    product: Product,
    variant: string,
    quantity: number,
    trigger: PosPostAddTrigger = 'quick-add',
    packOption?: EffectiveSellingPackOption,
  ) => {
    if (isPosOrderLocked) {
      setSubmitMessage({
        type: 'warning',
        text: posEditLockReason ?? 'Đơn hàng đang ở chế độ chỉ xem.',
      });
      return;
    }
    const resolvedVariant = variant.trim() || product.variants[0] || 'Tiêu chuẩn';
    const resolvedPack = packOption ?? resolveSellingPackOption(product);
    let conversionNotice: string | undefined;
    updateActiveTab((tab) => {
      const addedItems = addPosItemToDraft(
        tab.items,
        product,
        resolvedVariant,
        quantity,
        resolvedPack,
      );
      const conversion = autoConvertPosItemPacks(
        addedItems,
        product,
        resolvedVariant,
      );
      if (conversion.converted && conversion.summaryText) {
        conversionNotice = conversion.summaryText;
      }
      const nextItems = conversion.items;
      const nextTotals = calculatePosOrderTotals(
        nextItems,
        tab.discountAmount,
        tab.extraFees,
      );
      return {
        ...tab,
        items: nextItems,
        discountAmount: nextTotals.discountAmount,
        discountPercent: nextTotals.discountPercent,
      };
    });
    if (conversionNotice) {
      setScanFeedback(conversionNotice);
    }
    setCategoryFilter('all');
    setIsMobileFilterOpen(false);
    setProductQuery('');
    if (resolvePosPostAddFocusTarget(trigger) === 'search') {
      focusSearchInput();
    }
  };

  const stageProductForQuantity = (product: Product) => {
    if (isPosOrderLocked) {
      setSubmitMessage({
        type: 'warning',
        text: posEditLockReason ?? 'Đơn hàng đang ở chế độ chỉ xem.',
      });
      return;
    }
    touchActiveTabActivity();
    setPendingProduct(product);
    setPendingVariant(product.variants[0] ?? 'Tiêu chuẩn');
    setPendingUnit(resolveSellingPackOption(product).label);
    setPendingQtyInput('');
    setScanFeedback(null);
    focusQtyInput();
  };

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      if (filteredProducts.length > 0) {
        e.preventDefault();
        setHasArrowNavigatedProducts(true);
        setHighlightedProductIdx((prev) =>
          resolvePosListHighlightIndex(prev, filteredProducts.length, 'down', false),
        );
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      if (filteredProducts.length > 0) {
        e.preventDefault();
        setHasArrowNavigatedProducts(true);
        setHighlightedProductIdx((prev) =>
          resolvePosListHighlightIndex(prev, filteredProducts.length, 'up', false),
        );
      }
      return;
    }

    if (e.key === 'Escape') {
      if (productQuery || hasArrowNavigatedProducts) {
        e.preventDefault();
        setProductQuery('');
        setHasArrowNavigatedProducts(false);
        setHighlightedProductIdx(0);
      }
      return;
    }

    if (e.key !== 'Enter') return;
    e.preventDefault();

    const action = resolvePosSearchEnterAction({
      query: productQuery,
      filteredProducts,
      allProducts: products,
      highlightedIndex: highlightedProductIdx,
      hasUserNavigated: hasArrowNavigatedProducts,
    });

    if (!action.product) {
      setScanFeedback(
        productQuery.trim()
          ? `Không tìm thấy sản phẩm khớp "${productQuery.trim()}".`
          : null,
      );
      return;
    }

    if (action.trigger === 'barcode-enter') {
      stageProductForQuantity(action.product);
      return;
    }

    // Cách A: Đang highlight / tìm kiếm bằng bàn phím -> Enter thêm +1 ngay và giữ focus ở ô tìm kiếm
    setPendingProduct(null);
    setPendingUnit('');
    setPendingQtyInput('');
    const enterPack = resolveSellingPackOption(action.product);
    commitProductToActiveTab(
      action.product,
      action.product.variants[0] ?? 'Tiêu chuẩn',
      1,
      'quick-add',
      enterPack,
    );
    setScanFeedback(
      `Đã thêm nhanh 1 ${enterPack.label} × ${action.product.name} vào đơn.`,
    );
    setHasArrowNavigatedProducts(false);
    setHighlightedProductIdx(0);
  };

  const commitPendingAndClear = (quantity: number) => {
    if (!pendingProduct) return;
    const activePack = resolveSellingPackOption(pendingProduct, pendingUnit);
    commitProductToActiveTab(
      pendingProduct,
      pendingVariant,
      quantity,
      'commit-pending',
      activePack,
    );
    setScanFeedback(
      `Đã thêm ${formatVnNumber(quantity, { maximumFractionDigits: 2 })} ${activePack.label} × ${pendingProduct.name} vào đơn.`,
    );
    setPendingProduct(null);
    setPendingUnit('');
    setPendingQtyInput('');
  };

  const handleQtyChange = (rawValue: string) => {
    if (!pendingProduct) return;
    touchActiveTabActivity();
    const activePendingPack = resolveSellingPackOption(pendingProduct, pendingUnit);

    // Guard against trailing space inserted by some virtual/IME keyboards
    if (rawValue.endsWith(' ')) {
      const cleaned = rawValue.slice(0, -1);
      const analysisBeforeSpace = analyzePosQtyInputChange(cleaned, products);
      if (analysisBeforeSpace.kind === 'barcode-scan') {
        commitProductToActiveTab(
          pendingProduct,
          pendingVariant,
          1,
          'chained-barcode-scan',
          activePendingPack,
        );
        stageProductForQuantity(analysisBeforeSpace.product);
        return;
      }
      const { quantity } = resolvePosQtyInputCommit(cleaned);
      commitPendingAndClear(quantity);
      return;
    }

    const analysis = analyzePosQtyInputChange(rawValue, products);
    if (analysis.kind === 'barcode-scan') {
      commitProductToActiveTab(
        pendingProduct,
        pendingVariant,
        1,
        'chained-barcode-scan',
        activePendingPack,
      );
      setScanFeedback(
        `Đã thêm 1 ${activePendingPack.label} × ${pendingProduct.name} · Đang chờ số lượng cho ${analysis.product.name}`,
      );
      setPendingProduct(analysis.product);
      setPendingVariant(analysis.product.variants[0] ?? 'Tiêu chuẩn');
      setPendingUnit(resolveSellingPackOption(analysis.product).label);
      setPendingQtyInput('');
      focusQtyInput();
      return;
    }

    if (analysis.kind === 'switch-to-search') {
      commitProductToActiveTab(
        pendingProduct,
        pendingVariant,
        1,
        'switch-to-search',
        activePendingPack,
      );
      setScanFeedback(
        `Đã thêm 1 ${activePendingPack.label} × ${pendingProduct.name} và chuyển sang tìm "${analysis.query.trim()}".`,
      );
      setPendingProduct(null);
      setPendingUnit('');
      setPendingQtyInput('');
      setProductQuery(analysis.query);
      return;
    }

    setPendingQtyInput(rawValue);
  };

  const handleQtyKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!pendingProduct) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      setPendingProduct(null);
      setPendingUnit('');
      setPendingQtyInput('');
      focusSearchInput();
      return;
    }

    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      const analysis = analyzePosQtyInputChange(pendingQtyInput, products);
      if (analysis.kind === 'barcode-scan') {
        const activePendingPack = resolveSellingPackOption(
          pendingProduct,
          pendingUnit,
        );
        commitProductToActiveTab(
          pendingProduct,
          pendingVariant,
          1,
          'chained-barcode-scan',
          activePendingPack,
        );
        setScanFeedback(
          `Đã thêm 1 ${activePendingPack.label} × ${pendingProduct.name} · Đang chờ số lượng cho ${analysis.product.name}`,
        );
        setPendingProduct(analysis.product);
        setPendingVariant(analysis.product.variants[0] ?? 'Tiêu chuẩn');
        setPendingUnit(resolveSellingPackOption(analysis.product).label);
        setPendingQtyInput('');
        focusQtyInput();
        return;
      }

      const { valid, quantity } = resolvePosQtyInputCommit(pendingQtyInput);
      if (!valid) {
        setScanFeedback('Số lượng phải lớn hơn 0.');
        return;
      }
      commitPendingAndClear(quantity);
    }
  };

  const handleUpdateLineQty = (
    productId: string,
    variant: string,
    nextQuantity: number,
    unit?: string,
    options?: { autoConvertPacks?: boolean },
  ) => {
    if (isPosOrderLocked) return;
    let conversionNotice: string | undefined;
    const matchedProduct = options?.autoConvertPacks
      ? products.find((p) => p.id === productId)
      : undefined;
    updateActiveTab((tab) => {
      const updatedItems = setPosItemQuantity(
        tab.items,
        productId,
        variant,
        nextQuantity,
        unit,
      );
      const conversion =
        matchedProduct && nextQuantity > 0
          ? autoConvertPosItemPacks(updatedItems, matchedProduct, variant)
          : { items: updatedItems, converted: false as const };
      if (conversion.converted && conversion.summaryText) {
        conversionNotice = conversion.summaryText;
      }
      const nextItems = conversion.items;
      const nextTotals = calculatePosOrderTotals(
        nextItems,
        tab.discountAmount,
        tab.extraFees,
      );
      return {
        ...tab,
        items: nextItems,
        discountAmount: nextTotals.discountAmount,
        discountPercent: nextTotals.discountPercent,
      };
    });
    if (conversionNotice) {
      setScanFeedback(conversionNotice);
    }
  };

  const handleChangeLinePack = (item: CartItem, nextUnitLabel: string) => {
    if (isPosOrderLocked) return;
    const product = products.find((p) => p.id === item.productId);
    if (!product) return;
    updateActiveTab((tab) => {
      const nextItems = changePosItemPack(
        tab.items,
        product,
        {
          productId: item.productId,
          variant: item.variant,
          unit: item.unit,
        },
        nextUnitLabel,
      );
      const nextTotals = calculatePosOrderTotals(
        nextItems,
        tab.discountAmount,
        tab.extraFees,
      );
      return {
        ...tab,
        items: nextItems,
        discountAmount: nextTotals.discountAmount,
        discountPercent: nextTotals.discountPercent,
      };
    });
  };

  const handleDiscountPercentChange = (raw: string) => {
    if (isPosOrderLocked) return;
    const sanitized = sanitizePercentDraftInput(raw);
    setDiscountPercentDraftByTab((prev) => ({
      ...prev,
      [activeTab.id]: sanitized,
    }));
    const pct = sanitized === '' ? 0 : parseClampedPercent(sanitized);
    const synced = syncOrderDiscountFromPercent(totals.subtotal, pct);
    updateActiveTab((tab) => ({
      ...tab,
      discountPercent: synced.discountPercent,
      discountAmount: synced.discountAmount,
    }));
  };

  const handleDiscountAmountChange = (raw: string) => {
    if (isPosOrderLocked) return;
    setDiscountPercentDraftByTab((prev) => {
      if (prev[activeTab.id] === undefined || prev[activeTab.id] === null) {
        return prev;
      }
      return { ...prev, [activeTab.id]: null };
    });
    const cleanNum = Number(sanitizeIntegerVndInput(raw));
    const synced = syncOrderDiscountFromAmount(
      totals.subtotal,
      Number.isFinite(cleanNum) ? cleanNum : 0,
    );
    updateActiveTab((tab) => ({
      ...tab,
      discountPercent: synced.discountPercent,
      discountAmount: synced.discountAmount,
    }));
  };

  const handleAddPresetFee = (label: string) => {
    if (isPosOrderLocked) return;
    updateActiveTab((tab) => {
      const current = normalizeExtraFees(tab.extraFees);
      const existing = current.find(
        (f) => f.label.toLowerCase() === label.toLowerCase(),
      );
      if (existing) {
        return tab;
      }
      return {
        ...tab,
        extraFees: [...current, { label, amount: 0 }],
      };
    });
  };

  const handleAddCustomFee = () => {
    if (isPosOrderLocked) return;
    const cleanLabel = customFeeLabel.trim() || 'Phụ phí khác';
    const cleanAmount = Math.max(
      0,
      Math.round(Number(customFeeAmount.replace(/[^\d]/g, '')) || 0),
    );
    if (!customFeeLabel.trim() && cleanAmount <= 0) return;

    updateActiveTab((tab) => {
      const current = normalizeExtraFees(tab.extraFees);
      const nextFees: ExtraFeeItem[] = [...current, { label: cleanLabel, amount: cleanAmount }];
      return {
        ...tab,
        extraFees: nextFees,
      };
    });
    setCustomFeeLabel('');
    setCustomFeeAmount('');
  };

  const handleUpdateFeeAmount = (idx: number, rawAmount: string) => {
    if (isPosOrderLocked) return;
    const cleanAmount = Math.max(
      0,
      Math.round(Number(rawAmount.replace(/[^\d]/g, '')) || 0),
    );
    updateActiveTab((tab) => {
      const current = normalizeExtraFees(tab.extraFees);
      return {
        ...tab,
        extraFees: current.map((fee, i) =>
          i === idx ? { ...fee, amount: cleanAmount } : fee,
        ),
      };
    });
  };

  const handleRemoveFee = (idx: number) => {
    if (isPosOrderLocked) return;
    updateActiveTab((tab) => {
      const current = normalizeExtraFees(tab.extraFees);
      return {
        ...tab,
        extraFees: current.filter((_, i) => i !== idx),
      };
    });
  };

  const handleSelectCustomer = (customer: CustomerRecord) => {
    if (isPosOrderLocked) return;
    const addresses = splitCustomerAddresses(customer.defaultAddress);
    const primaryAddress = addresses[0] ?? '';
    const shouldFocusSearchAfterSelect = activeTab.items.length === 0;
    updateActiveTab((tab) => {
      const nextName = customer.fullName || tab.customerName;
      return {
        ...tab,
        customerId: customer.id,
        customerName: nextName,
        phone: customer.phone,
        deliveryMethod: 'delivery',
        address: primaryAddress,
        orderCode: syncPosTabOrderCodeWithCustomer(tab, nextName),
      };
    });
    setAddressManuallyEditedByTab((prev) => ({
      ...prev,
      [activeTab.id]: false,
    }));
    setShowCustomerDropdown(false);
    setErrors({});
    if (shouldFocusSearchAfterSelect) {
      focusSearchInput();
    } else {
      alignPosSection('customer-focus');
    }
  };

  const persistPosCustomerForTab = async (
    tab: PosDraftTab,
  ): Promise<{ tabWithCustomer: PosDraftTab; customerError?: string }> => {
    const cleanName = tab.customerName.trim();
    const cleanPhone = normalizeCustomerPhoneInput(tab.phone);
    const cleanAddress = tab.address.trim();

    if (!cleanName && !cleanPhone) {
      return { tabWithCustomer: tab };
    }
    const isAnonymousWalkIn =
      !cleanPhone && cleanName.toLowerCase() === 'khách lẻ';
    const resolvedPhone =
      cleanPhone || (isAnonymousWalkIn ? '' : cleanName);
    const resolvedName = cleanName || resolvedPhone;

    const res = await upsertPosCustomerInSupabase({
      customerId: tab.customerId ?? selectedCustomerRecord?.id ?? null,
      fullName: resolvedName,
      phone: resolvedPhone,
      address: cleanAddress,
    });

    if (res.customer) {
      const persistedId = res.customer.id;
      setTabs((prevTabs) =>
        prevTabs.map((t) =>
          t.id === tab.id ? { ...t, customerId: persistedId } : t,
        ),
      );
      await onRefreshCustomers?.();
      return {
        tabWithCustomer: {
          ...tab,
          customerId: persistedId,
        },
      };
    }

    return {
      tabWithCustomer: tab,
      customerError: res.errorMessage,
    };
  };

  const handleCompleteOrSaveOrder = async (
    mode: 'save' | 'cash' | 'transfer',
    e?: FormEvent,
  ) => {
    e?.preventDefault();
    if (isSubmitting || isExportingImage || isPrintingOnly) return;
    if (activeTab.items.length === 0) {
      setSubmitMessage({
        type: 'error',
        text: 'Đơn hàng đang trống. Vui lòng chọn ít nhất 1 sản phẩm.',
      });
      return;
    }

    // Đơn đã hoàn tất / đã hủy / quá 24h với tài khoản staff: chỉ cho in lại, không ghi đè đơn trên DB
    if (isPosOrderLocked && activeTab.sourceOrderCode) {
      if (mode !== 'save') {
        setSubmitMessage({
          type: 'warning',
          text: posEditLockReason ?? 'Đơn hàng đã khóa chỉnh sửa.',
        });
        return;
      }
      setIsSubmitting(true);
      setSubmitMessage(null);
      try {
        const readOnlyOrder =
          activeSourceOrder ??
          buildOrderRecordFromPosTab(activeTab, { markConfirmedAndPaid: false });
        const finalOrderCode = readOnlyOrder.orderCode || activeTab.orderCode;
        const now = new Date();
        const existingCodes = [
          ...orders.map((o) => o.orderCode),
          ...tabs.map((t) => t.orderCode),
          finalOrderCode,
        ];
        const nextState = closePosTab(
          tabs,
          activeTab.id,
          activeTab.id,
          now,
          1,
          existingCodes,
        );
        setTabs(nextState.tabs);
        setActiveTabId(nextState.activeTabId);
        setSubmitMessage({
          type: 'success',
          text: `Đã đóng tab chỉ xem ${finalOrderCode} (${formatVnd(readOnlyOrder.total)}) và chuyển sang đơn mới.`,
        });
        focusSearchInput();
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    const validationErrors = validateCheckoutForm(
      {
        customerName: activeTab.customerName,
        phone: activeTab.phone,
        address: activeTab.address,
        note: activeTab.note,
        deliveryMethod: 'delivery',
        paymentMethod: activeTab.paymentMethod,
      },
      { allowEmptyPhone: true, minAddressLength: 0 },
    );

    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      if (validationErrors.phone || validationErrors.address) {
        alignPosSection('customer-focus');
      } else if (validationErrors.customerName) {
        customerNameInputRef.current?.focus({ preventScroll: true });
      }
      return;
    }

    setIsSubmitting(true);
    setSubmitMessage(null);
    try {
      const { tabWithCustomer, customerError } =
        await persistPosCustomerForTab(activeTab);

      const orderRecord = buildOrderRecordFromPosTab(
        tabWithCustomer,
        mode === 'save'
          ? { markConfirmedAndPaid: false }
          : { completionMode: mode },
      );

      const isEditingExistingOrder = Boolean(
        tabWithCustomer.sourceOrderCode && onUpdateOrder,
      );
      const result = isEditingExistingOrder
        ? await onUpdateOrder!(orderRecord)
        : await onCreateOrder(orderRecord);

      if (result.synced) {
        await onRefreshCustomers?.();
      }

      const savedOrder = result.order ?? orderRecord;
      const finalOrderCode = savedOrder.orderCode || orderRecord.orderCode;
      const printResult =
        mode === 'save'
          ? { triggered: false, channel: 'skipped' as const, ok: true, message: '' }
          : await executeSmartOrderPrint(savedOrder, shopSettings, 'invoice');
      const printSuffix = printResult.triggered
        ? printResult.ok
          ? printResult.channel === 'browser'
            ? ', mở lệnh in hóa đơn'
            : `, ${printResult.message.charAt(0).toLowerCase()}${printResult.message.slice(1).replace(/\.$/, '')}`
          : ` (Lỗi in LAN: ${printResult.message})`
        : '';

      const now = new Date();
      const existingCodes = [
        ...orders.map((o) => o.orderCode),
        ...tabs.map((t) => t.orderCode),
        finalOrderCode,
      ];
      const nextState = closePosTab(tabs, activeTab.id, activeTab.id, now, 1, existingCodes);
      setTabs(nextState.tabs);
      setActiveTabId(nextState.activeTabId);
      setPendingProduct(null);
      setPendingQtyInput('');
      setProductQuery('');
      setCategoryFilter('all');
      setIsMobileFilterOpen(false);
      setIsMobileQrOpen(false);

      const completionSummary =
        mode === 'cash'
          ? 'Đã thu tiền mặt & hoàn thành'
          : mode === 'transfer'
            ? 'Đã nhận chuyển khoản & hoàn thành'
            : savedOrder.isPaid && savedOrder.isDelivered && savedOrder.isConfirmed
              ? 'Đã hoàn tất'
              : savedOrder.isPaid
                ? `Đã xác nhận · ${getPaymentMethodLabel(savedOrder.paymentMethod)}`
                : savedOrder.isDelivered
                  ? 'Đã xác nhận · Đã nhận hàng'
                  : savedOrder.isConfirmed
                    ? 'Đã xác nhận'
                    : 'Chờ xử lý';

      if (result.synced) {
        setSubmitMessage({
          type: printResult.triggered && !printResult.ok ? 'warning' : 'success',
          text: `${isEditingExistingOrder ? 'Đã cập nhật' : 'Đã lưu'} đơn ${finalOrderCode} (${formatVnd(savedOrder.total)} · ${completionSummary})${printSuffix} và chuyển sang đơn mới.`,
        });
      } else {
        setSubmitMessage({
          type: 'warning',
          text: `${isEditingExistingOrder ? 'Đã cập nhật' : 'Đã lưu tạm'} đơn ${finalOrderCode} trên máy${printSuffix} và chuyển sang đơn mới nhưng chưa đồng bộ Supabase${
            result.errorMessage || customerError
              ? ` (${result.errorMessage || customerError})`
              : ''
          }.`,
        });
      }

      focusSearchInput();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveAndDownloadImageAndClose = async () => {
    if (isExportingImage || isSubmitting || isPrintingOnly) return;
    if (activeTab.items.length === 0) {
      setSubmitMessage({
        type: 'error',
        text: 'Đơn hàng đang trống. Vui lòng chọn ít nhất 1 sản phẩm trước khi tải ảnh.',
      });
      return;
    }

    // Đơn đã hoàn tất / đã hủy / quá 24h với tài khoản staff: chỉ cho tải ảnh hóa đơn, không ghi đè đơn trên DB
    if (isPosOrderLocked && activeTab.sourceOrderCode) {
      setIsExportingImage(true);
      setSubmitMessage(null);
      try {
        const readOnlyOrder =
          activeSourceOrder ??
          buildOrderRecordFromPosTab(activeTab, { markConfirmedAndPaid: false });
        const finalOrderCode = readOnlyOrder.orderCode || activeTab.orderCode;
        const exportResult = await downloadOrderReceiptImage(
          readOnlyOrder,
          shopSettings,
          'invoice',
        );
        const now = new Date();
        const existingCodes = [
          ...orders.map((o) => o.orderCode),
          ...tabs.map((t) => t.orderCode),
          finalOrderCode,
        ];
        const nextState = closePosTab(
          tabs,
          activeTab.id,
          activeTab.id,
          now,
          1,
          existingCodes,
        );
        setTabs(nextState.tabs);
        setActiveTabId(nextState.activeTabId);
        setSubmitMessage({
          type: exportResult.ok ? 'success' : 'warning',
          text: exportResult.ok
            ? `Đã tải ảnh hóa đơn ${finalOrderCode} (${exportResult.fileName}) và chuyển sang đơn mới.`
            : `Không thể tạo ảnh hóa đơn ${finalOrderCode} (${exportResult.errorMessage ?? 'lỗi trình duyệt'}).`,
        });
        focusSearchInput();
      } finally {
        setIsExportingImage(false);
      }
      return;
    }

    const validationErrors = validateCheckoutForm(
      {
        customerName: activeTab.customerName,
        phone: activeTab.phone,
        address: activeTab.address,
        note: activeTab.note,
        deliveryMethod: 'delivery',
        paymentMethod: activeTab.paymentMethod,
      },
      { allowEmptyPhone: true, minAddressLength: 0 },
    );

    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      if (validationErrors.phone || validationErrors.address) {
        alignPosSection('customer-focus');
      } else if (validationErrors.customerName) {
        customerNameInputRef.current?.focus({ preventScroll: true });
      }
      return;
    }

    setIsExportingImage(true);
    setSubmitMessage(null);
    try {
      const { tabWithCustomer, customerError } =
        await persistPosCustomerForTab(activeTab);

      const draftOrder = buildOrderRecordFromPosTab(tabWithCustomer, {
        markConfirmedAndPaid: false,
      });
      const orderRecord: OrderRecord = {
        ...draftOrder,
        paidAmount: draftOrder.isPaid
          ? draftOrder.total
          : activeSourceOrder
            ? Math.min(draftOrder.total, getOrderPaidAmount(activeSourceOrder))
            : 0,
      };

      const isEditingExistingOrder = Boolean(
        tabWithCustomer.sourceOrderCode && onUpdateOrder,
      );
      const result = isEditingExistingOrder
        ? await onUpdateOrder!(orderRecord)
        : await onCreateOrder(orderRecord);

      if (result.synced) {
        await onRefreshCustomers?.();
      }

      const savedOrder = result.order ?? orderRecord;
      const finalOrderCode = savedOrder.orderCode || orderRecord.orderCode;
      const exportResult = await downloadOrderReceiptImage(
        savedOrder,
        shopSettings,
        'invoice',
      );

      const now = new Date();
      const existingCodes = [
        ...orders.map((o) => o.orderCode),
        ...tabs.map((t) => t.orderCode),
        finalOrderCode,
      ];
      const nextState = closePosTab(tabs, activeTab.id, activeTab.id, now, 1, existingCodes);
      setTabs(nextState.tabs);
      setActiveTabId(nextState.activeTabId);
      setPendingProduct(null);
      setPendingQtyInput('');
      setProductQuery('');
      setCategoryFilter('all');
      setIsMobileFilterOpen(false);
      setIsMobileQrOpen(false);

      if (!exportResult.ok) {
        setSubmitMessage({
          type: 'warning',
          text: `Đã lưu đơn ${finalOrderCode} nhưng không thể tạo ảnh hóa đơn (${exportResult.errorMessage ?? 'lỗi trình duyệt'}).`,
        });
      } else if (result.synced) {
        setSubmitMessage({
          type: 'success',
          text: `Đã tải ảnh hóa đơn ${finalOrderCode} (${exportResult.fileName}), lưu đơn và chuyển sang đơn mới.`,
        });
      } else {
        setSubmitMessage({
          type: 'warning',
          text: `Đã tải ảnh hóa đơn ${finalOrderCode} (${exportResult.fileName}) và lưu tạm trên máy nhưng chưa đồng bộ Supabase${
            result.errorMessage || customerError
              ? ` (${result.errorMessage || customerError})`
              : ''
          }.`,
        });
      }
      focusSearchInput();
    } catch (error) {
      setSubmitMessage({
        type: 'error',
        text:
          error instanceof Error
            ? `Không thể tạo ảnh hóa đơn: ${error.message}`
            : 'Không thể tạo ảnh hóa đơn.',
      });
    } finally {
      setIsExportingImage(false);
    }
  };

  const handlePrintActiveTabOnly = async () => {
    if (isPrintingOnly || isSubmitting || isExportingImage) return;
    if (activeTab.items.length === 0) {
      setSubmitMessage({
        type: 'error',
        text: 'Đơn hàng đang trống. Vui lòng chọn ít nhất 1 sản phẩm trước khi in.',
      });
      return;
    }

    touchActiveTabActivity();
    setIsPrintingOnly(true);
    setSubmitMessage(null);
    try {
      let orderRecord: OrderRecord;
      let isSynced = true;
      let customerErrorMsg: string | undefined;

      if (isPosOrderLocked && activeSourceOrder) {
        orderRecord = activeSourceOrder;
      } else {
        const { tabWithCustomer, customerError } =
          await persistPosCustomerForTab(activeTab);
        customerErrorMsg = customerError;

        const draftOrder = buildOrderRecordFromPosTab(tabWithCustomer, {
          markConfirmedAndPaid: false,
        });
        const intermediateOrder: OrderRecord = {
          ...draftOrder,
          paidAmount: draftOrder.isPaid
            ? draftOrder.total
            : activeSourceOrder
              ? Math.min(draftOrder.total, getOrderPaidAmount(activeSourceOrder))
              : 0,
        };

        const isEditingExistingOrder = Boolean(
          tabWithCustomer.sourceOrderCode && onUpdateOrder,
        );
        const result = isEditingExistingOrder
          ? await onUpdateOrder!(intermediateOrder)
          : await onCreateOrder(intermediateOrder);

        isSynced = result.synced;
        if (result.synced) {
          await onRefreshCustomers?.();
        }

        orderRecord = result.order ?? intermediateOrder;

        if (!tabWithCustomer.sourceOrderCode && orderRecord.orderCode) {
          setTabs((prev) =>
            prev.map((t) =>
              t.id === activeTab.id
                ? {
                    ...t,
                    sourceOrderCode: orderRecord.orderCode,
                    sourceOrderId: orderRecord.id,
                    lastActivityAtIso: new Date().toISOString(),
                  }
                : t,
            ),
          );
        }
      }

      const finalOrderCode = orderRecord.orderCode || activeTab.orderCode;
      const printResult = await executeSmartOrderPrint(
        orderRecord,
        shopSettings,
        resolveOrderDocumentMode(orderRecord.isDelivered),
        { forcePrint: true },
      );

      const printSuffix = printResult.triggered
        ? printResult.ok
          ? printResult.channel === 'browser'
            ? ', mở lệnh in hóa đơn'
            : `, ${printResult.message.charAt(0).toLowerCase()}${printResult.message.slice(1).replace(/\.$/, '')}`
          : ` (Lỗi in LAN: ${printResult.message})`
        : '';

      setSubmitMessage({
        type: printResult.triggered && !printResult.ok ? 'warning' : 'success',
        text: isSynced
          ? `Đã tự động lưu & in đơn ${finalOrderCode} (${formatVnd(orderRecord.total)})${printSuffix} — đơn hiện tại vẫn giữ nguyên trên tab để tiếp tục thao tác.`
          : `Đã lưu tạm đơn ${finalOrderCode} trên máy${printSuffix} và in — đơn hiện tại vẫn giữ nguyên trên tab${
              customerErrorMsg ? ` (${customerErrorMsg})` : ''
            }.`,
      });
    } finally {
      setIsPrintingOnly(false);
    }
  };

  const handleCameraDetectedCode = (rawCode: string) => {
    setIsCameraScannerOpen(false);
    const { exact, cleanedCode } = resolvePosScannedProduct(rawCode, products);
    if (!cleanedCode) return;

    if (exact) {
      stageProductForQuantity(exact);
      setScanFeedback(`Đã quét ${exact.name} (${cleanedCode}) · Nhập số lượng hoặc bấm Cách/Enter để thêm.`);
      return;
    }

    setProductQuery(cleanedCode);
    setScanFeedback(
      `Đã quét mã "${cleanedCode}" — chọn sản phẩm khớp bên dưới hoặc kiểm tra lại mã.`,
    );
    focusSearchInput();
  };

  const handleOpenRecentOrderInTab = (order: OrderRecord, reopenedLabel: string) => {
    const next = openOrderInPosTabs(tabs, activeTab.id, order);
    setTabs(next.tabs);
    setActiveTabId(next.activeTabId);
    if (order.address.trim()) {
      setAddressManuallyEditedByTab((prev) => ({
        ...prev,
        [next.activeTabId]: true,
      }));
    }
    setPendingProduct(null);
    setPendingQtyInput('');
    setSubmitMessage({
      type: 'success',
      text: reopenedLabel,
    });
    window.requestAnimationFrame(() => {
      alignPosSection('order-top');
    });
  };

  const handleQuickCompleteRecentOrder = async (
    order: OrderRecord,
    paymentMethod: 'cash' | 'transfer',
  ) => {
    if (completingOrderCode || restoringDeletedOrderId) return;
    const lockReason = getOrderPermissionLockReason(userRole, order);
    if (lockReason) {
      setSubmitMessage({
        type: 'warning',
        text: `Không thể hoàn tất nhanh đơn ${order.orderCode}: ${lockReason}`,
      });
      return;
    }
    setCompletingOrderCode(order.orderCode);
    try {
      const completedOrder = buildCompletedPosOrderRecord(order, paymentMethod);
      const res = onUpdateOrder
        ? await onUpdateOrder(completedOrder)
        : await onCreateOrder(completedOrder);

      if (res.synced) {
        await onRefreshCustomers?.();
      }

      const openTab = tabs.find(
        (t) =>
          (t.sourceOrderCode && t.sourceOrderCode === order.orderCode) ||
          t.orderCode === order.orderCode,
      );
      if (openTab) {
        const now = new Date();
        const existingCodes = [
          ...orders.map((o) => o.orderCode),
          ...tabs.map((t) => t.orderCode),
        ];
        const nextTabsState = closePosTab(
          tabs,
          activeTab.id,
          openTab.id,
          now,
          1,
          existingCodes,
        );
        setTabs(nextTabsState.tabs);
        setActiveTabId(nextTabsState.activeTabId);
      }

      const modeLabel =
        paymentMethod === 'cash'
          ? 'Đã thu tiền mặt & hoàn tất'
          : 'Đã nhận chuyển khoản & hoàn tất';
      if (res.synced) {
        setSubmitMessage({
          type: 'success',
          text: `${modeLabel} đơn ${order.orderCode} (${formatVnd(order.total)}).`,
        });
      } else {
        setSubmitMessage({
          type: 'warning',
          text: `${modeLabel} đơn ${order.orderCode} trên máy nhưng chưa đồng bộ Supabase${
            res.errorMessage ? ` (${res.errorMessage})` : ''
          }.`,
        });
      }
    } finally {
      setCompletingOrderCode(null);
    }
  };

  const handleRestoreRecentDeletedOrder = async (entry: DeletedOrderRecord) => {
    if (!onRestoreDeletedOrder || restoringDeletedOrderId || completingOrderCode) {
      return;
    }
    setRestoringDeletedOrderId(entry.id || entry.orderCode);
    try {
      const res = await onRestoreDeletedOrder(entry);
      if (!res.ok || !res.restoredOrder) {
        setSubmitMessage({
          type: 'error',
          text: res.errorMessage ?? `Không thể khôi phục đơn ${entry.orderCode}.`,
        });
        return;
      }

      handleOpenRecentOrderInTab(
        res.restoredOrder,
        `Đã khôi phục đơn ${res.restoredOrder.orderCode} về trạng thái chưa xác nhận / chưa giao / chưa thu tiền và mở sang tab bán hàng.`,
      );
    } finally {
      setRestoringDeletedOrderId(null);
    }
  };

  const handleConfirmPosMergeUnpaidOrders = async () => {
    if (
      !onMergeCustomerUnpaidOrders ||
      !canMergeUnpaidOrders ||
      !pendingPosMerge ||
      isMergingPosOrders ||
      isSubmitting ||
      isExportingImage
    ) {
      return;
    }

    setPosMergeError(null);
    setIsMergingPosOrders(true);
    try {
      let targetCustomer = pendingPosMerge.customer;
      let sourceOrders = [...pendingPosMerge.existingUnpaidOrders];

      if (pendingPosMerge.includeActiveTab) {
        if (activeTab.items.length === 0) {
          setPosMergeError('Đơn đang soạn không còn sản phẩm nào để gộp.');
          return;
        }

        const resolvedName =
          activeTab.customerName.trim() ||
          targetCustomer.fullName.trim() ||
          activeTab.phone.trim();
        const tabToSave: PosDraftTab = {
          ...activeTab,
          customerName: resolvedName,
        };

        const validationErrors = validateCheckoutForm(
          {
            customerName: tabToSave.customerName,
            phone: tabToSave.phone,
            address: tabToSave.address,
            note: tabToSave.note,
            deliveryMethod: 'delivery',
            paymentMethod: tabToSave.paymentMethod,
          },
          { allowEmptyPhone: true, minAddressLength: 0 },
        );

        if (Object.keys(validationErrors).length > 0) {
          setErrors(validationErrors);
          setPosMergeError(
            validationErrors.customerName ||
              validationErrors.phone ||
              validationErrors.address ||
              'Thông tin khách hàng ở đơn đang soạn chưa hợp lệ.',
          );
          return;
        }

        const { tabWithCustomer, customerError } =
          await persistPosCustomerForTab(tabToSave);
        if (tabWithCustomer.customerId) {
          targetCustomer = {
            ...targetCustomer,
            id: tabWithCustomer.customerId,
          };
        }

        const draftOrder = buildOrderRecordFromPosTab(tabWithCustomer, {
          markConfirmedAndPaid: false,
        });
        const orderToSave: OrderRecord = {
          ...draftOrder,
          paidAmount: draftOrder.isPaid
            ? draftOrder.total
            : activeSourceOrder
              ? Math.min(draftOrder.total, getOrderPaidAmount(activeSourceOrder))
              : 0,
        };

        const isEditingExistingOrder = Boolean(
          tabWithCustomer.sourceOrderCode && onUpdateOrder,
        );
        const saveRes = isEditingExistingOrder
          ? await onUpdateOrder!(orderToSave)
          : await onCreateOrder(orderToSave);

        if (!saveRes.synced) {
          setPosMergeError(
            saveRes.errorMessage ||
              customerError ||
              'Chưa thể lưu đơn đang soạn lên Supabase để gộp đơn. Vui lòng thử lại.',
          );
          return;
        }

        const savedOrder = saveRes.order ?? orderToSave;
        sourceOrders = [...sourceOrders, savedOrder];
      }

      if (sourceOrders.length < 2) {
        setPosMergeError('Cần ít nhất 2 đơn chưa thanh toán để thực hiện gộp đơn.');
        return;
      }

      const mergeRes = await onMergeCustomerUnpaidOrders(
        targetCustomer,
        sourceOrders,
      );
      if (!mergeRes.ok) {
        setPosMergeError(
          mergeRes.errorMessage ?? 'Không thể gộp các đơn chưa thanh toán.',
        );
        return;
      }

      const mergedOrderIds = new Set(
        sourceOrders.map((o) => o.id).filter((id): id is string => Boolean(id)),
      );
      const mergedOrderCodes = new Set(
        sourceOrders.map((o) => o.orderCode).filter(Boolean),
      );

      const remainingTabs = tabs.filter((tab) => {
        if (pendingPosMerge.includeActiveTab && tab.id === activeTab.id) {
          return false;
        }
        if (tab.sourceOrderId && mergedOrderIds.has(tab.sourceOrderId)) {
          return false;
        }
        if (tab.sourceOrderCode && mergedOrderCodes.has(tab.sourceOrderCode)) {
          return false;
        }
        if (mergedOrderCodes.has(tab.orderCode)) {
          return false;
        }
        return true;
      });

      const now = new Date();
      const existingCodes = [
        ...orders.map((o) => o.orderCode),
        ...tabs.map((t) => t.orderCode),
        ...(mergeRes.mergedOrder?.orderCode
          ? [mergeRes.mergedOrder.orderCode]
          : []),
      ];

      if (remainingTabs.length === 0) {
        const fresh = createNewPosTab(1, now, 1, existingCodes);
        setTabs([fresh]);
        setActiveTabId(fresh.id);
      } else {
        setTabs(remainingTabs);
        if (!remainingTabs.some((t) => t.id === activeTab.id)) {
          setActiveTabId(remainingTabs[0].id);
        }
      }

      if (pendingPosMerge.includeActiveTab) {
        setPendingProduct(null);
        setPendingQtyInput('');
        setProductQuery('');
        setCategoryFilter('all');
        setIsMobileFilterOpen(false);
        setIsMobileQrOpen(false);
        focusSearchInput();
      }

      const mergedCount = mergeRes.deletedCount ?? sourceOrders.length;
      const customerLabel =
        targetCustomer.fullName || targetCustomer.phone || 'khách hàng';
      setPendingPosMerge(null);
      setSubmitMessage({
        type: 'success',
        text: `Đã gộp ${mergedCount} đơn chưa thanh toán của ${customerLabel} thành đơn ${mergeRes.mergedOrder?.orderCode ?? ''} (Ghi chú: Đơn gộp).`,
      });
    } finally {
      setIsMergingPosOrders(false);
    }
  };

  const shortcutActionsRef = useRef<{
    focusSearch: () => void;
    focusCustomer: () => void;
    save: () => void;
  }>({
    focusSearch: () => {},
    focusCustomer: () => {},
    save: () => {},
  });

  shortcutActionsRef.current = {
    focusSearch: () => {
      suppressSearchAutoScrollRef.current = false;
      searchInputRef.current?.focus({ preventScroll: true });
      alignPosSection('product-top');
    },
    focusCustomer: () => {
      customerNameInputRef.current?.focus({ preventScroll: true });
      if (!isPosOrderLocked) setShowCustomerDropdown(true);
      alignPosSection('customer-focus');
    },
    save: () => {
      void handleCompleteOrSaveOrder('save');
    },
  };

  useEffect(() => {
    const handleGlobalKeyDown = (event: globalThis.KeyboardEvent) => {
      if (isCameraScannerOpen || pendingPosMerge) return;
      if (event.key === 'F2') {
        event.preventDefault();
        shortcutActionsRef.current.focusSearch();
      } else if (event.key === 'F4') {
        event.preventDefault();
        shortcutActionsRef.current.focusCustomer();
      } else if (event.key === 'F8') {
        event.preventDefault();
        shortcutActionsRef.current.save();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [isCameraScannerOpen, pendingPosMerge]);

  const cleanCustomer = activeTab.customerName.trim();
  const cleanPhone = activeTab.phone.trim();
  const cleanAddress = activeTab.address.trim();
  const cleanNote = activeTab.note.trim();
  const hasCustomAddress =
    Boolean(cleanAddress) && cleanAddress !== cleanCustomer;
  const hasContactDetails = Boolean(
    cleanPhone ||
      hasCustomAddress ||
      cleanNote ||
      savedCustomerAddresses.length > 1,
  );
  const isCustomerDetailsOpen =
    Boolean(showCustomerDetailsByTab[activeTab.id]) ||
    Boolean(errors.phone || errors.address);

  return (
    <div id="staff-pos-workspace" className="space-y-4">
      {/* Multi-tab bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 md:p-2.5 flex items-start md:items-center gap-2">
        <div
          role="tablist"
          aria-label="Các đơn hàng đang soạn song song"
          className="flex flex-wrap items-center gap-1.5 md:gap-2 flex-1 min-w-0"
        >
          {tabs.map((tab, idx) => {
            const isActive = tab.id === activeTab.id;
            const tabTotals = calculatePosOrderTotals(
              tab.items,
              tab.discountAmount,
              tab.extraFees,
            );
            const tabTitle = formatPosTabDisplayTitle(tab, idx);
            return (
              <div
                key={tab.id}
                className={`inline-flex items-center max-w-full rounded-lg border ${
                  isActive
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`${tabTitle} (${tabTotals.itemCount} món · ${formatVnd(tabTotals.total)})`}
                  onClick={() => handleSelectPosTab(tab.id)}
                  className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 min-h-[40px] pl-2.5 md:pl-3 pr-1.5 md:pr-2 py-1.5 text-xs sm:text-sm font-semibold text-left cursor-pointer"
                >
                  <span
                    data-testid="pos-draft-tab-title"
                    className="break-words"
                  >
                    {tabTitle}
                  </span>
                  <span
                    className={`font-mono text-[11px] tabular-nums whitespace-nowrap ${
                      isActive ? 'text-blue-100' : 'text-slate-600'
                    }`}
                  >
                    {formatVnNumber(tabTotals.itemCount, { maximumFractionDigits: 2 })} món · {formatVnd(tabTotals.total)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCloseTab(tab.id)}
                  aria-label={`Đóng ${tabTitle}`}
                  title={`Đóng ${tabTitle}`}
                  className={`inline-flex items-center justify-center w-7 h-7 md:w-8 md:h-8 mr-1 rounded-md cursor-pointer ${
                    isActive
                      ? 'text-blue-100 hover:bg-blue-800 hover:text-white'
                      : 'text-slate-500 hover:bg-slate-200 hover:text-slate-800'
                  }`}
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onRefreshOrders && (
            <button
              type="button"
              data-testid="pos-mobile-refresh-btn"
              onClick={onRefreshOrders}
              disabled={isRefreshingOrders}
              aria-label="Làm mới đơn"
              title="Làm mới đơn"
              className="md:hidden inline-flex items-center justify-center w-10 h-10 text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`w-4 h-4 shrink-0 ${isRefreshingOrders ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}

          <button
            type="button"
            data-testid="pos-add-tab-btn"
            onClick={handleAddTab}
            aria-label="Thêm tab đơn"
            title="Thêm tab đơn"
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] w-10 md:w-auto px-0 md:px-3.5 py-2 text-xs sm:text-sm font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="hidden md:inline">Thêm tab đơn</span>
          </button>
        </div>
      </div>

      {submitMessage && (
        <div
          role={submitMessage.type === 'error' ? 'alert' : 'status'}
          className={`px-4 py-3 text-sm rounded-xl border flex items-center justify-between gap-3 ${
            submitMessage.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : submitMessage.type === 'warning'
                ? 'bg-amber-50 text-amber-900 border-amber-200'
                : 'bg-rose-50 text-rose-900 border-rose-200'
          }`}
        >
          <span>{submitMessage.text}</span>
          <button
            type="button"
            onClick={() => setSubmitMessage(null)}
            aria-label="Đóng thông báo"
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 2-column POS workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left column: Search / Barcode scan + Quick Quantity + Product grid */}
        <div
          ref={productSectionRef}
          data-testid="pos-product-section"
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 scroll-mt-16 md:scroll-mt-20"
        >
          <div
            data-testid="pos-sticky-toolbar"
            className="sticky top-14 md:top-16 z-20 bg-white/95 backdrop-blur-xs pt-1 pb-2.5 -mx-1 px-1 border-b border-slate-100 space-y-2.5"
          >
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <label htmlFor="pos-product-search" className="sr-only">
                  Tìm theo tên, SKU hoặc quét mã vạch
                </label>
                <Search
                  className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="pos-product-search"
                  ref={searchInputRef}
                  type="search"
                  value={productQuery}
                  onFocus={handleProductSearchFocus}
                  onClick={handleProductSearchClick}
                  onChange={(e) => {
                    touchActiveTabActivity();
                    setProductQuery(e.target.value);
                    setScanFeedback(null);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Tìm tên, SKU, mã vạch (↑↓ chọn, Enter +1)..."
                  className="w-full min-h-[44px] pl-10 pr-9 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
                />
                {productQuery && (
                  <button
                    type="button"
                    onClick={() => setProductQuery('')}
                    aria-label="Xóa tìm kiếm sản phẩm"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </div>

              <button
                type="button"
                data-testid="pos-camera-scan-btn"
                onClick={() => setIsCameraScannerOpen(true)}
                aria-label="Bật camera quét mã vạch / QR sản phẩm"
                title="Quét mã vạch / QR bằng camera"
                className="inline-flex items-center justify-center w-11 h-11 min-h-[44px] text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors shrink-0 cursor-pointer"
              >
                <QrCode className="w-5 h-5" aria-hidden="true" />
              </button>

              <button
                type="button"
                data-testid="pos-mobile-filter-toggle"
                aria-expanded={isMobileFilterOpen}
                aria-controls="pos-category-filter-panel"
                onClick={() => setIsMobileFilterOpen((prev) => !prev)}
                className={`md:hidden inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isMobileFilterOpen || categoryFilter !== 'all'
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <Filter className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Lọc</span>
                {categoryFilter !== 'all' && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-amber-300"
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>

            {categoryFilter !== 'all' && !isMobileFilterOpen && (
              <div className="md:hidden flex items-center justify-between gap-2 px-2.5 py-1.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900">
                <span className="truncate">
                  Nhóm đang lọc: <strong>{categoryFilter}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => handleSelectCategoryFilter('all')}
                  className="font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Bỏ lọc
                </button>
              </div>
            )}

            {/* Visual 4 Main Groups + Subcategory Filter (collapses into Lọc button on mobile) */}
            <div
              id="pos-category-filter-panel"
              aria-label="Bộ lọc nhóm hàng trực quan"
              className={`${
                isMobileFilterOpen ? 'block' : 'hidden'
              } md:block p-2.5 bg-slate-50/90 border border-slate-200 rounded-lg space-y-2 max-h-[55vh] overflow-y-auto md:max-h-none md:overflow-visible`}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSelectCategoryFilter('all')}
                  aria-pressed={categoryFilter === 'all'}
                  className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                    categoryFilter === 'all'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <span>Tất cả</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      categoryFilter === 'all' ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {products.length}
                  </span>
                </button>

                {categoryGroupsState.primaryGroups.map((group) => {
                  const isGroupSelected =
                    selectedParentGroup !== null &&
                    normalizeCategoryKey(selectedParentGroup.name) ===
                      normalizeCategoryKey(group.name);
                  return (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() => handleSelectCategoryFilter(group.name)}
                      aria-pressed={isGroupSelected}
                      className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                        isGroupSelected
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-800 border-slate-300 hover:border-blue-300 hover:bg-blue-50/60'
                      }`}
                    >
                      <span>{group.name}</span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isGroupSelected ? 'text-blue-100' : 'text-slate-500'
                        }`}
                      >
                        {group.count}
                      </span>
                    </button>
                  );
                })}

                {categoryGroupsState.overflowGroups.length > 0 && (
                  <div className="shrink-0">
                    <label htmlFor="pos-category-overflow" className="sr-only">
                      Nhóm hàng khác
                    </label>
                    <select
                      id="pos-category-overflow"
                      value={
                        selectedParentGroup &&
                        categoryGroupsState.overflowGroups.some(
                          (g) =>
                            normalizeCategoryKey(g.name) ===
                            normalizeCategoryKey(selectedParentGroup.name),
                        )
                          ? selectedParentGroup.name
                          : ''
                      }
                      onChange={(e) => {
                        if (e.target.value) {
                          handleSelectCategoryFilter(e.target.value);
                        }
                      }}
                      className="min-h-[34px] px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 focus:outline-2 focus:outline-blue-700 cursor-pointer"
                    >
                      <option value="">Nhóm khác ({categoryGroupsState.overflowGroups.length})...</option>
                      {categoryGroupsState.overflowGroups.map((group) => (
                        <option key={group.id} value={group.name}>
                          {group.name} ({group.count})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {selectedParentGroup && selectedParentGroup.children.length > 0 && (
                <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-slate-500 mr-1">
                    Nhóm con:
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSelectCategoryFilter(selectedParentGroup.name)}
                    aria-pressed={
                      normalizeCategoryKey(categoryFilter) ===
                      normalizeCategoryKey(selectedParentGroup.name)
                    }
                    className={`inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                      normalizeCategoryKey(categoryFilter) ===
                      normalizeCategoryKey(selectedParentGroup.name)
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span>Tất cả {selectedParentGroup.name}</span>
                    <span className="font-mono opacity-80 tabular-nums">
                      {selectedParentGroup.count}
                    </span>
                  </button>
                  {selectedParentGroup.children.map((child) => {
                    const isChildActive =
                      normalizeCategoryKey(categoryFilter) ===
                      normalizeCategoryKey(child.name);
                    return (
                      <button
                        key={child.id}
                        type="button"
                        onClick={() => handleSelectCategoryFilter(child.name, true)}
                        aria-pressed={isChildActive}
                        className={`inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                          isChildActive
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300 hover:bg-blue-50/50'
                        }`}
                      >
                        <span>{child.name}</span>
                        <span className="font-mono opacity-80 tabular-nums">
                          {child.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Pending Product -> Fast Quantity / Space / Enter / Next Scan Bar */}
          {pendingProduct && (() => {
            const pendingPackOptions = getEffectiveSellingPackOptions(pendingProduct);
            const activePendingPack = resolveSellingPackOption(
              pendingProduct,
              pendingUnit,
            );
            const baseUnitLabel = pendingProduct.baseUnit || pendingProduct.unit || 'Cái';
            return (
            <div
              data-testid="pos-qty-bar"
              className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-blue-800">
                    Đang chọn sản phẩm · Nhập số lượng hoặc bấm Cách / Enter / quét mã tiếp để thêm 1
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-slate-900 truncate">
                    {pendingProduct.name}
                  </p>
                  <p className="text-xs text-slate-600 tabular-nums">
                    SKU: <span className="font-mono">{pendingProduct.sku}</span>
                    {pendingProduct.barcode ? (
                      <>
                        {' '}
                        · Mã vạch:{' '}
                        <span className="font-mono">{pendingProduct.barcode}</span>
                      </>
                    ) : null}{' '}
                    · Giá bán:{' '}
                    <strong className="text-slate-900">
                      {formatVnd(activePendingPack.sellingPrice)}
                    </strong>
                    /{activePendingPack.label}
                    {activePendingPack.factor !== 1 && (
                      <span className="text-slate-500">
                        {' '}
                        (x{formatVnNumber(activePendingPack.factor, { maximumFractionDigits: 2 })} {baseUnitLabel})
                      </span>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPendingProduct(null);
                    setPendingUnit('');
                    setPendingQtyInput('');
                    focusSearchInput();
                  }}
                  aria-label="Hủy chọn sản phẩm này"
                  className="w-8 h-8 inline-flex items-center justify-center text-slate-500 hover:text-slate-800 rounded-lg hover:bg-blue-100 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {pendingProduct.variants.length > 1 && (
                  <div className="min-w-[140px]">
                    <label htmlFor="pos-pending-variant" className="sr-only">
                      Chọn phân loại
                    </label>
                    <select
                      id="pos-pending-variant"
                      value={pendingVariant}
                      onChange={(e) => setPendingVariant(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-blue-200 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 cursor-pointer"
                    >
                      {pendingProduct.variants.map((variant) => (
                        <option key={variant} value={variant}>
                          {variant}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {pendingPackOptions.length > 1 && (
                  <div className="min-w-[160px]">
                    <label htmlFor="pos-pending-unit" className="sr-only">
                      Chọn quy cách bán
                    </label>
                    <select
                      id="pos-pending-unit"
                      value={activePendingPack.label}
                      onChange={(e) => setPendingUnit(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-blue-200 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 cursor-pointer"
                    >
                      {pendingPackOptions.map((opt) => (
                        <option key={opt.label} value={opt.label}>
                          {opt.label}
                          {opt.factor !== 1
                            ? ` (x${formatVnNumber(opt.factor, { maximumFractionDigits: 2 })})`
                            : ''}
                          {` · ${formatVnd(opt.sellingPrice)}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex items-center gap-2 flex-1 min-w-[190px]">
                  <label
                    htmlFor="pos-qty-input"
                    className="text-xs font-semibold text-slate-700 whitespace-nowrap"
                  >
                    Số lượng:
                  </label>
                  <input
                    id="pos-qty-input"
                    ref={qtyInputRef}
                    type="text"
                    inputMode="decimal"
                    value={pendingQtyInput}
                    onChange={(e) => handleQtyChange(e.target.value)}
                    onKeyDown={handleQtyKeyDown}
                    placeholder="1 (Cách / Enter = 1)"
                    className="w-full min-h-[42px] px-3 py-2 text-sm font-mono font-semibold tabular-nums bg-white border border-blue-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const { valid, quantity } =
                      resolvePosQtyInputCommit(pendingQtyInput);
                    if (!valid) {
                      setScanFeedback('Số lượng phải lớn hơn 0.');
                      return;
                    }
                    commitPendingAndClear(quantity);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CornerDownLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Thêm ({formatVnNumber(resolvePosQtyInputCommit(pendingQtyInput).quantity, { maximumFractionDigits: 2 })})
                  </span>
                </button>
              </div>
            </div>
            );
          })()}

          {scanFeedback && (
            <p className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
              <Barcode className="w-3.5 h-3.5 text-blue-700 shrink-0" aria-hidden="true" />
              <span>{scanFeedback}</span>
            </p>
          )}

          {/* Product Quick-Pick List (5 dòng có cuộn trên màn hẹp, hiển thị tất cả trên màn rộng) */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div
              data-testid="pos-product-list"
              className="divide-y divide-slate-200 max-h-[340px] overflow-y-auto lg:max-h-none lg:overflow-visible"
            >
              {filteredProducts.length === 0 ? (
                <div className="py-8 px-4 text-center">
                  <p className="text-sm font-medium text-slate-800">
                    Không tìm thấy sản phẩm phù hợp
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Thử tìm theo từ khóa khác, mã SKU hoặc chọn lại nhóm hàng.
                  </p>
                </div>
              ) : (
                filteredProducts.map((product, idx) => {
                  const isStaged = pendingProduct?.id === product.id;
                  const isKeyboardHighlighted =
                    (productQuery.trim() !== '' || hasArrowNavigatedProducts) &&
                    idx === highlightedProductIdx;
                  const packOptions = getEffectiveSellingPackOptions(product);
                  const defaultPack = packOptions[0];
                  const baseUnitLabel = product.baseUnit || product.unit || 'Cái';
                  return (
                    <div
                      key={product.id}
                      ref={(el) => {
                        productRowRefs.current[idx] = el;
                      }}
                      data-highlighted={isKeyboardHighlighted ? 'true' : 'false'}
                      className={`flex items-center justify-between gap-2.5 px-2.5 py-2.5 md:py-1.5 min-h-[60px] md:min-h-0 transition-colors ${
                        isStaged
                          ? 'bg-blue-100/75 ring-2 ring-inset ring-blue-600'
                          : isKeyboardHighlighted
                            ? 'bg-blue-50/75 ring-2 ring-inset ring-blue-500'
                            : 'hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={isPosOrderLocked}
                        title={posEditLockReason ?? undefined}
                        onClick={() => stageProductForQuantity(product)}
                        className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        <div className="w-10 h-10 md:w-9 md:h-9 rounded-md border border-slate-200 bg-slate-50 overflow-hidden shrink-0">
                          <SafeImage
                            src={product.image}
                            alt={product.name}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="md:hidden space-y-0.5 min-w-0">
                            <p className="text-xs font-semibold text-slate-900 leading-snug whitespace-normal break-words">
                              {product.name}
                            </p>
                            <p className="text-[11px] font-mono tabular-nums text-slate-500">
                              Tồn: {formatVnNumber(product.stock, { maximumFractionDigits: 2 })} {baseUnitLabel}
                              {packOptions.length > 1 ? ` · ${packOptions.length} quy cách` : ''}
                            </p>
                          </div>
                          <div className="hidden md:block">
                            <p className="text-sm font-semibold text-slate-900 truncate leading-tight">
                              {product.name}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate tabular-nums leading-tight mt-0.5">
                              <span className="font-mono">{product.sku}</span>
                              {product.barcode ? ` · ${product.barcode}` : ''}
                              {' · '}
                              Tồn: {formatVnNumber(product.stock, { maximumFractionDigits: 2 })} {baseUnitLabel}
                              {packOptions.length > 1 ? ` · ${packOptions.length} quy cách` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs sm:text-sm font-bold text-blue-700 tabular-nums leading-tight">
                            {formatVnd(defaultPack.sellingPrice)}
                          </p>
                          <p className="text-[10px] text-slate-500 leading-tight">
                            /{defaultPack.label}
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={isPosOrderLocked}
                        onClick={() => {
                          if (isPosOrderLocked) return;
                          setPendingProduct(null);
                          setPendingUnit('');
                          setPendingQtyInput('');
                          commitProductToActiveTab(
                            product,
                            product.variants[0] ?? 'Tiêu chuẩn',
                            1,
                            'quick-add',
                            defaultPack,
                          );
                          setScanFeedback(
                            `Đã thêm nhanh 1 ${defaultPack.label} × ${product.name}.`,
                          );
                        }}
                        aria-label={`Thêm nhanh 1 ${product.name}`}
                        title={posEditLockReason ?? 'Thêm nhanh +1'}
                        className="inline-flex items-center justify-center min-w-[38px] min-h-[38px] md:min-w-[36px] md:min-h-[34px] px-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        +1
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Right column: Active tab draft form + Recent orders queue below */}
        <div className="lg:col-span-5 space-y-5">
        <form
          ref={orderFormRef}
          data-testid="pos-order-form-section"
          onSubmit={(e) => e.preventDefault()}
          noValidate
          className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4 scroll-mt-16 md:scroll-mt-20"
        >
          <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200">
            <div className="min-w-0">
              <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                {activeTab.sourceOrderCode
                  ? `Xử lý đơn ${activeTab.sourceOrderCode}`
                  : 'Đơn hàng đang soạn'}
              </h3>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                Mã đơn: {activeTab.orderCode}
              </p>
              {remainingAutoCloseMs !== null && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span
                    data-testid="pos-order-auto-close-countdown"
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md border tabular-nums ${
                      remainingAutoCloseMs <= 60_000
                        ? 'bg-amber-50 text-amber-900 border-amber-300'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>
                      {isPosOrderLocked ? 'Tự đóng sau ' : 'Tự lưu & đóng sau '}
                      <strong className="font-mono">
                        {formatPosAutoCloseCountdown(remainingAutoCloseMs)}
                      </strong>
                    </span>
                  </span>
                  <button
                    type="button"
                    data-testid="pos-extend-auto-close-btn"
                    onClick={handleExtendActiveTabTimer}
                    className="px-2 py-0.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors cursor-pointer"
                  >
                    Gia hạn 5p
                  </button>
                </div>
              )}
            </div>
            {activeTab.items.length > 0 && !isPosOrderLocked && (
              <button
                type="button"
                onClick={() =>
                  updateActiveTab((tab) => ({
                    ...tab,
                    items: [],
                    discountAmount: 0,
                    discountPercent: 0,
                    extraFees: [],
                  }))
                }
                className="text-xs font-medium text-rose-600 hover:text-rose-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Xóa hết món
              </button>
            )}
          </div>

          {posEditLockReason && (
            <div
              role="alert"
              data-testid="pos-readonly-lock-banner"
              className="px-3 py-2.5 text-xs font-medium text-amber-950 bg-amber-50 border border-amber-200 rounded-lg leading-relaxed"
            >
              <strong>Chế độ chỉ xem:</strong> {posEditLockReason} Bạn vẫn có thể bấm{' '}
              <strong>In</strong>, <strong>Lưu đơn</strong> hoặc{' '}
              <strong>Tải ảnh</strong>.
            </div>
          )}

          {/* Line items */}
          {activeTab.items.length === 0 ? (
            <div className="py-8 px-4 text-center border border-dashed border-slate-200 rounded-xl">
              <ShoppingBag
                className="w-7 h-7 text-slate-300 mx-auto mb-2"
                aria-hidden="true"
              />
              <p className="text-sm font-medium text-slate-700">
                Chưa có sản phẩm nào trong tab này
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Chọn sản phẩm hoặc quét mã vạch ở khung bên trái để lên đơn.
              </p>
            </div>
          ) : (
            <ul
              data-testid="pos-cart-items"
              className="divide-y divide-slate-200 max-h-[390px] overflow-y-auto border border-slate-200 rounded-xl"
            >
              {activeTab.items.map((item) => {
                const matchedProduct = products.find((p) => p.id === item.productId);
                const packOptions = matchedProduct
                  ? getEffectiveSellingPackOptions(matchedProduct)
                  : [];
                const baseUnitLabel =
                  matchedProduct?.baseUnit || matchedProduct?.unit || item.unit;
                const conv = Math.max(0.01, Number(item.conversionFactor) || 1);
                const qtyDraftKey = `${activeTab.id}::${item.productId}::${item.variant}::${item.unit}`;
                return (
                <li
                  key={`${item.productId}-${item.variant}-${item.unit}`}
                  className="p-3 space-y-2"
                >
                  {/* Row 1: Full-width single-line product name + variant + conversion hint */}
                  <div className="flex items-baseline gap-1.5 min-w-0">
                    <p
                      title={item.name}
                      className="text-sm font-semibold text-slate-900 leading-snug truncate min-w-0 flex-1"
                    >
                      {item.name}
                    </p>
                    {item.variant && item.variant !== 'Tiêu chuẩn' && (
                      <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap shrink-0">
                        · {item.variant}
                      </span>
                    )}
                    {conv > 1 && (
                      <span className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                        (x{formatVnNumber(conv, { maximumFractionDigits: 2 })}{' '}
                        {baseUnitLabel})
                      </span>
                    )}
                  </div>

                  {/* Row 2: Qty + Unit group | Unit Price + (auto right-aligned) Total & Delete group */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isPosOrderLocked}
                        onClick={() =>
                          handleUpdateLineQty(
                            item.productId,
                            item.variant,
                            item.quantity - 1,
                            item.unit,
                            { autoConvertPacks: true },
                          )
                        }
                        aria-label={`Giảm số lượng ${item.name} (${item.unit})`}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                      >
                        <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>

                      <input
                        type="text"
                        inputMode="decimal"
                        disabled={isPosOrderLocked}
                        aria-label={`Số lượng ${item.name} (${item.unit})`}
                        value={lineQtyDraftMap[qtyDraftKey] ?? String(item.quantity)}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => {
                          const sanitized = sanitizeDecimalDraftInput(
                            e.target.value,
                            { maxDecimals: 2 },
                          );
                          setLineQtyDraftMap((prev) => ({
                            ...prev,
                            [qtyDraftKey]: sanitized,
                          }));
                          const parsed = Number(sanitized);
                          if (
                            sanitized !== '' &&
                            Number.isFinite(parsed) &&
                            parsed > 0
                          ) {
                            handleUpdateLineQty(
                              item.productId,
                              item.variant,
                              parsed,
                              item.unit,
                            );
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.currentTarget.blur();
                          }
                        }}
                        onBlur={(e) => {
                          const raw = e.target.value;
                          const parsed = Number(raw);
                          if (raw !== '' && Number.isFinite(parsed) && parsed > 0) {
                            handleUpdateLineQty(
                              item.productId,
                              item.variant,
                              parsed,
                              item.unit,
                              { autoConvertPacks: true },
                            );
                          }
                          setLineQtyDraftMap((prev) => {
                            if (prev[qtyDraftKey] === undefined) return prev;
                            const next = { ...prev };
                            delete next[qtyDraftKey];
                            return next;
                          });
                        }}
                        className="w-12 h-8 px-1.5 text-center text-xs font-mono font-semibold tabular-nums border border-slate-300 rounded-md text-slate-900 focus:outline-2 focus:outline-blue-700 disabled:bg-slate-100 shrink-0"
                      />

                      <button
                        type="button"
                        disabled={isPosOrderLocked}
                        onClick={() =>
                          handleUpdateLineQty(
                            item.productId,
                            item.variant,
                            item.quantity + 1,
                            item.unit,
                            { autoConvertPacks: true },
                          )
                        }
                        aria-label={`Tăng số lượng ${item.name} (${item.unit})`}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>

                      {packOptions.length > 1 && (
                        <div className="relative inline-flex items-center h-8 px-2 text-xs font-medium bg-slate-50 border border-slate-300 rounded-md text-slate-800 hover:bg-slate-100 focus-within:outline-2 focus-within:outline-blue-700 shrink-0">
                          <span className="truncate max-w-[76px] pointer-events-none">
                            {item.unit}
                          </span>
                          <ChevronDown
                            className="w-3.5 h-3.5 ml-1 text-slate-500 shrink-0 pointer-events-none"
                            aria-hidden="true"
                          />
                          <select
                            aria-label={`Đổi quy cách ${item.name} (${item.unit})`}
                            disabled={isPosOrderLocked}
                            value={
                              packOptions.some(
                                (opt) =>
                                  opt.label.trim().toLowerCase() ===
                                  item.unit.trim().toLowerCase(),
                              )
                                ? packOptions.find(
                                    (opt) =>
                                      opt.label.trim().toLowerCase() ===
                                      item.unit.trim().toLowerCase(),
                                  )?.label ?? item.unit
                                : item.unit
                            }
                            onChange={(e) =>
                              handleChangeLinePack(item, e.target.value)
                            }
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                          >
                            {packOptions.map((opt) => (
                              <option key={opt.label} value={opt.label}>
                                {opt.label}
                                {opt.factor !== 1
                                  ? ` (x${formatVnNumber(opt.factor, { maximumFractionDigits: 2 })})`
                                  : ''}
                                {` · ${formatVnd(opt.sellingPrice)}`}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 flex-1 min-w-[175px]">
                      {userRole === 'admin' || userRole === 'manager' ? (
                        <input
                          type="text"
                          inputMode="numeric"
                          disabled={isPosOrderLocked}
                          aria-label={`Đơn giá ${item.name}`}
                          value={
                            linePriceDraftMap[
                              `${activeTab.id}::${item.productId}::${item.variant}::${item.unit}`
                            ] ?? String(item.unitPrice)
                          }
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => {
                            const val = sanitizeIntegerVndInput(e.target.value);
                            setLinePriceDraftMap((prev) => ({
                              ...prev,
                              [`${activeTab.id}::${item.productId}::${item.variant}::${item.unit}`]: val,
                            }));
                            const parsed = Number(val);
                            if (
                              val !== '' &&
                              Number.isFinite(parsed) &&
                              parsed >= 0
                            ) {
                              handleUpdateLineUnitPrice(item, parsed);
                            }
                          }}
                          onBlur={(e) => {
                            commitLineUnitPrice(item, e.target.value);
                            setLinePriceDraftMap((prev) => {
                              const next = { ...prev };
                              delete next[
                                `${activeTab.id}::${item.productId}::${item.variant}::${item.unit}`
                              ];
                              return next;
                            });
                          }}
                          className="w-20 h-8 px-1.5 text-right text-xs font-mono font-semibold tabular-nums border border-slate-300 rounded-md text-slate-900 focus:outline-2 focus:outline-blue-700 disabled:bg-slate-100 shrink-0"
                        />
                      ) : (
                        <span className="text-xs font-medium text-slate-600 tabular-nums whitespace-nowrap shrink-0">
                          {formatVnd(item.unitPrice)}
                        </span>
                      )}

                      <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                        <span className="text-sm font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatVnd(Math.round(item.unitPrice * item.quantity))}
                        </span>
                        <button
                          type="button"
                          disabled={isPosOrderLocked}
                          onClick={() =>
                            handleUpdateLineQty(
                              item.productId,
                              item.variant,
                              0,
                              item.unit,
                            )
                          }
                          aria-label={`Xóa ${item.name} (${item.unit}) khỏi đơn`}
                          className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
                );
              })}
            </ul>
          )}

          {/* Order-level Discount & Extra Fees (collapsible unless active) & Summary */}
          {(() => {
            const hasAdjustments =
              totals.discountAmount > 0 ||
              normalizeExtraFees(activeTab.extraFees).length > 0;
            const isAdjustmentsOpen =
              Boolean(showAdjustmentsByTab[activeTab.id]) || hasAdjustments;

            return (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-sm">
                <div className="flex items-center justify-between gap-2 text-slate-600">
                  <span>Tạm tính ({formatVnNumber(totals.itemCount, { maximumFractionDigits: 2 })} món)</span>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      data-testid="pos-toggle-adjustments"
                      aria-expanded={isAdjustmentsOpen}
                      onClick={() =>
                        setShowAdjustmentsByTab((prev) => ({
                          ...prev,
                          [activeTab.id]: !isAdjustmentsOpen,
                        }))
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors cursor-pointer"
                    >
                      <span>{isAdjustmentsOpen ? 'Ẩn giảm giá/phí' : '+ Giảm giá / Phụ phí'}</span>
                      {isAdjustmentsOpen ? (
                        <ChevronUp className="w-3 h-3" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-3 h-3" aria-hidden="true" />
                      )}
                    </button>
                    <span className="font-semibold text-slate-900 tabular-nums">
                      {formatVnd(totals.subtotal)}
                    </span>
                  </div>
                </div>

                {isAdjustmentsOpen && (
                  <>
                    <div className="space-y-1.5 pt-2 border-t border-slate-200">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-700">
                          Giảm giá toàn đơn
                        </span>
                        {totals.discountAmount > 0 && !isPosOrderLocked && (
                          <button
                            type="button"
                            onClick={() => handleDiscountAmountChange('0')}
                            className="text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                          >
                            Đặt lại 0đ
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label
                            htmlFor="pos-discount-percent"
                            className="block text-[11px] text-slate-500 mb-1"
                          >
                            Giảm (%)
                          </label>
                          <div className="relative">
                            <input
                              id="pos-discount-percent"
                              type="text"
                              inputMode="decimal"
                              disabled={isPosOrderLocked || totals.subtotal <= 0}
                              value={
                                discountPercentDraftByTab[activeTab.id] ??
                                (activeTab.discountPercent
                                  ? String(activeTab.discountPercent)
                                  : '')
                              }
                              placeholder="0"
                              onChange={(e) => handleDiscountPercentChange(e.target.value)}
                              onBlur={() =>
                                setDiscountPercentDraftByTab((prev) => ({
                                  ...prev,
                                  [activeTab.id]: null,
                                }))
                              }
                              className="w-full min-h-[38px] pl-2.5 pr-7 py-1.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 disabled:bg-slate-100"
                            />
                            <Percent
                              className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                              aria-hidden="true"
                            />
                          </div>
                        </div>
                        <div>
                          <label
                            htmlFor="pos-discount-amount"
                            className="block text-[11px] text-slate-500 mb-1"
                          >
                            Giảm (đ)
                          </label>
                          <input
                            id="pos-discount-amount"
                            type="text"
                            inputMode="numeric"
                            disabled={isPosOrderLocked || totals.subtotal <= 0}
                            value={activeTab.discountAmount || ''}
                            placeholder="0"
                            onChange={(e) => handleDiscountAmountChange(e.target.value)}
                            className="w-full min-h-[38px] px-2.5 py-1.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 disabled:bg-slate-100"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Order-level Extra Fees (phụ phí) */}
                    <div className="space-y-2 pt-2 border-t border-slate-200">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-700">
                          Phụ phí đơn hàng
                        </span>
                        {totals.extraFeeTotal > 0 && (
                          <span className="text-xs font-semibold text-blue-700 tabular-nums">
                            +{formatVnd(totals.extraFeeTotal)}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {EXTRA_FEE_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            disabled={isPosOrderLocked}
                            onClick={() => handleAddPresetFee(preset)}
                            className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-white hover:bg-blue-50 hover:text-blue-700 border border-slate-300 rounded-md transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            + {preset}
                          </button>
                        ))}
                      </div>

                      {normalizeExtraFees(activeTab.extraFees).length > 0 && (
                        <div className="space-y-1.5">
                          {normalizeExtraFees(activeTab.extraFees).map((fee, idx) => (
                            <div
                              key={`${fee.label}-${idx}`}
                              className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                            >
                              <span className="text-xs font-medium text-slate-800 flex-1 truncate">
                                {fee.label}
                              </span>
                              <input
                                type="text"
                                inputMode="numeric"
                                disabled={isPosOrderLocked}
                                aria-label={`Số tiền phụ phí ${fee.label}`}
                                value={fee.amount || ''}
                                placeholder="0"
                                onChange={(e) => handleUpdateFeeAmount(idx, e.target.value)}
                                className="w-24 px-2 py-1 text-right text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-2 focus:outline-blue-700 disabled:bg-slate-100"
                              />
                              <span className="text-[11px] text-slate-400">đ</span>
                              <button
                                type="button"
                                disabled={isPosOrderLocked}
                                onClick={() => handleRemoveFee(idx)}
                                aria-label={`Xóa phụ phí ${fee.label}`}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                              >
                                <X className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="grid grid-cols-12 gap-1.5 items-center">
                        <input
                          type="text"
                          disabled={isPosOrderLocked}
                          value={customFeeLabel}
                          onChange={(e) => setCustomFeeLabel(e.target.value)}
                          placeholder="Tên phụ phí khác..."
                          aria-label="Tên phụ phí khác"
                          className="col-span-6 min-h-[34px] px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700 disabled:bg-slate-100"
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          disabled={isPosOrderLocked}
                          value={customFeeAmount}
                          onChange={(e) =>
                            setCustomFeeAmount(
                              sanitizeIntegerVndInput(e.target.value),
                            )
                          }
                          placeholder="Số tiền"
                          aria-label="Số tiền phụ phí khác"
                          className="col-span-4 min-h-[34px] px-2 py-1 text-right text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700 disabled:bg-slate-100"
                        />
                        <button
                          type="button"
                          disabled={isPosOrderLocked}
                          onClick={handleAddCustomFee}
                          aria-label="Thêm phụ phí"
                          className="col-span-2 min-h-[34px] inline-flex items-center justify-center text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {totals.discountAmount > 0 && (
                  <div className="flex items-center justify-between text-xs text-emerald-700 pt-0.5">
                    <span>Giảm giá ({formatVnNumber(activeTab.discountPercent, { maximumFractionDigits: 2 })}%)</span>
                    <span className="font-semibold tabular-nums">
                      -{formatVnd(totals.discountAmount)}
                    </span>
                  </div>
                )}

                {totals.extraFeeTotal > 0 && (
                  <div className="flex items-center justify-between text-xs text-slate-600 pt-0.5">
                    <span>Tổng phụ phí</span>
                    <span className="font-semibold text-slate-900 tabular-nums">
                      +{formatVnd(totals.extraFeeTotal)}
                    </span>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Tổng thanh toán</span>
                  <span
                    data-testid="pos-order-total"
                    className="font-display text-lg font-bold text-blue-700 tabular-nums"
                  >
                    {formatVnd(totals.total)}
                  </span>
                </div>
              </div>
            );
          })()}

          {/* Customer Info Details, QR & Order Processing Status */}
          <div
            ref={customerSectionRef}
            data-testid="pos-customer-info-section"
            className="space-y-3 scroll-mt-16 md:scroll-mt-20"
          >
            {(selectedCustomerRecord ||
              activeTabMergeContext ||
              (onViewCustomerOrderHistory &&
                (activeTab.customerId ||
                  activeTab.phone.trim() ||
                  activeTab.customerName.trim()))) && (
              <div className="px-3 py-2 bg-amber-50/70 border border-amber-200 rounded-lg text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <UserCheck
                    className="w-4 h-4 shrink-0 mt-0.5 text-amber-700"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    {selectedCustomerRecord ? (
                      <>
                        <span className="font-semibold">
                          Khách quen: {selectedCustomerRecord.fullName || selectedCustomerRecord.phone}
                        </span>
                        {selectedCustomerRecord.notes && (
                          <span className="ml-1 text-amber-900">
                            · Lưu ý: {selectedCustomerRecord.notes}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="font-medium">
                        {activeTab.customerName.trim() || activeTab.phone.trim()}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {activeTabMergeContext && (
                    <button
                      type="button"
                      data-testid="pos-active-tab-merge-unpaid-btn"
                      disabled={isSubmitting || isExportingImage || isMergingPosOrders}
                      onClick={() => {
                        setPosMergeError(null);
                        setPendingPosMerge(activeTabMergeContext);
                      }}
                      title={`Gộp ${activeTabMergeContext.totalOrderCount} đơn chưa thanh toán thành 1 đơn`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded-md whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <GitMerge className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>
                        Gộp đơn ({activeTabMergeContext.totalOrderCount})
                      </span>
                    </button>
                  )}
                  {onViewCustomerOrderHistory && (
                    <button
                      type="button"
                      onClick={() =>
                        onViewCustomerOrderHistory({
                          orderCode: activeTab.orderCode,
                          customerId:
                            selectedCustomerRecord?.id ?? activeTab.customerId ?? null,
                          customerName:
                            selectedCustomerRecord?.fullName ??
                            activeTab.customerName,
                          phone:
                            selectedCustomerRecord?.phone ?? activeTab.phone,
                          address: activeTab.address,
                          note: activeTab.note,
                          deliveryMethod: activeTab.deliveryMethod,
                          paymentMethod: activeTab.paymentMethod,
                          items: activeTab.items,
                          subtotal: 0,
                          shippingFee: 0,
                          total: 0,
                          createdAt: '',
                          isConfirmed: false,
                          isDelivered: false,
                          isPaid: false,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-800 bg-white hover:bg-blue-50 border border-blue-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <History className="w-3 h-3" aria-hidden="true" />
                      <span>Xem lịch sử mua hàng</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800 truncate">
                  Khách hàng: {cleanCustomer || 'Khách lẻ'}
                </p>
                {hasContactDetails ? (
                  <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                    {[
                      cleanPhone ? `SĐT: ${cleanPhone}` : '',
                      hasCustomAddress ? `ĐC: ${cleanAddress}` : '',
                      cleanNote ? `Ghi chú: ${cleanNote}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                ) : (
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Nhập tên khách ở thanh dưới cùng hoặc bổ sung SĐT, địa chỉ
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-expanded={isCustomerDetailsOpen}
                onClick={() =>
                  setShowCustomerDetailsByTab((prev) => ({
                    ...prev,
                    [activeTab.id]: !isCustomerDetailsOpen,
                  }))
                }
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>
                  {isCustomerDetailsOpen
                    ? 'Ẩn SĐT, địa chỉ'
                    : hasContactDetails
                      ? 'Sửa SĐT, địa chỉ'
                      : '+ SĐT, địa chỉ'}
                </span>
                {isCustomerDetailsOpen ? (
                  <ChevronUp className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3 h-3" aria-hidden="true" />
                )}
              </button>
            </div>

            {isCustomerDetailsOpen && (
              <div
                data-testid="pos-customer-details-fields"
                className="space-y-3 pt-2 border-t border-slate-100"
              >
                <div>
                  <label
                    htmlFor="pos-customer-phone"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Số điện thoại
                  </label>
                  <input
                    id="pos-customer-phone"
                    type="tel"
                    disabled={isPosOrderLocked}
                    value={activeTab.phone}
                    onChange={(e) => {
                      if (isPosOrderLocked) return;
                      updateActiveTab((tab) => ({
                        ...tab,
                        phone: e.target.value,
                        customerId: null,
                      }));
                      setErrors((prev) => ({ ...prev, phone: undefined }));
                    }}
                    placeholder="Nhập số điện thoại..."
                    className={`w-full min-h-[40px] px-3 py-1.5 text-sm bg-white border rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 disabled:bg-slate-100 ${
                      errors.phone ? 'border-rose-500' : 'border-slate-300'
                    }`}
                  />
                  {errors.phone && (
                    <p className="mt-1 text-xs text-rose-600">{errors.phone}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="pos-customer-address"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Địa chỉ giao hàng
                  </label>
                  <input
                    id="pos-customer-address"
                    type="text"
                    disabled={isPosOrderLocked}
                    value={activeTab.address}
                    onChange={(e) => {
                      if (isPosOrderLocked) return;
                      const nextAddress = e.target.value;
                      setAddressManuallyEditedByTab((prev) => ({
                        ...prev,
                        [activeTab.id]: Boolean(nextAddress.trim()),
                      }));
                      updateActiveTab((tab) => ({
                        ...tab,
                        deliveryMethod: 'delivery',
                        address: nextAddress,
                      }));
                      setErrors((prev) => ({ ...prev, address: undefined }));
                    }}
                    placeholder="Ví dụ: CT2.1111 Green Star"
                    className={`w-full min-h-[40px] px-3 py-1.5 text-sm bg-white border rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 disabled:bg-slate-100 ${
                      errors.address ? 'border-rose-500' : 'border-slate-300'
                    }`}
                  />
                  {savedCustomerAddresses.length > 1 && (
                    <div
                      data-testid="pos-customer-address-choices"
                      className="mt-1.5 flex flex-wrap items-center gap-1.5"
                    >
                      <span className="text-[11px] font-medium text-slate-500">
                        Địa chỉ đã lưu:
                      </span>
                      {savedCustomerAddresses.map((addr) => {
                        const isSelectedAddr = activeTab.address.trim() === addr;
                        return (
                          <button
                            key={addr}
                            type="button"
                            disabled={isPosOrderLocked}
                            onClick={() => {
                              if (isPosOrderLocked) return;
                              setAddressManuallyEditedByTab((prev) => ({
                                ...prev,
                                [activeTab.id]: true,
                              }));
                              updateActiveTab((tab) => ({
                                ...tab,
                                address: addr,
                              }));
                              setErrors((prev) => ({ ...prev, address: undefined }));
                            }}
                            className={`px-2 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                              isSelectedAddr
                                ? 'bg-blue-700 text-white border-blue-700'
                                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-blue-50 hover:text-blue-700'
                            }`}
                          >
                            {addr}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {errors.address && (
                    <p className="mt-1 text-xs text-rose-600">{errors.address}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="pos-order-note"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Ghi chú đơn hàng
                  </label>
                  <input
                    id="pos-order-note"
                    type="text"
                    disabled={isPosOrderLocked}
                    value={activeTab.note}
                    onChange={(e) => {
                      if (isPosOrderLocked) return;
                      updateActiveTab((tab) => ({
                        ...tab,
                        note: e.target.value,
                      }));
                    }}
                    placeholder="Ghi chú giao giờ nào, bọc quà..."
                    className="w-full min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 disabled:bg-slate-100"
                  />
                </div>
              </div>
            )}

            {/* Large receipt-style QR (collapsible on mobile, always expanded on md+) */}
            <div className="pt-1 space-y-2">
              <button
                type="button"
                data-testid="pos-mobile-qr-toggle"
                aria-expanded={isMobileQrOpen}
                onClick={() => setIsMobileQrOpen((prev) => !prev)}
                className="md:hidden w-full flex items-center justify-between gap-2 min-h-[40px] px-3 py-2 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <QrCode className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {isMobileQrOpen
                      ? 'Thu gọn mã QR chuyển khoản'
                      : `Hiện mã QR chuyển khoản (${formatVnd(totals.total)})`}
                  </span>
                </span>
                {isMobileQrOpen ? (
                  <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
              </button>

              <div className={`${isMobileQrOpen ? 'block' : 'hidden'} md:block`}>
                <BankTransferQR
                  amount={totals.total}
                  orderId={activeTab.orderCode}
                  bankName={shopSettings.bankName}
                  bankBin={shopSettings.bankBin}
                  accountNumber={shopSettings.bankAccountNumber}
                  accountName={shopSettings.bankAccountName}
                />
              </div>
            </div>

            {/* Quick confirmation, delivery & payment collection toggles */}
            {(() => {
              const isConfirmedNow = Boolean(activeTab.isConfirmed);
              const isCashCollected =
                Boolean(activeTab.isPaid) &&
                isCashPaymentMethod(activeTab.paymentMethod);
              const isTransferCollected =
                Boolean(activeTab.isPaid) &&
                !isCashPaymentMethod(activeTab.paymentMethod);
              const isDeliveredNow = Boolean(activeTab.isDelivered);
              const isCashUnpayBlocked =
                isPosOrderLocked || (userRole === 'staff' && isCashCollected);
              const isTransferUnpayBlocked =
                isPosOrderLocked ||
                (userRole === 'staff' && isTransferCollected);

              return (
                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <span className="block text-xs font-medium text-slate-700">
                    Tình trạng xử lý đơn
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isPosOrderLocked}
                      aria-pressed={isConfirmedNow}
                      title={posEditLockReason ?? undefined}
                      onClick={() => {
                        if (isPosOrderLocked) return;
                        updateActiveTab((tab) => ({
                          ...tab,
                          isConfirmed: !isConfirmedNow,
                        }));
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                        isPosOrderLocked
                          ? 'opacity-60 cursor-not-allowed'
                          : 'cursor-pointer'
                      } ${
                        isConfirmedNow
                          ? 'bg-indigo-700 text-white border-indigo-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-indigo-50 hover:text-indigo-800 hover:border-indigo-300'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {isConfirmedNow ? 'Đã xác nhận' : 'Chưa xác nhận'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isPosOrderLocked}
                      aria-pressed={isDeliveredNow}
                      title={posEditLockReason ?? undefined}
                      onClick={() => {
                        if (isPosOrderLocked) return;
                        updateActiveTab((tab) => {
                          const nextDelivered = !isDeliveredNow;
                          return {
                            ...tab,
                            isDelivered: nextDelivered,
                            isConfirmed: nextDelivered ? true : tab.isConfirmed,
                          };
                        });
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                        isPosOrderLocked
                          ? 'opacity-60 cursor-not-allowed'
                          : 'cursor-pointer'
                      } ${
                        isDeliveredNow
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                      }`}
                    >
                      <Truck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {isDeliveredNow ? 'Đã nhận hàng' : 'Cần giao hàng'}
                      </span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isCashUnpayBlocked}
                      aria-pressed={isCashCollected}
                      title={
                        posEditLockReason ??
                        (userRole === 'staff' && isCashCollected
                          ? 'Nhân viên không có quyền hủy trạng thái đã thanh toán'
                          : undefined)
                      }
                      onClick={() => {
                        if (isCashUnpayBlocked) return;
                        updateActiveTab((tab) =>
                          isCashCollected
                            ? { ...tab, isPaid: false }
                            : {
                                ...tab,
                                isPaid: true,
                                paymentMethod: 'cash',
                                isConfirmed: true,
                              },
                        );
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                        isCashUnpayBlocked
                          ? 'opacity-60 cursor-not-allowed'
                          : 'cursor-pointer'
                      } ${
                        isCashCollected
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-300'
                      }`}
                    >
                      <Banknote className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {isCashCollected ? 'Đã thu tiền mặt' : 'Chưa thu tiền mặt'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isTransferUnpayBlocked}
                      aria-pressed={isTransferCollected}
                      title={
                        posEditLockReason ??
                        (userRole === 'staff' && isTransferCollected
                          ? 'Nhân viên không có quyền hủy trạng thái đã thanh toán'
                          : undefined)
                      }
                      onClick={() => {
                        if (isTransferUnpayBlocked) return;
                        updateActiveTab((tab) =>
                          isTransferCollected
                            ? { ...tab, isPaid: false }
                            : {
                                ...tab,
                                isPaid: true,
                                paymentMethod: 'transfer',
                                isConfirmed: true,
                              },
                        );
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                        isTransferUnpayBlocked
                          ? 'opacity-60 cursor-not-allowed'
                          : 'cursor-pointer'
                      } ${
                        isTransferCollected
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-blue-50 hover:text-blue-800 hover:border-blue-300'
                      }`}
                    >
                      <QrCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {isTransferCollected
                          ? 'Đã chuyển khoản'
                          : 'Chưa chuyển khoản'}
                      </span>
                    </button>
                  </div>

                  {activeSourceOrder &&
                    (activeSourceOrder.confirmedByEmail ||
                      activeSourceOrder.deliveredByEmail ||
                      activeSourceOrder.paidByEmail) && (
                      <div className="p-2 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600 space-y-0.5">
                        {activeSourceOrder.confirmedByEmail && (
                          <p className="truncate">
                            Xác nhận: <strong>{activeSourceOrder.confirmedByEmail}</strong>
                          </p>
                        )}
                        {activeSourceOrder.deliveredByEmail && (
                          <p className="truncate">
                            Giao hàng: <strong>{activeSourceOrder.deliveredByEmail}</strong>
                          </p>
                        )}
                        {activeSourceOrder.paidByEmail && (
                          <p className="truncate">
                            Thu tiền: <strong>{activeSourceOrder.paidByEmail}</strong>
                          </p>
                        )}
                      </div>
                    )}
                </div>
              );
            })()}
          </div>

        </form>

        {/* Recent orders queue: 1) Incomplete + 2) Last 5 completed + 3) Last 5 deleted */}
        <section
          aria-label="Danh sách đơn hàng gần đây"
          className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
            <div>
              <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                Đơn hàng gần đây
              </h3>
              <p className="text-[11px] text-slate-500">
                {canRestoreDeleted
                  ? 'Chọn đơn để mở nhanh sang tab xử lý, xem lại 5 đơn vừa hoàn tất hoặc khôi phục 5 đơn đã xóa'
                  : 'Chọn đơn để mở nhanh sang tab xử lý hoặc xem lại 5 đơn vừa hoàn tất'}
              </p>
            </div>
            <span className="font-mono text-xs font-bold text-slate-700 tabular-nums shrink-0">
              {totalIncompleteOrderCount} chưa xong
            </span>
          </div>

          {/* Part 1: Incomplete orders */}
          <div
            ref={incompleteOrdersSectionRef}
            data-testid="pos-incomplete-orders-section"
            className="space-y-2.5 scroll-mt-16 md:scroll-mt-20"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                1. Chưa hoàn tất ({totalIncompleteOrderCount})
              </h4>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'unconfirmed', label: 'Chờ xác nhận' },
                  { id: 'undelivered', label: 'Chờ giao' },
                  { id: 'unpaid', label: 'Chưa thu tiền' },
                ] as Array<{ id: PosIncompleteOrderFilter; label: string }>
              ).map((opt) => {
                const isSelected = incompleteOrderFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setIncompleteOrderFilter(opt.id)}
                    aria-pressed={isSelected}
                    className={`min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                      isSelected
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <label htmlFor="pos-incomplete-order-search" className="sr-only">
                Tìm đơn hàng chưa hoàn tất
              </label>
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="pos-incomplete-order-search"
                type="search"
                value={incompleteOrderQuery}
                onChange={(e) => setIncompleteOrderQuery(e.target.value)}
                placeholder="Tìm mã đơn, tên khách, SĐT..."
                className="w-full min-h-[38px] pl-8 pr-8 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
              />
              {incompleteOrderQuery && (
                <button
                  type="button"
                  onClick={() => setIncompleteOrderQuery('')}
                  aria-label="Xóa tìm kiếm đơn chưa hoàn tất"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div
              data-testid="pos-incomplete-orders-list"
              className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-[320px] overflow-y-auto"
            >
              {incompleteOrders.length === 0 ? (
                <div className="py-6 px-3 text-center text-xs text-slate-500">
                  {totalIncompleteOrderCount === 0
                    ? 'Tất cả đơn hàng hiện đã hoàn tất.'
                    : 'Không có đơn chưa hoàn tất khớp bộ lọc.'}
                </div>
              ) : (
                incompleteOrders.map((order) => {
                  const openedTabIndex = tabs.findIndex(
                    (t) =>
                      (t.sourceOrderCode &&
                        t.sourceOrderCode === order.orderCode) ||
                      t.orderCode === order.orderCode,
                  );
                  const isAlreadyOpen = openedTabIndex >= 0;
                  const isCurrentlyViewing =
                    isAlreadyOpen && tabs[openedTabIndex]?.id === activeTab.id;
                  const remainingDebt = getOrderRemainingDebt(order);
                  const paidAmount = getOrderPaidAmount(order);

                  const missingSteps: string[] = [];
                  if (!order.isConfirmed) missingSteps.push('Chưa xác nhận');
                  if (!order.isDelivered) missingSteps.push('Chưa giao');
                  if (!order.isPaid) {
                    missingSteps.push(
                      paidAmount > 0
                        ? `Còn nợ ${formatVnd(remainingDebt)}`
                        : 'Chưa thu tiền',
                    );
                  }

                  const trimmedPhone = (order.phone ?? '').trim();
                  const isStorefront = isStorefrontSelfOrder(order);
                  const isUrgentStorefront =
                    isStorefront &&
                    !order.isConfirmed &&
                    order.status !== 'cancelled';

                  const openRow = () =>
                    handleOpenRecentOrderInTab(
                      order,
                      `Đã chuyển sang xử lý đơn ${order.orderCode}.`,
                    );
                  const isBusyRow = completingOrderCode === order.orderCode;
                  const rowKey = order.id ?? order.orderCode;
                  const rowMergeInfo =
                    canMergeUnpaidOrders && order.status !== 'cancelled'
                      ? unpaidMergeLookup.get(rowKey)
                      : undefined;
                  const displayTime = formatDisplayDateTime(
                    order.createdAtIso,
                    order.createdAt,
                  );

                  return (
                    <div
                      key={rowKey}
                      data-storefront-order={isStorefront ? 'true' : 'false'}
                      className={`px-2.5 sm:px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                        isCurrentlyViewing
                          ? isStorefront
                            ? 'border-l-4 border-l-orange-500 bg-blue-50/75'
                            : 'border-l-4 border-l-blue-600 bg-blue-50/75'
                          : isUrgentStorefront
                            ? 'border-l-4 border-l-orange-500 bg-orange-50/85 hover:bg-orange-100/70'
                            : isStorefront
                              ? 'border-l-4 border-l-orange-300 bg-orange-50/40 hover:bg-orange-50/70'
                              : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={openRow}
                            aria-label={`Mở xử lý đơn ${order.orderCode} - ${order.customerName || 'Khách lẻ'}`}
                            title="Chạm để mở xử lý đơn hàng"
                            className="w-full min-w-0 flex items-start justify-between gap-2 text-left cursor-pointer"
                          >
                            <span className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                              {isStorefront && (
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold rounded shrink-0 self-center ${
                                    isUrgentStorefront
                                      ? 'bg-orange-600 text-white'
                                      : 'bg-orange-100 text-orange-900 border border-orange-300'
                                  }`}
                                >
                                  <ShoppingBag className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                  <span>
                                    {isUrgentStorefront ? 'Khách tự đặt · Mới' : 'Khách tự đặt'}
                                  </span>
                                </span>
                              )}
                              <span className="text-xs font-semibold text-slate-900 break-words">
                                {order.customerName || 'Khách lẻ'}
                              </span>
                              {trimmedPhone && (
                                <span className="text-xs font-normal text-slate-600 whitespace-nowrap">
                                  · {trimmedPhone}
                                </span>
                              )}
                            </span>
                            <span className="font-mono text-xs font-bold text-slate-900 tabular-nums shrink-0">
                              {formatVnd(order.total)}
                            </span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={openRow}
                          aria-label={`Mở đơn ${order.orderCode}`}
                          title="Chạm để mở xử lý đơn hàng"
                          className="w-full text-left block text-[11px] text-slate-500 truncate tabular-nums cursor-pointer"
                        >
                          {isCurrentlyViewing ? (
                            <span className="font-semibold text-blue-700 mr-1">
                              [Đang mở]
                            </span>
                          ) : isAlreadyOpen ? (
                            <span className="font-semibold text-blue-700 mr-1">
                              [Tab {openedTabIndex + 1}]
                            </span>
                          ) : null}
                          {displayTime}
                          {' · '}
                          <span
                            className={`font-medium ${
                              isUrgentStorefront ? 'text-orange-800' : 'text-amber-800'
                            }`}
                          >
                            {missingSteps.join(' · ')}
                          </span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {rowMergeInfo && (
                          <button
                            type="button"
                            disabled={isBusyRow || isMergingPosOrders}
                            data-testid={`pos-queue-merge-unpaid-${rowKey}`}
                            aria-label={`Gộp ${rowMergeInfo.unpaidOrders.length} đơn chưa thanh toán của ${rowMergeInfo.customer.fullName || rowMergeInfo.customer.phone || 'khách hàng'}`}
                            title={`Gộp ${rowMergeInfo.unpaidOrders.length} đơn chưa thanh toán`}
                            onClick={() => {
                              setPosMergeError(null);
                              setPendingPosMerge({
                                customer: rowMergeInfo.customer,
                                existingUnpaidOrders: rowMergeInfo.unpaidOrders,
                                includeActiveTab: false,
                                activeTabTotal: 0,
                                totalOrderCount: rowMergeInfo.unpaidOrders.length,
                                totalCombinedAmount: rowMergeInfo.unpaidOrders.reduce(
                                  (sum, item) =>
                                    sum + Math.max(0, Math.round(Number(item.total) || 0)),
                                  0,
                                ),
                                totalRemainingDebt: rowMergeInfo.totalRemainingDebt,
                              });
                            }}
                            className="inline-flex items-center justify-center gap-1 h-[34px] px-2 text-[11px] font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            <GitMerge className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Gộp đơn</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusyRow}
                          aria-label={`Nhận tiền mặt đơn ${order.orderCode}`}
                          title="Thu tiền mặt & hoàn tất"
                          onClick={() =>
                            void handleQuickCompleteRecentOrder(order, 'cash')
                          }
                          className="inline-flex items-center justify-center w-[34px] h-[34px] text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <Banknote className="w-4 h-4 shrink-0" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          disabled={isBusyRow}
                          aria-label={`Nhận chuyển khoản đơn ${order.orderCode}`}
                          title="Nhận chuyển khoản & hoàn tất"
                          onClick={() =>
                            void handleQuickCompleteRecentOrder(order, 'transfer')
                          }
                          className="inline-flex items-center justify-center w-[34px] h-[34px] text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <QrCode className="w-4 h-4 shrink-0" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Part 2: 5 most recent completed orders */}
          <div
            ref={completedOrdersSectionRef}
            data-testid="pos-recent-completed-section"
            className="pt-3 border-t border-slate-200 space-y-2 scroll-mt-16 md:scroll-mt-20"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-emerald-800">
                2. 5 đơn hàng đã hoàn tất gần đây
              </h4>
              <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums">
                {recentCompletedOrders.length} đơn
              </span>
            </div>

            <div
              data-testid="pos-recent-completed-orders-list"
              className="border border-slate-200 rounded-lg divide-y divide-slate-200"
            >
              {recentCompletedOrders.length === 0 ? (
                <div className="py-4 px-3 text-center text-xs text-slate-500">
                  Chưa có đơn hàng nào đã hoàn tất.
                </div>
              ) : (
                recentCompletedOrders.map((order) => {
                  const openedTabIndex = tabs.findIndex(
                    (t) =>
                      (t.sourceOrderCode &&
                        t.sourceOrderCode === order.orderCode) ||
                      t.orderCode === order.orderCode,
                  );
                  const isAlreadyOpen = openedTabIndex >= 0;
                  const isCurrentlyViewing =
                    isAlreadyOpen && tabs[openedTabIndex]?.id === activeTab.id;
                  const trimmedPhone = (order.phone ?? '').trim();
                  const openRow = () =>
                    handleOpenRecentOrderInTab(
                      order,
                      `Đã mở lại đơn ${order.orderCode} sang tab bán hàng.`,
                    );
                  const displayTime = formatDisplayDateTime(
                    order.createdAtIso,
                    order.createdAt,
                  );

                  return (
                    <div
                      key={`completed-${order.id ?? order.orderCode}`}
                      className={`px-2.5 sm:px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                        isCurrentlyViewing
                          ? 'border-l-4 border-l-blue-600 bg-blue-50/75'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <button
                          type="button"
                          onClick={openRow}
                          aria-label={`Mở lại đơn ${order.orderCode} - ${order.customerName || 'Khách lẻ'}`}
                          title="Chạm để mở lại đơn hàng"
                          className="w-full min-w-0 flex items-start justify-between gap-2 text-left cursor-pointer"
                        >
                          <span className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                            <span className="text-xs font-semibold text-slate-900 break-words">
                              {order.customerName || 'Khách lẻ'}
                            </span>
                            {trimmedPhone && (
                              <span className="text-xs font-normal text-slate-600 whitespace-nowrap">
                                · {trimmedPhone}
                              </span>
                            )}
                          </span>
                          <span className="font-mono text-xs font-bold text-emerald-700 tabular-nums shrink-0">
                            {formatVnd(order.total)}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={openRow}
                          aria-label={`Mở lại đơn ${order.orderCode}`}
                          title="Chạm để mở lại đơn hàng"
                          className="w-full text-left block text-[11px] text-slate-500 truncate tabular-nums cursor-pointer"
                        >
                          {isCurrentlyViewing ? (
                            <span className="font-semibold text-blue-700 mr-1">
                              [Đang mở]
                            </span>
                          ) : isAlreadyOpen ? (
                            <span className="font-semibold text-blue-700 mr-1">
                              [Tab {openedTabIndex + 1}]
                            </span>
                          ) : null}
                          <span className="font-mono text-slate-700">{order.orderCode}</span>
                          {' · '}
                          {displayTime}
                          {' · '}
                          <span className="font-medium text-emerald-700">
                            {getPaymentMethodLabel(order.paymentMethod)}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Part 3: 5 most recent deleted orders (Manager / Admin only) */}
          {canRestoreDeleted && (
          <div
            ref={deletedOrdersSectionRef}
            data-testid="pos-recent-deleted-section"
            className="pt-3 border-t border-slate-200 space-y-2 scroll-mt-16 md:scroll-mt-20"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-rose-800">
                3. 5 đơn hàng đã xóa gần đây
              </h4>
              <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums">
                {recentDeletedOrders.length} đơn
              </span>
            </div>

            <div
              data-testid="pos-recent-deleted-orders-list"
              className="border border-slate-200 rounded-lg divide-y divide-slate-200"
            >
              {recentDeletedOrders.length === 0 ? (
                <div className="py-4 px-3 text-center text-xs text-slate-500">
                  Chưa có đơn hàng nào đã xóa gần đây.
                </div>
              ) : (
                recentDeletedOrders.map((entry) => {
                  const trimmedPhone = (entry.phone ?? '').trim();
                  const isRestoringThis =
                    restoringDeletedOrderId === (entry.id || entry.orderCode);
                  const deletedTimeDisplay = formatDisplayDateTime(
                    entry.deletedAtIso,
                    entry.deletedAt,
                  );

                  return (
                    <div
                      key={`deleted-${entry.id || entry.orderCode}`}
                      className="px-2.5 sm:px-3 py-2 flex items-center justify-between gap-2 bg-rose-50/30 hover:bg-rose-50/60 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-start justify-between gap-2 min-w-0">
                          <div className="min-w-0 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 flex-1">
                            <span className="px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 bg-rose-100 border border-rose-200 rounded shrink-0 self-center">
                              Đã xóa
                            </span>
                            <span className="text-xs font-semibold text-slate-900 break-words">
                              {entry.customerName || 'Khách lẻ'}
                            </span>
                            {trimmedPhone && (
                              <span className="text-xs font-normal text-slate-600 whitespace-nowrap">
                                · {trimmedPhone}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-xs font-bold text-slate-700 tabular-nums shrink-0">
                            {formatVnd(entry.total)}
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-500 truncate tabular-nums">
                          <span className="font-mono text-slate-700">
                            {entry.orderCode}
                          </span>
                          {' · '}
                          Xóa lúc {deletedTimeDisplay}
                          {entry.deletedByEmail ? ` · ${entry.deletedByEmail}` : ''}
                        </p>
                      </div>

                      {onRestoreDeletedOrder && (
                        <button
                          type="button"
                          disabled={Boolean(restoringDeletedOrderId)}
                          onClick={() => void handleRestoreRecentDeletedOrder(entry)}
                          aria-label={`Khôi phục đơn ${entry.orderCode}`}
                          title="Khôi phục đơn hàng, đưa về chưa xử lý và mở sang tab bán hàng"
                          className="inline-flex items-center justify-center gap-1 min-h-[32px] px-2.5 py-1 text-[11px] font-semibold text-blue-800 bg-white hover:bg-blue-50 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            {isRestoringThis ? 'Đang khôi phục...' : 'Khôi phục'}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
          )}
        </section>
        </div>
      </div>

      {/* Always-visible Merged Bottom Bar: Customer Name Input + 3 Action Buttons (Tải ảnh, In, Lưu đơn) */}
      <div
        ref={actionBarRef}
        data-testid="pos-action-bar"
        className="sticky bottom-2 z-30 bg-white/95 backdrop-blur-sm border border-slate-300 rounded-xl p-2.5 sm:p-3 shadow-xl space-y-2 lg:space-y-0 lg:flex lg:items-center lg:gap-3"
      >
        <div ref={customerComboboxRef} className="relative flex-1 min-w-0">
          {showCustomerDropdown && !isPosOrderLocked && (
            <div
              data-testid="pos-customer-suggestions"
              role="listbox"
              className="absolute bottom-full left-0 right-0 z-40 mb-1.5 bg-white border border-slate-200 rounded-xl shadow-xl max-h-56 overflow-y-auto divide-y divide-slate-100"
            >
              {matchingCustomers.length > 0 ? (
                matchingCustomers.map((customer, idx) => {
                  const isCustHighlighted = idx === highlightedCustomerIdx;
                  return (
                    <button
                      key={customer.id}
                      ref={(el) => {
                        customerOptionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isCustHighlighted}
                      data-highlighted={isCustHighlighted ? 'true' : 'false'}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectCustomer(customer);
                      }}
                      className={`w-full px-3 py-2 text-left transition-colors cursor-pointer ${
                        isCustHighlighted
                          ? 'bg-blue-100/80 ring-2 ring-inset ring-blue-500'
                          : 'hover:bg-blue-50'
                      }`}
                    >
                      <p className="text-xs font-semibold text-slate-900">
                        {customer.fullName || 'Khách hàng'}
                        {customer.phone ? (
                          <>
                            {' · '}
                            <span className="font-mono text-blue-700">
                              {customer.phone}
                            </span>
                          </>
                        ) : null}
                      </p>
                      {customer.defaultAddress && (
                        <p className="text-[11px] text-slate-500 truncate">
                          {customer.defaultAddress}
                        </p>
                      )}
                      {customer.notes && (
                        <p className="text-[11px] text-amber-700 truncate">
                          Lưu ý: {customer.notes}
                        </p>
                      )}
                    </button>
                  );
                })
              ) : activeTab.customerName.trim() ? (
                <div className="px-3 py-2 text-xs text-slate-600">
                  Chưa có trong danh sách — sẽ tạo khách mới:{' '}
                  <strong className="text-slate-900">
                    {activeTab.customerName.trim()}
                  </strong>
                </div>
              ) : null}
            </div>
          )}

          {errors.customerName && (
            <p className="mb-1 text-xs text-rose-600">{errors.customerName}</p>
          )}

          <div className="flex items-center gap-2">
            <label
              htmlFor="pos-customer-name"
              className="hidden sm:inline-flex items-center text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
            >
              Khách hàng:
            </label>
            <div className="relative flex-1 min-w-0">
              <input
                id="pos-customer-name"
                ref={customerNameInputRef}
                type="text"
                autoComplete="off"
                disabled={isPosOrderLocked}
                role="combobox"
                aria-label="Tên khách hàng"
                aria-expanded={showCustomerDropdown}
                aria-autocomplete="list"
                value={activeTab.customerName}
                onFocus={() => {
                  if (!isPosOrderLocked) setShowCustomerDropdown(true);
                  alignPosSection('customer-focus');
                }}
                onClick={() => {
                  if (!isPosOrderLocked) setShowCustomerDropdown(true);
                  alignPosSection('customer-focus');
                }}
                onChange={(e) => {
                  if (isPosOrderLocked) return;
                  const nextName = e.target.value;
                  const tabId = activeTab.id;
                  const isAddrEdited = Boolean(
                    addressManuallyEditedByTab[tabId],
                  );
                  const hadCustomerName = activeTab.customerName.trim().length > 0;
                  updateActiveTab((tab) => ({
                    ...tab,
                    customerId: null,
                    customerName: nextName,
                    orderCode: syncPosTabOrderCodeWithCustomer(tab, nextName),
                    address:
                      !isAddrEdited && !tab.sourceOrderCode
                        ? nextName
                        : tab.address,
                  }));
                  setShowCustomerDropdown(true);
                  setErrors((prev) => ({
                    ...prev,
                    customerName: undefined,
                    address: undefined,
                  }));
                  if (!hadCustomerName && nextName.trim().length > 0) {
                    alignPosSection('customer-focus');
                  }
                }}
                onKeyDown={(e) => {
                  if (isPosOrderLocked) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setShowCustomerDropdown(true);
                    setHighlightedCustomerIdx((prev) =>
                      resolvePosListHighlightIndex(
                        prev,
                        matchingCustomers.length,
                        'down',
                        true,
                      ),
                    );
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setShowCustomerDropdown(true);
                    setHighlightedCustomerIdx((prev) =>
                      resolvePosListHighlightIndex(
                        prev,
                        matchingCustomers.length,
                        'up',
                        true,
                      ),
                    );
                    return;
                  }
                  if (
                    e.key === 'Enter' &&
                    showCustomerDropdown &&
                    highlightedCustomerIdx >= 0 &&
                    matchingCustomers[highlightedCustomerIdx]
                  ) {
                    e.preventDefault();
                    handleSelectCustomer(
                      matchingCustomers[highlightedCustomerIdx],
                    );
                    return;
                  }
                  if (e.key === 'Escape') {
                    setShowCustomerDropdown(false);
                    setHighlightedCustomerIdx(-1);
                  }
                }}
                placeholder="Gõ tên khách cũ hoặc khách mới..."
                className={`w-full min-h-[40px] px-3 pr-8 py-1.5 text-sm bg-white border rounded-lg text-slate-900 focus:outline-2 focus:outline-blue-700 disabled:bg-slate-100 ${
                  errors.customerName ? 'border-rose-500' : 'border-slate-300'
                }`}
              />
              {showCustomerDropdown && (
                <button
                  type="button"
                  onClick={() => setShowCustomerDropdown(false)}
                  aria-label="Đóng danh sách gợi ý khách hàng"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="pos-toggle-customer-details"
              aria-expanded={isCustomerDetailsOpen}
              onClick={() => {
                const nextOpen = !isCustomerDetailsOpen;
                setShowCustomerDetailsByTab((prev) => ({
                  ...prev,
                  [activeTab.id]: nextOpen,
                }));
                if (nextOpen) {
                  alignPosSection('customer-focus');
                }
              }}
              title={
                isCustomerDetailsOpen
                  ? 'Ẩn SĐT, địa chỉ, ghi chú'
                  : 'Mở SĐT, địa chỉ, ghi chú'
              }
              className={`inline-flex items-center justify-center gap-1 min-h-[40px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isCustomerDetailsOpen || hasContactDetails
                  ? 'text-blue-800 bg-blue-50 hover:bg-blue-100 border-blue-200'
                  : 'text-slate-700 bg-slate-50 hover:bg-slate-100 border-slate-300'
              }`}
            >
              <span>{hasContactDetails ? 'SĐT/ĐC •' : '+ SĐT/ĐC'}</span>
              {isCustomerDetailsOpen ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>

            <div className="hidden xl:flex flex-col items-end shrink-0 pl-2 border-l border-slate-200 tabular-nums">
              <span className="text-[10px] font-medium text-slate-500 leading-tight">
                Tổng đơn
              </span>
              <span className="text-sm font-bold text-blue-700 leading-tight">
                {formatVnd(totals.total)}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 lg:w-[330px] xl:w-[350px] shrink-0">
          <button
            type="button"
            disabled={
              isSubmitting ||
              isExportingImage ||
              isPrintingOnly ||
              activeTab.items.length === 0
            }
            onClick={() => void handleSaveAndDownloadImageAndClose()}
            title="Lưu đơn hàng, tải ảnh hóa đơn & chuyển sang đơn mới"
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2 sm:px-3 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <ImageDown className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{isExportingImage ? 'Đang tải...' : 'Tải ảnh'}</span>
          </button>

          <button
            type="button"
            data-testid="pos-print-only-button"
            disabled={
              isPrintingOnly ||
              isSubmitting ||
              isExportingImage ||
              activeTab.items.length === 0
            }
            onClick={() => void handlePrintActiveTabOnly()}
            title="Chỉ in hóa đơn đang thao tác (không lưu đơn, không đóng tab)"
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2 sm:px-3 py-2 text-xs sm:text-sm font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{isPrintingOnly ? 'Đang in...' : 'In'}</span>
          </button>

          <button
            type="button"
            data-testid="pos-save-and-print-button"
            disabled={
              isSubmitting ||
              isExportingImage ||
              isPrintingOnly ||
              activeTab.items.length === 0
            }
            onClick={() => void handleCompleteOrSaveOrder('save')}
            title="Lưu đơn theo tình trạng hiện tại & chuyển sang đơn mới (F8)"
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2 sm:px-3 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{isSubmitting ? 'Đang lưu...' : 'Lưu đơn'}</span>
            <span className="hidden md:inline text-[10px] font-mono text-blue-100">
              (F8)
            </span>
          </button>
        </div>
      </div>

      <PosCameraScannerModal
        isOpen={isCameraScannerOpen}
        onClose={() => setIsCameraScannerOpen(false)}
        onDetectedCode={handleCameraDetectedCode}
      />

      {pendingPosMerge && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="pos-merge-unpaid-title"
          data-testid="pos-merge-unpaid-dialog"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitMerge className="w-5 h-5 text-amber-700 shrink-0" aria-hidden="true" />
                <h3
                  id="pos-merge-unpaid-title"
                  className="font-display text-base sm:text-lg font-bold text-slate-900"
                >
                  Gộp đơn chưa thanh toán
                </h3>
              </div>
              <button
                type="button"
                disabled={isMergingPosOrders}
                onClick={() => {
                  setPendingPosMerge(null);
                  setPosMergeError(null);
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
                  {pendingPosMerge.customer.fullName ||
                    pendingPosMerge.customer.phone ||
                    'Khách hàng'}
                </strong>
                {pendingPosMerge.customer.phone
                  ? ` (${pendingPosMerge.customer.phone})`
                  : ''}{' '}
                hiện có{' '}
                <strong className="text-amber-900">
                  {pendingPosMerge.totalOrderCount} đơn chưa thanh toán
                </strong>
                . Xác nhận gộp thành 1 đơn tổng?
              </p>

              <div className="max-h-52 overflow-y-auto divide-y divide-slate-200 border border-slate-200 rounded-lg bg-slate-50/60 text-xs">
                {pendingPosMerge.existingUnpaidOrders.map((item) => (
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

                {pendingPosMerge.includeActiveTab && (
                  <div className="px-3 py-2 flex items-center justify-between gap-2 bg-amber-50/70">
                    <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-semibold text-slate-900">
                        {activeTab.sourceOrderCode || activeTab.orderCode}
                      </span>
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded">
                        Đơn đang soạn
                      </span>
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <span className="font-semibold text-slate-900">
                        {formatVnd(pendingPosMerge.activeTabTotal)}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 space-y-1">
                <div className="flex items-center justify-between">
                  <span>Tổng giá trị các đơn:</span>
                  <strong className="tabular-nums">
                    {formatVnd(pendingPosMerge.totalCombinedAmount)}
                  </strong>
                </div>
                <div className="flex items-center justify-between">
                  <span>Công nợ đang tính:</span>
                  <strong className="tabular-nums text-rose-800">
                    {formatVnd(pendingPosMerge.totalRemainingDebt)}
                  </strong>
                </div>
                <p className="pt-1 text-[11px] leading-relaxed text-amber-900">
                  {pendingPosMerge.includeActiveTab
                    ? 'Đơn đang soạn sẽ được lưu trước rồi gộp cùng các đơn chưa thanh toán. '
                    : ''}
                  Đơn tổng mới có ghi chú <strong>&quot;Đơn gộp&quot;</strong> và{' '}
                  {pendingPosMerge.totalOrderCount} đơn thành phần sẽ được chuyển vào lịch sử đơn đã xóa.
                </p>
              </div>

              {posMergeError && (
                <div
                  role="alert"
                  className="px-3 py-2 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                >
                  {posMergeError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isMergingPosOrders}
                onClick={() => {
                  setPendingPosMerge(null);
                  setPosMergeError(null);
                }}
                className="px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-60"
              >
                Hủy
              </button>
              <button
                type="button"
                data-testid="confirm-pos-merge-unpaid-button"
                disabled={isMergingPosOrders}
                onClick={() => void handleConfirmPosMergeUnpaidOrders()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg cursor-pointer disabled:opacity-60"
              >
                <GitMerge className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {isMergingPosOrders ? 'Đang gộp đơn...' : 'Xác nhận gộp đơn'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Floating Left-Edge Quick Up/Down Navigation for Phone & iPad (Portrait/Landscape < 1280px) */}
      <nav
        aria-label="Di chuyển nhanh giữa các phần POS"
        data-testid="pos-quick-nav"
        className="xl:hidden fixed left-1.5 sm:left-2.5 top-1/2 -translate-y-1/2 z-30 flex flex-col gap-1.5"
      >
        <button
          type="button"
          data-testid="pos-quick-nav-up"
          disabled={!quickJumpNav.canGoUp}
          onClick={() => handlePosQuickJump('up')}
          aria-label={
            quickJumpNav.upStop
              ? `Cuộn lên: ${quickJumpNav.upStop.label}`
              : 'Đã ở đầu trang POS'
          }
          title={
            quickJumpNav.upStop
              ? `Lên: ${quickJumpNav.upStop.label}`
              : 'Đã ở đầu trang'
          }
          className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/90 backdrop-blur-xs border border-slate-300 shadow-md text-slate-700 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-300 active:scale-95 transition-all inline-flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
        >
          <ArrowUp className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          data-testid="pos-quick-nav-down"
          disabled={!quickJumpNav.canGoDown}
          onClick={() => handlePosQuickJump('down')}
          aria-label={
            quickJumpNav.downStop
              ? `Cuộn xuống: ${quickJumpNav.downStop.label}`
              : 'Đã ở cuối trang POS'
          }
          title={
            quickJumpNav.downStop
              ? `Xuống: ${quickJumpNav.downStop.label}`
              : 'Đã ở cuối trang'
          }
          className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/90 backdrop-blur-xs border border-slate-300 shadow-md text-slate-700 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-300 active:scale-95 transition-all inline-flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
        >
          <ArrowDown className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
        </button>
      </nav>
    </div>
  );
}
