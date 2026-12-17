import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  FolderSearch,
  FolderTree,
  History,
  Package,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { getGoogleDriveAccessToken } from '../lib/googleDriveAuth';
import { renameDriveFilesForSkuChange } from '../lib/googleDriveSync';
import {
  bulkDeleteAdminCategories,
  bulkDeleteAdminProducts,
  bulkUpdateAdminCategories,
  bulkUpdateAdminProducts,
  deleteAdminCategory,
  deleteAdminProduct,
  fetchProductStockMovements,
  upsertAdminCategory,
  upsertAdminProduct,
  type UpsertProductInput,
} from '../lib/supabaseAdmin';
import { renameSupabaseProductImagesForSku } from '../lib/supabaseStorage';
import type {
  CategoryNode,
  Product,
  ProductStockFilter,
  PurchasePackOption,
  StockMovementRecord,
  StockMovementType,
  UserRole,
} from '../types/shop';
import {
  downloadProductTemplateExcel,
  exportProductsToExcel,
  parseProductsImportWorkbook,
} from '../utils/adminExcelLogic';
import {
  buildBulkCategoryUpdatePayload,
  buildBulkProductUpdatePayload,
  formatVariantsInput,
  matchesProductStockFilter,
  normalizePurchasePackOptions,
  parseImageUrlsInput,
  parseNullableVatPercent,
  parseVariantsInput,
  resolveProductVatPercent,
  slugifyVietnamese,
  type BulkCategoryActiveMode,
  type BulkCategoryFeaturedMode,
  type BulkCategoryVatMode,
  type BulkProductActiveMode,
  type BulkProductBaseUnitMode,
  type BulkProductCategoryMode,
  type BulkProductFeaturedMode,
  type BulkProductStockBoundMode,
  type BulkProductVatMode,
} from '../utils/adminLogic';
import {
  DEFAULT_DRIVE_FOLDER_NAME,
  normalizeSkuMatchKey,
} from '../utils/imageSyncLogic';
import {
  formatVnNumber,
  formatVnd,
  normalizeVietnameseText,
  parseRoundedVnd,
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
import { ImageFolderScannerModal } from './ImageFolderScannerModal';
import { ProductImageUploader } from './ProductImageUploader';
import { SafeImage } from './SafeImage';
import { SortableTableHeader } from './SortableTableHeader';

interface ProductsAdminPanelProps {
  products: Product[];
  categories: CategoryNode[];
  userRole?: UserRole;
  isLoading: boolean;
  notice?: string;
  pendingProductToEdit?: { product: Product; nonce: number } | null;
  onConsumePendingProductToEdit?: () => void;
  pendingStockFilter?: { stockFilter: ProductStockFilter; nonce: number } | null;
  onConsumePendingStockFilter?: () => void;
  onRefresh: () => Promise<void>;
}

type ProductsSubTab = 'products' | 'categories';

interface ProductFormState {
  id?: string;
  originalSku?: string;
  categoryId: string;
  sku: string;
  barcode: string;
  name: string;
  brand: string;
  sellingPrice: string;
  costPrice: string;
  vatPercent: string;
  stockQuantity: string;
  minStock: string;
  maxStock: string;
  baseUnit: string;
  unit: string;
  conversionRate: string;
  allowSinglePiece: boolean;
  packRows: Array<{ label: string; factor: string; sellingPrice: string }>;
  variantsText: string;
  imageUrlsText: string;
  notes: string;
  isActive: boolean;
  isFeatured: boolean;
}

interface CategoryFormState {
  id?: string;
  name: string;
  slug: string;
  slugTouched: boolean;
  parentId: string;
  sortOrder: string;
  vatPercent: string;
  isActive: boolean;
  isFeatured: boolean;
}

const EMPTY_PRODUCT_FORM: ProductFormState = {
  originalSku: undefined,
  categoryId: '',
  sku: '',
  barcode: '',
  name: '',
  brand: '',
  sellingPrice: '0',
  costPrice: '0',
  vatPercent: '',
  stockQuantity: '0',
  minStock: '',
  maxStock: '',
  baseUnit: 'Cái',
  unit: 'Cái',
  conversionRate: '1',
  allowSinglePiece: true,
  packRows: [],
  variantsText: '',
  imageUrlsText: '',
  notes: '',
  isActive: true,
  isFeatured: false,
};

const EMPTY_CATEGORY_FORM: CategoryFormState = {
  name: '',
  slug: '',
  slugTouched: false,
  parentId: '',
  sortOrder: '0',
  vatPercent: '',
  isActive: true,
  isFeatured: false,
};

const STOCK_MOVEMENT_LABELS: Record<StockMovementType, string> = {
  purchase_in: 'Nhập hàng',
  sale_out: 'Xuất bán hàng',
  sale_cancel_in: 'Hủy đơn / Hoàn kho',
  order_edit_adjust: 'Điều chỉnh sửa đơn',
  manual_adjust: 'Sửa tồn kho thủ công',
  initial_stock: 'Tồn kho ban đầu',
};

export function ProductsAdminPanel({
  products,
  categories,
  userRole = 'manager',
  isLoading,
  notice,
  pendingProductToEdit = null,
  onConsumePendingProductToEdit,
  pendingStockFilter = null,
  onConsumePendingStockFilter,
  onRefresh,
}: ProductsAdminPanelProps) {
  const [subTab, setSubTab] = useState<ProductsSubTab>('products');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategoryId, setFilterCategoryId] = useState<string>('all');
  const [filterActive, setFilterActive] = useState<'all' | 'active' | 'inactive'>(
    'all',
  );
  const [filterStock, setFilterStock] = useState<ProductStockFilter>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'name-asc' | 'price-asc' | 'price-desc'>('newest');
  const [productSortRules, setProductSortRules] = useState<SortRule[]>([]);
  const [categorySortRules, setCategorySortRules] = useState<SortRule[]>([]);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [bulkCategoryMode, setBulkCategoryMode] =
    useState<BulkProductCategoryMode>('keep');
  const [bulkCategoryId, setBulkCategoryId] = useState('');
  const [bulkVatMode, setBulkVatMode] = useState<BulkProductVatMode>('keep');
  const [bulkVatVal, setBulkVatVal] = useState('');
  const [bulkActiveMode, setBulkActiveMode] = useState<BulkProductActiveMode>('keep');
  const [bulkFeaturedMode, setBulkFeaturedMode] =
    useState<BulkProductFeaturedMode>('keep');
  const [bulkBaseUnitMode, setBulkBaseUnitMode] =
    useState<BulkProductBaseUnitMode>('keep');
  const [bulkBaseUnitVal, setBulkBaseUnitVal] = useState('');
  const [bulkMinMode, setBulkMinMode] = useState<BulkProductStockBoundMode>('keep');
  const [bulkMinVal, setBulkMinVal] = useState('');
  const [bulkMaxMode, setBulkMaxMode] = useState<BulkProductStockBoundMode>('keep');
  const [bulkMaxVal, setBulkMaxVal] = useState('');
  const [isBulkApplying, setIsBulkApplying] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  const [isProductFormOpen, setIsProductFormOpen] = useState(false);
  const [productForm, setProductForm] =
    useState<ProductFormState>(EMPTY_PRODUCT_FORM);
  const [productError, setProductError] = useState<string | null>(null);
  const [isSavingProduct, setIsSavingProduct] = useState(false);
  const [confirmDeleteProductId, setConfirmDeleteProductId] = useState<
    string | null
  >(null);

  const [isCategoryFormOpen, setIsCategoryFormOpen] = useState(false);
  const [categoryForm, setCategoryForm] =
    useState<CategoryFormState>(EMPTY_CATEGORY_FORM);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [confirmDeleteCategoryId, setConfirmDeleteCategoryId] = useState<
    string | null
  >(null);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [bulkCatVatMode, setBulkCatVatMode] =
    useState<BulkCategoryVatMode>('keep');
  const [bulkCatVatVal, setBulkCatVatVal] = useState('');
  const [bulkCatActiveMode, setBulkCatActiveMode] =
    useState<BulkCategoryActiveMode>('keep');
  const [bulkCatFeaturedMode, setBulkCatFeaturedMode] =
    useState<BulkCategoryFeaturedMode>('keep');
  const [isBulkCategoryApplying, setIsBulkCategoryApplying] = useState(false);
  const [confirmBulkCategoryDelete, setConfirmBulkCategoryDelete] =
    useState(false);

  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);

  const [isStockCardOpen, setIsStockCardOpen] = useState(false);
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);
  const [isLoadingStockCard, setIsLoadingStockCard] = useState(false);
  const [stockCardError, setStockCardError] = useState<string | null>(null);
  const [stockCardTypeFilter, setStockCardTypeFilter] = useState<
    'all' | StockMovementType
  >('all');
  const [stockCardFromDate, setStockCardFromDate] = useState('');
  const [stockCardToDate, setStockCardToDate] = useState('');

  const loadStockCardForProduct = useCallback(async (productId: string) => {
    setIsLoadingStockCard(true);
    setStockCardError(null);
    const res = await fetchProductStockMovements(productId);
    setStockMovements(res.movements);
    if (res.errorMessage) {
      setStockCardError(res.errorMessage);
    }
    setIsLoadingStockCard(false);
  }, []);

  const handleOpenStockCard = () => {
    if (!productForm.id) return;
    setStockCardTypeFilter('all');
    setStockCardFromDate('');
    setStockCardToDate('');
    setStockMovements([]);
    setIsStockCardOpen(true);
    void loadStockCardForProduct(productForm.id);
  };

  const filteredStockMovements = useMemo(() => {
    const fromMs = stockCardFromDate
      ? new Date(`${stockCardFromDate}T00:00:00`).getTime()
      : NaN;
    const toMs = stockCardToDate
      ? new Date(`${stockCardToDate}T23:59:59.999`).getTime()
      : NaN;
    return stockMovements.filter((m) => {
      if (stockCardTypeFilter !== 'all' && m.movementType !== stockCardTypeFilter) {
        return false;
      }
      if (Number.isFinite(fromMs) || Number.isFinite(toMs)) {
        const ts = m.createdAtIso ? Date.parse(m.createdAtIso) : NaN;
        if (!Number.isFinite(ts)) return false;
        if (Number.isFinite(fromMs) && ts < fromMs) return false;
        if (Number.isFinite(toMs) && ts > toMs) return false;
      }
      return true;
    });
  }, [stockMovements, stockCardTypeFilter, stockCardFromDate, stockCardToDate]);

  const stockCardSummary = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const m of filteredStockMovements) {
      if (m.quantityDelta > 0) totalIn += m.quantityDelta;
      else if (m.quantityDelta < 0) totalOut += Math.abs(m.quantityDelta);
    }
    return {
      totalIn: Number(totalIn.toFixed(2)),
      totalOut: Number(totalOut.toFixed(2)),
      count: filteredStockMovements.length,
    };
  }, [filteredStockMovements]);

  const categoryById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );

  const orderedCategories = useMemo(() => {
    const roots = categories
      .filter((c) => !c.parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'));
    const childrenByParent = new Map<string, CategoryNode[]>();
    for (const c of categories) {
      if (c.parentId) {
        const list = childrenByParent.get(c.parentId) ?? [];
        list.push(c);
        childrenByParent.set(c.parentId, list);
      }
    }

    const result: Array<{ category: CategoryNode; depth: number }> = [];
    const visited = new Set<string>();
    const appendTree = (node: CategoryNode, depth: number) => {
      if (visited.has(node.id)) return;
      visited.add(node.id);
      result.push({ category: node, depth });
      const children = (childrenByParent.get(node.id) ?? []).sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'),
      );
      for (const child of children) {
        appendTree(child, depth + 1);
      }
    };

    for (const root of roots) {
      appendTree(root, 0);
    }
    for (const c of categories) {
      if (!visited.has(c.id)) {
        appendTree(c, 0);
      }
    }
    return result;
  }, [categories]);

  const validSelectedCategoryIds = useMemo(() => {
    const existingSet = new Set(categories.map((c) => c.id));
    return selectedCategoryIds.filter((id) => existingSet.has(id));
  }, [categories, selectedCategoryIds]);

  const selectedCategoryIdSet = useMemo(
    () => new Set(validSelectedCategoryIds),
    [validSelectedCategoryIds],
  );

  const allCategoriesSelected =
    orderedCategories.length > 0 &&
    orderedCategories.every(({ category }) =>
      selectedCategoryIdSet.has(category.id),
    );

  const toggleSelectAllCategories = () => {
    const allIds = orderedCategories.map(({ category }) => category.id);
    if (allCategoriesSelected) {
      setSelectedCategoryIds([]);
    } else {
      setSelectedCategoryIds(allIds);
    }
    setConfirmBulkCategoryDelete(false);
  };

  const toggleSelectCategory = (categoryId: string) => {
    setSelectedCategoryIds((prev) =>
      prev.includes(categoryId)
        ? prev.filter((id) => id !== categoryId)
        : [...prev, categoryId],
    );
    setConfirmBulkCategoryDelete(false);
  };

  const filteredProducts = useMemo(() => {
    const baseFiltered = products.filter((p) => {
      if (filterCategoryId !== 'all' && p.categoryId !== filterCategoryId) {
        return false;
      }
      if (filterActive === 'active' && p.isActive === false) return false;
      if (filterActive === 'inactive' && p.isActive !== false) return false;
      if (!matchesProductStockFilter(p, filterStock)) return false;
      return true;
    });

    const trimmedQuery = searchQuery.trim();
    if (trimmedQuery) {
      return searchAndRankProducts(baseFiltered, trimmedQuery, {
        includeExtraFields: true,
        secondaryComparator: (a, b) => {
          if (sortBy === 'newest') {
            return sortProductsByNewest([a, b])[0].id === a.id ? -1 : 1;
          }
          if (sortBy === 'price-asc') return a.price - b.price;
          if (sortBy === 'price-desc') return b.price - a.price;
          return a.name.localeCompare(b.name, 'vi');
        },
      });
    }

    if (sortBy === 'newest') {
      return sortProductsByNewest(baseFiltered);
    }
    return [...baseFiltered].sort((a, b) => {
      if (sortBy === 'price-asc') return a.price - b.price;
      if (sortBy === 'price-desc') return b.price - a.price;
      return a.name.localeCompare(b.name, 'vi');
    });
  }, [products, searchQuery, filterCategoryId, filterActive, filterStock, sortBy]);

  const displayedProducts = useMemo(
    () =>
      sortRowsByMultiColumns(filteredProducts, productSortRules, {
        name: (p) => p.name,
        sku: (p) => p.sku,
        costPrice: (p) => p.costPrice ?? 0,
        price: (p) => p.price,
        stock: (p) => p.stock,
        orderedQuantity: (p) => p.orderedQuantity ?? 0,
      }),
    [filteredProducts, productSortRules],
  );

  const displayedCategories = useMemo(() => {
    if (categorySortRules.length === 0) return orderedCategories;
    return sortRowsByMultiColumns(orderedCategories, categorySortRules, {
      name: (row) => row.category.name,
      parentName: (row) =>
        row.category.parentId
          ? categoryById.get(row.category.parentId)?.name ?? ''
          : 'Nhóm gốc',
      slug: (row) => row.category.slug,
      vatPercent: (row) => row.category.vatPercent ?? null,
      sortOrder: (row) => row.category.sortOrder,
      isActive: (row) => (row.category.isActive ? 1 : 0),
    });
  }, [orderedCategories, categorySortRules, categoryById]);

  const validSelectedProductIds = useMemo(() => {
    const existingSet = new Set(products.map((p) => p.id));
    return selectedProductIds.filter((id) => existingSet.has(id));
  }, [products, selectedProductIds]);

  const selectedProductIdSet = useMemo(
    () => new Set(validSelectedProductIds),
    [validSelectedProductIds],
  );

  const allVisibleSelected =
    filteredProducts.length > 0 &&
    filteredProducts.every((p) => selectedProductIdSet.has(p.id));

  const toggleSelectAllVisible = () => {
    const visibleIds = filteredProducts.map((p) => p.id);
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedProductIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedProductIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
    setConfirmBulkDelete(false);
  };

  const toggleSelectProduct = (productId: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId],
    );
    setConfirmBulkDelete(false);
  };

  const handleApplyBulkProductUpdate = async () => {
    const built = buildBulkProductUpdatePayload({
      productIds: validSelectedProductIds,
      categoryMode: bulkCategoryMode,
      categoryId: bulkCategoryId,
      vatMode: bulkVatMode,
      vatValue: bulkVatVal,
      baseUnitMode: bulkBaseUnitMode,
      baseUnitValue: bulkBaseUnitVal,
      activeMode: bulkActiveMode,
      featuredMode: bulkFeaturedMode,
      minStockMode: bulkMinMode,
      minStockValue: bulkMinVal,
      maxStockMode: bulkMaxMode,
      maxStockValue: bulkMaxVal,
    });
    if (built.errorMessage) {
      setStatusFeedback(built.errorMessage);
      return;
    }

    setIsBulkApplying(true);
    try {
      const res = await bulkUpdateAdminProducts(built);
      if (res.errorMessage) {
        setStatusFeedback(`Không thể cập nhật hàng loạt: ${res.errorMessage}`);
        return;
      }
      setStatusFeedback(
        `Đã cập nhật hàng loạt ${res.updatedCount} mặt hàng.`,
      );
      setSelectedProductIds([]);
      setBulkCategoryMode('keep');
      setBulkCategoryId('');
      setBulkVatMode('keep');
      setBulkVatVal('');
      setBulkActiveMode('keep');
      setBulkFeaturedMode('keep');
      setBulkBaseUnitMode('keep');
      setBulkBaseUnitVal('');
      setBulkMinMode('keep');
      setBulkMinVal('');
      setBulkMaxMode('keep');
      setBulkMaxVal('');
      await onRefresh();
    } finally {
      setIsBulkApplying(false);
    }
  };

  const handleBulkDeleteProducts = async () => {
    if (validSelectedProductIds.length === 0) return;
    setIsBulkApplying(true);
    try {
      const res = await bulkDeleteAdminProducts(validSelectedProductIds);
      setConfirmBulkDelete(false);
      if (res.errorMessage) {
        setStatusFeedback(`Không thể xóa hàng hóa: ${res.errorMessage}`);
        return;
      }
      setStatusFeedback(`Đã xóa ${res.deletedCount} hàng hóa đã chọn.`);
      setSelectedProductIds([]);
      await onRefresh();
    } finally {
      setIsBulkApplying(false);
    }
  };

  const stats = useMemo(() => {
    const totalProducts = products.length;
    const activeProducts = products.filter((p) => p.isActive !== false).length;
    const lowStockProducts = products.filter((p) =>
      p.minStock !== null && p.minStock !== undefined
        ? p.stock <= p.minStock
        : p.stock <= 0,
    ).length;
    const totalCategories = categories.length;
    return { totalProducts, activeProducts, lowStockProducts, totalCategories };
  }, [products, categories]);

  const openCreateProduct = () => {
    setProductForm({
      ...EMPTY_PRODUCT_FORM,
      categoryId: categories[0]?.id ?? '',
    });
    setConfirmDeleteProductId(null);
    setProductError(null);
    setIsProductFormOpen(true);
  };

  const openEditProduct = useCallback((product: Product) => {
    const imageList =
      product.images && product.images.length > 0
        ? product.images
        : product.image
          ? [product.image]
          : [];
    const configuredPacks = product.purchasePackOptions;
    let allowSinglePiece = true;
    let packRows: Array<{ label: string; factor: string; sellingPrice: string }> = [];

    if (Array.isArray(configuredPacks) && configuredPacks.length > 0) {
      allowSinglePiece = configuredPacks.some((opt) => Number(opt.factor) === 1);
      packRows = configuredPacks
        .filter((opt) => Number(opt.factor) !== 1)
        .map((opt) => ({
          label: opt.label,
          factor: String(opt.factor),
          sellingPrice:
            opt.sellingPrice !== null &&
            opt.sellingPrice !== undefined &&
            Number(opt.sellingPrice) > 0
              ? String(Math.round(Number(opt.sellingPrice)))
              : '',
        }));
    } else if (
      (product.conversionRate ?? 1) > 1 &&
      product.unit &&
      product.unit !== (product.baseUnit ?? product.unit)
    ) {
      packRows = [
        {
          label: product.unit,
          factor: String(product.conversionRate),
          sellingPrice: '',
        },
      ];
    }

    setProductForm({
      id: product.id,
      originalSku: product.sku,
      categoryId: product.categoryId ?? '',
      sku: product.sku,
      barcode: product.barcode ?? '',
      name: product.name,
      brand: product.brand ?? '',
      sellingPrice: String(product.price ?? 0),
      costPrice: String(product.costPrice ?? 0),
      vatPercent:
        product.vatPercent !== undefined && product.vatPercent !== null
          ? String(product.vatPercent)
          : '',
      stockQuantity: String(product.stock ?? 0),
      minStock:
        product.minStock !== undefined && product.minStock !== null
          ? String(product.minStock)
          : '',
      maxStock:
        product.maxStock !== undefined && product.maxStock !== null
          ? String(product.maxStock)
          : '',
      baseUnit: product.baseUnit ?? product.unit ?? 'Cái',
      unit: product.unit ?? 'Cái',
      conversionRate: String(product.conversionRate ?? 1),
      allowSinglePiece,
      packRows,
      variantsText: formatVariantsInput(product.variants),
      imageUrlsText: imageList.join('\n'),
      notes: product.notes ?? '',
      isActive: product.isActive !== false,
      isFeatured: Boolean(product.isFeatured),
    });
    setConfirmDeleteProductId(null);
    setProductError(null);
    setIsProductFormOpen(true);
  }, []);

  useEffect(() => {
    if (!pendingProductToEdit) return;
    const target = pendingProductToEdit.product;
    const matched =
      products.find((p) => p.id === target.id) ??
      products.find(
        (p) =>
          p.sku.trim().toUpperCase() === target.sku.trim().toUpperCase(),
      ) ??
      target;
    setSubTab('products');
    setFilterCategoryId('all');
    setFilterActive('all');
    setFilterStock('all');
    setSearchQuery(matched.sku || matched.name || '');
    openEditProduct(matched);
    onConsumePendingProductToEdit?.();
  }, [pendingProductToEdit, products, openEditProduct, onConsumePendingProductToEdit]);

  useEffect(() => {
    if (!pendingStockFilter) return;
    setSubTab('products');
    setSearchQuery('');
    setFilterCategoryId('all');
    setFilterActive('all');
    setFilterStock(pendingStockFilter.stockFilter);
    onConsumePendingStockFilter?.();
  }, [pendingStockFilter, onConsumePendingStockFilter]);

  const handleSaveProduct = async (e: FormEvent) => {
    e.preventDefault();
    if (!productForm.sku.trim() || !productForm.name.trim()) {
      setProductError('Vui lòng nhập Mã hàng (SKU) và Tên hàng hóa.');
      return;
    }

    const parsedVat = parseNullableVatPercent(productForm.vatPercent);
    if (!parsedVat.isValid) {
      setProductError('% thuế giá trị gia tăng (VAT) phải từ 0 đến 100.');
      return;
    }

    setProductError(null);
    setIsSavingProduct(true);
    try {
      const trimmedMin = productForm.minStock.trim();
      const parsedMin = trimmedMin ? Number(trimmedMin.replace(',', '.')) : null;
      const minStockValue =
        parsedMin !== null && Number.isFinite(parsedMin)
          ? Math.max(0, Math.round(parsedMin))
          : null;

      const trimmedMax = productForm.maxStock.trim();
      const parsedMax = trimmedMax ? Number(trimmedMax.replace(',', '.')) : null;
      const maxStockValue =
        parsedMax !== null && Number.isFinite(parsedMax)
          ? Math.max(0, Math.round(parsedMax))
          : null;

      const baseUnitLabel =
        productForm.baseUnit.trim() || productForm.unit.trim() || 'Cái';
      const rawPackOptions: PurchasePackOption[] = [];
      if (productForm.allowSinglePiece) {
        rawPackOptions.push({ label: baseUnitLabel, factor: 1 });
      }
      for (const row of productForm.packRows) {
        const lbl = row.label.trim();
        const fac = Number(String(row.factor).replace(',', '.'));
        if (lbl && Number.isFinite(fac) && fac > 0) {
          const spTrimmed = row.sellingPrice.trim();
          const parsedSp = spTrimmed ? parseRoundedVnd(spTrimmed) : 0;
          rawPackOptions.push(
            parsedSp > 0
              ? { label: lbl, factor: Math.round(fac * 100) / 100, sellingPrice: parsedSp }
              : { label: lbl, factor: Math.round(fac * 100) / 100 },
          );
        }
      }
      const normalizedPackOptions = normalizePurchasePackOptions(
        rawPackOptions,
        baseUnitLabel,
      );

      let finalImageUrls = parseImageUrlsInput(productForm.imageUrlsText);
      const renameNotes: string[] = [];

      const isSkuChanged =
        Boolean(productForm.id) &&
        Boolean(productForm.originalSku) &&
        normalizeSkuMatchKey(productForm.originalSku ?? '') !==
          normalizeSkuMatchKey(productForm.sku);

      if (isSkuChanged && productForm.originalSku) {
        const supaRename = await renameSupabaseProductImagesForSku(
          productForm.originalSku,
          productForm.sku,
          finalImageUrls,
        );
        finalImageUrls = supaRename.updatedUrls;
        if (supaRename.renamedCount > 0) {
          renameNotes.push(
            `đã đổi tên ${supaRename.renamedCount} ảnh trên Supabase`,
          );
        }
        if (supaRename.errorMessage) {
          renameNotes.push(`lỗi đổi tên Supabase: ${supaRename.errorMessage}`);
        }

        const driveToken = await getGoogleDriveAccessToken();
        if (driveToken) {
          const driveRename = await renameDriveFilesForSkuChange(
            driveToken,
            DEFAULT_DRIVE_FOLDER_NAME,
            productForm.originalSku,
            productForm.sku,
          );
          if (driveRename.renamedCount > 0) {
            renameNotes.push(
              `đã đổi tên ${driveRename.renamedCount} ảnh trên Drive`,
            );
          }
          if (driveRename.errorMessage) {
            renameNotes.push(`lỗi đổi tên Drive: ${driveRename.errorMessage}`);
          }
        }
      }

      const res = await upsertAdminProduct({
        id: productForm.id,
        categoryId: productForm.categoryId || null,
        sku: productForm.sku,
        barcode: productForm.barcode,
        name: productForm.name,
        brand: productForm.brand,
        sellingPrice: parseRoundedVnd(productForm.sellingPrice),
        costPrice: parseRoundedVnd(productForm.costPrice),
        vatPercent: parsedVat.value,
        stockQuantity:
          Number(productForm.stockQuantity.replace(',', '.')) || 0,
        purchasePackOptions: normalizedPackOptions,
        minStock: minStockValue,
        maxStock: maxStockValue,
        baseUnit: productForm.baseUnit,
        unit: productForm.unit,
        conversionRate:
          Math.max(
            0.01,
            Number(productForm.conversionRate.replace(',', '.')) || 1,
          ),
        variants: parseVariantsInput(productForm.variantsText),
        imageUrls: finalImageUrls,
        notes: productForm.notes,
        isActive: productForm.isActive,
        isFeatured: productForm.isFeatured,
      });

      if (res.errorMessage) {
        setProductError(res.errorMessage);
        return;
      }

      setIsProductFormOpen(false);
      const baseSavedMsg = productForm.id
        ? `Đã cập nhật hàng hóa "${productForm.name.trim()}".`
        : `Đã thêm hàng hóa "${productForm.name.trim()}".`;
      setStatusFeedback(
        renameNotes.length > 0
          ? `${baseSavedMsg} (${renameNotes.join('; ')}).`
          : baseSavedMsg,
      );
      await onRefresh();
    } finally {
      setIsSavingProduct(false);
    }
  };

  const handleDeleteProductById = async (productId: string, productName: string) => {
    const res = await deleteAdminProduct(productId);
    setConfirmDeleteProductId(null);
    if (res.errorMessage) {
      setProductError(`Không thể xóa hàng hóa: ${res.errorMessage}`);
      return;
    }
    setIsProductFormOpen(false);
    setStatusFeedback(`Đã xóa hàng hóa "${productName}".`);
    await onRefresh();
  };

  const openCreateCategory = () => {
    setCategoryForm({
      ...EMPTY_CATEGORY_FORM,
      sortOrder: String(categories.length + 1),
    });
    setConfirmDeleteCategoryId(null);
    setCategoryError(null);
    setIsCategoryFormOpen(true);
  };

  const openEditCategory = (cat: CategoryNode) => {
    setCategoryForm({
      id: cat.id,
      name: cat.name,
      slug: cat.slug,
      slugTouched: true,
      parentId: cat.parentId ?? '',
      sortOrder: String(cat.sortOrder),
      vatPercent:
        cat.vatPercent !== undefined && cat.vatPercent !== null
          ? String(cat.vatPercent)
          : '',
      isActive: cat.isActive,
      isFeatured: Boolean(cat.isFeatured),
    });
    setConfirmDeleteCategoryId(null);
    setCategoryError(null);
    setIsCategoryFormOpen(true);
  };

  const handleSaveCategory = async (e: FormEvent) => {
    e.preventDefault();
    const resolvedSlug =
      categoryForm.slug.trim() || slugifyVietnamese(categoryForm.name);
    if (!categoryForm.name.trim() || !resolvedSlug) {
      setCategoryError('Vui lòng nhập Tên nhóm hàng và đường dẫn slug hợp lệ.');
      return;
    }
    if (categoryForm.id && categoryForm.parentId === categoryForm.id) {
      setCategoryError('Nhóm hàng không thể tự chọn chính nó làm nhóm cha.');
      return;
    }
    const parsedCatVat = parseNullableVatPercent(categoryForm.vatPercent);
    if (!parsedCatVat.isValid) {
      setCategoryError('% thuế giá trị gia tăng (VAT) phải từ 0 đến 100.');
      return;
    }

    setCategoryError(null);
    setIsSavingCategory(true);
    try {
      const res = await upsertAdminCategory({
        id: categoryForm.id,
        name: categoryForm.name,
        slug: resolvedSlug,
        parentId: categoryForm.parentId || null,
        sortOrder: Math.round(Number(categoryForm.sortOrder) || 0),
        vatPercent: parsedCatVat.value,
        isActive: categoryForm.isActive,
        isFeatured: categoryForm.isFeatured,
      });
      if (res.errorMessage) {
        setCategoryError(res.errorMessage);
        return;
      }

      setIsCategoryFormOpen(false);
      setStatusFeedback(
        categoryForm.id
          ? `Đã cập nhật nhóm hàng "${categoryForm.name.trim()}".`
          : `Đã thêm nhóm hàng "${categoryForm.name.trim()}".`,
      );
      await onRefresh();
    } finally {
      setIsSavingCategory(false);
    }
  };

  const handleDeleteCategoryById = async (
    categoryId: string,
    categoryName: string,
  ) => {
    const res = await deleteAdminCategory(categoryId);
    setConfirmDeleteCategoryId(null);
    if (res.errorMessage) {
      setCategoryError(`Không thể xóa nhóm hàng: ${res.errorMessage}`);
      return;
    }
    setIsCategoryFormOpen(false);
    setSelectedCategoryIds((prev) => prev.filter((id) => id !== categoryId));
    setStatusFeedback(`Đã xóa nhóm hàng "${categoryName}".`);
    await onRefresh();
  };

  const handleApplyBulkCategoryUpdate = async () => {
    const built = buildBulkCategoryUpdatePayload({
      categoryIds: validSelectedCategoryIds,
      vatMode: bulkCatVatMode,
      vatValue: bulkCatVatVal,
      activeMode: bulkCatActiveMode,
      featuredMode: bulkCatFeaturedMode,
    });
    if (built.errorMessage) {
      setStatusFeedback(built.errorMessage);
      return;
    }

    setIsBulkCategoryApplying(true);
    try {
      const res = await bulkUpdateAdminCategories(built);
      if (res.errorMessage) {
        setStatusFeedback(
          `Không thể cập nhật hàng loạt nhóm hàng: ${res.errorMessage}`,
        );
        return;
      }
      setStatusFeedback(
        `Đã cập nhật hàng loạt ${res.updatedCount} nhóm hàng.`,
      );
      setSelectedCategoryIds([]);
      setBulkCatVatMode('keep');
      setBulkCatVatVal('');
      setBulkCatActiveMode('keep');
      setBulkCatFeaturedMode('keep');
      await onRefresh();
    } finally {
      setIsBulkCategoryApplying(false);
    }
  };

  const handleBulkDeleteCategories = async () => {
    if (validSelectedCategoryIds.length === 0) return;
    setIsBulkCategoryApplying(true);
    try {
      const res = await bulkDeleteAdminCategories(validSelectedCategoryIds);
      setConfirmBulkCategoryDelete(false);
      if (res.errorMessage) {
        setStatusFeedback(`Không thể xóa nhóm hàng: ${res.errorMessage}`);
        return;
      }
      setStatusFeedback(`Đã xóa ${res.deletedCount} nhóm hàng đã chọn.`);
      setSelectedCategoryIds([]);
      await onRefresh();
    } finally {
      setIsBulkCategoryApplying(false);
    }
  };

  return (
    <div id="products-management" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Quản lý hàng hóa &amp; Nhóm hàng
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            Thêm mới, chỉnh giá bán/giá nhập, hình ảnh và sắp xếp danh mục đa cấp.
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

          {subTab === 'products' ? (
            <>
              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="inline-flex items-center justify-center gap-2 min-h-[40px] px-3.5 py-2 text-sm font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <FolderSearch className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Quét thư mục ảnh</span>
              </button>

              <button
                type="button"
                onClick={openCreateProduct}
                className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Thêm hàng hóa</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={openCreateCategory}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Thêm nhóm hàng</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <p className="text-xs font-medium text-slate-500">Tổng mặt hàng</p>
          <p className="mt-1 font-display text-2xl font-bold text-slate-900 tabular-nums">
            {stats.totalProducts}
          </p>
        </div>
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <p className="text-xs font-medium text-slate-500">Đang mở bán</p>
          <p className="mt-1 font-display text-2xl font-bold text-emerald-700 tabular-nums">
            {stats.activeProducts}
          </p>
        </div>
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <p className="text-xs font-medium text-slate-500">Tồn thấp / Hết hàng</p>
          <p className="mt-1 font-display text-2xl font-bold text-amber-700 tabular-nums">
            {stats.lowStockProducts}
          </p>
        </div>
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <p className="text-xs font-medium text-slate-500">Nhóm hàng</p>
          <p className="mt-1 font-display text-2xl font-bold text-blue-700 tabular-nums">
            {stats.totalCategories}
          </p>
        </div>
      </div>

      {(notice || statusFeedback) && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg"
        >
          <span>{statusFeedback || notice}</span>
          {statusFeedback && (
            <button
              type="button"
              onClick={() => setStatusFeedback(null)}
              aria-label="Đóng thông báo"
              className="p-1 text-amber-700 hover:text-amber-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setSubTab('products')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            subTab === 'products'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Package className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Hàng hóa ({products.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('categories')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            subTab === 'categories'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <FolderTree className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Nhóm hàng ({categories.length})</span>
        </button>
      </div>

      {subTab === 'products' ? (
        <div className="space-y-4">
          {userRole === 'admin' && (
            <AdminExcelToolbar<UpsertProductInput>
              entityLabel="hàng hóa"
              onDownloadTemplate={downloadProductTemplateExcel}
              onExportExcel={() => exportProductsToExcel(products, categories)}
              exportCount={products.length}
              parseImportFile={(data, fileName) =>
                parseProductsImportWorkbook(data, fileName, products, categories)
              }
              previewColumns={[
                { label: 'SKU' },
                { label: 'Tên hàng hóa' },
                { label: 'Giá bán', align: 'right' },
                { label: 'Giá nhập', align: 'right' },
                { label: 'Tồn kho', align: 'right' },
              ]}
              getPreviewCells={(row) => [
                row.sku,
                row.name,
                formatVnd(row.sellingPrice),
                formatVnd(row.costPrice),
                String(row.stockQuantity),
              ]}
              onCommitImport={async (rows) => {
                let successCount = 0;
                let errorCount = 0;
                const errors: string[] = [];
                for (let idx = 0; idx < rows.length; idx++) {
                  const row = rows[idx];
                  const res = await upsertAdminProduct(row);
                  if (res.errorMessage) {
                    errorCount += 1;
                    errors.push(`Dòng ${idx + 1} (${row.sku}): ${res.errorMessage}`);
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

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative w-full md:w-80">
              <label htmlFor="admin-products-search" className="sr-only">
                Tìm kiếm hàng hóa
              </label>
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="admin-products-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên hàng, mã SKU, mã vạch..."
                className="w-full min-h-[42px] pl-10 pr-9 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Xóa tìm kiếm hàng hóa"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Lọc theo nhóm hàng"
                value={filterCategoryId}
                onChange={(e) => setFilterCategoryId(e.target.value)}
                className="min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 cursor-pointer"
              >
                <option value="all">Tất cả nhóm hàng</option>
                {orderedCategories.map(({ category, depth }) => (
                  <option key={category.id} value={category.id}>
                    {depth > 0 ? `${'— '.repeat(depth)}${category.name}` : category.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Lọc trạng thái bán"
                value={filterActive}
                onChange={(e) =>
                  setFilterActive(e.target.value as 'all' | 'active' | 'inactive')
                }
                className="min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 cursor-pointer"
              >
                <option value="all">Tất cả trạng thái</option>
                <option value="active">Đang hiển thị</option>
                <option value="inactive">Đang ẩn</option>
              </select>

              <select
                aria-label="Lọc tồn kho"
                data-testid="products-stock-filter"
                value={filterStock}
                onChange={(e) =>
                  setFilterStock(e.target.value as ProductStockFilter)
                }
                className="min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 cursor-pointer"
              >
                <option value="all">Tất cả tồn kho</option>
                <option value="below-min">Tồn dưới mức tối thiểu</option>
                <option value="out-of-stock">Tồn kho &lt;= 0</option>
              </select>

              <select
                aria-label="Sắp xếp hàng hóa"
                data-testid="products-sort-select"
                value={sortBy}
                onChange={(e) =>
                  setSortBy(
                    e.target.value as
                      | 'newest'
                      | 'name-asc'
                      | 'price-asc'
                      | 'price-desc',
                  )
                }
                className="min-h-[40px] px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 cursor-pointer"
              >
                <option value="newest">Cập nhật gần nhất</option>
                <option value="name-asc">Theo tên (A–Z)</option>
                <option value="price-asc">Giá thấp đến cao</option>
                <option value="price-desc">Giá cao đến thấp</option>
              </select>
            </div>
          </div>

          {validSelectedProductIds.length > 0 && (
            <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="text-sm font-bold text-blue-900 tabular-nums">
                    Đã chọn {validSelectedProductIds.length} hàng hóa
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProductIds([]);
                      setConfirmBulkDelete(false);
                    }}
                    className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                  >
                    Bỏ chọn
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isBulkApplying}
                    onClick={() => void handleApplyBulkProductUpdate()}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {isBulkApplying
                        ? 'Đang cập nhật...'
                        : `Áp dụng sửa (${validSelectedProductIds.length} SP)`}
                    </span>
                  </button>

                  {confirmBulkDelete ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBulkApplying}
                        onClick={() => void handleBulkDeleteProducts()}
                        className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-60"
                      >
                        Xác nhận xóa {validSelectedProductIds.length} SP
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmBulkDelete(false)}
                        className="min-h-[36px] px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBulkApplying}
                      onClick={() => setConfirmBulkDelete(true)}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Xóa hàng loạt</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div className="p-2.5 bg-white border border-blue-100 rounded-lg space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Đổi nhóm hàng
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Chế độ đổi nhóm hàng hàng loạt"
                      value={bulkCategoryMode}
                      onChange={(e) =>
                        setBulkCategoryMode(e.target.value as BulkProductCategoryMode)
                      }
                      className="flex-1 min-h-[36px] px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="keep">Giữ nguyên</option>
                      <option value="set">Chuyển sang nhóm</option>
                      <option value="clear">Bỏ phân nhóm</option>
                    </select>
                    {bulkCategoryMode === 'set' && (
                      <select
                        aria-label="Chọn nhóm hàng mới hàng loạt"
                        value={bulkCategoryId}
                        onChange={(e) => setBulkCategoryId(e.target.value)}
                        className="w-36 min-h-[36px] px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                      >
                        <option value="">-- Chọn nhóm --</option>
                        {orderedCategories.map(({ category, depth }) => (
                          <option key={category.id} value={category.id}>
                            {depth > 0 ? `${'— '.repeat(depth)}${category.name}` : category.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <div className="p-2.5 bg-white border border-blue-100 rounded-lg space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Cài đặt % thuế VAT
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Chế độ cài đặt VAT hàng loạt"
                      value={bulkVatMode}
                      onChange={(e) =>
                        setBulkVatMode(e.target.value as BulkProductVatMode)
                      }
                      className="flex-1 min-h-[36px] px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="keep">Giữ nguyên</option>
                      <option value="set">Đặt % VAT</option>
                      <option value="clear">Theo nhóm hàng</option>
                    </select>
                    {bulkVatMode === 'set' && (
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label="Nhập phần trăm thuế VAT hàng loạt"
                        value={bulkVatVal}
                        onChange={(e) =>
                          setBulkVatVal(sanitizePercentDraftInput(e.target.value))
                        }
                        placeholder="VD: 8 hoặc 8.25"
                        className="w-24 min-h-[36px] px-2 py-1 text-xs font-mono text-right border border-slate-300 rounded-md"
                      />
                    )}
                  </div>
                </div>

                <div className="p-2.5 bg-white border border-blue-100 rounded-lg space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Hiển thị trang chủ
                  </label>
                  <select
                    aria-label="Sửa trạng thái hiển thị hàng loạt"
                    value={bulkActiveMode}
                    onChange={(e) =>
                      setBulkActiveMode(e.target.value as BulkProductActiveMode)
                    }
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="keep">Giữ nguyên</option>
                    <option value="show">Hiện lên trang chủ</option>
                    <option value="hide">Ẩn khỏi trang chủ</option>
                  </select>
                </div>

                <div className="p-2.5 bg-white border border-blue-100 rounded-lg space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Đơn vị tính cơ bản
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Chế độ sửa đơn vị tính cơ bản hàng loạt"
                      value={bulkBaseUnitMode}
                      onChange={(e) =>
                        setBulkBaseUnitMode(e.target.value as BulkProductBaseUnitMode)
                      }
                      className="flex-1 min-h-[36px] px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="keep">Giữ nguyên</option>
                      <option value="set">Sửa thành</option>
                    </select>
                    {bulkBaseUnitMode === 'set' && (
                      <input
                        type="text"
                        aria-label="Nhập đơn vị tính cơ bản mới"
                        value={bulkBaseUnitVal}
                        onChange={(e) => setBulkBaseUnitVal(e.target.value)}
                        placeholder="Cái, Cây..."
                        className="w-28 min-h-[36px] px-2 py-1 text-xs border border-slate-300 rounded-md"
                      />
                    )}
                  </div>
                </div>

                <div className="p-2.5 bg-white border border-blue-100 rounded-lg space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Tồn nhỏ nhất (Min)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Chế độ sửa tồn nhỏ nhất"
                      value={bulkMinMode}
                      onChange={(e) =>
                        setBulkMinMode(e.target.value as BulkProductStockBoundMode)
                      }
                      className="flex-1 min-h-[36px] px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="keep">Giữ nguyên</option>
                      <option value="set">Đặt giá trị</option>
                      <option value="clear">Xóa (bỏ giới hạn)</option>
                    </select>
                    {bulkMinMode === 'set' && (
                      <input
                        type="text"
                        inputMode="numeric"
                        value={bulkMinVal}
                        onChange={(e) =>
                          setBulkMinVal(sanitizeIntegerVndInput(e.target.value))
                        }
                        placeholder="VD: 5"
                        className="w-24 min-h-[36px] px-2 py-1 text-xs font-mono text-right border border-slate-300 rounded-md"
                      />
                    )}
                  </div>
                </div>

                <div className="p-2.5 bg-white border border-blue-100 rounded-lg space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Tồn lớn nhất (Max)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Chế độ sửa tồn lớn nhất"
                      value={bulkMaxMode}
                      onChange={(e) =>
                        setBulkMaxMode(e.target.value as BulkProductStockBoundMode)
                      }
                      className="flex-1 min-h-[36px] px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="keep">Giữ nguyên</option>
                      <option value="set">Đặt giá trị</option>
                      <option value="clear">Xóa (bỏ giới hạn)</option>
                    </select>
                    {bulkMaxMode === 'set' && (
                      <input
                        type="text"
                        inputMode="numeric"
                        value={bulkMaxVal}
                        onChange={(e) =>
                          setBulkMaxVal(sanitizeIntegerVndInput(e.target.value))
                        }
                        placeholder="VD: 50"
                        className="w-24 min-h-[36px] px-2 py-1 text-xs font-mono text-right border border-slate-300 rounded-md"
                      />
                    )}
                  </div>
                </div>

                <div className="p-2.5 bg-white border border-blue-100 rounded-lg space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Hàng thường bán / Nổi bật
                  </label>
                  <select
                    aria-label="Sửa trạng thái hàng thường bán hàng loạt"
                    value={bulkFeaturedMode}
                    onChange={(e) =>
                      setBulkFeaturedMode(e.target.value as BulkProductFeaturedMode)
                    }
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="keep">Giữ nguyên</option>
                    <option value="featured">Đánh dấu thường bán</option>
                    <option value="unfeatured">Bỏ đánh dấu thường bán</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            {filteredProducts.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <p className="font-display text-base font-semibold text-slate-900">
                  {products.length === 0
                    ? 'Chưa có dữ liệu hàng hóa trên Supabase'
                    : 'Không tìm thấy mặt hàng phù hợp'}
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Nhấn &quot;Thêm hàng hóa&quot; để tạo sản phẩm đầu tiên.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAllVisible}
                          aria-label="Chọn tất cả hàng hóa đang hiển thị"
                          className="w-4 h-4 rounded border-slate-300 text-blue-700 cursor-pointer"
                        />
                      </th>
                      <SortableTableHeader
                        columnKey="name"
                        label="Sản phẩm"
                        sortRules={productSortRules}
                        onToggleSort={(key) =>
                          setProductSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="sku"
                        label="Mã / Nhóm hàng"
                        sortRules={productSortRules}
                        onToggleSort={(key) =>
                          setProductSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="costPrice"
                        label="Giá nhập"
                        align="right"
                        sortRules={productSortRules}
                        onToggleSort={(key) =>
                          setProductSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="price"
                        label="Giá bán"
                        align="right"
                        sortRules={productSortRules}
                        onToggleSort={(key) =>
                          setProductSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="stock"
                        label="Tồn kho"
                        align="right"
                        sortRules={productSortRules}
                        onToggleSort={(key) =>
                          setProductSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="orderedQuantity"
                        label="Khách đặt"
                        align="right"
                        sortRules={productSortRules}
                        onToggleSort={(key) =>
                          setProductSortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {displayedProducts.map((product) => {
                      const catName =
                        (product.categoryId &&
                          categoryById.get(product.categoryId)?.name) ||
                        product.categoryLabel ||
                        'Chưa phân nhóm';
                      const isInactive = product.isActive === false;
                      const isLow =
                        product.minStock !== null &&
                        product.minStock !== undefined
                          ? product.stock <= product.minStock
                          : product.stock <= 0;
                      const orderedQty = product.orderedQuantity ?? 0;
                      const baseUnitLabel = product.baseUnit ?? product.unit;
                      const vatInfo = resolveProductVatPercent(product, categoryById);
                      const isSelected = selectedProductIdSet.has(product.id);
                      return (
                        <tr
                          key={product.id}
                          onClick={() => openEditProduct(product)}
                          title="Nhấn để chỉnh sửa hàng hóa"
                          className={`align-middle cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-blue-50/70'
                              : isInactive
                                ? 'bg-slate-100 text-slate-500 hover:bg-slate-200/70'
                                : 'hover:bg-blue-50/40'
                          }`}
                        >
                          <td
                            className="py-3 px-3 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectProduct(product.id)}
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`Chọn hàng hóa ${product.name}`}
                              className="w-4 h-4 rounded border-slate-300 text-blue-700 cursor-pointer"
                            />
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              <SafeImage
                                src={product.image}
                                alt={product.name}
                                className={`w-11 h-11 rounded-lg object-cover border border-slate-200 bg-slate-100 shrink-0 ${
                                  isInactive ? 'opacity-65 grayscale-[40%]' : ''
                                }`}
                              />
                              <div className="min-w-0">
                                <p
                                  className={`font-semibold line-clamp-1 ${
                                    isInactive ? 'text-slate-600' : 'text-slate-900'
                                  }`}
                                >
                                  {product.name}
                                  {product.isFeatured && (
                                    <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 rounded">
                                      Thường bán
                                    </span>
                                  )}
                                </p>
                                <p className="text-xs text-slate-500">
                                  ĐVT cơ bản: {baseUnitLabel}
                                  {product.unit && product.unit !== baseUnitLabel
                                    ? ` · Bán theo ${product.unit}`
                                    : ''}
                                  {product.conversionRate &&
                                  product.conversionRate > 1
                                    ? ` (1 ${product.unit} = ${formatVnNumber(product.conversionRate, { maximumFractionDigits: 2 })} ${baseUnitLabel})`
                                    : ''}
                                  {Array.isArray(product.purchasePackOptions) &&
                                  product.purchasePackOptions.some(
                                    (opt) =>
                                      opt.factor !== 1 &&
                                      opt.sellingPrice !== null &&
                                      opt.sellingPrice !== undefined &&
                                      Number(opt.sellingPrice) > 0,
                                  )
                                    ? ` · Quy cách: ${product.purchasePackOptions
                                        .filter((opt) => opt.factor !== 1)
                                        .map(
                                          (opt) =>
                                            `${opt.label} (x${formatVnNumber(opt.factor, { maximumFractionDigits: 2 })}${
                                              opt.sellingPrice && Number(opt.sellingPrice) > 0
                                                ? ` · ${formatVnd(Number(opt.sellingPrice))}`
                                                : ''
                                            })`,
                                        )
                                        .join(', ')}`
                                    : ''}
                                  {formatVariantsInput(product.variants)
                                    ? ` · Phân loại: ${formatVariantsInput(product.variants)}`
                                    : ''}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <p
                              className={`font-mono text-xs font-semibold ${
                                isInactive ? 'text-slate-600' : 'text-slate-800'
                              }`}
                            >
                              {product.sku}
                            </p>
                            <p className="text-xs text-slate-500">{catName}</p>
                          </td>
                          <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                            {formatVnd(product.costPrice ?? 0)}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-semibold tabular-nums ${
                              isInactive ? 'text-slate-600' : 'text-slate-900'
                            }`}
                          >
                            <p>{formatVnd(product.price)}</p>
                            {vatInfo.vatPercent !== null && (
                              <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                                VAT {formatVnNumber(vatInfo.vatPercent, { maximumFractionDigits: 2 })}%
                                {vatInfo.source === 'category' ? ' (nhóm)' : ''}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right tabular-nums">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-md ${
                                isLow
                                  ? 'bg-amber-50 text-amber-800'
                                  : isInactive
                                    ? 'bg-slate-200/80 text-slate-600'
                                    : 'bg-slate-100 text-slate-800'
                              }`}
                            >
                              {formatVnNumber(product.stock, { maximumFractionDigits: 2 })} {baseUnitLabel}
                            </span>
                            {(product.minStock !== null && product.minStock !== undefined) ||
                            (product.maxStock !== null && product.maxStock !== undefined) ? (
                              <p className="mt-0.5 text-[11px] text-slate-400">
                                Min:{' '}
                                {product.minStock !== null && product.minStock !== undefined
                                  ? formatVnNumber(product.minStock, { maximumFractionDigits: 2 })
                                  : '—'}{' '}
                                · Max:{' '}
                                {product.maxStock !== null && product.maxStock !== undefined
                                  ? formatVnNumber(product.maxStock, { maximumFractionDigits: 2 })
                                  : '—'}
                              </p>
                            ) : null}
                          </td>
                          <td className="py-3 px-4 text-right tabular-nums">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-md ${
                                orderedQty > 0
                                  ? 'bg-blue-50 text-blue-800'
                                  : 'text-slate-500'
                              }`}
                            >
                              {formatVnNumber(orderedQty, { maximumFractionDigits: 2 })} {baseUnitLabel}
                            </span>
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
        <div className="space-y-4">
          {validSelectedCategoryIds.length > 0 && (
            <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-blue-900">
                    Đã chọn {validSelectedCategoryIds.length} nhóm hàng
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategoryIds([]);
                      setConfirmBulkCategoryDelete(false);
                    }}
                    className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                  >
                    Bỏ chọn
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isBulkCategoryApplying}
                    onClick={() => void handleApplyBulkCategoryUpdate()}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {isBulkCategoryApplying
                        ? 'Đang cập nhật...'
                        : `Áp dụng sửa (${validSelectedCategoryIds.length} nhóm)`}
                    </span>
                  </button>

                  {confirmBulkCategoryDelete ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBulkCategoryApplying}
                        onClick={() => void handleBulkDeleteCategories()}
                        className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-60"
                      >
                        Xác nhận xóa {validSelectedCategoryIds.length} nhóm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmBulkCategoryDelete(false)}
                        className="min-h-[36px] px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBulkCategoryApplying}
                      onClick={() => setConfirmBulkCategoryDelete(true)}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Xóa hàng loạt</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-2.5 bg-white border border-blue-100 rounded-lg space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Cài đặt % thuế GTGT (VAT)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Chế độ cài đặt thuế GTGT nhóm hàng loạt"
                      value={bulkCatVatMode}
                      onChange={(e) =>
                        setBulkCatVatMode(e.target.value as BulkCategoryVatMode)
                      }
                      className="flex-1 min-h-[36px] px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="keep">Giữ nguyên</option>
                      <option value="set">Đặt % GTGT</option>
                      <option value="clear">Xóa % thuế GTGT</option>
                    </select>
                    {bulkCatVatMode === 'set' && (
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label="Nhập phần trăm thuế GTGT nhóm hàng loạt"
                        value={bulkCatVatVal}
                        onChange={(e) =>
                          setBulkCatVatVal(sanitizePercentDraftInput(e.target.value))
                        }
                        placeholder="VD: 8 hoặc 8.25"
                        className="w-24 min-h-[36px] px-2 py-1 text-xs font-mono text-right border border-slate-300 rounded-md"
                      />
                    )}
                  </div>
                </div>

                <div className="p-2.5 bg-white border border-blue-100 rounded-lg space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Hiển thị trên cửa hàng
                  </label>
                  <select
                    aria-label="Sửa trạng thái hiển thị nhóm hàng loạt"
                    value={bulkCatActiveMode}
                    onChange={(e) =>
                      setBulkCatActiveMode(
                        e.target.value as BulkCategoryActiveMode,
                      )
                    }
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="keep">Giữ nguyên</option>
                    <option value="show">Hiển thị trên cửa hàng</option>
                    <option value="hide">Ẩn khỏi cửa hàng</option>
                  </select>
                </div>

                <div className="p-2.5 bg-white border border-blue-100 rounded-lg space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Nhóm hàng nổi bật
                  </label>
                  <select
                    aria-label="Sửa trạng thái nổi bật nhóm hàng loạt"
                    value={bulkCatFeaturedMode}
                    onChange={(e) =>
                      setBulkCatFeaturedMode(
                        e.target.value as BulkCategoryFeaturedMode,
                      )
                    }
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="keep">Giữ nguyên</option>
                    <option value="featured">Đánh dấu nổi bật</option>
                    <option value="unfeatured">Bỏ nổi bật</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            {orderedCategories.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <p className="font-display text-base font-semibold text-slate-900">
                  Chưa có nhóm hàng nào
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Nhấn &quot;Thêm nhóm hàng&quot; để khởi tạo danh mục sản phẩm.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={allCategoriesSelected}
                          onChange={toggleSelectAllCategories}
                          aria-label="Chọn tất cả nhóm hàng"
                          className="w-4 h-4 rounded border-slate-300 text-blue-700 cursor-pointer"
                        />
                      </th>
                      <SortableTableHeader
                        columnKey="name"
                        label="Tên nhóm hàng"
                        sortRules={categorySortRules}
                        onToggleSort={(key) =>
                          setCategorySortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="parentName"
                        label="Nhóm cha"
                        sortRules={categorySortRules}
                        onToggleSort={(key) =>
                          setCategorySortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="slug"
                        label="Slug"
                        sortRules={categorySortRules}
                        onToggleSort={(key) =>
                          setCategorySortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="vatPercent"
                        label="Thuế GTGT"
                        align="center"
                        sortRules={categorySortRules}
                        onToggleSort={(key) =>
                          setCategorySortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="sortOrder"
                        label="Thứ tự"
                        align="center"
                        sortRules={categorySortRules}
                        onToggleSort={(key) =>
                          setCategorySortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                      <SortableTableHeader
                        columnKey="isActive"
                        label="Trạng thái"
                        sortRules={categorySortRules}
                        onToggleSort={(key) =>
                          setCategorySortRules((prev) => toggleMultiSort(prev, key))
                        }
                      />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {displayedCategories.map(({ category, depth }) => {
                      const parentName = category.parentId
                        ? categoryById.get(category.parentId)?.name ?? '—'
                        : 'Nhóm gốc';
                      const isSelected = selectedCategoryIdSet.has(category.id);
                      const isInactive = !category.isActive;
                      return (
                        <tr
                          key={category.id}
                          onClick={() => openEditCategory(category)}
                          title="Nhấn để chỉnh sửa nhóm hàng"
                          className={`align-middle cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-blue-50/70'
                              : isInactive
                                ? 'bg-slate-100 text-slate-500 hover:bg-slate-200/70'
                                : 'hover:bg-blue-50/40'
                          }`}
                        >
                          <td
                            className="py-3 px-3 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectCategory(category.id)}
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`Chọn nhóm hàng ${category.name}`}
                              className="w-4 h-4 rounded border-slate-300 text-blue-700 cursor-pointer"
                            />
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-900">
                            <span style={{ paddingLeft: `${depth * 18}px` }}>
                              {depth > 0 ? '└ ' : ''}
                              {category.name}
                            </span>
                            {category.isFeatured && (
                              <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 rounded">
                                Nổi bật
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            {parentName}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-600">
                            {category.slug}
                          </td>
                          <td className="py-3 px-4 text-center tabular-nums text-xs font-semibold text-slate-700">
                            {category.vatPercent !== null &&
                            category.vatPercent !== undefined ? (
                              <span className="inline-flex px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 border border-blue-200">
                                {formatVnNumber(category.vatPercent, { maximumFractionDigits: 2 })}%
                              </span>
                            ) : (
                              <span className="text-slate-400 font-normal">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center tabular-nums text-slate-700">
                            {formatVnNumber(category.sortOrder, { maximumFractionDigits: 0 })}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex px-2.5 py-0.5 text-xs font-semibold rounded-md border ${
                                category.isActive
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {category.isActive ? 'Hiển thị' : 'Đang ẩn'}
                            </span>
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

      {isProductFormOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-form-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white rounded-2xl border border-slate-200 shadow-xl">
            <div className="sticky top-0 bg-white px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <h3
                id="product-form-title"
                className="font-display text-lg font-bold text-slate-900"
              >
                {productForm.id ? 'Chỉnh sửa hàng hóa' : 'Thêm hàng hóa mới'}
              </h3>
              <div className="flex items-center gap-2">
                {productForm.id && (
                  <button
                    type="button"
                    onClick={handleOpenStockCard}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Thẻ kho</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsProductFormOpen(false)}
                  aria-label="Đóng biểu mẫu hàng hóa"
                  className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <form
              noValidate
              onSubmit={(e) => void handleSaveProduct(e)}
              className="p-6 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Mã hàng (SKU) *
                  </label>
                  <input
                    type="text"
                    required
                    value={productForm.sku}
                    onChange={(e) =>
                      setProductForm((prev) => ({ ...prev, sku: e.target.value }))
                    }
                    placeholder="VD: VPP-001"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Mã vạch (Barcode)
                  </label>
                  <input
                    type="text"
                    value={productForm.barcode}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        barcode: e.target.value,
                      }))
                    }
                    placeholder="Tùy chọn"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tên hàng hóa *
                </label>
                <input
                  type="text"
                  required
                  value={productForm.name}
                  onChange={(e) =>
                    setProductForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="VD: Vở ô ly 96 trang Hồng Hà"
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nhóm hàng
                  </label>
                  <select
                    value={productForm.categoryId}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        categoryId: e.target.value,
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Chưa chọn nhóm hàng</option>
                    {orderedCategories.map(({ category, depth }) => (
                      <option key={category.id} value={category.id}>
                        {depth > 0 ? `${'— '.repeat(depth)}${category.name}` : category.name}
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
                    value={productForm.brand}
                    onChange={(e) =>
                      setProductForm((prev) => ({ ...prev, brand: e.target.value }))
                    }
                    placeholder="VD: Thiên Long, Hồng Hà..."
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Giá bán (VNĐ, đã gồm thuế)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={productForm.sellingPrice}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        sellingPrice: sanitizeIntegerVndInput(e.target.value),
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Thuế GTGT (VAT %)
                  </label>
                  <input
                    id="product-vat-percent"
                    type="text"
                    inputMode="decimal"
                    value={productForm.vatPercent}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        vatPercent: sanitizePercentDraftInput(e.target.value),
                      }))
                    }
                    placeholder="Theo nhóm"
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Giá nhập (VNĐ)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={productForm.costPrice}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        costPrice: sanitizeIntegerVndInput(e.target.value),
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tồn kho hiện tại
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={productForm.stockQuantity}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        stockQuantity: sanitizeDecimalDraftInput(e.target.value, {
                          maxDecimals: 2,
                          allowNegative: true,
                        }),
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <p className="-mt-2 text-[11px] text-slate-500">
                {(() => {
                  const selectedCatVat = productForm.categoryId
                    ? categoryById.get(productForm.categoryId)?.vatPercent
                    : null;
                  if (
                    !productForm.vatPercent.trim() &&
                    selectedCatVat !== null &&
                    selectedCatVat !== undefined
                  ) {
                    return `Đang để trống — sẽ áp dụng VAT ${formatVnNumber(selectedCatVat, { maximumFractionDigits: 2 })}% theo nhóm hàng. Giá bán trên đã bao gồm thuế, hệ thống không cộng thêm.`;
                  }
                  return 'Lưu ý: Giá bán ra đã bao gồm thuế VAT, phần trăm thuế chỉ để quản lý/theo dõi và không tự cộng thêm vào giá bán.';
                })()}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tồn tối thiểu (để trống = null)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={productForm.minStock}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        minStock: sanitizeIntegerVndInput(e.target.value),
                      }))
                    }
                    placeholder="Không bắt buộc"
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tồn lớn nhất (để trống = null)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={productForm.maxStock}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        maxStock: sanitizeIntegerVndInput(e.target.value),
                      }))
                    }
                    placeholder="Không bắt buộc"
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Đơn vị cơ bản
                  </label>
                  <input
                    type="text"
                    value={productForm.baseUnit}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        baseUnit: e.target.value,
                      }))
                    }
                    placeholder="Cái, Cây, Quyển"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Đơn vị bán / quy cách
                  </label>
                  <input
                    type="text"
                    value={productForm.unit}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        unit: e.target.value,
                      }))
                    }
                    placeholder="Hộp, Lốc, Thùng"
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Tỷ lệ quy đổi
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={productForm.conversionRate}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        conversionRate: sanitizeDecimalDraftInput(e.target.value, {
                          maxDecimals: 2,
                        }),
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-800">
                      Quy cách đóng gói (nhập mua &amp; bán hàng)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Dùng cho phiếu nhập, bán lẻ POS, bán buôn &amp; trang cửa hàng. Để trống giá bán nếu tự tính = Giá bán lẻ × Quy đổi.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setProductForm((prev) => ({
                        ...prev,
                        packRows: [
                          ...prev.packRows,
                          { label: '', factor: '', sellingPrice: '' },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Thêm quy cách</span>
                  </button>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={productForm.allowSinglePiece}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        allowSinglePiece: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>
                    Cho phép nhập &amp; bán lẻ từng {productForm.baseUnit.trim() || 'cái'} (x1)
                  </span>
                </label>

                {productForm.packRows.length > 0 && (
                  <div className="space-y-2">
                    <div className="hidden sm:grid sm:grid-cols-[1fr_7.5rem_9.5rem_2rem] gap-2 px-0.5 text-[11px] font-medium text-slate-500">
                      <span>Tên quy cách</span>
                      <span>Quy đổi ({productForm.baseUnit.trim() || 'ĐVT'})</span>
                      <span>Giá bán riêng (VNĐ)</span>
                      <span />
                    </div>
                    {productForm.packRows.map((row, idx) => {
                      const rowFactor = Number(String(row.factor).replace(',', '.'));
                      const baseSell = parseRoundedVnd(productForm.sellingPrice);
                      const autoPackPrice =
                        Number.isFinite(rowFactor) && rowFactor > 0 && baseSell > 0
                          ? Math.round(baseSell * rowFactor)
                          : 0;
                      return (
                        <div
                          key={`pack-row-${idx}`}
                          className="grid grid-cols-1 sm:grid-cols-[1fr_7.5rem_9.5rem_2rem] items-center gap-2"
                        >
                          <input
                            type="text"
                            value={row.label}
                            onChange={(e) =>
                              setProductForm((prev) => ({
                                ...prev,
                                packRows: prev.packRows.map((r, i) =>
                                  i === idx ? { ...r, label: e.target.value } : r,
                                ),
                              }))
                            }
                            placeholder="Tên lô (VD: Tập, Lô, Hộp)"
                            aria-label={`Tên quy cách dòng ${idx + 1}`}
                            className="w-full min-h-[36px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                          />
                          <input
                            type="text"
                            inputMode="decimal"
                            value={row.factor}
                            onChange={(e) =>
                              setProductForm((prev) => ({
                                ...prev,
                                packRows: prev.packRows.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        factor: sanitizeDecimalDraftInput(
                                          e.target.value,
                                          { maxDecimals: 2 },
                                        ),
                                      }
                                    : r,
                                ),
                              }))
                            }
                            placeholder="Quy đổi (VD: 100)"
                            aria-label={`Hệ số quy đổi dòng ${idx + 1}`}
                            className="w-full min-h-[36px] px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                          />
                          <input
                            type="text"
                            inputMode="numeric"
                            value={row.sellingPrice}
                            onChange={(e) =>
                              setProductForm((prev) => ({
                                ...prev,
                                packRows: prev.packRows.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        sellingPrice: sanitizeIntegerVndInput(
                                          e.target.value,
                                        ),
                                      }
                                    : r,
                                ),
                              }))
                            }
                            placeholder={
                              autoPackPrice > 0
                                ? `Tự tính: ${formatVnNumber(autoPackPrice, { maximumFractionDigits: 0 })}`
                                : 'Giá bán (tùy chọn)'
                            }
                            aria-label={`Giá bán quy cách dòng ${idx + 1}`}
                            className="w-full min-h-[36px] px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setProductForm((prev) => ({
                                ...prev,
                                packRows: prev.packRows.filter((_, i) => i !== idx),
                              }))
                            }
                            aria-label="Xóa quy cách"
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer justify-self-end sm:justify-self-center"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="product-variants-input"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Phân loại / Biến thể (cách nhau bằng dấu phẩy, tùy chọn)
                </label>
                <input
                  id="product-variants-input"
                  type="text"
                  value={productForm.variantsText}
                  onChange={(e) =>
                    setProductForm((prev) => ({
                      ...prev,
                      variantsText: e.target.value,
                    }))
                  }
                  placeholder="VD: Mực xanh, Mực đỏ, Mực đen (để trống = Tiêu chuẩn)"
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <ProductImageUploader
                sku={productForm.sku}
                imageUrlsText={productForm.imageUrlsText}
                onChangeImageUrlsText={(nextText) =>
                  setProductForm((prev) => ({
                    ...prev,
                    imageUrlsText: nextText,
                  }))
                }
              />

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Ghi chú nội bộ
                </label>
                <input
                  type="text"
                  value={productForm.notes}
                  onChange={(e) =>
                    setProductForm((prev) => ({ ...prev, notes: e.target.value }))
                  }
                  placeholder="Nhà cung cấp, vị trí kệ..."
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex flex-col gap-2">
                <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={productForm.isActive}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        isActive: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>Hiển thị trên trang bán hàng công khai</span>
                </label>

                <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={productForm.isFeatured}
                    onChange={(e) =>
                      setProductForm((prev) => ({
                        ...prev,
                        isFeatured: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>Hàng thường bán / Nổi bật (ưu tiên trang chủ)</span>
                </label>
              </div>

              {productError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                >
                  {productError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-200">
                <div>
                  {productForm.id &&
                    (confirmDeleteProductId === productForm.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void handleDeleteProductById(
                              productForm.id!,
                              productForm.name || productForm.sku,
                            )
                          }
                          className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
                        >
                          Xác nhận xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteProductId(null)}
                          className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                        >
                          Hủy xóa
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteProductId(productForm.id!)}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-sm font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                        <span>Xóa hàng hóa</span>
                      </button>
                    ))}
                </div>

                <div className="flex items-center gap-2.5 ml-auto">
                  <button
                    type="button"
                    onClick={() => setIsProductFormOpen(false)}
                    className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingProduct}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>{isSavingProduct ? 'Đang lưu...' : 'Lưu hàng hóa'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {isStockCardOpen && productForm.id && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="stock-card-modal-title"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4"
        >
          <div className="w-full max-w-4xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3
                  id="stock-card-modal-title"
                  className="font-display text-lg font-bold text-slate-900 truncate"
                >
                  Thẻ kho: {productForm.name || productForm.sku}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Mã SKU:{' '}
                  <strong className="font-mono text-slate-900">
                    {productForm.sku || '—'}
                  </strong>{' '}
                  · Tồn hiện tại:{' '}
                  <strong className="text-blue-700 tabular-nums">
                    {formatVnNumber(productForm.stockQuantity || 0, {
                      maximumFractionDigits: 2,
                    })}{' '}
                    {productForm.baseUnit.trim() || 'cái'}
                  </strong>
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isLoadingStockCard}
                  onClick={() =>
                    productForm.id && void loadStockCardForProduct(productForm.id)
                  }
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isLoadingStockCard ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Làm mới</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsStockCardOpen(false)}
                  aria-label="Đóng thẻ kho"
                  className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl">
                  <p className="text-[11px] font-medium text-emerald-800">
                    Tổng nhập trong kỳ
                  </p>
                  <p className="mt-0.5 font-display text-lg font-bold text-emerald-700 tabular-nums">
                    +{formatVnNumber(stockCardSummary.totalIn, { maximumFractionDigits: 2 })}
                  </p>
                </div>
                <div className="p-3 bg-rose-50/70 border border-rose-200 rounded-xl">
                  <p className="text-[11px] font-medium text-rose-800">
                    Tổng xuất trong kỳ
                  </p>
                  <p className="mt-0.5 font-display text-lg font-bold text-rose-700 tabular-nums">
                    -{formatVnNumber(stockCardSummary.totalOut, { maximumFractionDigits: 2 })}
                  </p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <p className="text-[11px] font-medium text-slate-600">
                    Số lần biến động
                  </p>
                  <p className="mt-0.5 font-display text-lg font-bold text-slate-900 tabular-nums">
                    {formatVnNumber(stockCardSummary.count, { maximumFractionDigits: 0 })}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Loại biến động
                  </label>
                  <select
                    value={stockCardTypeFilter}
                    onChange={(e) =>
                      setStockCardTypeFilter(
                        e.target.value as 'all' | StockMovementType,
                      )
                    }
                    className="w-full min-h-[36px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg cursor-pointer"
                  >
                    <option value="all">Tất cả biến động</option>
                    <option value="purchase_in">Nhập hàng</option>
                    <option value="sale_out">Xuất bán hàng</option>
                    <option value="sale_cancel_in">Hủy đơn / Hoàn kho</option>
                    <option value="order_edit_adjust">Điều chỉnh sửa đơn</option>
                    <option value="manual_adjust">Sửa tồn kho thủ công</option>
                    <option value="initial_stock">Tồn kho ban đầu</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Từ ngày
                  </label>
                  <input
                    type="date"
                    value={stockCardFromDate}
                    onChange={(e) => setStockCardFromDate(e.target.value)}
                    className="w-full min-h-[36px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Đến ngày
                  </label>
                  <input
                    type="date"
                    value={stockCardToDate}
                    onChange={(e) => setStockCardToDate(e.target.value)}
                    className="w-full min-h-[36px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setStockCardTypeFilter('all');
                    setStockCardFromDate('');
                    setStockCardToDate('');
                  }}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer"
                >
                  Xóa bộ lọc
                </button>
              </div>

              {stockCardError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 text-xs font-medium text-amber-950 bg-amber-50 border border-amber-200 rounded-lg"
                >
                  {stockCardError}
                </div>
              )}

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                {isLoadingStockCard ? (
                  <div className="py-12 px-6 text-center text-sm text-slate-600">
                    Đang tải lịch sử thẻ kho...
                  </div>
                ) : filteredStockMovements.length === 0 ? (
                  <div className="py-12 px-6 text-center text-sm text-slate-600">
                    {stockMovements.length === 0
                      ? 'Chưa ghi nhận biến động tồn kho nào cho sản phẩm này.'
                      : 'Không có biến động nào khớp bộ lọc đang chọn.'}
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[45vh]">
                    <table className="w-full min-w-[760px] text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <tr>
                          <th className="py-2.5 px-3">Thời gian</th>
                          <th className="py-2.5 px-3">Loại biến động</th>
                          <th className="py-2.5 px-3">Chứng từ</th>
                          <th className="py-2.5 px-3 text-right">Biến động</th>
                          <th className="py-2.5 px-3 text-right">
                            Tồn trước → sau
                          </th>
                          <th className="py-2.5 px-3">Người thực hiện</th>
                          <th className="py-2.5 px-3">Ghi chú</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filteredStockMovements.map((mov) => {
                          const isPositive = mov.quantityDelta > 0;
                          const isNegative = mov.quantityDelta < 0;
                          return (
                            <tr key={mov.id} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap tabular-nums">
                                {mov.createdAt || '—'}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span
                                  className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded border ${
                                    isPositive
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      : isNegative
                                        ? 'bg-rose-50 text-rose-800 border-rose-200'
                                        : 'bg-slate-100 text-slate-700 border-slate-200'
                                  }`}
                                >
                                  {STOCK_MOVEMENT_LABELS[mov.movementType] ??
                                    mov.movementType}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {mov.referenceCode || '—'}
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                  isPositive
                                    ? 'text-emerald-700'
                                    : isNegative
                                      ? 'text-rose-700'
                                      : 'text-slate-600'
                                }`}
                              >
                                {isPositive ? '+' : ''}
                                {formatVnNumber(mov.quantityDelta, { maximumFractionDigits: 2 })}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                {formatVnNumber(mov.stockBefore, { maximumFractionDigits: 2 })} →{' '}
                                <strong className="text-slate-900">
                                  {formatVnNumber(mov.stockAfter, { maximumFractionDigits: 2 })}
                                </strong>
                              </td>
                              <td
                                className="py-2.5 px-3 text-slate-600 max-w-[160px] truncate"
                                title={mov.actorEmail || 'Hệ thống'}
                              >
                                {mov.actorEmail || 'Hệ thống'}
                              </td>
                              <td className="py-2.5 px-3 text-slate-600 max-w-[220px]">
                                {mov.note || '—'}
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

            <div className="px-6 py-3 border-t border-slate-200 flex justify-end bg-slate-50">
              <button
                type="button"
                onClick={() => setIsStockCardOpen(false)}
                className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
              >
                Đóng thẻ kho
              </button>
            </div>
          </div>
        </div>
      )}

      {isCategoryFormOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="category-form-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3
                id="category-form-title"
                className="font-display text-lg font-bold text-slate-900"
              >
                {categoryForm.id ? 'Chỉnh sửa nhóm hàng' : 'Thêm nhóm hàng mới'}
              </h3>
              <button
                type="button"
                onClick={() => setIsCategoryFormOpen(false)}
                aria-label="Đóng biểu mẫu nhóm hàng"
                className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              noValidate
              onSubmit={(e) => void handleSaveCategory(e)}
              className="p-6 space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tên nhóm hàng *
                </label>
                <input
                  type="text"
                  required
                  value={categoryForm.name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setCategoryForm((prev) => ({
                      ...prev,
                      name: nextName,
                      slug: prev.slugTouched
                        ? prev.slug
                        : slugifyVietnamese(nextName),
                    }));
                  }}
                  placeholder="VD: Đồ dùng học sinh"
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Đường dẫn (Slug) *
                </label>
                <input
                  type="text"
                  required
                  value={categoryForm.slug}
                  onChange={(e) =>
                    setCategoryForm((prev) => ({
                      ...prev,
                      slug: e.target.value,
                      slugTouched: true,
                    }))
                  }
                  placeholder="do-dung-hoc-sinh"
                  className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nhóm cha (nếu có)
                  </label>
                  <select
                    value={categoryForm.parentId}
                    onChange={(e) =>
                      setCategoryForm((prev) => ({
                        ...prev,
                        parentId: e.target.value,
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Nhóm gốc (cấp 1)</option>
                    {categories
                      .filter((c) => c.id !== categoryForm.id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="category-vat-percent"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Thuế VAT (%)
                  </label>
                  <input
                    id="category-vat-percent"
                    type="text"
                    inputMode="decimal"
                    value={categoryForm.vatPercent}
                    onChange={(e) =>
                      setCategoryForm((prev) => ({
                        ...prev,
                        vatPercent: sanitizePercentDraftInput(e.target.value),
                      }))
                    }
                    placeholder="VD: 8 hoặc 8.25"
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Thứ tự hiển thị
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={categoryForm.sortOrder}
                    onChange={(e) =>
                      setCategoryForm((prev) => ({
                        ...prev,
                        sortOrder: e.target.value
                          .replace(/[^\d-]/g, '')
                          .replace(/(?!^)-/g, ''),
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={categoryForm.isActive}
                    onChange={(e) =>
                      setCategoryForm((prev) => ({
                        ...prev,
                        isActive: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>Hiển thị nhóm hàng trên cửa hàng</span>
                </label>

                <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={categoryForm.isFeatured}
                    onChange={(e) =>
                      setCategoryForm((prev) => ({
                        ...prev,
                        isFeatured: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>Nhóm hàng nổi bật (hiện nút lọc nhanh trên trang chủ)</span>
                </label>
              </div>

              {categoryError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                >
                  {categoryError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-200">
                <div>
                  {categoryForm.id &&
                    (confirmDeleteCategoryId === categoryForm.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void handleDeleteCategoryById(
                              categoryForm.id!,
                              categoryForm.name || categoryForm.slug,
                            )
                          }
                          className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
                        >
                          Xác nhận xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCategoryId(null)}
                          className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                        >
                          Hủy xóa
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDeleteCategoryId(categoryForm.id!)
                        }
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-sm font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                        <span>Xóa nhóm hàng</span>
                      </button>
                    ))}
                </div>

                <div className="flex items-center gap-2.5 ml-auto">
                  <button
                    type="button"
                    onClick={() => setIsCategoryFormOpen(false)}
                    className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingCategory}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>{isSavingCategory ? 'Đang lưu...' : 'Lưu nhóm hàng'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
      <ImageFolderScannerModal
        isOpen={isScannerOpen}
        products={products}
        onClose={() => setIsScannerOpen(false)}
        onCompleted={async (summaryMessage) => {
          setStatusFeedback(summaryMessage);
          await onRefresh();
        }}
      />
    </div>
  );
}
