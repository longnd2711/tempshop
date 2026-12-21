import { Fragment, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Download,
  FileSpreadsheet,
  GripVertical,
  PackagePlus,
  Pencil,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  bulkDeletePurchaseOrdersAutoStock,
  bulkSettlePurchaseOrdersPaid,
  bulkUpdatePurchaseOrdersNote,
  createCashVoucherInSupabase,
  createPurchaseOrderInSupabase,
  deleteAdminSupplier,
  updateProductStockBounds,
  updatePurchaseOrderInSupabase,
  upsertAdminSupplier,
  type CreatePurchaseOrderInput,
} from '../lib/supabaseAdmin';
import { isValidUuid } from '../lib/supabaseOrders';
import type {
  CashVoucherRecord,
  CategoryNode,
  ExtraFeeItem,
  Product,
  PurchaseNavigationRequest,
  PurchaseOrderItem,
  PurchaseOrderRecord,
  QuickVoucherDraft,
  SupplierRecord,
  UserRole,
} from '../types/shop';
import {
  downloadPurchaseOrdersTemplateExcel,
  exportPurchaseOrderDraftToExcel,
  exportPurchaseOrdersToExcel,
  parsePurchaseOrdersImportWorkbook,
} from '../utils/adminExcelLogic';
import {
  analyzePurchaseCompletionSummary,
  buildNeedImportCandidates,
  buildPurchaseEditHydrationState,
  calculatePurchaseSummary,
  calculateSupplierDebtMap,
  canEditPurchaseOrder,
  clearAllNeedImportRows,
  computePurchaseLineTotal,
  dismissNeedImportRow,
  evaluatePurchaseDraftConflicts,
  EXTRA_FEE_PRESETS,
  formatStockBoundInput,
  generatePurchaseCode,
  generateVoucherCode,
  getEffectivePurchasePackOptions,
  getLatestProductImportPricingMap,
  getPurchaseOrderRemainingDebt,
  loadNeedImportWorkspace,
  loadStoredPurchaseDrafts,
  normalizeExtraFees,
  orderNeedImportCandidates,
  parseImageUrlsInput,
  parseNullableStockBound,
  parseNullableVatPercent,
  parsePurchaseIntegerInput,
  remapRowIndexMapAfterReorder,
  removePurchaseOrderDraft,
  reorderArrayByIndex,
  reorderNeedImportRowIds,
  resolvePurchaseItemIdentity,
  resolvePurchaseRowOnProductSelect,
  resolveUnitPricingForPack,
  saveNeedImportWorkspace,
  selectNeedImportRowProduct,
  syncDiscountFromAmount,
  syncDiscountFromPercent,
  upsertPurchaseOrderDraft,
  type NeedImportReason,
  type NeedImportWorkspaceState,
  type PurchaseCompletionSummary,
  type PurchaseDraftConflictItem,
  type PurchaseOrderDraft,
} from '../utils/adminLogic';
import {
  exportNeedImportToExcel,
  parsePurchaseImportWorkbook,
} from '../utils/purchaseExcelLogic';
import {
  formatVnNumber,
  formatVnd,
  getProductActivityTimestamp,
  normalizeVietnameseText,
  parseClampedPercent,
  sanitizeDecimalDraftInput,
  sanitizeIntegerVndInput,
  sanitizePercentDraftInput,
  searchAndRankProducts,
  sortProductsByNewest,
} from '../utils/shopLogic';
import {
  sortRowsByMultiColumns,
  toggleMultiSort,
  type SortRule,
} from '../utils/tableSort';
import { AdminExcelToolbar } from './AdminExcelToolbar';
import { ProductImageUploader } from './ProductImageUploader';
import { SortableTableHeader } from './SortableTableHeader';

interface PurchasesAdminPanelProps {
  purchaseOrders: PurchaseOrderRecord[];
  suppliers: SupplierRecord[];
  products: Product[];
  categories: CategoryNode[];
  cashVouchers?: CashVoucherRecord[];
  userRole?: UserRole;
  isLoading: boolean;
  notice?: string;
  pendingNavigation?: PurchaseNavigationRequest | null;
  onConsumePendingNavigation?: () => void;
  onRefresh: () => Promise<void>;
  onRefreshProducts?: () => Promise<void>;
  onRefreshSuppliers: () => Promise<void>;
  onRefreshCashbook?: () => Promise<void>;
  onOpenCashVoucher?: (draft: QuickVoucherDraft) => void;
}

type PurchasesSubTab = 'receipts' | 'need-import' | 'suppliers';
type SupplierSelectMode = 'existing' | 'new';
type DiscountDriver = 'percent' | 'amount';

interface DropdownAnchorRect {
  top: number;
  bottom: number;
  left: number;
  width: number;
  openUpward: boolean;
}

interface PendingPurchaseCompletionState {
  summary: PurchaseCompletionSummary;
  paidAmount: number;
  poCode: string;
  supplierName: string;
}

function createEmptyPurchaseDraftRow(): PurchaseOrderItem {
  return {
    productId: '',
    sku: '',
    barcode: '',
    productName: '',
    unitLabel: 'Cái',
    conversionFactor: 1,
    quantity: 1,
    unitCost: 0,
    discountPercent: 0,
    discountAmount: 0,
    netUnitCost: 0,
    sellingPrice: 0,
    lineTotal: 0,
    isNewProduct: false,
    identityConfirmed: false,
  };
}

const NO_SPINNER_CLASS =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

interface SupplierFormState {
  id?: string;
  name: string;
  shortName: string;
  taxCode: string;
  phone: string;
  address: string;
  area: string;
  paymentTerms: string;
  bankAccount: string;
  bankName: string;
  email: string;
  supplyCategory: string;
  notes: string;
}

const EMPTY_SUPPLIER_FORM: SupplierFormState = {
  name: '',
  shortName: '',
  taxCode: '',
  phone: '',
  address: '',
  area: '',
  paymentTerms: '',
  bankAccount: '',
  bankName: '',
  email: '',
  supplyCategory: '',
  notes: '',
};

const NEED_IMPORT_REASON_BADGE: Record<
  NeedImportReason,
  { label: string; cls: string }
> = {
  'below-min': {
    label: 'Dưới tồn tối thiểu',
    cls: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  'out-of-stock': {
    label: 'Tồn kho <= 0',
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  'manual-threshold': {
    label: 'Theo mức tồn tự nhập',
    cls: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  'manual-added': {
    label: 'Thêm thủ công',
    cls: 'bg-teal-50 text-teal-800 border-teal-200',
  },
};

export function PurchasesAdminPanel({
  purchaseOrders,
  suppliers,
  products,
  categories,
  cashVouchers = [],
  userRole = 'manager',
  isLoading,
  notice,
  pendingNavigation = null,
  onConsumePendingNavigation,
  onRefresh,
  onRefreshProducts,
  onRefreshSuppliers,
  onRefreshCashbook,
  onOpenCashVoucher,
}: PurchasesAdminPanelProps) {
  const [subTab, setSubTab] = useState<PurchasesSubTab>('receipts');
  const [poPaymentFilter, setPoPaymentFilter] = useState<'all' | 'unpaid' | 'paid'>('all');
  const [poSearchQuery, setPoSearchQuery] = useState('');
  const [poSortRules, setPoSortRules] = useState<SortRule[]>([]);
  const [needImportSortRules, setNeedImportSortRules] = useState<SortRule[]>([]);
  const [supplierSortRules, setSupplierSortRules] = useState<SortRule[]>([]);

  // Purchase order creation state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [poCode, setPoCode] = useState(() =>
    generatePurchaseCode(new Date(), null, []),
  );
  const [isPoCodeManual, setIsPoCodeManual] = useState(false);
  const [supplierMode, setSupplierMode] = useState<SupplierSelectMode>('existing');
  const [selectedSupplierId, setSelectedSupplierId] = useState('');
  const [newSupName, setNewSupName] = useState('');
  const [newSupShortName, setNewSupShortName] = useState('');
  const [newSupTaxCode, setNewSupTaxCode] = useState('');
  const [newSupPhone, setNewSupPhone] = useState('');
  const [newSupAddress, setNewSupAddress] = useState('');
  const [newSupArea, setNewSupArea] = useState('');
  const [newSupPaymentTerms, setNewSupPaymentTerms] = useState('');
  const [newSupBankAccount, setNewSupBankAccount] = useState('');
  const [newSupBankName, setNewSupBankName] = useState('');
  const [newSupEmail, setNewSupEmail] = useState('');
  const [newSupCategory, setNewSupCategory] = useState('');
  const [newSupNotes, setNewSupNotes] = useState('');
  const [note, setNote] = useState('');
  const [updateCostPrice, setUpdateCostPrice] = useState(true);

  // Extra fees & immediate payment state
  const [draftExtraFees, setDraftExtraFees] = useState<ExtraFeeItem[]>([]);
  const [customFeeLabel, setCustomFeeLabel] = useState('');
  const [customFeeAmount, setCustomFeeAmount] = useState('');
  const [paidAmountInput, setPaidAmountInput] = useState('0');
  const [isPaidManual, setIsPaidManual] = useState(false);
  const [autoCreatePaymentVoucher, setAutoCreatePaymentVoucher] = useState(true);
  const [purchasePaymentMethod, setPurchasePaymentMethod] = useState<'cash' | 'transfer'>('cash');

  const [isNewProductDrawerOpen, setIsNewProductDrawerOpen] = useState(false);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const formContainerRef = useRef<HTMLDivElement | null>(null);
  const [editingPurchaseOrder, setEditingPurchaseOrder] =
    useState<PurchaseOrderRecord | null>(null);
  const [preservedEditSupplierName, setPreservedEditSupplierName] = useState('');

  // Inline row search & autocomplete dropdown state
  const [rowSearchMap, setRowSearchMap] = useState<Record<number, string>>({});
  const [activeSearchRowIdx, setActiveSearchRowIdx] = useState<number | null>(null);
  const [activeDropdownRect, setActiveDropdownRect] =
    useState<DropdownAnchorRect | null>(null);
  const [highlightedOptionIdx, setHighlightedOptionIdx] = useState(0);
  const rowInputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const dropdownContainerRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusRowIdxRef = useRef<number | null>(null);
  const [pendingCompletionSummary, setPendingCompletionSummary] =
    useState<PendingPurchaseCompletionState | null>(null);
  const [isConflictModalOpen, setIsConflictModalOpen] = useState(false);

  // New inline product fields (used inside + Tạo hàng mới ngay drawer)
  const [newSku, setNewSku] = useState('');
  const [newName, setNewName] = useState('');
  const [newCategoryId, setNewCategoryId] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [newBarcode, setNewBarcode] = useState('');
  const [newBaseUnit, setNewBaseUnit] = useState('Cái');
  const [newUnit, setNewUnit] = useState('Cái');
  const [newConversionRate, setNewConversionRate] = useState('1');
  const [newVatPercent, setNewVatPercent] = useState('');
  const [newImageUrlsText, setNewImageUrlsText] = useState('');

  // Shared pricing & discount fields for new inline product drawer
  const [draftQty, setDraftQty] = useState('1');
  const [draftUnitCost, setDraftUnitCost] = useState('0');
  const [draftDiscountPercent, setDraftDiscountPercent] = useState('0');
  const [draftDiscountAmount, setDraftDiscountAmount] = useState('0');
  const [discountDriver, setDiscountDriver] = useState<DiscountDriver>('percent');
  const [draftSellingPrice, setDraftSellingPrice] = useState('0');

  const [draftItems, setDraftItems] = useState<PurchaseOrderItem[]>(() => [
    createEmptyPurchaseDraftRow(),
  ]);
  const [savedDrafts, setSavedDrafts] = useState<PurchaseOrderDraft[]>(() =>
    loadStoredPurchaseDrafts(),
  );
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [customUomRowMap, setCustomUomRowMap] = useState<Record<number, boolean>>(
    {},
  );
  const [qtyInputMap, setQtyInputMap] = useState<Record<number, string>>({});
  const [conversionInputMap, setConversionInputMap] = useState<
    Record<number, string>
  >({});
  const [discountPctInputMap, setDiscountPctInputMap] = useState<
    Record<number, string>
  >({});
  const [draggedDraftRowIdx, setDraggedDraftRowIdx] = useState<number | null>(
    null,
  );
  const [dragOverDraftRowIdx, setDragOverDraftRowIdx] = useState<number | null>(
    null,
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [expandedPoId, setExpandedPoId] = useState<string | null>(null);
  const [selectedPoKeys, setSelectedPoKeys] = useState<string[]>([]);
  const [isBulkPoNoteOpen, setIsBulkPoNoteOpen] = useState(false);
  const [bulkPoNoteInput, setBulkPoNoteInput] = useState('');
  const [confirmBulkDeletePo, setConfirmBulkDeletePo] = useState(false);
  const [isBulkPoSubmitting, setIsBulkPoSubmitting] = useState(false);

  // Need-to-import tab state (persisted in localStorage)
  const [includeOutOfStock, setIncludeOutOfStock] = useState(false);
  const [manualThresholdInput, setManualThresholdInput] = useState('');
  const [needImportSearch, setNeedImportSearch] = useState('');
  const [needWorkspace, setNeedWorkspace] = useState<NeedImportWorkspaceState>(
    () => loadNeedImportWorkspace(),
  );
  const [stockBoundsDraftMap, setStockBoundsDraftMap] = useState<
    Record<string, { min?: string; max?: string }>
  >({});
  const [savingBoundsId, setSavingBoundsId] = useState<string | null>(null);
  const [isNeedPickerFocused, setIsNeedPickerFocused] = useState(false);
  const [needPickerSearch, setNeedPickerSearch] = useState('');
  const [confirmClearAllNeeds, setConfirmClearAllNeeds] = useState(false);
  const [draggedNeedRowId, setDraggedNeedRowId] = useState<string | null>(null);
  const [dragOverNeedRowId, setDragOverNeedRowId] = useState<string | null>(null);
  const [highlightedNeedRowId, setHighlightedNeedRowId] = useState<string | null>(
    null,
  );
  const blankNeedInputRef = useRef<HTMLInputElement | null>(null);
  const highlightNeedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    saveNeedImportWorkspace(needWorkspace);
  }, [needWorkspace]);

  useEffect(() => {
    return () => {
      if (highlightNeedTimerRef.current !== null) {
        window.clearTimeout(highlightNeedTimerRef.current);
      }
    };
  }, []);

  // Suppliers management tab state
  const [supplierSearchQuery, setSupplierSearchQuery] = useState('');
  const [isSupplierModalOpen, setIsSupplierModalOpen] = useState(false);
  const [supplierForm, setSupplierForm] =
    useState<SupplierFormState>(EMPTY_SUPPLIER_FORM);
  const [supplierError, setSupplierError] = useState<string | null>(null);
  const [isSavingSupplier, setIsSavingSupplier] = useState(false);
  const [confirmDeleteSupplierId, setConfirmDeleteSupplierId] = useState<
    string | null
  >(null);

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === selectedSupplierId) ?? null,
    [suppliers, selectedSupplierId],
  );

  const existingPoCodes = useMemo(
    () => purchaseOrders.map((po) => po.poCode),
    [purchaseOrders],
  );

  const latestPricingMap = useMemo(
    () => getLatestProductImportPricingMap(purchaseOrders, products),
    [purchaseOrders, products],
  );

  const latestCostMap = useMemo(() => {
    const map = new Map<string, number>();
    latestPricingMap.forEach((pricing, productId) => {
      map.set(productId, pricing.baseNetCost);
    });
    return map;
  }, [latestPricingMap]);

  const parsedManualThreshold = useMemo(() => {
    const trimmed = manualThresholdInput.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : null;
  }, [manualThresholdInput]);

  const rawNeedImportCandidates = useMemo(
    () =>
      buildNeedImportCandidates({
        products,
        purchaseOrders,
        includeOutOfStock,
        manualStockThreshold: parsedManualThreshold,
        manualProductIds: needWorkspace.manualProductIds,
      }),
    [
      products,
      purchaseOrders,
      includeOutOfStock,
      parsedManualThreshold,
      needWorkspace.manualProductIds,
    ],
  );

  const needImportCandidates = useMemo(() => {
    const dismissedSet = new Set(needWorkspace.dismissedProductIds);
    const visible = rawNeedImportCandidates.filter(
      (c) => !dismissedSet.has(c.product.id),
    );
    return orderNeedImportCandidates(visible, needWorkspace.rowOrderIds);
  }, [
    rawNeedImportCandidates,
    needWorkspace.dismissedProductIds,
    needWorkspace.rowOrderIds,
  ]);

  const hiddenSuggestedCount = useMemo(() => {
    const dismissedSet = new Set(needWorkspace.dismissedProductIds);
    return rawNeedImportCandidates.filter((c) => dismissedSet.has(c.product.id))
      .length;
  }, [rawNeedImportCandidates, needWorkspace.dismissedProductIds]);

  const needCandidateMap = useMemo(
    () => new Map(needImportCandidates.map((c) => [c.product.id, c])),
    [needImportCandidates],
  );

  const blankNeedPickerProducts = useMemo(() => {
    const query = needPickerSearch.trim();
    if (!query) {
      return [...products]
        .sort(
          (a, b) =>
            getProductActivityTimestamp(b) - getProductActivityTimestamp(a) ||
            a.name.localeCompare(b.name, 'vi'),
        )
        .slice(0, 30);
    }
    return searchAndRankProducts(products, query, {
      includeExtraFields: false,
    }).slice(0, 30);
  }, [needPickerSearch, products]);

  const filteredNeedImportCandidates = useMemo(() => {
    if (!needImportSearch.trim()) return needImportCandidates;
    const rankedProducts = searchAndRankProducts(
      needImportCandidates.map((c) => c.product),
      needImportSearch,
      { includeExtraFields: false },
    );
    return rankedProducts
      .map((p) => needCandidateMap.get(p.id))
      .filter((c): c is (typeof needImportCandidates)[number] => Boolean(c));
  }, [needImportCandidates, needImportSearch, needCandidateMap]);

  const selectedNeedMap = needWorkspace.selectedMap;
  const customNeedQtyMap = needWorkspace.customQtyMap;

  const resolvedNeedRows = useMemo(
    () =>
      needImportCandidates.map((cand) => {
        const checked = selectedNeedMap[cand.product.id] ?? false;
        const rawQty = customNeedQtyMap[cand.product.id];
        const parsedQty =
          rawQty !== undefined && rawQty.trim() !== ''
            ? Math.max(0, Number(rawQty) || 0)
            : cand.suggestedQty;
        const lineTotal = Math.round(parsedQty * cand.lastImportPrice);
        return {
          ...cand,
          checked,
          qtyInput: rawQty ?? String(cand.suggestedQty),
          quantity: parsedQty,
          lineTotal,
        };
      }),
    [needImportCandidates, selectedNeedMap, customNeedQtyMap],
  );

  const checkedNeedRows = useMemo(
    () => resolvedNeedRows.filter((row) => row.checked && row.quantity > 0),
    [resolvedNeedRows],
  );

  const totalNeedImportValue = useMemo(
    () => checkedNeedRows.reduce((sum, row) => sum + row.lineTotal, 0),
    [checkedNeedRows],
  );

  const supplierDebtMap = useMemo(
    () => calculateSupplierDebtMap(purchaseOrders, suppliers),
    [purchaseOrders, suppliers],
  );

  const filteredSuppliers = useMemo(() => {
    const norm = normalizeVietnameseText(supplierSearchQuery);
    if (!norm) return suppliers;
    return suppliers.filter((s) =>
      normalizeVietnameseText(
        `${s.name} ${s.shortName ?? ''} ${s.taxCode ?? ''} ${s.phone} ${s.area ?? ''} ${s.paymentTerms ?? ''} ${s.email ?? ''} ${s.supplyCategory ?? ''} ${s.bankName ?? ''} ${s.bankAccount ?? ''} ${s.address} ${s.notes}`,
      ).includes(norm),
    );
  }, [suppliers, supplierSearchQuery]);

  const newestProductsFirst = useMemo(
    () => sortProductsByNewest(products),
    [products],
  );

  const activeRowSearchResults = useMemo(() => {
    if (activeSearchRowIdx === null) return [];
    const activeRow = draftItems[activeSearchRowIdx];
    const typedText = rowSearchMap[activeSearchRowIdx] ?? '';
    const isUneditedSelected =
      Boolean(activeRow?.productId) &&
      typedText.trim() === (activeRow?.productName ?? '').trim();
    const query = isUneditedSelected ? '' : typedText;
    if (!query.trim()) {
      return newestProductsFirst.slice(0, 40);
    }
    return searchAndRankProducts(newestProductsFirst, query, {
      includeExtraFields: false,
      secondaryComparator: (a, b) =>
        getProductActivityTimestamp(b) - getProductActivityTimestamp(a),
    }).slice(0, 40);
  }, [activeSearchRowIdx, draftItems, newestProductsFirst, rowSearchMap]);

  const sortedNeedImportCandidates = useMemo(
    () =>
      sortRowsByMultiColumns(filteredNeedImportCandidates, needImportSortRules, {
        sku: (c) => c.product.sku,
        name: (c) => c.product.name,
        stock: (c) => c.product.stock,
        minStock: (c) => c.product.minStock ?? null,
        maxStock: (c) => c.product.maxStock ?? null,
        suggestedQty: (c) => c.suggestedQty,
        lastImportPrice: (c) => c.lastImportPrice,
        lineTotal: (c) => {
          const rawQty = customNeedQtyMap[c.product.id];
          const qty =
            rawQty !== undefined && rawQty.trim() !== ''
              ? Math.max(0, Number(rawQty) || 0)
              : c.suggestedQty;
          return Math.round(qty * c.lastImportPrice);
        },
      }),
    [filteredNeedImportCandidates, needImportSortRules, customNeedQtyMap],
  );

  const sortedSuppliers = useMemo(
    () =>
      sortRowsByMultiColumns(filteredSuppliers, supplierSortRules, {
        name: (s) => s.name,
        phone: (s) => s.phone || '',
        bankAccount: (s) => s.bankAccount || '',
        supplyCategory: (s) => s.supplyCategory || s.area || '',
        notes: (s) => s.notes || '',
        debt: (s) => supplierDebtMap.get(s.id)?.debtAmount ?? 0,
      }),
    [filteredSuppliers, supplierSortRules, supplierDebtMap],
  );

  const filteredPurchaseOrders = useMemo(() => {
    const norm = normalizeVietnameseText(poSearchQuery);
    return purchaseOrders.filter((po) => {
      const remaining = getPurchaseOrderRemainingDebt(po);
      if (poPaymentFilter === 'unpaid' && remaining <= 0) return false;
      if (poPaymentFilter === 'paid' && remaining > 0) return false;
      if (!norm) return true;
      return normalizeVietnameseText(
        `${po.poCode} ${po.supplierName} ${po.note}`,
      ).includes(norm);
    });
  }, [purchaseOrders, poPaymentFilter, poSearchQuery]);

  const sortedPurchaseOrders = useMemo(
    () =>
      sortRowsByMultiColumns(filteredPurchaseOrders, poSortRules, {
        poCode: (po) =>
          (po.importedAtIso ? Date.parse(po.importedAtIso) : NaN) || po.poCode,
        supplierName: (po) => po.supplierName || '',
        note: (po) => po.note || '',
        itemCount: (po) => po.itemCount,
        totalAmount: (po) => po.totalAmount,
        remainingDebt: (po) => getPurchaseOrderRemainingDebt(po),
      }),
    [filteredPurchaseOrders, poSortRules],
  );

  useEffect(() => {
    if (!pendingNavigation) return;
    if (pendingNavigation.subTab === 'need-import') {
      setSubTab('need-import');
    } else if (pendingNavigation.subTab === 'suppliers') {
      setSubTab('suppliers');
    } else if (pendingNavigation.subTab === 'create') {
      setSubTab('receipts');
      setIsCreateOpen(true);
    } else {
      setSubTab('receipts');
    }
    if (pendingNavigation.paymentFilter) {
      setPoPaymentFilter(pendingNavigation.paymentFilter);
    }
    if (pendingNavigation.query !== undefined) {
      setPoSearchQuery(pendingNavigation.query);
    }
    onConsumePendingNavigation?.();
  }, [pendingNavigation, onConsumePendingNavigation]);

  const getPoKey = (po: PurchaseOrderRecord) => po.id ?? po.poCode;
  const selectedPoKeySet = useMemo(
    () => new Set(selectedPoKeys),
    [selectedPoKeys],
  );
  const selectedPurchaseOrders = useMemo(
    () => filteredPurchaseOrders.filter((po) => selectedPoKeySet.has(getPoKey(po))),
    [filteredPurchaseOrders, selectedPoKeySet],
  );
  const allPosSelected =
    filteredPurchaseOrders.length > 0 &&
    selectedPurchaseOrders.length === filteredPurchaseOrders.length;

  const handleToggleAllPos = () => {
    if (allPosSelected) {
      setSelectedPoKeys([]);
    } else {
      setSelectedPoKeys(filteredPurchaseOrders.map(getPoKey));
    }
  };

  const handleTogglePo = (key: string) => {
    setSelectedPoKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleBulkSettlePo = async () => {
    if (selectedPurchaseOrders.length === 0) return;
    setIsBulkPoSubmitting(true);
    setFeedback(null);
    try {
      const res = await bulkSettlePurchaseOrdersPaid(
        selectedPurchaseOrders,
        cashVouchers.map((v) => v.voucherCode),
      );
      if (res.errorMessage) {
        setFeedback(res.errorMessage);
        return;
      }
      if (res.settledCount === 0) {
        setFeedback('Các phiếu nhập đã chọn đều đã thanh toán đủ.');
      } else {
        setFeedback(
          `Đã lập phiếu chi trả đủ công nợ cho ${res.settledCount} phiếu nhập (${formatVnd(res.totalPaidAmount)}).`,
        );
      }
      setSelectedPoKeys([]);
      await Promise.all([
        onRefresh(),
        onRefreshProducts?.(),
        onRefreshCashbook?.(),
      ]);
    } finally {
      setIsBulkPoSubmitting(false);
    }
  };

  const handleBulkUpdatePoNote = async () => {
    const ids = selectedPurchaseOrders
      .map((po) => po.id ?? '')
      .filter((id) => isValidUuid(id));
    if (ids.length === 0) {
      setFeedback('Không có phiếu nhập hợp lệ để cập nhật ghi chú.');
      return;
    }
    setIsBulkPoSubmitting(true);
    setFeedback(null);
    try {
      const res = await bulkUpdatePurchaseOrdersNote(ids, bulkPoNoteInput);
      if (res.errorMessage) {
        setFeedback(res.errorMessage);
        return;
      }
      setFeedback(`Đã cập nhật ghi chú cho ${res.updatedCount} phiếu nhập hàng.`);
      setIsBulkPoNoteOpen(false);
      setBulkPoNoteInput('');
      setSelectedPoKeys([]);
      await onRefresh();
    } finally {
      setIsBulkPoSubmitting(false);
    }
  };

  const handleConfirmBulkDeletePo = async () => {
    const ids = selectedPurchaseOrders
      .map((po) => po.id ?? '')
      .filter((id) => isValidUuid(id));
    if (ids.length === 0) {
      setFeedback('Không có phiếu nhập hợp lệ trên máy chủ để xóa.');
      return;
    }
    setIsBulkPoSubmitting(true);
    setFeedback(null);
    try {
      const res = await bulkDeletePurchaseOrdersAutoStock(ids);
      setConfirmBulkDeletePo(false);
      if (!res.ok) {
        setFeedback(res.errorMessage ?? 'Không thể xóa hàng loạt phiếu nhập.');
        return;
      }
      setFeedback(
        `Đã xóa ${res.deletedCount} phiếu nhập, tự động hoàn tác tồn kho (${res.adjustedProductCount} sản phẩm) và xóa ${res.deletedVoucherCount} phiếu chi liên quan.`,
      );
      setSelectedPoKeys([]);
      await Promise.all([
        onRefresh(),
        onRefreshProducts?.(),
        onRefreshCashbook?.(),
      ]);
    } finally {
      setIsBulkPoSubmitting(false);
    }
  };

  const productByIdMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      map.set(p.id, p);
    }
    return map;
  }, [products]);

  const productBySkuMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      if (p.sku?.trim()) {
        map.set(p.sku.trim().toUpperCase(), p);
      }
    }
    return map;
  }, [products]);

  const filledDraftItemsCount = useMemo(
    () =>
      draftItems.filter((item) =>
        Boolean(
          item.productId ||
            item.isNewProduct ||
            item.sku.trim() ||
            (item.barcode ?? item.newProductBarcode ?? '').trim() ||
            item.productName.trim(),
        ),
      ).length,
    [draftItems],
  );

  const draftConflicts = useMemo(
    () => evaluatePurchaseDraftConflicts(draftItems, products),
    [draftItems, products],
  );

  const draftConflictByRow = useMemo(() => {
    const map = new Map<number, PurchaseDraftConflictItem>();
    for (const c of draftConflicts) {
      map.set(c.rowIndex, c);
    }
    return map;
  }, [draftConflicts]);

  const draftSummary = useMemo(
    () => calculatePurchaseSummary(draftItems, draftExtraFees),
    [draftItems, draftExtraFees],
  );

  useEffect(() => {
    if (!isPaidManual) {
      setPaidAmountInput(String(draftSummary.totalAmount));
    }
  }, [draftSummary.totalAmount, isPaidManual]);

  const computeDropdownRectForInput = (
    inputEl: HTMLInputElement,
  ): DropdownAnchorRect => {
    const rect = inputEl.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const spaceBelow = viewportHeight - rect.bottom;
    const openUpward = spaceBelow < 240 && rect.top > 240;
    return {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      width: Math.max(340, rect.width),
      openUpward,
    };
  };

  useEffect(() => {
    if (activeSearchRowIdx === null) {
      setActiveDropdownRect(null);
      return;
    }

    const updatePosition = () => {
      const inputEl = rowInputRefs.current[activeSearchRowIdx];
      if (!inputEl) {
        setActiveSearchRowIdx(null);
        return;
      }
      setActiveDropdownRect(computeDropdownRectForInput(inputEl));
    };

    updatePosition();

    const handleOutsideMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      const activeInput = rowInputRefs.current[activeSearchRowIdx];
      if (activeInput?.contains(target)) return;
      if (dropdownContainerRef.current?.contains(target)) return;
      setActiveSearchRowIdx(null);
    };

    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    document.addEventListener('mousedown', handleOutsideMouseDown);
    return () => {
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
      document.removeEventListener('mousedown', handleOutsideMouseDown);
    };
  }, [activeSearchRowIdx]);

  useEffect(() => {
    const targetIdx = pendingFocusRowIdxRef.current;
    if (targetIdx === null) return;
    pendingFocusRowIdxRef.current = null;
    const el = rowInputRefs.current[targetIdx];
    if (el) {
      el.focus();
      setActiveSearchRowIdx(targetIdx);
      setHighlightedOptionIdx(0);
      setActiveDropdownRect(computeDropdownRectForInput(el));
    }
  }, [draftItems.length]);

  useEffect(() => {
    if (!pendingCompletionSummary && !isConflictModalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (pendingCompletionSummary) {
        if (!isSubmitting) setPendingCompletionSummary(null);
      } else if (isConflictModalOpen) {
        setIsConflictModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingCompletionSummary, isConflictModalOpen, isSubmitting]);

  const historyStats = useMemo(() => {
    const totalReceipts = purchaseOrders.length;
    const totalImportValue = purchaseOrders.reduce(
      (sum, po) => sum + po.totalAmount,
      0,
    );
    const totalPayable = purchaseOrders.reduce(
      (sum, po) => sum + getPurchaseOrderRemainingDebt(po),
      0,
    );
    const totalItemsImported = purchaseOrders.reduce(
      (sum, po) => sum + po.itemCount,
      0,
    );
    return { totalReceipts, totalImportValue, totalPayable, totalItemsImported };
  }, [purchaseOrders]);

  const newDrawerIdentity = useMemo(
    () =>
      resolvePurchaseItemIdentity(
        {
          sku: newSku,
          barcode: newBarcode,
          productName: newName,
          isNewProduct: true,
        },
        products,
      ),
    [newSku, newBarcode, newName, products],
  );

  const previewLine = useMemo(() => {
    const unitCost = Number(draftUnitCost) || 0;
    const discountAmt = Number(draftDiscountAmount) || 0;
    const qty = Number(draftQty) || 0;
    return computePurchaseLineTotal(qty, unitCost, discountAmt);
  }, [draftQty, draftUnitCost, draftDiscountAmount]);

  const refreshAutoPoCode = (
    mode: SupplierSelectMode,
    supId: string,
    inlineShort: string,
    inlineName: string,
    force: boolean = false,
  ) => {
    if (!force && (isPoCodeManual || editingPurchaseOrder)) return;
    let shortOrName: string | null = null;
    if (mode === 'existing') {
      const sup = suppliers.find((s) => s.id === supId);
      shortOrName = sup?.shortName?.trim() || sup?.name?.trim() || null;
    } else {
      shortOrName = inlineShort.trim() || inlineName.trim() || null;
    }
    setPoCode(generatePurchaseCode(new Date(), shortOrName, existingPoCodes));
  };

  const openInlineRowDropdown = (rowIdx: number, inputEl: HTMLInputElement) => {
    setActiveSearchRowIdx(rowIdx);
    setHighlightedOptionIdx(0);
    setActiveDropdownRect(computeDropdownRectForInput(inputEl));
  };

  const handleSelectProductForRow = (rowIdx: number, prod: Product) => {
    setDraftItems((prev) =>
      prev.map((item, idx) =>
        idx === rowIdx
          ? resolvePurchaseRowOnProductSelect({
              currentRow: item,
              product: prod,
              latestCostMap,
              latestPricingMap,
            })
          : item,
      ),
    );
    setCustomUomRowMap((prev) => {
      if (!prev[rowIdx]) return prev;
      const next = { ...prev };
      delete next[rowIdx];
      return next;
    });
    setConversionInputMap((prev) => {
      if (prev[rowIdx] === undefined) return prev;
      const next = { ...prev };
      delete next[rowIdx];
      return next;
    });
    setDiscountPctInputMap((prev) => {
      if (prev[rowIdx] === undefined) return prev;
      const next = { ...prev };
      delete next[rowIdx];
      return next;
    });
    setRowSearchMap((prev) => ({
      ...prev,
      [rowIdx]: prod.name,
    }));
    setFormError(null);
    setActiveSearchRowIdx(null);
  };

  const handleUpdateDraftRowIdentity = (
    rowIdx: number,
    patch: {
      sku?: string;
      barcode?: string;
      productName?: string;
    },
  ) => {
    let nextSearchName: string | undefined;

    setDraftItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== rowIdx) return item;
        const nextSku =
          patch.sku !== undefined ? patch.sku.toUpperCase() : item.sku;
        const nextBarcode =
          patch.barcode !== undefined
            ? patch.barcode
            : item.barcode ?? item.newProductBarcode ?? '';
        const nextName =
          patch.productName !== undefined ? patch.productName : item.productName;

        const cleanSku = nextSku.trim().toUpperCase();
        const cleanBarcode = nextBarcode.trim();
        const cleanName = nextName.trim();

        const identity = resolvePurchaseItemIdentity(
          {
            sku: cleanSku,
            barcode: cleanBarcode,
            productName: cleanName,
            isNewProduct: item.isNewProduct,
            identityConfirmed: false,
          },
          products,
        );

        // Blank row: no SKU, no barcode, no name
        if (!cleanSku && !cleanBarcode && !cleanName) {
          return {
            ...item,
            productId: '',
            sku: '',
            barcode: '',
            newProductBarcode: undefined,
            productName: '',
            isNewProduct: false,
            identityConfirmed: false,
          };
        }

        // Neither SKU nor Barcode exists in catalog -> strictly a NEW product
        if (identity.isNewProduct) {
          return {
            ...item,
            productId: '',
            sku: nextSku,
            barcode: nextBarcode,
            newProductBarcode: cleanBarcode || undefined,
            productName: nextName,
            isNewProduct: true,
            identityConfirmed: false,
            newProductBaseUnit: item.newProductBaseUnit || item.unitLabel || 'Cái',
            newProductUnit: item.newProductUnit || item.unitLabel || 'Cái',
            newProductConversionRate:
              item.newProductConversionRate || item.conversionFactor || 1,
          };
        }

        // Split conflict (SKU -> Product A, Barcode -> Product B)
        if (identity.conflictReason === 'sku_barcode_split_conflict') {
          return {
            ...item,
            productId: '',
            sku: nextSku,
            barcode: nextBarcode,
            newProductBarcode: undefined,
            productName: nextName,
            isNewProduct: false,
            identityConfirmed: false,
          };
        }

        const matchedProd = identity.matchedProduct;
        if (!matchedProd) {
          return {
            ...item,
            sku: nextSku,
            barcode: nextBarcode,
            productName: nextName,
            identityConfirmed: false,
          };
        }

        // If the row didn't have a productName yet (user typed/scanned a code on a blank row), populate catalog defaults while preserving entered quantity and manualUnitCost!
        if (!cleanName && patch.productName === undefined) {
          const resolvedRow = resolvePurchaseRowOnProductSelect({
            currentRow: item,
            product: matchedProd,
            latestCostMap,
            latestPricingMap,
          });
          setDiscountPctInputMap((prev) => {
            if (prev[rowIdx] === undefined) return prev;
            const next = { ...prev };
            delete next[rowIdx];
            return next;
          });
          nextSearchName = matchedProd.name;
          return {
            ...resolvedRow,
            sku: cleanSku || matchedProd.sku,
            barcode: cleanBarcode || matchedProd.barcode || '',
          };
        }

        const resolvedSku =
          identity.conflictReason === 'sku_mismatch_for_existing_barcode'
            ? nextSku
            : cleanSku
              ? nextSku
              : matchedProd.sku.trim().toUpperCase();
        const resolvedBarcode =
          identity.conflictReason === 'barcode_mismatch_for_existing_sku'
            ? nextBarcode
            : cleanBarcode
              ? nextBarcode
              : (matchedProd.barcode ?? '').trim();

        return {
          ...item,
          productId: matchedProd.id,
          sku: resolvedSku,
          barcode: resolvedBarcode,
          newProductBarcode: undefined,
          productName: nextName,
          isNewProduct: false,
          identityConfirmed: false,
        };
      }),
    );

    if (patch.productName !== undefined) {
      setRowSearchMap((prev) => ({
        ...prev,
        [rowIdx]: patch.productName!,
      }));
    } else if (nextSearchName !== undefined) {
      setRowSearchMap((prev) => ({
        ...prev,
        [rowIdx]: nextSearchName!,
      }));
    }
    setFormError(null);
  };

  const handleConfirmRowCatalogIdentity = (
    rowIdx: number,
    mode: 'use-catalog-name' | 'keep-entered-name',
  ) => {
    let confirmedName = '';
    setDraftItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== rowIdx) return item;
        const identity = resolvePurchaseItemIdentity(item, products);
        const matchedProd = identity.matchedProduct;
        if (!matchedProd) return item;
        const nextName =
          mode === 'use-catalog-name'
            ? matchedProd.name
            : item.productName.trim() || matchedProd.name;
        confirmedName = nextName;
        const packOpts = getEffectivePurchasePackOptions(matchedProd);
        const keepCurrentPack =
          item.productId === matchedProd.id && item.unitLabel.trim();
        const firstPack = packOpts[0] ?? {
          label: matchedProd.baseUnit ?? matchedProd.unit ?? 'Cái',
          factor: 1,
        };
        const targetConv = Math.max(
          0.01,
          keepCurrentPack ? item.conversionFactor : firstPack.factor,
        );
        let nextUnitCost = item.unitCost;
        let nextDiscountPercent = item.discountPercent;
        let nextDiscountAmount = item.discountAmount;
        if (item.unitCost <= 0) {
          const resolvedPricing = resolveUnitPricingForPack({
            latestPricing: latestPricingMap.get(matchedProd.id),
            fallbackBaseCost:
              latestCostMap.get(matchedProd.id) ?? matchedProd.costPrice ?? 0,
            conversionFactor: targetConv,
          });
          nextUnitCost = resolvedPricing.unitCost;
          nextDiscountPercent = resolvedPricing.discountPercent;
          nextDiscountAmount = resolvedPricing.discountAmount;
        }
        const nextSelling =
          item.sellingPrice !== undefined && item.sellingPrice > 0
            ? item.sellingPrice
            : Math.max(0, Number(matchedProd.price) || 0);
        const { netUnitCost, lineTotal } = computePurchaseLineTotal(
          item.quantity,
          nextUnitCost,
          nextDiscountAmount,
        );
        return {
          ...item,
          productId: matchedProd.id,
          sku: matchedProd.sku,
          barcode: matchedProd.barcode ?? (item.barcode || ''),
          newProductBarcode: undefined,
          productName: nextName,
          unitLabel: keepCurrentPack ? item.unitLabel : firstPack.label,
          conversionFactor: targetConv,
          unitCost: nextUnitCost,
          discountPercent: nextDiscountPercent,
          discountAmount: nextDiscountAmount,
          netUnitCost,
          sellingPrice: nextSelling,
          lineTotal,
          isNewProduct: false,
          identityConfirmed: true,
        };
      }),
    );
    if (confirmedName) {
      setRowSearchMap((prev) => ({
        ...prev,
        [rowIdx]: confirmedName,
      }));
    }
    setFormError(null);
  };

  const handleRowSearchInputChange = (rowIdx: number, rawValue: string) => {
    const currentRow = draftItems[rowIdx];
    const hasConflict = draftConflictByRow.has(rowIdx);
    if (currentRow?.isNewProduct || hasConflict) {
      handleUpdateDraftRowIdentity(rowIdx, { productName: rawValue });
      return;
    }

    setRowSearchMap((prev) => ({
      ...prev,
      [rowIdx]: rawValue,
    }));
    if (
      currentRow?.productId &&
      rawValue.trim() !== currentRow.productName.trim()
    ) {
      setDraftItems((prev) =>
        prev.map((item, idx) =>
          idx === rowIdx
            ? {
                ...item,
                productId: '',
                sku: '',
                barcode: '',
                productName: '',
                identityConfirmed: false,
              }
            : item,
        ),
      );
    }
    const inputEl = rowInputRefs.current[rowIdx];
    if (inputEl) {
      setActiveSearchRowIdx(rowIdx);
      setHighlightedOptionIdx(0);
      setActiveDropdownRect(computeDropdownRectForInput(inputEl));
    }
  };

  const handleClearRowProductSelection = (rowIdx: number) => {
    setRowSearchMap((prev) => ({
      ...prev,
      [rowIdx]: '',
    }));
    setCustomUomRowMap((prev) => {
      if (!prev[rowIdx]) return prev;
      const next = { ...prev };
      delete next[rowIdx];
      return next;
    });
    setConversionInputMap((prev) => {
      if (prev[rowIdx] === undefined) return prev;
      const next = { ...prev };
      delete next[rowIdx];
      return next;
    });
    setDraftItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== rowIdx) return item;
        const preservedQty = Math.max(1, Math.round(Number(item.quantity) || 1));
        const preserveManual =
          Boolean(item.manualUnitCost) && Number(item.unitCost) > 0;
        const nextUnitCost = preserveManual
          ? Math.max(0, Math.round(Number(item.unitCost)))
          : 0;
        const synced = preserveManual
          ? syncDiscountFromPercent(nextUnitCost, item.discountPercent || 0)
          : { discountPercent: 0, discountAmount: 0, netUnitCost: 0 };
        const { netUnitCost, lineTotal } = computePurchaseLineTotal(
          preservedQty,
          nextUnitCost,
          synced.discountAmount,
        );
        return {
          ...createEmptyPurchaseDraftRow(),
          quantity: preservedQty,
          unitCost: nextUnitCost,
          manualUnitCost: preserveManual,
          discountPercent: synced.discountPercent,
          discountAmount: synced.discountAmount,
          netUnitCost,
          lineTotal,
        };
      }),
    );
    const el = rowInputRefs.current[rowIdx];
    if (el) {
      el.focus();
      openInlineRowDropdown(rowIdx, el);
    }
  };

  const handleChangeRowPack = (rowIdx: number, packIdx: number) => {
    setCustomUomRowMap((prev) => {
      if (!prev[rowIdx]) return prev;
      const next = { ...prev };
      delete next[rowIdx];
      return next;
    });
    setConversionInputMap((prev) => {
      if (prev[rowIdx] === undefined) return prev;
      const next = { ...prev };
      delete next[rowIdx];
      return next;
    });
    setDiscountPctInputMap((prev) => {
      if (prev[rowIdx] === undefined) return prev;
      const next = { ...prev };
      delete next[rowIdx];
      return next;
    });
    setDraftItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== rowIdx) return item;
        const prod = productByIdMap.get(item.productId);
        if (!prod) return item;
        const packOpts = getEffectivePurchasePackOptions(prod);
        const chosen = packOpts[packIdx] ?? packOpts[0];
        if (!chosen) return item;
        const nextConv = Math.max(0.01, chosen.factor);
        const preserveManual =
          Boolean(item.manualUnitCost) && Number(item.unitCost) > 0;
        let nextUnitCost: number;
        let nextDiscountPercent: number;
        let nextDiscountAmount: number;
        if (preserveManual) {
          nextUnitCost = Math.max(0, Math.round(Number(item.unitCost)));
          const synced =
            item.discountAmount > 0
              ? syncDiscountFromAmount(nextUnitCost, item.discountAmount)
              : syncDiscountFromPercent(nextUnitCost, item.discountPercent || 0);
          nextDiscountPercent = synced.discountPercent;
          nextDiscountAmount = synced.discountAmount;
        } else {
          const resolvedPricing = resolveUnitPricingForPack({
            latestPricing: latestPricingMap.get(prod.id),
            fallbackBaseCost: latestCostMap.get(prod.id) ?? prod.costPrice ?? 0,
            conversionFactor: nextConv,
          });
          nextUnitCost = resolvedPricing.unitCost;
          nextDiscountPercent = resolvedPricing.discountPercent;
          nextDiscountAmount = resolvedPricing.discountAmount;
        }
        const { netUnitCost, lineTotal } = computePurchaseLineTotal(
          item.quantity,
          nextUnitCost,
          nextDiscountAmount,
        );
        return {
          ...item,
          unitLabel: chosen.label,
          conversionFactor: nextConv,
          unitCost: nextUnitCost,
          discountPercent: nextDiscountPercent,
          discountAmount: nextDiscountAmount,
          netUnitCost,
          lineTotal,
        };
      }),
    );
  };

  const handleEnableCustomUom = (rowIdx: number) => {
    setCustomUomRowMap((prev) => ({
      ...prev,
      [rowIdx]: true,
    }));
    setConversionInputMap((prev) => ({
      ...prev,
      [rowIdx]: String(draftItems[rowIdx]?.conversionFactor ?? 1),
    }));
  };

  const handleUpdateCustomUom = (
    rowIdx: number,
    patch: { unitLabel?: string; conversionFactor?: number },
  ) => {
    setDraftItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== rowIdx) return item;
        const nextLabel =
          patch.unitLabel !== undefined ? patch.unitLabel : item.unitLabel;
        const nextFactor =
          patch.conversionFactor !== undefined &&
          Number.isFinite(patch.conversionFactor) &&
          patch.conversionFactor > 0
            ? Number(patch.conversionFactor.toFixed(2))
            : item.conversionFactor;
        return {
          ...item,
          unitLabel: nextLabel,
          conversionFactor: nextFactor,
          newProductUnit: item.isNewProduct ? nextLabel : item.newProductUnit,
          newProductConversionRate: item.isNewProduct
            ? nextFactor
            : item.newProductConversionRate,
        };
      }),
    );
  };

  const handleAddBlankRetailRow = () => {
    const nextIdx = draftItems.length;
    pendingFocusRowIdxRef.current = nextIdx;
    setDraftItems((prev) => [...prev, createEmptyPurchaseDraftRow()]);
    setFormError(null);
  };

  const handleDraftUnitCostChange = (rawValue: string) => {
    const cleanCost = parsePurchaseIntegerInput(rawValue);
    const cleanStr = rawValue.replace(/[^\d]/g, '') === '' ? '' : String(cleanCost);
    setDraftUnitCost(cleanStr);
    if (discountDriver === 'percent') {
      const synced = syncDiscountFromPercent(
        cleanCost,
        parseClampedPercent(draftDiscountPercent),
      );
      setDraftDiscountAmount(String(synced.discountAmount));
    } else {
      const synced = syncDiscountFromAmount(
        cleanCost,
        parsePurchaseIntegerInput(draftDiscountAmount),
      );
      setDraftDiscountPercent(String(synced.discountPercent));
      setDraftDiscountAmount(String(synced.discountAmount));
    }
  };

  const handleDraftDiscountPercentChange = (rawValue: string) => {
    const sanitized = sanitizePercentDraftInput(rawValue);
    setDraftDiscountPercent(sanitized);
    setDiscountDriver('percent');
    const unitCost = parsePurchaseIntegerInput(draftUnitCost);
    const synced = syncDiscountFromPercent(
      unitCost,
      sanitized === '' ? 0 : parseClampedPercent(sanitized),
    );
    setDraftDiscountAmount(String(synced.discountAmount));
  };

  const handleDraftDiscountAmountChange = (rawValue: string) => {
    const cleanAmt = parsePurchaseIntegerInput(rawValue);
    const cleanStr = rawValue.replace(/[^\d]/g, '') === '' ? '' : String(cleanAmt);
    setDraftDiscountAmount(cleanStr);
    setDiscountDriver('amount');
    const unitCost = parsePurchaseIntegerInput(draftUnitCost);
    const synced = syncDiscountFromAmount(unitCost, cleanAmt);
    setDraftDiscountPercent(String(synced.discountPercent));
  };

  const handleAddNewProductToDraft = () => {
    const qty = parsePurchaseIntegerInput(draftQty);
    const unitCost = parsePurchaseIntegerInput(draftUnitCost);
    const discountAmount = Math.min(
      unitCost,
      parsePurchaseIntegerInput(draftDiscountAmount),
    );
    const discountPercent =
      unitCost > 0
        ? Math.round(((discountAmount / unitCost) * 100) * 100 * (1 + Number.EPSILON)) / 100
        : parseClampedPercent(draftDiscountPercent);
    const sellingPrice = parsePurchaseIntegerInput(draftSellingPrice);
    const { netUnitCost, lineTotal } = computePurchaseLineTotal(
      qty,
      unitCost,
      discountAmount,
    );

    if (!Number.isInteger(qty) || qty < 1) {
      setFormError('Số lượng nhập phải là số nguyên lớn hơn 0.');
      return;
    }

    const cleanSku = newSku.trim().toUpperCase();
    const cleanBarcode = newBarcode.trim();
    const cleanName = newName.trim();
    if ((!cleanSku && !cleanBarcode) || !cleanName) {
      setFormError('Vui lòng nhập Mã hàng (hoặc Mã vạch) và Tên hàng hóa.');
      return;
    }

    const identity = resolvePurchaseItemIdentity(
      {
        sku: cleanSku,
        barcode: cleanBarcode,
        productName: cleanName,
        isNewProduct: true,
      },
      products,
    );

    if (identity.isNewProduct && !cleanSku) {
      setFormError('Hàng hóa mới bắt buộc phải có Mã hàng (SKU).');
      return;
    }

    const baseUnit = newBaseUnit.trim() || 'Cái';
    const packUnit = newUnit.trim() || baseUnit;
    const convRate = Math.max(0.01, Number(newConversionRate) || 1);
    const unitLabel = identity.matchedProduct
      ? identity.matchedProduct.baseUnit ?? identity.matchedProduct.unit ?? baseUnit
      : baseUnit;
    const conversionFactor = 1;
    const parsedNewVat = parseNullableVatPercent(newVatPercent);
    if (!parsedNewVat.isValid) {
      setFormError('% thuế VAT phải nằm trong khoảng 0 đến 100 (hoặc để trống).');
      return;
    }

    setFormError(null);
    const newRow: PurchaseOrderItem = {
      productId:
        identity.matchedProduct &&
        identity.conflictReason !== 'sku_barcode_split_conflict'
          ? identity.matchedProduct.id
          : '',
      sku: cleanSku || identity.matchedProduct?.sku || '',
      barcode: cleanBarcode || identity.matchedProduct?.barcode || '',
      productName: cleanName,
      unitLabel,
      conversionFactor,
      quantity: qty,
      unitCost,
      manualUnitCost: unitCost > 0,
      discountPercent,
      discountAmount,
      netUnitCost,
      sellingPrice,
      lineTotal,
      isNewProduct: identity.isNewProduct,
      identityConfirmed: false,
      newProductCategoryId: identity.isNewProduct ? newCategoryId || null : null,
      newProductBarcode:
        identity.isNewProduct && cleanBarcode ? cleanBarcode : undefined,
      newProductBrand: identity.isNewProduct
        ? newBrand.trim() || undefined
        : undefined,
      newProductBaseUnit: identity.isNewProduct ? baseUnit : undefined,
      newProductUnit: identity.isNewProduct ? packUnit : undefined,
      newProductConversionRate: identity.isNewProduct ? convRate : undefined,
      newProductImageUrls: identity.isNewProduct
        ? parseImageUrlsInput(newImageUrlsText)
        : undefined,
      newProductVatPercent: identity.isNewProduct ? parsedNewVat.value : null,
    };

    const onlyOneEmptyRow =
      draftItems.length === 1 &&
      !draftItems[0].productId &&
      !draftItems[0].isNewProduct &&
      !draftItems[0].sku.trim() &&
      !(draftItems[0].barcode ?? '').trim() &&
      !draftItems[0].productName.trim();
    const nextRows = onlyOneEmptyRow ? [newRow] : [...draftItems, newRow];
    const insertedRowIdx = nextRows.length - 1;
    setDraftItems(nextRows);
    setRowSearchMap((prevMap) => ({
      ...prevMap,
      [insertedRowIdx]: cleanName,
    }));

    if (identity.hasCatalogConflict) {
      setFeedback(
        identity.conflictMessage ??
          'Mã hàng hoặc Mã vạch đã tồn tại trong kho với tên khác. Cần xác nhận lại hoặc sửa trước khi hoàn tất.',
      );
      setIsConflictModalOpen(true);
    }

    setNewSku('');
    setNewName('');
    setNewBarcode('');
    setNewBrand('');
    setNewVatPercent('');
    setNewImageUrlsText('');
    setDraftQty('1');
    setDraftUnitCost('0');
    setDraftDiscountPercent('0');
    setDraftDiscountAmount('0');
    setDraftSellingPrice('0');
    setIsNewProductDrawerOpen(false);
  };

  const handleUpdateDraftRow = (
    idx: number,
    patch: {
      quantity?: number;
      unitCost?: number;
      discountPercent?: number;
      discountAmount?: number;
      sellingPrice?: number;
    },
  ) => {
    setDraftItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const nextQty =
          patch.quantity !== undefined
            ? Math.max(1, Math.round(Number(patch.quantity) || 1))
            : item.quantity;
        const nextUnitCost =
          patch.unitCost !== undefined
            ? Math.max(0, Math.round(Number(patch.unitCost) || 0))
            : item.unitCost;
        const nextManualUnitCost =
          patch.unitCost !== undefined
            ? nextUnitCost > 0
            : item.manualUnitCost;

        let nextDiscountPct = item.discountPercent;
        let nextDiscountAmt = item.discountAmount;

        if (patch.discountPercent !== undefined) {
          const synced = syncDiscountFromPercent(
            nextUnitCost,
            patch.discountPercent,
          );
          nextDiscountPct = synced.discountPercent;
          nextDiscountAmt = synced.discountAmount;
        } else if (patch.discountAmount !== undefined) {
          const synced = syncDiscountFromAmount(
            nextUnitCost,
            Math.round(Number(patch.discountAmount) || 0),
          );
          nextDiscountPct = synced.discountPercent;
          nextDiscountAmt = synced.discountAmount;
        } else if (patch.unitCost !== undefined) {
          const synced = syncDiscountFromPercent(
            nextUnitCost,
            item.discountPercent,
          );
          nextDiscountPct = synced.discountPercent;
          nextDiscountAmt = synced.discountAmount;
        }

        const { netUnitCost, lineTotal } = computePurchaseLineTotal(
          nextQty,
          nextUnitCost,
          nextDiscountAmt,
        );

        return {
          ...item,
          quantity: nextQty,
          unitCost: nextUnitCost,
          manualUnitCost: nextManualUnitCost,
          discountPercent: nextDiscountPct,
          discountAmount: nextDiscountAmt,
          netUnitCost,
          sellingPrice:
            patch.sellingPrice !== undefined
              ? Math.max(0, Math.round(Number(patch.sellingPrice) || 0))
              : item.sellingPrice,
          lineTotal,
        };
      }),
    );
  };

  const shiftRowIndexMapAfterRemove = <T,>(
    prev: Record<number, T>,
    removedIdx: number,
  ): Record<number, T> => {
    const next: Record<number, T> = {};
    Object.entries(prev).forEach(([k, v]) => {
      const numKey = Number(k);
      if (numKey < removedIdx) next[numKey] = v;
      else if (numKey > removedIdx) next[numKey - 1] = v;
    });
    return next;
  };

  const handleRemoveDraftItem = (idx: number) => {
    setActiveSearchRowIdx(null);
    setRowSearchMap((prev) => shiftRowIndexMapAfterRemove(prev, idx));
    setCustomUomRowMap((prev) => shiftRowIndexMapAfterRemove(prev, idx));
    setQtyInputMap((prev) => shiftRowIndexMapAfterRemove(prev, idx));
    setConversionInputMap((prev) => shiftRowIndexMapAfterRemove(prev, idx));
    setDiscountPctInputMap((prev) => shiftRowIndexMapAfterRemove(prev, idx));
    setDraggedDraftRowIdx(null);
    setDragOverDraftRowIdx(null);
    setDraftItems((prev) => {
      const filtered = prev.filter((_, i) => i !== idx);
      return filtered.length > 0 ? filtered : [createEmptyPurchaseDraftRow()];
    });
  };

  const handleDropDraftRow = (targetIdx: number) => {
    const fromIdx = draggedDraftRowIdx;
    setDraggedDraftRowIdx(null);
    setDragOverDraftRowIdx(null);
    if (
      fromIdx === null ||
      fromIdx === targetIdx ||
      fromIdx < 0 ||
      targetIdx < 0 ||
      fromIdx >= draftItems.length ||
      targetIdx >= draftItems.length
    ) {
      return;
    }
    const rowCount = draftItems.length;
    setActiveSearchRowIdx(null);
    setRowSearchMap((prev) =>
      remapRowIndexMapAfterReorder(prev, rowCount, fromIdx, targetIdx),
    );
    setCustomUomRowMap((prev) =>
      remapRowIndexMapAfterReorder(prev, rowCount, fromIdx, targetIdx),
    );
    setQtyInputMap((prev) =>
      remapRowIndexMapAfterReorder(prev, rowCount, fromIdx, targetIdx),
    );
    setConversionInputMap((prev) =>
      remapRowIndexMapAfterReorder(prev, rowCount, fromIdx, targetIdx),
    );
    setDiscountPctInputMap((prev) =>
      remapRowIndexMapAfterReorder(prev, rowCount, fromIdx, targetIdx),
    );
    setDraftItems((prev) => reorderArrayByIndex(prev, fromIdx, targetIdx));
  };

  const handleImportExcelFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const buffer = await file.arrayBuffer();
    const parsed = parsePurchaseImportWorkbook(
      buffer,
      file.name,
      products,
      latestCostMap,
    );
    if (parsed.errorMessage || parsed.items.length === 0) {
      setFormError(
        parsed.errorMessage ?? 'Không đọc được mặt hàng nào từ file.',
      );
      return;
    }

    setFormError(null);
    const hasOnlyEmptyRow =
      draftItems.length === 1 &&
      !draftItems[0].productId &&
      !draftItems[0].isNewProduct &&
      !draftItems[0].sku.trim() &&
      !(draftItems[0].barcode ?? '').trim() &&
      !draftItems[0].productName.trim();
    const base = hasOnlyEmptyRow ? [] : draftItems;
    const nextItems = [...base, ...parsed.items];
    const nextMap: Record<number, string> = {};
    nextItems.forEach((it, index) => {
      if (it.productName) nextMap[index] = it.productName;
    });
    setDraftItems(nextItems);
    setRowSearchMap(nextMap);
    setCustomUomRowMap({});
    setQtyInputMap({});
    setConversionInputMap({});
    setDiscountPctInputMap({});
    const combinedConflicts = evaluatePurchaseDraftConflicts(nextItems, products);
    const conflictSuffix =
      parsed.conflictCount > 0 || combinedConflicts.length > 0
        ? `, ${Math.max(parsed.conflictCount, combinedConflicts.length)} dòng trùng mã nhưng khác tên/mã vạch cần xác nhận lại`
        : '';
    setFeedback(
      `Đã nhập ${parsed.items.length} dòng từ "${file.name}" (${parsed.matchedCount} khớp mã, ${parsed.newProductCount} hàng mới${conflictSuffix}).`,
    );
    if (parsed.conflictCount > 0 || combinedConflicts.length > 0) {
      setIsConflictModalOpen(true);
    }
  };

  const handleAddPurchasePresetFee = (label: string) => {
    setDraftExtraFees((prev) => {
      const current = normalizeExtraFees(prev);
      if (current.some((f) => f.label.toLowerCase() === label.toLowerCase())) {
        return current;
      }
      return [...current, { label, amount: 0 }];
    });
  };

  const handleAddPurchaseCustomFee = () => {
    const cleanLabel = customFeeLabel.trim() || 'Phụ phí khác';
    const cleanAmount = Math.max(
      0,
      Math.round(Number(customFeeAmount.replace(/[^\d]/g, '')) || 0),
    );
    if (!customFeeLabel.trim() && cleanAmount <= 0) return;
    setDraftExtraFees((prev) => [
      ...normalizeExtraFees(prev),
      { label: cleanLabel, amount: cleanAmount },
    ]);
    setCustomFeeLabel('');
    setCustomFeeAmount('');
  };

  const handleUpdatePurchaseFeeAmount = (idx: number, rawVal: string) => {
    const cleanAmount = Math.max(
      0,
      Math.round(Number(rawVal.replace(/[^\d]/g, '')) || 0),
    );
    setDraftExtraFees((prev) =>
      normalizeExtraFees(prev).map((fee, i) =>
        i === idx ? { ...fee, amount: cleanAmount } : fee,
      ),
    );
  };

  const handleRemovePurchaseFee = (idx: number) => {
    setDraftExtraFees((prev) =>
      normalizeExtraFees(prev).filter((_, i) => i !== idx),
    );
  };

  const openNewPurchaseOrder = (prefilledItems: PurchaseOrderItem[] = []) => {
    setSubTab('receipts');
    setActiveDraftId(null);
    setEditingPurchaseOrder(null);
    setPreservedEditSupplierName('');
    const initialMode: SupplierSelectMode =
      suppliers.length > 0 ? 'existing' : 'new';
    setIsPoCodeManual(false);
    setPoCode(generatePurchaseCode(new Date(), null, existingPoCodes));
    setSupplierMode(initialMode);
    setSelectedSupplierId('');
    setNewSupName('');
    setNewSupShortName('');
    setNewSupTaxCode('');
    setNewSupPhone('');
    setNewSupAddress('');
    setNewSupArea('');
    setNewSupPaymentTerms('');
    setNewSupBankAccount('');
    setNewSupBankName('');
    setNewSupEmail('');
    setNewSupCategory('');
    setNewSupNotes('');
    setNote('');
    setUpdateCostPrice(true);
    const initialRows =
      prefilledItems.length > 0
        ? prefilledItems
        : [createEmptyPurchaseDraftRow()];
    setDraftItems(initialRows);
    const initialSearchMap: Record<number, string> = {};
    initialRows.forEach((it, idx) => {
      if (it.productName) initialSearchMap[idx] = it.productName;
    });
    setRowSearchMap(initialSearchMap);
    setCustomUomRowMap({});
    setQtyInputMap({});
    setConversionInputMap({});
    setDiscountPctInputMap({});
    setDraggedDraftRowIdx(null);
    setDragOverDraftRowIdx(null);
    setActiveSearchRowIdx(null);
    setPendingCompletionSummary(null);
    setIsConflictModalOpen(false);
    setIsNewProductDrawerOpen(false);
    setDraftExtraFees([]);
    setCustomFeeLabel('');
    setCustomFeeAmount('');
    setIsPaidManual(false);
    setAutoCreatePaymentVoucher(true);
    setPurchasePaymentMethod('cash');
    setFormError(null);
    setDraftQty('1');
    setDraftUnitCost('0');
    setDraftDiscountPercent('0');
    setDraftDiscountAmount('0');
    setDiscountDriver('percent');
    setDraftSellingPrice('0');
    setNewVatPercent('');
    setNewImageUrlsText('');
    setIsCreateOpen(true);
  };

  const handleSavePurchaseDraft = () => {
    const hasMeaningfulSupplier =
      supplierMode === 'existing'
        ? Boolean(selectedSupplierId)
        : Boolean(newSupName.trim() || newSupPhone.trim());
    if (
      filledDraftItemsCount === 0 &&
      !hasMeaningfulSupplier &&
      !note.trim() &&
      draftExtraFees.length === 0
    ) {
      setFormError(
        'Vui lòng nhập ít nhất 1 mặt hàng hoặc thông tin phiếu trước khi lưu tạm.',
      );
      return;
    }

    const customUomRows = Object.entries(customUomRowMap)
      .filter(([, enabled]) => Boolean(enabled))
      .map(([idxStr]) => Number(idxStr));

    const draftSupplierName =
      supplierMode === 'existing'
        ? suppliers.find((s) => s.id === selectedSupplierId)?.shortName ||
          suppliers.find((s) => s.id === selectedSupplierId)?.name ||
          null
        : newSupShortName.trim() || newSupName.trim() || null;

    const { drafts } = upsertPurchaseOrderDraft({
      id: activeDraftId ?? undefined,
      poCode:
        poCode.trim() ||
        generatePurchaseCode(new Date(), draftSupplierName, existingPoCodes),
      supplierMode,
      selectedSupplierId,
      newSupplier: {
        name: newSupName,
        shortName: newSupShortName,
        taxCode: newSupTaxCode,
        phone: newSupPhone,
        address: newSupAddress,
        area: newSupArea,
        paymentTerms: newSupPaymentTerms,
        bankAccount: newSupBankAccount,
        bankName: newSupBankName,
        email: newSupEmail,
        supplyCategory: newSupCategory,
        notes: newSupNotes,
      },
      note,
      updateCostPrice,
      items: draftItems,
      extraFees: normalizeExtraFees(draftExtraFees),
      paidAmountInput,
      isPaidManual,
      autoCreatePaymentVoucher,
      purchasePaymentMethod,
      customUomRows,
    });

    setSavedDrafts(drafts);
    setActiveDraftId(null);
    setIsConflictModalOpen(false);
    setPendingCompletionSummary(null);
    setIsCreateOpen(false);
    setFormError(null);
    setFeedback(
      `Đã lưu tạm phiếu nhập ${poCode.trim() || 'mới'} (${filledDraftItemsCount} mặt hàng). Tồn kho chưa thay đổi cho tới khi bạn hoàn tất nhập hàng.`,
    );
  };

  const handleResumePurchaseDraft = (draft: PurchaseOrderDraft) => {
    setSubTab('receipts');
    setActiveDraftId(draft.id);
    setEditingPurchaseOrder(null);
    setPreservedEditSupplierName('');
    setPoCode(draft.poCode);
    setIsPoCodeManual(true);
    setSupplierMode(draft.supplierMode);
    setSelectedSupplierId(draft.selectedSupplierId);
    setNewSupName(draft.newSupplier.name);
    setNewSupShortName(draft.newSupplier.shortName);
    setNewSupTaxCode(draft.newSupplier.taxCode);
    setNewSupPhone(draft.newSupplier.phone);
    setNewSupAddress(draft.newSupplier.address);
    setNewSupArea(draft.newSupplier.area);
    setNewSupPaymentTerms(draft.newSupplier.paymentTerms);
    setNewSupBankAccount(draft.newSupplier.bankAccount);
    setNewSupBankName(draft.newSupplier.bankName);
    setNewSupEmail(draft.newSupplier.email);
    setNewSupCategory(draft.newSupplier.supplyCategory);
    setNewSupNotes(draft.newSupplier.notes);
    setNote(draft.note);
    setUpdateCostPrice(draft.updateCostPrice);
    const restoredItems =
      draft.items.length > 0 ? draft.items : [createEmptyPurchaseDraftRow()];
    setDraftItems(restoredItems);
    const restoredSearchMap: Record<number, string> = {};
    restoredItems.forEach((it, idx) => {
      if (it.productName) restoredSearchMap[idx] = it.productName;
    });
    setRowSearchMap(restoredSearchMap);
    const restoredCustomUom: Record<number, boolean> = {};
    (draft.customUomRows ?? []).forEach((rowIdx) => {
      restoredCustomUom[rowIdx] = true;
    });
    setCustomUomRowMap(restoredCustomUom);
    setQtyInputMap({});
    setConversionInputMap({});
    setDiscountPctInputMap({});
    setDraggedDraftRowIdx(null);
    setDragOverDraftRowIdx(null);
    setDraftExtraFees(normalizeExtraFees(draft.extraFees));
    setCustomFeeLabel('');
    setCustomFeeAmount('');
    setPaidAmountInput(draft.paidAmountInput ?? '0');
    setIsPaidManual(Boolean(draft.isPaidManual));
    setAutoCreatePaymentVoucher(draft.autoCreatePaymentVoucher ?? true);
    setPurchasePaymentMethod(draft.purchasePaymentMethod ?? 'cash');
    setActiveSearchRowIdx(null);
    setPendingCompletionSummary(null);
    setIsConflictModalOpen(false);
    setIsNewProductDrawerOpen(false);
    setFormError(null);
    setIsCreateOpen(true);
  };

  const handleOpenEditPurchaseOrder = (po: PurchaseOrderRecord) => {
    const editCheck = canEditPurchaseOrder(po);
    if (!editCheck.editable) {
      setFeedback(editCheck.reason ?? 'Không thể chỉnh sửa phiếu nhập hàng này.');
      return;
    }

    const hydrated = buildPurchaseEditHydrationState({
      purchaseOrder: po,
      products,
      suppliers,
      cashVouchers,
    });

    setSubTab('receipts');
    setActiveDraftId(null);
    setEditingPurchaseOrder(po);
    setPreservedEditSupplierName(hydrated.preservedSupplierName);
    setPoCode(hydrated.poCode);
    setIsPoCodeManual(true);
    setSupplierMode('existing');
    setSelectedSupplierId(hydrated.selectedSupplierId);
    setNewSupName('');
    setNewSupShortName('');
    setNewSupTaxCode('');
    setNewSupPhone('');
    setNewSupAddress('');
    setNewSupArea('');
    setNewSupPaymentTerms('');
    setNewSupBankAccount('');
    setNewSupBankName('');
    setNewSupEmail('');
    setNewSupCategory('');
    setNewSupNotes('');
    setNote(hydrated.note);
    setUpdateCostPrice(true);
    const initialRows =
      hydrated.items.length > 0
        ? hydrated.items
        : [createEmptyPurchaseDraftRow()];
    setDraftItems(initialRows);
    const initialSearchMap: Record<number, string> = {};
    initialRows.forEach((it, idx) => {
      if (it.productName) initialSearchMap[idx] = it.productName;
    });
    setRowSearchMap(initialSearchMap);
    setCustomUomRowMap({});
    setQtyInputMap({});
    setConversionInputMap({});
    setDiscountPctInputMap({});
    setDraggedDraftRowIdx(null);
    setDragOverDraftRowIdx(null);
    setDraftExtraFees(hydrated.extraFees);
    setCustomFeeLabel('');
    setCustomFeeAmount('');
    setPaidAmountInput(hydrated.paidAmountInput);
    setIsPaidManual(hydrated.isPaidManual);
    setAutoCreatePaymentVoucher(hydrated.autoCreatePaymentVoucher);
    setPurchasePaymentMethod(hydrated.purchasePaymentMethod);
    setActiveSearchRowIdx(null);
    setPendingCompletionSummary(null);
    setIsConflictModalOpen(false);
    setIsNewProductDrawerOpen(false);
    setFormError(null);
    setDraftQty('1');
    setDraftUnitCost('0');
    setDraftDiscountPercent('0');
    setDraftDiscountAmount('0');
    setDiscountDriver('percent');
    setDraftSellingPrice('0');
    setNewVatPercent('');
    setNewImageUrlsText('');
    setIsCreateOpen(true);
    requestAnimationFrame(() => {
      formContainerRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  };

  const handleDeletePurchaseDraft = (draftId: string) => {
    const nextDrafts = removePurchaseOrderDraft(draftId);
    setSavedDrafts(nextDrafts);
    if (activeDraftId === draftId) {
      setActiveDraftId(null);
    }
    setFeedback('Đã xóa phiếu nhập lưu tạm.');
  };

  const handleExportPurchaseDraft = (draft: PurchaseOrderDraft) => {
    const exported = exportPurchaseOrderDraftToExcel(draft, suppliers);
    if (!exported) {
      setFeedback(
        `Phiếu lưu tạm ${draft.poCode} chưa có dòng hàng hóa hợp lệ để xuất Excel.`,
      );
      return;
    }
    setFeedback(`Đã xuất Excel phiếu nhập lưu tạm ${draft.poCode}.`);
  };

  const triggerHighlightNeedRow = (productId: string) => {
    setHighlightedNeedRowId(productId);
    if (highlightNeedTimerRef.current !== null) {
      window.clearTimeout(highlightNeedTimerRef.current);
    }
    highlightNeedTimerRef.current = window.setTimeout(() => {
      setHighlightedNeedRowId((prev) => (prev === productId ? null : prev));
      highlightNeedTimerRef.current = null;
    }, 1500);
  };

  const handleSelectBlankNeedProduct = (product: Product) => {
    const visualIds = sortedNeedImportCandidates.map((c) => c.product.id);
    const fullIds = [
      ...visualIds,
      ...needImportCandidates
        .map((c) => c.product.id)
        .filter((id) => !visualIds.includes(id)),
    ];
    const { nextState, wasMerged } = selectNeedImportRowProduct({
      state: needWorkspace,
      currentCandidateIds: fullIds,
      productId: product.id,
    });
    setNeedWorkspace(nextState);
    setNeedImportSortRules([]);
    setNeedPickerSearch('');
    setConfirmClearAllNeeds(false);
    triggerHighlightNeedRow(product.id);
    if (wasMerged) {
      const existingRow = resolvedNeedRows.find(
        (r) => r.product.id === product.id,
      );
      setFeedback(
        `Đã gộp "${product.name}" (giữ nguyên SL ${existingRow?.quantity ?? 1}) và chuyển xuống cuối danh sách.`,
      );
    }
    window.requestAnimationFrame(() => {
      blankNeedInputRef.current?.focus();
    });
  };

  const handleRemoveNeedImportRow = (productId: string) => {
    setNeedWorkspace((prev) => dismissNeedImportRow({ state: prev, productId }));
    setConfirmClearAllNeeds(false);
  };

  const handleConfirmClearAllNeeds = () => {
    const currentIds = needImportCandidates.map((c) => c.product.id);
    setNeedWorkspace((prev) =>
      clearAllNeedImportRows({
        state: prev,
        currentCandidateIds: currentIds,
      }),
    );
    setNeedImportSortRules([]);
    setConfirmClearAllNeeds(false);
    setFeedback('Đã xóa sạch danh sách hàng cần nhập.');
  };

  const handleRestoreSuggestedNeeds = () => {
    setNeedWorkspace((prev) => ({
      ...prev,
      dismissedProductIds: [],
    }));
    setConfirmClearAllNeeds(false);
    setFeedback('Đã khôi phục các dòng hàng gợi ý.');
  };

  const handleDropNeedRow = (targetProductId: string) => {
    if (!draggedNeedRowId || draggedNeedRowId === targetProductId) {
      setDraggedNeedRowId(null);
      setDragOverNeedRowId(null);
      return;
    }
    const visualIds = sortedNeedImportCandidates.map((c) => c.product.id);
    const fullIds = [
      ...visualIds,
      ...needImportCandidates
        .map((c) => c.product.id)
        .filter((id) => !visualIds.includes(id)),
    ];
    const nextOrder = reorderNeedImportRowIds(
      fullIds,
      draggedNeedRowId,
      targetProductId,
    );
    setNeedWorkspace((prev) => ({
      ...prev,
      rowOrderIds: nextOrder,
    }));
    setNeedImportSortRules([]);
    triggerHighlightNeedRow(draggedNeedRowId);
    setDraggedNeedRowId(null);
    setDragOverNeedRowId(null);
  };

  const handleCreatePurchaseFromSelectedNeeds = () => {
    if (checkedNeedRows.length === 0) return;
    const prefilled: PurchaseOrderItem[] = checkedNeedRows.map((row) => {
      const baseLabel =
        row.product.baseUnit?.trim() || row.product.unit?.trim() || 'Cái';
      const resolvedPricing = resolveUnitPricingForPack({
        latestPricing: latestPricingMap.get(row.product.id),
        fallbackBaseCost: row.lastImportPrice,
        conversionFactor: 1,
      });
      const { netUnitCost, lineTotal } = computePurchaseLineTotal(
        row.quantity,
        resolvedPricing.unitCost,
        resolvedPricing.discountAmount,
      );
      return {
        productId: row.product.id,
        sku: row.product.sku,
        barcode: row.product.barcode ?? '',
        productName: row.product.name,
        unitLabel: baseLabel,
        conversionFactor: 1,
        quantity: row.quantity,
        unitCost: resolvedPricing.unitCost,
        discountPercent: resolvedPricing.discountPercent,
        discountAmount: resolvedPricing.discountAmount,
        netUnitCost,
        sellingPrice: row.product.price,
        lineTotal,
        isNewProduct: false,
        identityConfirmed: false,
      };
    });
    openNewPurchaseOrder(prefilled);
  };

  const handleCommitProductStockBounds = async (
    product: Product,
    overrideMinStr?: string,
    overrideMaxStr?: string,
  ) => {
    const draft = stockBoundsDraftMap[product.id];
    const minStr =
      overrideMinStr !== undefined
        ? overrideMinStr
        : draft?.min !== undefined
          ? draft.min
          : formatStockBoundInput(product.minStock);
    const maxStr =
      overrideMaxStr !== undefined
        ? overrideMaxStr
        : draft?.max !== undefined
          ? draft.max
          : formatStockBoundInput(product.maxStock);

    const nextMin = parseNullableStockBound(minStr);
    const nextMax = parseNullableStockBound(maxStr);
    const currentMin =
      product.minStock !== null && product.minStock !== undefined
        ? Number(product.minStock)
        : null;
    const currentMax =
      product.maxStock !== null && product.maxStock !== undefined
        ? Number(product.maxStock)
        : null;

    if (nextMin === currentMin && nextMax === currentMax) {
      if (draft) {
        setStockBoundsDraftMap((prev) => {
          const copy = { ...prev };
          delete copy[product.id];
          return copy;
        });
      }
      return;
    }

    setSavingBoundsId(product.id);
    try {
      const res = await updateProductStockBounds(product.id, nextMin, nextMax);
      if (res.errorMessage) {
        setFeedback(`Lỗi lưu tồn nhỏ nhất / lớn nhất (${product.sku}): ${res.errorMessage}`);
        return;
      }
      setStockBoundsDraftMap((prev) => {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      });
      setFeedback(`Đã lưu tồn nhỏ nhất / lớn nhất cho ${product.name}.`);
      await (onRefreshProducts ?? onRefresh)();
    } finally {
      setSavingBoundsId((prev) => (prev === product.id ? null : prev));
    }
  };

  const proceedToCompletionSummary = () => {
    const cleanCode = poCode.trim();
    if (!cleanCode) {
      setFormError('Vui lòng nhập Mã phiếu nhập.');
      return;
    }
    if (
      purchaseOrders.some(
        (existing) =>
          existing.id !== editingPurchaseOrder?.id &&
          existing.poCode.trim().toUpperCase() === cleanCode.toUpperCase(),
      )
    ) {
      setFormError(`Mã đơn nhập "${cleanCode}" đã tồn tại ở phiếu khác.`);
      return;
    }
    if (supplierMode === 'new' && !newSupName.trim()) {
      setFormError('Vui lòng nhập Tên nhà cung cấp mới (hoặc chuyển sang chọn NCC cũ).');
      return;
    }

    if (draftConflicts.length > 0) {
      setFormError(
        `Còn ${draftConflicts.length} dòng bị trùng Mã hàng / Mã vạch nhưng khác Tên hàng hoặc chéo mã. Vui lòng xác nhận lại, đổi tên hàng hoặc sửa mã hàng / mã vạch.`,
      );
      setIsConflictModalOpen(true);
      return;
    }

    const validItems: PurchaseOrderItem[] = [];
    for (let idx = 0; idx < draftItems.length; idx += 1) {
      const item = draftItems[idx];
      const typedSearch = (rowSearchMap[idx] ?? '').trim();
      const hasBarcode = Boolean((item.barcode ?? item.newProductBarcode ?? '').trim());
      const isUntouchedBlank =
        !item.productId &&
        !item.isNewProduct &&
        !item.sku.trim() &&
        !hasBarcode &&
        !item.productName.trim() &&
        !typedSearch;
      if (isUntouchedBlank) continue;

      if (!item.isNewProduct && !item.productId) {
        setFormError(
          `Dòng #${idx + 1} ("${typedSearch || 'Chưa chọn'}") chưa chọn mặt hàng từ danh sách. Vui lòng chọn mặt hàng hoặc xóa dòng.`,
        );
        return;
      }
      if (item.isNewProduct && (!item.sku.trim() || !item.productName.trim())) {
        setFormError(
          `Dòng #${idx + 1} là hàng mới nhưng còn thiếu Mã hàng (SKU) hoặc Tên hàng hóa.`,
        );
        return;
      }
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
        setFormError(
          `Số lượng nhập tại dòng #${idx + 1} (${item.productName || item.sku}) phải lớn hơn 0.`,
        );
        return;
      }
      validItems.push(item);
    }

    if (validItems.length === 0) {
      setFormError('Vui lòng chọn ít nhất 1 mặt hàng vào phiếu nhập hàng.');
      return;
    }

    const normalizedFees = normalizeExtraFees(draftExtraFees);
    const summary = analyzePurchaseCompletionSummary({
      items: validItems,
      extraFees: normalizedFees,
      products,
      latestCostMap,
    });
    const resolvedPaidAmount = isPaidManual
      ? Math.min(
          summary.totalAmount,
          Math.max(0, Math.round(Number(paidAmountInput) || 0)),
        )
      : summary.totalAmount;
    const resolvedSupplierLabel =
      supplierMode === 'new'
        ? newSupName.trim()
        : selectedSupplier?.name ??
          (editingPurchaseOrder && preservedEditSupplierName
            ? preservedEditSupplierName
            : 'Chưa chọn NCC');

    setFormError(null);
    setActiveSearchRowIdx(null);
    setIsConflictModalOpen(false);
    setPendingCompletionSummary({
      summary,
      paidAmount: resolvedPaidAmount,
      poCode: poCode.trim(),
      supplierName: resolvedSupplierLabel,
    });
  };

  const handleCreatePurchaseOrder = (e: FormEvent) => {
    e.preventDefault();
    proceedToCompletionSummary();
  };

  const handleConfirmCompletePurchaseOrder = async () => {
    if (!pendingCompletionSummary || isSubmitting) return;
    const { summary, paidAmount: resolvedPaidAmount } = pendingCompletionSummary;

    setFormError(null);
    setIsSubmitting(true);
    try {
      let resolvedSupplierId: string | null = null;
      let resolvedSupplierName = '';

      if (supplierMode === 'new') {
        const supRes = await upsertAdminSupplier({
          name: newSupName.trim(),
          shortName: newSupShortName.trim() || null,
          taxCode: newSupTaxCode.trim() || null,
          phone: newSupPhone.trim(),
          address: newSupAddress.trim(),
          area: newSupArea.trim() || null,
          paymentTerms: newSupPaymentTerms.trim() || null,
          bankAccount: newSupBankAccount.trim() || null,
          bankName: newSupBankName.trim() || null,
          email: newSupEmail.trim() || null,
          supplyCategory: newSupCategory.trim() || null,
          notes: newSupNotes.trim(),
        });
        if (supRes.errorMessage || !supRes.supplier) {
          setPendingCompletionSummary(null);
          setFormError(
            supRes.errorMessage ?? 'Không thể lưu nhà cung cấp mới.',
          );
          return;
        }
        resolvedSupplierId = supRes.supplier.id;
        resolvedSupplierName = supRes.supplier.name;
      } else if (selectedSupplier) {
        resolvedSupplierId = selectedSupplier.id;
        resolvedSupplierName = selectedSupplier.name;
      } else if (editingPurchaseOrder && preservedEditSupplierName.trim()) {
        resolvedSupplierId = null;
        resolvedSupplierName = preservedEditSupplierName.trim();
      }

      const normalizedFees = normalizeExtraFees(draftExtraFees);

      if (editingPurchaseOrder) {
        const updateRes = await updatePurchaseOrderInSupabase({
          poId: editingPurchaseOrder.id ?? '',
          poCode,
          supplierId: resolvedSupplierId,
          supplierName: resolvedSupplierName,
          note,
          updateCostPrice,
          items: summary.consolidatedItems,
          extraFees: normalizedFees,
          paidAmount: resolvedPaidAmount,
          autoCreateVoucher: autoCreatePaymentVoucher,
          paymentMethod: purchasePaymentMethod,
        });

        if (!updateRes.ok) {
          setPendingCompletionSummary(null);
          setFormError(
            updateRes.errorMessage ?? 'Không thể cập nhật đơn nhập hàng.',
          );
          return;
        }

        const stockReconcileSuffix =
          editingPurchaseOrder.stockAdded === false
            ? ' (phiếu chưa nhập kho nên tồn kho chưa thay đổi)'
            : ', đã tự động đối soát tồn kho';
        const voucherUpdateSuffix =
          autoCreatePaymentVoucher && updateRes.voucherCode
            ? ` và cập nhật phiếu chi ${updateRes.voucherCode} (${formatVnd(resolvedPaidAmount)})`
            : '';

        setPendingCompletionSummary(null);
        setIsConflictModalOpen(false);
        setIsCreateOpen(false);
        setEditingPurchaseOrder(null);
        setPreservedEditSupplierName('');
        setDraftItems([createEmptyPurchaseDraftRow()]);
        setRowSearchMap({});
        setCustomUomRowMap({});
        setQtyInputMap({});
        setConversionInputMap({});
        setDraftExtraFees([]);
        setFeedback(
          `Đã cập nhật đơn nhập hàng ${poCode.trim()}${stockReconcileSuffix}${voucherUpdateSuffix}.`,
        );
        await Promise.all([
          onRefresh(),
          onRefreshProducts?.(),
          onRefreshCashbook?.(),
          supplierMode === 'new' ? onRefreshSuppliers() : Promise.resolve(),
        ]);
        return;
      }

      const res = await createPurchaseOrderInSupabase({
        poCode,
        supplierId: resolvedSupplierId,
        supplierName: resolvedSupplierName,
        note,
        updateCostPrice,
        items: summary.consolidatedItems,
        extraFees: normalizedFees,
        paidAmount: resolvedPaidAmount,
        autoCreateVoucher: autoCreatePaymentVoucher,
        paymentMethod: purchasePaymentMethod,
      });

      if (!res.ok) {
        setPendingCompletionSummary(null);
        setFormError(res.errorMessage ?? 'Không thể tạo đơn nhập hàng.');
        return;
      }

      let voucherFeedbackSuffix = '';
      if (autoCreatePaymentVoucher && resolvedPaidAmount > 0) {
        if (res.createdVoucherInRpc) {
          if (res.voucherCode) {
            voucherFeedbackSuffix = ` và lập phiếu chi ${res.voucherCode} (${formatVnd(resolvedPaidAmount)})`;
          }
          await onRefreshCashbook?.();
        } else {
          const autoVoucherCode = generateVoucherCode(
            'payment',
            new Date(),
            cashVouchers.map((v) => v.voucherCode),
            resolvedSupplierName,
          );
          const voucherRes = await createCashVoucherInSupabase({
            voucherCode: autoVoucherCode,
            voucherType: 'payment',
            category: 'purchase_expense',
            amount: resolvedPaidAmount,
            paymentMethod: purchasePaymentMethod,
            supplierId: resolvedSupplierId,
            purchaseOrderId: res.poId ?? null,
            relatedCode: poCode.trim(),
            counterpartyName: resolvedSupplierName || 'Nhà cung cấp',
            note: `Thanh toán khi nhập phiếu ${poCode.trim()}`,
          });
          if (!voucherRes.errorMessage && voucherRes.voucherCode) {
            voucherFeedbackSuffix = ` và lập phiếu chi ${voucherRes.voucherCode} (${formatVnd(resolvedPaidAmount)})`;
            await onRefreshCashbook?.();
          } else if (voucherRes.errorMessage) {
            voucherFeedbackSuffix = ` (lưu ý chưa tự lập được phiếu chi: ${voucherRes.errorMessage})`;
          }
        }
      }

      if (activeDraftId) {
        setSavedDrafts(removePurchaseOrderDraft(activeDraftId));
        setActiveDraftId(null);
      }
      setPendingCompletionSummary(null);
      setIsConflictModalOpen(false);
      setIsCreateOpen(false);
      setDraftItems([createEmptyPurchaseDraftRow()]);
      setRowSearchMap({});
      setCustomUomRowMap({});
      setQtyInputMap({});
      setConversionInputMap({});
      setDraftExtraFees([]);
      setFeedback(
        supplierMode === 'new'
          ? `Đã tạo nhà cung cấp "${resolvedSupplierName}", lưu đơn nhập hàng ${poCode.trim()}${voucherFeedbackSuffix}.`
          : `Đã lưu đơn nhập hàng ${poCode.trim()}, cập nhật tồn kho${voucherFeedbackSuffix}.`,
      );
      await Promise.all([
        onRefresh(),
        onRefreshProducts?.(),
        supplierMode === 'new' ? onRefreshSuppliers() : Promise.resolve(),
      ]);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Supplier modal handlers
  const openCreateSupplier = () => {
    setSupplierForm(EMPTY_SUPPLIER_FORM);
    setSupplierError(null);
    setConfirmDeleteSupplierId(null);
    setIsSupplierModalOpen(true);
  };

  const openEditSupplier = (supplier: SupplierRecord) => {
    setSupplierForm({
      id: supplier.id,
      name: supplier.name,
      shortName: supplier.shortName ?? '',
      taxCode: supplier.taxCode ?? '',
      phone: supplier.phone,
      address: supplier.address,
      area: supplier.area ?? '',
      paymentTerms: supplier.paymentTerms ?? '',
      bankAccount: supplier.bankAccount ?? '',
      bankName: supplier.bankName ?? '',
      email: supplier.email ?? '',
      supplyCategory: supplier.supplyCategory ?? '',
      notes: supplier.notes,
    });
    setSupplierError(null);
    setConfirmDeleteSupplierId(null);
    setIsSupplierModalOpen(true);
  };

  const handleSaveSupplier = async (e: FormEvent) => {
    e.preventDefault();
    if (!supplierForm.name.trim()) {
      setSupplierError('Vui lòng nhập Tên nhà cung cấp.');
      return;
    }
    setSupplierError(null);
    setIsSavingSupplier(true);
    try {
      const res = await upsertAdminSupplier({
        id: supplierForm.id,
        name: supplierForm.name,
        shortName: supplierForm.shortName.trim() || null,
        taxCode: supplierForm.taxCode.trim() || null,
        phone: supplierForm.phone,
        address: supplierForm.address,
        area: supplierForm.area.trim() || null,
        paymentTerms: supplierForm.paymentTerms.trim() || null,
        bankAccount: supplierForm.bankAccount.trim() || null,
        bankName: supplierForm.bankName.trim() || null,
        email: supplierForm.email.trim() || null,
        supplyCategory: supplierForm.supplyCategory.trim() || null,
        notes: supplierForm.notes,
      });
      if (res.errorMessage) {
        setSupplierError(res.errorMessage);
        return;
      }
      setIsSupplierModalOpen(false);
      setFeedback(
        supplierForm.id
          ? `Đã cập nhật nhà cung cấp "${supplierForm.name.trim()}".`
          : `Đã thêm nhà cung cấp "${supplierForm.name.trim()}".`,
      );
      await onRefreshSuppliers();
    } finally {
      setIsSavingSupplier(false);
    }
  };

  const handleDeleteSupplier = async (supplier: SupplierRecord) => {
    const res = await deleteAdminSupplier(supplier.id);
    setConfirmDeleteSupplierId(null);
    if (!res.ok) {
      setSupplierError(res.errorMessage ?? 'Không thể xóa nhà cung cấp.');
      return;
    }
    setIsSupplierModalOpen(false);
    setFeedback(`Đã xóa nhà cung cấp "${supplier.name}".`);
    await onRefreshSuppliers();
  };

  const editingSupplierDebt = supplierForm.id
    ? supplierDebtMap.get(supplierForm.id) ?? null
    : null;

  const editingSupplierOrders = useMemo(() => {
    if (!supplierForm.id) return [];
    return purchaseOrders
      .filter((po) => po.supplierId === supplierForm.id)
      .slice(0, 5);
  }, [purchaseOrders, supplierForm.id]);

  return (
    <div id="purchases-management" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Nhập hàng &amp; Nhà cung cấp
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            Lập phiếu nhập kho, nhập file Excel/CSV, chọn hàng cần nhập và quản lý danh bạ nhà cung cấp.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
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

          {subTab === 'receipts' ? (
            <button
              type="button"
              onClick={() => openNewPurchaseOrder()}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <PackagePlus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Tạo đơn nhập hàng</span>
            </button>
          ) : subTab === 'need-import' ? (
            <button
              type="button"
              disabled={checkedNeedRows.length === 0}
              onClick={() => exportNeedImportToExcel(
                checkedNeedRows.map((row) => ({
                  sku: row.product.sku,
                  barcode: row.product.barcode,
                  name: row.product.name,
                  quantity: row.quantity,
                  lastImportPrice: row.lastImportPrice,
                })),
              )}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Xuất Excel ({checkedNeedRows.length})</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={openCreateSupplier}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Thêm nhà cung cấp</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <p className="text-xs font-medium text-slate-500">Tổng số đơn nhập</p>
          <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
            {historyStats.totalReceipts}
          </p>
        </div>
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <p className="text-xs font-medium text-slate-500">Tổng giá trị nhập kho</p>
          <p className="mt-1 font-display text-xl sm:text-2xl font-bold text-blue-700 tabular-nums">
            {formatVnd(historyStats.totalImportValue)}
          </p>
        </div>
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <p className="text-xs font-medium text-slate-500">Còn nợ nhà cung cấp</p>
          <p
            className={`mt-1 font-display text-xl sm:text-2xl font-bold tabular-nums ${
              historyStats.totalPayable > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {formatVnd(historyStats.totalPayable)}
          </p>
        </div>
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <p className="text-xs font-medium text-slate-500">Nhà cung cấp</p>
          <p className="mt-1 font-display text-2xl font-bold text-emerald-700 tabular-nums">
            {suppliers.length}
          </p>
        </div>
      </div>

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

      {/* Sub-tabs: Phiếu nhập hàng | Chọn hàng cần nhập | Nhà cung cấp */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setSubTab('receipts')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            subTab === 'receipts'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <PackagePlus className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Phiếu nhập hàng ({purchaseOrders.length})</span>
        </button>

        <button
          type="button"
          data-testid="purchases-need-import-tab"
          onClick={() => setSubTab('need-import')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            subTab === 'need-import'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <ClipboardList className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Chọn hàng cần nhập ({needImportCandidates.length})</span>
        </button>

        <button
          type="button"
          data-testid="purchases-suppliers-tab"
          onClick={() => setSubTab('suppliers')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            subTab === 'suppliers'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Building2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Nhà cung cấp ({suppliers.length})</span>
        </button>
      </div>

      {subTab === 'receipts' ? (
        <>
          {userRole === 'admin' && (
            <AdminExcelToolbar<CreatePurchaseOrderInput>
              entityLabel="phiếu nhập hàng"
              onDownloadTemplate={downloadPurchaseOrdersTemplateExcel}
              onExportExcel={() => exportPurchaseOrdersToExcel(purchaseOrders)}
              exportCount={purchaseOrders.length}
              parseImportFile={(data, fileName) =>
                parsePurchaseOrdersImportWorkbook(
                  data,
                  fileName,
                  products,
                  suppliers,
                  purchaseOrders,
                )
              }
              previewColumns={[
                { label: 'Mã phiếu' },
                { label: 'Nhà cung cấp' },
                { label: 'Số dòng', align: 'right' },
                { label: 'Tổng tiền', align: 'right' },
                { label: 'Đã trả', align: 'right' },
              ]}
              getPreviewCells={(row) => [
                row.poCode,
                row.supplierName || '—',
                String(row.items.length),
                formatVnd(calculatePurchaseSummary(row.items, row.extraFees).totalAmount),
                formatVnd(row.paidAmount ?? 0),
              ]}
              onCommitImport={async (rows) => {
                let successCount = 0;
                let errorCount = 0;
                const errors: string[] = [];
                for (let idx = 0; idx < rows.length; idx++) {
                  const row = rows[idx];
                  const res = await createPurchaseOrderInSupabase({
                    ...row,
                    autoCreateVoucher: (row.paidAmount ?? 0) > 0,
                    paymentMethod: 'cash',
                  });
                  if (res.errorMessage) {
                    errorCount += 1;
                    errors.push(`Dòng ${idx + 1} (${row.poCode}): ${res.errorMessage}`);
                  } else {
                    successCount += 1;
                  }
                }
                if (successCount > 0) {
                  await onRefresh();
                  await onRefreshCashbook?.();
                }
                return { successCount, errorCount, errors };
              }}
            />
          )}

          {savedDrafts.length > 0 && (
            <div
              data-testid="saved-purchase-drafts-panel"
              className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-amber-950">
                    Phiếu nhập lưu tạm ({savedDrafts.length})
                  </h3>
                </div>
                <span className="text-xs text-amber-900">
                  Chưa cộng vào tồn kho hay công nợ NCC
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {savedDrafts.map((draft) => {
                  const filledCount = draft.items.filter((it) =>
                    Boolean(
                      it.productId ||
                        it.isNewProduct ||
                        it.sku.trim() ||
                        (it.barcode ?? it.newProductBarcode ?? '').trim() ||
                        it.productName.trim(),
                    ),
                  ).length;
                  const estSummary = calculatePurchaseSummary(
                    draft.items,
                    draft.extraFees,
                  );
                  const draftSupplierName =
                    draft.supplierMode === 'new'
                      ? draft.newSupplier.name.trim() || 'NCC mới'
                      : suppliers.find((s) => s.id === draft.selectedSupplierId)
                          ?.name || 'Chưa chọn NCC';
                  const savedTimeLabel = new Date(
                    draft.savedAtIso,
                  ).toLocaleString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    day: '2-digit',
                    month: '2-digit',
                  });

                  return (
                    <div
                      key={draft.id}
                      className={`p-3 bg-white border rounded-xl flex flex-col justify-between gap-2.5 ${
                        activeDraftId === draft.id
                          ? 'border-blue-400 ring-1 ring-blue-200'
                          : 'border-amber-200'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-slate-900">
                            {draft.poCode}
                          </span>
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 bg-amber-100 border border-amber-200 rounded">
                            Lưu lúc {savedTimeLabel}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 truncate">
                          NCC: <strong>{draftSupplierName}</strong>
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {filledCount} mặt hàng · Tạm tính:{' '}
                          <strong className="text-blue-700">
                            {formatVnd(estSummary.totalAmount)}
                          </strong>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => handleExportPurchaseDraft(draft)}
                          disabled={filledCount === 0}
                          data-testid={`export-purchase-draft-${draft.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Xuất Excel</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePurchaseDraft(draft.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Xóa tạm</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResumePurchaseDraft(draft)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Tiếp tục nhập</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {isCreateOpen && (
            <div
              ref={formContainerRef}
              data-testid="purchase-order-editor"
              className="bg-white border border-blue-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    {editingPurchaseOrder
                      ? `Chỉnh sửa phiếu nhập ${editingPurchaseOrder.poCode}`
                      : activeDraftId
                        ? 'Tiếp tục phiếu nhập lưu tạm'
                        : 'Phiếu nhập hàng mới'}
                  </h3>
                  {editingPurchaseOrder && (
                    <span className="px-2 py-0.5 text-[11px] font-semibold text-blue-900 bg-blue-100 border border-blue-300 rounded">
                      Đang sửa phiếu đã lưu
                    </span>
                  )}
                  {!editingPurchaseOrder && activeDraftId && (
                    <span className="px-2 py-0.5 text-[11px] font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded">
                      Đang sửa bản tạm
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsConflictModalOpen(false);
                    setIsCreateOpen(false);
                    setEditingPurchaseOrder(null);
                    setPreservedEditSupplierName('');
                  }}
                  aria-label="Đóng phiếu nhập hàng"
                  className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {editingPurchaseOrder && (
                <div
                  role="status"
                  className={`px-3.5 py-2.5 rounded-xl border text-xs ${
                    editingPurchaseOrder.stockAdded === false
                      ? 'bg-amber-50 border-amber-200 text-amber-950'
                      : 'bg-blue-50/80 border-blue-200 text-blue-950'
                  }`}
                >
                  {editingPurchaseOrder.stockAdded === false
                    ? 'Phiếu này đang ở trạng thái chưa nhập kho — chỉnh sửa sẽ cập nhật thông tin phiếu, công nợ và mặt hàng, tồn kho chưa thay đổi cho tới khi xác nhận nhận hàng.'
                    : 'Khi xác nhận lưu sửa, hệ thống tự động đối soát chênh lệch số lượng vào tồn kho, cập nhật giá vốn/giá bán (nếu bật) và đồng bộ phiếu chi tự động tương ứng.'}
                </div>
              )}

              <form
                noValidate
                onSubmit={(e) => void handleCreatePurchaseOrder(e)}
                className="space-y-5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Mã đơn nhập *
                    </label>
                    <input
                      type="text"
                      required
                      value={poCode}
                      onChange={(e) => {
                        setPoCode(e.target.value);
                        setIsPoCodeManual(true);
                      }}
                      placeholder="N6C140830"
                      className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Ghi chú đơn nhập
                    </label>
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Ghi chú công nợ, ngày giao..."
                      className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                {/* Supplier picker or inline creation */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Thông tin Nhà cung cấp
                    </p>

                    <div className="inline-flex p-1 bg-slate-200/80 rounded-lg">
                      <button
                        type="button"
                        onClick={() => {
                          setSupplierMode('existing');
                          refreshAutoPoCode(
                            'existing',
                            selectedSupplierId,
                            newSupShortName,
                            newSupName,
                          );
                        }}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          supplierMode === 'existing'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Chọn NCC có sẵn ({suppliers.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSupplierMode('new');
                          refreshAutoPoCode(
                            'new',
                            selectedSupplierId,
                            newSupShortName,
                            newSupName,
                          );
                        }}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          supplierMode === 'new'
                            ? 'bg-blue-700 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        + Nhập NCC mới
                      </button>
                    </div>
                  </div>

                  {supplierMode === 'existing' ? (
                    <div className="space-y-2">
                      <select
                        aria-label="Chọn nhà cung cấp có sẵn"
                        value={selectedSupplierId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setSelectedSupplierId(nextId);
                          refreshAutoPoCode(
                            'existing',
                            nextId,
                            newSupShortName,
                            newSupName,
                          );
                        }}
                        className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
                      >
                        <option value="">
                          -- Chọn nhà cung cấp (hoặc để trống) --
                        </option>
                        {suppliers.map((sup) => (
                          <option key={sup.id} value={sup.id}>
                            {sup.shortName ? `[${sup.shortName}] ` : ''}
                            {sup.name}
                            {sup.phone ? ` · ${sup.phone}` : ''}
                            {sup.address ? ` (${sup.address})` : ''}
                          </option>
                        ))}
                      </select>

                      {editingPurchaseOrder &&
                        !selectedSupplier &&
                        preservedEditSupplierName && (
                          <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                            <span>
                              NCC hiện lưu trên phiếu:{' '}
                              <strong>{preservedEditSupplierName}</strong> (sẽ giữ nguyên tên này nếu bạn không chọn lại NCC từ danh bạ)
                            </span>
                            <button
                              type="button"
                              onClick={() => setPreservedEditSupplierName('')}
                              className="text-[11px] font-semibold text-amber-900 hover:underline cursor-pointer"
                            >
                              Bỏ tên NCC cũ
                            </button>
                          </div>
                        )}

                      {selectedSupplier && (
                        <div className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                          {selectedSupplier.shortName && (
                            <span>
                              Viết tắt:{' '}
                              <strong className="font-mono text-blue-700">
                                {selectedSupplier.shortName}
                              </strong>
                            </span>
                          )}
                          <span>
                            SĐT:{' '}
                            <strong className="font-mono text-slate-800">
                              {selectedSupplier.phone || 'Chưa có'}
                            </strong>
                          </span>
                          {selectedSupplier.taxCode && (
                            <span>
                              MST:{' '}
                              <strong className="font-mono text-slate-800">
                                {selectedSupplier.taxCode}
                              </strong>
                            </span>
                          )}
                          <span>
                            Địa chỉ:{' '}
                            <strong className="text-slate-800">
                              {selectedSupplier.address || 'Chưa có'}
                            </strong>
                          </span>
                          {selectedSupplier.bankAccount && (
                            <span>
                              STK:{' '}
                              <strong className="font-mono text-slate-800">
                                {selectedSupplier.bankAccount}
                              </strong>
                              {selectedSupplier.bankName
                                ? ` (${selectedSupplier.bankName})`
                                : ''}
                            </span>
                          )}
                          {selectedSupplier.supplyCategory && (
                            <span>Loại hàng: {selectedSupplier.supplyCategory}</span>
                          )}
                          {selectedSupplier.notes && (
                            <span>Ghi chú: {selectedSupplier.notes}</span>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Tên nhà cung cấp *
                        </label>
                        <input
                          type="text"
                          value={newSupName}
                          onChange={(e) => {
                            const val = e.target.value;
                            setNewSupName(val);
                            refreshAutoPoCode(
                              'new',
                              selectedSupplierId,
                              newSupShortName,
                              val,
                            );
                          }}
                          placeholder="VD: Tổng kho Hồng Hà"
                          className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Tên viết tắt (tạo mã NH)
                        </label>
                        <input
                          type="text"
                          value={newSupShortName}
                          onChange={(e) => {
                            const val = e.target.value;
                            setNewSupShortName(val);
                            refreshAutoPoCode(
                              'new',
                              selectedSupplierId,
                              val,
                              newSupName,
                            );
                          }}
                          placeholder="VD: HH"
                          className="w-full min-h-[40px] px-3 py-2 text-sm font-mono uppercase bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Số điện thoại
                        </label>
                        <input
                          type="tel"
                          value={newSupPhone}
                          onChange={(e) => setNewSupPhone(e.target.value)}
                          placeholder="0912345678"
                          className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Mã số thuế
                        </label>
                        <input
                          type="text"
                          value={newSupTaxCode}
                          onChange={(e) => setNewSupTaxCode(e.target.value)}
                          placeholder="0101234567"
                          className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Email
                        </label>
                        <input
                          type="email"
                          value={newSupEmail}
                          onChange={(e) => setNewSupEmail(e.target.value)}
                          placeholder="kinhdoanh@ncc.vn"
                          className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Số tài khoản
                        </label>
                        <input
                          type="text"
                          value={newSupBankAccount}
                          onChange={(e) => setNewSupBankAccount(e.target.value)}
                          placeholder="1903..."
                          className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Ngân hàng &amp; chi nhánh
                        </label>
                        <input
                          type="text"
                          value={newSupBankName}
                          onChange={(e) => setNewSupBankName(e.target.value)}
                          placeholder="Techcombank - CN Hà Nội"
                          className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Loại hàng cung cấp
                        </label>
                        <input
                          type="text"
                          value={newSupCategory}
                          onChange={(e) => setNewSupCategory(e.target.value)}
                          placeholder="Giấy in, Bút, Vở..."
                          className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Địa chỉ
                        </label>
                        <input
                          type="text"
                          value={newSupAddress}
                          onChange={(e) => setNewSupAddress(e.target.value)}
                          placeholder="Số nhà, đường, quận..."
                          className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Khu vực
                        </label>
                        <input
                          type="text"
                          value={newSupArea}
                          onChange={(e) => setNewSupArea(e.target.value)}
                          placeholder="VD: Hà Nội, Miền Bắc..."
                          className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Điều khoản thanh toán
                        </label>
                        <input
                          type="text"
                          value={newSupPaymentTerms}
                          onChange={(e) => setNewSupPaymentTerms(e.target.value)}
                          placeholder="VD: Công nợ 15 ngày..."
                          className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div className="sm:col-span-2 lg:col-span-4">
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Ghi chú NCC
                        </label>
                        <input
                          type="text"
                          value={newSupNotes}
                          onChange={(e) => setNewSupNotes(e.target.value)}
                          placeholder="Chiết khấu, lịch giao hàng..."
                          className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                        Danh sách hàng lẻ nhập kho
                      </p>
                      <p className="text-xs text-slate-500">
                        Nhập tên, SKU hoặc mã vạch trực tiếp trong từng dòng để chọn sản phẩm; giá nhập và giá bán sẽ tự động điền và chỉ cập nhật vào kho khi xác nhận hoàn tất.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={excelInputRef}
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={(e) => void handleImportExcelFile(e)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => excelInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Nhập từ Excel / CSV</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsNewProductDrawerOpen((prev) => {
                            const next = !prev;
                            if (next) {
                              setDraftQty('1');
                              setDraftUnitCost('0');
                              setDraftDiscountPercent('0');
                              setDraftDiscountAmount('0');
                              setDiscountDriver('percent');
                              setDraftSellingPrice('0');
                            }
                            return next;
                          });
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                          isNewProductDrawerOpen
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-800 hover:bg-slate-100 border-slate-300'
                        }`}
                      >
                        <PackagePlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>+ Tạo hàng mới ngay</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleAddBlankRetailRow}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded-lg transition-colors cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>+ Thêm dòng hàng lẻ</span>
                      </button>
                    </div>
                  </div>

                  {isNewProductDrawerOpen && (
                    <div className="p-4 bg-slate-50 border border-blue-200 rounded-xl space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-blue-900">
                          Tạo nhanh hàng hóa mới vào phiếu
                        </p>
                        <button
                          type="button"
                          onClick={() => setIsNewProductDrawerOpen(false)}
                          aria-label="Đóng khung tạo hàng mới"
                          className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Mã hàng (SKU) *
                          </label>
                          <input
                            type="text"
                            value={newSku}
                            onChange={(e) => setNewSku(e.target.value)}
                            placeholder="VD: VPP-MOI-01"
                            className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="new-product-barcode"
                            className="block text-xs font-medium text-slate-700 mb-1"
                          >
                            Mã vạch (Barcode)
                          </label>
                          <input
                            id="new-product-barcode"
                            type="text"
                            value={newBarcode}
                            onChange={(e) => setNewBarcode(e.target.value)}
                            placeholder="Quét hoặc nhập mã vạch (893...)"
                            className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Tên hàng hóa mới *
                          </label>
                          <input
                            type="text"
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            placeholder="VD: Bút dạ quang Pastel hộp 6 cây"
                            className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Nhóm hàng
                          </label>
                          <select
                            value={newCategoryId}
                            onChange={(e) => setNewCategoryId(e.target.value)}
                            className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                          >
                            <option value="">-- Chọn nhóm hàng --</option>
                            {categories.map((cat) => (
                              <option key={cat.id} value={cat.id}>
                                {cat.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Thương hiệu
                          </label>
                          <input
                            type="text"
                            value={newBrand}
                            onChange={(e) => setNewBrand(e.target.value)}
                            placeholder="Thiên Long, Hồng Hà..."
                            className="w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                          />
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-700 mb-1">
                              ĐVT cơ bản
                            </label>
                            <input
                              type="text"
                              value={newBaseUnit}
                              onChange={(e) => setNewBaseUnit(e.target.value)}
                              className="w-full min-h-[40px] px-2.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-700 mb-1">
                              ĐVT quy cách
                            </label>
                            <input
                              type="text"
                              value={newUnit}
                              onChange={(e) => setNewUnit(e.target.value)}
                              className="w-full min-h-[40px] px-2.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-700 mb-1">
                              Quy đổi
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={newConversionRate}
                              onChange={(e) =>
                                setNewConversionRate(
                                  sanitizeDecimalDraftInput(e.target.value, {
                                    maxDecimals: 2,
                                  }),
                                )
                              }
                              className="w-full min-h-[40px] px-2.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Giá bán gồm thuế (đ) *
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={draftSellingPrice}
                            onChange={(e) =>
                              setDraftSellingPrice(
                                e.target.value.replace(/[^\d]/g, ''),
                              )
                            }
                            onBlur={() => {
                              if (draftSellingPrice === '') {
                                setDraftSellingPrice('0');
                              }
                            }}
                            className={`w-full min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-semibold text-blue-700 ${NO_SPINNER_CLASS}`}
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="new-product-vat"
                            className="block text-xs font-medium text-slate-700 mb-1"
                          >
                            Thuế VAT (%) <span className="font-normal text-slate-400">(không cộng thêm)</span>
                          </label>
                          <input
                            id="new-product-vat"
                            type="text"
                            inputMode="decimal"
                            value={newVatPercent}
                            onChange={(e) =>
                              setNewVatPercent(
                                sanitizePercentDraftInput(e.target.value),
                              )
                            }
                            placeholder="Theo nhóm hàng"
                            className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                          />
                        </div>

                        <div className="sm:col-span-2 lg:col-span-3">
                          <ProductImageUploader
                            sku={newSku}
                            imageUrlsText={newImageUrlsText}
                            onChangeImageUrlsText={setNewImageUrlsText}
                            compact
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-end pt-2 border-t border-slate-200/80">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Số lượng nhập
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={draftQty}
                            onChange={(e) =>
                              setDraftQty(e.target.value.replace(/[^\d]/g, ''))
                            }
                            onBlur={() => {
                              if (!draftQty || parseInt(draftQty, 10) < 1) {
                                setDraftQty('1');
                              }
                            }}
                            className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Đơn giá nhập (đ)
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={draftUnitCost}
                            onChange={(e) => handleDraftUnitCostChange(e.target.value)}
                            onBlur={() => {
                              if (draftUnitCost === '') {
                                setDraftUnitCost('0');
                              }
                            }}
                            className={`w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg ${NO_SPINNER_CLASS}`}
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Giảm giá %
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={draftDiscountPercent}
                            onChange={(e) =>
                              handleDraftDiscountPercentChange(e.target.value)
                            }
                            placeholder="0"
                            className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Giảm giá (đ) (trên ĐV)
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={draftDiscountAmount}
                            onChange={(e) =>
                              handleDraftDiscountAmountChange(e.target.value)
                            }
                            onBlur={() => {
                              if (draftDiscountAmount === '') {
                                setDraftDiscountAmount('0');
                              }
                            }}
                            className={`w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg ${NO_SPINNER_CLASS}`}
                          />
                        </div>

                        <div>
                          <button
                            type="button"
                            onClick={handleAddNewProductToDraft}
                            className="w-full min-h-[40px] px-3 py-2 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                          >
                            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>Thêm hàng mới</span>
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                        <div>
                          Đơn giá nhập sau giảm:{' '}
                          <strong className="text-slate-900 tabular-nums">
                            {formatVnd(previewLine.netUnitCost)}
                          </strong>
                          {' · '}Thành tiền dòng:{' '}
                          <strong className="text-blue-700 tabular-nums">
                            {formatVnd(previewLine.lineTotal)}
                          </strong>
                        </div>
                        {(newSku.trim() || newBarcode.trim()) && (
                          <div>
                            {newDrawerIdentity.isNewProduct && !newDrawerIdentity.hasCatalogConflict ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded">
                                <Check className="w-3 h-3" aria-hidden="true" />
                                Mã mới — tạo thành Hàng mới
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded">
                                <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                                {newDrawerIdentity.conflictMessage ??
                                  `Trùng với "${newDrawerIdentity.matchedProduct?.name ?? ''}" trong kho`}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {draftConflicts.length > 0 && (
                    <div
                      role="alert"
                      data-testid="purchase-conflict-banner"
                      className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle
                          className="w-4 h-4 text-amber-700 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <div>
                          <p className="font-bold">
                            Phát hiện {draftConflicts.length} dòng trùng Mã hàng / Mã vạch nhưng khác Tên hàng hoặc chéo mã
                          </p>
                          <p className="text-amber-900 mt-0.5">
                            Chỉ tính là hàng mới nếu Mã hàng hoặc Mã vạch đều mới. Vui lòng xác nhận lại, đổi tên hàng, hoặc sửa trực tiếp Mã hàng / Mã vạch ở bảng bên dưới.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsConflictModalOpen(true)}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Kiểm tra &amp; Xác nhận ({draftConflicts.length})
                      </button>
                    </div>
                  )}

                  <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[1060px] text-left border-collapse text-sm">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                            <th className="py-2.5 px-2 text-center w-14">#</th>
                            <th className="py-2.5 px-2.5 w-36">Mã hàng / Mã vạch</th>
                            <th className="py-2.5 px-2.5 min-w-[230px]">Mặt hàng (gõ tên / mã hàng)</th>
                            <th className="py-2.5 px-2.5 min-w-[165px]">ĐVT &amp; Quy đổi</th>
                            <th className="py-2.5 px-2 text-right w-20">SL</th>
                            <th className="py-2.5 px-2.5 text-right w-40">Đơn giá nhập / Giá bán</th>
                            <th className="py-2.5 px-2.5 text-right w-36">Giảm giá (% / đ)</th>
                            <th className="py-2.5 px-2.5 text-right w-28">Thành tiền</th>
                            <th className="py-2.5 px-2 text-right w-10">Xóa</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {draftItems.map((item, idx) => {
                            const matchedProd = item.productId
                              ? productByIdMap.get(item.productId)
                              : undefined;
                            const rowPackOptions = matchedProd
                              ? getEffectivePurchasePackOptions(matchedProd)
                              : [];
                            const exactPackIndex = rowPackOptions.findIndex(
                              (opt) =>
                                Math.abs(opt.factor - item.conversionFactor) <
                                  0.001 &&
                                opt.label.trim().toLowerCase() ===
                                  item.unitLabel.trim().toLowerCase(),
                            );
                            const isCustomUomMode =
                              Boolean(customUomRowMap[idx]) ||
                              !matchedProd ||
                              rowPackOptions.length === 0 ||
                              exactPackIndex === -1;
                            const rowSearchValue =
                              rowSearchMap[idx] ??
                              (item.productId ? item.productName : '');
                            const baseUnitName =
                              matchedProd?.baseUnit ??
                              matchedProd?.unit ??
                              item.newProductBaseUnit ??
                              item.unitLabel;
                            const oldPricing = matchedProd
                              ? latestPricingMap.get(matchedProd.id)
                              : undefined;
                            const oldImportCost = matchedProd
                              ? oldPricing?.baseNetCost ??
                                matchedProd.costPrice ??
                                0
                              : 0;
                            const oldBaseGrossCost = oldPricing
                              ? Math.round(oldPricing.baseGrossCost)
                              : 0;
                            const oldBaseDiscountAmt = oldPricing
                              ? Math.round(oldPricing.baseDiscountAmount)
                              : 0;
                            const oldHasDiscount =
                              Boolean(oldPricing?.hasHistory) &&
                              oldBaseGrossCost > 0 &&
                              (oldBaseDiscountAmt > 0 ||
                                (oldPricing?.discountPercent ?? 0) > 0);
                            const oldDiscountLabel = oldPricing
                              ? oldPricing.discountPercent > 0
                                ? `${formatVnNumber(oldPricing.discountPercent, {
                                    maximumFractionDigits: 2,
                                  })}%`
                                : formatVnd(oldBaseDiscountAmt)
                              : '';
                            const isDraggingDraftRow =
                              draggedDraftRowIdx === idx;
                            const isDragOverDraftRow =
                              dragOverDraftRowIdx === idx &&
                              draggedDraftRowIdx !== null &&
                              draggedDraftRowIdx !== idx;
                            const dragOverBorderClass = isDragOverDraftRow
                              ? draggedDraftRowIdx < idx
                                ? 'border-b-2 border-b-blue-600 bg-blue-50/60'
                                : 'border-t-2 border-t-blue-600 bg-blue-50/60'
                              : '';
                            const rowConflict = draftConflictByRow.get(idx);
                            const rowBarcodeValue =
                              item.barcode ??
                              item.newProductBarcode ??
                              matchedProd?.barcode ??
                              '';

                            return (
                              <tr
                                key={`draft-row-${idx}`}
                                data-testid={`purchase-draft-row-${idx}`}
                                draggable
                                onDragStart={(e) => {
                                  setActiveSearchRowIdx(null);
                                  setDraggedDraftRowIdx(idx);
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', String(idx));
                                }}
                                onDragOver={(e) => {
                                  if (draggedDraftRowIdx === null) return;
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'move';
                                  if (dragOverDraftRowIdx !== idx) {
                                    setDragOverDraftRowIdx(idx);
                                  }
                                }}
                                onDragLeave={() => {
                                  if (dragOverDraftRowIdx === idx) {
                                    setDragOverDraftRowIdx(null);
                                  }
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  handleDropDraftRow(idx);
                                }}
                                onDragEnd={() => {
                                  setDraggedDraftRowIdx(null);
                                  setDragOverDraftRowIdx(null);
                                }}
                                className={`align-top transition-colors ${
                                  dragOverBorderClass ||
                                  (rowConflict ? 'bg-amber-50/60' : '')
                                } ${isDraggingDraftRow ? 'opacity-40' : ''}`}
                              >
                                <td className="py-2.5 px-1.5 text-center text-xs text-slate-500 tabular-nums pt-3.5">
                                  <div
                                    title="Kéo thả để sắp xếp dòng"
                                    aria-label={`Kéo thả sắp xếp dòng ${idx + 1}`}
                                    className="inline-flex items-center justify-center gap-0.5 text-slate-400 hover:text-slate-700 cursor-grab active:cursor-grabbing select-none"
                                  >
                                    <GripVertical className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                    <span className="text-slate-500">{idx + 1}</span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-2.5 w-36">
                                  <div className="space-y-1.5">
                                    <input
                                      type="text"
                                      value={item.sku}
                                      aria-label={`Mã hàng dòng ${idx + 1}`}
                                      placeholder="Mã hàng..."
                                      onChange={(e) =>
                                        handleUpdateDraftRowIdentity(idx, {
                                          sku: e.target.value,
                                        })
                                      }
                                      className={`w-full min-h-[30px] px-2 py-1 text-xs font-mono uppercase rounded-lg border focus:outline-2 focus:outline-blue-700 ${
                                        rowConflict
                                          ? 'bg-white border-amber-400 text-amber-950'
                                          : 'bg-white border-slate-300 text-slate-900'
                                      }`}
                                    />
                                    <input
                                      type="text"
                                      value={rowBarcodeValue}
                                      aria-label={`Mã vạch dòng ${idx + 1}`}
                                      placeholder="Mã vạch..."
                                      onChange={(e) =>
                                        handleUpdateDraftRowIdentity(idx, {
                                          barcode: e.target.value,
                                        })
                                      }
                                      className={`w-full min-h-[30px] px-2 py-1 text-xs font-mono rounded-lg border focus:outline-2 focus:outline-blue-700 ${
                                        rowConflict
                                          ? 'bg-white border-amber-400 text-amber-950'
                                          : 'bg-white border-slate-300 text-slate-900'
                                      }`}
                                    />
                                  </div>
                                </td>
                                <td className="py-2.5 px-2.5 min-w-[230px]">
                                  <div className="space-y-1">
                                    <div className="relative">
                                      <Search
                                        className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                                        aria-hidden="true"
                                      />
                                      <input
                                        ref={(el) => {
                                          rowInputRefs.current[idx] = el;
                                        }}
                                        type="text"
                                        value={
                                          item.isNewProduct || rowConflict
                                            ? item.productName
                                            : rowSearchValue
                                        }
                                        aria-label={`Tìm hoặc nhập tên mặt hàng dòng ${idx + 1}`}
                                        placeholder={
                                          item.isNewProduct || rowConflict
                                            ? 'Nhập tên hàng hóa...'
                                            : 'Gõ tên, SKU hoặc mã vạch...'
                                        }
                                        onFocus={(e) => {
                                          if (!item.isNewProduct && !rowConflict) {
                                            openInlineRowDropdown(idx, e.currentTarget);
                                          }
                                        }}
                                        onChange={(e) =>
                                          handleRowSearchInputChange(
                                            idx,
                                            e.target.value,
                                          )
                                        }
                                        onKeyDown={(e) => {
                                          if (item.isNewProduct || rowConflict) return;
                                          if (e.key === 'Escape') {
                                            setActiveSearchRowIdx(null);
                                            return;
                                          }
                                          if (e.key === 'ArrowDown') {
                                            e.preventDefault();
                                            if (activeSearchRowIdx !== idx) {
                                              openInlineRowDropdown(
                                                idx,
                                                e.currentTarget,
                                              );
                                            } else if (
                                              activeRowSearchResults.length > 0
                                            ) {
                                              setHighlightedOptionIdx((prev) =>
                                                (prev + 1) %
                                                activeRowSearchResults.length,
                                              );
                                            }
                                            return;
                                          }
                                          if (e.key === 'ArrowUp') {
                                            e.preventDefault();
                                            if (activeRowSearchResults.length > 0) {
                                              setHighlightedOptionIdx((prev) =>
                                                (prev -
                                                  1 +
                                                  activeRowSearchResults.length) %
                                                activeRowSearchResults.length,
                                              );
                                            }
                                            return;
                                          }
                                          if (e.key === 'Enter') {
                                            const q = rowSearchValue
                                              .trim()
                                              .toLowerCase();
                                            const exactMatch = q
                                              ? products.find(
                                                  (p) =>
                                                    p.sku
                                                      .trim()
                                                      .toLowerCase() === q ||
                                                    (p.barcode ?? '')
                                                      .trim()
                                                      .toLowerCase() === q,
                                                )
                                              : undefined;
                                            if (exactMatch) {
                                              e.preventDefault();
                                              handleSelectProductForRow(
                                                idx,
                                                exactMatch,
                                              );
                                              return;
                                            }
                                            if (
                                              activeSearchRowIdx === idx &&
                                              activeRowSearchResults.length > 0
                                            ) {
                                              e.preventDefault();
                                              const picked =
                                                activeRowSearchResults[
                                                  highlightedOptionIdx
                                                ] ?? activeRowSearchResults[0];
                                              if (picked) {
                                                handleSelectProductForRow(
                                                  idx,
                                                  picked,
                                                );
                                              }
                                            }
                                          }
                                        }}
                                        className={`w-full min-h-[34px] pl-8 pr-7 py-1 text-xs rounded-lg border transition-colors focus:outline-2 focus:outline-blue-700 ${
                                          rowConflict
                                            ? 'bg-white border-amber-400 font-medium text-amber-950'
                                            : item.productId || item.isNewProduct
                                              ? 'bg-white border-slate-300 font-medium text-slate-900'
                                              : 'bg-blue-50/40 border-blue-300 text-slate-900 placeholder:text-slate-400'
                                        }`}
                                      />
                                      {(rowSearchValue ||
                                        item.productId ||
                                        item.isNewProduct ||
                                        item.sku ||
                                        rowBarcodeValue) && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleClearRowProductSelection(idx)
                                          }
                                          aria-label={`Xóa mặt hàng dòng ${idx + 1}`}
                                          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>

                                    {rowConflict ? (
                                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded">
                                          <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                                          Cần xác nhận / sửa
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => setIsConflictModalOpen(true)}
                                          className="font-semibold text-blue-700 hover:underline cursor-pointer"
                                        >
                                          Xử lý ngay
                                        </button>
                                      </div>
                                    ) : item.isNewProduct ? (
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded">
                                          Hàng mới
                                        </span>
                                        {item.newProductVatPercent !== null &&
                                          item.newProductVatPercent !== undefined && (
                                            <span className="px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded">
                                              VAT {item.newProductVatPercent}%
                                            </span>
                                          )}
                                      </div>
                                    ) : matchedProd ? (
                                      <p className="font-mono text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2">
                                        <span>
                                          Tồn:{' '}
                                          {formatVnNumber(matchedProd.stock, {
                                            maximumFractionDigits: 2,
                                          })}{' '}
                                          {baseUnitName}
                                        </span>
                                        {oldImportCost > 0 && (
                                          <span>
                                            · Nhập cũ: {formatVnd(oldImportCost)}
                                            {oldHasDiscount && (
                                              <span className="text-slate-400">
                                                {' '}
                                                (gốc {formatVnd(oldBaseGrossCost)} · CK{' '}
                                                {oldDiscountLabel})
                                              </span>
                                            )}
                                          </span>
                                        )}
                                        {item.identityConfirmed && (
                                          <span className="px-1.5 py-0.5 font-sans text-[10px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded">
                                            Đã xác nhận
                                          </span>
                                        )}
                                      </p>
                                    ) : (
                                      <p className="text-[11px] text-slate-400">
                                        Chọn SP từ danh sách hoặc nhập Mã hàng/Mã vạch mới
                                      </p>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-2.5 min-w-[165px] text-xs text-slate-600">
                                  {!isCustomUomMode && matchedProd && rowPackOptions.length > 0 ? (
                                    <div className="space-y-1">
                                      <select
                                        aria-label={`Đơn vị nhập dòng ${idx + 1}`}
                                        value={String(Math.max(0, exactPackIndex))}
                                        onChange={(e) => {
                                          if (e.target.value === '__custom__') {
                                            handleEnableCustomUom(idx);
                                          } else {
                                            handleChangeRowPack(
                                              idx,
                                              Number(e.target.value),
                                            );
                                          }
                                        }}
                                        className="w-full min-h-[32px] px-2 py-1 text-xs bg-white border border-slate-300 rounded-lg text-slate-800"
                                      >
                                        {rowPackOptions.map((opt, pIdx) => (
                                          <option
                                            key={`${opt.label}-${opt.factor}`}
                                            value={String(pIdx)}
                                          >
                                            {opt.label} (x{formatVnNumber(opt.factor, { maximumFractionDigits: 2 })})
                                          </option>
                                        ))}
                                        <option value="__custom__">
                                          + Nhập ĐVT &amp; quy đổi mới...
                                        </option>
                                      </select>
                                    </div>
                                  ) : (
                                    <div className="space-y-1.5">
                                      <input
                                        type="text"
                                        value={item.unitLabel}
                                        aria-label={`Tên ĐVT dòng ${idx + 1}`}
                                        placeholder="ĐVT (VD: Thùng)"
                                        onChange={(e) =>
                                          handleUpdateCustomUom(idx, {
                                            unitLabel: e.target.value,
                                          })
                                        }
                                        className="w-full min-h-[30px] px-2 py-1 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                                      />
                                      <div className="flex items-center gap-1">
                                        <span className="text-[11px] text-slate-500 whitespace-nowrap">
                                          x
                                        </span>
                                        <input
                                          type="text"
                                          inputMode="decimal"
                                          aria-label={`Quy đổi ĐVT dòng ${idx + 1}`}
                                          value={
                                            conversionInputMap[idx] ??
                                            String(item.conversionFactor)
                                          }
                                          onChange={(e) => {
                                            const rawVal = sanitizeDecimalDraftInput(
                                              e.target.value,
                                              { maxDecimals: 2 },
                                            );
                                            setConversionInputMap((prev) => ({
                                              ...prev,
                                              [idx]: rawVal,
                                            }));
                                            const parsed = Number(rawVal);
                                            if (
                                              rawVal !== '' &&
                                              Number.isFinite(parsed) &&
                                              parsed > 0
                                            ) {
                                              handleUpdateCustomUom(idx, {
                                                conversionFactor: parsed,
                                              });
                                            }
                                          }}
                                          onBlur={() => {
                                            const rawVal = conversionInputMap[idx];
                                            const parsed = Number(rawVal);
                                            if (
                                              rawVal !== undefined &&
                                              (!Number.isFinite(parsed) || parsed <= 0)
                                            ) {
                                              handleUpdateCustomUom(idx, {
                                                conversionFactor: 1,
                                              });
                                            }
                                            setConversionInputMap((prev) => {
                                              if (prev[idx] === undefined) return prev;
                                              const next = { ...prev };
                                              delete next[idx];
                                              return next;
                                            });
                                          }}
                                          className={`w-16 min-h-[28px] px-1.5 py-0.5 text-right text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 ${NO_SPINNER_CLASS}`}
                                        />
                                        <span className="text-[11px] text-slate-500 truncate max-w-[64px]">
                                          {matchedProd
                                            ? baseUnitName
                                            : item.newProductBaseUnit || 'ĐV CB'}
                                        </span>
                                      </div>
                                      {matchedProd && rowPackOptions.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => handleChangeRowPack(idx, 0)}
                                          className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                                        >
                                          Chọn ĐVT có sẵn
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-2 text-right">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    aria-label={`Số lượng dòng ${idx + 1}`}
                                    value={qtyInputMap[idx] ?? String(item.quantity)}
                                    onChange={(e) => {
                                      const digits = e.target.value.replace(/[^\d]/g, '');
                                      setQtyInputMap((prev) => ({
                                        ...prev,
                                        [idx]: digits,
                                      }));
                                      if (digits !== '') {
                                        const parsed = parseInt(digits, 10);
                                        if (parsed >= 1) {
                                          handleUpdateDraftRow(idx, {
                                            quantity: parsed,
                                          });
                                        }
                                      }
                                    }}
                                    onBlur={() => {
                                      const rawQtyStr = qtyInputMap[idx];
                                      if (rawQtyStr === '' || rawQtyStr === '0') {
                                        handleUpdateDraftRow(idx, { quantity: 1 });
                                      }
                                      setQtyInputMap((prev) => {
                                        if (prev[idx] === undefined) return prev;
                                        const next = { ...prev };
                                        delete next[idx];
                                        return next;
                                      });
                                    }}
                                    className="w-16 min-h-[34px] px-2 py-1 text-right text-xs font-mono border border-slate-300 rounded-lg"
                                  />
                                </td>
                                <td className="py-2.5 px-2.5 text-right w-40">
                                  <div className="space-y-1.5">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[10px] font-medium text-slate-500 w-7 text-left shrink-0">
                                        Nhập
                                      </span>
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        placeholder="0"
                                        aria-label={`Đơn giá nhập dòng ${idx + 1}`}
                                        value={item.unitCost === 0 ? '' : String(item.unitCost)}
                                        onChange={(e) =>
                                          handleUpdateDraftRow(idx, {
                                            unitCost: parsePurchaseIntegerInput(
                                              e.target.value,
                                            ),
                                          })
                                        }
                                        className={`w-full min-h-[30px] px-2 py-1 text-right text-xs font-mono border border-slate-300 rounded-lg ${NO_SPINNER_CLASS}`}
                                      />
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[10px] font-medium text-blue-700 w-7 text-left shrink-0">
                                        Bán
                                      </span>
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        placeholder="0"
                                        aria-label={`Giá bán dòng ${idx + 1}`}
                                        value={
                                          (item.sellingPrice ?? 0) === 0
                                            ? ''
                                            : String(item.sellingPrice ?? 0)
                                        }
                                        onChange={(e) =>
                                          handleUpdateDraftRow(idx, {
                                            sellingPrice: parsePurchaseIntegerInput(
                                              e.target.value,
                                            ),
                                          })
                                        }
                                        className={`w-full min-h-[30px] px-2 py-1 text-right text-xs font-mono font-semibold text-blue-700 border border-slate-300 rounded-lg ${NO_SPINNER_CLASS}`}
                                      />
                                    </div>
                                  </div>
                                </td>
                                <td className="py-2.5 px-2.5 text-right w-36">
                                  <div className="space-y-1.5">
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="text"
                                        inputMode="decimal"
                                        placeholder="0"
                                        aria-label={`Giảm giá % dòng ${idx + 1}`}
                                        value={
                                          discountPctInputMap[idx] ??
                                          (item.discountPercent === 0
                                            ? ''
                                            : String(item.discountPercent))
                                        }
                                        onChange={(e) => {
                                          const sanitized =
                                            sanitizePercentDraftInput(
                                              e.target.value,
                                            );
                                          setDiscountPctInputMap((prev) => ({
                                            ...prev,
                                            [idx]: sanitized,
                                          }));
                                          handleUpdateDraftRow(idx, {
                                            discountPercent:
                                              sanitized === ''
                                                ? 0
                                                : parseClampedPercent(sanitized),
                                          });
                                        }}
                                        onBlur={() =>
                                          setDiscountPctInputMap((prev) => {
                                            if (prev[idx] === undefined) return prev;
                                            const next = { ...prev };
                                            delete next[idx];
                                            return next;
                                          })
                                        }
                                        className="w-full min-h-[30px] px-2 py-1 text-right text-xs font-mono border border-slate-300 rounded-lg"
                                      />
                                      <span className="text-[11px] text-slate-500 w-3 text-left shrink-0">
                                        %
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        placeholder="0"
                                        aria-label={`Giảm giá (đ) dòng ${idx + 1}`}
                                        value={
                                          item.discountAmount === 0
                                            ? ''
                                            : String(item.discountAmount)
                                        }
                                        onChange={(e) => {
                                          setDiscountPctInputMap((prev) => {
                                            if (prev[idx] === undefined) return prev;
                                            const next = { ...prev };
                                            delete next[idx];
                                            return next;
                                          });
                                          handleUpdateDraftRow(idx, {
                                            discountAmount: parsePurchaseIntegerInput(
                                              e.target.value,
                                            ),
                                          });
                                        }}
                                        className={`w-full min-h-[30px] px-2 py-1 text-right text-xs font-mono border border-slate-300 rounded-lg ${NO_SPINNER_CLASS}`}
                                      />
                                      <span className="text-[11px] text-slate-500 w-3 text-left shrink-0">
                                        đ
                                      </span>
                                    </div>
                                    {item.unitCost > 0 && item.discountAmount > 0 && (
                                      <p className="text-[11px] font-mono text-emerald-700 text-right tabular-nums pr-4">
                                        Sau CK: {formatVnd(item.netUnitCost)}
                                      </p>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-2.5 text-right font-semibold tabular-nums text-slate-900 whitespace-nowrap pt-4">
                                  {formatVnd(item.lineTotal)}
                                </td>
                                <td className="py-2.5 px-2 text-right pt-3">
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveDraftItem(idx)}
                                    aria-label={`Xóa dòng ${idx + 1}`}
                                    className="p-1.5 text-rose-700 hover:bg-rose-50 rounded cursor-pointer"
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

                    <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-sm">
                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                        <button
                          type="button"
                          onClick={handleAddBlankRetailRow}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-lg cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Thêm dòng</span>
                        </button>
                        <span>
                          <strong>{filledDraftItemsCount}</strong> mặt hàng (SL:{' '}
                          <strong>{draftSummary.totalQuantity}</strong>)
                        </span>
                        <span>
                          Tiền hàng sau giảm:{' '}
                          <strong>{formatVnd(draftSummary.itemsTotal)}</strong>
                        </span>
                        {draftSummary.totalDiscountAmount > 0 && (
                          <span className="text-emerald-700">
                            Tổng giảm:{' '}
                            <strong>
                              -{formatVnd(draftSummary.totalDiscountAmount)}
                            </strong>
                          </span>
                        )}
                        {draftSummary.extraFeeTotal > 0 && (
                          <span className="text-blue-700">
                            Phụ phí nhập:{' '}
                            <strong>+{formatVnd(draftSummary.extraFeeTotal)}</strong>
                          </span>
                        )}
                      </div>
                      <span className="font-display text-lg font-bold text-blue-700 tabular-nums">
                        Tổng phiếu: {formatVnd(draftSummary.totalAmount)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Extra fees & Payment for Purchase Order */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        Phụ phí đơn nhập (vận chuyển, bốc xếp, gửi xe...)
                      </p>
                      {draftSummary.extraFeeTotal > 0 && (
                        <span className="text-xs font-bold text-blue-700 tabular-nums">
                          +{formatVnd(draftSummary.extraFeeTotal)}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {EXTRA_FEE_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => handleAddPurchasePresetFee(preset)}
                          className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-white hover:bg-blue-50 hover:text-blue-700 border border-slate-300 rounded-md cursor-pointer"
                        >
                          + {preset}
                        </button>
                      ))}
                    </div>

                    {normalizeExtraFees(draftExtraFees).length > 0 && (
                      <div className="space-y-1.5">
                        {normalizeExtraFees(draftExtraFees).map((fee, idx) => (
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
                              aria-label={`Phụ phí nhập ${fee.label}`}
                              value={fee.amount || ''}
                              placeholder="0"
                              onChange={(e) =>
                                handleUpdatePurchaseFeeAmount(idx, e.target.value)
                              }
                              className={`w-24 px-2 py-1 text-right text-xs font-mono border border-slate-300 rounded ${NO_SPINNER_CLASS}`}
                            />
                            <span className="text-[11px] text-slate-400">đ</span>
                            <button
                              type="button"
                              onClick={() => handleRemovePurchaseFee(idx)}
                              aria-label={`Xóa phụ phí ${fee.label}`}
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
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
                        value={customFeeLabel}
                        onChange={(e) => setCustomFeeLabel(e.target.value)}
                        placeholder="Tên phụ phí khác..."
                        aria-label="Tên phụ phí đơn nhập khác"
                        className="col-span-6 min-h-[34px] px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        value={customFeeAmount}
                        onChange={(e) =>
                          setCustomFeeAmount(e.target.value.replace(/[^\d]/g, ''))
                        }
                        placeholder="Số tiền"
                        aria-label="Số tiền phụ phí đơn nhập khác"
                        className={`col-span-4 min-h-[34px] px-2 py-1 text-right text-xs font-mono bg-white border border-slate-300 rounded-lg ${NO_SPINNER_CLASS}`}
                      />
                      <button
                        type="button"
                        onClick={handleAddPurchaseCustomFee}
                        aria-label="Thêm phụ phí đơn nhập"
                        className="col-span-2 min-h-[34px] inline-flex items-center justify-center text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        Thanh toán NCC &amp; Công nợ
                      </p>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setIsPaidManual(false);
                            setPaidAmountInput(String(draftSummary.totalAmount));
                          }}
                          className="px-2 py-0.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded cursor-pointer"
                        >
                          Trả đủ
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsPaidManual(true);
                            setPaidAmountInput('0');
                          }}
                          className="px-2 py-0.5 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded cursor-pointer"
                        >
                          Ghi nợ 100%
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                      <div>
                        <label
                          htmlFor="po-paid-amount"
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          Thanh toán ngay cho NCC (đ)
                        </label>
                        <input
                          id="po-paid-amount"
                          type="text"
                          inputMode="numeric"
                          value={paidAmountInput}
                          onChange={(e) => {
                            setIsPaidManual(true);
                            setPaidAmountInput(e.target.value.replace(/[^\d]/g, ''));
                          }}
                          onBlur={() => {
                            const clamped = Math.min(
                              draftSummary.totalAmount,
                              parsePurchaseIntegerInput(paidAmountInput),
                            );
                            setPaidAmountInput(String(clamped));
                          }}
                          className={`w-full min-h-[38px] px-3 py-1.5 text-sm font-mono font-semibold bg-white border border-slate-300 rounded-lg ${NO_SPINNER_CLASS}`}
                        />
                      </div>

                      <div className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs">
                        <span className="text-slate-500 block">Ghi nợ NCC còn lại</span>
                        <strong
                          className={`text-sm font-bold tabular-nums ${
                            Math.max(
                              0,
                              draftSummary.totalAmount -
                                Math.min(
                                  draftSummary.totalAmount,
                                  parsePurchaseIntegerInput(paidAmountInput),
                                ),
                            ) > 0
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {formatVnd(
                            Math.max(
                              0,
                              draftSummary.totalAmount -
                                Math.min(
                                  draftSummary.totalAmount,
                                  parsePurchaseIntegerInput(paidAmountInput),
                                ),
                            ),
                          )}
                        </strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoCreatePaymentVoucher}
                          onChange={(e) =>
                            setAutoCreatePaymentVoucher(e.target.checked)
                          }
                          className="w-4 h-4 rounded border-slate-300 text-blue-700"
                        />
                        <span>
                          Tự động lập Phiếu chi (C) cho số tiền đã thanh toán ngay
                        </span>
                      </label>

                      <div className="inline-flex items-center gap-1.5">
                        <span className="text-[11px] font-medium text-slate-500">
                          Hình thức:
                        </span>
                        <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
                          <button
                            type="button"
                            onClick={() => setPurchasePaymentMethod('cash')}
                            className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                              purchasePaymentMethod === 'cash'
                                ? 'bg-blue-700 text-white'
                                : 'text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            Tiền mặt
                          </button>
                          <button
                            type="button"
                            onClick={() => setPurchasePaymentMethod('transfer')}
                            className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                              purchasePaymentMethod === 'transfer'
                                ? 'bg-blue-700 text-white'
                                : 'text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            Chuyển khoản
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={updateCostPrice}
                    onChange={(e) => setUpdateCostPrice(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>
                    Tự động cập nhật giá nhập (cost_price sau giảm giá) cho sản phẩm theo phiếu này
                  </span>
                </label>

                {formError && (
                  <div
                    role="alert"
                    className="px-3.5 py-2.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                  >
                    {formError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setPendingCompletionSummary(null);
                      setIsConflictModalOpen(false);
                      setIsCreateOpen(false);
                      setEditingPurchaseOrder(null);
                      setPreservedEditSupplierName('');
                    }}
                    className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    Hủy
                  </button>
                  {!editingPurchaseOrder && (
                    <button
                      type="button"
                      onClick={handleSavePurchaseDraft}
                      disabled={isSubmitting}
                      data-testid="save-purchase-draft-btn"
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-sm font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg cursor-pointer disabled:opacity-60"
                    >
                      <Save className="w-4 h-4" aria-hidden="true" />
                      <span>Lưu tạm</span>
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    data-testid="submit-purchase-order-btn"
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {editingPurchaseOrder
                        ? isSubmitting
                          ? 'Đang cập nhật phiếu...'
                          : 'Lưu thay đổi phiếu nhập'
                        : isSubmitting
                          ? 'Đang lưu phiếu...'
                          : 'Hoàn tất nhập hàng'}
                    </span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {isCreateOpen && activeSearchRowIdx !== null && activeDropdownRect && (
            <div
              ref={dropdownContainerRef}
              style={{
                position: 'fixed',
                left: activeDropdownRect.left,
                width: activeDropdownRect.width,
                ...(activeDropdownRect.openUpward
                  ? { bottom: window.innerHeight - activeDropdownRect.top + 4 }
                  : { top: activeDropdownRect.bottom + 4 }),
                zIndex: 60,
              }}
              className="bg-white border border-slate-300 rounded-xl shadow-lg overflow-hidden"
            >
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                {activeRowSearchResults.length === 0 ? (
                  <div className="px-3.5 py-3 text-xs text-slate-500">
                    Không tìm thấy mặt hàng phù hợp. Hãy thử từ khóa khác hoặc bấm &quot;+ Tạo hàng mới ngay&quot;.
                  </div>
                ) : (
                  activeRowSearchResults.map((prod, optIdx) => {
                    const recentCost =
                      latestCostMap.get(prod.id) ?? prod.costPrice ?? 0;
                    const isHighlighted = optIdx === highlightedOptionIdx;
                    return (
                      <button
                        key={prod.id}
                        type="button"
                        onMouseEnter={() => setHighlightedOptionIdx(optIdx)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleSelectProductForRow(activeSearchRowIdx, prod);
                        }}
                        className={`w-full text-left px-3.5 py-2 flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                          isHighlighted ? 'bg-blue-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">
                            {prod.name}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {prod.sku}
                            {prod.barcode ? ` · ${prod.barcode}` : ''}
                            {` · Tồn: ${formatVnNumber(prod.stock, { maximumFractionDigits: 2 })}`}
                          </p>
                        </div>
                        <div className="text-right shrink-0 text-[11px] tabular-nums">
                          <p className="font-semibold text-blue-700">
                            Bán: {formatVnd(prod.price)}
                          </p>
                          <p className="text-slate-500">
                            Nhập: {recentCost > 0 ? formatVnd(recentCost) : '—'}
                          </p>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {isCreateOpen && isConflictModalOpen && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="purchase-conflict-modal-title"
              className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
            >
              <div className="bg-white border border-amber-300 rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
                <div className="px-5 py-4 border-b border-amber-200 bg-amber-50 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="w-5 h-5 text-amber-700 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div>
                      <h3
                        id="purchase-conflict-modal-title"
                        className="font-display text-lg font-bold text-amber-950"
                      >
                        Xác nhận / Sửa các dòng trùng Mã hàng hoặc Mã vạch
                      </h3>
                      <p className="text-xs text-amber-900 mt-0.5">
                        Chỉ tính là hàng mới khi Mã hàng và Mã vạch đều mới. Vui lòng xác nhận lại, đổi tên hàng hoặc sửa Mã hàng / Mã vạch cho từng dòng bên dưới.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsConflictModalOpen(false)}
                    aria-label="Đóng hộp thoại kiểm tra mã hàng"
                    className="p-1.5 text-amber-700 hover:text-amber-950 rounded-lg cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-5 overflow-y-auto space-y-4">
                  {draftConflicts.length === 0 ? (
                    <div className="p-6 text-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 space-y-2">
                      <Check className="w-8 h-8 text-emerald-700 mx-auto" aria-hidden="true" />
                      <p className="font-semibold text-sm">
                        Tất cả các dòng đã được xử lý hợp lệ!
                      </p>
                      <p className="text-xs text-emerald-800">
                        Bạn có thể bấm &quot;Tiếp tục Hoàn tất nhập hàng&quot; để chuyển sang bước xác nhận cuối phiếu.
                      </p>
                    </div>
                  ) : (
                    draftConflicts.map((conflict) => {
                      const rowIdx = conflict.rowIndex;
                      const currentRow = draftItems[rowIdx] ?? conflict.item;
                      const matchedProd = conflict.matchedProduct;
                      const peerRow = conflict.peerItem;
                      const peerRowIdx = conflict.peerRowIndex;

                      return (
                        <div
                          key={`conflict-card-${rowIdx}`}
                          data-testid={`purchase-conflict-card-${rowIdx}`}
                          className="p-4 rounded-xl border border-amber-300 bg-amber-50/40 space-y-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="px-2 py-0.5 text-xs font-bold text-amber-950 bg-amber-200 rounded">
                                  Dòng #{rowIdx + 1}
                                </span>
                                <span className="text-xs font-semibold text-rose-800">
                                  {conflict.message}
                                </span>
                              </div>
                              {matchedProd && (
                                <p className="text-xs text-slate-700">
                                  Trong kho: <strong className="text-slate-900">{matchedProd.name}</strong>
                                  {' · '}Mã hàng: <strong className="font-mono">{matchedProd.sku}</strong>
                                  {matchedProd.barcode ? (
                                    <>
                                      {' · '}Mã vạch: <strong className="font-mono">{matchedProd.barcode}</strong>
                                    </>
                                  ) : null}
                                </p>
                              )}
                              {conflict.secondaryMatchedProduct && (
                                <p className="text-xs text-rose-800">
                                  SP khớp theo mã vạch: <strong>{conflict.secondaryMatchedProduct.name}</strong>
                                  {' · '}Mã hàng: <strong className="font-mono">{conflict.secondaryMatchedProduct.sku}</strong>
                                </p>
                              )}
                              {peerRow && peerRowIdx !== null && (
                                <p className="text-xs text-slate-700">
                                  So với dòng #{peerRowIdx + 1}: <strong>{peerRow.productName}</strong>
                                  {' · '}Mã hàng: <strong className="font-mono">{peerRow.sku || '—'}</strong>
                                  {peerRow.barcode ? (
                                    <>
                                      {' · '}Mã vạch: <strong className="font-mono">{peerRow.barcode}</strong>
                                    </>
                                  ) : null}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-white p-3 rounded-lg border border-slate-200">
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                Sửa Mã hàng (SKU)
                              </label>
                              <input
                                type="text"
                                value={currentRow.sku}
                                aria-label={`Sửa mã hàng xung đột dòng ${rowIdx + 1}`}
                                onChange={(e) =>
                                  handleUpdateDraftRowIdentity(rowIdx, {
                                    sku: e.target.value,
                                  })
                                }
                                className="w-full min-h-[36px] px-2.5 py-1 text-xs font-mono uppercase bg-white border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                Sửa Mã vạch
                              </label>
                              <input
                                type="text"
                                value={currentRow.barcode ?? currentRow.newProductBarcode ?? ''}
                                aria-label={`Sửa mã vạch xung đột dòng ${rowIdx + 1}`}
                                onChange={(e) =>
                                  handleUpdateDraftRowIdentity(rowIdx, {
                                    barcode: e.target.value,
                                  })
                                }
                                className="w-full min-h-[36px] px-2.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                Đổi Tên hàng
                              </label>
                              <input
                                type="text"
                                value={currentRow.productName}
                                aria-label={`Đổi tên hàng xung đột dòng ${rowIdx + 1}`}
                                onChange={(e) =>
                                  handleUpdateDraftRowIdentity(rowIdx, {
                                    productName: e.target.value,
                                  })
                                }
                                className="w-full min-h-[36px] px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {conflict.canConfirmExistingProduct && matchedProd && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleConfirmRowCatalogIdentity(
                                      rowIdx,
                                      'use-catalog-name',
                                    )
                                  }
                                  className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                                >
                                  Xác nhận SP kho (dùng tên: &quot;{matchedProd.name}&quot;)
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleConfirmRowCatalogIdentity(
                                      rowIdx,
                                      'keep-entered-name',
                                    )
                                  }
                                  className="px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
                                >
                                  Xác nhận đúng SP kho, giữ tên này
                                </button>
                              </>
                            )}
                            {peerRow && peerRowIdx !== null && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateDraftRowIdentity(rowIdx, {
                                    sku: peerRow.sku,
                                    barcode:
                                      peerRow.barcode ?? peerRow.newProductBarcode ?? '',
                                    productName: peerRow.productName,
                                  })
                                }
                                className="px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer"
                              >
                                Đồng bộ giống dòng #{peerRowIdx + 1} (&quot;{peerRow.productName}&quot;)
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsConflictModalOpen(false)}
                    className="min-h-[40px] px-4 py-2 text-sm font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
                  >
                    Đóng &amp; quay lại phiếu
                  </button>
                  <button
                    type="button"
                    disabled={draftConflicts.length > 0}
                    onClick={proceedToCompletionSummary}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Tiếp tục Hoàn tất nhập hàng</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {pendingCompletionSummary && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="purchase-completion-summary-title"
              className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
            >
              <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                  <div>
                    <h3
                      id="purchase-completion-summary-title"
                      className="font-display text-lg font-bold text-slate-900"
                    >
                      {editingPurchaseOrder
                        ? `Xem lại thay đổi phiếu nhập ${editingPurchaseOrder.poCode}`
                        : 'Tóm tắt cuối phiếu trước khi lưu'}
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Phiếu <strong className="font-mono">{pendingCompletionSummary.poCode}</strong>
                      {' · '}NCC: <strong>{pendingCompletionSummary.supplierName}</strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setPendingCompletionSummary(null)}
                    aria-label="Quay lại chỉnh sửa phiếu nhập"
                    className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-5 overflow-y-auto space-y-4">
                  {pendingCompletionSummary.summary.mergedDuplicateGroupsCount > 0 && (
                    <div
                      role="alert"
                      data-testid="purchase-duplicate-merge-notice"
                      className="p-4 rounded-xl border border-blue-300 bg-blue-50 text-blue-950 space-y-2.5"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle
                          className="w-5 h-5 text-blue-700 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-sm font-bold text-blue-950">
                            Xác nhận gộp các dòng trùng mặt hàng trong đơn
                          </p>
                          <p className="text-xs text-blue-900 leading-relaxed">
                            Phát hiện{' '}
                            <strong>
                              {pendingCompletionSummary.summary.mergedDuplicateGroupsCount}
                            </strong>{' '}
                            mặt hàng được nhập ở nhiều dòng (tổng{' '}
                            <strong>{pendingCompletionSummary.summary.rawRowCount}</strong>{' '}
                            dòng sẽ gộp thành{' '}
                            <strong>
                              {pendingCompletionSummary.summary.consolidatedItems.length}
                            </strong>{' '}
                            dòng). Khi xác nhận, mỗi mặt hàng trùng sẽ gộp thành 1 dòng với:{' '}
                            <strong>Số lượng = tổng nhập</strong>,{' '}
                            <strong>Đơn giá nhập = đơn giá nhập trung bình</strong>,{' '}
                            <strong>Giảm giá = giảm giá trung bình</strong>. Bấm{' '}
                            <strong>Xác nhận gộp &amp; hoàn tất</strong> để lưu hoặc{' '}
                            <strong>Quay lại sửa</strong> để tự điều chỉnh.
                          </p>
                        </div>
                      </div>

                      <div className="bg-white/85 border border-blue-200 rounded-lg divide-y divide-blue-100 text-xs">
                        {pendingCompletionSummary.summary.itemsAnalysis
                          .filter((r) => r.mergedRowCount > 1)
                          .map((r, mIdx) => (
                            <div
                              key={`${r.item.sku}-merge-${mIdx}`}
                              className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <span className="font-semibold text-slate-900">
                                  {r.item.productName}
                                </span>{' '}
                                <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 bg-blue-100 rounded">
                                  Gộp {r.mergedRowCount} dòng
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums text-slate-700">
                                <span>
                                  Tổng SL:{' '}
                                  <strong className="text-slate-900">
                                    {formatVnNumber(r.item.quantity, {
                                      maximumFractionDigits: 2,
                                    })}{' '}
                                    {r.item.unitLabel}
                                  </strong>
                                </span>
                                <span>
                                  ĐG nhập TB:{' '}
                                  <strong className="text-slate-900">
                                    {formatVnd(r.item.unitCost)}
                                  </strong>
                                </span>
                                <span>
                                  Giảm giá TB:{' '}
                                  <strong className="text-emerald-700">
                                    {formatVnd(r.item.discountAmount)}
                                    {r.item.discountPercent > 0
                                      ? ` (${formatVnNumber(r.item.discountPercent, { maximumFractionDigits: 2 })}%)`
                                      : ''}
                                  </strong>
                                </span>
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  <div
                    className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      pendingCompletionSummary.summary.alertItemCount > 0
                        ? 'bg-amber-50 border-amber-300 text-amber-950'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      {pendingCompletionSummary.summary.alertItemCount > 0 ? (
                        <AlertTriangle
                          className="w-5 h-5 text-amber-700 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <Check
                          className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                      <div>
                        <p className="text-sm font-bold">
                          Tổng số mặt hàng biến động giá nhập đáng chú ý:{' '}
                          <span className="tabular-nums">
                            {pendingCompletionSummary.summary.alertItemCount} /{' '}
                            {pendingCompletionSummary.summary.itemsAnalysis.length}{' '}
                            mặt hàng
                          </span>
                        </p>
                        {pendingCompletionSummary.summary.alertItemCount > 0 ? (
                          <p className="text-xs mt-1 text-amber-900">
                            {pendingCompletionSummary.summary.costIncreaseAlertCount > 0 && (
                              <span>
                                Giá nhập tăng &gt; 5%:{' '}
                                <strong>
                                  {pendingCompletionSummary.summary.costIncreaseAlertCount}
                                </strong>{' '}
                                mặt hàng
                              </span>
                            )}
                            {pendingCompletionSummary.summary.costIncreaseAlertCount > 0 &&
                              pendingCompletionSummary.summary.lowMarginAlertCount > 0 &&
                              ' · '}
                            {pendingCompletionSummary.summary.lowMarginAlertCount > 0 && (
                              <span>
                                Biên lợi nhuận &lt; 10%:{' '}
                                <strong>
                                  {pendingCompletionSummary.summary.lowMarginAlertCount}
                                </strong>{' '}
                                mặt hàng
                              </span>
                            )}
                          </p>
                        ) : (
                          <p className="text-xs mt-0.5 text-emerald-800">
                            Giá nhập không tăng quá 5% và tất cả mặt hàng đều đạt biên lợi nhuận tối thiểu 10%.
                          </p>
                        )}
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-600 shrink-0">
                      Giá nhập tính = Tổng giá nhập - Tổng giảm giá
                    </p>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[780px] text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                            <th className="py-2.5 px-3">Mặt hàng &amp; SL</th>
                            <th className="py-2.5 px-3 text-right">Giá nhập tính (Tổng - Giảm)</th>
                            <th className="py-2.5 px-3 text-right">So giá nhập cũ</th>
                            <th className="py-2.5 px-3 text-right">Giá bán &amp; Biên LN</th>
                            <th className="py-2.5 px-3">Cảnh báo</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {pendingCompletionSummary.summary.itemsAnalysis.map(
                            (row, idx) => {
                              const prod = row.item.productId
                                ? productByIdMap.get(row.item.productId)
                                : undefined;
                              const baseUnit =
                                prod?.baseUnit ?? prod?.unit ?? row.item.unitLabel;
                              return (
                                <tr
                                  key={`${row.item.sku}-${idx}`}
                                  className={row.hasAlert ? 'bg-amber-50/50' : ''}
                                >
                                  <td className="py-2.5 px-3">
                                    <p className="font-semibold text-slate-900">
                                      {row.item.productName}
                                    </p>
                                    <p className="font-mono text-[11px] text-slate-500">
                                      {row.item.sku}
                                      {(row.item.barcode || row.item.newProductBarcode || prod?.barcode)
                                        ? ` · Mã vạch: ${row.item.barcode || row.item.newProductBarcode || prod?.barcode}`
                                        : ''}
                                      {' · '}SL:{' '}
                                      {formatVnNumber(row.item.quantity, {
                                        maximumFractionDigits: 2,
                                      })}{' '}
                                      {row.item.unitLabel}
                                      {row.item.conversionFactor !== 1
                                        ? ` (${formatVnNumber(row.totalBaseQuantity, { maximumFractionDigits: 2 })} ${baseUnit})`
                                        : ''}
                                      {row.mergedRowCount > 1
                                        ? ` · Đã gộp ${formatVnNumber(row.mergedRowCount, { maximumFractionDigits: 0 })} dòng`
                                        : ''}
                                    </p>
                                  </td>
                                  <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                                    <p className="font-semibold text-slate-900">
                                      {formatVnd(row.effectiveBaseImportCost)} /{' '}
                                      {baseUnit}
                                    </p>
                                    <p className="text-[11px] text-slate-600">
                                      {row.mergedRowCount > 1 ? 'ĐG nhập TB: ' : 'ĐG nhập: '}
                                      {formatVnd(row.item.unitCost)}
                                      {row.item.discountAmount > 0
                                        ? ` · ${row.mergedRowCount > 1 ? 'Giảm TB: ' : 'Giảm: '}${formatVnd(row.item.discountAmount)}`
                                        : ''}
                                    </p>
                                    <p className="text-[11px] text-slate-500">
                                      {formatVnd(row.totalGrossCost)} -{' '}
                                      {formatVnd(row.totalDiscountAmount)} ={' '}
                                      {formatVnd(row.netTotalCost)}
                                    </p>
                                  </td>
                                  <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                                    {row.oldBaseImportCost !== null ? (
                                      <>
                                        <p className="text-slate-700">
                                          Cũ: {formatVnd(row.oldBaseImportCost)}
                                        </p>
                                        {row.costIncreasePercent !== null && (
                                          <p
                                            className={`font-semibold ${
                                              row.isCostIncreaseAlert
                                                ? 'text-rose-700'
                                                : row.costIncreasePercent > 0
                                                  ? 'text-amber-700'
                                                  : 'text-emerald-700'
                                            }`}
                                          >
                                            {row.costIncreasePercent > 0 ? '+' : ''}
                                            {formatVnNumber(row.costIncreasePercent, {
                                              minimumFractionDigits: 1,
                                              maximumFractionDigits: 1,
                                            })}%
                                          </p>
                                        )}
                                      </>
                                    ) : (
                                      <span className="text-slate-400">Chưa có</span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                                    <p className="font-semibold text-blue-700">
                                      {formatVnd(row.sellingPrice)}
                                    </p>
                                    <p
                                      className={`font-semibold ${
                                        row.isLowMarginAlert
                                          ? 'text-rose-700'
                                          : 'text-emerald-700'
                                      }`}
                                    >
                                      LN:{' '}
                                      {formatVnNumber(row.profitMarginPercent, {
                                        minimumFractionDigits: 1,
                                        maximumFractionDigits: 1,
                                      })}%
                                    </p>
                                  </td>
                                  <td className="py-2.5 px-3">
                                    {row.hasAlert ? (
                                      <div className="space-y-1">
                                        {row.isCostIncreaseAlert && (
                                          <div className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded">
                                            <AlertTriangle
                                              className="w-3 h-3 shrink-0"
                                              aria-hidden="true"
                                            />
                                            <span>
                                              Giá nhập tăng{' '}
                                              {formatVnNumber(row.costIncreasePercent ?? 0, {
                                                minimumFractionDigits: 1,
                                                maximumFractionDigits: 1,
                                              })}% (&gt;5%)
                                            </span>
                                          </div>
                                        )}
                                        {row.isLowMarginAlert && (
                                          <div className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-rose-800 bg-rose-100 border border-rose-300 rounded">
                                            <AlertTriangle
                                              className="w-3 h-3 shrink-0"
                                              aria-hidden="true"
                                            />
                                            <span>
                                              Biên LN{' '}
                                              {formatVnNumber(row.profitMarginPercent, {
                                                minimumFractionDigits: 1,
                                                maximumFractionDigits: 1,
                                              })}% (&lt;10%)
                                            </span>
                                          </div>
                                        )}
                                      </div>
                                    ) : (
                                      <span className="text-emerald-700 font-medium">
                                        Đạt chuẩn
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            },
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs tabular-nums">
                    <div>
                      <span className="text-slate-500 block">Tiền hàng sau giảm</span>
                      <strong className="text-sm text-slate-900">
                        {formatVnd(pendingCompletionSummary.summary.itemsTotal)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Phụ phí nhập</span>
                      <strong className="text-sm text-slate-900">
                        +{formatVnd(pendingCompletionSummary.summary.extraFeeTotal)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Tổng phiếu</span>
                      <strong className="text-sm text-blue-700">
                        {formatVnd(pendingCompletionSummary.summary.totalAmount)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Thanh toán ngay</span>
                      <strong className="text-sm text-emerald-700">
                        {formatVnd(pendingCompletionSummary.paidAmount)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Còn nợ NCC</span>
                      <strong className="text-sm text-amber-700">
                        {formatVnd(
                          Math.max(
                            0,
                            pendingCompletionSummary.summary.totalAmount -
                              pendingCompletionSummary.paidAmount,
                          ),
                        )}
                      </strong>
                    </div>
                  </div>
                </div>

                <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setPendingCompletionSummary(null)}
                    className="min-h-[40px] px-4 py-2 text-sm font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    Quay lại sửa
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleConfirmCompletePurchaseOrder()}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {isSubmitting
                        ? editingPurchaseOrder
                          ? 'Đang cập nhật phiếu...'
                          : 'Đang lưu phiếu...'
                        : pendingCompletionSummary.summary.mergedDuplicateGroupsCount > 0
                          ? editingPurchaseOrder
                            ? 'Xác nhận gộp & lưu sửa'
                            : 'Xác nhận gộp & hoàn tất'
                          : editingPurchaseOrder
                            ? 'Xác nhận lưu sửa phiếu'
                            : 'Xác nhận hoàn tất'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {selectedPurchaseOrders.length > 0 && (
            <div className="p-3.5 bg-blue-50/80 border border-blue-200 rounded-xl space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-blue-950">
                  Đã chọn <strong>{selectedPurchaseOrders.length}</strong> phiếu nhập hàng
                </span>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isBulkPoSubmitting}
                    onClick={() => void handleBulkSettlePo()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Receipt className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Thanh toán đủ (lập PC trả nợ)</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBulkPoSubmitting}
                    onClick={() => setIsBulkPoNoteOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Pencil className="w-3 h-3" aria-hidden="true" />
                    <span>Sửa ghi chú</span>
                  </button>

                  {confirmBulkDeletePo ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBulkPoSubmitting}
                        onClick={() => void handleConfirmBulkDeletePo()}
                        className="px-2.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        {isBulkPoSubmitting
                          ? 'Đang xóa...'
                          : 'Xác nhận xóa & hoàn tác tồn kho'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmBulkDeletePo(false)}
                        className="px-2 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBulkPoSubmitting}
                      onClick={() => setConfirmBulkDeletePo(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Xóa hàng loạt</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPoKeys([]);
                      setConfirmBulkDeletePo(false);
                    }}
                    className="px-2 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Bỏ chọn
                  </button>
                </div>
              </div>

              {isBulkPoNoteOpen && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-blue-200">
                  <input
                    type="text"
                    value={bulkPoNoteInput}
                    onChange={(e) => setBulkPoNoteInput(e.target.value)}
                    placeholder="Nhập ghi chú mới cho các phiếu nhập đã chọn..."
                    className="flex-1 min-w-[220px] min-h-[36px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    disabled={isBulkPoSubmitting}
                    onClick={() => void handleBulkUpdatePoNote()}
                    className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    Áp dụng
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={poSearchQuery}
                onChange={(e) => setPoSearchQuery(e.target.value)}
                placeholder="Tìm mã phiếu nhập, nhà cung cấp..."
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Lọc trạng thái thanh toán phiếu nhập"
                value={poPaymentFilter}
                onChange={(e) =>
                  setPoPaymentFilter(e.target.value as 'all' | 'unpaid' | 'paid')
                }
                className="min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-medium bg-white border border-slate-300 rounded-lg text-slate-800 cursor-pointer"
              >
                <option value="all">Tất cả thanh toán ({purchaseOrders.length})</option>
                <option value="unpaid">Còn nợ NCC</option>
                <option value="paid">Đã thanh toán đủ</option>
              </select>
              {(poPaymentFilter !== 'all' || poSearchQuery.trim()) && (
                <button
                  type="button"
                  onClick={() => {
                    setPoPaymentFilter('all');
                    setPoSearchQuery('');
                  }}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
                >
                  Xóa lọc
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            {sortedPurchaseOrders.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <p className="font-display text-base font-semibold text-slate-900">
                  {purchaseOrders.length === 0
                    ? 'Chưa có đơn nhập hàng nào'
                    : 'Không tìm thấy phiếu nhập phù hợp bộ lọc'}
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  {purchaseOrders.length === 0
                    ? 'Nhấn "Tạo đơn nhập hàng" để lập phiếu nhập kho đầu tiên.'
                    : 'Thử bỏ lọc trạng thái thanh toán hoặc từ khóa tìm kiếm.'}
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
                          checked={allPosSelected}
                          onChange={handleToggleAllPos}
                          aria-label="Chọn tất cả phiếu nhập hàng"
                          className="w-4 h-4 accent-blue-700 cursor-pointer"
                        />
                      </th>
                      <SortableTableHeader
                        columnKey="poCode"
                        label="Mã phiếu / Thời gian"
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
                        columnKey="note"
                        label="Ghi chú"
                        sortRules={poSortRules}
                        onToggleSort={(key) =>
                          setPoSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="itemCount"
                        label="Số mặt hàng"
                        align="center"
                        sortRules={poSortRules}
                        onToggleSort={(key) =>
                          setPoSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="totalAmount"
                        label="Tổng tiền & Phụ phí"
                        align="right"
                        sortRules={poSortRules}
                        onToggleSort={(key) =>
                          setPoSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="remainingDebt"
                        label="Thanh toán / Nợ NCC"
                        align="right"
                        sortRules={poSortRules}
                        onToggleSort={(key) =>
                          setPoSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <th className="py-3 px-4 text-right">Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {sortedPurchaseOrders.map((po) => {
                      const rowKey = getPoKey(po);
                      const isExpanded = expandedPoId === rowKey;
                      const isPoChecked = selectedPoKeySet.has(rowKey);
                      const remainingDebt = getPurchaseOrderRemainingDebt(po);
                      return (
                        <Fragment key={rowKey}>
                          <tr
                            className={`hover:bg-slate-50/70 align-middle ${
                              isPoChecked ? 'bg-blue-50/40' : ''
                            }`}
                          >
                            <td className="py-3.5 px-3 w-10 text-center">
                              <input
                                type="checkbox"
                                checked={isPoChecked}
                                onChange={() => handleTogglePo(rowKey)}
                                aria-label={`Chọn phiếu nhập ${po.poCode}`}
                                className="w-4 h-4 accent-blue-700 cursor-pointer"
                              />
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <p className="font-mono font-semibold text-slate-900">
                                {po.poCode}
                              </p>
                              <p className="text-xs text-slate-500 tabular-nums">
                                {po.importedAt || 'Vừa tạo'}
                              </p>
                              {po.status === 'cancelled' && (
                                <span className="mt-1 inline-block px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded">
                                  Đã hủy
                                </span>
                              )}
                              {po.status === 'pending' && (
                                <span className="mt-1 inline-block px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded">
                                  Chờ nhập kho
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 font-medium text-slate-800">
                              <p>{po.supplierName || 'Chưa ghi tên NCC'}</p>
                              <p className="text-[11px] text-slate-400">
                                {po.createdByEmail || 'Admin'}
                              </p>
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-600">
                              {po.note || '—'}
                            </td>
                            <td className="py-3.5 px-4 text-center tabular-nums">
                              {formatVnNumber(po.itemCount, { maximumFractionDigits: 0 })}
                            </td>
                            <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap">
                              <p className="font-bold text-blue-700">
                                {formatVnd(po.totalAmount)}
                              </p>
                              {(po.extraFeeTotal ?? 0) > 0 && (
                                <p className="text-[11px] text-slate-500">
                                  (gồm +{formatVnd(po.extraFeeTotal ?? 0)} phụ phí)
                                </p>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap">
                              {remainingDebt > 0 ? (
                                <div className="space-y-1">
                                  <span className="inline-block px-2 py-0.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded">
                                    Còn nợ {formatVnd(remainingDebt)}
                                  </span>
                                  {onOpenCashVoucher && (
                                    <div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenCashVoucher({
                                            voucherType: 'payment',
                                            category: 'supplier_debt',
                                            supplierId: po.supplierId ?? null,
                                            purchaseOrderId: po.id ?? null,
                                            relatedCode: po.poCode,
                                            counterpartyName:
                                              po.supplierName || 'Nhà cung cấp',
                                            amount: remainingDebt,
                                            note: `Chi trả nợ phiếu nhập ${po.poCode}`,
                                          })
                                        }
                                        className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                                      >
                                        + Chi trả nợ
                                      </button>
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="inline-block px-2 py-0.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded">
                                  Đã trả đủ
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {(() => {
                                  const editCheck = canEditPurchaseOrder(po);
                                  return (
                                    <button
                                      type="button"
                                      disabled={!editCheck.editable || isBulkPoSubmitting}
                                      title={editCheck.reason ?? `Sửa đơn nhập ${po.poCode}`}
                                      aria-label={`Sửa đơn nhập ${po.poCode}`}
                                      onClick={() => handleOpenEditPurchaseOrder(po)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                                    >
                                      <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>Sửa</span>
                                    </button>
                                  );
                                })()}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedPoId(isExpanded ? null : rowKey)
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                                >
                                  <span>{isExpanded ? 'Thu gọn' : 'Xem dòng'}</span>
                                  {isExpanded ? (
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-slate-50/80">
                              <td colSpan={8} className="px-6 py-4 space-y-3">
                                {normalizeExtraFees(po.extraFees).length > 0 && (
                                  <div className="px-3 py-2 bg-blue-50/70 border border-blue-200 rounded-lg text-xs text-blue-950 flex flex-wrap items-center gap-3">
                                    <span className="font-semibold">Phụ phí đơn nhập:</span>
                                    {normalizeExtraFees(po.extraFees).map((fee, fIdx) => (
                                      <span
                                        key={`${fee.label}-${fIdx}`}
                                        className="px-2 py-0.5 bg-white border border-blue-200 rounded"
                                      >
                                        {fee.label}: {formatVnd(fee.amount)}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                {po.items.length === 0 ? (
                                  <p className="text-xs text-slate-500">
                                    Không có chi tiết dòng hàng.
                                  </p>
                                ) : (
                                  <div className="border border-slate-200 bg-white rounded-lg overflow-hidden">
                                    <table className="w-full text-left text-xs">
                                      <thead>
                                        <tr className="bg-slate-100 text-slate-600 border-b border-slate-200">
                                          <th className="py-2 px-3">Mã hàng</th>
                                          <th className="py-2 px-3">Mã vạch</th>
                                          <th className="py-2 px-3">Tên hàng hóa</th>
                                          <th className="py-2 px-3">ĐVT</th>
                                          <th className="py-2 px-3 text-right">SL</th>
                                          <th className="py-2 px-3 text-right">Đơn giá nhập</th>
                                          <th className="py-2 px-3 text-right">Giảm giá</th>
                                          <th className="py-2 px-3 text-right">Giá bán</th>
                                          <th className="py-2 px-3 text-right">Thành tiền</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {po.items.map((item, idx) => {
                                          const matchedProd =
                                            (item.productId
                                              ? productByIdMap.get(item.productId)
                                              : undefined) ??
                                            (item.sku
                                              ? productBySkuMap.get(
                                                  item.sku.trim().toUpperCase(),
                                                )
                                              : undefined);
                                          const displayBarcode =
                                            item.barcode ||
                                            item.newProductBarcode ||
                                            matchedProd?.barcode ||
                                            '—';
                                          return (
                                            <tr key={`${rowKey}-item-${idx}`}>
                                              <td className="py-2 px-3 font-mono text-slate-600">
                                                {item.sku}
                                              </td>
                                              <td className="py-2 px-3 font-mono text-slate-500">
                                                {displayBarcode}
                                              </td>
                                              <td className="py-2 px-3 font-medium text-slate-900">
                                                {item.productName}
                                              </td>
                                              <td className="py-2 px-3 text-slate-600">
                                                {item.unitLabel} (x{formatVnNumber(item.conversionFactor, { maximumFractionDigits: 2 })})
                                              </td>
                                              <td className="py-2 px-3 text-right tabular-nums">
                                                {formatVnNumber(item.quantity, { maximumFractionDigits: 2 })}
                                              </td>
                                              <td className="py-2 px-3 text-right tabular-nums">
                                                {formatVnd(item.unitCost)}
                                              </td>
                                              <td className="py-2 px-3 text-right tabular-nums text-emerald-700">
                                                {item.discountAmount > 0
                                                  ? `${formatVnNumber(item.discountPercent, { maximumFractionDigits: 2 })}% (${formatVnd(item.discountAmount)})`
                                                  : '—'}
                                              </td>
                                              <td className="py-2 px-3 text-right tabular-nums text-blue-700">
                                                {item.sellingPrice !== undefined
                                                  ? formatVnd(item.sellingPrice)
                                                  : '—'}
                                              </td>
                                              <td className="py-2 px-3 text-right font-semibold tabular-nums text-slate-900">
                                                {formatVnd(item.lineTotal)}
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : subTab === 'need-import' ? (
        /* Chọn hàng cần nhập tab */
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-2.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Điều kiện tự động chọn hàng cần nhập (mặc định: Tồn kho - Khách đặt &lt; Tồn nhỏ nhất)
                </p>

                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="need-import-out-of-stock-toggle"
                      checked={includeOutOfStock}
                      onChange={(e) => setIncludeOutOfStock(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-blue-700"
                    />
                    <span>Bổ sung hàng tồn kho &lt;= 0</span>
                  </label>

                  <div className="inline-flex items-center gap-2">
                    <label
                      htmlFor="need-import-manual-threshold"
                      className="text-sm text-slate-800 whitespace-nowrap"
                    >
                      Hoặc nhập mức tồn kho &lt;=:
                    </label>
                    <input
                      id="need-import-manual-threshold"
                      type="text"
                      inputMode="numeric"
                      value={manualThresholdInput}
                      onChange={(e) =>
                        setManualThresholdInput(
                          sanitizeIntegerVndInput(e.target.value),
                        )
                      }
                      placeholder="VD: 5"
                      className="w-24 min-h-[36px] px-2.5 py-1 text-sm text-right font-mono bg-white border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl">
                <div>
                  <p className="text-xs font-medium text-blue-900">
                    Tổng giá trị đơn hàng cần nhập ({checkedNeedRows.length} mặt hàng)
                  </p>
                  <p
                    data-testid="need-import-total-value"
                    className="font-display text-xl font-bold text-blue-700 tabular-nums"
                  >
                    {formatVnd(totalNeedImportValue)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={checkedNeedRows.length === 0}
                    onClick={() =>
                      exportNeedImportToExcel(
                        checkedNeedRows.map((row) => ({
                          sku: row.product.sku,
                          barcode: row.product.barcode,
                          name: row.product.name,
                          quantity: row.quantity,
                          lastImportPrice: row.lastImportPrice,
                        })),
                      )
                    }
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Xuất Excel (.xlsx)</span>
                  </button>

                  <button
                    type="button"
                    disabled={checkedNeedRows.length === 0}
                    onClick={handleCreatePurchaseFromSelectedNeeds}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <PackagePlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Lập phiếu nhập</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
              <div className="relative w-full sm:w-80">
                <Search
                  className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={needImportSearch}
                  onChange={(e) => setNeedImportSearch(e.target.value)}
                  placeholder="Lọc trong danh sách cần nhập..."
                  className="w-full min-h-[38px] pl-9 pr-8 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {hiddenSuggestedCount > 0 && (
                  <button
                    type="button"
                    data-testid="need-import-restore-btn"
                    onClick={handleRestoreSuggestedNeeds}
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Khôi phục gợi ý ({hiddenSuggestedCount})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setNeedWorkspace((prev) => {
                      const nextSelected = { ...prev.selectedMap };
                      for (const row of filteredNeedImportCandidates) {
                        nextSelected[row.product.id] = true;
                      }
                      return { ...prev, selectedMap: nextSelected };
                    });
                  }}
                  disabled={filteredNeedImportCandidates.length === 0}
                  className="px-2.5 py-1 font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer disabled:opacity-50"
                >
                  Chọn tất cả
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNeedWorkspace((prev) => {
                      const nextSelected = { ...prev.selectedMap };
                      for (const row of filteredNeedImportCandidates) {
                        nextSelected[row.product.id] = false;
                      }
                      return { ...prev, selectedMap: nextSelected };
                    });
                  }}
                  disabled={filteredNeedImportCandidates.length === 0}
                  className="px-2.5 py-1 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md cursor-pointer disabled:opacity-50"
                >
                  Bỏ chọn tất cả
                </button>

                {confirmClearAllNeeds ? (
                  <div
                    data-testid="need-import-clear-confirm"
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-rose-50 border border-rose-200 rounded-md"
                  >
                    <span className="font-medium text-rose-800">
                      Xóa sạch {needImportCandidates.length} dòng?
                    </span>
                    <button
                      type="button"
                      data-testid="need-import-clear-confirm-btn"
                      onClick={handleConfirmClearAllNeeds}
                      className="px-2 py-0.5 font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer"
                    >
                      Xác nhận xóa
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAllNeeds(false)}
                      className="px-2 py-0.5 font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded cursor-pointer"
                    >
                      Hủy
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="need-import-clear-all-btn"
                    disabled={needImportCandidates.length === 0}
                    onClick={() => setConfirmClearAllNeeds(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Xóa sạch toàn bộ</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1160px] text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-3 text-center w-10">Chọn</th>
                    <th className="py-3 px-2 text-center w-16">STT</th>
                    <SortableTableHeader
                      columnKey="sku"
                      label="Mã hàng / Mã vạch"
                      sortRules={needImportSortRules}
                      onToggleSort={(key) =>
                        setNeedImportSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="name"
                      label="Tên hàng"
                      sortRules={needImportSortRules}
                      onToggleSort={(key) =>
                        setNeedImportSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="stock"
                      label="Tồn / Đặt"
                      align="right"
                      sortRules={needImportSortRules}
                      onToggleSort={(key) =>
                        setNeedImportSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="minStock"
                      label="Tồn nhỏ nhất"
                      align="right"
                      sortRules={needImportSortRules}
                      onToggleSort={(key) =>
                        setNeedImportSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="maxStock"
                      label="Tồn lớn nhất"
                      align="right"
                      sortRules={needImportSortRules}
                      onToggleSort={(key) =>
                        setNeedImportSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="suggestedQty"
                      label="Số lượng cần nhập"
                      align="right"
                      sortRules={needImportSortRules}
                      onToggleSort={(key) =>
                        setNeedImportSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="lastImportPrice"
                      label="Giá nhập lần trước"
                      align="right"
                      sortRules={needImportSortRules}
                      onToggleSort={(key) =>
                        setNeedImportSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <SortableTableHeader
                      columnKey="lineTotal"
                      label="Thành tiền"
                      align="right"
                      sortRules={needImportSortRules}
                      onToggleSort={(key) =>
                        setNeedImportSortRules((prev) => toggleMultiSort(prev, key))
                      }
                    />
                    <th className="py-3 px-2 text-center w-12">Xóa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {sortedNeedImportCandidates.map((cand, idx) => {
                    const rowState = resolvedNeedRows.find(
                      (r) => r.product.id === cand.product.id,
                    );
                    const checked = rowState?.checked ?? false;
                    const qtyInput =
                      rowState?.qtyInput ?? String(cand.suggestedQty);
                    const lineTotal = rowState?.lineTotal ?? 0;
                    const badge = NEED_IMPORT_REASON_BADGE[cand.reason];
                    const baseUnit =
                      cand.product.baseUnit ?? cand.product.unit ?? 'Cái';
                    const boundDraft = stockBoundsDraftMap[cand.product.id];
                    const minInputVal =
                      boundDraft?.min !== undefined
                        ? boundDraft.min
                        : formatStockBoundInput(cand.product.minStock);
                    const maxInputVal =
                      boundDraft?.max !== undefined
                        ? boundDraft.max
                        : formatStockBoundInput(cand.product.maxStock);
                    const isSavingRowBounds = savingBoundsId === cand.product.id;
                    const isDragging = draggedNeedRowId === cand.product.id;
                    const isDragOver =
                      dragOverNeedRowId === cand.product.id &&
                      draggedNeedRowId !== null &&
                      draggedNeedRowId !== cand.product.id;
                    const isHighlighted = highlightedNeedRowId === cand.product.id;
                    return (
                      <tr
                        key={cand.product.id}
                        draggable
                        onDragStart={(e) => {
                          setDraggedNeedRowId(cand.product.id);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', cand.product.id);
                        }}
                        onDragOver={(e) => {
                          if (!draggedNeedRowId) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverNeedRowId !== cand.product.id) {
                            setDragOverNeedRowId(cand.product.id);
                          }
                        }}
                        onDragLeave={() => {
                          if (dragOverNeedRowId === cand.product.id) {
                            setDragOverNeedRowId(null);
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          handleDropNeedRow(cand.product.id);
                        }}
                        onDragEnd={() => {
                          setDraggedNeedRowId(null);
                          setDragOverNeedRowId(null);
                        }}
                        data-testid={`need-import-row-${cand.product.id}`}
                        className={`align-middle transition-colors ${
                          isDragOver
                            ? 'border-t-2 border-t-blue-600 bg-blue-50/70'
                            : isHighlighted
                              ? 'bg-amber-50'
                              : checked
                                ? 'hover:bg-blue-50/40'
                                : 'bg-slate-50/80 opacity-75'
                        } ${isDragging ? 'opacity-40' : ''}`}
                      >
                        <td className="py-3 px-3 text-center">
                          <input
                            type="checkbox"
                            aria-label={`Chọn nhập ${cand.product.name}`}
                            checked={checked}
                            onChange={(e) =>
                              setNeedWorkspace((prev) => ({
                                ...prev,
                                selectedMap: {
                                  ...prev.selectedMap,
                                  [cand.product.id]: e.target.checked,
                                },
                              }))
                            }
                            className="w-4 h-4 rounded border-slate-300 text-blue-700 cursor-pointer"
                          />
                        </td>
                        <td className="py-3 px-2 text-center text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          <span
                            title="Kéo thả để sắp xếp thứ tự dòng"
                            className="inline-flex items-center justify-center gap-0.5 cursor-grab active:cursor-grabbing select-none"
                          >
                            <GripVertical
                              className="w-3.5 h-3.5 text-slate-400 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{idx + 1}</span>
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-mono text-xs font-semibold text-slate-900">
                            {cand.product.sku}
                          </p>
                          {cand.product.barcode && (
                            <p className="font-mono text-[11px] text-slate-500">
                              {cand.product.barcode}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-semibold text-slate-900">
                            {cand.product.name}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium border rounded-md ${badge.cls}`}
                            >
                              {cand.reason === 'manual-threshold' &&
                              parsedManualThreshold !== null
                                ? `Tồn <= ${parsedManualThreshold}`
                                : badge.label}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right text-xs tabular-nums text-slate-700 whitespace-nowrap">
                          <span>
                            Tồn:{' '}
                            {formatVnNumber(cand.product.stock, {
                              maximumFractionDigits: 2,
                            })}
                          </span>
                          {' · '}
                          <span>
                            Đặt:{' '}
                            {formatVnNumber(cand.product.orderedQuantity ?? 0, {
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <input
                            type="text"
                            inputMode="numeric"
                            disabled={isSavingRowBounds}
                            aria-label={`Tồn nhỏ nhất ${cand.product.name}`}
                            placeholder="—"
                            value={minInputVal}
                            onChange={(e) => {
                              const val = sanitizeIntegerVndInput(e.target.value);
                              setStockBoundsDraftMap((prev) => ({
                                ...prev,
                                [cand.product.id]: {
                                  ...prev[cand.product.id],
                                  min: val,
                                },
                              }));
                            }}
                            onBlur={(e) =>
                              void handleCommitProductStockBounds(
                                cand.product,
                                e.target.value,
                                undefined,
                              )
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                            className="w-20 min-h-[34px] px-2 py-1 text-right text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700 disabled:opacity-60"
                          />
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <input
                            type="text"
                            inputMode="numeric"
                            disabled={isSavingRowBounds}
                            aria-label={`Tồn lớn nhất ${cand.product.name}`}
                            placeholder="—"
                            value={maxInputVal}
                            onChange={(e) => {
                              const val = sanitizeIntegerVndInput(e.target.value);
                              setStockBoundsDraftMap((prev) => ({
                                ...prev,
                                [cand.product.id]: {
                                  ...prev[cand.product.id],
                                  max: val,
                                },
                              }));
                            }}
                            onBlur={(e) =>
                              void handleCommitProductStockBounds(
                                cand.product,
                                undefined,
                                e.target.value,
                              )
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                            className="w-20 min-h-[34px] px-2 py-1 text-right text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700 disabled:opacity-60"
                          />
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label={`Số lượng cần nhập ${cand.product.name}`}
                              value={qtyInput}
                              onChange={(e) => {
                                const nextQty = sanitizeIntegerVndInput(
                                  e.target.value,
                                );
                                setNeedWorkspace((prev) => ({
                                  ...prev,
                                  customQtyMap: {
                                    ...prev.customQtyMap,
                                    [cand.product.id]: nextQty,
                                  },
                                }));
                              }}
                              className="w-20 min-h-[34px] px-2 py-1 text-right text-sm font-semibold font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                            />
                            <span className="text-xs text-slate-500">
                              {baseUnit}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-slate-700 whitespace-nowrap">
                          {formatVnd(cand.lastImportPrice)}
                        </td>
                        <td className="py-3 px-3 text-right font-bold tabular-nums text-blue-700 whitespace-nowrap">
                          {formatVnd(checked ? lineTotal : 0)}
                        </td>
                        <td className="py-3 px-2 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              handleRemoveNeedImportRow(cand.product.id)
                            }
                            title="Xóa dòng khỏi danh sách cần nhập"
                            aria-label={`Xóa dòng ${cand.product.name}`}
                            className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}

                  <tr
                    data-testid="need-import-blank-row"
                    className="bg-teal-50/35 align-top"
                  >
                    <td className="py-3 px-3 text-center">
                      <span
                        aria-hidden="true"
                        className="inline-block w-4 h-4 rounded border border-dashed border-teal-400 bg-white/70"
                      />
                    </td>
                    <td className="py-3 px-2 text-center text-xs font-semibold text-teal-700 tabular-nums">
                      +
                    </td>
                    <td colSpan={9} className="py-2.5 px-3">
                      <div className="space-y-2 max-w-2xl">
                        <div className="relative">
                          <Search
                            className="w-4 h-4 text-teal-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <input
                            ref={blankNeedInputRef}
                            type="search"
                            data-testid="need-import-blank-row-input"
                            value={needPickerSearch}
                            onFocus={() => setIsNeedPickerFocused(true)}
                            onBlur={() => {
                              window.setTimeout(() => {
                                setIsNeedPickerFocused(false);
                              }, 150);
                            }}
                            onChange={(e) => {
                              setNeedPickerSearch(e.target.value);
                              setIsNeedPickerFocused(true);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setNeedPickerSearch('');
                                setIsNeedPickerFocused(false);
                                e.currentTarget.blur();
                              } else if (
                                e.key === 'Enter' &&
                                blankNeedPickerProducts.length > 0 &&
                                needPickerSearch.trim().length > 0
                              ) {
                                e.preventDefault();
                                handleSelectBlankNeedProduct(
                                  blankNeedPickerProducts[0],
                                );
                              }
                            }}
                            placeholder="Tìm & chọn mã hàng, mã vạch hoặc tên hàng để thêm (trùng hàng ở trên sẽ tự gộp & chuyển xuống cuối)..."
                            className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-sm bg-white border border-dashed border-teal-500 rounded-lg focus:border-solid focus:outline-2 focus:outline-teal-700"
                          />
                        </div>

                        {(isNeedPickerFocused || needPickerSearch.trim().length > 0) && (
                          <div
                            data-testid="need-import-blank-row-dropdown"
                            className="max-h-60 overflow-y-auto bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 shadow-sm"
                          >
                            {blankNeedPickerProducts.length === 0 ? (
                              <p className="px-3 py-3 text-xs text-slate-500 text-center">
                                Không tìm thấy sản phẩm phù hợp.
                              </p>
                            ) : (
                              blankNeedPickerProducts.map((prod) => {
                                const existingRow = resolvedNeedRows.find(
                                  (r) => r.product.id === prod.id,
                                );
                                const lastCost =
                                  latestCostMap.get(prod.id) ??
                                  Math.max(0, prod.costPrice ?? 0);
                                return (
                                  <button
                                    key={prod.id}
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() =>
                                      handleSelectBlankNeedProduct(prod)
                                    }
                                    className="w-full px-3 py-2 text-left hover:bg-teal-50 flex items-center justify-between gap-3 cursor-pointer"
                                  >
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <p className="text-sm font-semibold text-slate-900 truncate">
                                          {prod.name}
                                        </p>
                                        {existingRow && (
                                          <span className="px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 bg-amber-100 border border-amber-200 rounded">
                                            Đã có · SL: {existingRow.quantity}
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] font-mono text-slate-500 truncate">
                                        {prod.sku}
                                        {prod.barcode ? ` · ${prod.barcode}` : ''}
                                      </p>
                                    </div>
                                    <div className="text-right text-xs tabular-nums shrink-0 text-slate-600">
                                      <div>
                                        Tồn:{' '}
                                        <strong>
                                          {formatVnNumber(prod.stock, {
                                            maximumFractionDigits: 2,
                                          })}
                                        </strong>
                                      </div>
                                      <div className="text-[11px] text-slate-500">
                                        {formatVnd(lastCost)}
                                      </div>
                                    </div>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* Nhà cung cấp management tab */
        <div className="space-y-4">
          <div className="relative w-full md:w-96">
            <label htmlFor="suppliers-search" className="sr-only">
              Tìm nhà cung cấp
            </label>
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="suppliers-search"
              type="search"
              value={supplierSearchQuery}
              onChange={(e) => setSupplierSearchQuery(e.target.value)}
              placeholder="Tìm tên NCC, viết tắt, MST, SĐT, ngân hàng..."
              className="w-full min-h-[42px] pl-10 pr-9 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
            />
            {supplierSearchQuery && (
              <button
                type="button"
                onClick={() => setSupplierSearchQuery('')}
                aria-label="Xóa tìm kiếm nhà cung cấp"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            {filteredSuppliers.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <p className="font-display text-base font-semibold text-slate-900">
                  {suppliers.length === 0
                    ? 'Chưa có nhà cung cấp nào'
                    : 'Không tìm thấy nhà cung cấp phù hợp'}
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Nhấn &quot;Thêm nhà cung cấp&quot; để lưu thông tin nguồn hàng mới.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1040px] text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <SortableTableHeader
                        columnKey="name"
                        label="Nhà cung cấp / Viết tắt"
                        sortRules={supplierSortRules}
                        onToggleSort={(key) =>
                          setSupplierSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="phone"
                        label="Liên hệ & MST"
                        sortRules={supplierSortRules}
                        onToggleSort={(key) =>
                          setSupplierSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="bankAccount"
                        label="Tài khoản ngân hàng"
                        sortRules={supplierSortRules}
                        onToggleSort={(key) =>
                          setSupplierSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="supplyCategory"
                        label="Khu vực & Điều khoản"
                        sortRules={supplierSortRules}
                        onToggleSort={(key) =>
                          setSupplierSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="notes"
                        label="Ghi chú"
                        sortRules={supplierSortRules}
                        onToggleSort={(key) =>
                          setSupplierSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="debt"
                        label="Còn nợ NCC"
                        align="right"
                        sortRules={supplierSortRules}
                        onToggleSort={(key) =>
                          setSupplierSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <th className="py-3 px-4 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {sortedSuppliers.map((sup) => {
                      const supDebt = supplierDebtMap.get(sup.id)?.debtAmount ?? 0;
                      return (
                        <tr
                          key={sup.id}
                          onClick={() => openEditSupplier(sup)}
                          className="hover:bg-blue-50/40 align-top cursor-pointer transition-colors"
                        >
                          <td className="py-3.5 px-4">
                            <p className="font-semibold text-slate-900">
                              {sup.name}
                            </p>
                            {sup.shortName && (
                              <span className="mt-1 inline-flex items-center px-2 py-0.5 text-[11px] font-mono font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded">
                                {sup.shortName}
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-xs space-y-1 whitespace-nowrap">
                            {sup.phone ? (
                              <p className="inline-flex items-center gap-1.5 font-mono text-slate-800">
                                <Phone className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                                {sup.phone}
                              </p>
                            ) : (
                              <p className="text-slate-400">—</p>
                            )}
                            {sup.email && (
                              <p className="text-slate-600">{sup.email}</p>
                            )}
                            {sup.taxCode && (
                              <p className="font-mono text-slate-500">
                                MST: {sup.taxCode}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-700 max-w-[210px]">
                            {sup.bankAccount || sup.bankName ? (
                              <div className="space-y-0.5">
                                {sup.bankAccount && (
                                  <p className="font-mono font-semibold text-slate-900">
                                    {sup.bankAccount}
                                  </p>
                                )}
                                {sup.bankName && (
                                  <p className="text-slate-600">{sup.bankName}</p>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-700 max-w-[240px] space-y-0.5">
                            {sup.supplyCategory && (
                              <p className="font-medium text-emerald-800">
                                {sup.supplyCategory}
                              </p>
                            )}
                            {sup.area && (
                              <p className="text-slate-700">Khu vực: {sup.area}</p>
                            )}
                            {sup.paymentTerms && (
                              <p className="text-blue-700 font-medium">
                                ĐKTT: {sup.paymentTerms}
                              </p>
                            )}
                            <p className="text-slate-500">{sup.address || '—'}</p>
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-500 max-w-[180px]">
                            {sup.notes || '—'}
                          </td>
                          <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap">
                            {supDebt > 0 ? (
                              <span className="font-bold text-amber-800">
                                {formatVnd(supDebt)}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-400">0đ</span>
                            )}
                          </td>
                          <td
                            className="py-3.5 px-4 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1.5">
                              {supDebt > 0 && onOpenCashVoucher && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenCashVoucher({
                                      voucherType: 'payment',
                                      category: 'supplier_debt',
                                      supplierId: sup.id,
                                      counterpartyName: sup.name,
                                      amount: supDebt,
                                      note: `Chi trả nợ NCC ${sup.name}`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg cursor-pointer"
                                >
                                  <Receipt className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Trả nợ</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditSupplier(sup)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Sửa</span>
                              </button>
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
        </div>
      )}

      {isSupplierModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="supplier-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-2xl bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3
                id="supplier-modal-title"
                className="font-display text-lg font-bold text-slate-900"
              >
                {supplierForm.id ? 'Chỉnh sửa nhà cung cấp' : 'Thêm nhà cung cấp mới'}
              </h3>
              <button
                type="button"
                onClick={() => setIsSupplierModalOpen(false)}
                aria-label="Đóng hộp thoại nhà cung cấp"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveSupplier(e)}
              className="p-5 space-y-4 overflow-y-auto"
            >
              {supplierForm.id && editingSupplierDebt && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <div>
                      <span className="text-slate-500 block">Tổng nhập</span>
                      <strong className="text-sm text-slate-900 tabular-nums">
                        {formatVnd(editingSupplierDebt.totalPurchaseAmount)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Đã thanh toán</span>
                      <strong className="text-sm text-emerald-700 tabular-nums">
                        {formatVnd(editingSupplierDebt.totalPaidAmount)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Còn nợ NCC</span>
                      <strong
                        className={`text-sm tabular-nums ${
                          editingSupplierDebt.debtAmount > 0
                            ? 'text-amber-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {formatVnd(editingSupplierDebt.debtAmount)}
                      </strong>
                    </div>
                  </div>
                  {editingSupplierDebt.debtAmount > 0 && onOpenCashVoucher && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsSupplierModalOpen(false);
                        onOpenCashVoucher({
                          voucherType: 'payment',
                          category: 'supplier_debt',
                          supplierId: supplierForm.id,
                          counterpartyName: supplierForm.name,
                          amount: editingSupplierDebt.debtAmount,
                          note: `Chi trả nợ NCC ${supplierForm.name}`,
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg cursor-pointer"
                    >
                      <Receipt className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Chi trả nợ NCC</span>
                    </button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tên nhà cung cấp *
                  </label>
                  <input
                    type="text"
                    required
                    value={supplierForm.name}
                    onChange={(e) =>
                      setSupplierForm((prev) => ({ ...prev, name: e.target.value }))
                    }
                    placeholder="VD: Công ty VPP Hồng Hà"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tên viết tắt
                  </label>
                  <input
                    type="text"
                    value={supplierForm.shortName}
                    onChange={(e) =>
                      setSupplierForm((prev) => ({
                        ...prev,
                        shortName: e.target.value,
                      }))
                    }
                    placeholder="VD: HH"
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Số điện thoại
                  </label>
                  <input
                    type="tel"
                    value={supplierForm.phone}
                    onChange={(e) =>
                      setSupplierForm((prev) => ({ ...prev, phone: e.target.value }))
                    }
                    placeholder="0912345678"
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Mã số thuế
                  </label>
                  <input
                    type="text"
                    value={supplierForm.taxCode}
                    onChange={(e) =>
                      setSupplierForm((prev) => ({
                        ...prev,
                        taxCode: e.target.value,
                      }))
                    }
                    placeholder="0101234567"
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={supplierForm.email}
                    onChange={(e) =>
                      setSupplierForm((prev) => ({
                        ...prev,
                        email: e.target.value,
                      }))
                    }
                    placeholder="lienhe@nhacungcap.vn"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Số tài khoản
                  </label>
                  <input
                    type="text"
                    value={supplierForm.bankAccount}
                    onChange={(e) =>
                      setSupplierForm((prev) => ({
                        ...prev,
                        bankAccount: e.target.value,
                      }))
                    }
                    placeholder="1903..."
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Ngân hàng &amp; chi nhánh
                  </label>
                  <input
                    type="text"
                    value={supplierForm.bankName}
                    onChange={(e) =>
                      setSupplierForm((prev) => ({
                        ...prev,
                        bankName: e.target.value,
                      }))
                    }
                    placeholder="VD: Vietcombank - CN Thành Công"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Loại hàng cung cấp
                  </label>
                  <input
                    type="text"
                    value={supplierForm.supplyCategory}
                    onChange={(e) =>
                      setSupplierForm((prev) => ({
                        ...prev,
                        supplyCategory: e.target.value,
                      }))
                    }
                    placeholder="Văn phòng phẩm, giấy in, đồ chơi..."
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Khu vực
                  </label>
                  <input
                    type="text"
                    value={supplierForm.area}
                    onChange={(e) =>
                      setSupplierForm((prev) => ({ ...prev, area: e.target.value }))
                    }
                    placeholder="VD: Hà Nội, Miền Bắc..."
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Điều khoản thanh toán
                  </label>
                  <input
                    type="text"
                    value={supplierForm.paymentTerms}
                    onChange={(e) =>
                      setSupplierForm((prev) => ({
                        ...prev,
                        paymentTerms: e.target.value,
                      }))
                    }
                    placeholder="VD: Công nợ 15 ngày / Tiền mặt khi giao..."
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Địa chỉ
                  </label>
                  <input
                    type="text"
                    value={supplierForm.address}
                    onChange={(e) =>
                      setSupplierForm((prev) => ({ ...prev, address: e.target.value }))
                    }
                    placeholder="Số nhà, đường, quận/huyện..."
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Ghi chú
                </label>
                <textarea
                  rows={2}
                  value={supplierForm.notes}
                  onChange={(e) =>
                    setSupplierForm((prev) => ({ ...prev, notes: e.target.value }))
                  }
                  placeholder="Chiết khấu, điều khoản công nợ, lịch giao hàng..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              {supplierForm.id && editingSupplierOrders.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-700">
                    5 phiếu nhập gần nhất
                  </p>
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg text-xs">
                    {editingSupplierOrders.map((po) => {
                      const rem = getPurchaseOrderRemainingDebt(po);
                      return (
                        <div
                          key={po.id ?? po.poCode}
                          className="px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div>
                            <span className="font-mono font-semibold text-slate-900">
                              {po.poCode}
                            </span>
                            <span className="text-slate-500 ml-2">
                              {po.importedAt}
                            </span>
                          </div>
                          <div className="text-right tabular-nums">
                            <span className="font-semibold text-slate-900">
                              {formatVnd(po.totalAmount)}
                            </span>
                            {rem > 0 ? (
                              <span className="ml-2 text-amber-700 font-semibold">
                                (Nợ {formatVnd(rem)})
                              </span>
                            ) : (
                              <span className="ml-2 text-emerald-700">
                                Đã trả
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {supplierError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                >
                  {supplierError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <div>
                  {supplierForm.id &&
                    (confirmDeleteSupplierId === supplierForm.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void handleDeleteSupplier({
                              id: supplierForm.id!,
                              name: supplierForm.name,
                              shortName: supplierForm.shortName || null,
                              taxCode: supplierForm.taxCode || null,
                              phone: supplierForm.phone,
                              address: supplierForm.address,
                              area: supplierForm.area || null,
                              paymentTerms: supplierForm.paymentTerms || null,
                              bankAccount: supplierForm.bankAccount || null,
                              bankName: supplierForm.bankName || null,
                              email: supplierForm.email || null,
                              supplyCategory: supplierForm.supplyCategory || null,
                              notes: supplierForm.notes,
                            })
                          }
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
                        >
                          Xác nhận xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSupplierId(null)}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSupplierId(supplierForm.id!)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Xóa NCC</span>
                      </button>
                    ))}
                </div>

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setIsSupplierModalOpen(false)}
                    className="min-h-[38px] px-3.5 py-1.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    Đóng
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingSupplier}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>{isSavingSupplier ? 'Đang lưu...' : 'Lưu nhà cung cấp'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
