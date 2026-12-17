import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardList,
  Download,
  PackageCheck,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  deletePriceTier,
  upsertPriceTier,
  upsertProductTierPrices,
} from '../lib/supabaseAdmin';
import {
  filterOrders,
  type BulkOrderAction,
  type LifecycleFilter,
} from '../lib/supabaseOrders';
import type {
  CustomerRecord,
  DeliveryMethod,
  ExtraFeeItem,
  OrderRecord,
  PaymentMethod,
  PriceTierRecord,
  Product,
  ProductTierPriceRecord,
  ShopSettings,
  UserRole,
  WholesaleDraftTab,
  WholesaleOrderItemDraft,
} from '../types/shop';
import {
  calculateCustomerDebtMap,
  canManageInventory,
  EXTRA_FEE_PRESETS,
  getEffectivePurchasePackOptions,
  getOrderPaidAmount,
  getOrderRemainingDebt,
} from '../utils/adminLogic';
import {
  formatVnNumber,
  formatVnd,
  getProductActivityTimestamp,
  normalizeVietnameseText,
  parseClampedPercent,
  parseRoundedVnd,
  sanitizeDecimalDraftInput,
  sanitizeIntegerVndInput,
  sanitizePercentDraftInput,
  searchAndRankProducts,
  sortProductsByNewest,
  stripOrderCodeCustomerSuffix,
} from '../utils/shopLogic';
import { resolveOrderDocumentMode } from '../utils/posLogic';
import {
  DEFAULT_SHOP_SETTINGS,
  printOrderDocument,
} from '../utils/shopSettings';
import {
  sortRowsByMultiColumns,
  toggleMultiSort,
  type SortRule,
} from '../utils/tableSort';
import {
  applyPriceTierToWholesaleItems,
  buildOrderRecordFromWholesaleTab,
  buildProductTierPriceMap,
  calculateWholesaleOrderTotals,
  computeWholesaleLineTotal,
  createNewWholesaleTab,
  DEFAULT_PRICE_TIERS,
  exportWholesaleDraftToExcel,
  generateWholesaleOrderCode,
  loadWholesaleTabsState,
  resolveTierBaseUnitPrice,
  resolveWholesalePackUnitPrice,
  saveWholesaleTabsState,
  syncWholesaleTabOrderCodeWithCustomer,
} from '../utils/wholesaleLogic';
import { SortableTableHeader } from './SortableTableHeader';

interface WholesaleExportPanelProps {
  products: Product[];
  customers: CustomerRecord[];
  orders: OrderRecord[];
  userRole?: UserRole;
  shopSettings?: ShopSettings;
  priceTiers: PriceTierRecord[];
  productTierPrices: ProductTierPriceRecord[];
  isLoading: boolean;
  notice?: string;
  onCreateWholesaleOrder: (order: OrderRecord) => Promise<{
    synced: boolean;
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
  onRefreshOrders?: () => void;
  onRefreshPriceTiers: () => Promise<void>;
  onRefreshProducts: () => Promise<void>;
  onViewCustomerOrderHistory?: (target: {
    customerId?: string | null;
    name?: string;
    phone?: string;
  }) => void;
}

interface TierFormState {
  id?: string;
  code: string;
  name: string;
  discountPercent: string;
  sortOrder: string;
  isDefault: boolean;
  isActive: boolean;
  notes: string;
}

const EMPTY_TIER_FORM: TierFormState = {
  code: '',
  name: '',
  discountPercent: '10',
  sortOrder: '10',
  isDefault: false,
  isActive: true,
  notes: '',
};

const NO_SPINNER_CLASS =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

function isUuidString(value: string | null | undefined): boolean {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value.trim(),
    )
  );
}

export function WholesaleExportPanel({
  products,
  customers,
  orders,
  userRole,
  shopSettings = DEFAULT_SHOP_SETTINGS,
  priceTiers,
  productTierPrices,
  isLoading,
  notice,
  onCreateWholesaleOrder,
  onBulkUpdateOrders,
  onBulkDeleteOrders,
  onRefreshOrders,
  onRefreshPriceTiers,
  onRefreshProducts,
  onViewCustomerOrderHistory,
}: WholesaleExportPanelProps) {
  const effectiveTiers = priceTiers.length > 0 ? priceTiers : DEFAULT_PRICE_TIERS;
  const activeTiers = useMemo(
    () => effectiveTiers.filter((t) => t.isActive),
    [effectiveTiers],
  );
  const selectableTiers = activeTiers.length > 0 ? activeTiers : effectiveTiers;

  const preferredWholesaleTierId = useMemo(() => {
    const wholesaleTier =
      selectableTiers.find((t) => t.code === 'wholesale') ??
      selectableTiers.find((t) => !t.isDefault) ??
      selectableTiers[0];
    return wholesaleTier?.id ?? 'tier-wholesale';
  }, [selectableTiers]);

  const [subMode, setSubMode] = useState<'export' | 'history' | 'tiers'>('export');
  const [tabsState, setTabsState] = useState<{
    tabs: WholesaleDraftTab[];
    activeTabId: string;
  }>(() => loadWholesaleTabsState(preferredWholesaleTierId));
  const [isOrderCodeManualByTab, setIsOrderCodeManualByTab] = useState<
    Record<string, boolean>
  >({});

  const [autoRecalcOnTierChange, setAutoRecalcOnTierChange] = useState(true);
  const [productQuery, setProductQuery] = useState('');
  const [isProductDropdownOpen, setIsProductDropdownOpen] = useState(false);
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState(false);

  const [newFeeLabel, setNewFeeLabel] = useState('');
  const [newFeeAmount, setNewFeeAmount] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  // Wholesale history state
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyStatusFilter, setHistoryStatusFilter] =
    useState<LifecycleFilter>('all');
  const [selectedHistoryKeys, setSelectedHistoryKeys] = useState<string[]>([]);
  const [isBulkHistoryNoteOpen, setIsBulkHistoryNoteOpen] = useState(false);
  const [bulkHistoryNote, setBulkHistoryNote] = useState('');
  const [confirmBulkHistoryDelete, setConfirmBulkHistoryDelete] =
    useState(false);
  const [isHistoryBulkSubmitting, setIsHistoryBulkSubmitting] = useState(false);
  const [historyFeedback, setHistoryFeedback] = useState<string | null>(null);
  const [historySortRules, setHistorySortRules] = useState<SortRule[]>([]);

  // Price tier management state
  const [tierForm, setTierForm] = useState<TierFormState>(EMPTY_TIER_FORM);
  const [isSavingTier, setIsSavingTier] = useState(false);
  const [confirmDeleteTierId, setConfirmDeleteTierId] = useState<string | null>(
    null,
  );
  const [tierFeedback, setTierFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [tierSortRules, setTierSortRules] = useState<SortRule[]>([]);

  // Product tier price matrix state
  const [matrixTierId, setMatrixTierId] = useState<string>('');
  const [matrixQuery, setMatrixQuery] = useState('');
  const [dirtyTierPrices, setDirtyTierPrices] = useState<Record<string, string>>(
    {},
  );
  const [lineQtyDraftMap, setLineQtyDraftMap] = useState<Record<string, string>>(
    {},
  );
  const [lineDiscountPctDraftMap, setLineDiscountPctDraftMap] = useState<
    Record<string, string>
  >({});
  const [orderDiscountPctDraftMap, setOrderDiscountPctDraftMap] = useState<
    Record<string, string | null>
  >({});
  const [isSavingMatrix, setIsSavingMatrix] = useState(false);
  const [matrixSortRules, setMatrixSortRules] = useState<SortRule[]>([]);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Persist tabs state
  useEffect(() => {
    saveWholesaleTabsState(tabsState);
  }, [tabsState]);

  // Keep untouched blank wholesale tabs synchronized if loaded orders already use their minute code
  useEffect(() => {
    if (orders.length === 0) return;
    const now = new Date();
    const takenBaseCodes = new Set(
      orders
        .map((o) => stripOrderCodeCustomerSuffix(o.orderCode).toUpperCase())
        .filter(Boolean),
    );
    const orderCodes = orders.map((o) => o.orderCode);
    setTabsState((prev) => {
      let changed = false;
      const updatedTabs = prev.tabs.map((tab, idx) => {
        const isTabBlank =
          tab.items.length === 0 &&
          tab.extraFees.length === 0 &&
          !tab.customerId &&
          !tab.customerName.trim() &&
          !tab.phone.trim() &&
          !tab.note.trim();
        if (!isTabBlank || isOrderCodeManualByTab[tab.id]) return tab;
        const base = stripOrderCodeCustomerSuffix(tab.orderCode).toUpperCase();
        if (!base || !takenBaseCodes.has(base)) return tab;
        const siblingCodes = prev.tabs.slice(0, idx).map((t) => t.orderCode);
        const nextCode = generateWholesaleOrderCode(
          now,
          [...orderCodes, ...siblingCodes],
          tab.customerName,
        );
        if (nextCode === tab.orderCode) return tab;
        changed = true;
        return { ...tab, orderCode: nextCode };
      });
      return changed ? { ...prev, tabs: updatedTabs } : prev;
    });
  }, [orders, isOrderCodeManualByTab]);

  // Ensure matrixTierId defaults to first non-default tier (e.g. wholesale)
  useEffect(() => {
    if (
      !matrixTierId ||
      !selectableTiers.some((t) => t.id === matrixTierId)
    ) {
      setMatrixTierId(preferredWholesaleTierId);
    }
  }, [matrixTierId, preferredWholesaleTierId, selectableTiers]);

  // Synchronize fallback tier IDs (e.g. 'tier-wholesale') to real Supabase UUIDs once loaded
  useEffect(() => {
    if (effectiveTiers.length === 0) return;
    setTabsState((prev) => {
      let changed = false;
      const nextTabs = prev.tabs.map((tab) => {
        if (effectiveTiers.some((t) => t.id === tab.priceTierId)) {
          return tab;
        }
        const byCode = effectiveTiers.find(
          (t) => `tier-${t.code.replace(/_/g, '-')}` === tab.priceTierId,
        );
        const resolvedId = byCode?.id ?? preferredWholesaleTierId;
        if (resolvedId !== tab.priceTierId) {
          changed = true;
          return { ...tab, priceTierId: resolvedId };
        }
        return tab;
      });
      return changed ? { ...prev, tabs: nextTabs } : prev;
    });
  }, [effectiveTiers, preferredWholesaleTierId]);

  const activeTab = useMemo(
    () =>
      tabsState.tabs.find((t) => t.id === tabsState.activeTabId) ??
      tabsState.tabs[0],
    [tabsState],
  );

  const tierPriceMap = useMemo(
    () => buildProductTierPriceMap(productTierPrices),
    [productTierPrices],
  );

  const productsById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

  const activeTier = useMemo(
    () =>
      effectiveTiers.find((t) => t.id === activeTab?.priceTierId) ??
      selectableTiers[0],
    [activeTab?.priceTierId, effectiveTiers, selectableTiers],
  );

  const customerDebtMap = useMemo(
    () => calculateCustomerDebtMap(orders, customers),
    [orders, customers],
  );

  const selectedCustomer = useMemo(
    () =>
      activeTab?.customerId
        ? customers.find((c) => c.id === activeTab.customerId) ?? null
        : null,
    [activeTab?.customerId, customers],
  );

  const selectedCustomerDebt = selectedCustomer
    ? customerDebtMap.get(selectedCustomer.id) ?? null
    : null;

  const totals = useMemo(
    () =>
      calculateWholesaleOrderTotals(
        activeTab?.items ?? [],
        activeTab?.discountAmount ?? 0,
        activeTab?.extraFees ?? [],
      ),
    [activeTab?.discountAmount, activeTab?.extraFees, activeTab?.items],
  );

  const effectivePaidAmount = useMemo(() => {
    if (!activeTab) return 0;
    if (activeTab.paidAmount === null || activeTab.paidAmount === undefined) {
      return totals.total;
    }
    return Math.min(totals.total, Math.max(0, Math.round(activeTab.paidAmount)));
  }, [activeTab, totals.total]);

  const remainingDebtOnOrder = Math.max(0, totals.total - effectivePaidAmount);

  const updateActiveTab = (
    updater: (tab: WholesaleDraftTab) => WholesaleDraftTab,
  ) => {
    setTabsState((prev) => ({
      ...prev,
      tabs: prev.tabs.map((t) => (t.id === prev.activeTabId ? updater(t) : t)),
    }));
  };

  const handleAddTab = () => {
    const existingCodes = [
      ...orders.map((o) => o.orderCode),
      ...tabsState.tabs.map((t) => t.orderCode),
    ];
    const next = createNewWholesaleTab(
      tabsState.tabs.length + 1,
      preferredWholesaleTierId,
      existingCodes,
    );
    setTabsState((prev) => ({
      tabs: [...prev.tabs, next],
      activeTabId: next.id,
    }));
    setFeedback(null);
  };

  const handleCloseTab = (tabId: string) => {
    setIsOrderCodeManualByTab((prev) => {
      if (!(tabId in prev)) return prev;
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    const savedOrderCodes = orders.map((o) => o.orderCode);
    setTabsState((prev) => {
      if (prev.tabs.length <= 1) {
        const fresh = createNewWholesaleTab(
          1,
          preferredWholesaleTierId,
          savedOrderCodes,
        );
        return { tabs: [fresh], activeTabId: fresh.id };
      }
      const remaining = prev.tabs.filter((t) => t.id !== tabId);
      const nextActive =
        prev.activeTabId === tabId
          ? remaining[Math.max(0, remaining.length - 1)].id
          : prev.activeTabId;
      return { tabs: remaining, activeTabId: nextActive };
    });
  };

  const handleSelectCustomer = (customer: CustomerRecord) => {
    const matchedTier = customer.defaultPriceTierId
      ? selectableTiers.find((t) => t.id === customer.defaultPriceTierId)
      : undefined;

    updateActiveTab((tab) => {
      const nextTierId = matchedTier ? matchedTier.id : tab.priceTierId;
      const nextItems =
        matchedTier && tab.items.length > 0
          ? applyPriceTierToWholesaleItems(
              tab.items,
              productsById,
              matchedTier,
              tierPriceMap,
            )
          : tab.items;
      const nextCustomerName = customer.fullName || customer.phone;
      return {
        ...tab,
        customerId: customer.id,
        customerName: nextCustomerName,
        phone: customer.phone,
        address: customer.defaultAddress || tab.address,
        orderCode: isOrderCodeManualByTab[tab.id]
          ? tab.orderCode
          : syncWholesaleTabOrderCodeWithCustomer(tab.orderCode, nextCustomerName),
        priceTierId: nextTierId,
        items: nextItems,
      };
    });

    setCustomerSearchQuery('');
    setIsCustomerDropdownOpen(false);
    if (matchedTier) {
      setFeedback({
        type: 'info',
        message: `Đã tự động áp dụng bảng giá "${matchedTier.name}" mặc định của khách ${customer.fullName || customer.phone}.`,
      });
    }
  };

  const handleClearSelectedCustomer = () => {
    updateActiveTab((tab) => ({
      ...tab,
      customerId: null,
    }));
  };

  const handlePriceTierChange = (nextTierId: string) => {
    const targetTier = effectiveTiers.find((t) => t.id === nextTierId);
    updateActiveTab((tab) => ({
      ...tab,
      priceTierId: nextTierId,
      items:
        autoRecalcOnTierChange && tab.items.length > 0
          ? applyPriceTierToWholesaleItems(
              tab.items,
              productsById,
              targetTier,
              tierPriceMap,
            )
          : tab.items,
    }));
  };

  const handleReapplyActiveTierToItems = () => {
    updateActiveTab((tab) => ({
      ...tab,
      items: applyPriceTierToWholesaleItems(
        tab.items,
        productsById,
        activeTier,
        tierPriceMap,
      ),
    }));
    setFeedback({
      type: 'info',
      message: `Đã cập nhật đơn giá toàn bộ mặt hàng theo bảng giá "${activeTier?.name ?? 'hiện tại'}".`,
    });
  };

  const handleAddProductToDraft = (product: Product) => {
    const packOptions = getEffectivePurchasePackOptions(product);
    // Prefer wholesale/largest pack if conversionRate > 1 or default to first pack
    const defaultPack = packOptions[0] ?? {
      label: product.baseUnit || product.unit || 'Cái',
      factor: 1,
    };
    const packUnitPrice = resolveWholesalePackUnitPrice(
      product,
      activeTier,
      defaultPack,
      tierPriceMap,
    );
    const defaultVariant = product.variants[0] || 'Tiêu chuẩn';

    updateActiveTab((tab) => {
      const existingIdx = tab.items.findIndex(
        (item) =>
          item.productId === product.id &&
          item.unitLabel === defaultPack.label &&
          item.variant === defaultVariant,
      );
      if (existingIdx >= 0) {
        const nextItems = tab.items.map((item, idx) =>
          idx === existingIdx
            ? { ...item, quantity: item.quantity + 1 }
            : item,
        );
        return { ...tab, items: nextItems };
      }

      const nextDraftItem: WholesaleOrderItemDraft = {
        id: `ws-item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        productId: product.id,
        sku: product.sku,
        name: product.name,
        categoryLabel: product.categoryLabel || product.category,
        unitLabel: defaultPack.label,
        conversionFactor: defaultPack.factor,
        variant: defaultVariant,
        unitPrice: packUnitPrice,
        discountPercent: 0,
        discountAmount: 0,
        quantity: 1,
        costPrice: Math.max(0, Number(product.costPrice) || 0),
        image: product.image,
      };
      return { ...tab, items: [...tab.items, nextDraftItem] };
    });

    setProductQuery('');
    setIsProductDropdownOpen(false);
    searchInputRef.current?.focus();
  };

  const matchingProducts = useMemo(() => {
    const activeOnly = sortProductsByNewest(
      products.filter((p) => p.isActive !== false),
    );
    if (!productQuery.trim()) return activeOnly.slice(0, 8);
    return searchAndRankProducts(activeOnly, productQuery, {
      includeExtraFields: false,
      secondaryComparator: (a, b) =>
        getProductActivityTimestamp(b) - getProductActivityTimestamp(a),
    }).slice(0, 10);
  }, [productQuery, products]);

  const matchingCustomers = useMemo(() => {
    const norm = normalizeVietnameseText(customerSearchQuery);
    const list = norm
      ? customers.filter((c) =>
          normalizeVietnameseText(
            `${c.phone} ${c.fullName} ${c.customerGroup ?? ''} ${c.area ?? ''}`,
          ).includes(norm),
        )
      : customers;
    return list.slice(0, 10);
  }, [customerSearchQuery, customers]);

  const handleProductSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = productQuery.trim().toLowerCase();
      if (!trimmed) return;
      const exact = products.find(
        (p) =>
          p.isActive !== false &&
          (p.sku.trim().toLowerCase() === trimmed ||
            (p.barcode && p.barcode.trim().toLowerCase() === trimmed)),
      );
      if (exact) {
        handleAddProductToDraft(exact);
      } else if (matchingProducts.length === 1) {
        handleAddProductToDraft(matchingProducts[0]);
      } else {
        setIsProductDropdownOpen(true);
      }
    }
  };

  const updateLineItem = (
    itemId: string,
    updater: (item: WholesaleOrderItemDraft) => WholesaleOrderItemDraft,
  ) => {
    updateActiveTab((tab) => ({
      ...tab,
      items: tab.items.map((item) => (item.id === itemId ? updater(item) : item)),
    }));
  };

  const handleRemoveLineItem = (itemId: string) => {
    updateActiveTab((tab) => ({
      ...tab,
      items: tab.items.filter((item) => item.id !== itemId),
    }));
  };

  const handleLineUnitChange = (
    item: WholesaleOrderItemDraft,
    nextUnitLabel: string,
  ) => {
    const product = productsById.get(item.productId);
    if (!product) return;
    const packOptions = getEffectivePurchasePackOptions(product);
    const matched = packOptions.find((opt) => opt.label === nextUnitLabel);
    if (!matched) return;
    const nextPrice = resolveWholesalePackUnitPrice(
      product,
      activeTier,
      matched,
      tierPriceMap,
    );
    const pct = Math.min(100, Math.max(0, Number(item.discountPercent) || 0));
    const nextDiscAmt = pct > 0 ? Math.round((nextPrice * pct) / 100) : 0;
    updateLineItem(item.id, (prev) => ({
      ...prev,
      unitLabel: matched.label,
      conversionFactor: matched.factor,
      unitPrice: nextPrice,
      discountAmount: Math.min(nextPrice, nextDiscAmt),
    }));
  };

  const handleOrderDiscountPercentChange = (rawValue: string) => {
    const sanitized = sanitizePercentDraftInput(rawValue);
    setOrderDiscountPctDraftMap((prev) => ({
      ...prev,
      [activeTab.id]: sanitized,
    }));
    const pct = sanitized === '' ? 0 : parseClampedPercent(sanitized);
    const amt = Math.round((totals.netItemsSubtotal * pct) / 100);
    updateActiveTab((tab) => ({
      ...tab,
      discountPercent: pct,
      discountAmount: amt,
    }));
  };

  const handleOrderDiscountAmountChange = (rawValue: string) => {
    setOrderDiscountPctDraftMap((prev) => {
      if (prev[activeTab.id] === undefined || prev[activeTab.id] === null) {
        return prev;
      }
      return { ...prev, [activeTab.id]: null };
    });
    const cleanStr = sanitizeIntegerVndInput(rawValue);
    const amt = Math.min(
      totals.netItemsSubtotal,
      Math.max(0, Math.round(Number(cleanStr) || 0)),
    );
    const pct =
      totals.netItemsSubtotal > 0
        ? Math.round(((amt / totals.netItemsSubtotal) * 100) * 100 * (1 + Number.EPSILON)) / 100
        : 0;
    updateActiveTab((tab) => ({
      ...tab,
      discountPercent: pct,
      discountAmount: amt,
    }));
  };

  const handleAddPresetFee = (label: string) => {
    updateActiveTab((tab) => ({
      ...tab,
      extraFees: [...tab.extraFees, { label, amount: 0 }],
    }));
  };

  const handleAddCustomFee = () => {
    const label = newFeeLabel.trim();
    const amount = Math.max(0, Math.round(Number(newFeeAmount) || 0));
    if (!label && amount <= 0) return;
    updateActiveTab((tab) => ({
      ...tab,
      extraFees: [
        ...tab.extraFees,
        { label: label || 'Phụ phí khác', amount },
      ],
    }));
    setNewFeeLabel('');
    setNewFeeAmount('');
  };

  const handleUpdateFee = (idx: number, patch: Partial<ExtraFeeItem>) => {
    updateActiveTab((tab) => ({
      ...tab,
      extraFees: tab.extraFees.map((fee, i) =>
        i === idx ? { ...fee, ...patch } : fee,
      ),
    }));
  };

  const handleRemoveFee = (idx: number) => {
    updateActiveTab((tab) => ({
      ...tab,
      extraFees: tab.extraFees.filter((_, i) => i !== idx),
    }));
  };

  const handleSubmitWholesaleOrder = async (markCompleted: boolean) => {
    if (!activeTab) return;
    if (activeTab.items.length === 0) {
      setFeedback({
        type: 'error',
        message: 'Vui lòng chọn ít nhất 1 mặt hàng trước khi lưu phiếu xuất sỉ.',
      });
      return;
    }

    const tierName = activeTier?.name ?? 'Bán buôn';
    const orderRecord = buildOrderRecordFromWholesaleTab(activeTab, tierName, {
      markCompleted,
    });

    setIsSubmitting(true);
    setFeedback(null);
    try {
      const res = await onCreateWholesaleOrder(orderRecord);
      if (!res.synced && res.errorMessage) {
        setFeedback({
          type: 'error',
          message: `Không thể đồng bộ phiếu ${orderRecord.orderCode}: ${res.errorMessage}`,
        });
        return;
      }

      setFeedback({
        type: 'success',
        message: `Đã ${markCompleted ? 'xuất kho & hoàn tất' : 'lưu'} phiếu bán buôn ${orderRecord.orderCode} (${formatVnd(orderRecord.total)}) · Đã tự động trừ tồn kho.`,
      });

      // Reset or close completed tab cleanly
      handleCloseTab(activeTab.id);
    } finally {
      setIsSubmitting(false);
    }
  };

  // --- Price tier CRUD handlers ---
  const handleSaveTier = async (e: FormEvent) => {
    e.preventDefault();
    setTierFeedback(null);
    setIsSavingTier(true);
    try {
      const res = await upsertPriceTier({
        id: tierForm.id,
        code: tierForm.code,
        name: tierForm.name,
        discountPercent: parseClampedPercent(tierForm.discountPercent),
        sortOrder: Math.round(Number(tierForm.sortOrder) || 0),
        isDefault: tierForm.isDefault,
        isActive: tierForm.isActive,
        notes: tierForm.notes,
      });
      if (res.errorMessage) {
        setTierFeedback({ type: 'error', message: res.errorMessage });
        return;
      }
      setTierForm(EMPTY_TIER_FORM);
      setTierFeedback({
        type: 'success',
        message: `Đã lưu bảng giá "${res.priceTier?.name ?? tierForm.name}".`,
      });
      await onRefreshPriceTiers();
    } finally {
      setIsSavingTier(false);
    }
  };

  const handleDeleteTier = async (tierId: string) => {
    setTierFeedback(null);
    const res = await deletePriceTier(tierId);
    setConfirmDeleteTierId(null);
    if (res.errorMessage) {
      setTierFeedback({ type: 'error', message: res.errorMessage });
      return;
    }
    setTierFeedback({ type: 'success', message: 'Đã xóa bảng giá.' });
    await onRefreshPriceTiers();
  };

  const selectedMatrixTier = useMemo(
    () =>
      effectiveTiers.find((t) => t.id === matrixTierId) ?? selectableTiers[0],
    [effectiveTiers, matrixTierId, selectableTiers],
  );

  const wholesaleOrders = useMemo(
    () => orders.filter((o) => o.orderType === 'wholesale'),
    [orders],
  );

  const filteredWholesaleOrders = useMemo(
    () =>
      filterOrders(wholesaleOrders, {
        query: historyQuery,
        confirmFilter: 'all',
        payFilter: 'all',
        statusFilter: historyStatusFilter,
        userRole,
      }),
    [wholesaleOrders, historyQuery, historyStatusFilter, userRole],
  );

  const sortedWholesaleOrders = useMemo(
    () =>
      sortRowsByMultiColumns(filteredWholesaleOrders, historySortRules, {
        orderCode: (o) =>
          (o.createdAtIso ? Date.parse(o.createdAtIso) : NaN) || o.orderCode,
        customerName: (o) => o.customerName || '',
        itemCount: (o) => o.items.length,
        total: (o) => o.total ?? 0,
        status: (o) =>
          o.status === 'cancelled'
            ? -1
            : Number(o.isConfirmed) * 4 +
              Number(o.isDelivered) * 2 +
              Number(o.isPaid),
      }),
    [filteredWholesaleOrders, historySortRules],
  );

  const getWholesaleKey = (o: OrderRecord) => o.id ?? o.orderCode;
  const selectedHistorySet = useMemo(
    () => new Set(selectedHistoryKeys),
    [selectedHistoryKeys],
  );
  const selectedWholesaleOrders = useMemo(
    () =>
      filteredWholesaleOrders.filter((o) =>
        selectedHistorySet.has(getWholesaleKey(o)),
      ),
    [filteredWholesaleOrders, selectedHistorySet],
  );
  const allWholesaleSelected =
    filteredWholesaleOrders.length > 0 &&
    selectedWholesaleOrders.length === filteredWholesaleOrders.length;
  const canDeleteWholesale = canManageInventory(userRole);

  const handleToggleAllWholesale = () => {
    if (allWholesaleSelected) {
      setSelectedHistoryKeys([]);
    } else {
      setSelectedHistoryKeys(filteredWholesaleOrders.map(getWholesaleKey));
    }
  };

  const handleToggleWholesaleRow = (key: string) => {
    setSelectedHistoryKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleWholesaleBulkAction = async (action: BulkOrderAction) => {
    if (!onBulkUpdateOrders || selectedWholesaleOrders.length === 0) return;
    setIsHistoryBulkSubmitting(true);
    setHistoryFeedback(null);
    try {
      const res = await onBulkUpdateOrders(selectedWholesaleOrders, action);
      if (!res.ok) {
        setHistoryFeedback(
          res.errorMessage ?? 'Không thể cập nhật hàng loạt phiếu xuất sỉ.',
        );
        return;
      }
      setHistoryFeedback(
        `Đã cập nhật trạng thái cho ${selectedWholesaleOrders.length} phiếu xuất sỉ.`,
      );
      setSelectedHistoryKeys([]);
    } finally {
      setIsHistoryBulkSubmitting(false);
    }
  };

  const handleApplyWholesaleBulkNote = async () => {
    if (!onBulkUpdateOrders || selectedWholesaleOrders.length === 0) return;
    setIsHistoryBulkSubmitting(true);
    setHistoryFeedback(null);
    try {
      const res = await onBulkUpdateOrders(
        selectedWholesaleOrders,
        'edit_meta',
        { note: bulkHistoryNote.trim() },
      );
      if (!res.ok) {
        setHistoryFeedback(
          res.errorMessage ?? 'Không thể cập nhật ghi chú phiếu xuất sỉ.',
        );
        return;
      }
      setHistoryFeedback(
        `Đã cập nhật ghi chú cho ${selectedWholesaleOrders.length} phiếu xuất sỉ.`,
      );
      setIsBulkHistoryNoteOpen(false);
      setBulkHistoryNote('');
      setSelectedHistoryKeys([]);
    } finally {
      setIsHistoryBulkSubmitting(false);
    }
  };

  const handleConfirmBulkDeleteWholesale = async () => {
    if (!onBulkDeleteOrders || selectedWholesaleOrders.length === 0) return;
    setIsHistoryBulkSubmitting(true);
    setHistoryFeedback(null);
    try {
      const res = await onBulkDeleteOrders(selectedWholesaleOrders);
      setConfirmBulkHistoryDelete(false);
      if (!res.ok) {
        setHistoryFeedback(
          res.errorMessage ?? 'Không thể xóa hàng loạt phiếu xuất sỉ.',
        );
        return;
      }
      setHistoryFeedback(
        `Đã xóa ${res.deletedCount} phiếu xuất sỉ và tự động hoàn tác tồn kho (${res.adjustedProductCount} sản phẩm).`,
      );
      setSelectedHistoryKeys([]);
    } finally {
      setIsHistoryBulkSubmitting(false);
    }
  };

  const matrixProducts = useMemo(() => {
    const list = sortProductsByNewest(
      products.filter((p) => p.isActive !== false),
    );
    if (!matrixQuery.trim()) return list.slice(0, 80);
    return searchAndRankProducts(list, matrixQuery, {
      includeExtraFields: true,
      secondaryComparator: (a, b) =>
        getProductActivityTimestamp(b) - getProductActivityTimestamp(a),
    }).slice(0, 80);
  }, [matrixQuery, products]);

  const sortedTiers = useMemo(
    () =>
      sortRowsByMultiColumns(effectiveTiers, tierSortRules, {
        name: (t) => t.name,
        discountPercent: (t) => t.discountPercent,
        isActive: (t) => (t.isActive ? 1 : 0),
      }),
    [effectiveTiers, tierSortRules],
  );

  const sortedMatrixProducts = useMemo(
    () =>
      sortRowsByMultiColumns(matrixProducts, matrixSortRules, {
        sku: (p) => p.sku,
        name: (p) => p.name,
        costPrice: (p) => p.costPrice ?? 0,
        price: (p) => p.price,
        discountedPrice: (p) =>
          Math.max(
            0,
            Math.round(
              p.price * (1 - parseClampedPercent(selectedMatrixTier?.discountPercent) / 100),
            ),
          ),
        fixedPrice: (p) =>
          tierPriceMap.get(`${p.id}::${selectedMatrixTier?.id ?? ''}`) ?? null,
      }),
    [matrixProducts, matrixSortRules, selectedMatrixTier, tierPriceMap],
  );

  const dirtyEntriesForMatrixTier = useMemo(() => {
    if (!selectedMatrixTier) return [];
    const prefix = `::${selectedMatrixTier.id}`;
    return Object.entries(dirtyTierPrices)
      .filter(([key]) => key.endsWith(prefix))
      .map(([key, rawVal]) => {
        const productId = key.slice(0, key.length - prefix.length);
        const trimmed = rawVal.trim();
        return {
          productId,
          priceTierId: selectedMatrixTier.id,
          price: trimmed === '' ? null : parseRoundedVnd(trimmed),
        };
      });
  }, [dirtyTierPrices, selectedMatrixTier]);

  const handleSaveMatrixTierPrices = async () => {
    if (dirtyEntriesForMatrixTier.length === 0) return;
    if (!isUuidString(selectedMatrixTier?.id)) {
      setTierFeedback({
        type: 'error',
        message:
          'Cần chạy script db_creat/upgrade_schema_08.sql trên Supabase để lưu giá cố định theo từng sản phẩm.',
      });
      return;
    }

    setIsSavingMatrix(true);
    setTierFeedback(null);
    try {
      const res = await upsertProductTierPrices(dirtyEntriesForMatrixTier);
      if (res.errorMessage) {
        setTierFeedback({ type: 'error', message: res.errorMessage });
        return;
      }
      setDirtyTierPrices((prev) => {
        const next = { ...prev };
        for (const entry of dirtyEntriesForMatrixTier) {
          delete next[`${entry.productId}::${entry.priceTierId}`];
        }
        return next;
      });
      setTierFeedback({
        type: 'success',
        message: `Đã lưu ${res.savedCount} giá cố định${res.deletedCount > 0 ? ` và xóa ${res.deletedCount} giá ghi đè` : ''} cho bảng giá "${selectedMatrixTier?.name}".`,
      });
      await onRefreshPriceTiers();
    } finally {
      setIsSavingMatrix(false);
    }
  };

  if (!activeTab) return null;

  return (
    <div id="wholesale-export-management" className="space-y-5">
      {/* Header & Sub-navigation */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Xuất bán buôn &amp; Bảng giá sỉ
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            Lên phiếu xuất sỉ dạng bảng cho doanh nghiệp, khách sỉ, đại lý cấp 1/2. Hệ thống tự động trừ tồn kho theo hệ số quy đổi.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="tablist"
            aria-label="Chế độ xuất bán buôn"
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subMode === 'export'}
              onClick={() => setSubMode('export')}
              className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors cursor-pointer ${
                subMode === 'export'
                  ? 'bg-blue-700 text-white shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <Truck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Lập phiếu xuất sỉ ({tabsState.tabs.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subMode === 'history'}
              onClick={() => setSubMode('history')}
              className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors cursor-pointer ${
                subMode === 'history'
                  ? 'bg-blue-700 text-white shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Danh sách phiếu xuất ({wholesaleOrders.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subMode === 'tiers'}
              onClick={() => setSubMode('tiers')}
              className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors cursor-pointer ${
                subMode === 'tiers'
                  ? 'bg-blue-700 text-white shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <Tag className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Bảng giá &amp; Giá theo SP ({effectiveTiers.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setSubMode('export');
              handleAddTab();
            }}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>+ Xuất sỉ mới</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void onRefreshPriceTiers();
              void onRefreshProducts();
              onRefreshOrders?.();
            }}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-60"
          >
            <RefreshCw
              className={`w-4 h-4 shrink-0 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Làm mới</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className="px-4 py-3 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg"
        >
          {notice}
        </div>
      )}

      {subMode === 'export' ? (
        <div className="space-y-4">
          {/* Multi-tab bar */}
          <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-slate-200">
            {tabsState.tabs.map((tab, idx) => {
              const isSelected = tab.id === activeTab.id;
              return (
                <div
                  key={tab.id}
                  className={`inline-flex items-center gap-1 rounded-lg border text-xs font-semibold transition-colors ${
                    isSelected
                      ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setTabsState((prev) => ({ ...prev, activeTabId: tab.id }))
                    }
                    className="px-3 py-2 cursor-pointer flex items-center gap-1.5"
                  >
                    <span>
                      {tab.customerName.trim()
                        ? tab.customerName.trim()
                        : `Phiếu sỉ ${idx + 1}`}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                        isSelected
                          ? 'bg-blue-800 text-blue-100'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {tab.items.length} SP
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCloseTab(tab.id)}
                    aria-label={`Đóng ${tab.label}`}
                    className={`pr-2 py-2 cursor-pointer ${
                      isSelected
                        ? 'text-blue-100 hover:text-white'
                        : 'text-slate-400 hover:text-slate-700'
                    }`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}

            <button
              type="button"
              onClick={handleAddTab}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Thêm phiếu sỉ</span>
            </button>
          </div>

          {feedback && (
            <div
              role={feedback.type === 'error' ? 'alert' : 'status'}
              className={`px-4 py-3 text-sm rounded-lg border flex items-center justify-between gap-3 ${
                feedback.type === 'error'
                  ? 'bg-rose-50 text-rose-900 border-rose-200'
                  : feedback.type === 'success'
                    ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                    : 'bg-blue-50 text-blue-900 border-blue-200'
              }`}
            >
              <span>{feedback.message}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                aria-label="Đóng thông báo"
                className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Header Metadata: Customer + Price Tier + Order info */}
          <div className="p-4 bg-white border border-slate-200 rounded-xl shadow-xs space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {/* Customer quick picker */}
              <div className="relative lg:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Chọn khách sỉ / Doanh nghiệp / Đại lý
                </label>
                {selectedCustomer ? (
                  <div className="flex items-center justify-between gap-2 min-h-[40px] px-3 py-1.5 bg-blue-50 border border-blue-200 rounded-lg text-xs">
                    <div className="min-w-0">
                      {onViewCustomerOrderHistory ? (
                        <button
                          type="button"
                          onClick={() =>
                            onViewCustomerOrderHistory({
                              customerId: selectedCustomer.id,
                              name: selectedCustomer.fullName,
                              phone: selectedCustomer.phone,
                            })
                          }
                          title="Xem lịch sử mua hàng của khách hàng này"
                          className="font-semibold text-blue-800 hover:text-blue-900 hover:underline cursor-pointer"
                        >
                          {selectedCustomer.fullName || selectedCustomer.phone}
                        </button>
                      ) : (
                        <span className="font-semibold text-slate-900">
                          {selectedCustomer.fullName || selectedCustomer.phone}
                        </span>
                      )}
                      <span className="ml-2 font-mono text-slate-600">
                        {selectedCustomer.phone}
                      </span>
                      {selectedCustomer.customerGroup && (
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-white text-slate-700 border border-slate-200">
                          {selectedCustomer.customerGroup}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleClearSelectedCustomer}
                      className="text-xs font-semibold text-blue-700 hover:text-blue-900 shrink-0 cursor-pointer"
                    >
                      Đổi khách
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <Search
                      className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={customerSearchQuery}
                      onFocus={() => setIsCustomerDropdownOpen(true)}
                      onBlur={() =>
                        window.setTimeout(() => setIsCustomerDropdownOpen(false), 180)
                      }
                      onChange={(e) => {
                        setCustomerSearchQuery(e.target.value);
                        setIsCustomerDropdownOpen(true);
                      }}
                      placeholder="Tìm theo tên, SĐT, nhóm khách..."
                      className="w-full min-h-[40px] pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                    />
                    {isCustomerDropdownOpen && matchingCustomers.length > 0 && (
                      <div className="absolute z-30 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg divide-y divide-slate-100">
                        {matchingCustomers.map((c) => {
                          const cDebt = customerDebtMap.get(c.id)?.debtAmount ?? 0;
                          const cTier = c.defaultPriceTierId
                            ? effectiveTiers.find((t) => t.id === c.defaultPriceTierId)
                            : undefined;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onMouseDown={() => handleSelectCustomer(c)}
                              className="w-full px-3 py-2 text-left hover:bg-blue-50 flex items-center justify-between gap-2 text-xs cursor-pointer"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 truncate">
                                  {c.fullName || 'Khách chưa đặt tên'}
                                </p>
                                <p className="text-slate-500 font-mono">
                                  {c.phone}
                                  {c.customerGroup ? ` · ${c.customerGroup}` : ''}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                {cTier && (
                                  <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                                    {cTier.name}
                                  </span>
                                )}
                                {cDebt > 0 && (
                                  <p className="text-[11px] font-semibold text-rose-700 tabular-nums">
                                    Nợ: {formatVnd(cDebt)}
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {selectedCustomer && selectedCustomerDebt && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                    <span
                      className={`font-semibold tabular-nums ${
                        selectedCustomerDebt.debtAmount > 0
                          ? 'text-rose-700'
                          : 'text-slate-600'
                      }`}
                    >
                      Công nợ hiện tại: {formatVnd(selectedCustomerDebt.debtAmount)}
                    </span>
                  </div>
                )}
              </div>

              {/* Price Tier Selector */}
              <div>
                <label
                  htmlFor="wholesale-price-tier"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Bảng giá áp dụng
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    id="wholesale-price-tier"
                    value={activeTier?.id ?? ''}
                    onChange={(e) => handlePriceTierChange(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-1.5 text-sm font-medium bg-white border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700 cursor-pointer"
                  >
                    {selectableTiers.map((tier) => (
                      <option key={tier.id} value={tier.id}>
                        {tier.name}
                        {tier.discountPercent > 0
                          ? ` (-${formatVnNumber(tier.discountPercent, { maximumFractionDigits: 2 })}%)`
                          : ''}
                      </option>
                    ))}
                  </select>
                  {activeTab.items.length > 0 && (
                    <button
                      type="button"
                      onClick={handleReapplyActiveTierToItems}
                      title="Tính lại đơn giá toàn bộ dòng theo bảng giá đang chọn"
                      className="min-h-[40px] px-2.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      Áp giá
                    </button>
                  )}
                </div>
                <label className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoRecalcOnTierChange}
                    onChange={(e) => setAutoRecalcOnTierChange(e.target.checked)}
                    className="w-3.5 h-3.5 rounded text-blue-700"
                  />
                  <span>Tự cập nhật giá dòng khi đổi bảng giá</span>
                </label>
              </div>

              {/* Order code */}
              <div>
                <label
                  htmlFor="wholesale-order-code"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Mã phiếu xuất sỉ
                </label>
                <input
                  id="wholesale-order-code"
                  type="text"
                  value={activeTab.orderCode}
                  placeholder="S6C140830"
                  onChange={(e) => {
                    const nextCode = e.target.value;
                    setIsOrderCodeManualByTab((prev) => ({
                      ...prev,
                      [activeTab.id]: true,
                    }));
                    updateActiveTab((tab) => ({ ...tab, orderCode: nextCode }));
                  }}
                  className="w-full min-h-[40px] px-3 py-1.5 text-sm font-mono font-semibold bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tên khách / Đơn vị
                </label>
                <input
                  type="text"
                  value={activeTab.customerName}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    updateActiveTab((tab) => ({
                      ...tab,
                      customerName: nextName,
                      orderCode: isOrderCodeManualByTab[tab.id]
                        ? tab.orderCode
                        : syncWholesaleTabOrderCodeWithCustomer(
                            tab.orderCode,
                            nextName,
                          ),
                    }));
                  }}
                  placeholder="Tên công ty / cửa hàng / khách sỉ"
                  className="w-full min-h-[38px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Số điện thoại
                </label>
                <input
                  type="tel"
                  value={activeTab.phone}
                  onChange={(e) =>
                    updateActiveTab((tab) => ({ ...tab, phone: e.target.value }))
                  }
                  placeholder="09..."
                  className="w-full min-h-[38px] px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Giao nhận &amp; Thanh toán
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={activeTab.deliveryMethod}
                    onChange={(e) =>
                      updateActiveTab((tab) => ({
                        ...tab,
                        deliveryMethod: e.target.value as 'delivery' | 'pickup',
                      }))
                    }
                    className="min-h-[38px] px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="delivery">Giao tận nơi</option>
                    <option value="pickup">Nhận tại kho</option>
                  </select>
                  <select
                    value={activeTab.paymentMethod}
                    onChange={(e) =>
                      updateActiveTab((tab) => ({
                        ...tab,
                        paymentMethod: e.target.value as 'transfer' | 'cod',
                      }))
                    }
                    className="min-h-[38px] px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="transfer">Chuyển khoản</option>
                    <option value="cod">Tiền mặt / COD</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Địa chỉ giao hàng
                </label>
                <input
                  type="text"
                  value={activeTab.address}
                  onChange={(e) =>
                    updateActiveTab((tab) => ({ ...tab, address: e.target.value }))
                  }
                  placeholder="Địa chỉ nhận hàng..."
                  className="w-full min-h-[38px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Ghi chú phiếu xuất
                </label>
                <input
                  type="text"
                  value={activeTab.note}
                  onChange={(e) =>
                    updateActiveTab((tab) => ({ ...tab, note: e.target.value }))
                  }
                  placeholder="VD: Giao xe tải sáng..."
                  className="w-full min-h-[38px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          {/* Product Search & Quick Add Bar */}
          <div className="relative">
            <label htmlFor="wholesale-product-search" className="sr-only">
              Quét mã vạch hoặc tìm sản phẩm theo tên / SKU
            </label>
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              id="wholesale-product-search"
              type="text"
              value={productQuery}
              onFocus={() => setIsProductDropdownOpen(true)}
              onBlur={() =>
                window.setTimeout(() => setIsProductDropdownOpen(false), 180)
              }
              onKeyDown={handleProductSearchKeyDown}
              onChange={(e) => {
                setProductQuery(e.target.value);
                setIsProductDropdownOpen(true);
              }}
              placeholder="Quét mã vạch, nhập mã SKU hoặc tên sản phẩm rồi bấm Enter để thêm nhanh vào bảng..."
              className="w-full min-h-[46px] pl-10 pr-4 py-2 text-sm bg-white border-2 border-blue-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-700 shadow-xs"
            />

            {isProductDropdownOpen && matchingProducts.length > 0 && (
              <div className="absolute z-30 left-0 right-0 mt-1 max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl divide-y divide-slate-100">
                {matchingProducts.map((p) => {
                  const resolved = resolveTierBaseUnitPrice(
                    p,
                    activeTier,
                    tierPriceMap,
                  );
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onMouseDown={() => handleAddProductToDraft(p)}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-blue-50 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {p.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          <span className="font-mono">{p.sku}</span> · ĐV gốc:{' '}
                          {p.baseUnit || p.unit} · Tồn:{' '}
                          <strong
                            className={
                              p.stock <= 0 ? 'text-rose-700' : 'text-slate-700'
                            }
                          >
                            {formatVnNumber(p.stock, { maximumFractionDigits: 2 })}
                          </strong>
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-bold text-blue-700 tabular-nums">
                          {formatVnd(resolved.unitPrice)}
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          {resolved.source === 'custom'
                            ? 'Giá riêng bảng giá'
                            : resolved.source === 'discount'
                              ? `Giảm ${formatVnNumber(activeTier?.discountPercent ?? 0, { maximumFractionDigits: 2 })}% (lẻ ${formatVnd(p.price)})`
                              : 'Giá bán lẻ'}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Dense Wholesale Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            {activeTab.items.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <p className="font-display text-base font-semibold text-slate-900">
                  Phiếu xuất sỉ chưa có mặt hàng nào
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Tìm kiếm sản phẩm hoặc quét mã vạch ở ô phía trên để thêm nhanh vào bảng xuất sỉ.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table
                  data-testid="wholesale-items-table"
                  className="w-full min-w-[980px] text-left border-collapse"
                >
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-3 text-center w-10">#</th>
                      <th className="py-3 px-3">SKU / Sản phẩm</th>
                      <th className="py-3 px-3 w-36">Đơn vị xuất</th>
                      <th className="py-3 px-3 text-right w-28">Tồn kho</th>
                      <th className="py-3 px-3 text-right w-24">SL xuất</th>
                      <th className="py-3 px-3 text-right w-32">Đơn giá sỉ</th>
                      <th className="py-3 px-3 text-right w-20">CK %</th>
                      <th className="py-3 px-3 text-right w-28">CK đ/ĐV</th>
                      <th className="py-3 px-3 text-right w-32">Thành tiền</th>
                      <th className="py-3 px-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs sm:text-sm">
                    {activeTab.items.map((item, idx) => {
                      const product = productsById.get(item.productId);
                      const packOptions = product
                        ? getEffectivePurchasePackOptions(product)
                        : [{ label: item.unitLabel, factor: item.conversionFactor }];
                      const baseQtyRequired = Number(
                        (item.quantity * item.conversionFactor).toFixed(2),
                      );
                      const stockAvailable = product?.stock ?? 0;
                      const exceedsStock =
                        product !== undefined && baseQtyRequired > stockAvailable;
                      const lineTotal = computeWholesaleLineTotal({
                        quantity: item.quantity,
                        unitPrice: item.unitPrice,
                        discountAmount: item.discountAmount,
                      });

                      return (
                        <tr key={item.id} className="hover:bg-slate-50/60 align-middle">
                          <td className="py-2.5 px-3 text-center text-xs text-slate-500 tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-3">
                            <p className="font-semibold text-slate-900 leading-snug">
                              {item.name}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                              <span className="font-mono">{item.sku}</span>
                              {product && product.variants.length > 1 ? (
                                <select
                                  value={item.variant}
                                  onChange={(e) =>
                                    updateLineItem(item.id, (prev) => ({
                                      ...prev,
                                      variant: e.target.value,
                                    }))
                                  }
                                  className="px-1.5 py-0.5 bg-slate-100 border border-slate-200 rounded text-[11px] text-slate-700"
                                >
                                  {product.variants.map((v) => (
                                    <option key={v} value={v}>
                                      {v}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                item.variant &&
                                item.variant !== 'Tiêu chuẩn' && (
                                  <span>· {item.variant}</span>
                                )
                              )}
                            </div>
                          </td>

                          <td className="py-2.5 px-3">
                            <select
                              aria-label={`Đơn vị xuất ${item.name}`}
                              value={item.unitLabel}
                              onChange={(e) =>
                                handleLineUnitChange(item, e.target.value)
                              }
                              className="w-full min-h-[34px] px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                            >
                              {packOptions.map((opt) => {
                                const optPrice = product
                                  ? resolveWholesalePackUnitPrice(
                                      product,
                                      activeTier,
                                      opt,
                                      tierPriceMap,
                                    )
                                  : item.unitPrice;
                                return (
                                  <option key={opt.label} value={opt.label}>
                                    {opt.label}
                                    {opt.factor !== 1
                                      ? ` (x${formatVnNumber(opt.factor, { maximumFractionDigits: 2 })})`
                                      : ''}
                                    {` · ${formatVnd(optPrice)}`}
                                  </option>
                                );
                              })}
                            </select>
                          </td>

                          <td className="py-2.5 px-3 text-right tabular-nums">
                            {product ? (
                              <div>
                                <span
                                  className={`font-semibold ${
                                    exceedsStock ? 'text-rose-700' : 'text-slate-700'
                                  }`}
                                >
                                  {formatVnNumber(stockAvailable, {
                                    maximumFractionDigits: 2,
                                  })}
                                </span>
                                <p className="text-[10px] text-slate-500">
                                  Xuất:{' '}
                                  {formatVnNumber(baseQtyRequired, {
                                    maximumFractionDigits: 2,
                                  })}{' '}
                                  {product.baseUnit || product.unit}
                                </p>
                                {exceedsStock && (
                                  <span className="inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                    Vượt tồn
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>

                          <td className="py-2.5 px-3">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Số lượng ${item.name}`}
                              value={lineQtyDraftMap[item.id] ?? String(item.quantity)}
                              onChange={(e) => {
                                const sanitized = sanitizeDecimalDraftInput(
                                  e.target.value,
                                  { maxDecimals: 2 },
                                );
                                setLineQtyDraftMap((prev) => ({
                                  ...prev,
                                  [item.id]: sanitized,
                                }));
                                const parsed = Number(sanitized);
                                if (
                                  sanitized !== '' &&
                                  Number.isFinite(parsed) &&
                                  parsed > 0
                                ) {
                                  updateLineItem(item.id, (prev) => ({
                                    ...prev,
                                    quantity: parsed,
                                  }));
                                }
                              }}
                              onBlur={() => {
                                const raw = lineQtyDraftMap[item.id];
                                if (raw !== undefined) {
                                  const parsed = Number(raw);
                                  if (!Number.isFinite(parsed) || parsed < 0.01) {
                                    updateLineItem(item.id, (prev) => ({
                                      ...prev,
                                      quantity: Math.max(0.01, prev.quantity || 1),
                                    }));
                                  }
                                  setLineQtyDraftMap((prev) => {
                                    const next = { ...prev };
                                    delete next[item.id];
                                    return next;
                                  });
                                }
                              }}
                              className="w-full min-h-[34px] px-2 py-1 text-right font-mono font-semibold border border-slate-300 rounded-md"
                            />
                          </td>

                          <td className="py-2.5 px-3">
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label={`Đơn giá ${item.name}`}
                              value={item.unitPrice === 0 ? '' : String(item.unitPrice)}
                              placeholder="0"
                              onChange={(e) => {
                                const cleanStr = sanitizeIntegerVndInput(e.target.value);
                                const price = cleanStr === '' ? 0 : Number(cleanStr);
                                updateLineItem(item.id, (prev) => {
                                  const discAmt =
                                    prev.discountPercent > 0
                                      ? Math.round((price * prev.discountPercent) / 100)
                                      : Math.min(price, prev.discountAmount);
                                  return {
                                    ...prev,
                                    unitPrice: price,
                                    discountAmount: discAmt,
                                  };
                                });
                              }}
                              className="w-full min-h-[34px] px-2 py-1 text-right font-mono border border-slate-300 rounded-md"
                            />
                          </td>

                          <td className="py-2.5 px-3">
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Chiết khấu % ${item.name}`}
                              value={
                                lineDiscountPctDraftMap[item.id] ??
                                (item.discountPercent === 0
                                  ? ''
                                  : String(item.discountPercent))
                              }
                              placeholder="0"
                              onChange={(e) => {
                                const sanitized = sanitizePercentDraftInput(
                                  e.target.value,
                                );
                                setLineDiscountPctDraftMap((prev) => ({
                                  ...prev,
                                  [item.id]: sanitized,
                                }));
                                const pct =
                                  sanitized === ''
                                    ? 0
                                    : parseClampedPercent(sanitized);
                                updateLineItem(item.id, (prev) => ({
                                  ...prev,
                                  discountPercent: pct,
                                  discountAmount: Math.round(
                                    (prev.unitPrice * pct) / 100,
                                  ),
                                }));
                              }}
                              onBlur={() => {
                                setLineDiscountPctDraftMap((prev) => {
                                  if (prev[item.id] === undefined) return prev;
                                  const next = { ...prev };
                                  delete next[item.id];
                                  return next;
                                });
                              }}
                              className="w-full min-h-[34px] px-2 py-1 text-right font-mono border border-slate-300 rounded-md"
                            />
                          </td>

                          <td className="py-2.5 px-3">
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label={`Chiết khấu tiền ${item.name}`}
                              value={
                                item.discountAmount === 0
                                  ? ''
                                  : String(item.discountAmount)
                              }
                              placeholder="0"
                              onChange={(e) => {
                                setLineDiscountPctDraftMap((prev) => {
                                  if (prev[item.id] === undefined) return prev;
                                  const next = { ...prev };
                                  delete next[item.id];
                                  return next;
                                });
                                const cleanStr = sanitizeIntegerVndInput(e.target.value);
                                const rawAmt = cleanStr === '' ? 0 : Number(cleanStr);
                                updateLineItem(item.id, (prev) => {
                                  const discAmt = Math.min(prev.unitPrice, rawAmt);
                                  const pct =
                                    prev.unitPrice > 0
                                      ? Math.round(
                                          ((discAmt / prev.unitPrice) * 100) *
                                            100 *
                                            (1 + Number.EPSILON),
                                        ) / 100
                                      : 0;
                                  return {
                                    ...prev,
                                    discountAmount: discAmt,
                                    discountPercent: pct,
                                  };
                                });
                              }}
                              className="w-full min-h-[34px] px-2 py-1 text-right font-mono border border-slate-300 rounded-md"
                            />
                          </td>

                          <td className="py-2.5 px-3 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            {formatVnd(lineTotal)}
                          </td>

                          <td className="py-2.5 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveLineItem(item.id)}
                              aria-label={`Xóa ${item.name}`}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Bottom Summary, Discount, Extra Fees, Payment & Submit */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Left: Order Discount + Extra Fees */}
            <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-4">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 mb-2">
                  Chiết khấu thêm trên toàn phiếu
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Giảm theo %
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={
                        orderDiscountPctDraftMap[activeTab.id] ??
                        (activeTab.discountPercent === 0
                          ? ''
                          : String(activeTab.discountPercent))
                      }
                      placeholder="0"
                      onChange={(e) =>
                        handleOrderDiscountPercentChange(e.target.value)
                      }
                      onBlur={() =>
                        setOrderDiscountPctDraftMap((prev) => ({
                          ...prev,
                          [activeTab.id]: null,
                        }))
                      }
                      className="w-full min-h-[38px] px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Giảm trực tiếp (đ)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={
                        activeTab.discountAmount === 0
                          ? ''
                          : String(activeTab.discountAmount)
                      }
                      placeholder="0"
                      onChange={(e) =>
                        handleOrderDiscountAmountChange(e.target.value)
                      }
                      className="w-full min-h-[38px] px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                    Phụ phí vận chuyển / bốc xếp
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {EXTRA_FEE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleAddPresetFee(preset)}
                        className="px-2 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded border border-slate-200 cursor-pointer"
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {activeTab.extraFees.map((fee, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={fee.label}
                      onChange={(e) =>
                        handleUpdateFee(idx, { label: e.target.value })
                      }
                      placeholder="Tên phụ phí"
                      className="flex-1 min-h-[34px] px-2.5 py-1 text-xs border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      value={fee.amount === 0 ? '' : String(fee.amount)}
                      placeholder="0"
                      onChange={(e) => {
                        const cleanStr = sanitizeIntegerVndInput(e.target.value);
                        handleUpdateFee(idx, {
                          amount: cleanStr === '' ? 0 : Number(cleanStr),
                        });
                      }}
                      className="w-28 min-h-[34px] px-2.5 py-1 text-xs text-right font-mono border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveFee(idx)}
                      aria-label="Xóa phụ phí"
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newFeeLabel}
                    onChange={(e) => setNewFeeLabel(e.target.value)}
                    placeholder="Thêm phụ phí khác..."
                    className="flex-1 min-h-[34px] px-2.5 py-1 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    value={newFeeAmount}
                    onChange={(e) =>
                      setNewFeeAmount(sanitizeIntegerVndInput(e.target.value))
                    }
                    placeholder="Số tiền"
                    className="w-28 min-h-[34px] px-2.5 py-1 text-xs text-right font-mono border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={handleAddCustomFee}
                    className="min-h-[34px] px-3 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
                  >
                    Thêm
                  </button>
                </div>
              </div>
            </div>

            {/* Right: Totals, Profit Margin, Paid Amount & Submit */}
            <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3">
              <div className="space-y-1.5 text-sm">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Tổng SL quy đổi (đơn vị gốc)</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {totals.totalBaseUnits}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <span>Tiền hàng trước CK dòng</span>
                  <span className="font-mono tabular-nums">
                    {formatVnd(totals.grossSubtotal)}
                  </span>
                </div>
                {totals.lineDiscountTotal > 0 && (
                  <div className="flex items-center justify-between text-emerald-700">
                    <span>Chiết khấu dòng</span>
                    <span className="font-mono tabular-nums">
                      -{formatVnd(totals.lineDiscountTotal)}
                    </span>
                  </div>
                )}
                {totals.orderDiscountAmount > 0 && (
                  <div className="flex items-center justify-between text-emerald-700">
                    <span>Giảm thêm toàn đơn</span>
                    <span className="font-mono tabular-nums">
                      -{formatVnd(totals.orderDiscountAmount)}
                    </span>
                  </div>
                )}
                {totals.extraFeeTotal > 0 && (
                  <div className="flex items-center justify-between text-amber-700">
                    <span>Phụ phí</span>
                    <span className="font-mono tabular-nums">
                      +{formatVnd(totals.extraFeeTotal)}
                    </span>
                  </div>
                )}
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                  <span className="font-display text-base font-bold text-slate-900">
                    TỔNG THANH TOÁN
                  </span>
                  <span className="font-display text-xl font-bold text-blue-700 tabular-nums">
                    {formatVnd(totals.total)}
                  </span>
                </div>
              </div>

              {/* Margin preview for manager/admin */}
              <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600">
                  Giá vốn ước tính:{' '}
                  <strong className="text-slate-900 tabular-nums">
                    {formatVnd(totals.estimatedCost)}
                  </strong>
                </span>
                <span
                  className={`font-semibold tabular-nums ${
                    totals.estimatedProfit >= 0
                      ? 'text-emerald-700'
                      : 'text-rose-700'
                  }`}
                >
                  Lãi gộp dự kiến: {formatVnd(totals.estimatedProfit)}
                </span>
              </div>

              {/* Payment input */}
              <div className="p-3 bg-blue-50/50 border border-blue-200 rounded-lg space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="wholesale-paid-amount"
                    className="text-xs font-semibold text-slate-800"
                  >
                    Khách thanh toán ngay (đ)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        updateActiveTab((tab) => ({
                          ...tab,
                          paidAmount: totals.total,
                        }))
                      }
                      className="px-2 py-0.5 text-[11px] font-semibold bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 rounded cursor-pointer"
                    >
                      Thanh toán đủ
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateActiveTab((tab) => ({ ...tab, paidAmount: 0 }))
                      }
                      className="px-2 py-0.5 text-[11px] font-semibold bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 rounded cursor-pointer"
                    >
                      Ghi nợ (0đ)
                    </button>
                  </div>
                </div>
                <input
                  id="wholesale-paid-amount"
                  type="text"
                  inputMode="numeric"
                  value={
                    activeTab.paidAmount === null || activeTab.paidAmount === undefined
                      ? ''
                      : String(activeTab.paidAmount)
                  }
                  onChange={(e) => {
                    const val = sanitizeIntegerVndInput(e.target.value);
                    updateActiveTab((tab) => ({
                      ...tab,
                      paidAmount: val === '' ? null : Number(val),
                    }));
                  }}
                  placeholder={`Mặc định thanh toán đủ (${formatVnd(totals.total)}) khi hoàn tất`}
                  className="w-full min-h-[38px] px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                />
                {remainingDebtOnOrder > 0 && (
                  <p className="text-xs font-semibold text-rose-700 tabular-nums">
                    Còn ghi nợ vào công nợ khách: {formatVnd(remainingDebtOnOrder)}
                  </p>
                )}
              </div>

              {/* Action buttons */}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={activeTab.items.length === 0}
                  onClick={() =>
                    printOrderDocument(
                      buildOrderRecordFromWholesaleTab(
                        activeTab,
                        activeTier?.name ?? 'Bán buôn',
                        { markCompleted: false },
                      ),
                      shopSettings,
                      resolveOrderDocumentMode(false),
                    )
                  }
                  title="Chưa giao hàng: In đơn đặt hàng"
                  className="hidden md:inline-flex items-center gap-1.5 min-h-[42px] px-3 py-2 text-xs sm:text-sm font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>In đơn hàng</span>
                </button>

                <button
                  type="button"
                  disabled={activeTab.items.length === 0}
                  onClick={() =>
                    exportWholesaleDraftToExcel(
                      activeTab,
                      activeTier?.name ?? 'Bán buôn',
                    )
                  }
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Xuất Excel</span>
                </button>

                <button
                  type="button"
                  disabled={isSubmitting || activeTab.items.length === 0}
                  onClick={() => void handleSubmitWholesaleOrder(false)}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 text-xs sm:text-sm font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Lưu phiếu (Chờ giao)</span>
                </button>

                <button
                  type="button"
                  disabled={isSubmitting || activeTab.items.length === 0}
                  onClick={() => void handleSubmitWholesaleOrder(true)}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <PackageCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {isSubmitting ? 'Đang lưu...' : 'Xuất kho & Hoàn tất'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : subMode === 'history' ? (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full sm:w-96">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="Tìm mã phiếu xuất, tên khách, SĐT, mặt hàng..."
                className="w-full min-h-[42px] pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label
                htmlFor="wholesale-history-status"
                className="text-xs font-medium text-slate-600"
              >
                Trạng thái:
              </label>
              <select
                id="wholesale-history-status"
                value={historyStatusFilter}
                onChange={(e) =>
                  setHistoryStatusFilter(e.target.value as LifecycleFilter)
                }
                className="min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 cursor-pointer"
              >
                <option value="all">Tất cả ({wholesaleOrders.length})</option>
                <option value="pending">Chờ xác nhận</option>
                <option value="confirmed">Đã xác nhận</option>
                <option value="shipping">Đang giao</option>
                <option value="completed">Hoàn tất / Đã xuất</option>
                <option value="cancelled">Đã hủy</option>
              </select>
            </div>
          </div>

          {(historyFeedback || selectedWholesaleOrders.length > 0) && (
            <div className="p-3.5 bg-blue-50/80 border border-blue-200 rounded-xl space-y-2.5">
              {historyFeedback && (
                <div
                  role="status"
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-blue-950 bg-white border border-blue-200 rounded-lg"
                >
                  <span>{historyFeedback}</span>
                  <button
                    type="button"
                    onClick={() => setHistoryFeedback(null)}
                    aria-label="Đóng thông báo"
                    className="p-0.5 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {selectedWholesaleOrders.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-blue-950">
                    Đã chọn <strong>{selectedWholesaleOrders.length}</strong> phiếu xuất sỉ
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {onBulkUpdateOrders && (
                      <>
                        <button
                          type="button"
                          disabled={isHistoryBulkSubmitting}
                          onClick={() => void handleWholesaleBulkAction('confirm')}
                          className="px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Xác nhận
                        </button>
                        <button
                          type="button"
                          disabled={isHistoryBulkSubmitting}
                          onClick={() => void handleWholesaleBulkAction('deliver')}
                          className="px-2.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Đã giao / Xuất kho
                        </button>
                        <button
                          type="button"
                          disabled={isHistoryBulkSubmitting}
                          onClick={() => void handleWholesaleBulkAction('pay')}
                          className="px-2.5 py-1.5 text-xs font-semibold text-blue-800 bg-white hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Đã thanh toán
                        </button>
                        <button
                          type="button"
                          disabled={isHistoryBulkSubmitting}
                          onClick={() => void handleWholesaleBulkAction('unpay')}
                          className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Chưa thanh toán
                        </button>
                        <button
                          type="button"
                          disabled={isHistoryBulkSubmitting}
                          onClick={() => void handleWholesaleBulkAction('cancel')}
                          className="px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Hủy phiếu
                        </button>
                        <button
                          type="button"
                          disabled={isHistoryBulkSubmitting}
                          onClick={() => void handleWholesaleBulkAction('reopen')}
                          className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Mở lại
                        </button>
                        <button
                          type="button"
                          disabled={isHistoryBulkSubmitting}
                          onClick={() =>
                            setIsBulkHistoryNoteOpen((prev) => !prev)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <Pencil className="w-3 h-3" aria-hidden="true" />
                          <span>Sửa ghi chú</span>
                        </button>
                      </>
                    )}

                    {canDeleteWholesale && onBulkDeleteOrders && (
                      confirmBulkHistoryDelete ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isHistoryBulkSubmitting}
                            onClick={() =>
                              void handleConfirmBulkDeleteWholesale()
                            }
                            className="px-2.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            {isHistoryBulkSubmitting
                              ? 'Đang xóa...'
                              : 'Xác nhận xóa & hoàn tồn kho'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmBulkHistoryDelete(false)}
                            className="px-2 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isHistoryBulkSubmitting}
                          onClick={() => setConfirmBulkHistoryDelete(true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Xóa hàng loạt</span>
                        </button>
                      )
                    )}

                    <button
                      type="button"
                      onClick={() => setSelectedHistoryKeys([])}
                      className="px-2 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Bỏ chọn
                    </button>
                  </div>
                </div>
              )}

              {isBulkHistoryNoteOpen && selectedWholesaleOrders.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-blue-200">
                  <input
                    type="text"
                    value={bulkHistoryNote}
                    onChange={(e) => setBulkHistoryNote(e.target.value)}
                    placeholder="Nhập ghi chú chung cho các phiếu đã chọn..."
                    className="flex-1 min-w-[220px] min-h-[36px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    disabled={isHistoryBulkSubmitting}
                    onClick={() => void handleApplyWholesaleBulkNote()}
                    className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    Áp dụng ghi chú
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            {filteredWholesaleOrders.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <ClipboardList
                  className="w-9 h-9 text-slate-300 mx-auto mb-2.5"
                  aria-hidden="true"
                />
                <p className="font-display text-base font-semibold text-slate-900">
                  Chưa có phiếu xuất bán buôn nào phù hợp
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Chuyển sang tab &quot;Lập phiếu xuất sỉ&quot; hoặc nhấn &quot;+ Xuất sỉ mới&quot; để tạo phiếu mới.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[960px] text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={allWholesaleSelected}
                          onChange={handleToggleAllWholesale}
                          aria-label="Chọn tất cả phiếu xuất bán buôn"
                          className="w-4 h-4 accent-blue-700 cursor-pointer"
                        />
                      </th>
                      <SortableTableHeader
                        columnKey="orderCode"
                        label="Mã phiếu / Bảng giá"
                        sortRules={historySortRules}
                        onToggleSort={(key) =>
                          setHistorySortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="customerName"
                        label="Khách hàng"
                        sortRules={historySortRules}
                        onToggleSort={(key) =>
                          setHistorySortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="itemCount"
                        label="Mặt hàng"
                        sortRules={historySortRules}
                        onToggleSort={(key) =>
                          setHistorySortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="total"
                        label="Tổng tiền / Nợ"
                        align="right"
                        sortRules={historySortRules}
                        onToggleSort={(key) =>
                          setHistorySortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="status"
                        label="Trạng thái"
                        sortRules={historySortRules}
                        onToggleSort={(key) =>
                          setHistorySortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <th className="py-3 px-4 text-right">In phiếu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {sortedWholesaleOrders.map((order) => {
                      const rowKey = getWholesaleKey(order);
                      const isChecked = selectedHistorySet.has(rowKey);
                      const paidAmt = getOrderPaidAmount(order);
                      const debtAmt = getOrderRemainingDebt(order);
                      return (
                        <tr
                          key={rowKey}
                          className={`hover:bg-slate-50/70 align-top ${
                            isChecked ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <td className="py-3.5 px-3 w-10 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleToggleWholesaleRow(rowKey)}
                              aria-label={`Chọn phiếu ${order.orderCode}`}
                              className="w-4 h-4 accent-blue-700 cursor-pointer"
                            />
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <p className="font-mono font-semibold text-slate-900">
                              {order.orderCode}
                            </p>
                            <span className="mt-1 inline-block px-2 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                              {order.priceTierName || 'Giá sỉ'}
                            </span>
                            <p className="mt-1 text-xs text-slate-500 tabular-nums">
                              {order.createdAt || 'Vừa tạo'}
                            </p>
                          </td>
                          <td className="py-3.5 px-4 text-xs">
                            {onViewCustomerOrderHistory ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onViewCustomerOrderHistory({
                                    customerId: order.customerId ?? null,
                                    name: order.customerName,
                                    phone: order.phone,
                                  })
                                }
                                title="Xem lịch sử mua hàng của khách hàng này"
                                className="font-semibold text-blue-800 hover:text-blue-900 hover:underline text-left cursor-pointer"
                              >
                                {order.customerName || 'Khách sỉ'}
                              </button>
                            ) : (
                              <p className="font-semibold text-slate-900">
                                {order.customerName || 'Khách sỉ'}
                              </p>
                            )}
                            {order.phone && (
                              <p className="font-mono text-slate-600 mt-0.5">
                                {order.phone}
                              </p>
                            )}
                            {order.note && (
                              <p className="text-slate-500 italic mt-1">
                                Ghi chú: {order.note}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-700 max-w-[260px]">
                            <ul className="space-y-0.5">
                              {order.items.slice(0, 4).map((it, idx) => (
                                <li
                                  key={`${it.productId}-${idx}`}
                                  className="flex justify-between gap-2"
                                >
                                  <span className="truncate">{it.name}</span>
                                  <span className="font-mono text-slate-500 shrink-0">
                                    x{formatVnNumber(it.quantity, { maximumFractionDigits: 2 })} {it.unit}
                                  </span>
                                </li>
                              ))}
                              {order.items.length > 4 && (
                                <li className="text-[11px] text-slate-400">
                                  +{order.items.length - 4} mặt hàng khác
                                </li>
                              )}
                            </ul>
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap tabular-nums">
                            <p className="font-bold text-slate-900">
                              {formatVnd(order.total)}
                            </p>
                            {order.status !== 'cancelled' && !order.isPaid && (
                              <p className="text-[11px] text-rose-700 mt-0.5">
                                Đã trả {formatVnd(paidAmt)} · Nợ{' '}
                                {formatVnd(debtAmt)}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap text-xs space-y-1">
                            <div className="flex flex-wrap gap-1">
                              {order.status === 'cancelled' ? (
                                <span className="px-2 py-0.5 font-semibold bg-rose-50 text-rose-800 border border-rose-200 rounded">
                                  Đã hủy
                                </span>
                              ) : (
                                <>
                                  <span
                                    className={`px-2 py-0.5 font-semibold rounded border ${
                                      order.isConfirmed
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                    }`}
                                  >
                                    {order.isConfirmed
                                      ? 'Đã xác nhận'
                                      : 'Chưa xác nhận'}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 font-semibold rounded border ${
                                      order.isDelivered
                                        ? 'bg-teal-50 text-teal-800 border-teal-200'
                                        : 'bg-slate-100 text-slate-700 border-slate-300'
                                    }`}
                                  >
                                    {order.isDelivered
                                      ? 'Đã xuất kho'
                                      : 'Chưa xuất'}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 font-semibold rounded border ${
                                      order.isPaid
                                        ? 'bg-blue-50 text-blue-800 border-blue-200'
                                        : 'bg-rose-50 text-rose-800 border-rose-200'
                                    }`}
                                  >
                                    {order.isPaid ? 'Đã TT' : 'Chưa TT'}
                                  </span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap text-right">
                            {(() => {
                              const printMode = resolveOrderDocumentMode(order.isDelivered);
                              return (
                                <button
                                  type="button"
                                  onClick={() =>
                                    printOrderDocument(order, shopSettings, printMode)
                                  }
                                  title={
                                    printMode === 'invoice'
                                      ? 'Đã xuất kho / giao hàng: In hóa đơn bán hàng'
                                      : 'Chưa giao hàng: In đơn đặt hàng'
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded cursor-pointer"
                                >
                                  <Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>In đơn hàng</span>
                                </button>
                              );
                            })()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Mode 3: Price Tiers & Product Tier Prices Matrix */
        <div className="space-y-6">
          {tierFeedback && (
            <div
              role={tierFeedback.type === 'error' ? 'alert' : 'status'}
              className={`px-4 py-3 text-sm rounded-lg border flex items-center justify-between gap-3 ${
                tierFeedback.type === 'error'
                  ? 'bg-rose-50 text-rose-900 border-rose-200'
                  : 'bg-emerald-50 text-emerald-900 border-emerald-200'
              }`}
            >
              <span>{tierFeedback.message}</span>
              <button
                type="button"
                onClick={() => setTierFeedback(null)}
                aria-label="Đóng thông báo"
                className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* List of price tiers */}
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-slate-900">
                  Danh mục bảng giá ({effectiveTiers.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setTierForm(EMPTY_TIER_FORM)}
                  className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                >
                  + Tạo bảng giá mới
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600 bg-slate-50/50">
                      <SortableTableHeader
                        columnKey="name"
                        label="Mã / Tên bảng giá"
                        sortRules={tierSortRules}
                        onToggleSort={(key) =>
                          setTierSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="discountPercent"
                        label="Giảm % mặc định"
                        align="right"
                        sortRules={tierSortRules}
                        onToggleSort={(key) =>
                          setTierSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="isActive"
                        label="Trạng thái"
                        align="center"
                        sortRules={tierSortRules}
                        onToggleSort={(key) =>
                          setTierSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <th className="py-2.5 px-3 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {sortedTiers.map((tier) => (
                      <tr key={tier.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-900">
                              {tier.name}
                            </span>
                            {tier.isDefault && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 rounded">
                                Mặc định
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-mono text-slate-500">
                            {tier.code}
                            {tier.notes ? ` · ${tier.notes}` : ''}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                          {tier.discountPercent > 0
                            ? `-${formatVnNumber(tier.discountPercent, { maximumFractionDigits: 2 })}%`
                            : '0%'}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded border ${
                              tier.isActive
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {tier.isActive ? 'Đang dùng' : 'Tạm tắt'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setTierForm({
                                  id: isUuidString(tier.id) ? tier.id : undefined,
                                  code: tier.code,
                                  name: tier.name,
                                  discountPercent: String(tier.discountPercent),
                                  sortOrder: String(tier.sortOrder),
                                  isDefault: tier.isDefault,
                                  isActive: tier.isActive,
                                  notes: tier.notes,
                                })
                              }
                              className="px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded cursor-pointer"
                            >
                              Sửa
                            </button>
                            {isUuidString(tier.id) && !tier.isDefault && (
                              confirmDeleteTierId === tier.id ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteTier(tier.id)}
                                  className="px-2 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer"
                                >
                                  Xác nhận xóa
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTierId(tier.id)}
                                  aria-label={`Xóa bảng giá ${tier.name}`}
                                  className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Add / Edit Tier Form */}
            <form
              noValidate
              onSubmit={(e) => void handleSaveTier(e)}
              className="p-4 bg-white border border-slate-200 rounded-xl shadow-xs space-y-3"
            >
              <h3 className="font-display text-base font-bold text-slate-900">
                {tierForm.id ? 'Cập nhật bảng giá' : 'Thêm / Đồng bộ bảng giá'}
              </h3>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Mã bảng giá *
                  </label>
                  <input
                    type="text"
                    required
                    value={tierForm.code}
                    onChange={(e) =>
                      setTierForm((prev) => ({ ...prev, code: e.target.value }))
                    }
                    placeholder="VD: agent_3"
                    className="w-full min-h-[38px] px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Thứ tự
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={tierForm.sortOrder}
                    onChange={(e) =>
                      setTierForm((prev) => ({
                        ...prev,
                        sortOrder: e.target.value
                          .replace(/[^\d-]/g, '')
                          .replace(/(?!^)-/g, ''),
                      }))
                    }
                    className="w-full min-h-[38px] px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tên bảng giá *
                </label>
                <input
                  type="text"
                  required
                  value={tierForm.name}
                  onChange={(e) =>
                    setTierForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="VD: Đại lý cấp 3 / Trường học"
                  className="w-full min-h-[38px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Chiết khấu mặc định (%)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={tierForm.discountPercent}
                  onChange={(e) =>
                    setTierForm((prev) => ({
                      ...prev,
                      discountPercent: sanitizePercentDraftInput(e.target.value),
                    }))
                  }
                  placeholder="0"
                  className="w-full min-h-[38px] px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Ghi chú
                </label>
                <input
                  type="text"
                  value={tierForm.notes}
                  onChange={(e) =>
                    setTierForm((prev) => ({ ...prev, notes: e.target.value }))
                  }
                  placeholder="Mô tả đối tượng áp dụng..."
                  className="w-full min-h-[38px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tierForm.isActive}
                    onChange={(e) =>
                      setTierForm((prev) => ({
                        ...prev,
                        isActive: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded text-blue-700"
                  />
                  <span>Đang sử dụng</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tierForm.isDefault}
                    onChange={(e) =>
                      setTierForm((prev) => ({
                        ...prev,
                        isDefault: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded text-blue-700"
                  />
                  <span>Bảng giá mặc định</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                {tierForm.id && (
                  <button
                    type="button"
                    onClick={() => setTierForm(EMPTY_TIER_FORM)}
                    className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    Hủy sửa
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isSavingTier}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>{isSavingTier ? 'Đang lưu...' : 'Lưu bảng giá'}</span>
                </button>
              </div>
            </form>
          </div>

          {/* Product-specific price matrix */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Thiết lập giá cố định theo từng Sản phẩm
                </h3>
                <p className="text-xs text-slate-600">
                  Để trống ô giá cố định nếu muốn tự động tính theo % chiết khấu của bảng giá đang chọn.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={selectedMatrixTier?.id ?? ''}
                  onChange={(e) => setMatrixTierId(e.target.value)}
                  className="min-h-[38px] px-3 py-1.5 text-sm font-medium bg-white border border-slate-300 rounded-lg"
                >
                  {effectiveTiers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} (-{formatVnNumber(t.discountPercent, { maximumFractionDigits: 2 })}%)
                    </option>
                  ))}
                </select>

                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={matrixQuery}
                    onChange={(e) => setMatrixQuery(e.target.value)}
                    placeholder="Lọc sản phẩm / SKU..."
                    className="min-h-[38px] pl-8 pr-3 py-1.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>

                {dirtyEntriesForMatrixTier.length > 0 && (
                  <button
                    type="button"
                    disabled={isSavingMatrix}
                    onClick={() => void handleSaveMatrixTierPrices()}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 text-xs sm:text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {isSavingMatrix
                        ? 'Đang lưu...'
                        : `Lưu ${formatVnNumber(dirtyEntriesForMatrixTier.length, { maximumFractionDigits: 0 })} giá thay đổi`}
                    </span>
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
              <table className="w-full min-w-[760px] text-left border-collapse text-xs sm:text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <SortableTableHeader
                      columnKey="sku"
                      label="SKU"
                      sortRules={matrixSortRules}
                      onToggleSort={(key) =>
                        setMatrixSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="name"
                      label="Tên sản phẩm"
                      sortRules={matrixSortRules}
                      onToggleSort={(key) =>
                        setMatrixSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="costPrice"
                      label="Giá vốn"
                      align="right"
                      sortRules={matrixSortRules}
                      onToggleSort={(key) =>
                        setMatrixSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="price"
                      label="Giá bán lẻ"
                      align="right"
                      sortRules={matrixSortRules}
                      onToggleSort={(key) =>
                        setMatrixSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="discountedPrice"
                      label={`Giá theo % (-${formatVnNumber(selectedMatrixTier?.discountPercent ?? 0, { maximumFractionDigits: 2 })}%)`}
                      align="right"
                      sortRules={matrixSortRules}
                      onToggleSort={(key) =>
                        setMatrixSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="fixedPrice"
                      label="Giá cố định (đ / ĐV gốc)"
                      align="right"
                      className="w-44"
                      sortRules={matrixSortRules}
                      onToggleSort={(key) =>
                        setMatrixSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {sortedMatrixProducts.map((p) => {
                    const tierId = selectedMatrixTier?.id ?? '';
                    const key = `${p.id}::${tierId}`;
                    const storedPrice = tierPriceMap.get(key);
                    const hasDirty = Object.prototype.hasOwnProperty.call(
                      dirtyTierPrices,
                      key,
                    );
                    const inputVal = hasDirty
                      ? dirtyTierPrices[key]
                      : storedPrice !== undefined
                        ? String(storedPrice)
                        : '';
                    const fallbackDiscounted = Math.max(
                      0,
                      Math.round(
                        p.price *
                          (1 -
                            parseClampedPercent(
                              selectedMatrixTier?.discountPercent,
                            ) /
                              100),
                      ),
                    );

                    return (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-mono text-xs text-slate-600">
                          {p.sku}
                        </td>
                        <td className="py-2 px-3 font-medium text-slate-900">
                          {p.name}{' '}
                          <span className="text-xs text-slate-500">
                            ({p.baseUnit || p.unit})
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                          {p.costPrice ? formatVnd(p.costPrice) : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                          {formatVnd(p.price)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-xs text-indigo-700 tabular-nums">
                          {formatVnd(fallbackDiscounted)}
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={inputVal}
                            onChange={(e) =>
                              setDirtyTierPrices((prev) => ({
                                ...prev,
                                [key]: sanitizeIntegerVndInput(e.target.value),
                              }))
                            }
                            placeholder={String(fallbackDiscounted)}
                            className={`w-full min-h-[34px] px-2.5 py-1 text-right font-mono text-xs border rounded-md ${
                              hasDirty
                                ? 'border-emerald-500 bg-emerald-50/40'
                                : 'border-slate-300 bg-white'
                            }`}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
