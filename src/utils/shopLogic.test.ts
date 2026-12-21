import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  applyCustomerNameToOrderCode,
  buildCategorySidebarTree,
  calculateCartSummary,
  calculateVndFromPercent,
  clampCartQuantity,
  clampOrderQuantity,
  clearSavedGuestCheckout,
  compareProductsByPopularCombined,
  customerPhoneMatchesQuery,
  decodeRfc4648Base32,
  DEFAULT_SORT_OPTION,
  encodeOrderMonthCode,
  encodeRfc4648Base32,
  extractCategories,
  extractTopCategories,
  FEATURED_CATEGORY_FILTER,
  filterAndSortProducts,
  formatCleanStockCount,
  formatDateTime24hWithWeekday,
  formatDateWithWeekday,
  formatDisplayDateTime,
  formatOrderCustomerSlug,
  formatShortMonthDay,
  formatStockAndOrderedDisplay,
  formatStockDisplay,
  formatStockQuantity,
  formatVnNumber,
  formatVnd,
  generateOrderCode,
  generateUniqueOrderCode,
  getEffectiveSellingPackOptions,
  getNextDailyOrderSequence,
  getProductActivityTimestamp,
  isProductFeatured,
  isValidCustomerPhoneInput,
  loadSavedGuestCheckout,
  MAX_ORDER_QUANTITY,
  normalizeCustomerPhoneInput,
  normalizeVietnameseText,
  parseClampedPercent,
  parseRoundedVnd,
  resolveCustomerNameAndPhone,
  resolveMatchingCategory,
  resolveSellingPackOption,
  sanitizeDecimalDraftInput,
  sanitizeIntegerVndInput,
  sanitizePercentDraftInput,
  saveGuestCheckout,
  searchAndRankProducts,
  sortProductsByNewest,
  stripOrderCodeCustomerSuffix,
  validateCheckoutForm,
} from './shopLogic';
import {
  buildVietQrImageUrl,
  buildVietQrPayload,
  sanitizeVietQrTransferContent,
} from './vietqr';
import {
  BACKGROUND_SYNC_INTERVAL_MS,
  isCatalogCacheStale,
  loadCachedCatalog,
  mapSupabaseRowToCategory,
  mapSupabaseRowToProduct,
  normalizeGoogleDriveImageUrl,
  normalizeVndPrice,
  parseImageUrls,
  saveCachedCatalog,
} from '../lib/supabaseProducts';
import {
  buildLocalDeletedOrderRecord,
  buildRestoredOrderRecordFromDeleted,
  filterDeletedOrders,
  filterOrders,
  isValidUuid,
  loadStoredOrders,
  mapSupabaseDeletedOrderRow,
  mapSupabaseOrderRow,
  mergeOrders,
  normalizeOrderRecord,
  removeOrdersFromList,
  saveStoredOrders,
} from '../lib/supabaseOrders';
import {
  mapStockMovementRow,
  mapSupabaseCashVoucherRow,
  mapSupabaseCustomerRow,
  mapSupabasePurchaseOrderRow,
  mapSupabaseSupplierRow,
  mapSupabaseUserProfileRow,
} from '../lib/supabaseAdmin';
import {
  analyzePurchaseCompletionSummary,
  buildBulkCategoryUpdatePayload,
  buildBulkProductUpdatePayload,
  buildCashVoucherOrderLookup,
  buildMergedCustomerPreview,
  buildMergedUnpaidOrder,
  buildNeedImportCandidates,
  buildOrderCustomerMergeLookup,
  buildPurchaseEditHydrationState,
  buildRevenueChartData,
  calculateCashbookSummary,
  calculateCustomerDebtMap,
  calculateOrderBulkStockDelta,
  calculatePurchaseBulkStockDelta,
  calculatePurchaseSummary,
  calculateSuggestedImportQuantity,
  calculateSupplierDebtMap,
  canAccessAdminTab,
  canBulkManageShop,
  canDeleteOrdersForRole,
  canEditPurchaseOrder,
  canManageInventory,
  canManageShopSettings,
  canManageUsers,
  canManageWholesale,
  canPermanentlyDeleteDeletedOrdersForRole,
  canRestoreDeletedOrdersForRole,
  canRoleRunBulkOrderAction,
  canStaffModifyOrder,
  canViewAllRevenuePeriods,
  canViewOrderRevenueMetrics,
  canViewProductCostPrice,
  canViewRevenueChart,
  canViewShopCashbookSummary,
  clampOrderFromDateForRole,
  computeOrderAutoVoucherAmount,
  computePurchaseLineTotal,
  computeRefundAdjustedPayment,
  consolidatePurchaseOrderItems,
  doesOrderBelongToCustomer,
  evaluatePurchaseDraftConflicts,
  filterCashVouchersForRole,
  filterCustomersForBulk,
  filterOrdersForBulk,
  filterPurchaseOrdersForBulk,
  findCustomerForOrderTarget,
  findMinimumPackSumAtLeast,
  formatStockBoundInput,
  formatVariantsInput,
  generatePurchaseCode,
  generateVoucherCode,
  getAllowedAdminTabs,
  getAllowedFilterVoucherCategoriesForRole,
  getAllowedVoucherCategoriesForRole,
  getCustomerMergeableUnpaidOrders,
  getEffectivePurchasePackOptions,
  getLatestProductImportCostMap,
  getLatestProductImportPricingMap,
  getOrderDefaultDateRangePreset,
  getOrderPermissionLockReason,
  getOrderQuickDateRangePreset,
  getOrderStatusTransitionError,
  getStaffMinOrderDateTime,
  getTodayFullDayPreset,
  getVisibleOrderQuickPresets,
  getVisibleRevenueModesForRole,
  getYesterdayEveningPreset,
  isOrderCompleted as isAdminOrderCompleted,
  clearAllNeedImportRows,
  createEmptyNeedImportWorkspace,
  dismissNeedImportRow,
  isRetailOrderCashVoucher,
  loadNeedImportWorkspace,
  loadStoredPurchaseDrafts,
  orderNeedImportCandidates,
  reorderNeedImportRowIds,
  saveNeedImportWorkspace,
  selectNeedImportRowProduct,
  matchesProductStockFilter,
  normalizeExtraFees,
  normalizeOrderVoucherPaymentMethod,
  normalizePurchasePackOptions,
  normalizePurchasePaymentMethod,
  parseAdminRouteFromHash,
  parseImageUrlsInput,
  parseNullableStockBound,
  parseNullableVatPercent,
  parseOrderTimestamp,
  parsePurchaseIntegerInput,
  parseVariantsInput,
  PURCHASE_DRAFTS_STORAGE_KEY,
  remapRowIndexMapAfterReorder,
  removePurchaseOrderDraft,
  reorderArrayByIndex,
  resolveAllowedAdminTab,
  resolvePosTabUnpaidMergeInfo,
  resolveProductVatPercent,
  resolvePurchaseItemIdentity,
  resolvePurchaseRowOnProductSelect,
  resolveUnitPricingForPack,
  REVENUE_PERIOD_LABELS,
  scrubOrderCostPricesForRole,
  scrubProductCostPricesForRole,
  slugifyVietnamese,
  sumExtraFees,
  syncDiscountFromAmount,
  syncDiscountFromPercent,
  upsertPurchaseOrderDraft,
} from './adminLogic';
import {
  applyRealtimeOrderRowPatch,
  createRealtimeSyncBatcher,
  getRealtimeTablesForRole,
  REALTIME_CORE_TABLES,
  resolveRealtimeSyncDomains,
  type RealtimeSyncDomain,
} from './realtimeLogic';
import {
  buildNeedImportExportRows,
  parsePurchaseImportWorkbook,
} from './purchaseExcelLogic';
import {
  buildDriveSyncPlan,
  buildProductImageFilename,
  buildSupabaseScanPlan,
  classifyProductImageSyncState,
  computeRenamedStorageMoves,
  extractSupabaseStoragePathFromUrl,
  IMAGE_SYNC_BATCH_SIZE,
  matchImageFilesToProducts,
  parseGoogleDriveFileId,
  parseGoogleDriveFolderId,
  parseImageFilename,
  sanitizeSkuForFilename,
  type ScannableImageFile,
} from './imageSyncLogic';
import {
  applyPriceTierToWholesaleItems,
  buildOrderRecordFromWholesaleTab,
  buildProductTierPriceMap,
  calculateWholesaleOrderTotals,
  computeWholesaleLineTotal,
  createNewWholesaleTab,
  DEFAULT_PRICE_TIERS,
  generateWholesaleOrderCode,
  loadWholesaleTabsState,
  resolveTierBaseUnitPrice,
  resolveWholesalePackUnitPrice,
  saveWholesaleTabsState,
  syncWholesaleTabOrderCodeWithCustomer,
} from './wholesaleLogic';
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
  deriveOrderLifecycleStatus,
  filterPosProductsByCategoryAndQuery,
  findExactProductByCode,
  formatPosTabDisplayTitle,
  getIncompletePosOrders,
  getPaymentMethodLabel,
  getRecentCompletedPosOrders,
  getRecentDeletedPosOrders,
  isCashPaymentMethod,
  isOrderCompleted,
  isPosTabBlank,
  isStorefrontSelfOrder,
  loadPosTabsState,
  mergeCustomerAddresses,
  normalizePaymentMethod,
  normalizePosDraftTab,
  openOrderInPosTabs,
  POS_TABS_STORAGE_KEY,
  rankCustomerMatchesForQuery,
  resolveOrderDocumentMode,
  resolvePosListHighlightIndex,
  resolvePosPostAddFocusTarget,
  resolvePosQtyInputCommit,
  resolvePosQuickJumpTarget,
  resolvePosScannedProduct,
  resolvePosSearchEnterAction,
  findExpiredPosTabs,
  formatPosAutoCloseCountdown,
  getPosTabRemainingAutoCloseMs,
  hasPosTabUnsavedChanges,
  isPosTabAutoCloseExpired,
  POS_ORDER_AUTO_CLOSE_TIMEOUT_MS,
  resolvePosTabAutoCloseAction,
  savePosTabsState,
  searchPosProducts,
  setPosItemQuantity,
  shouldHidePosFilterOnCategorySelect,
  splitCustomerAddresses,
  syncOrderDiscountFromAmount,
  syncOrderDiscountFromPercent,
  syncPosTabOrderCodeWithCustomer,
  touchPosTabActivity,
} from './posLogic';
import {
  closeProcessedPosTabs,
  formatPosAutoCloseSummaryMessage,
  processExpiredPosTab,
} from './posAutoClose';
import {
  buildCashbookExportRows,
  buildCashbookSampleRows,
  buildCustomerExportRows,
  buildCustomerSampleRows,
  buildOrderExportRows,
  buildOrderSampleRows,
  buildProductExportRows,
  buildProductSampleRows,
  buildPurchaseOrdersExportRows,
  buildPurchaseOrdersSampleRows,
  parseCashbookImportWorkbook,
  parseCustomersImportWorkbook,
  parseOrdersImportWorkbook,
  parseProductsImportWorkbook,
  parsePurchaseOrdersImportWorkbook,
  buildPurchaseOrderRecordFromDraft,
} from './adminExcelLogic';
import {
  buildOrderPrintHtml,
  clampK80PaperWidthMm,
  DEFAULT_SHOP_SETTINGS,
  formatFacebookHref,
  formatOrderDayMonth,
  formatPrintNumber,
  formatVndInWords,
  formatZaloHref,
  normalizeShopSettings,
  normalizeSortOption,
} from './shopSettings';
import type {
  CartItem,
  CashVoucherRecord,
  CategoryNode,
  CustomerRecord,
  DeletedOrderRecord,
  OrderRecord,
  PosDraftTab,
  Product,
  PurchaseOrderRecord,
  SupplierRecord,
} from '../types/shop';

const sampleProducts: Product[] = [
  {
    id: 'p1',
    sku: 'VPP-001',
    name: 'Vở ô ly 96 trang giấy dày',
    brand: 'Hồng Hà',
    category: 'Đồ dùng học sinh',
    categoryLabel: 'Đồ dùng học sinh',
    price: 12000,
    unit: 'Quyển',
    stock: 0,
    popularRank: 2,
    variants: ['4 ô ly', '5 ô ly'],
    image: '/img2.jpg',
    description: 'Giấy chống lóa',
  },
  {
    id: 'p2',
    sku: 'VPP-002',
    name: 'Bút gel mực xanh 0.5mm',
    brand: 'Thiên Long',
    category: 'Văn phòng phẩm',
    categoryLabel: 'Văn phòng phẩm',
    price: 8000,
    unit: 'Cây',
    stock: 40,
    popularRank: 1,
    variants: ['Mực xanh', 'Mực đen'],
    image: '/img1.jpg',
    description: 'Bút gel viết êm',
  },
  {
    id: 'p3',
    sku: 'DC-003',
    name: 'Khối xếp hình gỗ tự nhiên',
    category: 'Đồ chơi Quà tặng',
    categoryLabel: 'Đồ chơi Quà tặng',
    price: 95000,
    unit: 'Bộ',
    stock: 8,
    popularRank: 3,
    variants: ['48 chi tiết'],
    image: '/img3.jpg',
    description: 'An toàn cho bé',
  },
];

test('normalizeVietnameseText strips accents and Đ/đ cleanly', () => {
  assert.equal(normalizeVietnameseText('Vở ô ly Đẹp'), 'vo o ly dep');
  assert.equal(normalizeVietnameseText('Đồ dùng học sinh'), 'do dung hoc sinh');
});

test('extractCategories and resolveMatchingCategory extract actual unique categories', () => {
  const categories = extractCategories(sampleProducts);
  assert.deepEqual(categories, [
    'Đồ dùng học sinh',
    'Văn phòng phẩm',
    'Đồ chơi Quà tặng',
  ]);
  assert.equal(
    resolveMatchingCategory('Đồ chơi & Quà tặng', categories),
    'Đồ chơi Quà tặng',
  );
  assert.equal(
    resolveMatchingCategory('Văn phòng phẩm', categories),
    'Văn phòng phẩm',
  );
});

test('filterAndSortProducts supports Vietnamese query, dynamic categories, and name-asc/price sorting', () => {
  const searchResult = filterAndSortProducts(sampleProducts, {
    category: 'all',
    query: 'thien long',
    sortBy: 'name-asc',
    inStockOnly: false,
  });
  assert.equal(searchResult.length, 1);
  assert.equal(searchResult[0].id, 'p2');

  const sortedByName = filterAndSortProducts(sampleProducts, {
    category: 'all',
    query: '',
    sortBy: 'name-asc',
    inStockOnly: false,
  });
  assert.deepEqual(
    sortedByName.map((p) => p.id),
    ['p2', 'p3', 'p1'],
  );

  const sortedByPriceDesc = filterAndSortProducts(sampleProducts, {
    category: 'all',
    query: '',
    sortBy: 'price-desc',
    inStockOnly: true,
  });
  assert.deepEqual(
    sortedByPriceDesc.map((p) => p.id),
    ['p3', 'p2'],
  );
});

test('calculateCartSummary computes subtotal and total accurately', () => {
  const item: CartItem = {
    productId: 'p3',
    sku: 'DC-003',
    name: 'Khối xếp hình',
    categoryLabel: 'Đồ chơi',
    unit: 'Bộ',
    variant: '48 chi tiết',
    unitPrice: 95000,
    quantity: 2,
    image: '/img3.jpg',
  };

  const summary = calculateCartSummary([item], 'delivery');
  assert.equal(summary.subtotal, 190000);
  assert.equal(summary.shippingFee, 0);
  assert.equal(summary.total, 190000);
});

test('validateCheckoutForm allows optional customerName and checks phone and address', () => {
  const invalid = validateCheckoutForm({
    customerName: '',
    phone: '12345',
    address: '12',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'cod',
  });
  assert.equal(invalid.customerName, undefined);
  assert.ok(invalid.phone);
  assert.ok(invalid.address);

  const validWithoutName = validateCheckoutForm({
    customerName: '',
    phone: '0916319452',
    address: 'CT2.1111 Green Star',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
  });
  assert.deepEqual(validWithoutName, {});

  const validPickup = validateCheckoutForm({
    customerName: '',
    phone: '0912345678',
    address: '',
    note: '',
    deliveryMethod: 'pickup',
    paymentMethod: 'transfer',
  });
  assert.deepEqual(validPickup, {});

  const validStaffWalkIn = validateCheckoutForm(
    {
      customerName: 'Khách lẻ',
      phone: '',
      address: 'Tại quầy',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
    },
    { allowEmptyPhone: true },
  );
  assert.deepEqual(validStaffWalkIn, {});

  const invalidStaffTypedPhone = validateCheckoutForm(
    {
      customerName: 'Khách lẻ',
      phone: '123',
      address: 'Tại quầy',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
    },
    { allowEmptyPhone: true },
  );
  assert.ok(invalidStaffTypedPhone.phone);
});

test('buildVietQrPayload encodes VIB account, exact amount, and order ID with CRC', () => {
  const payload = buildVietQrPayload({
    accountNumber: '916219452',
    amount: 162000,
    orderId: 'DH-2015-408',
  });
  assert.ok(payload.includes('970441'));
  assert.ok(payload.includes('916219452'));
  assert.ok(payload.includes('5406162000'));
  assert.ok(payload.includes('DH-2015-408'));
  assert.match(payload, /6304[0-9A-F]{4}$/);
});

test('buildVietQrImageUrl formats official VietQR compact2 image URL with unaccented transfer content', () => {
  const url = buildVietQrImageUrl({
    accountNumber: '916219452',
    amount: 135000,
    orderId: 'DH-0542-123',
    accountName: 'Nguyễn Thu Hương',
  });
  assert.ok(
    url.startsWith('https://img.vietqr.io/image/970441-916219452-compact2.png?'),
  );
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('amount'), '135000');
  assert.equal(parsed.searchParams.get('addInfo'), 'DH-0542-123');
  assert.equal(parsed.searchParams.get('accountName'), 'Nguyễn Thu Hương');

  assert.equal(
    sanitizeVietQrTransferContent('D6B211905 chị Nga!'),
    'D6B211905 chi Nga',
  );
  const ngaUrl = new URL(
    buildVietQrImageUrl({
      accountNumber: '916219452',
      amount: 195000,
      orderId: 'D6B211905 chị Nga!',
      accountName: 'Nguyễn Thu Hương',
    }),
  );
  assert.equal(ngaUrl.searchParams.get('addInfo'), 'D6B211905 chi Nga');
  const ngaPayload = buildVietQrPayload({
    accountNumber: '916219452',
    amount: 195000,
    orderId: 'D6B211905 chị Nga!',
  });
  assert.ok(ngaPayload.includes('D6B211905 chi Nga'));
});

test('normalizeGoogleDriveImageUrl converts share links into direct thumbnail URLs', () => {
  assert.equal(
    normalizeGoogleDriveImageUrl(
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing',
    ),
    'https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOp&sz=w800',
  );
  assert.equal(
    normalizeGoogleDriveImageUrl('https://drive.google.com/open?id=XYZ987'),
    'https://drive.google.com/thumbnail?id=XYZ987&sz=w800',
  );
});

test('parseImageUrls splits comma-separated KiotViet image URLs and normalizeVndPrice scales thousand-based prices', () => {
  const urls = parseImageUrls(
    'https://cdn2-retail-images.kiotviet.vn/a.jpg,https://cdn2-retail-images.kiotviet.vn/b.jpeg',
  );
  assert.deepEqual(urls, [
    'https://cdn2-retail-images.kiotviet.vn/a.jpg',
    'https://cdn2-retail-images.kiotviet.vn/b.jpeg',
  ]);
  assert.equal(normalizeVndPrice(15), 15000);
  assert.equal(normalizeVndPrice(125), 125000);
  assert.equal(normalizeVndPrice(15000), 15000);
});

test('mapSupabaseRowToProduct maps exact Supabase products columns and allows stock <= 0', () => {
  const mapped = mapSupabaseRowToProduct(
    {
      id: 'uuid-101',
      category: 'Văn phòng phẩm',
      sku: 'vpp-99',
      barcode: '8935001234567',
      name: 'Bút bi Thiên Long TL-027',
      brand: 'Thiên Long',
      selling_price: 5500,
      cost_price: 3800,
      stock_quantity: 0,
      min_stock: 10,
      max_stock: 200,
      unit: 'Cây',
      base_unit: 'Cây',
      conversion_rate: 1,
      image_url: 'https://drive.google.com/file/d/FILE123/view',
      notes: 'Mực xanh nét 0.5mm',
    },
    0,
  );
  assert.equal(mapped.id, 'uuid-101');
  assert.equal(mapped.sku, 'VPP-99');
  assert.equal(mapped.barcode, '8935001234567');
  assert.equal(mapped.brand, 'Thiên Long');
  assert.equal(mapped.category, 'Văn phòng phẩm');
  assert.equal(mapped.price, 5500);
  assert.equal(mapped.costPrice, 3800);
  assert.equal(mapped.stock, 0);
  assert.equal(mapped.minStock, 10);
  assert.equal(mapped.maxStock, 200);
  assert.equal(mapped.baseUnit, 'Cây');
  assert.equal(mapped.conversionRate, 1);
  assert.equal(mapped.notes, 'Mực xanh nét 0.5mm');
  assert.equal(
    mapped.image,
    'https://drive.google.com/thumbnail?id=FILE123&sz=w800',
  );

  const lowCostMapped = mapSupabaseRowToProduct(
    {
      id: 'uuid-low-cost',
      sku: 'PB-01',
      name: 'Phong bì trắng',
      selling_price: 1000,
      cost_price: 203,
      stock_quantity: 100,
    },
    1,
  );
  assert.equal(lowCostMapped.costPrice, 203);
  assert.equal(lowCostMapped.price, 1000);
});

test('supabaseOrders validates UUIDs, maps rows, merges, stores, and filters orders cleanly', () => {
  assert.equal(isValidUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.equal(isValidUuid(null), false);

  const normalized = normalizeOrderRecord({
    orderCode: 'DH-1001-001',
    phone: '0916319452',
    total: 45000,
  });
  assert.equal(normalized.deliveryMethod, 'delivery');
  assert.equal(normalized.paymentMethod, 'transfer');
  assert.equal(normalized.isConfirmed, false);
  assert.equal(normalized.isPaid, false);

  const mapped = mapSupabaseOrderRow(
    {
      id: '550e8400-e29b-41d4-a716-446655440000',
      order_code: 'DH-2002-002',
      customer_name: 'Chị Lan',
      phone: '0912345678',
      delivery_method: 'pickup',
      address: 'Nhận tại CT2.1111',
      note: 'Gói kỹ',
      payment_method: 'transfer',
      subtotal: 80000,
      shipping_fee: 0,
      total_amount: 80000,
      is_confirmed: true,
      is_paid: false,
      created_at: '2026-05-01T12:00:00.000Z',
    },
    [
      {
        id: 'item-1',
        order_id: '550e8400-e29b-41d4-a716-446655440000',
        product_id: 'p1',
        sku: 'VPP-001',
        product_name: 'Vở ô ly 96 trang',
        variant: '4 ô ly',
        unit: 'Quyển',
        unit_price: 10000,
        quantity: 8,
        image_url: '/img2.jpg',
      },
    ],
  );
  assert.equal(mapped.orderCode, 'DH-2002-002');
  assert.equal(mapped.isConfirmed, true);
  assert.equal(mapped.isPaid, false);
  assert.equal(mapped.items.length, 1);
  assert.equal(mapped.items[0].quantity, 8);

  const localOnly: OrderRecord = {
    ...normalized,
    createdAtIso: '2026-05-02T08:00:00.000Z',
    isConfirmed: false,
    isPaid: true,
  };
  const merged = mergeOrders([mapped], [localOnly, mapped]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].orderCode, 'DH-1001-001');

  const memoryStore = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => memoryStore.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memoryStore.set(k, v);
    },
  };
  saveStoredOrders(merged, mockStorage);
  assert.equal(loadStoredOrders(mockStorage).length, 2);

  const confirmedOnly = filterOrders(merged, {
    query: '',
    confirmFilter: 'confirmed',
    payFilter: 'all',
  });
  assert.deepEqual(
    confirmedOnly.map((o) => o.orderCode),
    ['DH-2002-002'],
  );

  const paidSearch = filterOrders(merged, {
    query: '0916319452',
    confirmFilter: 'all',
    payFilter: 'paid',
  });
  assert.deepEqual(
    paidSearch.map((o) => o.orderCode),
    ['DH-1001-001'],
  );
});

test('offline catalog cache saves, loads, and checks 10-minute staleness', () => {
  const memoryStore = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => memoryStore.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memoryStore.set(k, v);
    },
  };

  assert.equal(loadCachedCatalog(mockStorage), null);

  const now = 1_700_000_000_000;
  saveCachedCatalog(
    {
      products: sampleProducts,
      syncedAt: now,
      source: 'supabase',
    },
    mockStorage,
  );

  const loaded = loadCachedCatalog(mockStorage);
  assert.ok(loaded);
  assert.equal(loaded.products.length, 3);
  assert.equal(loaded.source, 'supabase');
  assert.equal(isCatalogCacheStale(loaded.syncedAt, now + 5 * 60 * 1000), false);
  assert.equal(
    isCatalogCacheStale(loaded.syncedAt, now + BACKGROUND_SYNC_INTERVAL_MS),
    true,
  );
});

test('formatVnd formats Vietnamese dong cleanly', () => {
  assert.equal(formatVnd(150000), '150.000₫');
  assert.equal(formatVnd(8000), '8.000₫');
});

test('multi-level categoryTree filters parent category to include child categories and maps public_products image_urls', () => {
  const catParent = mapSupabaseRowToCategory(
    {
      id: 'cat-root-1',
      name: 'Đồ dùng học sinh',
      slug: 'do-dung-hoc-sinh',
      parent_id: null,
      sort_order: 1,
      is_active: true,
    },
    0,
  );
  const catChild = mapSupabaseRowToCategory(
    {
      id: 'cat-child-1',
      name: 'Vở ô ly',
      slug: 'vo-o-ly',
      parent_id: 'cat-root-1',
      sort_order: 2,
      is_active: true,
    },
    1,
  );
  const catOther = mapSupabaseRowToCategory(
    {
      id: 'cat-root-2',
      name: 'Văn phòng phẩm',
      slug: 'van-phong-pham',
      parent_id: null,
      sort_order: 2,
      is_active: true,
    },
    2,
  );
  const tree: CategoryNode[] = [catParent, catChild, catOther];

  const mappedPublicProduct = mapSupabaseRowToProduct(
    {
      id: 'prod-1',
      category_id: 'cat-child-1',
      category_name: 'Vở ô ly',
      category_slug: 'vo-o-ly',
      sku: 'VO-01',
      name: 'Vở 4 ô ly Hồng Hà',
      selling_price: 12000,
      stock_quantity: 20,
      unit: 'Quyển',
      image_urls: [
        'https://drive.google.com/file/d/ABC123/view',
        'https://cdn2-retail-images.kiotviet.vn/extra.jpg',
      ],
    },
    0,
  );
  assert.equal(mappedPublicProduct.categoryId, 'cat-child-1');
  assert.equal(mappedPublicProduct.category, 'Vở ô ly');
  assert.equal(
    mappedPublicProduct.image,
    'https://drive.google.com/thumbnail?id=ABC123&sz=w800',
  );
  assert.equal(mappedPublicProduct.images?.length, 2);

  const topTabs = extractTopCategories([mappedPublicProduct], tree);
  assert.deepEqual(topTabs, ['Đồ dùng học sinh', 'Văn phòng phẩm']);

  const parentMatch = filterAndSortProducts([mappedPublicProduct, sampleProducts[1]], {
    category: 'Đồ dùng học sinh',
    query: '',
    sortBy: 'name-asc',
    inStockOnly: false,
    categoryTree: tree,
  });
  assert.deepEqual(
    parentMatch.map((p) => p.id),
    ['prod-1'],
  );
});

test('RBAC adminLogic grants admin full access, manager inventory+orders+wholesale+overview without users, and staff orders+customers+cashbook only', () => {
  assert.equal(canAccessAdminTab(null, 'overview'), false);
  assert.equal(canAccessAdminTab(null, 'pos'), false);
  assert.equal(canAccessAdminTab(null, 'orders'), false);
  assert.equal(canAccessAdminTab('staff', 'overview'), false);
  assert.equal(canAccessAdminTab('staff', 'pos'), true);
  assert.equal(canAccessAdminTab('staff', 'orders'), true);
  assert.equal(canAccessAdminTab('staff', 'wholesale'), false);
  assert.equal(canAccessAdminTab('staff', 'customers'), true);
  assert.equal(canAccessAdminTab('staff', 'products'), false);
  assert.equal(canAccessAdminTab('staff', 'purchases'), false);
  assert.equal(canAccessAdminTab('staff', 'users'), false);
  assert.equal(canAccessAdminTab('staff', 'bulk'), false);

  assert.equal(canAccessAdminTab('manager', 'overview'), true);
  assert.equal(canAccessAdminTab('manager', 'pos'), true);
  assert.equal(canAccessAdminTab('manager', 'orders'), true);
  assert.equal(canAccessAdminTab('manager', 'wholesale'), true);
  assert.equal(canAccessAdminTab('manager', 'customers'), true);
  assert.equal(canAccessAdminTab('manager', 'products'), true);
  assert.equal(canAccessAdminTab('manager', 'purchases'), true);
  assert.equal(canAccessAdminTab('manager', 'users'), false);
  assert.equal(canAccessAdminTab('manager', 'bulk'), false);

  assert.equal(canAccessAdminTab('admin', 'overview'), true);
  assert.equal(canAccessAdminTab('admin', 'pos'), true);
  assert.equal(canAccessAdminTab('admin', 'orders'), true);
  assert.equal(canAccessAdminTab('admin', 'wholesale'), true);
  assert.equal(canAccessAdminTab('admin', 'customers'), true);
  assert.equal(canAccessAdminTab('admin', 'products'), true);
  assert.equal(canAccessAdminTab('admin', 'purchases'), true);
  assert.equal(canAccessAdminTab('admin', 'users'), true);
  assert.equal(canAccessAdminTab('admin', 'bulk'), true);

  assert.equal(canManageWholesale('staff'), false);
  assert.equal(canManageWholesale('manager'), true);
  assert.equal(canManageWholesale('admin'), true);

  assert.equal(canManageInventory('staff'), false);
  assert.equal(canManageInventory('manager'), true);
  assert.equal(canManageInventory('admin'), true);

  assert.equal(canManageUsers('staff'), false);
  assert.equal(canManageUsers('manager'), false);
  assert.equal(canManageUsers('admin'), true);

  assert.equal(canBulkManageShop('staff'), false);
  assert.equal(canBulkManageShop('manager'), false);
  assert.equal(canBulkManageShop('admin'), true);

  assert.deepEqual(getAllowedAdminTabs('staff'), [
    'pos',
    'orders',
    'customers',
    'cashbook',
  ]);
  assert.deepEqual(getAllowedAdminTabs('manager'), [
    'overview',
    'pos',
    'orders',
    'wholesale',
    'customers',
    'products',
    'purchases',
    'cashbook',
  ]);
  assert.deepEqual(getAllowedAdminTabs('admin'), [
    'overview',
    'pos',
    'orders',
    'wholesale',
    'customers',
    'products',
    'purchases',
    'cashbook',
    'users',
    'bulk',
    'settings',
  ]);

  assert.equal(resolveAllowedAdminTab('staff', 'overview'), 'orders');
  assert.equal(resolveAllowedAdminTab('staff', 'pos'), 'pos');
  assert.equal(resolveAllowedAdminTab('staff', 'wholesale'), 'orders');
  assert.equal(resolveAllowedAdminTab('staff', 'products'), 'orders');
  assert.equal(resolveAllowedAdminTab('staff', 'purchases'), 'orders');
  assert.equal(resolveAllowedAdminTab('staff', 'users'), 'orders');
  assert.equal(resolveAllowedAdminTab('staff', 'bulk'), 'orders');
  assert.equal(resolveAllowedAdminTab('staff', 'customers'), 'customers');
  assert.equal(resolveAllowedAdminTab('staff', 'cashbook'), 'cashbook');
  assert.equal(resolveAllowedAdminTab('manager', 'overview'), 'overview');
  assert.equal(resolveAllowedAdminTab('manager', 'pos'), 'pos');
  assert.equal(resolveAllowedAdminTab('manager', 'wholesale'), 'wholesale');
  assert.equal(resolveAllowedAdminTab('manager', 'products'), 'products');
  assert.equal(resolveAllowedAdminTab('manager', 'purchases'), 'purchases');
  assert.equal(resolveAllowedAdminTab('manager', 'cashbook'), 'cashbook');
  assert.equal(resolveAllowedAdminTab('manager', 'users'), 'orders');
  assert.equal(resolveAllowedAdminTab('manager', 'bulk'), 'orders');
  assert.equal(resolveAllowedAdminTab('admin', 'overview'), 'overview');
  assert.equal(resolveAllowedAdminTab('admin', 'pos'), 'pos');
  assert.equal(resolveAllowedAdminTab('admin', 'wholesale'), 'wholesale');
  assert.equal(resolveAllowedAdminTab('admin', 'purchases'), 'purchases');
  assert.equal(resolveAllowedAdminTab('admin', 'cashbook'), 'cashbook');
  assert.equal(resolveAllowedAdminTab('admin', 'users'), 'users');
  assert.equal(resolveAllowedAdminTab('admin', 'bulk'), 'bulk');

  assert.deepEqual(parseAdminRouteFromHash('#/admin'), { page: 'admin', tab: 'orders' });
  assert.deepEqual(parseAdminRouteFromHash('#/admin/overview'), { page: 'admin', tab: 'overview' });
  assert.deepEqual(parseAdminRouteFromHash('#/admin/pos'), { page: 'admin', tab: 'pos' });
  assert.deepEqual(parseAdminRouteFromHash('#/admin/orders'), { page: 'admin', tab: 'orders' });
  assert.deepEqual(parseAdminRouteFromHash('#/orders'), { page: 'admin', tab: 'orders' });
  assert.deepEqual(parseAdminRouteFromHash('#/admin/wholesale'), { page: 'admin', tab: 'wholesale' });
  assert.deepEqual(parseAdminRouteFromHash('#/admin/customers'), { page: 'admin', tab: 'customers' });
  assert.deepEqual(parseAdminRouteFromHash('#/admin/products'), { page: 'admin', tab: 'products' });
  assert.deepEqual(parseAdminRouteFromHash('#/admin/purchases'), { page: 'admin', tab: 'purchases' });
  assert.deepEqual(parseAdminRouteFromHash('#/admin/cashbook'), { page: 'admin', tab: 'cashbook' });
  assert.deepEqual(parseAdminRouteFromHash('#/admin/users'), { page: 'admin', tab: 'users' });
  assert.deepEqual(parseAdminRouteFromHash('#/admin/bulk'), { page: 'admin', tab: 'bulk' });
  assert.deepEqual(parseAdminRouteFromHash('#catalog'), { page: 'shop', tab: 'orders' });
});

test('bidirectional discount helpers, line total, and calculatePurchaseSummary compute accurately', () => {
  assert.equal(slugifyVietnamese('Đồ dùng học sinh & Vở'), 'do-dung-hoc-sinh-vo');
  assert.deepEqual(
    parseImageUrlsInput('https://a.com/1.jpg\nhttps://b.com/2.jpg, https://c.com/3.jpg;'),
    ['https://a.com/1.jpg', 'https://b.com/2.jpg', 'https://c.com/3.jpg'],
  );

  const fromPct = syncDiscountFromPercent(100000, 15);
  assert.equal(fromPct.discountPercent, 15);
  assert.equal(fromPct.discountAmount, 15000);
  assert.equal(fromPct.netUnitCost, 85000);

  const fromAmt = syncDiscountFromAmount(80000, 10000);
  assert.equal(fromAmt.discountAmount, 10000);
  assert.equal(fromAmt.discountPercent, 12.5);
  assert.equal(fromAmt.netUnitCost, 70000);

  const line = computePurchaseLineTotal(3, 100000, 15000);
  assert.equal(line.netUnitCost, 85000);
  assert.equal(line.lineTotal, 255000);

  const summary = calculatePurchaseSummary([
    {
      productId: 'p1',
      sku: 'VPP-01',
      productName: 'Vở 96 trang',
      unitLabel: 'Lốc 10',
      conversionFactor: 10,
      quantity: 3,
      unitCost: 100000,
      discountPercent: 15,
      discountAmount: 15000,
      netUnitCost: 85000,
      sellingPrice: 120000,
      lineTotal: 255000,
    },
    {
      productId: 'p2',
      sku: 'VPP-02',
      productName: 'Bút bi xanh',
      unitLabel: 'Hộp 20',
      conversionFactor: 20,
      quantity: 2,
      unitCost: 70000,
      discountPercent: 0,
      discountAmount: 0,
      netUnitCost: 70000,
      sellingPrice: 90000,
      lineTotal: 140000,
    },
  ]);

  assert.equal(summary.itemCount, 2);
  assert.equal(summary.totalQuantity, 5);
  assert.equal(summary.totalGrossAmount, 440000);
  assert.equal(summary.totalDiscountAmount, 45000);
  assert.equal(summary.totalAmount, 395000);
});

test('mapSupabaseCustomerRow and mapSupabasePurchaseOrderRow map fields accurately', () => {
  const customer = mapSupabaseCustomerRow({
    id: 'cust-1',
    phone: '0916319452',
    full_name: 'Chị Hương',
    default_address: 'CT2.1111 Green Star',
    notes: 'Ưu tiên giao sau 20h',
    total_orders: 4,
    total_spent: 520000,
    last_order_at: '2026-06-05T13:00:00.000Z',
  });
  assert.equal(customer.phone, '0916319452');
  assert.equal(customer.notes, 'Ưu tiên giao sau 20h');
  assert.equal(customer.totalOrders, 4);
  assert.equal(customer.totalSpent, 520000);

  const po = mapSupabasePurchaseOrderRow(
    {
      id: 'po-1',
      po_code: 'PN-1000-123',
      supplier_name: 'Tổng kho Hồng Hà',
      note: 'Giao buổi sáng',
      total_amount: 405000,
      item_count: 1,
      created_by_email: 'admin@vpphuonglong.vn',
      imported_at: '2026-06-01T08:30:00.000Z',
    },
    [
      {
        id: 'poi-1',
        purchase_order_id: 'po-1',
        product_id: 'p1',
        sku: 'VPP-001',
        product_name: 'Vở 4 ô ly',
        unit_label: 'Lốc 10',
        conversion_factor: 10,
        quantity: 5,
        unit_cost: 90000,
        discount_percent: 10,
        discount_amount: 9000,
        selling_price: 115000,
        line_total: 405000,
      },
      {
        id: 'poi-other',
        purchase_order_id: 'po-999',
        product_id: 'p2',
        sku: 'OTHER',
        product_name: 'Other',
      },
    ],
  );

  assert.equal(po.poCode, 'PN-1000-123');
  assert.equal(po.supplierName, 'Tổng kho Hồng Hà');
  assert.equal(po.totalAmount, 405000);
  assert.equal(po.items.length, 1);
  assert.equal(po.items[0].discountPercent, 10);
  assert.equal(po.items[0].discountAmount, 9000);
  assert.equal(po.items[0].netUnitCost, 81000);
  assert.equal(po.items[0].sellingPrice, 115000);
  assert.equal(po.items[0].lineTotal, 405000);

  const userProfile = mapSupabaseUserProfileRow({
    user_id: 'u-1',
    email: 'huong@vpphuonglong.vn',
    full_name: 'Nguyễn Thu Hương',
    phone: '0916319452',
    notes: 'Chủ shop phụ trách nhập hàng',
    role: 'admin',
    created_at: '2026-06-01T08:00:00.000Z',
  });
  assert.equal(userProfile.userId, 'u-1');
  assert.equal(userProfile.phone, '0916319452');
  assert.equal(userProfile.notes, 'Chủ shop phụ trách nhập hàng');
  assert.equal(userProfile.role, 'admin');

  const managerProfile = mapSupabaseUserProfileRow({
    user_id: 'u-2',
    email: 'manager@vpphuonglong.vn',
    full_name: 'Quản lý kho',
    role: 'manager',
  });
  assert.equal(managerProfile.role, 'manager');
});

test('guest checkout info saves, loads, and clears cleanly', () => {
  const memoryStore = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => memoryStore.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memoryStore.set(k, v);
    },
    removeItem: (k: string) => {
      memoryStore.delete(k);
    },
  };

  assert.equal(loadSavedGuestCheckout(mockStorage), null);

  saveGuestCheckout(
    {
      customerName: 'Chị Mai',
      deliveryMethod: 'delivery',
      phone: '0916.319.452',
      address: 'P1205 CT2 Green Star',
    },
    mockStorage,
  );

  const loaded = loadSavedGuestCheckout(mockStorage);
  assert.deepEqual(loaded, {
    customerName: 'Chị Mai',
    deliveryMethod: 'delivery',
    phone: '0916319452',
    address: 'P1205 CT2 Green Star',
  });

  clearSavedGuestCheckout(mockStorage);
  assert.equal(loadSavedGuestCheckout(mockStorage), null);
});

test('buildRevenueChartData aggregates day, week, month, quarter, year, and custom time ranges accurately', () => {
  const ref = new Date(2026, 10, 26, 21, 0, 0, 0); // 26/11/2026 21:00 local time
  const makeLocalIso = (
    year: number,
    month0: number,
    day: number,
    hour: number,
    minute = 15,
  ) => new Date(year, month0, day, hour, minute, 0, 0).toISOString();

  const sampleOrders: OrderRecord[] = [
    {
      orderCode: 'DH-TODAY-1',
      createdAt: '26/11/2026, 09:15',
      createdAtIso: makeLocalIso(2026, 10, 26, 9, 15),
      customerName: 'Khách A',
      phone: '0911111111',
      address: 'CT2',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 100000,
      shippingFee: 0,
      total: 100000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: true,
    },
    {
      orderCode: 'DH-TODAY-2',
      createdAt: '26/11/2026, 20:10',
      createdAtIso: makeLocalIso(2026, 10, 26, 20, 10),
      customerName: 'Khách B',
      phone: '0922222222',
      address: 'CT1',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 50000,
      shippingFee: 0,
      total: 50000,
      status: 'pending',
      isConfirmed: false,
      isDelivered: false,
      isPaid: false,
    },
    {
      orderCode: 'DH-TODAY-CANCELLED',
      createdAt: '26/11/2026, 10:00',
      createdAtIso: makeLocalIso(2026, 10, 26, 10, 0),
      customerName: 'Khách Hủy',
      phone: '0933333333',
      address: 'CT3',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 999000,
      shippingFee: 0,
      total: 999000,
      status: 'cancelled',
      isConfirmed: false,
      isDelivered: false,
      isPaid: false,
    },
    {
      orderCode: 'DH-YESTERDAY-EVENING',
      createdAt: '25/11/2026, 19:30',
      createdAtIso: makeLocalIso(2026, 10, 25, 19, 30),
      customerName: 'Khách C',
      phone: '0944444444',
      address: 'Green Star',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 220000,
      shippingFee: 0,
      total: 220000,
      status: 'completed',
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
    },
    {
      orderCode: 'DH-YESTERDAY-MORNING',
      createdAt: '25/11/2026, 08:30',
      createdAtIso: makeLocalIso(2026, 10, 25, 8, 30),
      customerName: 'Khách D',
      phone: '0955555555',
      address: 'An Bình',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 80000,
      shippingFee: 0,
      total: 80000,
      status: 'completed',
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
    },
  ];

  // Day mode (default): excludes cancelled, includes both paid and unpaid by default
  const dayAll = buildRevenueChartData(sampleOrders, {
    mode: 'day',
    referenceDate: ref,
  });
  assert.equal(dayAll.buckets.length, 24);
  assert.equal(dayAll.totalOrders, 2);
  assert.equal(dayAll.totalRevenue, 150000);
  assert.equal(dayAll.averageOrderValue, 75000);
  assert.equal(dayAll.buckets[9].revenue, 100000);
  assert.equal(dayAll.buckets[20].revenue, 50000);

  // Paid-only filter on day mode
  const dayPaidOnly = buildRevenueChartData(sampleOrders, {
    mode: 'day',
    referenceDate: ref,
    paidOnly: true,
  });
  assert.equal(dayPaidOnly.totalOrders, 1);
  assert.equal(dayPaidOnly.totalRevenue, 100000);

  // Week / Month / Quarter / Year aggregations
  const weekSummary = buildRevenueChartData(sampleOrders, {
    mode: 'week',
    referenceDate: ref,
  });
  assert.equal(weekSummary.buckets.length, 7);
  assert.equal(weekSummary.totalRevenue, 450000);

  const monthSummary = buildRevenueChartData(sampleOrders, {
    mode: 'month',
    referenceDate: ref,
  });
  assert.equal(monthSummary.buckets.length, 30);
  assert.equal(monthSummary.totalRevenue, 450000);

  const quarterSummary = buildRevenueChartData(sampleOrders, {
    mode: 'quarter',
    referenceDate: ref,
  });
  assert.equal(quarterSummary.buckets.length, 3);
  assert.equal(quarterSummary.totalRevenue, 450000);

  const yearSummary = buildRevenueChartData(sampleOrders, {
    mode: 'year',
    referenceDate: ref,
  });
  assert.equal(yearSummary.buckets.length, 12);
  assert.equal(yearSummary.totalRevenue, 450000);

  // Custom preset: 17h-22h yesterday
  const preset = getYesterdayEveningPreset(ref);
  assert.equal(preset.start, '2026-11-25T17:00');
  assert.equal(preset.end, '2026-11-25T22:00');

  const customEvening = buildRevenueChartData(sampleOrders, {
    mode: 'custom',
    referenceDate: ref,
    customStart: preset.start,
    customEnd: preset.end,
  });
  assert.equal(customEvening.customRangeInvalid, false);
  assert.equal(customEvening.granularity, 'hour');
  assert.deepEqual(
    customEvening.buckets.map((b) => b.label),
    ['17h', '18h', '19h', '20h', '21h', '22h'],
  );
  assert.equal(customEvening.totalOrders, 1);
  assert.equal(customEvening.totalRevenue, 220000);
  assert.equal(customEvening.buckets[2].revenue, 220000); // 19h bucket
});

test('SKU image naming builds kt56.jpg and 0_kt56.jpg and parses Drive folder links', () => {
  assert.equal(sanitizeSkuForFilename('kt56'), 'kt56');
  assert.equal(sanitizeSkuForFilename('VPP 01/Đỏ'), 'vpp-01-do');
  assert.equal(buildProductImageFilename('kt56', 0, false), 'kt56.jpg');
  assert.equal(buildProductImageFilename('kt56', 1, false), 'kt56_2.jpg');
  assert.equal(buildProductImageFilename('kt56', 0, true), '0_kt56.jpg');
  assert.equal(buildProductImageFilename('kt56', 2, true), '0_kt56_3.jpg');

  assert.equal(
    parseGoogleDriveFolderId(
      'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWx?usp=sharing',
    ),
    '1AbCdEfGhIjKlMnOpQrStUvWx',
  );
  assert.equal(
    parseGoogleDriveFolderId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp'),
    '1AbCdEfGhIjKlMnOp',
  );
  assert.equal(parseGoogleDriveFolderId('shop_img'), null);
});

test('matchImageFilesToProducts matches SKU files, 0_ originals, and SKUs ending with _2 accurately', () => {
  const catalog: Product[] = [
    {
      ...sampleProducts[0],
      id: 'p-kt56',
      sku: 'kt56',
      name: 'Kéo văn phòng KT56',
    },
    {
      ...sampleProducts[1],
      id: 'p-vpp2',
      sku: 'VPP_2',
      name: 'Bút bi VPP_2',
    },
  ];

  const files: ScannableImageFile[] = [
    { id: '1', name: '0_kt56.png' },
    { id: '2', name: 'kt56.jpg' },
    { id: '3', name: '0_kt56_2.jpg' },
    { id: '4', name: 'VPP_2.jpg' },
    { id: '5', name: 'unknown_sku.jpg' },
    { id: '6', name: 'readme.txt' },
  ];

  const parsedOrig = parseImageFilename('0_kt56.png');
  assert.ok(parsedOrig);
  assert.equal(parsedOrig.isOriginalPrefix, true);
  assert.equal(parsedOrig.stem, 'kt56');

  const scan = matchImageFilesToProducts(files, catalog);
  assert.equal(scan.ignoredFilesCount, 1);
  assert.deepEqual(
    scan.unmatchedFiles.map((f) => f.name),
    ['unknown_sku.jpg'],
  );
  assert.equal(scan.matches.length, 2);

  const kt56Match = scan.matches.find((m) => m.product.id === 'p-kt56');
  assert.ok(kt56Match);
  // Prefers compressed kt56.jpg over 0_kt56.png for slot 0, keeps 0_kt56_2.jpg for slot 1
  assert.deepEqual(
    kt56Match.matchedFiles.map((m) => m.file.name),
    ['kt56.jpg', '0_kt56_2.jpg'],
  );

  const vpp2Match = scan.matches.find((m) => m.product.id === 'p-vpp2');
  assert.ok(vpp2Match);
  assert.deepEqual(
    vpp2Match.matchedFiles.map((m) => m.file.name),
    ['VPP_2.jpg'],
  );
});

test('extractSupabaseStoragePathFromUrl and computeRenamedStorageMoves compute SKU rename moves', () => {
  const url1 =
    'https://demo.supabase.co/storage/v1/object/public/product-images/kt56.jpg?v=12345';
  const url2 =
    'https://demo.supabase.co/storage/v1/object/public/product-images/kt56_2.jpg';
  const externalUrl = 'https://cdn.example.com/other.jpg';

  assert.equal(extractSupabaseStoragePathFromUrl(url1), 'kt56.jpg');
  assert.equal(extractSupabaseStoragePathFromUrl(externalUrl), null);

  const moves = computeRenamedStorageMoves(
    [url1, url2, externalUrl],
    'kt56',
    'kt57',
  );
  assert.deepEqual(moves, [
    { oldPath: 'kt56.jpg', newPath: 'kt57.jpg', oldUrl: url1 },
    { oldPath: 'kt56_2.jpg', newPath: 'kt57_2.jpg', oldUrl: url2 },
  ]);
});

test('POS order totals and bidirectional order-level discount clamp accurately', () => {
  const items = addPosItemToDraft([], sampleProducts[0], '4 ô ly', 2); // 2 * 12,000 = 24,000
  const withSecond = addPosItemToDraft(items, sampleProducts[1], 'Mực xanh', 3); // 3 * 8,000 = 24,000 -> subtotal 48,000

  const byPct = syncOrderDiscountFromPercent(48000, 10);
  assert.equal(byPct.discountPercent, 10);
  assert.equal(byPct.discountAmount, 4800);
  assert.equal(byPct.total, 43200);

  const byAmt = syncOrderDiscountFromAmount(48000, 12000);
  assert.equal(byAmt.discountPercent, 25);
  assert.equal(byAmt.discountAmount, 12000);
  assert.equal(byAmt.total, 36000);

  const clamped = calculatePosOrderTotals(withSecond, 999999);
  assert.equal(clamped.subtotal, 48000);
  assert.equal(clamped.discountAmount, 48000);
  assert.equal(clamped.discountPercent, 100);
  assert.equal(clamped.total, 0);

  const reduced = setPosItemQuantity(withSecond, 'p2', 'Mực xanh', 0);
  assert.equal(reduced.length, 1);
});

test('POS search, barcode match, and keyboard quantity flow handle numbers, Space/Enter=1, and next scan', () => {
  const catalogWithBarcodes: Product[] = [
    { ...sampleProducts[0], barcode: '8935001122334' },
    { ...sampleProducts[1], barcode: '8935009988776' },
    sampleProducts[2],
  ];

  assert.equal(
    findExactProductByCode(catalogWithBarcodes, '8935009988776')?.id,
    'p2',
  );
  assert.equal(
    findExactProductByCode(catalogWithBarcodes, ' vpp-001 ')?.id,
    'p1',
  );

  const searched = searchPosProducts(catalogWithBarcodes, 'but gel');
  assert.equal(searched[0]?.id, 'p2');

  // Empty or space -> defaults to quantity 1
  assert.deepEqual(resolvePosQtyInputCommit(''), { valid: true, quantity: 1 });
  assert.deepEqual(resolvePosQtyInputCommit('   '), { valid: true, quantity: 1 });
  assert.deepEqual(resolvePosQtyInputCommit('15'), { valid: true, quantity: 15 });
  assert.deepEqual(resolvePosQtyInputCommit('2,5'), { valid: true, quantity: 2.5 });
  assert.equal(resolvePosQtyInputCommit('0').valid, false);

  // Typing digits stays in qty input
  assert.deepEqual(analyzePosQtyInputChange('12', catalogWithBarcodes), {
    kind: 'qty',
  });

  // Scanning another barcode in qty box triggers barcode-scan handoff
  const scanRes = analyzePosQtyInputChange('8935009988776', catalogWithBarcodes);
  assert.equal(scanRes.kind, 'barcode-scan');
  if (scanRes.kind === 'barcode-scan') {
    assert.equal(scanRes.product.id, 'p2');
  }

  // Typing letters in qty box commits qty=1 and switches back to product search
  const textRes = analyzePosQtyInputChange('vo', catalogWithBarcodes);
  assert.deepEqual(textRes, { kind: 'switch-to-search', query: 'vo' });
});

test('POS multi-tab state persists, builds discounted orders, and closes cleanly', () => {
  const memory = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => {
      memory.set(key, value);
    },
  };

  const tab1 = createNewPosTab(1);
  tab1.customerName = 'Chị Lan';
  tab1.phone = '0912345678';
  tab1.items = addPosItemToDraft([], sampleProducts[2], '48 chi tiết', 1); // 95,000
  tab1.discountAmount = 5000;
  tab1.discountPercent = 5.26;

  const tab2 = createNewPosTab(2);
  assert.equal(formatPosTabDisplayTitle(tab1, 0), 'Đơn 1 · Chị Lan');
  assert.equal(formatPosTabDisplayTitle(tab2, 1), 'Đơn 2 (Khách lẻ)');

  savePosTabsState([tab1, tab2], tab1.id, mockStorage);
  assert.ok(memory.get(POS_TABS_STORAGE_KEY));

  const reloaded = loadPosTabsState(mockStorage);
  assert.equal(reloaded.tabs.length, 2);
  assert.equal(reloaded.activeTabId, tab1.id);
  assert.equal(reloaded.tabs[0].discountAmount, 5000);

  const builtOrder = buildOrderRecordFromPosTab(reloaded.tabs[0], {
    markConfirmedAndPaid: true,
  });
  assert.equal(builtOrder.subtotal, 95000);
  assert.equal(builtOrder.discountAmount, 5000);
  assert.equal(builtOrder.total, 90000);
  assert.equal(builtOrder.status, 'completed');
  assert.equal(builtOrder.isConfirmed, true);
  assert.equal(builtOrder.isPaid, true);

  const afterCloseOne = closePosTab(reloaded.tabs, tab1.id, tab1.id);
  assert.equal(afterCloseOne.tabs.length, 1);
  assert.equal(afterCloseOne.activeTabId, tab2.id);

  const afterCloseLast = closePosTab(afterCloseOne.tabs, tab2.id, tab2.id);
  assert.equal(afterCloseLast.tabs.length, 1);
  assert.notEqual(afterCloseLast.tabs[0].id, tab2.id);
});

test('classifyProductImageSyncState and parseGoogleDriveFileId distinguish synced Supabase, missing, and external URLs', () => {
  const supabaseUrl =
    'https://demo.supabase.co/storage/v1/object/public/product-images/kt56.jpg?v=123';
  const externalUrl = 'https://cdn.example.com/big-image.png';

  assert.equal(
    classifyProductImageSyncState({ image: '', images: [] }),
    'missing',
  );
  assert.equal(
    classifyProductImageSyncState({ image: supabaseUrl, images: [supabaseUrl] }),
    'synced',
  );
  assert.equal(
    classifyProductImageSyncState({ image: externalUrl, images: [externalUrl] }),
    'external',
  );
  assert.equal(
    classifyProductImageSyncState({
      image: supabaseUrl,
      images: [supabaseUrl, externalUrl],
    }),
    'external',
  );

  assert.equal(
    parseGoogleDriveFileId(
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view?usp=sharing',
    ),
    '1AbCdEfGhIjKlMnOpQr',
  );
  assert.equal(
    parseGoogleDriveFileId(
      'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOpQr',
    ),
    '1AbCdEfGhIjKlMnOpQr',
  );
  // Folder links must NOT be parsed as file IDs
  assert.equal(
    parseGoogleDriveFileId(
      'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr',
    ),
    null,
  );
});

test('buildDriveSyncPlan skips synced Supabase products, detects 0_ Drive-only & external URLs, and batches by 50', () => {
  assert.equal(IMAGE_SYNC_BATCH_SIZE, 50);
  const supabaseUrl =
    'https://demo.supabase.co/storage/v1/object/public/product-images/synced1.jpg';

  const syncedProduct: Product = {
    ...sampleProducts[0],
    id: 'p-synced',
    sku: 'SYNCED1',
    image: supabaseUrl,
    images: [supabaseUrl],
  };

  const missingWith0DriveOnly: Product = {
    ...sampleProducts[0],
    id: 'p-orig-only',
    sku: 'KT56',
    image: '',
    images: [],
  };

  const missingWithCompressedDrive: Product = {
    ...sampleProducts[0],
    id: 'p-comp-drive',
    sku: 'KT57',
    image: '',
    images: [],
  };

  const externalOnlyProduct: Product = {
    ...sampleProducts[1],
    id: 'p-external',
    sku: 'EXT01',
    image: 'https://vendor.example.com/photo.png',
    images: ['https://vendor.example.com/photo.png'],
  };

  // Generate 62 more missing products with Drive files so total pending > 50
  const extraProducts: Product[] = Array.from({ length: 62 }, (_, i) => ({
    ...sampleProducts[0],
    id: `p-extra-${i + 1}`,
    sku: `EX${String(i + 1).padStart(3, '0')}`,
    image: '',
    images: [],
  }));

  const files: ScannableImageFile[] = [
    { id: 'f-synced', name: 'SYNCED1.jpg' },
    { id: 'f-kt56-orig', name: '0_KT56.jpg' },
    { id: 'f-kt57-comp', name: 'KT57.jpg' },
    ...extraProducts.map((p, i) => ({
      id: `f-extra-${i + 1}`,
      name: `${p.sku}.jpg`,
    })),
  ];

  const catalog = [
    syncedProduct,
    missingWith0DriveOnly,
    missingWithCompressedDrive,
    externalOnlyProduct,
    ...extraProducts,
  ];

  const plan = buildDriveSyncPlan(files, catalog);
  assert.equal(plan.skippedSyncedCount, 1);
  // 2 Drive matched (KT56, KT57) + 62 extra Drive matched + 1 external URL = 65
  assert.equal(plan.allTasks.length, 65);
  assert.equal(plan.driveMatchedCount, 64);
  assert.equal(plan.driveOriginalOnlyCount, 1);
  assert.equal(plan.externalMigrationCount, 1);
  assert.equal(plan.currentBatch.length, 50);
  assert.equal(plan.remainingCount, 15);

  const kt56Task = plan.allTasks.find((t) => t.product.id === 'p-orig-only');
  assert.ok(kt56Task && kt56Task.kind === 'drive-match');
  assert.equal(kt56Task.needsCompressedDriveUpload, true);

  const kt57Task = plan.allTasks.find((t) => t.product.id === 'p-comp-drive');
  assert.ok(kt57Task && kt57Task.kind === 'drive-match');
  assert.equal(kt57Task.needsCompressedDriveUpload, false);

  const extTask = plan.allTasks.find((t) => t.product.id === 'p-external');
  assert.ok(extTask && extTask.kind === 'external-url');
  assert.deepEqual(extTask.externalUrls, [
    'https://vendor.example.com/photo.png',
  ]);

  // Simulate advancing to batch 2 after processing first 50
  const batch1Ids = new Set(plan.currentBatch.map((t) => t.product.id));
  const batch2Plan = buildDriveSyncPlan(files, catalog, {
    excludeProductIds: batch1Ids,
  });
  assert.equal(batch2Plan.currentBatch.length, 15);
  assert.equal(batch2Plan.remainingCount, 0);

  // Supabase scan plan also skips synced and batches at 50
  const supaPlan = buildSupabaseScanPlan(files, catalog);
  assert.equal(supaPlan.skippedSyncedCount, 1);
  assert.equal(supaPlan.allMatches.length, 64);
  assert.equal(supaPlan.currentBatch.length, 50);
  assert.equal(supaPlan.remainingCount, 14);
});

test('formatStockQuantity & formatStockDisplay format 002, 000, negative, and thousands cleanly', () => {
  assert.equal(formatStockQuantity(2), '002');
  assert.equal(formatStockQuantity(15), '015');
  assert.equal(formatStockQuantity(120), '120');
  assert.equal(formatStockQuantity(0), '000');
  assert.equal(formatStockQuantity(-3), '-003');
  assert.equal(formatStockQuantity(1250), '1.250');
  assert.equal(formatStockQuantity(-1250), '-1.250');

  assert.equal(formatStockDisplay(2, 'Cái'), 'Còn 002 Cái');
  assert.equal(formatStockDisplay(0, 'Cái'), 'Còn 000 Cái');
  assert.equal(formatStockDisplay(-5, 'Cây'), 'Còn -005 Cây');
});

test('clampOrderQuantity and clampCartQuantity enforce 1..999 and 0..999 bounds', () => {
  assert.equal(MAX_ORDER_QUANTITY, 999);
  assert.equal(clampOrderQuantity(0), 1);
  assert.equal(clampOrderQuantity(-10), 1);
  assert.equal(clampOrderQuantity(15), 15);
  assert.equal(clampOrderQuantity(999), 999);
  assert.equal(clampOrderQuantity(1500), 999);

  assert.equal(clampCartQuantity(0), 0);
  assert.equal(clampCartQuantity(-5), 0);
  assert.equal(clampCartQuantity(250), 250);
  assert.equal(clampCartQuantity(2000), 999);
});

test('parseVariantsInput, formatVariantsInput, and mapSupabaseRowToProduct handle variants & null stock', () => {
  assert.deepEqual(
    parseVariantsInput('Mực xanh, Mực đỏ; mực xanh | Mực đen\n '),
    ['Mực xanh', 'Mực đỏ', 'Mực đen'],
  );
  assert.deepEqual(parseVariantsInput('   '), []);
  assert.equal(formatVariantsInput([]), '');
  assert.equal(formatVariantsInput(['Tiêu chuẩn']), '');
  assert.equal(
    formatVariantsInput(['Mực xanh', 'Mực đỏ']),
    'Mực xanh, Mực đỏ',
  );

  const anonProduct = mapSupabaseRowToProduct(
    {
      id: 'prod-anon',
      sku: 'BUT-01',
      name: 'Bút mực TL',
      selling_price: 15000,
      stock_quantity: null,
      unit: 'Cây',
      variants: ['Mực xanh', 'Mực đỏ', 'Mực đen'],
    },
    0,
  );
  assert.equal(anonProduct.stock, 0);
  assert.deepEqual(anonProduct.variants, ['Mực xanh', 'Mực đỏ', 'Mực đen']);
});

test('getTodayFullDayPreset returns 00:00 to 23:59 today and includes late-night orders up to 23:59:59', () => {
  const ref = new Date(2026, 10, 27, 14, 20, 0, 0);
  const preset = getTodayFullDayPreset(ref);
  assert.equal(preset.start, '2026-11-27T00:00');
  assert.equal(preset.end, '2026-11-27T23:59');

  const todayMidnightIso = new Date(2026, 10, 27, 0, 0, 5, 0).toISOString();
  const todayLastMinuteIso = new Date(2026, 10, 27, 23, 59, 45, 0).toISOString();
  const yesterdayIso = new Date(2026, 10, 26, 23, 59, 59, 0).toISOString();

  const orders: OrderRecord[] = [
    {
      orderCode: 'DH-START',
      createdAt: '27/11/2026, 00:00',
      createdAtIso: todayMidnightIso,
      customerName: 'Khách sáng sớm',
      phone: '0901111111',
      address: 'CT2',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 40000,
      shippingFee: 0,
      total: 40000,
      status: 'completed',
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
    },
    {
      orderCode: 'DH-LATE',
      createdAt: '27/11/2026, 23:59',
      createdAtIso: todayLastMinuteIso,
      customerName: 'Khách khuya',
      phone: '0902222222',
      address: 'CT2',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 65000,
      shippingFee: 0,
      total: 65000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: false,
    },
    {
      orderCode: 'DH-PREV',
      createdAt: '26/11/2026, 23:59',
      createdAtIso: yesterdayIso,
      customerName: 'Khách hôm qua',
      phone: '0903333333',
      address: 'CT2',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 99000,
      shippingFee: 0,
      total: 99000,
      status: 'completed',
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
    },
  ];

  const summary = buildRevenueChartData(orders, {
    mode: 'custom',
    referenceDate: ref,
    customStart: preset.start,
    customEnd: preset.end,
  });

  assert.equal(summary.customRangeInvalid, false);
  assert.equal(summary.granularity, 'hour');
  assert.equal(summary.buckets.length, 24);
  assert.equal(summary.totalOrders, 2);
  assert.equal(summary.totalRevenue, 105000);
  assert.equal(summary.buckets[0].revenue, 40000);
  assert.equal(summary.buckets[23].revenue, 65000);
});

test('formatStockAndOrderedDisplay formats stock and ordered quantity cleanly', () => {
  assert.equal(
    formatStockAndOrderedDisplay(5, 'Cái', 2),
    'Còn: 5; Khách đặt: 2',
  );
  assert.equal(
    formatStockAndOrderedDisplay(1000, 'cái', 1),
    'Còn: 1.000; Khách đặt: 1',
  );
  assert.equal(
    formatStockAndOrderedDisplay(-3, 'Cây', 0),
    'Còn: -3; Khách đặt: 0',
  );
  assert.equal(
    formatStockAndOrderedDisplay(0, 'Quyển', undefined),
    'Còn: 0; Khách đặt: 0',
  );
});

test('revenue chart role permissions and Vietnamese period labels match requirements', () => {
  assert.equal(canViewAllRevenuePeriods('admin'), true);
  assert.equal(canViewAllRevenuePeriods('manager'), true);
  assert.equal(canViewAllRevenuePeriods('staff'), false);
  assert.equal(canViewAllRevenuePeriods(null), false);

  assert.deepEqual(getVisibleRevenueModesForRole('staff'), ['day']);
  assert.deepEqual(getVisibleRevenueModesForRole('manager'), [
    'day',
    'week',
    'month',
    'quarter',
    'year',
    'custom',
  ]);
  assert.deepEqual(getVisibleRevenueModesForRole('admin'), [
    'day',
    'week',
    'month',
    'quarter',
    'year',
    'custom',
  ]);

  assert.equal(REVENUE_PERIOD_LABELS.day, 'Trong ngày');
  assert.equal(REVENUE_PERIOD_LABELS.week, 'Trong tuần');
  assert.equal(REVENUE_PERIOD_LABELS.month, 'Trong tháng');
  assert.equal(REVENUE_PERIOD_LABELS.quarter, 'Trong quý');
  assert.equal(REVENUE_PERIOD_LABELS.year, 'Trong năm');
  assert.equal(REVENUE_PERIOD_LABELS.custom, 'Tùy chỉnh');
});

test('purchase pack options and auto-calculated suggested import quantity respect minStock, maxStock, orderedQuantity, and packs', () => {
  const customPacks = normalizePurchasePackOptions(
    [
      { label: 'Thùng', factor: 120 },
      { label: 'Hộp', factor: 12 },
      { label: 'Hộp', factor: 12 },
      { label: 'Lỗi', factor: 0 },
    ],
    'Cây',
  );
  assert.deepEqual(customPacks, [
    { label: 'Hộp', factor: 12 },
    { label: 'Thùng', factor: 120 },
  ]);

  // Fallback to default base + pack when purchasePackOptions is empty
  const fallbackPacks = getEffectivePurchasePackOptions({
    baseUnit: 'Cái',
    unit: 'Hộp',
    conversionRate: 20,
    purchasePackOptions: [],
  });
  assert.deepEqual(fallbackPacks, [
    { label: 'Cái', factor: 1 },
    { label: 'Hộp', factor: 20 },
  ]);

  // When explicit pack options exist (without single piece), preserve them
  const boxOnlyPacks = getEffectivePurchasePackOptions({
    baseUnit: 'Cây',
    unit: 'Hộp',
    conversionRate: 12,
    purchasePackOptions: [
      { label: 'Hộp', factor: 12 },
      { label: 'Thùng', factor: 120 },
    ],
  });
  assert.deepEqual(boxOnlyPacks, [
    { label: 'Hộp', factor: 12 },
    { label: 'Thùng', factor: 120 },
  ]);

  // Minimum pack sums without single piece
  assert.equal(findMinimumPackSumAtLeast(15, [12, 120]), 24);
  assert.equal(findMinimumPackSumAtLeast(125, [12, 120]), 132);
  assert.equal(findMinimumPackSumAtLeast(15, [1, 20, 120]), 15);

  // Above or equal minStock => 0
  assert.equal(
    calculateSuggestedImportQuantity({
      stock: 15,
      orderedQuantity: 5,
      minStock: 10,
      maxStock: 50,
      packOptions: boxOnlyPacks,
    }),
    0,
  );

  // Strictly below minStock => reaches >= maxStock using valid pack multiples
  // netAvailable = 8 - 5 = 3 (< minStock 10), rawNeeded = 50 - 3 = 47 => minimum multiple of 12 >= 47 is 48
  assert.equal(
    calculateSuggestedImportQuantity({
      stock: 8,
      orderedQuantity: 5,
      minStock: 10,
      maxStock: 50,
      packOptions: boxOnlyPacks,
    }),
    48,
  );

  // With single piece allowed: exact 47
  assert.equal(
    calculateSuggestedImportQuantity({
      stock: 8,
      orderedQuantity: 5,
      minStock: 10,
      maxStock: 50,
      packOptions: [{ label: 'Cây', factor: 1 }, ...boxOnlyPacks],
    }),
    47,
  );

  // Null minStock => 0; null maxStock with net < minStock => fills up to minStock
  assert.equal(
    calculateSuggestedImportQuantity({
      stock: 0,
      orderedQuantity: 2,
      minStock: null,
      maxStock: 20,
      packOptions: [{ label: 'Cái', factor: 1 }],
    }),
    0,
  );
  assert.equal(
    calculateSuggestedImportQuantity({
      stock: 2,
      orderedQuantity: 1,
      minStock: 10,
      maxStock: null,
      packOptions: [{ label: 'Cái', factor: 1 }],
    }),
    9,
  );
});

test('filterOrders supports deliveryFilter and mapSupabaseRowToProduct maps nullable bounds & reorder fields', () => {
  const deliveredOrder: OrderRecord = {
    orderCode: 'DH-DEL-1',
    createdAt: '27/11/2026, 10:00',
    customerName: 'Chị Hoa',
    phone: '0911222333',
    address: 'CT2',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    items: [],
    subtotal: 50000,
    shippingFee: 0,
    total: 50000,
    status: 'completed',
    isConfirmed: true,
    isDelivered: true,
    isPaid: true,
  };
  const pendingOrder: OrderRecord = {
    ...deliveredOrder,
    orderCode: 'DH-WAIT-2',
    status: 'confirmed',
    isDelivered: false,
    isPaid: false,
  };

  assert.deepEqual(
    filterOrders([deliveredOrder, pendingOrder], {
      query: '',
      confirmFilter: 'all',
      deliveryFilter: 'delivered',
      payFilter: 'all',
    }).map((o) => o.orderCode),
    ['DH-DEL-1'],
  );

  assert.deepEqual(
    filterOrders([deliveredOrder, pendingOrder], {
      query: '',
      confirmFilter: 'all',
      deliveryFilter: 'undelivered',
      payFilter: 'all',
    }).map((o) => o.orderCode),
    ['DH-WAIT-2'],
  );

  const mappedNullProduct = mapSupabaseRowToProduct(
    {
      id: 'p-nullable',
      sku: 'SKU-NULL',
      name: 'Bút chì Staedtler',
      selling_price: 9000,
      stock_quantity: 5,
      ordered_quantity: 3,
      purchase_pack_options: [
        { label: 'Hộp', factor: 12 },
        { label: 'Thùng', factor: 120 },
      ],
      min_stock: null,
      max_stock: null,
      image_urls: null,
    },
    0,
  );

  assert.equal(mappedNullProduct.minStock, null);
  assert.equal(mappedNullProduct.maxStock, null);
  assert.equal(mappedNullProduct.orderedQuantity, 3);
  assert.deepEqual(mappedNullProduct.purchasePackOptions, [
    { label: 'Hộp', factor: 12 },
    { label: 'Thùng', factor: 120 },
  ]);
  assert.equal(mappedNullProduct.image, '');
});

test('openOrderInPosTabs loads order into blank tab, focuses duplicate order, and preserves orderCode when building', () => {
  const blankTab = createNewPosTab(1);
  assert.equal(isPosTabBlank(blankTab), true);

  const orderToEdit: OrderRecord = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    orderCode: 'DH-1015-888',
    createdAt: '27/11/2026, 10:15',
    customerName: 'Anh Minh',
    phone: '0987654321',
    address: 'CT3.0902',
    note: 'Giao tối',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    items: [
      {
        productId: 'p2',
        sku: 'VPP-002',
        name: 'Bút gel mực xanh 0.5mm',
        categoryLabel: 'Văn phòng phẩm',
        unit: 'Cây',
        variant: 'Mực xanh',
        unitPrice: 8000,
        quantity: 3,
        image: '/img1.jpg',
      },
    ],
    subtotal: 24000,
    discountAmount: 4000,
    shippingFee: 0,
    total: 20000,
    status: 'confirmed',
    isConfirmed: true,
    isDelivered: false,
    isPaid: false,
  };

  // Reuses single blank tab
  const firstOpen = openOrderInPosTabs([blankTab], blankTab.id, orderToEdit);
  assert.equal(firstOpen.tabs.length, 1);
  assert.equal(firstOpen.activeTabId, blankTab.id);
  assert.equal(firstOpen.tabs[0].sourceOrderCode, 'DH-1015-888');
  assert.equal(firstOpen.tabs[0].customerName, 'Anh Minh');
  assert.equal(firstOpen.tabs[0].discountAmount, 4000);
  assert.equal(firstOpen.tabs[0].items.length, 1);

  // Calling again focuses existing tab without duplicating
  const duplicateOpen = openOrderInPosTabs(
    firstOpen.tabs,
    firstOpen.activeTabId,
    orderToEdit,
  );
  assert.equal(duplicateOpen.tabs.length, 1);
  assert.equal(duplicateOpen.activeTabId, blankTab.id);

  // Opening a second different order adds a new tab
  const secondOrder: OrderRecord = {
    ...orderToEdit,
    id: '660e8400-e29b-41d4-a716-446655440111',
    orderCode: 'DH-1020-999',
    customerName: 'Chị Nga',
  };
  const secondOpen = openOrderInPosTabs(
    duplicateOpen.tabs,
    duplicateOpen.activeTabId,
    secondOrder,
  );
  assert.equal(secondOpen.tabs.length, 2);
  assert.equal(secondOpen.tabs[1].sourceOrderCode, 'DH-1020-999');

  const rebuilt = buildOrderRecordFromPosTab(firstOpen.tabs[0], {
    markConfirmedAndPaid: true,
  });
  assert.equal(rebuilt.id, '550e8400-e29b-41d4-a716-446655440000');
  assert.equal(rebuilt.orderCode, 'DH-1015-888');
  assert.equal(rebuilt.total, 20000);
  assert.equal(rebuilt.isPaid, true);
});

test('matchesProductStockFilter filters below-min and out-of-stock products accurately', () => {
  assert.equal(matchesProductStockFilter({ stock: 3, minStock: 5 }, 'below-min'), true);
  assert.equal(matchesProductStockFilter({ stock: 5, minStock: 5 }, 'below-min'), false);
  assert.equal(matchesProductStockFilter({ stock: -2, minStock: 5 }, 'below-min'), true);
  assert.equal(matchesProductStockFilter({ stock: 0, minStock: null }, 'below-min'), false);

  assert.equal(matchesProductStockFilter({ stock: 0, minStock: 5 }, 'out-of-stock'), true);
  assert.equal(matchesProductStockFilter({ stock: -4, minStock: null }, 'out-of-stock'), true);
  assert.equal(matchesProductStockFilter({ stock: 1, minStock: 5 }, 'out-of-stock'), false);

  assert.equal(matchesProductStockFilter({ stock: -4, minStock: 5 }, 'all'), true);
});

test('canViewRevenueChart restricts revenue chart to manager and admin only', () => {
  assert.equal(canViewRevenueChart('admin'), true);
  assert.equal(canViewRevenueChart('manager'), true);
  assert.equal(canViewRevenueChart('staff'), false);
  assert.equal(canViewRevenueChart(null), false);
  assert.equal(canViewRevenueChart(undefined), false);
});

test('buildRevenueChartData filters by category hierarchy, selected products, and prorates order discount', () => {
  const categories: CategoryNode[] = [
    { id: 'cat-vpp', name: 'Văn phòng phẩm', slug: 'van-phong-pham', parentId: null, sortOrder: 1, isActive: true },
    { id: 'cat-pen', name: 'Bút viết', slug: 'but-viet', parentId: 'cat-vpp', sortOrder: 1, isActive: true },
    { id: 'cat-toy', name: 'Đồ chơi', slug: 'do-choi', parentId: null, sortOrder: 2, isActive: true },
  ];
  const products: Product[] = [
    {
      id: 'prod-pen',
      sku: 'BUT-01',
      name: 'Bút bi TL027',
      category: 'Bút viết',
      categoryId: 'cat-pen',
      categorySlug: 'but-viet',
      categoryLabel: 'Bút viết',
      price: 5000,
      unit: 'Cây',
      stock: 50,
      popularRank: 1,
      variants: ['Xanh'],
      image: '',
      description: '',
    },
    {
      id: 'prod-toy',
      sku: 'TOY-01',
      name: 'Bộ xếp hình',
      category: 'Đồ chơi',
      categoryId: 'cat-toy',
      categorySlug: 'do-choi',
      categoryLabel: 'Đồ chơi',
      price: 50000,
      unit: 'Bộ',
      stock: 10,
      popularRank: 2,
      variants: ['Tiêu chuẩn'],
      image: '',
      description: '',
    },
  ];
  const orders: OrderRecord[] = [
    {
      orderCode: 'DH-1000-101',
      createdAt: '28/11/2026, 10:00',
      createdAtIso: '2026-11-28T10:00:00',
      customerName: 'Khách A',
      phone: '0901111111',
      address: '',
      note: '',
      deliveryMethod: 'pickup',
      paymentMethod: 'transfer',
      items: [
        {
          productId: 'prod-pen',
          sku: 'BUT-01',
          name: 'Bút bi TL027',
          categoryLabel: '',
          unit: 'Cây',
          variant: 'Xanh',
          unitPrice: 5000,
          quantity: 10,
          image: '',
        },
        {
          productId: 'prod-toy',
          sku: 'TOY-01',
          name: 'Bộ xếp hình',
          categoryLabel: '',
          unit: 'Bộ',
          variant: 'Tiêu chuẩn',
          unitPrice: 50000,
          quantity: 1,
          image: '',
        },
      ],
      subtotal: 100000,
      discountAmount: 10000,
      shippingFee: 0,
      total: 90000,
      status: 'completed',
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
    },
  ];
  const refDate = new Date('2026-11-28T15:00:00');

  // Selecting parent category 'cat-vpp' includes child category 'cat-pen' & prorates 10% discount (50,000 * 0.9 = 45,000)
  const vppChart = buildRevenueChartData(orders, {
    mode: 'day',
    referenceDate: refDate,
    categoryIds: ['cat-vpp'],
    products,
    categories,
  });
  assert.equal(vppChart.totalRevenue, 45000);
  assert.equal(vppChart.totalOrders, 1);
  assert.equal(vppChart.matchedQuantity, 10);

  // Selecting specific product 'prod-toy' returns 50,000 * 0.9 = 45,000
  const toyChart = buildRevenueChartData(orders, {
    mode: 'day',
    referenceDate: refDate,
    productIds: ['prod-toy'],
    products,
    categories,
  });
  assert.equal(toyChart.totalRevenue, 45000);
  assert.equal(toyChart.matchedQuantity, 1);

  // Combined category + non-matching product narrows to 0
  const mismatchChart = buildRevenueChartData(orders, {
    mode: 'day',
    referenceDate: refDate,
    categoryIds: ['cat-vpp'],
    productIds: ['prod-toy'],
    products,
    categories,
  });
  assert.equal(mismatchChart.totalRevenue, 0);
  assert.equal(mismatchChart.totalOrders, 0);
  assert.equal(mismatchChart.matchedQuantity, 0);
});

test('order date presets, staff 7-day cap, newest-first sorting, and date range filtering work properly', () => {
  const refDate = new Date(2026, 10, 28, 14, 30, 0); // 28/11/2026
  const preset = getOrderDefaultDateRangePreset(refDate);
  assert.equal(preset.from, '2026-11-25T00:00');
  assert.equal(preset.to, '2026-11-28T23:59');

  const staffMin = getStaffMinOrderDateTime(refDate);
  assert.equal(staffMin, '2026-11-21T00:00');
  assert.equal(
    clampOrderFromDateForRole('2026-11-01T00:00', 'staff', refDate),
    '2026-11-21T00:00',
  );
  assert.equal(
    clampOrderFromDateForRole('2026-11-24T08:00', 'staff', refDate),
    '2026-11-24T08:00',
  );
  assert.equal(
    clampOrderFromDateForRole('2026-11-01T00:00', 'manager', refDate),
    '2026-11-01T00:00',
  );

  const makeOrder = (code: string, iso: string): OrderRecord => ({
    orderCode: code,
    createdAt: '',
    createdAtIso: iso,
    customerName: 'Khách',
    phone: '0900000000',
    address: '',
    note: '',
    deliveryMethod: 'pickup',
    paymentMethod: 'transfer',
    items: [],
    subtotal: 10000,
    shippingFee: 0,
    total: 10000,
    status: 'pending',
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
  });

  const orders = [
    makeOrder('DH-OLD-10', '2026-11-10T09:00:00'),
    makeOrder('DH-MID-22', '2026-11-22T12:00:00'),
    makeOrder('DH-NEW-28', '2026-11-28T09:30:00'),
  ];

  // Manager sees full requested range sorted newest -> oldest
  const managerFiltered = filterOrders(orders, {
    query: '',
    confirmFilter: 'all',
    payFilter: 'all',
    dateFrom: '2026-11-01T00:00',
    dateTo: '2026-11-28T23:59',
    userRole: 'manager',
    referenceDate: refDate,
  });
  assert.deepEqual(
    managerFiltered.map((o) => o.orderCode),
    ['DH-NEW-28', 'DH-MID-22', 'DH-OLD-10'],
  );

  // Staff cannot query earlier than 7 days before referenceDate even if dateFrom asks for Nov 1
  const staffFiltered = filterOrders(orders, {
    query: '',
    confirmFilter: 'all',
    payFilter: 'all',
    dateFrom: '2026-11-01T00:00',
    dateTo: '2026-11-28T23:59',
    userRole: 'staff',
    referenceDate: refDate,
  });
  assert.deepEqual(
    staffFiltered.map((o) => o.orderCode),
    ['DH-NEW-28', 'DH-MID-22'],
  );
});

test('mapSupabaseSupplierRow and mapSupabasePurchaseOrderRow map supplier fields cleanly', () => {
  const supplier = mapSupabaseSupplierRow({
    id: 'sup-001',
    name: 'NPP Thiên Long Hà Nội',
    phone: '0988777666',
    address: 'KCN Bắc Thăng Long',
    notes: 'Giao sáng T3-T5',
  });
  assert.deepEqual(supplier, {
    id: 'sup-001',
    name: 'NPP Thiên Long Hà Nội',
    shortName: null,
    taxCode: null,
    phone: '0988777666',
    address: 'KCN Bắc Thăng Long',
    area: null,
    paymentTerms: null,
    bankAccount: null,
    bankName: null,
    email: null,
    supplyCategory: null,
    notes: 'Giao sáng T3-T5',
    createdAt: undefined,
    updatedAt: undefined,
  });

  const fullSupplier = mapSupabaseSupplierRow({
    id: 'sup-002',
    name: 'Tổng kho Hồng Hà',
    short_name: 'HH',
    tax_code: '0101234567',
    phone: '0911222333',
    address: 'Hai Bà Trưng, Hà Nội',
    bank_account: '190399998888',
    bank_name: 'Techcombank - CN Hà Nội',
    email: 'sales@hongha.vn',
    supply_category: 'Vở học sinh, Bút viết',
    notes: 'Chiết khấu 5%',
  });
  assert.equal(fullSupplier.shortName, 'HH');
  assert.equal(fullSupplier.taxCode, '0101234567');
  assert.equal(fullSupplier.bankAccount, '190399998888');
  assert.equal(fullSupplier.bankName, 'Techcombank - CN Hà Nội');
  assert.equal(fullSupplier.email, 'sales@hongha.vn');
  assert.equal(fullSupplier.supplyCategory, 'Vở học sinh, Bút viết');

  const po = mapSupabasePurchaseOrderRow(
    {
      id: 'po-001',
      po_code: 'NH-1128-HH',
      supplier_id: 'sup-002',
      supplier_name: 'Tổng kho Hồng Hà',
      note: 'Đợt tháng 11',
      total_amount: 1200000,
      item_count: 1,
      created_by_email: 'admin@shop.vn',
    },
    [],
  );
  assert.equal(po.supplierId, 'sup-002');
  assert.equal(po.supplierName, 'Tổng kho Hồng Hà');
});

test('encodeRfc4648Base32, generateOrderCode, getNextDailyOrderSequence, and generatePurchaseCode follow exact spec', () => {
  assert.equal(encodeRfc4648Base32(0, 2), 'AA');
  assert.equal(encodeRfc4648Base32(1, 2), 'AB');
  assert.equal(encodeRfc4648Base32(31, 2), 'A7');
  assert.equal(encodeRfc4648Base32(32, 2), 'BA');
  assert.equal(encodeRfc4648Base32(1023, 2), '77');
  assert.equal(encodeRfc4648Base32(1024, 2), 'BAA');

  assert.equal(decodeRfc4648Base32('AB'), 1);
  assert.equal(decodeRfc4648Base32('77'), 1023);
  assert.equal(decodeRfc4648Base32('BAA'), 1024);

  assert.equal(encodeOrderMonthCode(1), '1');
  assert.equal(encodeOrderMonthCode(9), '9');
  assert.equal(encodeOrderMonthCode(10), '0');
  assert.equal(encodeOrderMonthCode(11), 'A');
  assert.equal(encodeOrderMonthCode(12), 'B');
  assert.equal(formatOrderCustomerSlug('chị Nga'), 'chi Nga');
  assert.equal(formatOrderCustomerSlug('chị Lan - CT2!'), 'chi Lan CT2');
  assert.equal(formatOrderCustomerSlug('Khách lẻ'), '');

  const nov28 = new Date(2026, 10, 28, 9, 5, 0); // 28/11/2026 09:05
  assert.equal(generateOrderCode(nov28, 1), 'D6A280905');

  const dec21 = new Date(2026, 11, 21, 19, 5, 0); // 21/12/2026 19:05
  assert.equal(
    generateOrderCode(dec21, 1, 'chị Nga'),
    'D6B211905 chi Nga',
  );
  assert.equal(generateOrderCode(dec21, 1, 'Khách lẻ'), 'D6B211905');
  assert.equal(
    stripOrderCodeCustomerSuffix('D6B211905 chi Nga'),
    'D6B211905',
  );
  assert.equal(
    applyCustomerNameToOrderCode('D6B211905 chi Nga', ''),
    'D6B211905',
  );
  assert.equal(
    applyCustomerNameToOrderCode('D6B211905', 'chị Nga!'),
    'D6B211905 chi Nga',
  );
  assert.equal(
    generateUniqueOrderCode(dec21, ['D6B211905 chi Nga'], 'Anh Minh'),
    'D6B211906 Anh Minh',
  );

  const existingOrders: Array<Pick<OrderRecord, 'createdAtIso' | 'createdAt' | 'orderCode'>> = [
    { orderCode: 'D6A28AB - chi_Hang', createdAt: '28/11/2026, 08:15', createdAtIso: '2026-11-28T08:15:00' },
    { orderCode: 'DH-1128-0840-AD', createdAt: '28/11/2026, 08:40', createdAtIso: '2026-11-28T08:40:00' },
    { orderCode: 'D6A27ZZ', createdAt: '27/11/2026, 20:00', createdAtIso: '2026-11-27T20:00:00' },
  ];
  // Max daily seq on 28/11 is AD (= 3), so next sequence is 4 -> AE
  assert.equal(getNextDailyOrderSequence(existingOrders, nov28), 4);
  assert.equal(
    getNextDailyOrderSequence(existingOrders, nov28, ['D6A28AE - Anh_Minh']),
    5,
  );

  // Purchase order code N<Y><M><DD><HH><MM> [SUPPLIER]
  assert.equal(generatePurchaseCode(nov28, 'Hồng Hà', []), 'N6A280905 Hong Ha');
  assert.equal(generatePurchaseCode(nov28, 'HH', []), 'N6A280905 HH');
  assert.equal(generatePurchaseCode(nov28, null, []), 'N6A280905');
  assert.equal(generatePurchaseCode(nov28, 'Nhà cung cấp lẻ', []), 'N6A280905');
  assert.equal(
    generatePurchaseCode(nov28, 'HH', ['N6A280905 HH']),
    'N6A280906 HH',
  );
  assert.equal(
    generatePurchaseCode(nov28, 'HH', ['N6A280905']),
    'N6A280906 HH',
  );
});

test('getLatestProductImportCostMap and buildNeedImportCandidates compute latest discounted import price and suggestions', () => {
  const productsForNeed: Product[] = [
    {
      id: 'prod-1',
      sku: 'BUT-01',
      barcode: '8930001',
      name: 'Bút bi xanh',
      category: 'Bút',
      categoryLabel: 'Bút',
      price: 5000,
      costPrice: 3500, // stale costPrice
      unit: 'Cây',
      baseUnit: 'Cây',
      stock: 4,
      orderedQuantity: 2, // netAvailable = 2 < minStock(5) => below-min!
      minStock: 5,
      maxStock: 20,
      popularRank: 1,
      variants: ['Tiêu chuẩn'],
      image: '',
      description: '',
    },
    {
      id: 'prod-2',
      sku: 'VO-01',
      barcode: '8930002',
      name: 'Vở 96 trang',
      category: 'Vở',
      categoryLabel: 'Vở',
      price: 9000,
      costPrice: 6000,
      unit: 'Quyển',
      baseUnit: 'Quyển',
      stock: 0,
      orderedQuantity: 0,
      minStock: null,
      maxStock: null,
      popularRank: 2,
      variants: ['Tiêu chuẩn'],
      image: '',
      description: '',
    },
    {
      id: 'prod-3',
      sku: 'THUOC-01',
      barcode: '8930003',
      name: 'Thước kẻ 20cm',
      category: 'Thước',
      categoryLabel: 'Thước',
      price: 4000,
      costPrice: 2000,
      unit: 'Cái',
      baseUnit: 'Cái',
      stock: 3,
      orderedQuantity: 0,
      minStock: null,
      maxStock: null,
      popularRank: 3,
      variants: ['Tiêu chuẩn'],
      image: '',
      description: '',
    },
  ];

  const poHistory: PurchaseOrderRecord[] = [
    {
      id: 'po-old',
      poCode: 'NH-1120-HH',
      supplierName: 'Hồng Hà',
      note: '',
      totalAmount: 30000,
      itemCount: 1,
      importedAt: '20/11/2026',
      importedAtIso: '2026-11-20T09:00:00',
      createdByEmail: 'admin@huonglong.vn',
      items: [
        {
          productId: 'prod-1',
          sku: 'BUT-01',
          productName: 'Bút bi xanh',
          unitLabel: 'Cây',
          conversionFactor: 1,
          quantity: 10,
          unitCost: 3500,
          discountPercent: 0,
          discountAmount: 0,
          netUnitCost: 3500,
          lineTotal: 35000,
        },
      ],
    },
    {
      id: 'po-new',
      poCode: 'NH-1127-HH',
      supplierName: 'Hồng Hà',
      note: '',
      totalAmount: 54000,
      itemCount: 1,
      importedAt: '27/11/2026',
      importedAtIso: '2026-11-27T14:00:00',
      createdByEmail: 'admin@huonglong.vn',
      items: [
        {
          productId: 'prod-1',
          sku: 'BUT-01',
          productName: 'Bút bi xanh',
          unitLabel: 'Hộp',
          conversionFactor: 10,
          quantity: 2,
          unitCost: 30000,
          discountPercent: 10,
          discountAmount: 3000,
          netUnitCost: 27000, // 2,700đ per base unit
          lineTotal: 54000,
        },
      ],
    },
  ];

  const costMap = getLatestProductImportCostMap(poHistory, productsForNeed);
  assert.equal(costMap.get('prod-1'), 2700);
  assert.equal(costMap.get('prod-2'), 6000);

  // Default: only below-min (prod-1: netAvailable 2 < 5, suggestedQty = 20 - 2 = 18)
  const defaultCandidates = buildNeedImportCandidates({
    products: productsForNeed,
    purchaseOrders: poHistory,
  });
  assert.equal(defaultCandidates.length, 1);
  assert.equal(defaultCandidates[0].product.id, 'prod-1');
  assert.equal(defaultCandidates[0].suggestedQty, 18);
  assert.equal(defaultCandidates[0].lastImportPrice, 2700);

  // Include out-of-stock adds prod-2 (stock <= 0)
  const withOutOfStock = buildNeedImportCandidates({
    products: productsForNeed,
    purchaseOrders: poHistory,
    includeOutOfStock: true,
  });
  assert.deepEqual(
    withOutOfStock.map((c) => c.product.id),
    ['prod-1', 'prod-2'],
  );

  // Manual threshold <= 3 adds prod-3 as well
  const withManualThreshold = buildNeedImportCandidates({
    products: productsForNeed,
    purchaseOrders: poHistory,
    includeOutOfStock: true,
    manualStockThreshold: 3,
  });
  assert.deepEqual(
    withManualThreshold.map((c) => c.product.id),
    ['prod-1', 'prod-2', 'prod-3'],
  );
});

test('buildNeedImportExportRows and parsePurchaseImportWorkbook export exact columns and parse CSV/XLSX', () => {
  const rows = buildNeedImportExportRows([
    {
      sku: 'BUT-01',
      barcode: '8930001',
      name: 'Bút bi xanh',
      quantity: 18,
      lastImportPrice: 2700,
    },
  ]);
  assert.deepEqual(rows, [
    {
      'Số thứ tự': 1,
      'Mã hàng': 'BUT-01',
      'Mã vạch': '8930001',
      'Tên hàng': 'Bút bi xanh',
      'Số lượng cần nhập': 18,
      'Giá nhập lần trước': 2700,
      'Thành tiền': 48600,
    },
  ]);

  const csvContent =
    '\uFEFFSố thứ tự,Mã hàng,Mã vạch,Tên hàng,Số lượng cần nhập,Giá nhập lần trước,Thành tiền\n' +
    '1,VPP-001,,Bút bi gel,10,5000,50000\n' +
    '2,NEW-999,8939999,Bút xóa mới,5,12000,60000\n';
  const csvResult = parsePurchaseImportWorkbook(
    csvContent,
    'phieu-nhap.csv',
    sampleProducts,
  );
  assert.equal(csvResult.errorMessage, undefined);
  assert.equal(csvResult.items.length, 2);
  assert.equal(csvResult.matchedCount, 1);
  assert.equal(csvResult.newProductCount, 1);
  assert.equal(csvResult.conflictCount, 1);
  assert.equal(csvResult.items[0].productId, 'p1');
  assert.equal(csvResult.items[0].productName, 'Bút bi gel');
  assert.equal(csvResult.items[0].lineTotal, 50000);
  assert.equal(csvResult.items[1].isNewProduct, true);
  assert.equal(csvResult.items[1].sku, 'NEW-999');
  assert.equal(csvResult.items[1].barcode, '8939999');

  // Test actual .xlsx binary buffer parsing
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'NhapHang');
  const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const xlsxResult = parsePurchaseImportWorkbook(
    xlsxBuf,
    'nhap-hang.xlsx',
    sampleProducts,
  );
  assert.equal(xlsxResult.errorMessage, undefined);
  assert.equal(xlsxResult.items.length, 1);
  assert.equal(xlsxResult.conflictCount, 0);
  assert.equal(xlsxResult.items[0].sku, 'BUT-01');
  assert.equal(xlsxResult.items[0].barcode, '8930001');
  assert.equal(xlsxResult.items[0].quantity, 18);
  assert.equal(xlsxResult.items[0].unitCost, 2700);
});

test('parseNullableStockBound and formatStockBoundInput handle empty, negative, and valid bounds cleanly', () => {
  assert.equal(parseNullableStockBound(''), null);
  assert.equal(parseNullableStockBound('   '), null);
  assert.equal(parseNullableStockBound('abc'), null);
  assert.equal(parseNullableStockBound('-5'), 0);
  assert.equal(parseNullableStockBound('0'), 0);
  assert.equal(parseNullableStockBound('12'), 12);
  assert.equal(parseNullableStockBound('12.567'), 12.57);

  assert.equal(formatStockBoundInput(null), '');
  assert.equal(formatStockBoundInput(undefined), '');
  assert.equal(formatStockBoundInput(0), '0');
  assert.equal(formatStockBoundInput(15), '15');
});

test('extra fees normalization, POS totals, and Purchase Order summary include extra fees cleanly', () => {
  const normalized = normalizeExtraFees([
    { label: ' Giao hàng ', amount: 15000 },
    { label: '', amount: 5000 },
    { label: 'Gửi xe', amount: -200 },
    { label: 'Đóng gói', amount: 10000 },
  ]);
  assert.deepEqual(normalized, [
    { label: 'Giao hàng', amount: 15000 },
    { label: 'Phụ phí khác', amount: 5000 },
    { label: 'Gửi xe', amount: 0 },
    { label: 'Đóng gói', amount: 10000 },
  ]);
  assert.equal(sumExtraFees(normalized), 30000);

  const posTotals = calculatePosOrderTotals(
    [
      {
        productId: 'p1',
        sku: 'VPP-01',
        name: 'Vở',
        categoryLabel: 'Vở',
        unit: 'Quyển',
        variant: 'Tiêu chuẩn',
        unitPrice: 10000,
        quantity: 5,
        image: '',
      },
    ],
    5000,
    [
      { label: 'Giao hàng', amount: 15000 },
      { label: 'Chờ đợi', amount: 10000 },
    ],
  );
  assert.equal(posTotals.subtotal, 50000);
  assert.equal(posTotals.discountAmount, 5000);
  assert.equal(posTotals.extraFeeTotal, 25000);
  assert.equal(posTotals.total, 70000);

  const blankTab = createNewPosTab(1, new Date(2026, 10, 28, 10, 0, 0), 1);
  const loadedFromOrder = openOrderInPosTabs([blankTab], blankTab.id, {
    id: 'ord-1',
    orderCode: 'DH-1128-0900-AB',
    createdAt: '28/11/2026',
    customerName: 'Anh Nam',
    phone: '0911222333',
    address: 'CT1',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'cod',
    items: [
      {
        productId: 'p1',
        sku: 'VPP-01',
        name: 'Vở',
        categoryLabel: 'Vở',
        unit: 'Quyển',
        variant: 'Tiêu chuẩn',
        unitPrice: 10000,
        quantity: 2,
        image: '',
      },
    ],
    subtotal: 20000,
    shippingFee: 0,
    extraFees: [{ label: 'Gửi xe', amount: 5000 }],
    extraFeeTotal: 5000,
    total: 25000,
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
  });
  assert.deepEqual(loadedFromOrder.tabs[0].extraFees, [
    { label: 'Gửi xe', amount: 5000 },
  ]);

  const poSummary = calculatePurchaseSummary(
    [
      {
        productId: 'p1',
        sku: 'VPP-01',
        productName: 'Vở',
        unitLabel: 'Quyển',
        conversionFactor: 1,
        quantity: 10,
        unitCost: 8000,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 8000,
        lineTotal: 80000,
      },
    ],
    [{ label: 'Bốc xếp & Gửi xe', amount: 20000 }],
  );
  assert.equal(poSummary.itemsTotal, 80000);
  assert.equal(poSummary.extraFeeTotal, 20000);
  assert.equal(poSummary.totalAmount, 100000);
});

test('customer merge preview, debt maps, cashbook summary, voucher codes, and row mappers work accurately', () => {
  const c1: CustomerRecord = {
    id: 'c1',
    phone: '0911111111',
    fullName: 'Trường Tiểu học A',
    defaultAddress: '',
    area: 'Cổ Nhuế',
    customerGroup: 'Cơ quan - Trường học',
    taxCode: '0109999999',
    bankAccount: '',
    bankName: '',
    email: '',
    notes: 'Xuất hóa đơn cuối tháng',
    totalOrders: 5,
    totalSpent: 800000,
    lastOrderAt: '28/11/2026',
  };
  const c2: CustomerRecord = {
    id: 'c2',
    phone: '0922222222',
    fullName: 'Cô Lan - Tiểu học A',
    defaultAddress: 'Phòng Kế toán',
    area: '',
    customerGroup: 'Khách lẻ',
    taxCode: '',
    bankAccount: '190300001111',
    bankName: 'Techcombank',
    email: 'ketoan@tieuhoca.edu.vn',
    notes: 'Giao giờ hành chính',
    totalOrders: 2,
    totalSpent: 200000,
    lastOrderAt: '20/11/2026',
  };
  const merged = buildMergedCustomerPreview([c1, c2], 'c1');
  assert.ok(merged);
  assert.equal(merged.primaryId, 'c1');
  assert.deepEqual(merged.duplicateIds, ['c2']);
  assert.equal(merged.phone, '0911111111');
  assert.equal(merged.defaultAddress, 'Phòng Kế toán');
  assert.equal(merged.bankAccount, '190300001111');
  assert.equal(merged.email, 'ketoan@tieuhoca.edu.vn');
  assert.equal(merged.combinedOrdersCount, 7);
  assert.equal(merged.combinedTotalSpent, 1000000);
  assert.equal(
    merged.notes,
    'Xuất hóa đơn cuối tháng | Giao giờ hành chính',
  );

  const ordersForDebt: OrderRecord[] = [
    {
      id: 'o1',
      orderCode: 'DH-1128-0900-AB',
      customerId: 'c1',
      createdAt: '28/11/2026',
      customerName: 'Trường A',
      phone: '0911111111',
      address: 'CT1',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 700000,
      shippingFee: 0,
      paidAmount: 100000,
      total: 700000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: false,
    },
    {
      id: 'o2',
      orderCode: 'DH-1128-0910-AC',
      customerId: 'c2',
      createdAt: '28/11/2026',
      customerName: 'Cô Lan',
      phone: '0922222222',
      address: 'CT1',
      note: '',
      deliveryMethod: 'pickup',
      paymentMethod: 'cod',
      items: [],
      subtotal: 200000,
      shippingFee: 0,
      paidAmount: 200000,
      total: 200000,
      status: 'completed',
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
    },
  ];
  const custDebtMap = calculateCustomerDebtMap(ordersForDebt, [c1, c2]);
  assert.equal(custDebtMap.get('c1')?.debtAmount, 600000);
  assert.equal(custDebtMap.get('c2')?.debtAmount, 0);

  const suppliersForDebt: SupplierRecord[] = [
    {
      id: 's1',
      name: 'Hồng Hà',
      phone: '0988',
      address: 'HN',
      notes: '',
    },
  ];
  const poForDebt: PurchaseOrderRecord[] = [
    {
      id: 'po1',
      poCode: 'NH-1128-HH',
      supplierId: 's1',
      supplierName: 'Hồng Hà',
      note: '',
      extraFeeTotal: 30000,
      paidAmount: 400000,
      isPaid: false,
      totalAmount: 1000000,
      itemCount: 1,
      createdByEmail: 'admin@shop.vn',
      importedAt: '28/11/2026',
      items: [],
    },
  ];
  const supDebtMap = calculateSupplierDebtMap(poForDebt, suppliersForDebt);
  assert.equal(supDebtMap.get('s1')?.debtAmount, 600000);
  assert.equal(supDebtMap.get('s1')?.unpaidPoCount, 1);

  const vouchers: CashVoucherRecord[] = [
    {
      id: 'v1',
      voucherCode: 'PT-1128-01',
      voucherType: 'receipt',
      category: 'customer_debt',
      amount: 100000,
      paymentMethod: 'cash',
      relatedCode: 'DH-1128-0900-AB',
      counterpartyName: 'Trường A',
      note: '',
      voucherDate: '28/11/2026',
      createdByEmail: 'admin@shop.vn',
    },
    {
      id: 'v2',
      voucherCode: 'PC-1128-01',
      voucherType: 'payment',
      category: 'operating_expense',
      amount: 50000,
      paymentMethod: 'cash',
      relatedCode: '',
      counterpartyName: 'Tiền gửi xe',
      note: '',
      voucherDate: '28/11/2026',
      createdByEmail: 'admin@shop.vn',
    },
  ];

  const summary = calculateCashbookSummary(ordersForDebt, poForDebt, vouchers);
  assert.equal(summary.totalReceipts, 100000);
  assert.equal(summary.totalPayments, 50000);
  assert.equal(summary.netCashflow, 50000);
  assert.equal(summary.totalReceivable, 600000);
  assert.equal(summary.totalPayable, 600000);
  assert.equal(summary.operatingAndExtraExpenses, 80000); // 50k operating + 30k PO extra fee

  const now = new Date(2026, 10, 28, 10, 0, 0);
  assert.equal(generateVoucherCode('receipt', now, ['T6A281000']), 'T6A281001');
  assert.equal(generateVoucherCode('payment', now, []), 'C6A281000');
  assert.equal(
    generateVoucherCode('receipt', now, [], 'Chị Lan'),
    'T6A281000 Chi Lan',
  );
  assert.equal(
    generateVoucherCode('payment', now, ['C6A281000'], 'Hồng Hà'),
    'C6A281001 Hong Ha',
  );
  assert.deepEqual(
    getAllowedVoucherCategoriesForRole('staff', 'payment'),
    ['customer_refund'],
  );

  const mappedOrder = mapSupabaseOrderRow({
    id: 'ord-mapped',
    order_code: 'DH-1128-1000-AB',
    customer_name: 'Anh Minh',
    customer_phone: '0912345678',
    shipping_address: 'CT2',
    subtotal_amount: 100000,
    extra_fees: [{ label: 'Giao hàng', amount: 15000 }],
    extra_fee_total: 15000,
    paid_amount: 50000,
    total_amount: 115000,
    is_paid: false,
  });
  assert.equal(mappedOrder.extraFeeTotal, 15000);
  assert.equal(mappedOrder.paidAmount, 50000);
  assert.deepEqual(mappedOrder.extraFees, [{ label: 'Giao hàng', amount: 15000 }]);

  const mappedVoucher = mapSupabaseCashVoucherRow({
    id: 'cv-1',
    voucher_code: 'PT-1128-01',
    voucher_type: 'receipt',
    category: 'customer_debt',
    amount: 250000,
    payment_method: 'transfer',
    customer_id: 'c1',
    order_id: 'ord-mapped',
    related_code: 'DH-1128-1000-AB',
    counterparty_name: 'Anh Minh',
    note: 'Thu nợ đợt 1',
  });
  assert.equal(mappedVoucher.voucherCode, 'PT-1128-01');
  assert.equal(mappedVoucher.voucherType, 'receipt');
  assert.equal(mappedVoucher.amount, 250000);
  assert.equal(mappedVoucher.customerId, 'c1');
});

test('buildCategorySidebarTree builds hierarchical parent/child counts and falls back cleanly', () => {
  const sampleTree = [
    {
      id: 'cat-vpp',
      name: 'Văn phòng phẩm',
      slug: 'van-phong-pham',
      parentId: null,
      sortOrder: 1,
      isActive: true,
    },
    {
      id: 'cat-but',
      name: 'Bút viết',
      slug: 'but-viet',
      parentId: 'cat-vpp',
      sortOrder: 1,
      isActive: true,
    },
    {
      id: 'cat-vo',
      name: 'Vở học sinh',
      slug: 'vo-hoc-sinh',
      parentId: null,
      sortOrder: 2,
      isActive: true,
    },
  ];
  const sampleProducts = [
    {
      id: 'p1',
      sku: 'B1',
      name: 'Bút bi TL',
      category: 'Bút viết',
      categoryId: 'cat-but',
      categoryLabel: 'Bút viết',
      price: 5000,
      unit: 'Cây',
      stock: 10,
      popularRank: 1,
      variants: ['Xanh'],
      image: '',
      description: '',
    },
    {
      id: 'p2',
      sku: 'V1',
      name: 'Vở 48 trang',
      category: 'Vở học sinh',
      categoryId: 'cat-vo',
      categoryLabel: 'Vở học sinh',
      price: 8000,
      unit: 'Quyển',
      stock: 20,
      popularRank: 2,
      variants: ['Tiêu chuẩn'],
      image: '',
      description: '',
    },
  ];

  const treeGroups = buildCategorySidebarTree(
    sampleProducts,
    ['Văn phòng phẩm', 'Vở học sinh'],
    sampleTree,
  );
  assert.equal(treeGroups.length, 2);
  assert.equal(treeGroups[0].name, 'Văn phòng phẩm');
  assert.equal(treeGroups[0].count, 1);
  assert.equal(treeGroups[0].children.length, 1);
  assert.equal(treeGroups[0].children[0].name, 'Bút viết');
  assert.equal(treeGroups[0].children[0].count, 1);
  assert.equal(treeGroups[1].name, 'Vở học sinh');
  assert.equal(treeGroups[1].count, 1);

  const flatGroups = buildCategorySidebarTree(
    sampleProducts,
    ['Bút viết', 'Vở học sinh'],
    [],
  );
  assert.equal(flatGroups.length, 2);
  assert.equal(flatGroups[0].count, 1);
  assert.equal(flatGroups[0].children.length, 0);
});

test('bulk shop management filters, stock adjustment delta preview, and local order cache removal behave accurately', () => {
  const sampleProducts = [
    {
      id: 'p1',
      sku: 'BUT-XANH',
      name: 'Bút bi Thiên Long',
      category: 'Bút viết',
      categoryLabel: 'Bút viết',
      price: 5000,
      unit: 'Cây',
      baseUnit: 'Cây',
      stock: 10,
      popularRank: 1,
      variants: ['Xanh'],
      image: '',
      description: '',
    },
    {
      id: 'p2',
      sku: 'GIAY-A4',
      name: 'Giấy A4 Double A',
      category: 'Giấy in',
      categoryLabel: 'Giấy in',
      price: 75000,
      unit: 'Ram',
      baseUnit: 'Ram',
      stock: 12,
      popularRank: 2,
      variants: ['70gsm'],
      image: '',
      description: '',
    },
  ];

  const sampleOrders: OrderRecord[] = [
    {
      id: 'o1',
      orderCode: 'DH-1128-01',
      createdAt: '28/11/2026',
      createdAtIso: '2026-11-28T09:00:00.000Z',
      customerName: 'Trường Tiểu học A',
      phone: '0901234567',
      address: 'Hà Nội',
      note: 'Đơn test 1',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      subtotal: 165000,
      shippingFee: 0,
      total: 165000,
      status: 'completed',
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
      items: [
        {
          productId: 'p1',
          sku: 'BUT-XANH',
          name: 'Bút bi Thiên Long',
          categoryLabel: 'Bút viết',
          unit: 'Cây',
          variant: 'Xanh',
          unitPrice: 5000,
          quantity: 3,
          image: '',
        },
        {
          productId: '',
          sku: 'giay-a4',
          name: 'Giấy A4 Double A',
          categoryLabel: 'Giấy in',
          unit: 'Ram',
          variant: '70gsm',
          unitPrice: 75000,
          quantity: 2,
          image: '',
        },
      ],
    },
    {
      id: 'o2',
      orderCode: 'DH-1128-02',
      createdAt: '28/11/2026',
      createdAtIso: '2026-11-28T10:00:00.000Z',
      customerName: 'Anh Bình',
      phone: '0987654321',
      address: 'CT2',
      note: 'Đã hủy không cộng kho',
      deliveryMethod: 'pickup',
      paymentMethod: 'cod',
      subtotal: 50000,
      shippingFee: 0,
      total: 50000,
      status: 'cancelled',
      isConfirmed: false,
      isDelivered: false,
      isPaid: false,
      items: [
        {
          productId: 'p1',
          sku: 'BUT-XANH',
          name: 'Bút bi Thiên Long',
          categoryLabel: 'Bút viết',
          unit: 'Cây',
          variant: 'Xanh',
          unitPrice: 5000,
          quantity: 10,
          image: '',
        },
      ],
    },
  ];

  const filteredOrders = filterOrdersForBulk(sampleOrders, {
    query: 'tieu hoc',
    paymentState: 'paid',
  });
  assert.equal(filteredOrders.length, 1);
  assert.equal(filteredOrders[0].orderCode, 'DH-1128-01');

  const orderDeltas = calculateOrderBulkStockDelta(sampleOrders, sampleProducts);
  assert.equal(orderDeltas.length, 2);
  const deltaP1 = orderDeltas.find((d) => d.productId === 'p1');
  const deltaP2 = orderDeltas.find((d) => d.productId === 'p2');
  assert.equal(deltaP1?.deltaQty, 3); // cancelled order skipped
  assert.equal(deltaP1?.projectedStock, 13);
  assert.equal(deltaP2?.deltaQty, 2); // matched by SKU fallback
  assert.equal(deltaP2?.projectedStock, 14);

  const samplePos: PurchaseOrderRecord[] = [
    {
      id: 'po1',
      poCode: 'NH-1128-TL',
      supplierName: 'Thiên Long',
      note: '',
      totalAmount: 1000000,
      isPaid: false,
      itemCount: 2,
      createdByEmail: 'admin@shop.vn',
      importedAt: '28/11/2026',
      importedAtIso: '2026-11-28T08:00:00.000Z',
      items: [
        {
          productId: 'p1',
          sku: 'BUT-XANH',
          productName: 'Bút bi Thiên Long',
          unitLabel: 'Hộp 20 cây',
          conversionFactor: 20,
          quantity: 1,
          unitCost: 60000,
          discountPercent: 0,
          discountAmount: 0,
          netUnitCost: 60000,
          lineTotal: 60000,
        },
        {
          productId: 'p2',
          sku: 'GIAY-A4',
          productName: 'Giấy A4 Double A',
          unitLabel: 'Thùng 5 ram',
          conversionFactor: 5,
          quantity: 1,
          unitCost: 350000,
          discountPercent: 0,
          discountAmount: 0,
          netUnitCost: 350000,
          lineTotal: 350000,
        },
      ],
    },
  ];

  const filteredPos = filterPurchaseOrdersForBulk(samplePos, {
    query: 'thien long',
    paymentState: 'unpaid',
  });
  assert.equal(filteredPos.length, 1);

  const poDeltas = calculatePurchaseBulkStockDelta(samplePos, sampleProducts);
  assert.equal(poDeltas.find((d) => d.productId === 'p1')?.deltaQty, -20);
  assert.equal(poDeltas.find((d) => d.productId === 'p1')?.projectedStock, 0); // clamped >= 0
  assert.equal(poDeltas.find((d) => d.productId === 'p2')?.deltaQty, -5);
  assert.equal(poDeltas.find((d) => d.productId === 'p2')?.projectedStock, 7);

  const sampleCustomers: CustomerRecord[] = [
    {
      id: 'c1',
      phone: '0901234567',
      fullName: 'Khách A',
      defaultAddress: 'HN',
      customerGroup: 'Khách sỉ',
      notes: '',
      totalOrders: 0,
      totalSpent: 0,
      lastOrderAt: '',
    },
    {
      id: 'c2',
      phone: '0911111111',
      fullName: 'Khách B',
      defaultAddress: 'HN',
      customerGroup: 'Khách lẻ',
      notes: '',
      totalOrders: 5,
      totalSpent: 500000,
      lastOrderAt: '',
    },
  ];

  const zeroOrderWholesale = filterCustomersForBulk(sampleCustomers, {
    group: 'Khách sỉ',
    onlyZeroOrders: true,
  });
  assert.deepEqual(
    zeroOrderWholesale.map((c) => c.id),
    ['c1'],
  );

  const remaining = removeOrdersFromList(sampleOrders, ['o1'], ['DH-1128-01']);
  assert.deepEqual(
    remaining.map((o) => o.orderCode),
    ['DH-1128-02'],
  );
});

test('wholesaleLogic resolves tier prices, pack prices, totals, tab persistence, and wholesale conversionFactor bulk stock delta', () => {
  const wholesaleTier = DEFAULT_PRICE_TIERS.find((t) => t.code === 'wholesale');
  const agent1Tier = DEFAULT_PRICE_TIERS.find((t) => t.code === 'agent_1');
  assert.ok(wholesaleTier && agent1Tier);

  const prodA = {
    id: 'prod-a',
    sku: 'VO-96',
    name: 'Vở 96 trang',
    category: 'tap-vo',
    categoryLabel: 'Tập vở',
    price: 10000,
    costPrice: 7000,
    unit: 'Quyển',
    baseUnit: 'Quyển',
    stock: 200,
    popularRank: 1,
    variants: ['Tiêu chuẩn'],
    image: '',
    description: '',
  };

  const tierPriceMap = buildProductTierPriceMap([
    { productId: 'prod-a', priceTierId: agent1Tier.id, price: 7800 },
  ]);

  // Uses tier discount percentage when no product-specific override exists
  const wholesaleRes = resolveTierBaseUnitPrice(prodA, wholesaleTier, tierPriceMap);
  assert.equal(wholesaleRes.source, 'discount');
  assert.equal(wholesaleRes.unitPrice, 9000);

  // Uses custom product-tier override when configured
  const agent1Res = resolveTierBaseUnitPrice(prodA, agent1Tier, tierPriceMap);
  assert.equal(agent1Res.source, 'custom');
  assert.equal(agent1Res.unitPrice, 7800);

  // Pack unit price multiplies by conversion factor
  const packPrice = resolveWholesalePackUnitPrice(
    prodA,
    agent1Tier,
    10,
    tierPriceMap,
  );
  assert.equal(packPrice, 78000);

  const draftItems = [
    {
      id: 'line-1',
      productId: 'prod-a',
      sku: 'VO-96',
      name: 'Vở 96 trang',
      categoryLabel: 'Tập vở',
      unitLabel: 'Lốc 10 quyển',
      conversionFactor: 10,
      variant: 'Tiêu chuẩn',
      unitPrice: 90000,
      discountPercent: 10,
      discountAmount: 9000, // 81000 net per pack
      quantity: 2,
      costPrice: 7000,
      image: '',
    },
  ];

  // Re-applying agent_1 tier updates line unit price & discount amount
  const productsById = new Map([[prodA.id, prodA]]);
  const recalculated = applyPriceTierToWholesaleItems(
    draftItems,
    productsById,
    agent1Tier,
    tierPriceMap,
  );
  assert.equal(recalculated[0].unitPrice, 78000);
  assert.equal(recalculated[0].discountAmount, 7800);

  const totals = calculateWholesaleOrderTotals(recalculated, 5400, [
    { label: 'Giao hàng', amount: 25000 },
  ]);
  // Gross: 2 * 78,000 = 156,000; Line disc: 15,600; Net items: 140,400
  // Order disc: 5,400 => 135,000 + 25,000 fee = 160,000
  assert.equal(totals.grossSubtotal, 156000);
  assert.equal(totals.lineDiscountTotal, 15600);
  assert.equal(totals.netItemsSubtotal, 140400);
  assert.equal(totals.totalBaseUnits, 20);
  assert.equal(totals.estimatedCost, 140000); // 20 * 7,000
  assert.equal(totals.estimatedProfit, -5000); // 140,400 - 5,400 - 140,000
  assert.equal(totals.total, 160000);

  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };
  const wsTab = createNewWholesaleTab(1, agent1Tier.id, [], new Date('2026-11-28T09:00:00Z'));
  wsTab.customerId = 'cust-ws-1';
  wsTab.customerName = 'Công ty ABC';
  wsTab.phone = '0912345678';
  wsTab.items = recalculated;
  wsTab.discountAmount = 5400;
  wsTab.extraFees = [{ label: 'Giao hàng', amount: 25000 }];
  wsTab.paidAmount = 100000;

  saveWholesaleTabsState({ tabs: [wsTab], activeTabId: wsTab.id }, storage);
  const loaded = loadWholesaleTabsState(wholesaleTier.id, storage);
  assert.equal(loaded.tabs.length, 1);
  assert.equal(loaded.tabs[0].customerName, 'Công ty ABC');
  assert.equal(loaded.tabs[0].paidAmount, 100000);

  const builtOrder = buildOrderRecordFromWholesaleTab(wsTab, agent1Tier.name, {
    markCompleted: true,
    now: new Date('2026-11-28T09:00:00Z'),
  });
  assert.equal(builtOrder.orderType, 'wholesale');
  assert.equal(builtOrder.priceTierName, 'Đại lý cấp 1');
  assert.equal(builtOrder.total, 160000);
  assert.equal(builtOrder.paidAmount, 100000);
  assert.equal(builtOrder.isPaid, false);
  assert.equal(builtOrder.isDelivered, true);
  assert.equal(builtOrder.status, 'confirmed');
  assert.equal(builtOrder.items[0].conversionFactor, 10);
  assert.equal(builtOrder.items[0].unitPrice, 70200); // 78,000 - 7,800

  // Verify bulk delete order stock restore multiplies by conversionFactor
  const wsDeltas = calculateOrderBulkStockDelta([builtOrder], [prodA]);
  assert.equal(wsDeltas.length, 1);
  assert.equal(wsDeltas[0].deltaQty, 20);
  assert.equal(wsDeltas[0].projectedStock, 220);
});

test('sortProductsByNewest & searchPosProducts prioritize most recently created/updated items', () => {
  const olderCreatedOnly: Product = {
    id: 'p-old',
    sku: 'SP-01',
    name: 'Sản phẩm cũ',
    category: 'VPP',
    categoryLabel: 'VPP',
    unit: 'Cái',
    price: 10000,
    stock: 10,
    orderedQuantity: 0,
    description: '',
    variants: ['Tiêu chuẩn'],
    image: '',
    popularRank: 1,
    createdAtIso: '2026-11-01T08:00:00Z',
  };
  const midCreatedButUpdatedRecently: Product = {
    ...olderCreatedOnly,
    id: 'p-updated',
    sku: 'SP-02',
    name: 'Sản phẩm vừa cập nhật',
    popularRank: 5,
    createdAtIso: '2026-10-15T08:00:00Z',
    updatedAtIso: '2026-12-01T09:30:00Z',
  };
  const newlyCreated: Product = {
    ...olderCreatedOnly,
    id: 'p-new',
    sku: 'SP-03',
    name: 'Sản phẩm mới tạo',
    popularRank: 3,
    createdAtIso: '2026-11-30T10:00:00Z',
    updatedAtIso: '2026-11-30T10:00:00Z',
  };

  assert.equal(
    getProductActivityTimestamp(midCreatedButUpdatedRecently) >
      getProductActivityTimestamp(newlyCreated),
    true,
  );

  const sorted = sortProductsByNewest([
    olderCreatedOnly,
    newlyCreated,
    midCreatedButUpdatedRecently,
  ]);
  assert.deepEqual(
    sorted.map((p) => p.id),
    ['p-updated', 'p-new', 'p-old'],
  );

  const filteredNewest = filterAndSortProducts(
    [olderCreatedOnly, newlyCreated, midCreatedButUpdatedRecently],
    { category: 'all', query: '', sortBy: 'newest', inStockOnly: false },
  );
  assert.deepEqual(
    filteredNewest.map((p) => p.id),
    ['p-updated', 'p-new', 'p-old'],
  );

  const posEmptyQuery = searchPosProducts(
    [olderCreatedOnly, newlyCreated, midCreatedButUpdatedRecently],
    '',
  );
  assert.deepEqual(
    posEmptyQuery.map((p) => p.id),
    ['p-updated', 'p-new', 'p-old'],
  );

  const mapped = mapSupabaseRowToProduct(
    {
      id: 'uuid-1',
      sku: 'MAP-1',
      name: 'Test SP',
      price: 5000,
      stock_quantity: 12,
      created_at: '2026-11-20T08:00:00Z',
      updated_at: '2026-12-01T10:00:00Z',
    },
    0,
  );
  assert.equal(mapped.createdAtIso, '2026-11-20T08:00:00Z');
  assert.equal(mapped.updatedAtIso, '2026-12-01T10:00:00Z');
});

test('buildBulkProductUpdatePayload validates selection and builds visibility/stock-bound patches', () => {
  const emptySelection = buildBulkProductUpdatePayload({
    productIds: [],
    activeMode: 'show',
    minStockMode: 'keep',
    minStockValue: '',
    maxStockMode: 'keep',
    maxStockValue: '',
  });
  assert.ok(emptySelection.errorMessage);

  const noChange = buildBulkProductUpdatePayload({
    productIds: ['p1'],
    activeMode: 'keep',
    minStockMode: 'keep',
    minStockValue: '',
    maxStockMode: 'keep',
    maxStockValue: '',
  });
  assert.ok(noChange.errorMessage);

  const invalidMin = buildBulkProductUpdatePayload({
    productIds: ['p1'],
    activeMode: 'keep',
    minStockMode: 'set',
    minStockValue: 'abc',
    maxStockMode: 'keep',
    maxStockValue: '',
  });
  assert.ok(invalidMin.errorMessage);

  const valid = buildBulkProductUpdatePayload({
    productIds: ['p1', 'p2', 'p1'],
    activeMode: 'hide',
    minStockMode: 'set',
    minStockValue: '5',
    maxStockMode: 'clear',
    maxStockValue: '',
  });
  assert.equal(valid.errorMessage, undefined);
  assert.deepEqual(valid.productIds, ['p1', 'p2']);
  assert.equal(valid.isActive, false);
  assert.equal(valid.minStock, 5);
  assert.equal(valid.maxStock, null);
});

test('shopSettings permissions, route parsing, normalization, links, and print template rendering', () => {
  assert.equal(canManageShopSettings('admin'), true);
  assert.equal(canManageShopSettings('manager'), false);
  assert.equal(canManageShopSettings('staff'), false);
  assert.equal(canManageShopSettings(null), false);

  assert.equal(canAccessAdminTab('admin', 'settings'), true);
  assert.equal(canAccessAdminTab('manager', 'settings'), false);
  assert.equal(canAccessAdminTab('staff', 'settings'), false);
  assert.ok(getAllowedAdminTabs('admin').includes('settings'));
  assert.equal(getAllowedAdminTabs('manager').includes('settings'), false);

  assert.deepEqual(parseAdminRouteFromHash('#/admin/settings'), {
    page: 'admin',
    tab: 'settings',
  });

  const normalized = normalizeShopSettings({
    shopName: 'VPP Test',
    zaloPhone: '0916 319 452',
    infoCards: [
      { id: 'evening-delivery', title: 'Giao nhanh', description: 'Tối 19h', visible: false },
      { id: 'pickup-ct2', title: 'Old card 2', description: 'Desc 2', visible: true },
      { id: 'payment-direct', title: 'Old card 3', description: 'Desc 3', visible: true },
    ],
    invoiceTemplate: {
      paperSize: 'A5',
      showBankQr: false,
    },
  });
  assert.equal(normalized.shopName, 'VPP Test');
  assert.equal(normalized.infoCards.length, 1);
  assert.equal(normalized.infoCards[0].visible, false);
  assert.equal(normalized.infoCards[0].id, 'evening-delivery');
  assert.equal(normalized.invoiceTemplate.paperSize, 'A5');
  assert.equal(normalized.invoiceTemplate.showBankQr, false);
  assert.equal(normalized.orderTemplate.paperSize, 'K80');

  assert.equal(formatZaloHref('0916 319 452'), 'https://zalo.me/0916319452');
  assert.equal(
    formatFacebookHref('thuhuong.nguyen.180'),
    'https://www.facebook.com/thuhuong.nguyen.180',
  );
  assert.equal(
    formatFacebookHref('https://fb.com/example'),
    'https://fb.com/example',
  );

  const sampleOrder: OrderRecord = {
    orderCode: 'DH-1201-0900-AB',
    createdAt: '01/12/2026, 09:00',
    customerName: '<script>alert(1)</script> Chị Lan',
    phone: '0912345678',
    address: 'CT2.0808 Chung cư BCA',
    note: 'Giao sau 19h',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    items: [
      {
        productId: 'p1',
        sku: 'VPP-001',
        name: 'Bút bi gel',
        categoryLabel: 'Bút viết',
        unit: 'Cây',
        variant: 'Mực xanh',
        unitPrice: 5000,
        quantity: 10,
        image: '',
      },
    ],
    subtotal: 50000,
    discountAmount: 5000,
    extraFees: [{ label: 'Giao hàng', amount: 10000 }],
    extraFeeTotal: 10000,
    shippingFee: 0,
    total: 55000,
    status: 'confirmed',
    isConfirmed: true,
    isDelivered: false,
    isPaid: false,
  };

  const orderHtml = buildOrderPrintHtml(sampleOrder, DEFAULT_SHOP_SETTINGS, 'order');
  assert.ok(orderHtml.includes('HÓA ĐƠN BÁN HÀNG'));
  assert.equal(orderHtml.includes('HÓA ĐƠN ĐẶT HÀNG'), false);
  assert.ok(orderHtml.includes('80mm'));
  assert.ok(orderHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt; Chị Lan'));
  assert.equal(orderHtml.includes('<script>alert(1)</script>'), false);
  assert.equal(orderHtml.includes('DH-1201-0900-AB - Ngày 01/12'), false);
  assert.equal(orderHtml.includes('Quét mã QR chuyển khoản'), false);
  assert.ok(
    orderHtml.includes(
      '&lt;script&gt;alert(1)&lt;/script&gt; Chị Lan - CT2.0808 Chung cư BCA - 0912345678',
    ),
  );
  assert.equal(orderHtml.includes('Hình thức:'), false);
  assert.equal(orderHtml.includes('Điểm nhận:'), false);
  assert.ok(orderHtml.includes('Bút bi gel - Mực xanh (Cây)'));
  assert.ok(orderHtml.includes('Đơn giá'));
  assert.ok(orderHtml.includes('Thành tiền'));
  assert.ok(orderHtml.includes('Tổng tiền hàng:'));
  assert.ok(orderHtml.includes('Giảm giá :'));
  assert.ok(orderHtml.includes('Phụ phí (Giao hàng):'));
  assert.ok(orderHtml.includes('Tổng thanh toán:'));
  assert.ok(orderHtml.includes('(Năm mươi lăm nghìn đồng)'));
  assert.ok(orderHtml.includes('<svg '));
  assert.ok(orderHtml.includes(DEFAULT_SHOP_SETTINGS.bankAccountNumber));

  const invoiceDefaultHtml = buildOrderPrintHtml(
    { ...sampleOrder, paidAmount: 20000 },
    DEFAULT_SHOP_SETTINGS,
    'invoice',
  );
  assert.ok(invoiceDefaultHtml.includes('HÓA ĐƠN BÁN HÀNG'));
  assert.ok(invoiceDefaultHtml.includes('80mm'));
  assert.equal(invoiceDefaultHtml.includes('Đã thanh toán:'), false);
  assert.equal(invoiceDefaultHtml.includes('Còn lại:'), false);
  assert.equal(orderHtml.includes('Đã thanh toán:'), false);
  assert.equal(orderHtml.includes('Còn lại:'), false);
  assert.equal(DEFAULT_SHOP_SETTINGS.defaultCatalogSort, 'popular');
  assert.equal(normalizeSortOption('unknown'), 'popular');
  assert.equal(normalizeSortOption('price-asc'), 'price-asc');

  // K80 paper width clamping & proportional scaling (55..90mm)
  assert.equal(clampK80PaperWidthMm(40), 55);
  assert.equal(clampK80PaperWidthMm(58), 58);
  assert.equal(clampK80PaperWidthMm(120), 90);
  const scaled58Settings = normalizeShopSettings({
    invoiceTemplate: {
      paperSize: 'K80',
      paperWidthMm: 58,
      headerText: 'Subtitle thử nghiệm',
    },
  });
  const scaled58Html = buildOrderPrintHtml(sampleOrder, scaled58Settings, 'invoice');
  assert.ok(scaled58Html.includes('size: 58mm auto'));
  assert.ok(scaled58Html.includes('width: 58mm'));
  assert.ok(scaled58Html.includes('Subtitle thử nghiệm'));

  // Vietnamese number in words & tMM/DD helper checks (5/2/2026 = Feb 5 => t02/05)
  assert.equal(formatVndInWords(0), 'Không đồng');
  assert.equal(formatVndInWords(76000), 'Bảy mươi sáu nghìn đồng');
  assert.equal(formatVndInWords(105000), 'Một trăm linh năm nghìn đồng');
  assert.equal(formatOrderDayMonth({ createdAt: '5/2/2026, 08:15' }), 't02/05');

  const customInvoiceSettings = normalizeShopSettings({
    invoiceTemplate: {
      paperSize: 'A4',
      title: 'HÓA ĐƠN TEST',
      showBankQr: false,
      showCustomerAddress: false,
    },
  });
  const invoiceHtml = buildOrderPrintHtml(sampleOrder, customInvoiceSettings, 'invoice');
  assert.ok(invoiceHtml.includes('HÓA ĐƠN TEST'));
  assert.ok(invoiceHtml.includes('210mm'));
  assert.equal(invoiceHtml.includes('CT2.0808 Chung cư BCA'), false);
  assert.equal(invoiceHtml.includes('0912345678'), false);
  assert.ok(invoiceHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt; Chị Lan'));
  assert.equal(invoiceHtml.includes(DEFAULT_SHOP_SETTINGS.bankAccountNumber), false);
});

test('adminExcelLogic generates 2-row sample templates and parses all 5 Excel/CSV domains accurately', () => {
  // 1. All 5 templates must have exactly 2 sample rows
  assert.equal(buildProductSampleRows().length, 2);
  assert.equal(buildCustomerSampleRows().length, 2);
  assert.equal(buildOrderSampleRows().length, 2);
  assert.equal(buildPurchaseOrdersSampleRows().length, 2);
  assert.equal(buildCashbookSampleRows().length, 2);

  const testCategories: CategoryNode[] = [
    { id: 'cat-1', name: 'Bút viết', slug: 'but-viet', parentId: null, sortOrder: 1, isActive: true },
  ];

  // 2. Products round-trip (.xlsx binary + matched SKU vs new SKU)
  const productExportRows = buildProductExportRows(sampleProducts, testCategories);
  const prodWs = XLSX.utils.json_to_sheet(productExportRows);
  const prodWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(prodWb, prodWs, 'HangHoa');
  const prodBuf = XLSX.write(prodWb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const parsedProducts = parseProductsImportWorkbook(
    prodBuf,
    'hang-hoa.xlsx',
    [sampleProducts[0]],
    testCategories,
  );
  assert.equal(parsedProducts.errorMessage, undefined);
  assert.equal(parsedProducts.rows.length, sampleProducts.length);
  assert.equal(parsedProducts.matchedCount, 1);
  assert.equal(parsedProducts.newCount, sampleProducts.length - 1);

  // 3. Customers round-trip (UTF-8 BOM CSV)
  const existingCustomer: CustomerRecord = {
    id: 'cust-1',
    phone: '0916319452',
    fullName: 'Chị Hương',
    defaultAddress: 'CT2.1111',
    area: 'Chung cư BCA',
    customerGroup: 'Khách quen',
    notes: '',
    totalOrders: 2,
    totalSpent: 150000,
    lastOrderAt: '2026-12-01T08:00:00.000Z',
  };
  const customerRows = buildCustomerExportRows([
    existingCustomer,
    { ...existingCustomer, id: 'cust-2', phone: '0988111222', fullName: 'Anh Nam' },
  ]);
  const custWs = XLSX.utils.json_to_sheet(customerRows);
  const custCsv = '\uFEFF' + XLSX.utils.sheet_to_csv(custWs);
  const parsedCustomers = parseCustomersImportWorkbook(
    custCsv,
    'khach-hang.csv',
    [existingCustomer],
  );
  assert.equal(parsedCustomers.errorMessage, undefined);
  assert.equal(parsedCustomers.rows.length, 2);
  assert.equal(parsedCustomers.matchedCount, 1);
  assert.equal(parsedCustomers.newCount, 1);

  // 4. Orders multi-row grouping by orderCode & extraFees
  const sampleOrdersForExport: OrderRecord[] = [
    {
      orderCode: 'DH-1201-01',
      createdAt: '01/12/2026, 09:00',
      customerName: 'Chị Hương',
      phone: '0916319452',
      address: 'CT2.1111',
      note: 'Giao tối',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [
        {
          productId: sampleProducts[0].id,
          sku: sampleProducts[0].sku,
          name: sampleProducts[0].name,
          categoryLabel: 'Bút viết',
          unit: sampleProducts[0].unit,
          variant: 'Mực xanh',
          unitPrice: sampleProducts[0].price,
          quantity: 2,
          image: '',
        },
        {
          productId: sampleProducts[1].id,
          sku: sampleProducts[1].sku,
          name: sampleProducts[1].name,
          categoryLabel: 'Tập vở',
          unit: sampleProducts[1].unit,
          variant: 'Tiêu chuẩn',
          unitPrice: sampleProducts[1].price,
          quantity: 3,
          image: '',
        },
      ],
      subtotal: sampleProducts[0].price * 2 + sampleProducts[1].price * 3,
      discountAmount: 2000,
      extraFees: [{ label: 'Giao hàng', amount: 15000 }],
      extraFeeTotal: 15000,
      shippingFee: 0,
      total: sampleProducts[0].price * 2 + sampleProducts[1].price * 3 - 2000 + 15000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: false,
    },
  ];
  const orderExportRows = buildOrderExportRows(sampleOrdersForExport);
  assert.equal(orderExportRows.length, 2);
  const orderWs = XLSX.utils.json_to_sheet(orderExportRows);
  const orderWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(orderWb, orderWs, 'DonHang');
  const orderBuf = XLSX.write(orderWb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const parsedOrders = parseOrdersImportWorkbook(
    orderBuf,
    'don-hang.xlsx',
    sampleProducts,
    [],
  );
  assert.equal(parsedOrders.errorMessage, undefined);
  assert.equal(parsedOrders.rows.length, 1);
  assert.equal(parsedOrders.rows[0].items.length, 2);
  assert.equal(parsedOrders.rows[0].extraFeeTotal, 15000);
  assert.equal(parsedOrders.rows[0].discountAmount, 2000);
  assert.equal(parsedOrders.rows[0].total, sampleOrdersForExport[0].total);

  // 5. Purchase Orders round-trip
  const supplierList: SupplierRecord[] = [
    {
      id: 'sup-1',
      name: 'Tổng kho Hồng Hà',
      shortName: 'HH',
      phone: '0911222333',
      address: 'Hà Nội',
      notes: '',
    },
  ];
  const poRecord: PurchaseOrderRecord = {
    id: 'po-1',
    poCode: 'NH-1201-HH',
    supplierId: 'sup-1',
    supplierName: 'Tổng kho Hồng Hà',
    note: 'Đơn nhập đầu tháng',
    extraFees: [{ label: 'Vận chuyển', amount: 20000 }],
    extraFeeTotal: 20000,
    totalAmount: 120000,
    paidAmount: 100000,
    itemCount: 1,
    importedAt: '01/12/2026',
    createdByEmail: 'admin@shop.vn',
    items: [
      {
        productId: sampleProducts[0].id,
        sku: sampleProducts[0].sku,
        productName: sampleProducts[0].name,
        unitLabel: sampleProducts[0].unit,
        conversionFactor: 1,
        quantity: 20,
        unitCost: 5000,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 5000,
        sellingPrice: sampleProducts[0].price,
        lineTotal: 100000,
      },
    ],
  };
  const poRows = buildPurchaseOrdersExportRows([poRecord]);
  const poWs = XLSX.utils.json_to_sheet(poRows);
  const poWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(poWb, poWs, 'PhieuNhap');
  const poBuf = XLSX.write(poWb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const parsedPos = parsePurchaseOrdersImportWorkbook(
    poBuf,
    'nhap-hang.xlsx',
    sampleProducts,
    supplierList,
    [],
  );
  assert.equal(parsedPos.errorMessage, undefined);
  assert.equal(parsedPos.rows.length, 1);
  assert.equal(parsedPos.rows[0].poCode, 'NH-1201-HH');
  assert.equal(parsedPos.rows[0].supplierId, 'sup-1');
  assert.equal(
    calculatePurchaseSummary(
      parsedPos.rows[0].items,
      parsedPos.rows[0].extraFees,
    ).totalAmount,
    120000,
  );
  assert.equal(parsedPos.rows[0].paidAmount, 100000);

  // 6. Cashbook round-trip
  const voucherRecord: CashVoucherRecord = {
    id: 'cv-1',
    voucherCode: 'PT-1201-01',
    voucherType: 'receipt',
    category: 'customer_debt',
    amount: 55000,
    paymentMethod: 'transfer',
    counterpartyName: 'Chị Hương',
    customerId: 'cust-1',
    relatedCode: 'DH-1201-01',
    voucherDate: '01/12/2026, 10:00',
    note: 'Thu công nợ',
    createdByEmail: 'admin@shop.vn',
  };
  const cbRows = buildCashbookExportRows([voucherRecord]);
  const cbWs = XLSX.utils.json_to_sheet(cbRows);
  const cbWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(cbWb, cbWs, 'ThuChi');
  const cbBuf = XLSX.write(cbWb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const parsedCashbook = parseCashbookImportWorkbook(cbBuf, 'thu-chi.xlsx', {
    customers: [existingCustomer],
    suppliers: supplierList,
    orders: sampleOrdersForExport,
    purchaseOrders: [poRecord],
    existingVouchers: [],
  });
  assert.equal(parsedCashbook.errorMessage, undefined);
  assert.equal(parsedCashbook.rows.length, 1);
  assert.equal(parsedCashbook.rows[0].voucherType, 'receipt');
  assert.equal(parsedCashbook.rows[0].category, 'customer_debt');
  assert.equal(parsedCashbook.rows[0].customerId, 'cust-1');
  assert.equal(parsedCashbook.rows[0].amount, 55000);
});

test('VAT percent parsing, category inheritance, Supabase mapping, and tax-inclusive selling price preservation', () => {
  assert.deepEqual(parseNullableVatPercent(''), { value: null, isValid: true });
  assert.deepEqual(parseNullableVatPercent(null), { value: null, isValid: true });
  assert.deepEqual(parseNullableVatPercent('8'), { value: 8, isValid: true });
  assert.deepEqual(parseNullableVatPercent('10.5%'), { value: 10.5, isValid: true });
  assert.deepEqual(parseNullableVatPercent('0'), { value: 0, isValid: true });
  assert.equal(parseNullableVatPercent('-1').isValid, false);
  assert.equal(parseNullableVatPercent('101').isValid, false);
  assert.equal(parseNullableVatPercent('abc').isValid, false);

  const catWithVat = mapSupabaseRowToCategory(
    {
      id: 'cat-vat-8',
      name: 'Vở học sinh',
      slug: 'vo-hoc-sinh',
      parent_id: null,
      sort_order: 1,
      is_active: true,
      vat_percent: 8,
    },
    0,
  );
  assert.equal(catWithVat.vatPercent, 8);

  // Inherited from category, selling price stays exact (no VAT added on top)
  const productInherited = mapSupabaseRowToProduct(
    {
      id: 'prod-vat-inh',
      category_id: 'cat-vat-8',
      sku: 'VO-VAT-1',
      name: 'Vở 96 trang',
      selling_price: 12000,
      stock_quantity: 10,
      unit: 'Quyển',
      vat_percent: null,
      category_vat_percent: 8,
    },
    0,
  );
  assert.equal(productInherited.price, 12000);
  assert.equal(productInherited.vatPercent, null);
  assert.equal(productInherited.categoryVatPercent, 8);
  assert.deepEqual(
    resolveProductVatPercent(productInherited, [catWithVat]),
    { vatPercent: 8, source: 'category' },
  );

  // Product-specific VAT overrides category VAT, selling price still untouched
  const productOverride = mapSupabaseRowToProduct(
    {
      id: 'prod-vat-own',
      category_id: 'cat-vat-8',
      sku: 'VO-VAT-2',
      name: 'Vở cao cấp',
      selling_price: 25000,
      stock_quantity: 5,
      unit: 'Quyển',
      vat_percent: 10,
      category_vat_percent: 8,
    },
    1,
  );
  assert.equal(productOverride.price, 25000);
  assert.deepEqual(
    resolveProductVatPercent(productOverride, [catWithVat]),
    { vatPercent: 10, source: 'product' },
  );

  // Excel round-trip preserves vatPercent without changing price
  const prodRows = buildProductExportRows([productOverride, productInherited], [catWithVat]);
  assert.equal(prodRows[0]['Thuế VAT (%)'], 10);
  assert.equal(prodRows[1]['Thuế VAT (%)'], '');
  const ws = XLSX.utils.json_to_sheet(prodRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'HangHoa');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const imported = parseProductsImportWorkbook(
    buf,
    'vat-products.xlsx',
    [productOverride, productInherited],
    [catWithVat],
  );
  assert.equal(imported.errorMessage, undefined);
  assert.equal(imported.rows[0].vatPercent, 10);
  assert.equal(imported.rows[0].sellingPrice, 25000);
  assert.equal(imported.rows[1].vatPercent, null);
  assert.equal(imported.rows[1].sellingPrice, 12000);
});

test('buildBulkProductUpdatePayload validates and builds category, VAT %, homepage visibility, base unit, and stock bounds', () => {
  const validBulk = buildBulkProductUpdatePayload({
    productIds: ['p-1', 'p-2', 'p-1'],
    categoryMode: 'set',
    categoryId: 'cat-new',
    vatMode: 'set',
    vatValue: '8',
    activeMode: 'hide',
    baseUnitMode: 'set',
    baseUnitValue: 'Hộp',
    minStockMode: 'set',
    minStockValue: '5',
    maxStockMode: 'clear',
    maxStockValue: '',
  });
  assert.equal(validBulk.errorMessage, undefined);
  assert.deepEqual(validBulk.productIds, ['p-1', 'p-2']);
  assert.equal(validBulk.categoryId, 'cat-new');
  assert.equal(validBulk.vatPercent, 8);
  assert.equal(validBulk.isActive, false);
  assert.equal(validBulk.baseUnit, 'Hộp');
  assert.equal(validBulk.minStock, 5);
  assert.equal(validBulk.maxStock, null);

  const clearCategoryAndVat = buildBulkProductUpdatePayload({
    productIds: ['p-1'],
    categoryMode: 'clear',
    vatMode: 'clear',
    activeMode: 'show',
    minStockMode: 'keep',
    minStockValue: '',
    maxStockMode: 'keep',
    maxStockValue: '',
  });
  assert.equal(clearCategoryAndVat.errorMessage, undefined);
  assert.equal(clearCategoryAndVat.categoryId, null);
  assert.equal(clearCategoryAndVat.vatPercent, null);
  assert.equal(clearCategoryAndVat.isActive, true);

  assert.ok(
    buildBulkProductUpdatePayload({
      productIds: ['p-1'],
      categoryMode: 'set',
      categoryId: '',
      activeMode: 'keep',
      minStockMode: 'keep',
      minStockValue: '',
      maxStockMode: 'keep',
      maxStockValue: '',
    }).errorMessage,
  );

  assert.ok(
    buildBulkProductUpdatePayload({
      productIds: ['p-1'],
      vatMode: 'set',
      vatValue: '120',
      activeMode: 'keep',
      minStockMode: 'keep',
      minStockValue: '',
      maxStockMode: 'keep',
      maxStockValue: '',
    }).errorMessage,
  );

  assert.ok(
    buildBulkProductUpdatePayload({
      productIds: ['p-1'],
      baseUnitMode: 'set',
      baseUnitValue: '   ',
      activeMode: 'keep',
      minStockMode: 'keep',
      minStockValue: '',
      maxStockMode: 'keep',
      maxStockValue: '',
    }).errorMessage,
  );

  assert.ok(
    buildBulkProductUpdatePayload({
      productIds: ['p-1'],
      activeMode: 'keep',
      minStockMode: 'keep',
      minStockValue: '',
      maxStockMode: 'keep',
      maxStockValue: '',
    }).errorMessage,
  );
});

test('buildBulkCategoryUpdatePayload validates and builds VAT % and storefront visibility for selected categories', () => {
  const validCatBulk = buildBulkCategoryUpdatePayload({
    categoryIds: ['cat-1', 'cat-2', 'cat-1'],
    vatMode: 'set',
    vatValue: '8.5',
    activeMode: 'hide',
  });
  assert.equal(validCatBulk.errorMessage, undefined);
  assert.deepEqual(validCatBulk.categoryIds, ['cat-1', 'cat-2']);
  assert.equal(validCatBulk.vatPercent, 8.5);
  assert.equal(validCatBulk.isActive, false);

  const clearCatVat = buildBulkCategoryUpdatePayload({
    categoryIds: ['cat-1'],
    vatMode: 'clear',
    activeMode: 'show',
  });
  assert.equal(clearCatVat.errorMessage, undefined);
  assert.equal(clearCatVat.vatPercent, null);
  assert.equal(clearCatVat.isActive, true);

  assert.ok(
    buildBulkCategoryUpdatePayload({
      categoryIds: [],
      vatMode: 'set',
      vatValue: '10',
      activeMode: 'keep',
    }).errorMessage,
  );

  assert.ok(
    buildBulkCategoryUpdatePayload({
      categoryIds: ['cat-1'],
      vatMode: 'set',
      vatValue: '150',
      activeMode: 'keep',
    }).errorMessage,
  );

  assert.ok(
    buildBulkCategoryUpdatePayload({
      categoryIds: ['cat-1'],
      vatMode: 'set',
      vatValue: '',
      activeMode: 'keep',
    }).errorMessage,
  );

  assert.ok(
    buildBulkCategoryUpdatePayload({
      categoryIds: ['cat-1'],
      vatMode: 'keep',
      activeMode: 'keep',
    }).errorMessage,
  );
});

test('combined popular sorting, featured products/categories, 90d sales, and bulk featured payloads work properly', () => {
  assert.equal(DEFAULT_SORT_OPTION, 'popular');

  const categories: CategoryNode[] = [
    {
      id: 'cat-featured',
      name: 'Bút viết',
      slug: 'but-viet',
      parentId: null,
      sortOrder: 1,
      isActive: true,
      isFeatured: true,
    },
    {
      id: 'cat-regular',
      name: 'Tạp hóa',
      slug: 'tap-hoa',
      parentId: null,
      sortOrder: 2,
      isActive: true,
      isFeatured: false,
    },
  ];

  const mappedCat = mapSupabaseRowToCategory(
    {
      id: 'cat-featured',
      name: 'Bút viết',
      slug: 'but-viet',
      is_active: true,
      is_featured: true,
    },
    0,
  );
  assert.equal(mappedCat.isFeatured, true);

  const mappedProd = mapSupabaseRowToProduct(
    {
      id: 'prod-1',
      category_id: 'cat-featured',
      sku: 'BUT-01',
      name: 'Bút bi Thiên Long',
      selling_price: 5000,
      stock_quantity: 20,
      is_featured: true,
      category_is_featured: true,
      sales_count_90d: 45,
    },
    0,
  );
  assert.equal(mappedProd.isFeatured, true);
  assert.equal(mappedProd.categoryIsFeatured, true);
  assert.equal(mappedProd.salesCount90d, 45);

  const baseProd: Product = {
    id: 'b',
    sku: 'S',
    name: 'Item',
    category: 'Tạp hóa',
    categoryId: 'cat-regular',
    categoryLabel: 'Tạp hóa',
    price: 10000,
    unit: 'Cái',
    stock: 10,
    image: 'https://example.com/a.jpg',
    description: '',
    variants: ['Tiêu chuẩn'],
    popularRank: 10,
    isFeatured: false,
    salesCount90d: 0,
  };

  const outOfStockFeatured: Product = {
    ...baseProd,
    id: 'oos-featured',
    name: 'Hết hàng nhưng nổi bật',
    stock: 0,
    isFeatured: true,
    salesCount90d: 500,
  };
  const regularHighSales: Product = {
    ...baseProd,
    id: 'reg-high',
    name: 'Thường bán chạy 90 ngày',
    salesCount90d: 120,
  };
  const regularLowSales: Product = {
    ...baseProd,
    id: 'reg-low',
    name: 'Thường bán ít',
    salesCount90d: 3,
  };
  const catFeaturedProd: Product = {
    ...baseProd,
    id: 'cat-feat',
    name: 'Thuộc nhóm nổi bật',
    category: 'Bút viết',
    categoryId: 'cat-featured',
    categoryLabel: 'Bút viết',
    salesCount90d: 10,
  };
  const prodFeaturedLowSales: Product = {
    ...baseProd,
    id: 'prod-feat',
    name: 'Sản phẩm nổi bật',
    isFeatured: true,
    salesCount90d: 5,
  };

  const sorted = filterAndSortProducts(
    [
      outOfStockFeatured,
      regularLowSales,
      regularHighSales,
      catFeaturedProd,
      prodFeaturedLowSales,
    ],
    {
      category: 'all',
      query: '',
      sortBy: 'popular',
      inStockOnly: false,
      categoryTree: categories,
    },
  );

  // In-stock featured product > in-stock featured category > high 90d sales > low 90d sales > out-of-stock featured
  assert.deepEqual(
    sorted.map((p) => p.id),
    ['prod-feat', 'cat-feat', 'reg-high', 'reg-low', 'oos-featured'],
  );
  assert.ok(
    compareProductsByPopularCombined(prodFeaturedLowSales, outOfStockFeatured, categories) < 0,
  );
  assert.equal(isProductFeatured(catFeaturedProd, categories), true);
  assert.equal(isProductFeatured(regularHighSales, categories), false);

  const featuredOnly = filterAndSortProducts(
    [outOfStockFeatured, regularHighSales, catFeaturedProd, prodFeaturedLowSales],
    {
      category: FEATURED_CATEGORY_FILTER,
      query: '',
      sortBy: 'popular',
      inStockOnly: false,
      categoryTree: categories,
    },
  );
  assert.deepEqual(
    featuredOnly.map((p) => p.id),
    ['prod-feat', 'cat-feat', 'oos-featured'],
  );

  const prodBulk = buildBulkProductUpdatePayload({
    productIds: ['p-1'],
    activeMode: 'keep',
    featuredMode: 'featured',
    minStockMode: 'keep',
    minStockValue: '',
    maxStockMode: 'keep',
    maxStockValue: '',
  });
  assert.equal(prodBulk.errorMessage, undefined);
  assert.equal(prodBulk.isFeatured, true);

  const catBulk = buildBulkCategoryUpdatePayload({
    categoryIds: ['cat-1'],
    vatMode: 'keep',
    activeMode: 'keep',
    featuredMode: 'unfeatured',
  });
  assert.equal(catBulk.errorMessage, undefined);
  assert.equal(catBulk.isFeatured, false);
});

test('POS customer combobox matching, address history merging, transfer QR defaults, and print confirmed-unpaid order', () => {
  const freshTab = createNewPosTab(1);
  assert.equal(freshTab.customerName, '');
  assert.equal(freshTab.address, '');
  assert.equal(freshTab.deliveryMethod, 'delivery');
  assert.equal(freshTab.paymentMethod, 'transfer');

  // Legacy walk-in draft normalizes cleanly
  const upgraded = normalizePosDraftTab(
    {
      customerName: 'Khách lẻ',
      address: 'Tại quầy',
      deliveryMethod: 'pickup',
      paymentMethod: 'cod',
    },
    0,
  );
  assert.equal(upgraded.customerName, '');
  assert.equal(upgraded.address, '');
  assert.equal(upgraded.deliveryMethod, 'delivery');
  assert.equal(upgraded.paymentMethod, 'cod');

  // Multi-address splitting and merging deduplicates & appends `[old]; [new]`
  assert.deepEqual(
    splitCustomerAddresses('CT2.1111; Tại quầy; P902 CT1; ct2.1111'),
    ['CT2.1111', 'P902 CT1'],
  );
  assert.equal(
    mergeCustomerAddresses('CT2.1111', 'P902 CT1'),
    'CT2.1111; P902 CT1',
  );
  assert.equal(
    mergeCustomerAddresses('CT2.1111; P902 CT1', 'ct2.1111'),
    'CT2.1111; P902 CT1',
  );

  // Customer ranking prioritizes exact/prefix/totalOrders
  const customerList: CustomerRecord[] = [
    {
      id: 'c1',
      fullName: 'Nguyễn Minh An',
      phone: '0901111222',
      defaultAddress: 'CT1',
      notes: '',
      totalOrders: 1,
      totalSpent: 50000,
      lastOrderAt: '',
    },
    {
      id: 'c2',
      fullName: 'An',
      phone: '0903333444',
      defaultAddress: 'CT2; CT3',
      notes: '',
      totalOrders: 2,
      totalSpent: 100000,
      lastOrderAt: '',
    },
    {
      id: 'c3',
      fullName: 'An Bình',
      phone: '0905555666',
      defaultAddress: 'An Bình City',
      notes: '',
      totalOrders: 8,
      totalSpent: 500000,
      lastOrderAt: '',
    },
  ];
  const rankedAn = rankCustomerMatchesForQuery(customerList, 'An', 8);
  assert.deepEqual(
    rankedAn.map((c) => c.id),
    ['c2', 'c3', 'c1'],
  );

  // Build confirmed-unpaid order on print vs completed on finalize
  const populatedTab = {
    ...freshTab,
    customerId: 'c2',
    customerName: 'An',
    phone: '',
    address: 'An',
    items: [
      {
        productId: 'p1',
        sku: 'SKU-1',
        name: 'Vở ô ly',
        categoryLabel: 'Sách vở',
        unit: 'Quyển',
        variant: 'Tiêu chuẩn',
        unitPrice: 10000,
        quantity: 2,
        image: '',
      },
    ],
  };

  assert.deepEqual(
    validateCheckoutForm(
      {
        customerName: populatedTab.customerName,
        phone: populatedTab.phone,
        address: populatedTab.address,
        note: populatedTab.note,
        deliveryMethod: populatedTab.deliveryMethod,
        paymentMethod: populatedTab.paymentMethod,
      },
      { allowEmptyPhone: true, minAddressLength: 0 },
    ),
    {},
  );

  const printedDebtOrder = buildOrderRecordFromPosTab(populatedTab, {
    markConfirmedAndPaid: false,
    markConfirmedUnpaid: true,
  });
  assert.equal(printedDebtOrder.status, 'confirmed');
  assert.equal(printedDebtOrder.isConfirmed, true);
  assert.equal(printedDebtOrder.isDelivered, false);
  assert.equal(printedDebtOrder.isPaid, false);
  assert.equal(printedDebtOrder.paidAmount, 0);
  assert.equal(printedDebtOrder.customerId, 'c2');
  assert.equal(printedDebtOrder.deliveryMethod, 'delivery');

  const completedOrder = buildOrderRecordFromPosTab(populatedTab, {
    markConfirmedAndPaid: true,
  });
  assert.equal(completedOrder.status, 'completed');
  assert.equal(completedOrder.isConfirmed, true);
  assert.equal(completedOrder.isDelivered, true);
  assert.equal(completedOrder.isPaid, true);
  assert.equal(completedOrder.paidAmount, 20000);
});

test('searchAndRankProducts, filterAndSortProducts, and searchPosProducts support Phương án 2 Vietnamese multi-word, diacritic priority, and typo fallback', () => {
  const baseProd: Product = {
    id: 'sp-1',
    sku: 'GOT-LON-01',
    name: 'Gọt bút chì hình lợn con',
    category: 'Đồ dùng học sinh',
    categoryLabel: 'Đồ dùng học sinh',
    unit: 'Cái',
    price: 15000,
    stock: 20,
    orderedQuantity: 0,
    description: '',
    variants: ['Tiêu chuẩn'],
    image: '',
    popularRank: 10,
    salesCount90d: 1,
  };

  const catalog: Product[] = [
    {
      ...baseProd,
      id: 'got-lon-to',
      sku: 'GOT-LON-02',
      name: 'Gọt bút chì lớn',
      salesCount90d: 99,
      popularRank: 1,
    },
    baseProd,
    {
      ...baseProd,
      id: 'but-chi',
      sku: 'BC-2B',
      name: 'Bút chì gỗ 2B Thiên Long',
      salesCount90d: 50,
    },
  ];

  // 1. Non-contiguous query with Vietnamese diacritics: "gọt lợn" matches "Gọt bút chì hình lợn con" first
  const exactDiacriticHits = searchAndRankProducts(catalog, 'gọt lợn');
  assert.equal(exactDiacriticHits[0]?.id, 'sp-1');

  // Homepage filterAndSortProducts also prioritizes exact-diacritic match over higher-sales unaccented match
  const homepageHits = filterAndSortProducts(catalog, {
    category: 'all',
    query: 'gọt lợn',
    sortBy: 'popular',
    inStockOnly: false,
  });
  assert.equal(homepageHits[0]?.id, 'sp-1');

  // POS searchPosProducts finds "Gọt bút chì hình lợn con" first
  const posHits = searchPosProducts(catalog, 'gọt lợn');
  assert.equal(posHits[0]?.id, 'sp-1');

  // 2. Unaccented multi-word query still finds it
  const unaccentedHits = searchAndRankProducts(catalog, 'got lon');
  assert.equal(
    unaccentedHits.some((p) => p.id === 'sp-1'),
    true,
  );

  // 3. Fuzzy typo fallback (1-2 chars mistyped/transposed) kicks in when direct match is empty
  const typoToneHits = searchAndRankProducts(catalog, 'gọt lựn');
  assert.equal(typoToneHits[0]?.id, 'sp-1');

  const transposeHits = searchAndRankProducts(catalog, 'gto lợn');
  assert.equal(transposeHits[0]?.id, 'sp-1');

  const typoPencilHits = searchPosProducts(catalog, 'bút chf');
  assert.equal(
    typoPencilHits.some((p) => p.id === 'but-chi'),
    true,
  );

  // 4. Unrelated gibberish returns empty
  assert.deepEqual(searchAndRankProducts(catalog, 'zzzzqqqq'), []);
});

test('1A/2A/3B/4A: payment method normalization, paid_cash/paid_transfer filters, POS status toggles, actor emails, and stock movements', () => {
  // 1. Payment method helpers (1A)
  assert.equal(normalizePaymentMethod('cash'), 'cash');
  assert.equal(normalizePaymentMethod('cod'), 'cod');
  assert.equal(normalizePaymentMethod('transfer'), 'transfer');
  assert.equal(normalizePaymentMethod(''), 'transfer');
  assert.equal(normalizePaymentMethod(undefined), 'transfer');

  assert.equal(isCashPaymentMethod('cash'), true);
  assert.equal(isCashPaymentMethod('cod'), true);
  assert.equal(isCashPaymentMethod('transfer'), false);

  assert.equal(getPaymentMethodLabel('cash'), 'Tiền mặt');
  assert.equal(getPaymentMethodLabel('cod'), 'Tiền mặt (COD)');
  assert.equal(getPaymentMethodLabel('transfer'), 'Chuyển khoản QR');

  // 2. Order filtering by paid_cash vs paid_transfer vs unpaid (2A)
  const sampleOrders: OrderRecord[] = [
    {
      id: 'ord-cash',
      orderCode: 'DH-CASH',
      createdAt: '2026-12-03T08:00:00Z',
      customerName: 'Khách Tiền Mặt',
      phone: '0901',
      address: 'CT1',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'cash',
      items: [],
      subtotal: 100000,
      shippingFee: 0,
      paidAmount: 100000,
      total: 100000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: true,
    },
    {
      id: 'ord-cod',
      orderCode: 'DH-COD',
      createdAt: '2026-12-03T08:10:00Z',
      customerName: 'Khách COD cũ',
      phone: '0902',
      address: 'CT1',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'cod',
      items: [],
      subtotal: 150000,
      shippingFee: 0,
      paidAmount: 150000,
      total: 150000,
      status: 'completed',
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
    },
    {
      id: 'ord-transfer',
      orderCode: 'DH-CK',
      createdAt: '2026-12-03T08:20:00Z',
      customerName: 'Khách Chuyển Khoản',
      phone: '0903',
      address: 'CT2',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 200000,
      shippingFee: 0,
      paidAmount: 200000,
      total: 200000,
      status: 'completed',
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
    },
    {
      id: 'ord-unpaid-cash',
      orderCode: 'DH-NO',
      createdAt: '2026-12-03T08:30:00Z',
      customerName: 'Khách Chưa Trả',
      phone: '0904',
      address: 'CT3',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'cash',
      items: [],
      subtotal: 50000,
      shippingFee: 0,
      paidAmount: 0,
      total: 50000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: false,
    },
  ];

  const paidCash = filterOrders(sampleOrders, {
    query: '',
    confirmFilter: 'all',
    payFilter: 'paid_cash',
  });
  assert.deepEqual(
    paidCash.map((o) => o.id),
    ['ord-cod', 'ord-cash'],
  );

  const paidTransfer = filterOrders(sampleOrders, {
    query: '',
    confirmFilter: 'all',
    payFilter: 'paid_transfer',
  });
  assert.deepEqual(
    paidTransfer.map((o) => o.id),
    ['ord-transfer'],
  );

  const unpaid = filterOrders(sampleOrders, {
    query: '',
    confirmFilter: 'all',
    payFilter: 'unpaid',
  });
  assert.deepEqual(
    unpaid.map((o) => o.id),
    ['ord-unpaid-cash'],
  );

  const bulkCash = filterOrdersForBulk(sampleOrders, {
    query: '',
    status: 'all',
    paymentState: 'paid_cash',
    fromDate: '',
    toDate: '',
  });
  assert.deepEqual(
    bulkCash.map((o) => o.id),
    ['ord-cash', 'ord-cod'],
  );

  const bulkTransfer = filterOrdersForBulk(sampleOrders, {
    query: '',
    status: 'all',
    paymentState: 'paid_transfer',
    fromDate: '',
    toDate: '',
  });
  assert.deepEqual(
    bulkTransfer.map((o) => o.id),
    ['ord-transfer'],
  );

  // 3. buildOrderRecordFromPosTab preserves toggled isPaid & isDelivered (2A)
  const baseTab = createNewPosTab(1);
  const toggledCashTab = {
    ...baseTab,
    customerId: 'c1',
    customerName: 'Chị Mai',
    phone: '0988777666',
    address: 'CT1',
    paymentMethod: 'cash' as const,
    isPaid: true,
    isDelivered: true,
    items: [
      {
        productId: 'p1',
        sku: 'VPP-001',
        name: 'Vở ô ly',
        categoryLabel: 'Vở',
        unit: 'Quyển',
        variant: 'Tiêu chuẩn',
        unitPrice: 12000,
        quantity: 3,
        image: '',
      },
    ],
  };

  const printedPreserved = buildOrderRecordFromPosTab(toggledCashTab, {
    markConfirmedAndPaid: false,
    markConfirmedUnpaid: true,
  });
  assert.equal(printedPreserved.paymentMethod, 'cash');
  assert.equal(printedPreserved.isConfirmed, true);
  assert.equal(printedPreserved.isPaid, true);
  assert.equal(printedPreserved.isDelivered, true);
  assert.equal(printedPreserved.paidAmount, 36000);
  assert.equal(printedPreserved.status, 'completed');

  const draftPreserved = buildOrderRecordFromPosTab(
    { ...toggledCashTab, paymentMethod: 'transfer', isPaid: true, isDelivered: false },
    { markConfirmedAndPaid: false },
  );
  assert.equal(draftPreserved.paymentMethod, 'transfer');
  assert.equal(draftPreserved.isPaid, true);
  assert.equal(draftPreserved.isDelivered, false);
  assert.equal(draftPreserved.paidAmount, 36000);

  // 4. mapSupabaseOrderRow maps actor emails & normalizes paymentMethod (1A)
  const mappedOrder = mapSupabaseOrderRow({
    id: 'row-1',
    order_code: 'DH-1203-01',
    created_at: '2026-12-03T09:00:00Z',
    customer_name: 'Anh Hùng',
    phone: '0912345678',
    address: 'CT2',
    delivery_method: 'delivery',
    payment_method: 'cash',
    items: [],
    subtotal: 50000,
    shipping_fee: 0,
    total_amount: 50000,
    paid_amount: 50000,
    status: 'completed',
    is_confirmed: true,
    is_delivered: true,
    is_paid: true,
    confirmed_by_email: 'confirm@shop.vn',
    delivered_by_email: 'ship@shop.vn',
    paid_by_email: 'cashier@shop.vn',
  });
  assert.equal(mappedOrder.paymentMethod, 'cash');
  assert.equal(mappedOrder.confirmedByEmail, 'confirm@shop.vn');
  assert.equal(mappedOrder.deliveredByEmail, 'ship@shop.vn');
  assert.equal(mappedOrder.paidByEmail, 'cashier@shop.vn');

  // 5. mapStockMovementRow maps ledger rows and handles unknown type fallback (4A)
  const purchaseIn = mapStockMovementRow({
    id: 'mv-1',
    product_id: 'p1',
    movement_type: 'purchase_in',
    quantity_delta: 24,
    stock_before: 10,
    stock_after: 34,
    reference_type: 'purchase_order',
    reference_id: 'po-1',
    reference_code: 'NH-1203-01',
    actor_email: 'admin@shop.vn',
    note: 'Nhập lô mới',
    created_at: '2026-12-03T07:30:00Z',
  });
  assert.equal(purchaseIn.movementType, 'purchase_in');
  assert.equal(purchaseIn.quantityDelta, 24);
  assert.equal(purchaseIn.stockBefore, 10);
  assert.equal(purchaseIn.stockAfter, 34);
  assert.equal(purchaseIn.referenceCode, 'NH-1203-01');
  assert.equal(purchaseIn.actorEmail, 'admin@shop.vn');
  assert.equal(purchaseIn.note, 'Nhập lô mới');

  const unknownFallback = mapStockMovementRow({
    id: 'mv-2',
    product_id: 'p1',
    movement_type: 'unexpected_type',
    quantity_delta: '-2',
    stock_before: '34',
    stock_after: '32',
    created_at: '2026-12-03T08:00:00Z',
  });
  assert.equal(unknownFallback.movementType, 'manual_adjust');
  assert.equal(unknownFallback.quantityDelta, -2);
  assert.equal(unknownFallback.stockBefore, 34);
  assert.equal(unknownFallback.stockAfter, 32);
});

test('deriveOrderLifecycleStatus, POS 4-group category filters, and getIncompletePosOrders behave accurately', () => {
  // 1. Strict 3-condition order completion rule
  assert.equal(
    deriveOrderLifecycleStatus({
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
      currentStatus: 'confirmed',
    }),
    'completed',
  );
  assert.equal(
    deriveOrderLifecycleStatus({
      isConfirmed: true,
      isDelivered: true,
      isPaid: false,
      currentStatus: 'completed',
    }),
    'confirmed',
  );
  assert.equal(
    deriveOrderLifecycleStatus({
      isConfirmed: true,
      isDelivered: false,
      isPaid: true,
      currentStatus: 'completed',
    }),
    'confirmed',
  );
  assert.equal(
    deriveOrderLifecycleStatus({
      isConfirmed: false,
      isDelivered: true,
      isPaid: true,
      currentStatus: 'completed',
    }),
    'pending',
  );
  assert.equal(
    deriveOrderLifecycleStatus({
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
      currentStatus: 'cancelled',
    }),
    'cancelled',
  );

  // buildOrderRecordFromPosTab only emits completed when confirmed + delivered + paid
  const draftTab = createNewPosTab(1);
  draftTab.customerName = 'Anh Tuấn';
  draftTab.items = [
    {
      productId: 'p1',
      sku: 'VPP-01',
      name: 'Bút bi xanh',
      categoryLabel: 'Bút viết',
      unit: 'Cây',
      variant: 'Tiêu chuẩn',
      unitPrice: 5000,
      quantity: 4,
      image: '',
    },
  ];
  const deliveredUnpaid = buildOrderRecordFromPosTab(
    { ...draftTab, isConfirmed: true, isDelivered: true, isPaid: false },
    { markConfirmedAndPaid: false },
  );
  assert.equal(deliveredUnpaid.status, 'confirmed');
  assert.equal(isOrderCompleted(deliveredUnpaid), false);

  const allThreeDone = buildOrderRecordFromPosTab(draftTab, {
    markConfirmedAndPaid: true,
  });
  assert.equal(allThreeDone.status, 'completed');
  assert.equal(isOrderCompleted(allThreeDone), true);

  // 2. POS 4 main category groups & hierarchical subcategory filter
  const categoryTree: CategoryNode[] = [
    { id: 'c1', name: 'Bút viết', slug: 'but-viet', parentId: null, sortOrder: 1, isActive: true },
    { id: 'c1a', name: 'Bút bi', slug: 'but-bi', parentId: 'c1', sortOrder: 1, isActive: true },
    { id: 'c1b', name: 'Bút chì', slug: 'but-chi', parentId: 'c1', sortOrder: 2, isActive: true },
    { id: 'c2', name: 'Giấy & Vở', slug: 'giay-vo', parentId: null, sortOrder: 2, isActive: true },
    { id: 'c3', name: 'File hồ sơ', slug: 'file-ho-so', parentId: null, sortOrder: 3, isActive: true },
    { id: 'c4', name: 'Dụng cụ văn phòng', slug: 'dung-cu-vp', parentId: null, sortOrder: 4, isActive: true },
    { id: 'c5', name: 'Quà tặng', slug: 'qua-tang', parentId: null, sortOrder: 5, isActive: true },
  ];
  const catProducts: Product[] = [
    { ...sampleProducts[0], id: 'p-bi', categoryId: 'c1a', category: 'Bút bi', categoryLabel: 'Bút bi', name: 'Bút bi TL-027' },
    { ...sampleProducts[1], id: 'p-chi', categoryId: 'c1b', category: 'Bút chì', categoryLabel: 'Bút chì', name: 'Bút chì 2B' },
    { ...sampleProducts[2], id: 'p-giay', categoryId: 'c2', category: 'Giấy & Vở', categoryLabel: 'Giấy & Vở', name: 'Giấy A4 Double A' },
  ];
  const groupsState = buildPosMainCategoryGroups(catProducts, categoryTree, 4);
  assert.deepEqual(
    groupsState.primaryGroups.map((g) => g.name),
    ['Bút viết', 'Giấy & Vở', 'File hồ sơ', 'Dụng cụ văn phòng'],
  );
  assert.deepEqual(
    groupsState.primaryGroups[0].children.map((c) => c.name),
    ['Bút bi', 'Bút chì'],
  );
  assert.equal(groupsState.overflowGroups.length, 1);
  assert.equal(groupsState.overflowGroups[0].name, 'Quà tặng');

  const parentFiltered = filterPosProductsByCategoryAndQuery(
    catProducts,
    'Bút viết',
    categoryTree,
    '',
  );
  assert.deepEqual(
    parentFiltered.map((p) => p.id).sort(),
    ['p-bi', 'p-chi'],
  );
  const childFiltered = filterPosProductsByCategoryAndQuery(
    catProducts,
    'Bút chì',
    categoryTree,
    '2b',
  );
  assert.deepEqual(
    childFiltered.map((p) => p.id),
    ['p-chi'],
  );

  // 3. Incomplete orders queue filtering & newest-first sorting
  const queueOrders: OrderRecord[] = [
    {
      ...allThreeDone,
      id: 'o-done',
      orderCode: 'DH-DONE',
      createdAtIso: '2026-12-03T10:00:00Z',
    },
    {
      ...allThreeDone,
      id: 'o-cancel',
      orderCode: 'DH-CANCEL',
      status: 'cancelled',
      isPaid: false,
      createdAtIso: '2026-12-03T11:00:00Z',
    },
    {
      ...deliveredUnpaid,
      id: 'o-unpaid',
      orderCode: 'DH-DEBT',
      customerName: 'Chị Hương',
      phone: '0911222333',
      createdAtIso: '2026-12-03T08:00:00Z',
    },
    {
      ...deliveredUnpaid,
      id: 'o-pending',
      orderCode: 'DH-NEW',
      customerName: 'Anh Minh',
      phone: '0988111222',
      isConfirmed: false,
      isDelivered: false,
      isPaid: false,
      status: 'pending',
      createdAtIso: '2026-12-03T09:30:00Z',
    },
  ];

  const allIncomplete = getIncompletePosOrders(queueOrders);
  assert.deepEqual(
    allIncomplete.map((o) => o.orderCode),
    ['DH-NEW', 'DH-DEBT'],
  );
  assert.deepEqual(
    getIncompletePosOrders(queueOrders, { filter: 'unconfirmed' }).map((o) => o.orderCode),
    ['DH-NEW'],
  );
  assert.deepEqual(
    getIncompletePosOrders(queueOrders, { filter: 'undelivered' }).map((o) => o.orderCode),
    ['DH-NEW'],
  );
  assert.deepEqual(
    getIncompletePosOrders(queueOrders, { filter: 'unpaid', query: 'huong' }).map(
      (o) => o.orderCode,
    ),
    ['DH-DEBT'],
  );
});

test('auto order voucher delta & purchase payment method normalization stay idempotent and accurate', () => {
  // Unpaid order -> 0 auto voucher
  assert.equal(
    computeOrderAutoVoucherAmount({
      status: 'confirmed',
      isPaid: false,
      totalAmount: 450000,
      paidAmount: 0,
      manualPaidTotal: 0,
    }),
    0,
  );

  // Full paid order with no manual vouchers -> full auto receipt voucher
  assert.equal(
    computeOrderAutoVoucherAmount({
      status: 'completed',
      isPaid: true,
      totalAmount: 450000,
      paidAmount: 450000,
      manualPaidTotal: 0,
    }),
    450000,
  );

  // Already covered by manual customer_debt voucher -> 0 duplicate auto voucher
  assert.equal(
    computeOrderAutoVoucherAmount({
      status: 'completed',
      isPaid: true,
      totalAmount: 450000,
      paidAmount: 450000,
      manualPaidTotal: 450000,
    }),
    0,
  );

  // Manual partial payment 150k followed by POS completing remainder -> auto voucher covers only remaining 300k
  assert.equal(
    computeOrderAutoVoucherAmount({
      status: 'completed',
      isPaid: true,
      totalAmount: 450000,
      paidAmount: 450000,
      manualPaidTotal: 150000,
    }),
    300000,
  );

  // Cancelled order -> auto voucher must be 0 (revoked)
  assert.equal(
    computeOrderAutoVoucherAmount({
      status: 'cancelled',
      isPaid: true,
      totalAmount: 450000,
      paidAmount: 450000,
      manualPaidTotal: 0,
    }),
    0,
  );

  assert.equal(normalizePurchasePaymentMethod('transfer'), 'transfer');
  assert.equal(normalizePurchasePaymentMethod('TRANSFER'), 'transfer');
  assert.equal(normalizePurchasePaymentMethod('cash'), 'cash');
  assert.equal(normalizePurchasePaymentMethod(''), 'cash');

  assert.equal(normalizeOrderVoucherPaymentMethod('cash'), 'cash');
  assert.equal(normalizeOrderVoucherPaymentMethod('cod'), 'cash');
  assert.equal(normalizeOrderVoucherPaymentMethod('transfer'), 'transfer');
  assert.equal(normalizeOrderVoucherPaymentMethod(''), 'transfer');

  const mappedAutoVoucher = mapSupabaseCashVoucherRow({
    id: 'v-1',
    voucher_code: 'PT-AUTO-DH01',
    voucher_type: 'receipt',
    category: 'sales_income',
    amount: 250000,
    payment_method: 'transfer',
    order_id: 'ord-1',
    related_code: 'DH01',
    counterparty_name: 'Anh Tuấn',
    note: 'Thu tiền bán hàng đơn DH01',
    voucher_date: '2026-12-03T10:00:00Z',
    created_by_email: 'staff@shop.vn',
    is_auto_generated: true,
  });
  assert.equal(mappedAutoVoucher.isAutoGenerated, true);
  assert.equal(mappedAutoVoucher.voucherCode, 'PT-AUTO-DH01');
  assert.equal(mappedAutoVoucher.paymentMethod, 'transfer');
});

test('cross-table cashbook refund deduction, deletion reversal, and auto-voucher refund accounting', () => {
  // Partial customer_refund reduces paidAmount and flips isPaid to false
  const partialRefund = computeRefundAdjustedPayment({
    totalAmount: 500000,
    currentPaidAmount: 500000,
    deltaAmount: 150000,
    mode: 'refund',
  });
  assert.deepEqual(partialRefund, {
    appliedAmount: 150000,
    nextPaidAmount: 350000,
    isPaid: false,
  });

  // Refund exceeding paidAmount is capped at currentPaidAmount
  const overRefund = computeRefundAdjustedPayment({
    totalAmount: 500000,
    currentPaidAmount: 200000,
    deltaAmount: 350000,
    mode: 'refund',
  });
  assert.deepEqual(overRefund, {
    appliedAmount: 200000,
    nextPaidAmount: 0,
    isPaid: false,
  });

  // Deleting the refund voucher reverts paidAmount back up (capped at remaining due)
  const revertPartial = computeRefundAdjustedPayment({
    totalAmount: 500000,
    currentPaidAmount: 350000,
    deltaAmount: 150000,
    mode: 'revert',
  });
  assert.deepEqual(revertPartial, {
    appliedAmount: 150000,
    nextPaidAmount: 500000,
    isPaid: true,
  });

  // Active refunded order (paid 500k, refunded 150k -> paidAmount 350k):
  // PT-AUTO keeps gross 500k (350k + 150k - 0) while PC-refund records -150k cash out
  assert.equal(
    computeOrderAutoVoucherAmount({
      status: 'confirmed',
      isPaid: false,
      totalAmount: 500000,
      paidAmount: 350000,
      manualPaidTotal: 0,
      manualRefundsTotal: 150000,
    }),
    500000,
  );

  // If the order is later re-marked fully paid (isPaid=true -> targetPaid=500k),
  // PT-AUTO grows to 650k so net receipts (650k - 150k) = 500k
  assert.equal(
    computeOrderAutoVoucherAmount({
      status: 'completed',
      isPaid: true,
      totalAmount: 500000,
      paidAmount: 500000,
      manualPaidTotal: 0,
      manualRefundsTotal: 150000,
    }),
    650000,
  );

  // If that customer_refund voucher is then deleted (manualRefundsTotal -> 0),
  // PT-AUTO shrinks cleanly back to 500k
  assert.equal(
    computeOrderAutoVoucherAmount({
      status: 'completed',
      isPaid: true,
      totalAmount: 500000,
      paidAmount: 500000,
      manualPaidTotal: 0,
      manualRefundsTotal: 0,
    }),
    500000,
  );

  // Cancelled order with an existing manual refund retains offsetting gross receipt (150k)
  assert.equal(
    computeOrderAutoVoucherAmount({
      status: 'cancelled',
      isPaid: false,
      totalAmount: 500000,
      paidAmount: 0,
      manualPaidTotal: 0,
      manualRefundsTotal: 150000,
    }),
    150000,
  );
});

test('10-digit phones and dual phones separated by , ; / are accepted across helpers, checkout, and Excel customer import', () => {
  assert.equal(isValidCustomerPhoneInput('0912345678'), true);
  assert.equal(isValidCustomerPhoneInput('1900123456'), true);
  assert.equal(isValidCustomerPhoneInput('8491234567'), true);
  assert.equal(isValidCustomerPhoneInput('9123456789'), true);
  assert.equal(normalizeCustomerPhoneInput('9123456789', { autoPrependZero: true }), '9123456789');
  assert.equal(normalizeCustomerPhoneInput('912345678', { autoPrependZero: true }), '0912345678');
  assert.equal(normalizeCustomerPhoneInput('243812345', { autoPrependZero: true }), '0243812345');

  assert.equal(isValidCustomerPhoneInput('0912.345.678, 0987-654-321'), true);
  assert.equal(
    normalizeCustomerPhoneInput('0912.345.678, 0987-654-321'),
    '0912345678,0987654321',
  );
  assert.equal(isValidCustomerPhoneInput('0912345678; 0987654321'), true);
  assert.equal(isValidCustomerPhoneInput('0912345678 / 1900123456'), true);
  assert.equal(
    normalizeCustomerPhoneInput('0912345678 / 987654321', { autoPrependZero: true }),
    '0912345678/0987654321',
  );

  // Reject malformed inputs and >2 phones
  assert.equal(isValidCustomerPhoneInput('12345'), false);
  assert.equal(isValidCustomerPhoneInput('0912345678, abc'), false);
  assert.equal(isValidCustomerPhoneInput('0912345678,,0987654321'), false);
  assert.equal(isValidCustomerPhoneInput('0912345678, 0987654321, 0901112223'), false);

  // Token matching
  assert.equal(customerPhoneMatchesQuery('0912345678/0987654321', '0987654321'), true);
  assert.equal(customerPhoneMatchesQuery('0912345678/0987654321', '0900000000'), false);

  // validateCheckoutForm allows 10-digit and dual phones
  assert.deepEqual(
    validateCheckoutForm({
      customerName: 'Công ty ABC',
      phone: '0912345678 / 0987654321',
      address: 'CT2 Green Star',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
    }),
    {},
  );
  assert.deepEqual(
    validateCheckoutForm({
      customerName: 'Tổng đài',
      phone: '1900123456',
      address: 'CT2 Green Star',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
    }),
    {},
  );

  // Excel customer import with 10-digit non-0 phone & dual phones (, ; /)
  const existingCustomer: CustomerRecord = {
    id: 'cust-existing-1',
    phone: '0916319452',
    fullName: 'Chị Hương',
    defaultAddress: 'CT2.1111',
    customerGroup: 'Khách quen',
    notes: '',
    totalOrders: 3,
    totalSpent: 300000,
    lastOrderAt: '2026-12-01T08:00:00.000Z',
  };
  const sheetRows = [
    { 'Họ và tên': 'Khách hai số dấu phẩy', 'Số điện thoại': '0912345678, 0987654321' },
    { 'Họ và tên': 'Khách hai số chấm phẩy', 'Số điện thoại': '0911222333; 0944555666' },
    { 'Họ và tên': 'Khách hai số gạch chéo', 'Số điện thoại': '0916319452 / 0977888999' },
    { 'Họ và tên': 'Khách 10 chữ số', 'Số điện thoại': '1900123456' },
    { 'Họ và tên': 'Khách thiếu số 0 máy bàn', 'Số điện thoại': '243812345' },
  ];
  const ws = XLSX.utils.json_to_sheet(sheetRows);
  const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
  const parsed = parseCustomersImportWorkbook(csv, 'khach-hang-da-sdt.csv', [
    existingCustomer,
  ]);
  assert.equal(parsed.errorMessage, undefined);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.rows.length, 5);
  assert.equal(parsed.matchedCount, 1);
  assert.equal(parsed.newCount, 4);
  assert.equal(parsed.rows[0]?.phone, '0912345678,0987654321');
  assert.equal(parsed.rows[1]?.phone, '0911222333;0944555666');
  assert.equal(parsed.rows[2]?.id, 'cust-existing-1');
  assert.equal(parsed.rows[2]?.phone, '0916319452/0977888999');
  assert.equal(parsed.rows[3]?.phone, '1900123456');
  assert.equal(parsed.rows[4]?.phone, '0243812345');
});

test('missing fullName or phone auto-fills the missing field identically across helpers, Excel import, and POS checkout', () => {
  // Missing phone -> keep phone empty (do not copy fullName into phone)
  assert.deepEqual(
    resolveCustomerNameAndPhone({ fullName: 'Chị Lan CT2', phone: '' }),
    { fullName: 'Chị Lan CT2', phone: '', hasError: false },
  );
  assert.equal(normalizeCustomerPhoneInput('Chị Lan CT2'), 'Chị Lan CT2');

  // Missing fullName -> fullName = normalized phone
  assert.deepEqual(
    resolveCustomerNameAndPhone({ fullName: '', phone: '0912.345.678' }),
    { fullName: '0912345678', phone: '0912345678', hasError: false },
  );
  assert.deepEqual(
    resolveCustomerNameAndPhone({
      fullName: '',
      phone: '0912345678 / 0987654321',
    }),
    {
      fullName: '0912345678/0987654321',
      phone: '0912345678/0987654321',
      hasError: false,
    },
  );

  // Re-edit / re-import where legacy phone equals fullName
  assert.deepEqual(
    resolveCustomerNameAndPhone({
      fullName: 'Chị Lan CT2',
      phone: 'Chị Lan CT2',
    }),
    { fullName: 'Chị Lan CT2', phone: 'Chị Lan CT2', hasError: false },
  );

  // Both empty or invalid phone -> error
  assert.equal(
    resolveCustomerNameAndPhone({ fullName: '', phone: '' }).hasError,
    true,
  );
  assert.equal(
    resolveCustomerNameAndPhone({ fullName: 'Anh Nam', phone: '123' }).hasError,
    true,
  );

  // POS checkout allows empty/name-copied phone when allowEmptyPhone is true
  assert.deepEqual(
    validateCheckoutForm(
      {
        customerName: 'Chị Lan CT2',
        phone: 'Chị Lan CT2',
        address: 'CT2.1111 Green Star',
        note: '',
        deliveryMethod: 'delivery',
        paymentMethod: 'transfer',
      },
      { allowEmptyPhone: true },
    ),
    {},
  );

  // Excel import with missing phone OR missing fullName + roundtrip matching
  const existingNameOnly: CustomerRecord = {
    id: 'cust-name-only',
    phone: 'Cô Hà CT2',
    fullName: 'Cô Hà CT2',
    defaultAddress: 'CT2.0808',
    customerGroup: 'Khách lẻ',
    notes: '',
    totalOrders: 1,
    totalSpent: 50000,
    lastOrderAt: '',
  };
  const sheetRows = [
    { 'Họ và tên': 'Cô Hà CT2', 'Số điện thoại': '' },
    { 'Họ và tên': 'Anh Bình tạp hóa', 'Số điện thoại': '' },
    { 'Họ và tên': '', 'Số điện thoại': '0988777666' },
  ];
  const ws = XLSX.utils.json_to_sheet(sheetRows);
  const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(ws);
  const parsed = parseCustomersImportWorkbook(csv, 'khach-hang-thieu-truong.csv', [
    existingNameOnly,
  ]);
  assert.equal(parsed.errorMessage, undefined);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.matchedCount, 1);
  assert.equal(parsed.newCount, 2);
  assert.equal(parsed.rows[0]?.id, 'cust-name-only');
  assert.equal(parsed.rows[0]?.fullName, 'Cô Hà CT2');
  assert.equal(parsed.rows[0]?.phone, '');
  assert.equal(parsed.rows[1]?.fullName, 'Anh Bình tạp hóa');
  assert.equal(parsed.rows[1]?.phone, '');
  assert.equal(parsed.rows[2]?.fullName, '0988777666');
  assert.equal(parsed.rows[2]?.phone, '0988777666');
});

test('addPosItemToDraft preserves non-negative costPrice snapshot on POS items', () => {
  const prodWithCost: Product = {
    ...sampleProducts[0],
    price: 15000,
    costPrice: 9500,
  };
  const prodWithoutCost: Product = {
    ...sampleProducts[1],
    price: 8000,
    costPrice: undefined,
  };

  const first = addPosItemToDraft([], prodWithCost, 'Tiêu chuẩn', 2);
  assert.equal(first.length, 1);
  assert.equal(first[0]?.costPrice, 9500);
  assert.equal(first[0]?.unitPrice, 15000);

  const second = addPosItemToDraft(first, prodWithoutCost, 'Tiêu chuẩn', 1);
  assert.equal(second.length, 2);
  assert.equal(second[1]?.costPrice, 0);
});

test('filterOrders filters accurately by customerId and legacy null-id phone match', () => {
  const baseOrder: OrderRecord = {
    orderCode: 'DH-CUST-1',
    createdAt: '01/12/2026, 10:00',
    createdAtIso: '2026-12-01T10:00:00.000Z',
    customerId: 'cust-1',
    customerName: 'Chị Hoa',
    phone: '0912345678',
    address: 'CT2',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'cash',
    items: [],
    subtotal: 100000,
    shippingFee: 0,
    total: 100000,
    status: 'completed',
    isConfirmed: true,
    isDelivered: true,
    isPaid: true,
  };
  const legacySamePhoneOrder: OrderRecord = {
    ...baseOrder,
    orderCode: 'DH-LEGACY-1',
    customerId: null,
    phone: '0912-345-678',
  };
  const otherCustomerOrder: OrderRecord = {
    ...baseOrder,
    orderCode: 'DH-CUST-2',
    customerId: 'cust-2',
    customerName: 'Anh Minh',
    phone: '0988888888',
  };

  const result = filterOrders(
    [baseOrder, legacySamePhoneOrder, otherCustomerOrder],
    {
      query: '',
      customerId: 'cust-1',
      customerPhone: '0912345678',
      confirmFilter: 'all',
      payFilter: 'all',
      userRole: 'admin',
    },
  );
  assert.deepEqual(
    result.map((o) => o.orderCode),
    ['DH-CUST-1', 'DH-LEGACY-1'],
  );
});

test('resolveOrderDocumentMode always uses invoice, Lưu đơn hàng keeps pending unless delivered/paid, and completionModes finish in cash or transfer', () => {
  assert.equal(resolveOrderDocumentMode(true), 'invoice');
  assert.equal(resolveOrderDocumentMode(false), 'invoice');
  assert.equal(resolveOrderDocumentMode(undefined), 'invoice');

  const dec18 = new Date(2026, 11, 18, 10, 0, 0);
  const transferDraft = {
    ...createNewPosTab(1, dec18, 1),
    customerName: 'chị Lan CT2',
    phone: '0912345678',
    paymentMethod: 'transfer' as const,
    items: [
      {
        productId: 'p1',
        sku: 'VPP-01',
        name: 'Bút bi xanh',
        categoryLabel: 'Bút viết',
        unit: 'Cây',
        variant: 'Tiêu chuẩn',
        unitPrice: 5000,
        quantity: 2,
        image: '',
      },
    ],
  };

  assert.equal(
    syncPosTabOrderCodeWithCustomer(transferDraft, 'chị Lan CT2'),
    'D6B181000 chi Lan CT2',
  );

  const completedCash = buildOrderRecordFromPosTab(transferDraft, {
    completionMode: 'cash',
    now: dec18,
  });
  assert.equal(completedCash.orderCode, 'D6B181000 chi Lan CT2');
  assert.equal(completedCash.isConfirmed, true);
  assert.equal(completedCash.isDelivered, true);
  assert.equal(completedCash.isPaid, true);
  assert.equal(completedCash.status, 'completed');
  assert.equal(completedCash.paymentMethod, 'cash');
  assert.equal(isCashPaymentMethod(completedCash.paymentMethod), true);
  assert.equal(completedCash.paidAmount, 10000);

  const completedTransfer = buildOrderRecordFromPosTab(transferDraft, {
    completionMode: 'transfer',
    now: dec18,
  });
  assert.equal(completedTransfer.isConfirmed, true);
  assert.equal(completedTransfer.isDelivered, true);
  assert.equal(completedTransfer.isPaid, true);
  assert.equal(completedTransfer.status, 'completed');
  assert.equal(completedTransfer.paymentMethod, 'transfer');
  assert.equal(completedTransfer.paidAmount, 10000);

  // Saving current state without confirmed/delivered/paid keeps unconfirmed status
  const savedUnconfirmed = buildOrderRecordFromPosTab(transferDraft, {
    markConfirmedAndPaid: false,
    now: dec18,
  });
  assert.equal(savedUnconfirmed.isConfirmed, false);
  assert.equal(savedUnconfirmed.isDelivered, false);
  assert.equal(savedUnconfirmed.isPaid, false);
  assert.equal(savedUnconfirmed.status, 'pending');
  assert.equal(savedUnconfirmed.orderSource, 'pos');
  assert.equal(isStorefrontSelfOrder(savedUnconfirmed), false);

  // Saving with isDelivered: true automatically confirms the order
  const savedDelivered = buildOrderRecordFromPosTab(
    { ...transferDraft, isDelivered: true, isConfirmed: false },
    { markConfirmedAndPaid: false, now: dec18 },
  );
  assert.equal(savedDelivered.isDelivered, true);
  assert.equal(savedDelivered.isConfirmed, true);
  assert.equal(savedDelivered.status, 'confirmed');
});

test('getRecentCompletedPosOrders returns the 5 most recent non-cancelled completed orders', () => {
  const mkOrder = (
    idx: number,
    overrides: Partial<OrderRecord> = {},
  ): OrderRecord => ({
    orderCode: `D6B18A${idx}`,
    createdAt: `18/12/2026, 0${idx}:00`,
    createdAtIso: `2026-12-18T0${idx}:00:00.000Z`,
    customerName: `Khách ${idx}`,
    phone: '0912345678',
    address: 'CT2',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'cash',
    items: [],
    subtotal: 10000,
    shippingFee: 0,
    total: 10000,
    status: 'completed',
    isConfirmed: true,
    isDelivered: true,
    isPaid: true,
    ...overrides,
  });

  const list = [
    mkOrder(1),
    mkOrder(2),
    mkOrder(3),
    mkOrder(4),
    mkOrder(5),
    mkOrder(6),
    mkOrder(7, { status: 'cancelled' }),
    mkOrder(8, { status: 'pending', isPaid: false }),
  ];

  const top5 = getRecentCompletedPosOrders(list, 5);
  assert.deepEqual(
    top5.map((o) => o.orderCode),
    ['D6B18A6', 'D6B18A5', 'D6B18A4', 'D6B18A3', 'D6B18A2'],
  );
});

test('isStorefrontSelfOrder detects explicit storefront orders and legacy pending customer orders cleanly', () => {
  const baseOrder: OrderRecord = {
    orderCode: 'DH-WEB-01',
    createdAt: '05/12/2026, 09:00',
    customerName: 'Chị Lan',
    phone: '0912345678',
    address: 'HHB 1208',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    items: [],
    subtotal: 120000,
    shippingFee: 0,
    total: 120000,
    status: 'pending',
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
  };

  assert.equal(
    isStorefrontSelfOrder({ ...baseOrder, orderSource: 'storefront', isConfirmed: true, isPaid: true }),
    true,
  );
  assert.equal(isStorefrontSelfOrder({ ...baseOrder, orderSource: 'pos' }), false);
  assert.equal(isStorefrontSelfOrder({ ...baseOrder, orderSource: 'wholesale' }), false);
  assert.equal(
    isStorefrontSelfOrder({ ...baseOrder, orderType: 'wholesale' }),
    false,
  );

  // Legacy fallback without orderSource
  assert.equal(isStorefrontSelfOrder(baseOrder), true);
  assert.equal(isStorefrontSelfOrder({ ...baseOrder, phone: '' }), false);
  assert.equal(isStorefrontSelfOrder({ ...baseOrder, confirmedByEmail: 'nv@shop.vn' }), false);
  assert.equal(isStorefrontSelfOrder({ ...baseOrder, isConfirmed: true }), false);
  assert.equal(isStorefrontSelfOrder({ ...baseOrder, status: 'cancelled' }), false);
});

test('resolvePosPostAddFocusTarget returns focus to search after adding an item except chained barcode scans', () => {
  assert.equal(resolvePosPostAddFocusTarget('commit-pending'), 'search');
  assert.equal(resolvePosPostAddFocusTarget('quick-add'), 'search');
  assert.equal(resolvePosPostAddFocusTarget('switch-to-search'), 'search');
  assert.equal(resolvePosPostAddFocusTarget('chained-barcode-scan'), 'qty');
});

test('buildCompletedPosOrderRecord and resolvePosScannedProduct handle quick-complete cash/transfer and camera scan codes', () => {
  const pendingOrder: OrderRecord = {
    id: 'ord-1',
    orderCode: 'D6C09A1 - chi_lan',
    createdAt: '09/12/2026, 09:00',
    customerName: 'Chị Lan',
    phone: '0912345678',
    address: 'CT2.1208',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    items: [],
    subtotal: 150000,
    shippingFee: 0,
    total: 150000,
    paidAmount: 0,
    status: 'pending',
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
  };

  const now = new Date('2026-12-09T10:15:00.000Z');
  const cashCompleted = buildCompletedPosOrderRecord(pendingOrder, 'cash', now);
  assert.equal(cashCompleted.status, 'completed');
  assert.equal(cashCompleted.paymentMethod, 'cash');
  assert.equal(cashCompleted.isConfirmed, true);
  assert.equal(cashCompleted.isDelivered, true);
  assert.equal(cashCompleted.isPaid, true);
  assert.equal(cashCompleted.paidAmount, 150000);
  assert.equal(cashCompleted.paidAt, '2026-12-09T10:15:00.000Z');

  const transferCompleted = buildCompletedPosOrderRecord(
    { ...pendingOrder, confirmedAt: '2026-12-09T09:30:00.000Z' },
    'transfer',
    now,
  );
  assert.equal(transferCompleted.paymentMethod, 'transfer');
  assert.equal(transferCompleted.confirmedAt, '2026-12-09T09:30:00.000Z');

  const sampleProducts = [
    {
      id: 'p1',
      sku: 'BUT-TL027',
      barcode: '8935001800279',
      name: 'Bút bi TL-027',
      category: 'Bút',
      categoryLabel: 'Bút',
      popularRank: 0,
      price: 5000,
      unit: 'Cây',
      stock: 100,
      orderedQuantity: 0,
      image: '',
      variants: ['Xanh'],
      description: '',
    },
  ];
  const matchedBarcode = resolvePosScannedProduct(' 8935001800279\n', sampleProducts);
  assert.equal(matchedBarcode.exact?.id, 'p1');
  assert.equal(matchedBarcode.cleanedCode, '8935001800279');

  const unmatched = resolvePosScannedProduct('9999999999', sampleProducts);
  assert.equal(unmatched.exact, null);
  assert.equal(unmatched.cleanedCode, '9999999999');
});

test('standardized date formats use tMM/DD, short weekday T2..CN, and 24h HH:mm consistently', () => {
  // 30/12/2026 is Wednesday (T4), 17:05 local time
  const wedDec30 = new Date(2026, 11, 30, 17, 5, 0);
  assert.equal(formatShortMonthDay(wedDec30), 't12/30');
  assert.equal(formatDateWithWeekday(wedDec30), 't12/30 T4');
  assert.equal(formatDateTime24hWithWeekday(wedDec30), 't12/30 T4 17:05');

  // 27/12/2026 is Sunday (CN), 08:05 local time
  const sunDec27 = new Date(2026, 11, 27, 8, 5, 0);
  assert.equal(formatDateWithWeekday(sunDec27), 't12/27 CN');
  assert.equal(formatDateTime24hWithWeekday(sunDec27), 't12/27 CN 08:05');

  // formatDisplayDateTime converts ISO or legacy strings cleanly
  assert.equal(
    formatDisplayDateTime(undefined, '30/12/2026, 17:05'),
    't12/30 T4 17:05',
  );
  assert.equal(formatDisplayDateTime(undefined, '30/12/2026'), 't12/30 T4');

  // parseOrderTimestamp parses both ISO and compact t12/30 T4 17:05 fallback
  const currentYear = new Date().getFullYear();
  const parsedCompact = parseOrderTimestamp({
    createdAt: 't12/30 T4 17:05',
  });
  assert.ok(parsedCompact !== null);
  const parsedDate = new Date(parsedCompact);
  assert.equal(parsedDate.getFullYear(), currentYear);
  assert.equal(parsedDate.getMonth(), 11);
  assert.equal(parsedDate.getDate(), 30);
  assert.equal(parsedDate.getHours(), 17);
  assert.equal(parsedDate.getMinutes(), 5);
});

test('POS keyboard navigation resolves arrow wrapping and Cách A Enter add-one cleanly', () => {
  // Arrow wrapping for product & customer lists
  assert.equal(resolvePosListHighlightIndex(-1, 3, 'down'), 0);
  assert.equal(resolvePosListHighlightIndex(2, 3, 'down'), 0);
  assert.equal(resolvePosListHighlightIndex(0, 3, 'up'), 2);
  assert.equal(resolvePosListHighlightIndex(0, 3, 'up', true), -1);
  assert.equal(resolvePosListHighlightIndex(0, 0, 'down'), -1);

  const catalog: Product[] = [
    { ...sampleProducts[0], barcode: '8935001111111' },
    { ...sampleProducts[1], barcode: '8935002222222' },
    sampleProducts[2],
  ];

  // Un-navigated exact barcode scan preserves barcode-enter flow
  const barcodeEnter = resolvePosSearchEnterAction({
    query: '8935002222222',
    filteredProducts: [catalog[1]],
    allProducts: catalog,
    highlightedIndex: 0,
    hasUserNavigated: false,
  });
  assert.equal(barcodeEnter.trigger, 'barcode-enter');
  assert.equal(barcodeEnter.product?.id, 'p2');

  // Arrow-highlighted product uses Cách A ('keyboard-enter' adds +1 immediately)
  const arrowEnter = resolvePosSearchEnterAction({
    query: 'but',
    filteredProducts: [catalog[0], catalog[1]],
    allProducts: catalog,
    highlightedIndex: 1,
    hasUserNavigated: true,
  });
  assert.equal(arrowEnter.trigger, 'keyboard-enter');
  assert.equal(arrowEnter.product?.id, 'p2');

  // Typed text with no barcode match adds top highlighted item immediately
  const typedEnter = resolvePosSearchEnterAction({
    query: 'xep hinh',
    filteredProducts: [catalog[2]],
    allProducts: catalog,
    highlightedIndex: 0,
    hasUserNavigated: false,
  });
  assert.equal(typedEnter.trigger, 'keyboard-enter');
  assert.equal(typedEnter.product?.id, 'p3');
});

test('deletedOrders archive, 5 recent deleted POS list, search/staff 7d filter, and restore reset work cleanly', () => {
  const originalOrder: OrderRecord = {
    id: 'ord-del-1',
    orderCode: 'D6C09A1 - chi_lan',
    customerId: 'cust-1',
    createdAt: 't12/09 T4 09:00',
    createdAtIso: '2026-12-09T02:00:00.000Z',
    customerName: 'Chị Lan',
    phone: '0912345678',
    address: 'CT2.1111',
    note: 'Giao chiều',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    items: [
      {
        productId: 'p1',
        sku: 'VPP-001',
        name: 'Vở ô ly 96 trang',
        categoryLabel: 'Vở',
        unit: 'Quyển',
        variant: '4 ô ly',
        unitPrice: 12000,
        quantity: 3,
        image: '',
      },
    ],
    subtotal: 36000,
    discountAmount: 0,
    shippingFee: 0,
    extraFees: [],
    extraFeeTotal: 0,
    paidAmount: 36000,
    total: 36000,
    status: 'completed',
    isConfirmed: true,
    isDelivered: true,
    isPaid: true,
    confirmedByEmail: 'admin@shop.vn',
    deliveredByEmail: 'admin@shop.vn',
    paidByEmail: 'admin@shop.vn',
    orderSource: 'pos',
    orderType: 'retail',
  };

  const localArchived = buildLocalDeletedOrderRecord(
    originalOrder,
    new Date('2026-12-09T09:00:00.000Z'),
  );
  assert.equal(localArchived.orderCode, 'D6C09A1 - chi_lan');
  assert.equal(localArchived.deleteSource, 'local');
  assert.equal(localArchived.items.length, 1);

  const mappedRemote = mapSupabaseDeletedOrderRow({
    id: 'del-row-1',
    original_order_id: 'ord-remote-1',
    order_code: 'D6C08AB - anh_minh',
    customer_name: 'Anh Minh',
    phone: '0988777666',
    address: 'CT1',
    delivery_method: 'delivery',
    payment_method: 'cash',
    total_amount: 120000,
    original_created_at: '2026-12-08T03:00:00.000Z',
    deleted_at: '2026-12-09T08:00:00.000Z',
    deleted_by_email: 'admin@shop.vn',
    stock_restored: true,
    deleted_vouchers_count: 1,
    items_snapshot: [
      {
        product_id: 'p2',
        sku: 'VPP-002',
        product_name: 'Bút gel mực xanh',
        unit: 'Cây',
        variant: 'Mực xanh',
        unit_price: 8000,
        quantity: 15,
      },
    ],
  });
  assert.equal(mappedRemote.stockRestored, true);
  assert.equal(mappedRemote.deletedVouchersCount, 1);
  assert.equal(mappedRemote.items[0]?.productId, 'p2');

  // Restoring resets status, flags, paidAmount, and actors to pending/unconfirmed/undelivered/unpaid
  const restored = buildRestoredOrderRecordFromDeleted(
    localArchived,
    'ord-restored-uuid',
  );
  assert.equal(restored.id, 'ord-restored-uuid');
  assert.equal(restored.status, 'pending');
  assert.equal(restored.isConfirmed, false);
  assert.equal(restored.isDelivered, false);
  assert.equal(restored.isPaid, false);
  assert.equal(restored.paidAmount, 0);
  assert.equal(restored.confirmedByEmail, '');
  assert.equal(restored.deliveredByEmail, '');
  assert.equal(restored.paidByEmail, '');

  // Recent 5 deleted orders for POS panel
  const manyDeleted: DeletedOrderRecord[] = Array.from({ length: 7 }, (_, i) => ({
    ...localArchived,
    id: `del-${i + 1}`,
    orderCode: `DEL-0${i + 1}`,
    deletedAtIso: `2026-12-09T0${i + 1}:00:00.000Z`,
  }));
  const top5Deleted = getRecentDeletedPosOrders(manyDeleted, 5);
  assert.deepEqual(
    top5Deleted.map((d) => d.orderCode),
    ['DEL-07', 'DEL-06', 'DEL-05', 'DEL-04', 'DEL-03'],
  );

  // filterDeletedOrders enforces staff 7-day window and query matching
  const oldDeleted: DeletedOrderRecord = {
    ...mappedRemote,
    id: 'del-old',
    orderCode: 'DEL-OLD-30D',
    deletedAtIso: '2026-11-01T08:00:00.000Z',
  };
  const staffFiltered = filterDeletedOrders([mappedRemote, oldDeleted], {
    query: '',
    userRole: 'staff',
    referenceDate: new Date('2026-12-09T10:00:00.000Z'),
  });
  assert.deepEqual(
    staffFiltered.map((d) => d.orderCode),
    ['D6C08AB - anh_minh'],
  );

  const searchDeleted = filterDeletedOrders([localArchived, mappedRemote], {
    query: 'but gel',
    userRole: 'admin',
  });
  assert.deepEqual(
    searchDeleted.map((d) => d.orderCode),
    ['D6C08AB - anh_minh'],
  );
});

test('staff RBAC: role capability flags, order lock rules, cashbook scoping & costPrice scrubbing', () => {
  // Capability flags
  assert.equal(canDeleteOrdersForRole('staff'), false);
  assert.equal(canDeleteOrdersForRole('manager'), true);
  assert.equal(canDeleteOrdersForRole('admin'), true);
  assert.equal(canRestoreDeletedOrdersForRole('staff'), false);
  assert.equal(canRestoreDeletedOrdersForRole('manager'), true);
  assert.equal(canRestoreDeletedOrdersForRole('admin'), true);
  assert.equal(canViewOrderRevenueMetrics('staff'), false);
  assert.equal(canViewOrderRevenueMetrics('manager'), true);
  assert.equal(canViewShopCashbookSummary('staff'), false);
  assert.equal(canViewShopCashbookSummary('admin'), true);
  assert.equal(canViewProductCostPrice('staff'), false);
  assert.equal(canViewProductCostPrice(undefined), false);
  assert.equal(canViewProductCostPrice('manager'), true);

  const now = new Date('2026-12-10T10:00:00.000Z');
  const openRecentOrder: Partial<OrderRecord> = {
    status: 'confirmed',
    isConfirmed: true,
    isDelivered: false,
    isPaid: false,
    createdAtIso: '2026-12-10T02:00:00.000Z',
    createdAt: '10/12/2026 09:00',
  };
  const completedOrder: Partial<OrderRecord> = {
    ...openRecentOrder,
    status: 'completed',
    isDelivered: true,
    isPaid: true,
  };
  const cancelledOrder: Partial<OrderRecord> = {
    ...openRecentOrder,
    status: 'cancelled',
  };
  const expired24hOrder: Partial<OrderRecord> = {
    ...openRecentOrder,
    createdAtIso: '2026-12-08T08:00:00.000Z',
  };

  assert.equal(isAdminOrderCompleted(completedOrder), true);
  assert.equal(isAdminOrderCompleted(openRecentOrder), false);

  // Staff lock rules
  assert.equal(canStaffModifyOrder('staff', openRecentOrder, now), true);
  assert.equal(getOrderPermissionLockReason('staff', openRecentOrder, now), null);
  assert.equal(canStaffModifyOrder('staff', completedOrder, now), false);
  assert.match(
    getOrderPermissionLockReason('staff', completedOrder, now) ?? '',
    /hoàn tất/i,
  );
  assert.equal(canStaffModifyOrder('staff', cancelledOrder, now), false);
  assert.match(
    getOrderPermissionLockReason('staff', cancelledOrder, now) ?? '',
    /đã hủy/i,
  );
  assert.equal(canStaffModifyOrder('staff', expired24hOrder, now), false);
  assert.match(
    getOrderPermissionLockReason('staff', expired24hOrder, now) ?? '',
    /24 giờ/i,
  );

  // Manager / Admin bypass locks
  assert.equal(canStaffModifyOrder('manager', completedOrder, now), true);
  assert.equal(canStaffModifyOrder('admin', cancelledOrder, now), true);
  assert.equal(canStaffModifyOrder('manager', expired24hOrder, now), true);

  // Status transition rules for staff (block unpay and cancel)
  const openPaidRecent: Partial<OrderRecord> = {
    ...openRecentOrder,
    isPaid: true,
    isDelivered: false,
  };
  assert.equal(
    getOrderStatusTransitionError('staff', openRecentOrder, { isPaid: true }, now),
    null,
  );
  assert.match(
    getOrderStatusTransitionError('staff', openPaidRecent, { isPaid: false }, now) ?? '',
    /hủy trạng thái đã thanh toán/i,
  );
  assert.match(
    getOrderStatusTransitionError('staff', openRecentOrder, { status: 'cancelled' }, now) ?? '',
    /hủy đơn hàng/i,
  );
  assert.equal(
    getOrderStatusTransitionError('manager', openPaidRecent, { isPaid: false }, now),
    null,
  );

  // Bulk actions
  assert.equal(canRoleRunBulkOrderAction('staff', 'confirm'), true);
  assert.equal(canRoleRunBulkOrderAction('staff', 'deliver'), true);
  assert.equal(canRoleRunBulkOrderAction('staff', 'pay'), true);
  assert.equal(canRoleRunBulkOrderAction('staff', 'pay_cash'), true);
  assert.equal(canRoleRunBulkOrderAction('staff', 'pay_transfer'), true);
  assert.equal(canRoleRunBulkOrderAction('staff', 'unpay'), false);
  assert.equal(canRoleRunBulkOrderAction('staff', 'cancel'), false);
  assert.equal(canRoleRunBulkOrderAction('staff', 'reopen'), false);
  assert.equal(canRoleRunBulkOrderAction('staff', 'edit_meta'), false);
  assert.equal(canRoleRunBulkOrderAction('manager', 'unpay'), true);

  // Cashbook filter categories + 7-day own-email scoping
  assert.deepEqual(getAllowedFilterVoucherCategoriesForRole('staff'), [
    'sales_income',
    'customer_debt',
    'customer_refund',
  ]);
  assert.equal(getAllowedFilterVoucherCategoriesForRole('admin').includes('operating_expense'), true);

  const vouchers: CashVoucherRecord[] = [
    {
      id: 'v1',
      voucherCode: 'PT-1',
      voucherType: 'receipt',
      category: 'sales_income',
      amount: 100000,
      paymentMethod: 'cash',
      relatedCode: '',
      counterpartyName: 'Khách A',
      note: '',
      voucherDate: '10/12/2026 09:00',
      voucherDateIso: '2026-12-10T02:00:00.000Z',
      createdByEmail: 'StaffA@shop.vn',
      isAutoGenerated: false,
      createdAt: '2026-12-10T02:00:00.000Z',
    },
    {
      id: 'v2',
      voucherCode: 'PT-2',
      voucherType: 'receipt',
      category: 'customer_debt',
      amount: 50000,
      paymentMethod: 'transfer',
      relatedCode: '',
      counterpartyName: 'Khách B',
      note: '',
      voucherDate: '09/12/2026 09:00',
      voucherDateIso: '2026-12-09T02:00:00.000Z',
      createdByEmail: 'other@shop.vn',
      isAutoGenerated: false,
      createdAt: '2026-12-09T02:00:00.000Z',
    },
    {
      id: 'v3',
      voucherCode: 'PC-3',
      voucherType: 'payment',
      category: 'operating_expense',
      amount: 30000,
      paymentMethod: 'cash',
      relatedCode: '',
      counterpartyName: 'Điện nước',
      note: '',
      voucherDate: '10/12/2026 09:00',
      voucherDateIso: '2026-12-10T02:00:00.000Z',
      createdByEmail: 'staffa@shop.vn',
      isAutoGenerated: false,
      createdAt: '2026-12-10T02:00:00.000Z',
    },
    {
      id: 'v4',
      voucherCode: 'PC-4',
      voucherType: 'payment',
      category: 'customer_refund',
      amount: 20000,
      paymentMethod: 'cash',
      relatedCode: '',
      counterpartyName: 'Khách C',
      note: '',
      voucherDate: '01/12/2026 09:00',
      voucherDateIso: '2026-12-01T02:00:00.000Z',
      createdByEmail: 'staffa@shop.vn',
      isAutoGenerated: false,
      createdAt: '2026-12-01T02:00:00.000Z',
    },
  ];

  const scopedForStaff = filterCashVouchersForRole(
    vouchers,
    'staff',
    '  staffa@shop.vn ',
    now,
  );
  assert.deepEqual(
    scopedForStaff.map((v) => v.voucherCode),
    ['PT-1'],
  );
  assert.deepEqual(filterCashVouchersForRole(vouchers, 'staff', '', now), []);
  assert.equal(filterCashVouchersForRole(vouchers, 'manager', '', now).length, 4);

  // costPrice scrubbing
  const productWithCost: Product = {
    ...sampleProducts[0],
    costPrice: 8000,
  };
  assert.equal(
    scrubProductCostPricesForRole([productWithCost], 'staff')[0]?.costPrice,
    undefined,
  );
  assert.equal(
    scrubProductCostPricesForRole([productWithCost], undefined)[0]?.costPrice,
    undefined,
  );
  assert.equal(
    scrubProductCostPricesForRole([productWithCost], 'manager')[0]?.costPrice,
    8000,
  );

  const orderWithCost: OrderRecord = {
    id: 'ord-cost-1',
    orderCode: 'D6C100900',
    customerName: 'Khách lẻ',
    phone: '',
    deliveryMethod: 'delivery',
    address: 'Tại quầy',
    note: '',
    paymentMethod: 'cash',
    items: [
      {
        productId: 'p1',
        sku: 'VPP-001',
        name: 'Vở ô ly',
        categoryLabel: 'Đồ dùng học sinh',
        unit: 'Quyển',
        variant: 'Tiêu chuẩn',
        image: 'https://example.com/vo.jpg',
        unitPrice: 12000,
        costPrice: 8000,
        quantity: 2,
      },
    ],
    subtotal: 24000,
    shippingFee: 0,
    total: 24000,
    createdAt: '10/12/2026 09:00',
    createdAtIso: '2026-12-10T02:00:00.000Z',
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
  };
  assert.equal(
    scrubOrderCostPricesForRole([orderWithCost], 'staff')[0]?.items[0]?.costPrice,
    undefined,
  );
  assert.equal(
    scrubOrderCostPricesForRole([orderWithCost], 'admin')[0]?.items[0]?.costPrice,
    8000,
  );
});

test('realtimeLogic scopes tables and sync domains by role and patches order rows', () => {
  assert.deepEqual(REALTIME_CORE_TABLES, [
    'orders',
    'order_items',
    'deleted_orders',
    'products',
    'cash_vouchers',
    'customers',
  ]);
  assert.deepEqual(getRealtimeTablesForRole('staff'), [
    'orders',
    'cash_vouchers',
    'customers',
  ]);
  assert.equal(getRealtimeTablesForRole('manager').length, 6);
  assert.equal(getRealtimeTablesForRole('admin').length, 6);
  assert.deepEqual(getRealtimeTablesForRole(null), []);

  assert.deepEqual(resolveRealtimeSyncDomains('deleted_orders', 'staff'), []);
  assert.deepEqual(resolveRealtimeSyncDomains('deleted_orders', 'manager'), [
    'deletedOrders',
  ]);
  assert.deepEqual(resolveRealtimeSyncDomains('products', 'staff'), ['catalog']);
  assert.deepEqual(resolveRealtimeSyncDomains('products', 'manager'), [
    'catalog',
    'adminInventory',
  ]);
  assert.deepEqual(resolveRealtimeSyncDomains('cash_vouchers', 'staff'), [
    'cashVouchers',
    'orders',
    'customers',
  ]);

  const baseOrder: OrderRecord = {
    id: 'ord-rt-1',
    orderCode: 'D6C100900',
    customerId: 'cust-1',
    customerName: 'Chị Nga',
    phone: '0912345678',
    deliveryMethod: 'delivery',
    address: 'P1101',
    note: '',
    paymentMethod: 'transfer',
    items: [
      {
        productId: 'p1',
        sku: 'VPP-001',
        name: 'Vở ô ly',
        categoryLabel: 'Vở',
        unit: 'Quyển',
        variant: 'Tiêu chuẩn',
        image: 'https://example.com/vo.jpg',
        unitPrice: 12000,
        quantity: 2,
      },
    ],
    subtotal: 24000,
    shippingFee: 0,
    total: 24000,
    createdAt: '10/12/2026 09:00',
    createdAtIso: '2026-12-10T02:00:00.000Z',
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
    status: 'pending',
    syncedToSupabase: true,
  };

  const patchedOrders = applyRealtimeOrderRowPatch([baseOrder], {
    eventType: 'UPDATE',
    newRow: {
      id: 'ord-rt-1',
      order_code: 'D6C100900',
      is_confirmed: true,
      is_delivered: true,
      is_paid: true,
      payment_method: 'cash',
      total_amount: 24000,
      paid_by_email: 'admin@shop.vn',
    },
  });
  assert.equal(patchedOrders.length, 1);
  assert.equal(patchedOrders[0].isConfirmed, true);
  assert.equal(patchedOrders[0].isDelivered, true);
  assert.equal(patchedOrders[0].isPaid, true);
  assert.equal(patchedOrders[0].status, 'completed');
  assert.equal(patchedOrders[0].paymentMethod, 'cash');
  assert.equal(patchedOrders[0].paidByEmail, 'admin@shop.vn');
  assert.equal(patchedOrders[0].items.length, 1);

  const afterDelete = applyRealtimeOrderRowPatch(patchedOrders, {
    eventType: 'DELETE',
    oldRow: { id: 'ord-rt-1' },
  });
  assert.equal(afterDelete.length, 0);

  // Batcher debounces multiple rapid bursts and flushes coalesced domains once
  const timers = new Map<number, () => void>();
  let nextTimerId = 1;
  let flushedDomains: Set<RealtimeSyncDomain> | null = null;
  let flushCount = 0;
  const batcher = createRealtimeSyncBatcher<number>(
    (domains) => {
      flushCount += 1;
      flushedDomains = domains;
    },
    450,
    {
      setTimer: (fn) => {
        const id = nextTimerId++;
        timers.set(id, fn);
        return id;
      },
      clearTimer: (id) => {
        timers.delete(id);
      },
    },
  );
  batcher.schedule(['orders', 'customers']);
  batcher.schedule(['cashVouchers', 'orders']);
  assert.equal(timers.size, 1);
  const [[onlyId, runFlush]] = Array.from(timers.entries());
  timers.delete(onlyId);
  runFlush();
  assert.equal(flushCount, 1);
  assert.deepEqual(
    Array.from(flushedDomains ?? []).sort(),
    ['cashVouchers', 'customers', 'orders'],
  );
});

test('mergeOrders drops remotely removed synced orders when dropMissingSynced is enabled while preserving unsynced offline orders', () => {
  const remoteStillActive: OrderRecord = {
    id: 'ord-active',
    orderCode: 'D6C100900',
    customerName: 'Khách A',
    phone: '0901112222',
    deliveryMethod: 'delivery',
    address: 'P101',
    note: '',
    paymentMethod: 'cash',
    items: [],
    subtotal: 50000,
    shippingFee: 0,
    total: 50000,
    createdAt: '10/12/2026 09:00',
    createdAtIso: '2026-12-10T02:00:00.000Z',
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
    syncedToSupabase: true,
  };
  const deletedRemotely: OrderRecord = {
    ...remoteStillActive,
    id: 'ord-deleted-remote',
    orderCode: 'D6C100905',
    syncedToSupabase: true,
  };
  const unsyncedOfflineOrder: OrderRecord = {
    ...remoteStillActive,
    id: undefined,
    orderCode: 'D6C100910',
    syncedToSupabase: false,
  };

  const mergedDefault = mergeOrders(
    [remoteStillActive],
    [deletedRemotely, unsyncedOfflineOrder],
  );
  assert.equal(mergedDefault.length, 3);

  const mergedSyncedDrop = mergeOrders(
    [remoteStillActive],
    [deletedRemotely, unsyncedOfflineOrder],
    { dropMissingSynced: true },
  );
  assert.deepEqual(
    mergedSyncedDrop.map((o) => o.orderCode).sort(),
    ['D6C100900', 'D6C100910'],
  );
});

test('getOrderQuickDateRangePreset returns accurate today, 7d, 1m (month-end safe), and 3d ranges', () => {
  const marchEnd = new Date(2026, 2, 31, 14, 25, 0, 0); // 2026-03-31
  const today = getOrderQuickDateRangePreset('today', marchEnd);
  assert.equal(today.from, '2026-03-31T00:00');
  assert.equal(today.to, '2026-03-31T23:59');

  const sevenDays = getOrderQuickDateRangePreset('7d', marchEnd);
  assert.equal(sevenDays.from, '2026-03-25T00:00');
  assert.equal(sevenDays.to, '2026-03-31T23:59');

  const oneMonth = getOrderQuickDateRangePreset('1m', marchEnd);
  // Clamps March 31 -> Feb 28 in non-leap year 2026 (instead of spilling into March 3)
  assert.equal(oneMonth.from, '2026-02-28T00:00');
  assert.equal(oneMonth.to, '2026-03-31T23:59');

  const default3d = getOrderQuickDateRangePreset('3d', marchEnd);
  assert.deepEqual(default3d, getOrderDefaultDateRangePreset(marchEnd));
});

test('customer lookup, mergeable unpaid orders filtering, and buildMergedUnpaidOrder preserve debt, items, and stock equivalence', () => {
  const custA: CustomerRecord = {
    id: 'cust-a',
    phone: '0916-319-452',
    fullName: 'Chị Nga',
    defaultAddress: 'CT2.1111 Green Star',
    notes: '',
    totalOrders: 3,
    totalSpent: 0,
    lastOrderAt: '',
  };
  const custB: CustomerRecord = {
    ...custA,
    id: 'cust-b',
    phone: '0988777666',
    fullName: 'Anh Minh',
  };

  assert.equal(
    findCustomerForOrderTarget([custA, custB], {
      customerId: 'cust-a',
      phone: '0988777666',
    })?.id,
    'cust-a',
  );
  assert.equal(
    findCustomerForOrderTarget([custA, custB], {
      customerId: null,
      phone: '0916319452',
    })?.id,
    'cust-a',
  );

  const oUnpaid1: OrderRecord = {
    id: 'ord-u1',
    orderCode: 'D6C100900 chi Nga',
    customerId: 'cust-a',
    customerName: 'Chị Nga',
    phone: '0916319452',
    deliveryMethod: 'delivery',
    address: 'CT2.1111 Green Star',
    note: '',
    paymentMethod: 'transfer',
    items: [
      {
        productId: 'p1',
        sku: 'BUT-01',
        name: 'Bút bi TL',
        categoryLabel: 'Bút',
        unit: 'Cái',
        variant: 'Xanh',
        image: 'https://example.com/but.jpg',
        unitPrice: 5000,
        quantity: 4,
      },
    ],
    subtotal: 20000,
    discountAmount: 2000,
    shippingFee: 5000,
    paidAmount: 0,
    total: 23000,
    createdAt: '10/12/2026 09:00',
    createdAtIso: '2026-12-10T02:00:00.000Z',
    isConfirmed: true,
    isDelivered: true,
    isPaid: false,
    status: 'shipping',
  };

  const oUnpaid2: OrderRecord = {
    id: 'ord-u2',
    orderCode: 'D6C101000 chi Nga',
    customerId: null, // tests phone fallback
    customerName: 'Chị Nga',
    phone: '0916.319.452',
    deliveryMethod: 'delivery',
    address: 'CT2.1111 Green Star',
    note: 'Giao chiều',
    paymentMethod: 'cash',
    items: [
      {
        productId: 'p1',
        sku: 'BUT-01',
        name: 'Bút bi TL',
        categoryLabel: 'Bút',
        unit: 'Cái',
        variant: 'Xanh',
        image: 'https://example.com/but.jpg',
        unitPrice: 5000,
        quantity: 6,
      },
      {
        productId: 'p2',
        sku: 'VO-01',
        name: 'Vở 4 ô ly',
        categoryLabel: 'Vở',
        unit: 'Quyển',
        variant: 'Tiêu chuẩn',
        image: 'https://example.com/vo.jpg',
        unitPrice: 12000,
        quantity: 5,
      },
    ],
    subtotal: 90000,
    discountAmount: 0,
    shippingFee: 0,
    extraFees: [{ label: 'Bọc vở', amount: 10000 }],
    extraFeeTotal: 10000,
    paidAmount: 15000,
    total: 100000,
    createdAt: '10/12/2026 10:00',
    createdAtIso: '2026-12-10T03:00:00.000Z',
    isConfirmed: true,
    isDelivered: false,
    isPaid: false,
    status: 'confirmed',
  };

  const oPaid: OrderRecord = {
    ...oUnpaid1,
    id: 'ord-paid',
    orderCode: 'D6C090800 chi Nga',
    isPaid: true,
    status: 'completed',
  };
  const oCancelled: OrderRecord = {
    ...oUnpaid1,
    id: 'ord-cancel',
    orderCode: 'D6C090700 chi Nga',
    status: 'cancelled',
  };
  const oOtherCustomer: OrderRecord = {
    ...oUnpaid1,
    id: 'ord-other',
    customerId: 'cust-b',
    phone: '0988777666',
    orderCode: 'D6C101100 anh Minh',
  };

  assert.equal(doesOrderBelongToCustomer(oUnpaid2, custA), true);
  assert.equal(doesOrderBelongToCustomer(oOtherCustomer, custA), false);

  const mergeable = getCustomerMergeableUnpaidOrders(
    [oUnpaid2, oPaid, oCancelled, oOtherCustomer, oUnpaid1],
    custA,
  );
  assert.deepEqual(
    mergeable.map((o) => o.orderCode),
    ['D6C100900 chi Nga', 'D6C101000 chi Nga'],
  );

  const built = buildMergedUnpaidOrder({
    customer: custA,
    sourceOrders: mergeable,
    now: new Date(2026, 11, 10, 15, 20, 0, 0),
  });

  assert.equal(built.order.note, 'Đơn gộp');
  assert.equal(built.order.isPaid, false);
  assert.equal(built.order.isConfirmed, true);
  assert.equal(built.order.isDelivered, false);
  assert.equal(built.order.status, 'confirmed');
  assert.equal(built.order.customerId, 'cust-a');
  assert.equal(built.order.shippingFee, 0);
  // 20000 + 90000 = 110000 subtotal; source net products = 18000 + 90000 = 108000 => discount 2000
  assert.equal(built.order.subtotal, 110000);
  assert.equal(built.order.discountAmount, 2000);
  // extraFees: 5000 shippingFee folded + 10000 Bọc vở = 15000
  assert.equal(built.order.extraFeeTotal, 15000);
  // total = 110000 - 2000 + 15000 = 123000 = 23000 + 100000
  assert.equal(built.order.total, 123000);
  assert.equal(built.paidAmountAlready, 15000);
  // Combined identical items: 4 + 6 = 10 Bút bi TL
  assert.equal(built.order.items.length, 2);
  assert.equal(
    built.order.items.find((i) => i.productId === 'p1')?.quantity,
    10,
  );
  assert.equal(
    built.order.orderCode.startsWith('D6B101520'),
    true,
  );
});

test('resolveCustomerNameAndPhone preserves cleared phone when allowEmptyPhone is true', () => {
  assert.deepEqual(
    resolveCustomerNameAndPhone({
      fullName: 'Chị Lan CT2',
      phone: '',
      allowEmptyPhone: true,
    }),
    { fullName: 'Chị Lan CT2', phone: '', hasError: false },
  );
  assert.equal(
    resolveCustomerNameAndPhone({
      fullName: '',
      phone: '',
      allowEmptyPhone: true,
    }).hasError,
    true,
  );
  assert.equal(
    resolveCustomerNameAndPhone({
      fullName: 'Chị Lan CT2',
      phone: '123',
      allowEmptyPhone: true,
    }).hasError,
    true,
  );
});

test('shouldHidePosFilterOnCategorySelect keeps filter visible on parent category click and hides on child or all', () => {
  const groups = [
    { id: 'grp-1', name: 'Văn phòng phẩm', count: 10, children: [] },
    { id: 'grp-2', name: 'Đồ chơi', count: 5, children: [] },
  ];
  assert.equal(shouldHidePosFilterOnCategorySelect('Văn phòng phẩm', groups), false);
  assert.equal(shouldHidePosFilterOnCategorySelect('Đồ chơi', groups), false);
  assert.equal(shouldHidePosFilterOnCategorySelect('Bút viết', groups), true);
  assert.equal(shouldHidePosFilterOnCategorySelect('all', groups), true);
});

test('consolidatePurchaseOrderItems merges duplicate rows (same pack and mixed packs) accurately', () => {
  const catalog: Product[] = [
    {
      ...sampleProducts[0],
      id: 'prod-pen',
      sku: 'BUT-01',
      name: 'Bút bi TL',
      unit: 'Hộp',
      baseUnit: 'Cây',
      conversionRate: 10,
      costPrice: 3000,
      price: 5000,
    },
    {
      ...sampleProducts[1],
      id: 'prod-nb',
      sku: 'VO-96',
      name: 'Vở ô ly 96 trang',
      unit: 'Quyển',
      baseUnit: 'Quyển',
      conversionRate: 1,
      costPrice: 6000,
      price: 9000,
    },
  ];

  // Duplicate rows with mixed pack units (1 Hộp x10 @ 35,000 - 5,000 + 5 Cây @ 4,000)
  // Total base qty = 15 Cây; Total net = 30,000 + 20,000 = 50,000
  const sameAndMixed = consolidatePurchaseOrderItems(
    [
      {
        productId: 'prod-pen',
        sku: 'BUT-01',
        productName: 'Bút bi TL',
        unitLabel: 'Hộp',
        conversionFactor: 10,
        quantity: 1,
        unitCost: 35000,
        discountPercent: 14.29,
        discountAmount: 5000,
        netUnitCost: 30000,
        sellingPrice: 5500,
        lineTotal: 30000,
        isNewProduct: false,
      },
      {
        productId: 'prod-nb',
        sku: 'VO-96',
        productName: 'Vở ô ly 96 trang',
        unitLabel: 'Quyển',
        conversionFactor: 1,
        quantity: 4,
        unitCost: 6000,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 6000,
        sellingPrice: 9000,
        lineTotal: 24000,
        isNewProduct: false,
      },
      {
        productId: 'prod-pen',
        sku: 'BUT-01',
        productName: 'Bút bi TL',
        unitLabel: 'Cây',
        conversionFactor: 1,
        quantity: 5,
        unitCost: 4000,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 4000,
        sellingPrice: 6000,
        lineTotal: 20000,
        isNewProduct: false,
      },
      {
        productId: 'prod-nb',
        sku: 'VO-96',
        productName: 'Vở ô ly 96 trang',
        unitLabel: 'Quyển',
        conversionFactor: 1,
        quantity: 6,
        unitCost: 7000,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 7000,
        sellingPrice: 9500,
        lineTotal: 42000,
        isNewProduct: false,
      },
    ],
    catalog,
  );

  assert.equal(sameAndMixed.rawRowCount, 4);
  assert.equal(sameAndMixed.mergedDuplicateGroupsCount, 2);
  assert.equal(sameAndMixed.items.length, 2);

  const mergedPen = sameAndMixed.items[0];
  assert.equal(mergedPen.conversionFactor, 1);
  assert.equal(mergedPen.unitLabel, 'Cây');
  assert.equal(mergedPen.quantity, 15);
  assert.equal(mergedPen.lineTotal, 50000);
  assert.equal(mergedPen.sellingPrice, 6000);

  const mergedNb = sameAndMixed.items[1];
  assert.equal(mergedNb.conversionFactor, 1);
  assert.equal(mergedNb.quantity, 10);
  // 24,000 + 42,000 = 66,000 -> avg 6,600
  assert.equal(mergedNb.unitCost, 6600);
  assert.equal(mergedNb.netUnitCost, 6600);
  assert.equal(mergedNb.lineTotal, 66000);
  assert.equal(mergedNb.sellingPrice, 9500);
});

test('analyzePurchaseCompletionSummary computes effective cost (gross - discount) and flags >5% cost increase or <10% profit margin', () => {
  const catalog: Product[] = [
    {
      ...sampleProducts[0],
      id: 'p-exact5',
      sku: 'SKU-5',
      name: 'Mặt hàng tăng đúng 5%',
      costPrice: 10000,
      price: 20000,
    },
    {
      ...sampleProducts[1],
      id: 'p-cost-up',
      sku: 'SKU-UP',
      name: 'Mặt hàng tăng trên 5% + biên LN thấp',
      costPrice: 10000,
      price: 11500,
    },
    {
      ...sampleProducts[2],
      id: 'p-exact10-margin',
      sku: 'SKU-10M',
      name: 'Mặt hàng biên LN đúng 10%',
      costPrice: 9000,
      price: 10000,
    },
    {
      ...sampleProducts[0],
      id: 'p-discount-safe',
      sku: 'SKU-DISC',
      name: 'Mặt hàng giảm giá kéo giá nhập tính xuống an toàn',
      costPrice: 10000,
      price: 15000,
    },
  ];
  const latestCostMap = new Map<string, number>();

  const summary = analyzePurchaseCompletionSummary({
    items: [
      // +5% exact -> should NOT trigger >5% alert; margin = (20000-10500)/20000 = 47.5% -> NO alert
      {
        productId: 'p-exact5',
        sku: 'SKU-5',
        productName: 'Mặt hàng tăng đúng 5%',
        unitLabel: 'Cái',
        conversionFactor: 1,
        quantity: 2,
        unitCost: 10500,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 10500,
        sellingPrice: 20000,
        lineTotal: 21000,
        isNewProduct: false,
      },
      // +6% cost increase (10600 vs 10000) AND margin = (11500-10600)/11500 = 7.83% (<10%)
      // Counts as 1 alerted item in alertItemCount, 1 in costIncreaseAlertCount, 1 in lowMarginAlertCount
      {
        productId: 'p-cost-up',
        sku: 'SKU-UP',
        productName: 'Mặt hàng tăng trên 5% + biên LN thấp',
        unitLabel: 'Cái',
        conversionFactor: 1,
        quantity: 5,
        unitCost: 10600,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 10600,
        sellingPrice: 11500,
        lineTotal: 53000,
        isNewProduct: false,
      },
      // Margin exact 10%: (10000-9000)/10000 = 10% -> NOT <10%
      {
        productId: 'p-exact10-margin',
        sku: 'SKU-10M',
        productName: 'Mặt hàng biên LN đúng 10%',
        unitLabel: 'Cái',
        conversionFactor: 1,
        quantity: 3,
        unitCost: 9000,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 9000,
        sellingPrice: 10000,
        lineTotal: 27000,
        isNewProduct: false,
      },
      // Gross unitCost = 12000 (+20%), discount = 2000/unit -> Tổng giá nhập 24000 - Tổng giảm 4000 = 20000 => 10000/đv (+0%)
      {
        productId: 'p-discount-safe',
        sku: 'SKU-DISC',
        productName: 'Mặt hàng giảm giá kéo giá nhập tính xuống an toàn',
        unitLabel: 'Cái',
        conversionFactor: 1,
        quantity: 2,
        unitCost: 12000,
        discountPercent: 16.67,
        discountAmount: 2000,
        netUnitCost: 10000,
        sellingPrice: 15000,
        lineTotal: 20000,
        isNewProduct: false,
      },
    ],
    extraFees: [{ label: 'Vận chuyển', amount: 5000 }],
    products: catalog,
    latestCostMap,
  });

  assert.equal(summary.alertItemCount, 1);
  assert.equal(summary.costIncreaseAlertCount, 1);
  assert.equal(summary.lowMarginAlertCount, 1);
  assert.equal(summary.itemsAnalysis[0]?.isCostIncreaseAlert, false);
  assert.equal(summary.itemsAnalysis[0]?.hasAlert, false);
  assert.equal(summary.itemsAnalysis[1]?.isCostIncreaseAlert, true);
  assert.equal(summary.itemsAnalysis[1]?.isLowMarginAlert, true);
  assert.equal(summary.itemsAnalysis[1]?.hasAlert, true);
  assert.equal(summary.itemsAnalysis[2]?.isLowMarginAlert, false);
  assert.equal(summary.itemsAnalysis[2]?.hasAlert, false);
  assert.equal(summary.itemsAnalysis[3]?.totalGrossCost, 24000);
  assert.equal(summary.itemsAnalysis[3]?.totalDiscountAmount, 4000);
  assert.equal(summary.itemsAnalysis[3]?.netTotalCost, 20000);
  assert.equal(summary.itemsAnalysis[3]?.effectiveBaseImportCost, 10000);
  assert.equal(summary.itemsAnalysis[3]?.hasAlert, false);
  assert.equal(summary.totalAmount, 21000 + 53000 + 27000 + 20000 + 5000);
});

test('getVisibleOrderQuickPresets returns exact ordered buttons (Hôm nay, 3 ngày, 1 tuần, 1 tháng) and hides 1 tháng for staff', () => {
  assert.deepEqual(getVisibleOrderQuickPresets('admin'), [
    { id: 'today', label: 'Hôm nay' },
    { id: '3d', label: '3 ngày' },
    { id: '7d', label: '1 tuần' },
    { id: '1m', label: '1 tháng' },
  ]);

  assert.deepEqual(getVisibleOrderQuickPresets('manager'), [
    { id: 'today', label: 'Hôm nay' },
    { id: '3d', label: '3 ngày' },
    { id: '7d', label: '1 tuần' },
    { id: '1m', label: '1 tháng' },
  ]);

  assert.deepEqual(getVisibleOrderQuickPresets('staff'), [
    { id: 'today', label: 'Hôm nay' },
    { id: '3d', label: '3 ngày' },
    { id: '7d', label: '1 tuần' },
  ]);
});

test('buildOrderCustomerMergeLookup identifies customers with more than 1 unpaid order across customerId and phone fallback', () => {
  const customers = [
    {
      id: 'cust-lan',
      phone: '0912345678',
      fullName: 'Chị Lan',
      defaultAddress: 'P1205 CT2 Green Star',
      notes: '',
      totalOrders: 3,
      totalSpent: 15000,
      lastOrderAt: '',
    },
    {
      id: 'cust-single',
      phone: '0988777666',
      fullName: 'Anh Hùng',
      defaultAddress: 'Số 10',
      notes: '',
      totalOrders: 2,
      totalSpent: 50000,
      lastOrderAt: '',
    },
  ];

  const orders: OrderRecord[] = [
    {
      id: 'o-lan-1',
      orderCode: 'DH-1206-1324-AB',
      customerId: null,
      createdAt: '20:24 06/12/2026',
      createdAtIso: '2026-12-06T13:24:00.000Z',
      customerName: 'Chị Lan',
      phone: '0912345678',
      deliveryMethod: 'delivery',
      address: 'P1205 CT2 Green Star',
      note: '',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 5000,
      discountAmount: 0,
      shippingFee: 0,
      total: 5000,
      status: 'pending',
      isConfirmed: false,
      isDelivered: false,
      isPaid: false,
    },
    {
      id: 'o-lan-2',
      orderCode: 'DH-1206-1325-AB',
      customerId: 'cust-lan',
      createdAt: '20:25 06/12/2026',
      createdAtIso: '2026-12-06T13:25:00.000Z',
      customerName: 'Chị Lan',
      phone: '0912345678',
      deliveryMethod: 'delivery',
      address: 'P1205 CT2 Green Star',
      note: '',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 5000,
      discountAmount: 0,
      shippingFee: 0,
      total: 5000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: false,
    },
    {
      id: 'o-lan-cancelled',
      orderCode: 'DH-1206-1326-AB',
      customerId: 'cust-lan',
      createdAt: '20:26 06/12/2026',
      createdAtIso: '2026-12-06T13:26:00.000Z',
      customerName: 'Chị Lan',
      phone: '0912345678',
      deliveryMethod: 'delivery',
      address: 'P1205 CT2 Green Star',
      note: '',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 7000,
      discountAmount: 0,
      shippingFee: 0,
      total: 7000,
      status: 'cancelled',
      isConfirmed: false,
      isDelivered: false,
      isPaid: false,
    },
    // Customer with only 1 unpaid order + 1 paid order -> should NOT show merge
    {
      id: 'o-single-1',
      orderCode: 'DH-1206-1400-CD',
      customerId: 'cust-single',
      createdAt: '20:30 06/12/2026',
      createdAtIso: '2026-12-06T13:30:00.000Z',
      customerName: 'Anh Hùng',
      phone: '0988777666',
      deliveryMethod: 'pickup',
      address: 'Tại quầy',
      note: '',
      paymentMethod: 'cash',
      items: [],
      subtotal: 20000,
      discountAmount: 0,
      shippingFee: 0,
      total: 20000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: true,
      isPaid: false,
    },
    {
      id: 'o-single-2',
      orderCode: 'DH-1206-1401-CD',
      customerId: 'cust-single',
      createdAt: '20:31 06/12/2026',
      createdAtIso: '2026-12-06T13:31:00.000Z',
      customerName: 'Anh Hùng',
      phone: '0988777666',
      deliveryMethod: 'pickup',
      address: 'Tại quầy',
      note: '',
      paymentMethod: 'cash',
      items: [],
      subtotal: 30000,
      discountAmount: 0,
      shippingFee: 0,
      total: 30000,
      status: 'completed',
      isConfirmed: true,
      isDelivered: true,
      isPaid: true,
    },
    // Phone-only customer without row in customers table -> still detected with 2 unpaid orders
    {
      id: 'o-phone-1',
      orderCode: 'DH-1206-1500-EF',
      customerId: null,
      createdAt: '20:40 06/12/2026',
      createdAtIso: '2026-12-06T13:40:00.000Z',
      customerName: 'Cô Hoa',
      phone: '0901112223',
      deliveryMethod: 'pickup',
      address: '',
      note: '',
      paymentMethod: 'cash',
      items: [],
      subtotal: 12000,
      discountAmount: 0,
      shippingFee: 0,
      total: 12000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: false,
    },
    {
      id: 'o-phone-2',
      orderCode: 'DH-1206-1501-EF',
      customerId: null,
      createdAt: '20:45 06/12/2026',
      createdAtIso: '2026-12-06T13:45:00.000Z',
      customerName: 'Cô Hoa',
      phone: '0901112223',
      deliveryMethod: 'pickup',
      address: '',
      note: '',
      paymentMethod: 'cash',
      items: [],
      subtotal: 18000,
      discountAmount: 0,
      shippingFee: 0,
      total: 18000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: false,
    },
    // Anonymous walk-in orders with empty phone and no customerId -> never grouped
    {
      id: 'o-anon-1',
      orderCode: 'DH-1206-1600-GH',
      customerId: null,
      createdAt: '21:00 06/12/2026',
      createdAtIso: '2026-12-06T14:00:00.000Z',
      customerName: 'Khách lẻ',
      phone: '',
      deliveryMethod: 'pickup',
      address: '',
      note: '',
      paymentMethod: 'cash',
      items: [],
      subtotal: 10000,
      discountAmount: 0,
      shippingFee: 0,
      total: 10000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: false,
    },
    {
      id: 'o-anon-2',
      orderCode: 'DH-1206-1601-GH',
      customerId: null,
      createdAt: '21:05 06/12/2026',
      createdAtIso: '2026-12-06T14:05:00.000Z',
      customerName: 'Khách lẻ',
      phone: '',
      deliveryMethod: 'pickup',
      address: '',
      note: '',
      paymentMethod: 'cash',
      items: [],
      subtotal: 10000,
      discountAmount: 0,
      shippingFee: 0,
      total: 10000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: false,
    },
  ];

  const lookup = buildOrderCustomerMergeLookup(orders, customers);

  const lan1 = lookup.get('o-lan-1');
  const lan2 = lookup.get('o-lan-2');
  assert.ok(lan1);
  assert.ok(lan2);
  assert.equal(lan1.customer.id, 'cust-lan');
  assert.deepEqual(
    lan1.unpaidOrders.map((o) => o.orderCode),
    ['DH-1206-1324-AB', 'DH-1206-1325-AB'],
  );
  assert.equal(lan1.totalRemainingDebt, 5000);
  assert.equal(lookup.has('o-lan-cancelled'), false);

  assert.equal(lookup.has('o-single-1'), false);
  assert.equal(lookup.has('o-single-2'), false);

  const phone1 = lookup.get('o-phone-1');
  assert.ok(phone1);
  assert.equal(phone1.unpaidOrders.length, 2);
  assert.equal(phone1.totalRemainingDebt, 30000);
  const mergedPhoneOrder = buildMergedUnpaidOrder({
    customer: phone1.customer,
    sourceOrders: phone1.unpaidOrders,
  });
  assert.equal(mergedPhoneOrder.order.customerId, null);

  assert.equal(lookup.has('o-anon-1'), false);
  assert.equal(lookup.has('o-anon-2'), false);
});

test('consolidatePurchaseOrderItems computes weighted average unitCost, weighted average discountAmount, and total quantity', () => {
  const catalog: Product[] = [
    {
      ...sampleProducts[0],
      id: 'prod-avg',
      sku: 'AVG-01',
      name: 'Bút dạ quang',
      unit: 'Cây',
      baseUnit: 'Cây',
      conversionRate: 1,
      costPrice: 5000,
      price: 10000,
    },
  ];

  // Row 1: 2 Cây @ 10,000đ - 1,000đ/cây (10%) => gross 20,000, discount 2,000, net 18,000
  // Row 2: 3 Cây @ 15,000đ - 2,000đ/cây => gross 45,000, discount 6,000, net 39,000
  // Merged: qty = 5, avgUnitCost = 65,000/5 = 13,000, avgDiscountAmount = 8,000/5 = 1,600, netUnitCost = 11,400, lineTotal = 57,000
  const result = consolidatePurchaseOrderItems(
    [
      {
        productId: 'prod-avg',
        sku: 'AVG-01',
        productName: 'Bút dạ quang',
        unitLabel: 'Cây',
        conversionFactor: 1,
        quantity: 2,
        unitCost: 10000,
        discountPercent: 10,
        discountAmount: 0,
        netUnitCost: 9000,
        sellingPrice: 10000,
        lineTotal: 18000,
        isNewProduct: false,
      },
      {
        productId: 'prod-avg',
        sku: 'AVG-01',
        productName: 'Bút dạ quang',
        unitLabel: 'Cây',
        conversionFactor: 1,
        quantity: 3,
        unitCost: 15000,
        discountPercent: 13.33,
        discountAmount: 2000,
        netUnitCost: 13000,
        sellingPrice: 10000,
        lineTotal: 39000,
        isNewProduct: false,
      },
    ],
    catalog,
  );

  assert.equal(result.rawRowCount, 2);
  assert.equal(result.mergedDuplicateGroupsCount, 1);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].quantity, 5);
  assert.equal(result.items[0].unitCost, 13000);
  assert.equal(result.items[0].discountAmount, 1600);
  assert.equal(result.items[0].netUnitCost, 11400);
  assert.equal(result.items[0].lineTotal, 57000);
});

test('canPermanentlyDeleteDeletedOrdersForRole allows admin only', () => {
  assert.equal(canPermanentlyDeleteDeletedOrdersForRole('admin'), true);
  assert.equal(canPermanentlyDeleteDeletedOrdersForRole('manager'), false);
  assert.equal(canPermanentlyDeleteDeletedOrdersForRole('staff'), false);
  assert.equal(canPermanentlyDeleteDeletedOrdersForRole(undefined), false);
  assert.equal(canPermanentlyDeleteDeletedOrdersForRole(null), false);
});

test('resolvePosTabUnpaidMergeInfo handles active POS tab plus existing unpaid orders cleanly', () => {
  const customerLan: CustomerRecord = {
    id: 'cust-lan',
    phone: '0912345678',
    fullName: 'Chị Lan',
    defaultAddress: 'CT2 Green Star',
    notes: '',
    totalOrders: 2,
    totalSpent: 0,
    lastOrderAt: '',
  };

  const existingOrders: OrderRecord[] = [
    {
      id: 'ord-lan-1',
      orderCode: 'DH-1208-0900-LAN',
      customerId: 'cust-lan',
      createdAt: '09:00 08/12/2026',
      createdAtIso: '2026-12-08T02:00:00.000Z',
      customerName: 'Chị Lan',
      phone: '0912345678',
      deliveryMethod: 'delivery',
      address: 'CT2 Green Star',
      note: '',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 50000,
      discountAmount: 0,
      shippingFee: 0,
      paidAmount: 10000,
      total: 50000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: false,
    },
    {
      id: 'ord-lan-2',
      orderCode: 'DH-1208-0930-LAN',
      customerId: 'cust-lan',
      createdAt: '09:30 08/12/2026',
      createdAtIso: '2026-12-08T02:30:00.000Z',
      customerName: 'Chị Lan',
      phone: '0912345678',
      deliveryMethod: 'delivery',
      address: 'CT2 Green Star',
      note: '',
      paymentMethod: 'transfer',
      items: [],
      subtotal: 30000,
      discountAmount: 0,
      shippingFee: 0,
      paidAmount: 0,
      total: 30000,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: false,
      isPaid: false,
    },
  ];

  // 1) New draft tab with items + only 1 existing unpaid order => merge active + existing
  const newDraftWithOneExisting = resolvePosTabUnpaidMergeInfo({
    activeTab: {
      ...createNewPosTab(1),
      customerId: 'cust-lan',
      customerName: 'Chị Lan',
      phone: '0912345678',
      items: [
        {
          productId: 'p1',
          sku: 'SKU-1',
          name: 'Vở ô ly',
          categoryLabel: 'Vở',
          unit: 'Quyển',
          variant: 'Tiêu chuẩn',
          unitPrice: 12000,
          quantity: 2,
          image: '',
        },
      ],
    },
    selectedCustomer: customerLan,
    orders: [existingOrders[0]],
    customers: [customerLan],
    activeTabTotal: 24000,
  });
  assert.ok(newDraftWithOneExisting);
  assert.equal(newDraftWithOneExisting.includeActiveTab, true);
  assert.equal(newDraftWithOneExisting.totalOrderCount, 2);
  assert.equal(newDraftWithOneExisting.existingUnpaidOrders.length, 1);
  assert.equal(newDraftWithOneExisting.totalCombinedAmount, 74000);
  assert.equal(newDraftWithOneExisting.totalRemainingDebt, 64000);

  // 2) Active tab is editing ord-lan-1 while ord-lan-2 also exists => no duplicate self
  const editingExisting = resolvePosTabUnpaidMergeInfo({
    activeTab: {
      ...createNewPosTab(1),
      sourceOrderId: 'ord-lan-1',
      sourceOrderCode: 'DH-1208-0900-LAN',
      orderCode: 'DH-1208-0900-LAN',
      customerId: 'cust-lan',
      customerName: 'Chị Lan',
      phone: '0912345678',
      items: [
        {
          productId: 'p1',
          sku: 'SKU-1',
          name: 'Vở ô ly',
          categoryLabel: 'Vở',
          unit: 'Quyển',
          variant: 'Tiêu chuẩn',
          unitPrice: 55000,
          quantity: 1,
          image: '',
        },
      ],
    },
    selectedCustomer: customerLan,
    activeSourceOrder: existingOrders[0],
    orders: existingOrders,
    customers: [customerLan],
    activeTabTotal: 55000,
  });
  assert.ok(editingExisting);
  assert.equal(editingExisting.includeActiveTab, true);
  assert.deepEqual(
    editingExisting.existingUnpaidOrders.map((o) => o.orderCode),
    ['DH-1208-0930-LAN'],
  );
  assert.equal(editingExisting.totalOrderCount, 2);
  assert.equal(editingExisting.totalCombinedAmount, 85000);
  // Active tab has 10,000 paid from activeSourceOrder => 45k + 30k = 75k
  assert.equal(editingExisting.totalRemainingDebt, 75000);

  // 3) Blank tab + 2 existing unpaid orders => merge existing only (includeActiveTab: false)
  const blankTabTwoExisting = resolvePosTabUnpaidMergeInfo({
    activeTab: {
      ...createNewPosTab(1),
      customerId: 'cust-lan',
      customerName: 'Chị Lan',
      phone: '0912345678',
      items: [],
    },
    selectedCustomer: customerLan,
    orders: existingOrders,
    customers: [customerLan],
    activeTabTotal: 0,
  });
  assert.ok(blankTabTwoExisting);
  assert.equal(blankTabTwoExisting.includeActiveTab, false);
  assert.equal(blankTabTwoExisting.totalOrderCount, 2);
  assert.equal(blankTabTwoExisting.totalCombinedAmount, 80000);
  assert.equal(blankTabTwoExisting.totalRemainingDebt, 70000);

  // 4) Blank tab + only 1 existing unpaid order => null (cannot merge 1 order)
  const onlyOneUnpaid = resolvePosTabUnpaidMergeInfo({
    activeTab: {
      ...createNewPosTab(1),
      customerId: 'cust-lan',
      customerName: 'Chị Lan',
      phone: '0912345678',
      items: [],
    },
    selectedCustomer: customerLan,
    orders: [existingOrders[0]],
    customers: [customerLan],
    activeTabTotal: 0,
  });
  assert.equal(onlyOneUnpaid, null);

  // 5) Anonymous walk-in draft => null
  const anonymousTab = resolvePosTabUnpaidMergeInfo({
    activeTab: {
      ...createNewPosTab(1),
      customerName: 'Khách lẻ',
      phone: '',
      items: [
        {
          productId: 'p1',
          sku: 'SKU-1',
          name: 'Vở ô ly',
          categoryLabel: 'Vở',
          unit: 'Quyển',
          variant: 'Tiêu chuẩn',
          unitPrice: 12000,
          quantity: 1,
          image: '',
        },
      ],
    },
    orders: existingOrders,
    customers: [customerLan],
    activeTabTotal: 12000,
  });
  assert.equal(anonymousTab, null);
});

test('Vietnamese number formatting helpers use dots for thousands/millions/billions and commas for decimals', () => {
  assert.equal(formatVnNumber(0), '0');
  assert.equal(formatVnNumber(-0), '0');
  assert.equal(formatVnNumber(1234567), '1.234.567');
  assert.equal(formatVnNumber(1234567890), '1.234.567.890');
  assert.equal(formatVnNumber(1234.56), '1.234,56');
  assert.equal(formatVnNumber(-9876543.21), '-9.876.543,21');
  assert.equal(
    formatVnNumber(12.5, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    '12,50',
  );
  assert.equal(formatVnNumber('invalid'), '0');

  assert.equal(formatVnd(1250000), '1.250.000₫');
  assert.equal(formatPrintNumber(95000), '95.000');
  assert.equal(formatPrintNumber(1234567), '1.234.567');

  assert.equal(formatStockQuantity(5), '005');
  assert.equal(formatStockQuantity(1.5), '001,5');
  assert.equal(formatStockQuantity(1250.5), '1.250,5');
  assert.equal(formatStockQuantity(-1250.25), '-1.250,25');

  assert.equal(formatCleanStockCount(1250), '1.250');
  assert.equal(formatCleanStockCount(1250.75), '1.250,75');
});

test('purchase item identity classifies new products strictly by SKU/barcode and flags catalog conflicts', () => {
  const catalogWithBarcodes: Product[] = [
    {
      ...sampleProducts[0],
      barcode: '8931111111111',
    },
    {
      ...sampleProducts[1],
      barcode: '8932222222222',
    },
  ];

  // 1) New SKU & new barcode with SAME name as existing product => strictly NEW product (no name-only match)
  const newDespiteSameName = resolvePurchaseItemIdentity(
    {
      sku: 'NEW-001',
      barcode: '8939999999999',
      productName: 'Vở ô ly 96 trang giấy dày',
    },
    catalogWithBarcodes,
  );
  assert.equal(newDespiteSameName.isNewProduct, true);
  assert.equal(newDespiteSameName.matchedProduct, null);
  assert.equal(newDespiteSameName.hasCatalogConflict, false);
  assert.equal(newDespiteSameName.conflictReason, null);

  // 2) Exact SKU match + whitespace/case equivalent name => existing product, no conflict
  const exactMatch = resolvePurchaseItemIdentity(
    {
      sku: 'vpp-001',
      barcode: '8931111111111',
      productName: '  vở ô ly   96 trang giấy dày ',
    },
    catalogWithBarcodes,
  );
  assert.equal(exactMatch.isNewProduct, false);
  assert.equal(exactMatch.matchedProduct?.id, 'p1');
  assert.equal(exactMatch.hasCatalogConflict, false);

  // 3) Matching SKU + differing name => name_mismatch conflict until confirmed
  const skuNameConflict = resolvePurchaseItemIdentity(
    {
      sku: 'VPP-001',
      barcode: '',
      productName: 'Vở ô ly loại mới',
    },
    catalogWithBarcodes,
  );
  assert.equal(skuNameConflict.isNewProduct, false);
  assert.equal(skuNameConflict.matchedProduct?.id, 'p1');
  assert.equal(skuNameConflict.hasCatalogConflict, true);
  assert.equal(skuNameConflict.conflictReason, 'name_mismatch');
  assert.equal(skuNameConflict.canConfirmExistingProduct, true);

  const confirmedNameOverride = resolvePurchaseItemIdentity(
    {
      sku: 'VPP-001',
      barcode: '',
      productName: 'Vở ô ly loại mới',
      identityConfirmed: true,
    },
    catalogWithBarcodes,
  );
  assert.equal(confirmedNameOverride.hasCatalogConflict, false);
  assert.equal(confirmedNameOverride.matchedProduct?.id, 'p1');

  // 4) Matching barcode + differing name => name_mismatch
  const barcodeNameConflict = resolvePurchaseItemIdentity(
    {
      sku: '',
      barcode: '8932222222222',
      productName: 'Bút bi nước Thiên Long mới',
    },
    catalogWithBarcodes,
  );
  assert.equal(barcodeNameConflict.isNewProduct, false);
  assert.equal(barcodeNameConflict.matchedProduct?.id, 'p2');
  assert.equal(barcodeNameConflict.hasCatalogConflict, true);
  assert.equal(barcodeNameConflict.conflictReason, 'name_mismatch');

  // 5) Matching SKU + differing barcode => barcode_mismatch_for_existing_sku
  const wrongBarcodeForSku = resolvePurchaseItemIdentity(
    {
      sku: 'VPP-001',
      barcode: '8930000000000',
      productName: 'Vở ô ly 96 trang giấy dày',
    },
    catalogWithBarcodes,
  );
  assert.equal(wrongBarcodeForSku.hasCatalogConflict, true);
  assert.equal(
    wrongBarcodeForSku.conflictReason,
    'barcode_mismatch_for_existing_sku',
  );
  assert.equal(wrongBarcodeForSku.canConfirmExistingProduct, true);

  // 6) Matching barcode + differing SKU => sku_mismatch_for_existing_barcode
  const wrongSkuForBarcode = resolvePurchaseItemIdentity(
    {
      sku: 'CUSTOM-SKU-999',
      barcode: '8931111111111',
      productName: 'Vở ô ly 96 trang giấy dày',
    },
    catalogWithBarcodes,
  );
  assert.equal(wrongSkuForBarcode.hasCatalogConflict, true);
  assert.equal(
    wrongSkuForBarcode.conflictReason,
    'sku_mismatch_for_existing_barcode',
  );

  // 7) SKU matches product A while barcode matches product B => split conflict (cannot confirm as single product)
  const splitConflict = resolvePurchaseItemIdentity(
    {
      sku: 'VPP-001',
      barcode: '8932222222222',
      productName: 'Vở ô ly 96 trang giấy dày',
    },
    catalogWithBarcodes,
  );
  assert.equal(splitConflict.hasCatalogConflict, true);
  assert.equal(splitConflict.conflictReason, 'sku_barcode_split_conflict');
  assert.equal(splitConflict.matchedProduct?.id, 'p1');
  assert.equal(splitConflict.secondaryMatchedProduct?.id, 'p2');
  assert.equal(splitConflict.canConfirmExistingProduct, false);

  // 8) New barcode entered without SKU => missing_sku_for_new_product
  const newBarcodeMissingSku = resolvePurchaseItemIdentity(
    {
      sku: '',
      barcode: '8937777777777',
      productName: 'Sáp màu 12 cây',
    },
    catalogWithBarcodes,
  );
  assert.equal(newBarcodeMissingSku.isNewProduct, true);
  assert.equal(newBarcodeMissingSku.hasCatalogConflict, true);
  assert.equal(
    newBarcodeMissingSku.conflictReason,
    'missing_sku_for_new_product',
  );
});

test('evaluatePurchaseDraftConflicts detects intra-PO duplicate SKU/barcode conflicts with differing names or codes', () => {
  const baseRow = {
    unitLabel: 'Cái',
    conversionFactor: 1,
    quantity: 5,
    unitCost: 10000,
    discountPercent: 0,
    discountAmount: 0,
    netUnitCost: 10000,
    sellingPrice: 15000,
    lineTotal: 50000,
    isNewProduct: true,
  };

  // Same new SKU on 2 rows with DIFFERENT product names => flagged!
  const dupSkuDiffName = evaluatePurchaseDraftConflicts(
    [
      {
        ...baseRow,
        productId: '',
        sku: 'NEW-100',
        barcode: '893100',
        productName: 'Bút dạ quang vàng',
      },
      {
        ...baseRow,
        productId: '',
        sku: 'NEW-100',
        barcode: '893100',
        productName: 'Bút dạ quang xanh',
      },
    ],
    sampleProducts,
  );
  assert.equal(dupSkuDiffName.length, 1);
  assert.equal(dupSkuDiffName[0].rowIndex, 1);
  assert.equal(
    dupSkuDiffName[0].reason,
    'po_duplicate_code_different_name',
  );
  assert.equal(dupSkuDiffName[0].peerRowIndex, 0);

  // Same new SKU on 2 rows with SAME name but different barcode => mismatched pair!
  const dupSkuDiffBarcode = evaluatePurchaseDraftConflicts(
    [
      {
        ...baseRow,
        productId: '',
        sku: 'NEW-100',
        barcode: '893100',
        productName: 'Bút dạ quang vàng',
      },
      {
        ...baseRow,
        productId: '',
        sku: 'NEW-100',
        barcode: '893200',
        productName: 'Bút dạ quang vàng',
      },
    ],
    sampleProducts,
  );
  assert.equal(dupSkuDiffBarcode.length, 1);
  assert.equal(
    dupSkuDiffBarcode[0].reason,
    'po_duplicate_code_mismatch',
  );

  // Same new SKU, same barcode, same name => valid duplicate rows (eligible for merge on completion)
  const validSameRows = evaluatePurchaseDraftConflicts(
    [
      {
        ...baseRow,
        productId: '',
        sku: 'NEW-100',
        barcode: '893100',
        productName: 'Bút dạ quang vàng',
      },
      {
        ...baseRow,
        productId: '',
        sku: 'NEW-100',
        barcode: '893100',
        productName: 'Bút dạ quang vàng',
      },
    ],
    sampleProducts,
  );
  assert.equal(validSameRows.length, 0);
});

test('parsePurchaseImportWorkbook skips name-only matching and preserves barcode + conflicts', () => {
  const csvContent =
    '\uFEFFSố thứ tự,Mã hàng,Mã vạch,Tên hàng,Số lượng cần nhập,Giá nhập lần trước,Thành tiền\n' +
    '1,NEW-SAME-NAME,8938888888,Vở ô ly 96 trang giấy dày,10,9000,90000\n' +
    '2,VPP-002,,Bút gel tím 0.5mm,5,4500,22500\n';

  const result = parsePurchaseImportWorkbook(
    csvContent,
    'kiem-tra-ma.csv',
    sampleProducts,
  );

  assert.equal(result.errorMessage, undefined);
  assert.equal(result.items.length, 2);
  // Row 1 has new SKU + new barcode even though name matches sampleProducts[0] -> strictly NEW product
  assert.equal(result.items[0].isNewProduct, true);
  assert.equal(result.items[0].productId, '');
  assert.equal(result.items[0].sku, 'NEW-SAME-NAME');
  assert.equal(result.items[0].barcode, '8938888888');
  assert.equal(result.items[0].newProductBarcode, '8938888888');
  // Row 2 matched VPP-002 by SKU, preserves imported differing name & flags 1 conflict
  assert.equal(result.items[1].isNewProduct, false);
  assert.equal(result.items[1].productId, 'p2');
  assert.equal(result.items[1].productName, 'Bút gel tím 0.5mm');
  assert.equal(result.matchedCount, 1);
  assert.equal(result.newProductCount, 1);
  assert.equal(result.conflictCount, 1);
});

test('consolidatePurchaseOrderItems preserves barcode and respects confirmed custom name', () => {
  const merged = consolidatePurchaseOrderItems(
    [
      {
        productId: 'p1',
        sku: 'VPP-001',
        barcode: '8931111111111',
        productName: 'Vở ô ly (tên hóa đơn)',
        identityConfirmed: true,
        unitLabel: 'Quyển',
        conversionFactor: 1,
        quantity: 4,
        unitCost: 8000,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 8000,
        sellingPrice: 12000,
        lineTotal: 32000,
        isNewProduct: false,
      },
      {
        productId: 'p1',
        sku: 'VPP-001',
        barcode: '8931111111111',
        productName: 'Vở ô ly 96 trang giấy dày',
        identityConfirmed: true,
        unitLabel: 'Quyển',
        conversionFactor: 1,
        quantity: 6,
        unitCost: 9000,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 9000,
        sellingPrice: 12000,
        lineTotal: 54000,
        isNewProduct: false,
      },
    ],
    sampleProducts,
  );

  assert.equal(merged.items.length, 1);
  assert.equal(merged.mergedDuplicateGroupsCount, 1);
  assert.equal(merged.items[0].barcode, '8931111111111');
  assert.equal(merged.items[0].productName, 'Vở ô ly (tên hóa đơn)');
  assert.equal(merged.items[0].quantity, 10);
});

test('parsePurchaseImportWorkbook handles SKU-only, barcode-only, SKU header variants, and numeric barcodes cleanly', () => {
  const catalogWithBarcodes: Product[] = [
    {
      ...sampleProducts[0],
      barcode: '8935001800001',
    },
    {
      ...sampleProducts[1],
      barcode: '8935001800002',
    },
  ];

  // 1) File with "Mã hàng (SKU)" header & title banner row, missing barcode -> auto-fills barcode from catalog
  const sheetMatrix = [
    ['PHIẾU NHẬP HÀNG', '', '', ''],
    ['Ngày: 10/12/2026', '', '', ''],
    ['Mã hàng (SKU)', 'Tên hàng hóa', 'SL', 'Đơn giá nhập'],
    ['vpp-001', 'Vở ô ly 96 trang giấy dày', 10, 7500],
    ['NEW-SKU-01', 'Sản phẩm mới hoàn toàn', 4, 15000],
  ];
  const ws1 = XLSX.utils.aoa_to_sheet(sheetMatrix);
  const wb1 = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb1, ws1, 'Nhap');
  const buf1 = XLSX.write(wb1, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const skuOnlyRes = parsePurchaseImportWorkbook(
    buf1,
    'nhap-chi-co-ma-hang.xlsx',
    catalogWithBarcodes,
  );
  assert.equal(skuOnlyRes.errorMessage, undefined);
  assert.equal(skuOnlyRes.items.length, 2);
  assert.equal(skuOnlyRes.conflictCount, 0);
  // Row 0 matched by SKU -> canonical SKU + auto-filled barcode from catalog
  assert.equal(skuOnlyRes.items[0].productId, 'p1');
  assert.equal(skuOnlyRes.items[0].sku, 'VPP-001');
  assert.equal(skuOnlyRes.items[0].barcode, '8935001800001');
  // Row 1 is new -> keeps exact SKU from Mã hàng (SKU) column (NOT IMP-...)
  assert.equal(skuOnlyRes.items[1].isNewProduct, true);
  assert.equal(skuOnlyRes.items[1].sku, 'NEW-SKU-01');
  assert.equal(skuOnlyRes.items[1].barcode, undefined);

  // 2) File with ONLY "Mã vạch (Barcode)" (numeric & string) -> auto-fills SKU for matched items, leaves SKU blank + flags conflict for new item
  const barcodeSheetMatrix = [
    ['Mã vạch (Barcode)', 'Tên hàng', 'Số lượng', 'Đơn giá'],
    [8935001800002, 'Bút gel mực xanh 0.5mm', 20, 4200],
    ['8939999888777', 'Kéo văn phòng mới', 6, 12000],
  ];
  const ws2 = XLSX.utils.aoa_to_sheet(barcodeSheetMatrix);
  const wb2 = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb2, ws2, 'BarcodeOnly');
  const buf2 = XLSX.write(wb2, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const barcodeOnlyRes = parsePurchaseImportWorkbook(
    buf2,
    'nhap-chi-co-ma-vach.xlsx',
    catalogWithBarcodes,
  );
  assert.equal(barcodeOnlyRes.errorMessage, undefined);
  assert.equal(barcodeOnlyRes.items.length, 2);
  // Matched by numeric barcode -> auto-fills SKU VPP-002
  assert.equal(barcodeOnlyRes.items[0].productId, 'p2');
  assert.equal(barcodeOnlyRes.items[0].sku, 'VPP-002');
  assert.equal(barcodeOnlyRes.items[0].barcode, '8935001800002');
  // Unknown barcode -> SKU stays empty (NOT barcode or IMP-...) and flags missing_sku_for_new_product
  assert.equal(barcodeOnlyRes.items[1].isNewProduct, true);
  assert.equal(barcodeOnlyRes.items[1].sku, '');
  assert.equal(barcodeOnlyRes.items[1].barcode, '8939999888777');
  assert.equal(barcodeOnlyRes.conflictCount, 1);

  // 3) Bulk purchase orders import auto-fills SKU <-> barcode as well
  const bulkMatrix = [
    ['Mã phiếu nhập', 'Mã hàng (SKU)', 'Mã vạch', 'Tên hàng', 'Số lượng', 'Đơn giá nhập'],
    ['NH-TEST-1', 'VPP-001', '', '', 5, 7000],
    ['NH-TEST-1', '', '8935001800002', '', 8, 4000],
  ];
  const ws3 = XLSX.utils.aoa_to_sheet(bulkMatrix);
  const wb3 = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb3, ws3, 'BulkPO');
  const buf3 = XLSX.write(wb3, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const bulkRes = parsePurchaseOrdersImportWorkbook(
    buf3,
    'bulk-po.xlsx',
    catalogWithBarcodes,
    [],
    [],
  );
  assert.equal(bulkRes.errorMessage, undefined);
  assert.equal(bulkRes.rows.length, 1);
  assert.equal(bulkRes.rows[0].items.length, 2);
  assert.equal(bulkRes.rows[0].items[0].sku, 'VPP-001');
  assert.equal(bulkRes.rows[0].items[0].barcode, '8935001800001');
  assert.equal(bulkRes.rows[0].items[1].sku, 'VPP-002');
  assert.equal(bulkRes.rows[0].items[1].barcode, '8935001800002');
});

test('parsePurchaseIntegerInput & syncDiscountFromAmount enforce integer-only currency/qty values', () => {
  assert.equal(parsePurchaseIntegerInput('12500'), 12500);
  assert.equal(parsePurchaseIntegerInput('12.500 đ'), 12500);
  assert.equal(parsePurchaseIntegerInput('abc'), 0);
  assert.equal(parsePurchaseIntegerInput(19.6), 20);
  assert.equal(parsePurchaseIntegerInput(-50), 0);

  const synced = syncDiscountFromAmount(50000, 1250.7);
  assert.equal(synced.discountAmount, 1251);
  assert.equal(synced.netUnitCost, 48749);
});

test('resolvePurchaseRowOnProductSelect preserves quantity and manually entered unitCost', () => {
  const costMap = new Map<string, number>([
    ['p1', 7000],
    ['p2', 4500],
  ]);

  // Case 1: User already typed quantity = 7 and manual unitCost = 9200 -> switch to p2 keeps 7 and 9200
  const rowWithManualCost = resolvePurchaseRowOnProductSelect({
    currentRow: {
      productId: 'p1',
      sku: 'VPP-001',
      productName: 'Vở ô ly',
      unitLabel: 'Quyển',
      conversionFactor: 1,
      quantity: 7,
      unitCost: 9200,
      manualUnitCost: true,
      discountPercent: 10,
      discountAmount: 920,
      netUnitCost: 8280,
      sellingPrice: 12000,
      lineTotal: 57960,
    },
    product: sampleProducts[1],
    latestCostMap: costMap,
  });

  assert.equal(rowWithManualCost.productId, 'p2');
  assert.equal(rowWithManualCost.sku, 'VPP-002');
  assert.equal(rowWithManualCost.quantity, 7);
  assert.equal(rowWithManualCost.unitCost, 9200);
  assert.equal(rowWithManualCost.manualUnitCost, true);
  assert.equal(rowWithManualCost.sellingPrice, sampleProducts[1].price);

  // Case 2: User did NOT manually enter unitCost -> switch to p2 preserves quantity = 12 and fills p2 import cost
  const rowAutoCost = resolvePurchaseRowOnProductSelect({
    currentRow: {
      productId: 'p1',
      sku: 'VPP-001',
      productName: 'Vở ô ly',
      unitLabel: 'Quyển',
      conversionFactor: 1,
      quantity: 12,
      unitCost: 7000,
      manualUnitCost: false,
      discountPercent: 0,
      discountAmount: 0,
      netUnitCost: 7000,
      sellingPrice: 12000,
      lineTotal: 84000,
    },
    product: sampleProducts[1],
    latestCostMap: costMap,
  });

  assert.equal(rowAutoCost.productId, 'p2');
  assert.equal(rowAutoCost.quantity, 12);
  assert.equal(rowAutoCost.unitCost, 4500);
  assert.equal(rowAutoCost.manualUnitCost, false);
});

test('PurchaseOrderDraft localStorage save, update, load, and delete lifecycle', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };

  assert.deepEqual(loadStoredPurchaseDrafts(mockStorage), []);

  const first = upsertPurchaseOrderDraft(
    {
      poCode: 'NH-TAM-01',
      supplierMode: 'existing',
      selectedSupplierId: 'sup-1',
      newSupplier: {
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
      },
      note: 'Đang kiểm đếm thùng 1',
      updateCostPrice: true,
      items: [
        {
          productId: 'p1',
          sku: 'VPP-001',
          productName: 'Vở ô ly 96 trang',
          unitLabel: 'Lốc',
          conversionFactor: 10,
          quantity: 3,
          unitCost: 75000,
          manualUnitCost: true,
          discountPercent: 0,
          discountAmount: 0,
          netUnitCost: 75000,
          sellingPrice: 12000,
          lineTotal: 225000,
        },
      ],
      extraFees: [{ label: 'Giao hàng', amount: 15000 }],
      paidAmountInput: '100000',
      isPaidManual: true,
      autoCreatePaymentVoucher: true,
      purchasePaymentMethod: 'cash',
      customUomRows: [0],
      savedAtIso: '2026-12-10T08:00:00.000Z',
    },
    mockStorage,
  );

  assert.equal(first.drafts.length, 1);
  assert.ok(store.has(PURCHASE_DRAFTS_STORAGE_KEY));

  // Update same draft id
  const updated = upsertPurchaseOrderDraft(
    {
      ...first.savedDraft,
      note: 'Đã kiểm đếm xong thùng 2',
      savedAtIso: '2026-12-10T09:00:00.000Z',
    },
    mockStorage,
  );
  assert.equal(updated.drafts.length, 1);
  assert.equal(updated.drafts[0].note, 'Đã kiểm đếm xong thùng 2');
  assert.deepEqual(updated.drafts[0].customUomRows, [0]);
  assert.equal(updated.drafts[0].items[0].manualUnitCost, true);

  const afterRemove = removePurchaseOrderDraft(first.savedDraft.id, mockStorage);
  assert.equal(afterRemove.length, 0);
  assert.deepEqual(loadStoredPurchaseDrafts(mockStorage), []);
});

test('POS auto-save and 5-minute auto-close tracks activity, skips blank tabs, and detects expiration accurately', () => {
  assert.equal(POS_ORDER_AUTO_CLOSE_TIMEOUT_MS, 5 * 60 * 1000);
  assert.equal(formatPosAutoCloseCountdown(5 * 60 * 1000), '05:00');
  assert.equal(formatPosAutoCloseCountdown(299_100), '05:00');
  assert.equal(formatPosAutoCloseCountdown(299_000), '04:59');
  assert.equal(formatPosAutoCloseCountdown(45_000), '00:45');
  assert.equal(formatPosAutoCloseCountdown(0), '00:00');

  const t0 = new Date('2026-12-14T08:00:00.000Z');
  const blankTab = createNewPosTab(1, t0, 1, []);
  assert.equal(blankTab.openedAtIso, t0.toISOString());
  assert.equal(blankTab.lastActivityAtIso, t0.toISOString());

  // Blank tabs never expire or show countdown even well past 5 minutes
  const tAfter10Min = t0.getTime() + 10 * 60 * 1000;
  assert.equal(getPosTabRemainingAutoCloseMs(blankTab, tAfter10Min), null);
  assert.equal(isPosTabAutoCloseExpired(blankTab, tAfter10Min), false);

  // Opening an old existing order from yesterday starts a fresh 5-minute open timer
  const oldSourceOrder: OrderRecord = {
    id: 'ord-old-1',
    orderCode: 'D1213-0800-01',
    createdAt: 'CN 13/12 08:00',
    createdAtIso: '2026-12-13T08:00:00.000Z',
    customerName: 'Chị Lan',
    phone: '0901234567',
    address: 'P1201',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    items: [
      {
        productId: 'p1',
        sku: 'SKU-1',
        name: 'Bút bi Thiên Long',
        categoryLabel: 'Bút',
        unit: 'Cái',
        variant: 'Xanh',
        unitPrice: 5000,
        quantity: 2,
        image: '',
      },
    ],
    subtotal: 10000,
    shippingFee: 0,
    total: 10000,
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
  };

  const openedState = openOrderInPosTabs([blankTab], blankTab.id, oldSourceOrder, t0);
  const openedTab = openedState.tabs[0];
  assert.equal(openedTab.openedAtIso, t0.toISOString());
  assert.equal(openedTab.lastActivityAtIso, t0.toISOString());
  assert.equal(
    isPosTabAutoCloseExpired(openedTab, t0.getTime() + 4 * 60 * 1000 + 59_000),
    false,
  );
  assert.equal(
    getPosTabRemainingAutoCloseMs(openedTab, t0.getTime() + 4 * 60 * 1000),
    60_000,
  );
  assert.equal(
    isPosTabAutoCloseExpired(openedTab, t0.getTime() + 5 * 60 * 1000),
    true,
  );

  // Activity reset pushes expiration forward by another 5 minutes
  const t2Min = new Date(t0.getTime() + 2 * 60 * 1000);
  const touchedTab = touchPosTabActivity(openedTab, t2Min);
  assert.equal(
    isPosTabAutoCloseExpired(touchedTab, t0.getTime() + 5 * 60 * 1000),
    false,
  );
  assert.equal(
    isPosTabAutoCloseExpired(touchedTab, t2Min.getTime() + 5 * 60 * 1000),
    true,
  );

  // Re-focusing via openOrderInPosTabs also refreshes activity timestamp
  const t4Min = new Date(t0.getTime() + 4 * 60 * 1000);
  const reopened = openOrderInPosTabs([openedTab], openedTab.id, oldSourceOrder, t4Min);
  assert.equal(reopened.tabs[0].lastActivityAtIso, t4Min.toISOString());
});

test('POS auto-close action resolution distinguishes modified, unchanged, locked, and empty drafts', () => {
  const t0 = new Date('2026-12-14T08:00:00.000Z');
  const sourceOrder: OrderRecord = {
    id: 'ord-1',
    orderCode: 'D1214-0800-01',
    createdAt: '08:00',
    createdAtIso: t0.toISOString(),
    customerName: 'Anh Minh',
    phone: '0912345678',
    address: 'CT1',
    note: 'Giao giờ hành chính',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    items: [
      {
        productId: 'p1',
        sku: 'SKU-1',
        name: 'Giấy A4 Double A',
        categoryLabel: 'Giấy',
        unit: 'Ram',
        variant: 'Tiêu chuẩn',
        unitPrice: 75000,
        quantity: 2,
        image: '',
      },
    ],
    subtotal: 150000,
    shippingFee: 0,
    total: 150000,
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
  };

  const blank = createNewPosTab(1, t0, 1, []);
  assert.equal(
    resolvePosTabAutoCloseAction({ tab: blank, isLocked: false }),
    'skip',
  );

  const opened = openOrderInPosTabs([blank], blank.id, sourceOrder, t0).tabs[0];
  assert.equal(hasPosTabUnsavedChanges(opened, sourceOrder), false);
  assert.equal(
    resolvePosTabAutoCloseAction({
      tab: opened,
      sourceOrder,
      isLocked: false,
    }),
    'close_unchanged',
  );

  const modifiedStatus = { ...opened, isConfirmed: true };
  assert.equal(hasPosTabUnsavedChanges(modifiedStatus, sourceOrder), true);
  assert.equal(
    resolvePosTabAutoCloseAction({
      tab: modifiedStatus,
      sourceOrder,
      isLocked: false,
    }),
    'save_and_close',
  );

  assert.equal(
    resolvePosTabAutoCloseAction({
      tab: modifiedStatus,
      sourceOrder,
      isLocked: true,
    }),
    'close_readonly',
  );

  const emptyCustomerDraft: PosDraftTab = {
    ...blank,
    customerName: 'Khách mới chưa thêm hàng',
  };
  assert.equal(
    resolvePosTabAutoCloseAction({
      tab: emptyCustomerDraft,
      isLocked: false,
    }),
    'close_empty_draft',
  );
});

test('processExpiredPosTab and closeProcessedPosTabs auto-save modified orders and safely close expired tabs', async () => {
  const t0 = new Date('2026-12-14T08:00:00.000Z');
  const tExpired = new Date(t0.getTime() + 6 * 60 * 1000);

  const sourceOrder: OrderRecord = {
    id: 'ord-pos-9',
    orderCode: 'D1214-0800-09',
    createdAt: '08:00',
    createdAtIso: t0.toISOString(),
    customerName: 'Khách lẻ',
    phone: '',
    address: '',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'cash',
    items: [
      {
        productId: 'p1',
        sku: 'SKU-1',
        name: 'Bút dạ quang',
        categoryLabel: 'Bút',
        unit: 'Cây',
        variant: 'Vàng',
        unitPrice: 10000,
        quantity: 3,
        image: '',
      },
    ],
    subtotal: 30000,
    shippingFee: 0,
    total: 30000,
    paidAmount: 10000,
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
  };

  const blankInit = createNewPosTab(1, t0, 1, []);
  const tab1Base = openOrderInPosTabs(
    [blankInit],
    blankInit.id,
    sourceOrder,
    t0,
  ).tabs[0];
  const expiredModifiedTab: PosDraftTab = {
    ...tab1Base,
    id: 'tab-expired',
    isConfirmed: true,
    lastActivityAtIso: t0.toISOString(),
  };

  const activeFreshTab: PosDraftTab = {
    ...createNewPosTab(2, tExpired, 2, ['D1214-0800-09']),
    id: 'tab-fresh',
    customerName: 'Khách đang mua',
    items: sourceOrder.items,
    lastActivityAtIso: tExpired.toISOString(),
  };

  const expiredList = findExpiredPosTabs(
    [expiredModifiedTab, activeFreshTab],
    tExpired.getTime(),
  );
  assert.deepEqual(
    expiredList.map((t) => t.id),
    ['tab-expired'],
  );

  const updatedOrders: OrderRecord[] = [];
  const outcome = await processExpiredPosTab({
    tab: expiredModifiedTab,
    orders: [sourceOrder],
    customers: [],
    userRole: 'admin',
    onCreateOrder: async (order) => ({ synced: true, order }),
    onUpdateOrder: async (order) => {
      updatedOrders.push(order);
      return { synced: true, order };
    },
  });

  assert.ok(outcome);
  assert.equal(outcome.action, 'save_and_close');
  assert.equal(outcome.synced, true);
  assert.equal(updatedOrders.length, 1);
  assert.equal(updatedOrders[0].isConfirmed, true);
  assert.equal(updatedOrders[0].paidAmount, 10000);

  // Locked completed order is closed without mutating DB
  const completedSource: OrderRecord = {
    ...sourceOrder,
    id: 'ord-done',
    orderCode: 'D1214-0700-01',
    status: 'completed',
    isConfirmed: true,
    isDelivered: true,
    isPaid: true,
    paidAmount: 30000,
  };
  const lockedTab: PosDraftTab = {
    ...expiredModifiedTab,
    id: 'tab-locked',
    sourceOrderId: completedSource.id,
    sourceOrderCode: completedSource.orderCode,
    orderCode: completedSource.orderCode,
    isConfirmed: true,
    isDelivered: true,
    isPaid: true,
  };
  let updateCalledForLocked = false;
  const lockedOutcome = await processExpiredPosTab({
    tab: lockedTab,
    orders: [completedSource],
    customers: [],
    userRole: 'staff',
    onCreateOrder: async (order) => ({ synced: true, order }),
    onUpdateOrder: async (order) => {
      updateCalledForLocked = true;
      return { synced: true, order };
    },
  });
  assert.equal(updateCalledForLocked, false);
  assert.equal(lockedOutcome?.action, 'close_readonly');

  const closedMulti = closeProcessedPosTabs({
    tabs: [expiredModifiedTab, activeFreshTab],
    activeTabId: expiredModifiedTab.id,
    closedTabIds: [expiredModifiedTab.id],
    orders: [sourceOrder],
    now: tExpired,
  });
  assert.equal(closedMulti.tabs.length, 1);
  assert.equal(closedMulti.activeTabId, activeFreshTab.id);

  const closedLast = closeProcessedPosTabs({
    tabs: [expiredModifiedTab],
    activeTabId: expiredModifiedTab.id,
    closedTabIds: [expiredModifiedTab.id],
    orders: [sourceOrder],
    now: tExpired,
  });
  assert.equal(closedLast.tabs.length, 1);
  assert.notEqual(closedLast.tabs[0].id, expiredModifiedTab.id);
  assert.equal(closedLast.tabs[0].items.length, 0);

  const summary = formatPosAutoCloseSummaryMessage([outcome]);
  assert.equal(summary?.type, 'success');
  assert.match(summary?.text ?? '', /D1214-0800-09/);
  assert.match(summary?.text ?? '', /5 phút/);
});

test('canEditPurchaseOrder and buildPurchaseEditHydrationState preserve barcodes, costs, debt, and supplier metadata safely', () => {
  assert.deepEqual(
    canEditPurchaseOrder({
      id: '550e8400-e29b-41d4-a716-446655440001',
      status: 'completed',
    }),
    { editable: true },
  );
  assert.equal(
    canEditPurchaseOrder({
      id: '550e8400-e29b-41d4-a716-446655440002',
      status: 'cancelled',
    }).editable,
    false,
  );
  assert.equal(
    canEditPurchaseOrder({
      id: '',
      status: 'confirmed',
    }).editable,
    false,
  );

  const catalogProducts: Product[] = [
    {
      id: 'prod-a',
      sku: 'BUT-XANH',
      barcode: '8930000001',
      name: 'Bút bi Thiên Long TL027 (mẫu mới)',
      category: 'Bút',
      categoryLabel: 'Bút',
      price: 5500,
      costPrice: 3000,
      unit: 'Hộp',
      baseUnit: 'Cây',
      stock: 40,
      popularRank: 1,
      variants: ['Xanh'],
      image: '',
      description: '',
    },
  ];
  const suppliers: SupplierRecord[] = [
    {
      id: 'sup-active',
      name: 'NPP Thiên Long',
      phone: '0901234567',
      address: 'Hà Nội',
      notes: '',
    },
  ];

  // Case 1: Active supplier, missing barcode in purchase_order_items, catalog name changed slightly, partial debt & manual voucher
  const hydratedPartial = buildPurchaseEditHydrationState({
    purchaseOrder: {
      id: '550e8400-e29b-41d4-a716-446655440010',
      poCode: 'NH-1214-TL',
      supplierId: 'sup-active',
      supplierName: 'NPP Thiên Long',
      note: 'Giao đợt 1',
      extraFees: [{ label: 'Phí ship', amount: 25000 }],
      extraFeeTotal: 25000,
      paidAmount: 100000,
      isPaid: false,
      status: 'confirmed',
      isConfirmed: true,
      isDelivered: true,
      stockAdded: true,
      paymentMethod: 'transfer',
      totalAmount: 205000,
      itemCount: 1,
      createdByEmail: 'admin@shop.vn',
      importedAt: '14/12/2026, 09:00',
      items: [
        {
          id: 'item-1',
          productId: 'prod-a',
          sku: 'BUT-XANH',
          productName: 'Bút bi Thiên Long TL027', // old name on saved PO
          unitLabel: 'Hộp',
          conversionFactor: 10,
          quantity: 6,
          unitCost: 30000,
          discountPercent: 0,
          discountAmount: 0,
          netUnitCost: 30000,
          lineTotal: 180000,
        },
      ],
    },
    products: catalogProducts,
    suppliers,
    cashVouchers: [
      {
        id: 'vc-1',
        voucherCode: 'PC-1214-01',
        voucherType: 'payment',
        category: 'supplier_debt',
        amount: 100000,
        paymentMethod: 'transfer',
        supplierId: 'sup-active',
        purchaseOrderId: '550e8400-e29b-41d4-a716-446655440010',
        relatedCode: 'NH-1214-TL',
        counterpartyName: 'NPP Thiên Long',
        note: 'Chi trả nợ tay',
        voucherDate: '14/12/2026',
        voucherDateIso: '2026-12-14T09:00:00',
        createdByEmail: 'admin@vpphuonglong.vn',
        isAutoGenerated: false,
      },
    ],
  });

  assert.equal(hydratedPartial.poCode, 'NH-1214-TL');
  assert.equal(hydratedPartial.selectedSupplierId, 'sup-active');
  assert.equal(hydratedPartial.paidAmountInput, '100000');
  assert.equal(hydratedPartial.isPaidManual, true);
  assert.equal(hydratedPartial.purchasePaymentMethod, 'transfer');
  assert.equal(hydratedPartial.autoCreatePaymentVoucher, false);
  assert.equal(hydratedPartial.items[0].barcode, '8930000001');
  assert.equal(hydratedPartial.items[0].manualUnitCost, true);
  assert.equal(hydratedPartial.items[0].sellingPrice, 5500);
  assert.equal(hydratedPartial.items[0].identityConfirmed, true);
  // Should NOT produce spurious catalog conflict on open
  assert.equal(
    evaluatePurchaseDraftConflicts(hydratedPartial.items, catalogProducts).length,
    0,
  );

  // Case 2: Deleted supplier preserves fallback supplier name & auto voucher defaults true
  const hydratedDeletedSup = buildPurchaseEditHydrationState({
    purchaseOrder: {
      id: '550e8400-e29b-41d4-a716-446655440011',
      poCode: 'NH-1214-OLD',
      supplierId: 'sup-deleted',
      supplierName: 'NCC Đã Xóa',
      note: '',
      totalAmount: 150000,
      paidAmount: 150000,
      isPaid: true,
      status: 'completed',
      itemCount: 1,
      createdByEmail: 'admin@shop.vn',
      importedAt: '14/12/2026, 10:00',
      items: [],
    },
    products: catalogProducts,
    suppliers,
  });

  assert.equal(hydratedDeletedSup.selectedSupplierId, '');
  assert.equal(hydratedDeletedSup.preservedSupplierName, 'NCC Đã Xóa');
  assert.equal(hydratedDeletedSup.paidAmountInput, '150000');
  assert.equal(hydratedDeletedSup.autoCreatePaymentVoucher, true);
  assert.equal(hydratedDeletedSup.purchasePaymentMethod, 'cash');
});

test('standardized S wholesale codes, customer suffix sync, and C-prefixed cashbook import detection', () => {
  const dec14 = new Date(2026, 11, 14, 8, 30, 0);
  assert.equal(generateWholesaleOrderCode(dec14, []), 'S6B140830');
  assert.equal(
    generateWholesaleOrderCode(dec14, ['S6B140830'], 'Công ty Ánh Dương'),
    'S6B140831 Cong ty Anh Duong',
  );
  assert.equal(
    generateWholesaleOrderCode(dec14, ['S6B140830 Cong ty A'], 'Công ty B'),
    'S6B140831 Cong ty B',
  );

  // Sync wholesale code with customer name only for S compact codes
  assert.equal(
    syncWholesaleTabOrderCodeWithCustomer('S6B140830', 'Đại lý Minh Anh'),
    'S6B140830 Dai ly Minh Anh',
  );
  assert.equal(
    syncWholesaleTabOrderCodeWithCustomer('S6B140830 Dai ly Minh Anh', 'Khách lẻ'),
    'S6B140830',
  );
  assert.equal(
    syncWholesaleTabOrderCodeWithCustomer('XB-1214-01', 'Đại lý Minh Anh'),
    'XB-1214-01',
  );

  // Cashbook Excel import recognizes C-prefixed voucher codes as payment when type is omitted
  const ws = XLSX.utils.json_to_sheet([
    {
      'Mã phiếu': 'C6B140830',
      'Loại phiếu (Thu/Chi)': '',
      'Hạng mục': '',
      'Số tiền': 120000,
      'Phương thức': 'Tiền mặt',
      'Đối tượng': 'Shipper',
      'Ghi chú': 'Tiền gửi xe',
    },
    {
      'Mã phiếu': 'T6B140835',
      'Loại phiếu (Thu/Chi)': '',
      'Hạng mục': '',
      'Số tiền': 250000,
      'Phương thức': 'Chuyển khoản',
      'Đối tượng': 'Chị Lan',
      'Ghi chú': 'Thu nợ',
    },
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'ThuChi');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  const parsed = parseCashbookImportWorkbook(buf, 'cashbook.xlsx', {
    existingVouchers: [],
    orders: [],
    purchaseOrders: [],
    customers: [],
    suppliers: [],
  });
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].voucherType, 'payment');
  assert.equal(parsed.rows[1].voucherType, 'receipt');
});

test('computePosSectionScrollTarget frames product search at top and customer section above bottom bar', () => {
  // Product section already framed right under sticky header -> no scroll
  assert.equal(
    computePosSectionScrollTarget({
      sectionTop: 72,
      sectionBottom: 600,
      currentScrollY: 120,
      viewportHeight: 900,
      headerHeight: 64,
      bottomBarReserve: 84,
      mode: 'product-top',
    }),
    null,
  );

  // Clicking search when page is at top (sectionTop below header) -> aligns under header
  assert.equal(
    computePosSectionScrollTarget({
      sectionTop: 220,
      sectionBottom: 900,
      currentScrollY: 0,
      viewportHeight: 900,
      headerHeight: 64,
      bottomBarReserve: 84,
      mode: 'product-top',
    }),
    148,
  );

  // Clicking search after scrolling down into product list / recent orders -> scrolls back up cleanly
  assert.equal(
    computePosSectionScrollTarget({
      sectionTop: -400,
      sectionBottom: 420,
      currentScrollY: 620,
      viewportHeight: 900,
      headerHeight: 64,
      bottomBarReserve: 84,
      mode: 'product-top',
    }),
    148,
  );

  // Customer section already cleanly framed between header and sticky bottom bar -> no scroll
  assert.equal(
    computePosSectionScrollTarget({
      sectionTop: 180,
      sectionBottom: 680,
      currentScrollY: 100,
      viewportHeight: 900,
      headerHeight: 64,
      bottomBarReserve: 84,
      mode: 'customer-focus',
    }),
    null,
  );

  // Customer section completely below viewport on mobile -> aligns top below header
  assert.equal(
    computePosSectionScrollTarget({
      sectionTop: 1050,
      sectionBottom: 1470,
      currentScrollY: 0,
      viewportHeight: 844,
      headerHeight: 56,
      bottomBarReserve: 120,
      mode: 'customer-focus',
    }),
    986,
  );

  // Customer section partially clipped by sticky bottom bar -> shifts just enough to fit above bottom bar
  assert.equal(
    computePosSectionScrollTarget({
      sectionTop: 520,
      sectionBottom: 910,
      currentScrollY: 0,
      viewportHeight: 900,
      headerHeight: 64,
      bottomBarReserve: 84,
      mode: 'customer-focus',
    }),
    106,
  );
});

test('step-free numeric helpers sanitize free VND, decimal drafts, 0.01% percentages, and 1 VND rounding', () => {
  assert.equal(sanitizeIntegerVndInput('500.123₫'), '500123');
  assert.equal(sanitizeIntegerVndInput('12500abc7'), '125007');
  assert.equal(parseRoundedVnd(12345.6), 12346);
  assert.equal(parseRoundedVnd('500123'), 500123);
  assert.equal(parseRoundedVnd('-500'), 0);

  // Percent draft preserves typing state (comma -> dot, trailing dot, trailing zero, max 2 decimals)
  assert.equal(sanitizePercentDraftInput('8,25'), '8.25');
  assert.equal(sanitizePercentDraftInput('10.'), '10.');
  assert.equal(sanitizePercentDraftInput('10.0'), '10.0');
  assert.equal(sanitizePercentDraftInput('10.059'), '10.05');
  assert.equal(sanitizePercentDraftInput('105.5'), '100');
  assert.equal(sanitizePercentDraftInput('.5'), '0.5');

  // Decimal draft supports comma and optional negative values
  assert.equal(sanitizeDecimalDraftInput('1,25'), '1.25');
  assert.equal(sanitizeDecimalDraftInput('1.239'), '1.23');
  assert.equal(sanitizeDecimalDraftInput('-3,5', { allowNegative: true, maxDecimals: 2 }), '-3.5');
  assert.equal(sanitizeDecimalDraftInput('-3.5', { allowNegative: false }), '3.5');

  // parseClampedPercent clamps to 0..100 with 0.01% precision (avoiding IEEE float drift like 1.005)
  assert.equal(parseClampedPercent(8.254), 8.25);
  assert.equal(parseClampedPercent(1.005), 1.01);
  assert.equal(parseClampedPercent('12,349'), 12.35);
  assert.equal(parseClampedPercent(150), 100);
  assert.equal(parseClampedPercent(-5), 0);

  // calculateVndFromPercent always rounds to 1 VND
  assert.equal(calculateVndFromPercent(100000, 8.25), 8250);
  assert.equal(calculateVndFromPercent(1001, 0.01), 0);
  assert.equal(calculateVndFromPercent(15000, 0.01), 2); // 1.5 -> 2 VND
  assert.equal(calculateVndFromPercent(12345, 10.05), 1241); // 1240.6725 -> 1241 VND
});

test('0.01% precision and 1 VND per-line/total rounding match across POS, Purchase, Wholesale, and Cart', () => {
  // Cart per-line 1 VND rounding
  const cartSummary = calculateCartSummary(
    [
      {
        productId: 'p1',
        sku: 'SKU-1',
        name: 'Item 1',
        categoryLabel: 'Cat',
        unit: 'Cái',
        variant: 'Mặc định',
        unitPrice: 1001,
        quantity: 0.5,
        image: '/img.jpg',
      },
      {
        productId: 'p2',
        sku: 'SKU-2',
        name: 'Item 2',
        categoryLabel: 'Cat',
        unit: 'Cái',
        variant: 'Mặc định',
        unitPrice: 1001,
        quantity: 0.5,
        image: '/img.jpg',
      },
    ],
    'pickup',
  );
  // Each line Math.round(1001 * 0.5) = 501 => subtotal = 1002
  assert.equal(cartSummary.subtotal, 1002);
  assert.equal(cartSummary.total, 1002);

  // POS per-line rounding + 0.01% discount + hydrated openOrderInPosTabs
  const oddItems = [
    {
      productId: 'p1',
      sku: 'SKU-1',
      name: 'Bút A',
      categoryLabel: 'VPP',
      unit: 'Cây',
      variant: 'Mặc định',
      unitPrice: 1001,
      quantity: 0.5,
      image: '/img1.jpg',
    },
    {
      productId: 'p2',
      sku: 'SKU-2',
      name: 'Bút B',
      categoryLabel: 'VPP',
      unit: 'Cây',
      variant: 'Mặc định',
      unitPrice: 1001,
      quantity: 0.5,
      image: '/img2.jpg',
    },
  ];
  const posTotals = calculatePosOrderTotals(oddItems, 82, []);
  assert.equal(posTotals.subtotal, 1002);
  assert.equal(posTotals.total, 920);
  assert.equal(posTotals.discountPercent, 8.18);

  const syncedOrderFromPos = openOrderInPosTabs(
    [],
    '',
    {
      orderCode: 'S6B151200',
      createdAt: '15/12/2026, 12:00',
      createdAtIso: '2026-12-15T12:00:00.000Z',
      customerName: 'Khách test',
      phone: '0912345678',
      address: 'HN',
      note: '',
      deliveryMethod: 'pickup',
      paymentMethod: 'cash',
      items: oddItems,
      subtotal: 1002,
      shippingFee: 0,
      discountAmount: 82,
      total: 920,
      status: 'pending',
      isConfirmed: false,
      isDelivered: false,
      isPaid: false,
    },
  );
  assert.equal(syncedOrderFromPos.tabs[0].discountAmount, 82);
  assert.equal(syncedOrderFromPos.tabs[0].discountPercent, 8.18);

  const syncedPos = syncOrderDiscountFromPercent(12345, 10.05);
  assert.equal(syncedPos.discountPercent, 10.05);
  assert.equal(syncedPos.discountAmount, 1241);
  assert.equal(syncedPos.total, 11104);

  // Purchase discount & VAT 0.01% + 1 VND rounding
  const purchaseByPct = syncDiscountFromPercent(12345, 8.25);
  assert.equal(purchaseByPct.discountPercent, 8.25);
  assert.equal(purchaseByPct.discountAmount, 1018); // 1018.4625 -> 1018
  assert.equal(purchaseByPct.netUnitCost, 11327);

  const purchaseByAmt = syncDiscountFromAmount(12345, 1018);
  assert.equal(purchaseByAmt.discountPercent, 8.25); // 8.24625 -> 8.25%
  assert.equal(purchaseByAmt.netUnitCost, 11327);

  const purchaseLine = computePurchaseLineTotal(1.5, 10001, 500);
  assert.equal(purchaseLine.netUnitCost, 9501);
  assert.equal(purchaseLine.lineTotal, 14252); // 1.5 * 9501 = 14251.5 -> 14252

  assert.deepEqual(parseNullableVatPercent('8,25'), { isValid: true, value: 8.25 });
  assert.deepEqual(parseNullableVatPercent('10.059'), { isValid: true, value: 10.06 });
  assert.deepEqual(
    resolveProductVatPercent({ vatPercent: 5.25, categoryVatPercent: 8 }),
    { source: 'product', vatPercent: 5.25 },
  );
  assert.deepEqual(
    resolveProductVatPercent({ vatPercent: null, categoryVatPercent: 8.75 }),
    { source: 'category', vatPercent: 8.75 },
  );

  // Wholesale tier 0.01% discount + 1 VND rounding
  const tierBase = resolveTierBaseUnitPrice(
    { id: 'p1', price: 12345 },
    {
      id: 't1',
      code: 'vip',
      name: 'VIP',
      discountPercent: 8.25,
      sortOrder: 1,
      isDefault: false,
      isActive: true,
      notes: '',
    },
    new Map(),
  );
  // 8.25% of 12345 => 11327 VND
  assert.deepEqual(tierBase, { unitPrice: 11327, source: 'discount' });

  const wholesaleLine = computeWholesaleLineTotal({
    quantity: 3,
    unitPrice: 11327,
    discountAmount: 1,
  });
  assert.equal(wholesaleLine, 33978);

  const wholesaleTotals = calculateWholesaleOrderTotals(
    [
      {
        id: 'wi-1',
        productId: 'p1',
        sku: 'SKU-1',
        name: 'Test',
        categoryLabel: 'Cat',
        unitLabel: 'Cái',
        conversionFactor: 1,
        variant: 'Mặc định',
        quantity: 3,
        unitPrice: 11327,
        discountPercent: 0.01,
        discountAmount: 1,
        costPrice: 5000,
        image: '/img.jpg',
      },
    ],
    279,
    [],
  );
  assert.equal(wholesaleTotals.grossSubtotal, 33981);
  assert.equal(wholesaleTotals.lineDiscountTotal, 3);
  assert.equal(wholesaleTotals.netItemsSubtotal, 33978);
  assert.equal(wholesaleTotals.orderDiscountAmount, 279);
  assert.equal(wholesaleTotals.total, 33699);
});

test('multi-pack selling options, custom pack prices, POS/Wholesale pricing, and base stock deduction work end-to-end', () => {
  const normalizedPacks = normalizePurchasePackOptions(
    [
      { label: 'Chiếc', factor: 1 },
      { label: 'Tập', factor: 100, sellingPrice: 60000 },
      { label: 'Lô', factor: 500, sellingPrice: 250000 },
    ],
    'Chiếc',
  );
  assert.deepEqual(normalizedPacks, [
    { label: 'Chiếc', factor: 1 },
    { label: 'Tập', factor: 100, sellingPrice: 60000 },
    { label: 'Lô', factor: 500, sellingPrice: 250000 },
  ]);

  const envelopeProduct: Product = {
    ...sampleProducts[0],
    id: 'env-1',
    sku: 'PB-01',
    name: 'Phong bì trắng A4',
    price: 1000,
    costPrice: 203,
    unit: 'Chiếc',
    baseUnit: 'Chiếc',
    conversionRate: 1,
    stock: 1000,
    purchasePackOptions: normalizedPacks,
  };

  // Single-unit fallback
  const singlePackOpts = getEffectiveSellingPackOptions(sampleProducts[0]);
  assert.deepEqual(singlePackOpts, [
    {
      label: 'Quyển',
      factor: 1,
      sellingPrice: 12000,
      hasCustomSellingPrice: false,
    },
  ]);

  // Multi-pack options with custom sellingPrice
  const envPacks = getEffectiveSellingPackOptions(envelopeProduct);
  assert.deepEqual(envPacks, [
    {
      label: 'Chiếc',
      factor: 1,
      sellingPrice: 1000,
      hasCustomSellingPrice: false,
    },
    {
      label: 'Tập',
      factor: 100,
      sellingPrice: 60000,
      hasCustomSellingPrice: true,
    },
    {
      label: 'Lô',
      factor: 500,
      sellingPrice: 250000,
      hasCustomSellingPrice: true,
    },
  ]);

  const tapPack = resolveSellingPackOption(envelopeProduct, 'Tập');
  const loPack = resolveSellingPackOption(envelopeProduct, 'Lô');
  assert.equal(tapPack.sellingPrice, 60000);
  assert.equal(loPack.sellingPrice, 250000);

  // POS keeps (productId, variant, unit) distinct and calculates per-pack COGS cleanly
  let posItems = addPosItemToDraft([], envelopeProduct, 'Tiêu chuẩn', 10);
  posItems = addPosItemToDraft(posItems, envelopeProduct, 'Tiêu chuẩn', 1, tapPack);
  assert.equal(posItems.length, 2);
  assert.equal(posItems[0].unit, 'Chiếc');
  assert.equal(posItems[0].unitPrice, 1000);
  assert.equal(posItems[0].conversionFactor, 1);
  assert.equal(posItems[0].costPrice, 203);

  assert.equal(posItems[1].unit, 'Tập');
  assert.equal(posItems[1].unitPrice, 60000);
  assert.equal(posItems[1].conversionFactor, 100);
  assert.equal(posItems[1].costPrice, 20300);

  // Changing qty scoped by unit leaves the other pack line intact
  posItems = setPosItemQuantity(posItems, 'env-1', 'Tiêu chuẩn', 2, 'Tập');
  assert.equal(posItems[0].quantity, 10);
  assert.equal(posItems[1].quantity, 2);

  // Switching unit merges into existing line when target pack already exists
  posItems = changePosItemPack(
    posItems,
    envelopeProduct,
    { productId: 'env-1', variant: 'Tiêu chuẩn', unit: 'Chiếc' },
    'Tập',
  );
  assert.equal(posItems.length, 1);
  assert.equal(posItems[0].unit, 'Tập');
  assert.equal(posItems[0].quantity, 12);

  // Switching to Lô updates price, factor, and costPrice
  posItems = changePosItemPack(
    posItems,
    envelopeProduct,
    { productId: 'env-1', variant: 'Tiêu chuẩn', unit: 'Tập' },
    'Lô',
  );
  assert.equal(posItems[0].unit, 'Lô');
  assert.equal(posItems[0].unitPrice, 250000);
  assert.equal(posItems[0].conversionFactor, 500);
  assert.equal(posItems[0].costPrice, 101500);

  // Wholesale pack pricing respects custom sellingPrice + tier discount & explicit tierPriceMap
  const retailTier = DEFAULT_PRICE_TIERS[0]; // 0%
  const wholesaleTier = DEFAULT_PRICE_TIERS[1]; // 10%
  assert.equal(
    resolveWholesalePackUnitPrice(envelopeProduct, retailTier, tapPack, new Map()),
    60000,
  );
  assert.equal(
    resolveWholesalePackUnitPrice(envelopeProduct, wholesaleTier, tapPack, new Map()),
    54000,
  );
  assert.equal(
    resolveWholesalePackUnitPrice(envelopeProduct, wholesaleTier, loPack, new Map()),
    225000,
  );

  // Reapplying tier preserves custom pack prices rather than overwriting with linear base*factor
  const reapplied = applyPriceTierToWholesaleItems(
    [
      {
        id: 'wi-env',
        productId: 'env-1',
        sku: 'PB-01',
        name: 'Phong bì trắng A4',
        categoryLabel: 'VPP',
        unitLabel: 'Tập',
        conversionFactor: 100,
        variant: 'Tiêu chuẩn',
        quantity: 2,
        unitPrice: 90000,
        discountPercent: 0,
        discountAmount: 0,
        costPrice: 203,
        image: '/img.jpg',
      },
    ],
    new Map([[envelopeProduct.id, envelopeProduct]]),
    retailTier,
    new Map(),
  );
  assert.equal(reapplied[0].unitPrice, 60000);

  // Stock deduction converts Tap (x100) + Lo (x500) to base units cleanly
  const stockDelta = calculateOrderBulkStockDelta(
    [
      {
        orderCode: 'DH-ENV-1',
        createdAt: '01/01/2026',
        customerName: 'Khách test',
        phone: '0900000000',
        address: 'HN',
        note: '',
        deliveryMethod: 'delivery',
        paymentMethod: 'cash',
        items: [
          {
            productId: 'env-1',
            sku: 'PB-01',
            name: 'Phong bì trắng A4',
            categoryLabel: 'VPP',
            unit: 'Tập',
            variant: 'Tiêu chuẩn',
            unitPrice: 60000,
            costPrice: 20300,
            quantity: 1,
            conversionFactor: 100,
            image: '/img.jpg',
          },
          {
            productId: 'env-1',
            sku: 'PB-01',
            name: 'Phong bì trắng A4',
            categoryLabel: 'VPP',
            unit: 'Lô',
            variant: 'Tiêu chuẩn',
            unitPrice: 250000,
            costPrice: 101500,
            quantity: 1,
            conversionFactor: 500,
            image: '/img.jpg',
          },
        ],
        subtotal: 310000,
        shippingFee: 0,
        total: 310000,
        status: 'completed',
        isConfirmed: true,
        isDelivered: true,
        isPaid: true,
      },
    ],
    [envelopeProduct],
  );
  assert.equal(stockDelta.length, 1);
  assert.equal(stockDelta[0].productId, 'env-1');
  assert.equal(stockDelta[0].deltaQty, 600);
});

test('resolvePosQuickJumpTarget steps smoothly across stacked mobile sections, iPad landscape columns, and clamped bottoms', () => {
  // 1-column phone/iPad portrait layout: 5 distinct vertical stops
  const mobileAnchors = (scrollY: number) => [
    { id: 'search' as const, label: 'Tìm kiếm hàng', rectTop: 150 - scrollY },
    { id: 'order' as const, label: 'Nội dung đơn hàng', rectTop: 850 - scrollY },
    { id: 'incomplete' as const, label: 'Đơn chưa hoàn tất', rectTop: 1450 - scrollY },
    { id: 'completed' as const, label: 'Đơn hoàn tất gần đây', rectTop: 1950 - scrollY },
    { id: 'deleted' as const, label: 'Đơn đã xóa gần đây', rectTop: 2350 - scrollY },
  ];

  // At top (y=0), Up is disabled and Down jumps directly to Order Content (850 - 64 - 8 = 778)
  const atTop = resolvePosQuickJumpTarget({
    anchors: mobileAnchors(0),
    currentScrollY: 0,
    headerHeight: 64,
    maxScrollY: 2200,
  });
  assert.equal(atTop.canGoUp, false);
  assert.equal(atTop.canGoDown, true);
  assert.equal(atTop.downStop?.id, 'order');
  assert.equal(atTop.downStop?.targetScrollY, 778);

  // At Order Content (y=778), Up goes back to Search (78) and Down goes to Incomplete Orders (1378)
  const atOrder = resolvePosQuickJumpTarget({
    anchors: mobileAnchors(778),
    currentScrollY: 778,
    headerHeight: 64,
    maxScrollY: 2200,
  });
  assert.equal(atOrder.upStop?.id, 'search');
  assert.equal(atOrder.upStop?.targetScrollY, 78);
  assert.equal(atOrder.downStop?.id, 'incomplete');
  assert.equal(atOrder.downStop?.targetScrollY, 1378);

  // At Completed Orders (y=1878), Up goes directly to Incomplete Orders (1378)
  const atCompleted = resolvePosQuickJumpTarget({
    anchors: mobileAnchors(1878),
    currentScrollY: 1878,
    headerHeight: 64,
    maxScrollY: 2200,
  });
  assert.equal(atCompleted.upStop?.id, 'incomplete');
  assert.equal(atCompleted.upStop?.targetScrollY, 1378);
  assert.equal(atCompleted.downStop?.id, 'deleted');
  assert.equal(atCompleted.downStop?.targetScrollY, 2200); // clamped to maxScrollY

  // At page bottom (y=2200), Down is disabled and Up returns cleanly to Completed Orders (1878)
  const atBottom = resolvePosQuickJumpTarget({
    anchors: mobileAnchors(2200),
    currentScrollY: 2200,
    headerHeight: 64,
    maxScrollY: 2200,
  });
  assert.equal(atBottom.canGoDown, false);
  assert.equal(atBottom.upStop?.id, 'completed');

  // iPad landscape 2-column layout: Search and Order share nearly the same Y -> merged cleanly
  const ipadLandscape = resolvePosQuickJumpTarget({
    anchors: [
      { id: 'search', label: 'Tìm kiếm hàng', rectTop: 150 },
      { id: 'order', label: 'Nội dung đơn hàng', rectTop: 156 },
      { id: 'incomplete', label: 'Đơn chưa hoàn tất', rectTop: 780 },
      { id: 'completed', label: 'Đơn hoàn tất gần đây', rectTop: 1220 },
    ],
    currentScrollY: 0,
    headerHeight: 64,
    maxScrollY: 1400,
  });
  assert.equal(ipadLandscape.stops.length, 3);
  assert.equal(ipadLandscape.downStop?.id, 'incomplete');
  assert.equal(ipadLandscape.downStop?.targetScrollY, 708);

  // Order-top framing mode scrolls reopened order cleanly beneath sticky header
  assert.equal(
    computePosSectionScrollTarget({
      sectionTop: -520,
      sectionBottom: 120,
      currentScrollY: 1450,
      viewportHeight: 844,
      headerHeight: 56,
      bottomBarReserve: 128,
      mode: 'order-top',
    }),
    866,
  );
});

test('isRetailOrderCashVoucher distinguishes retail order vouchers from wholesale, purchase, and general cashbook vouchers', () => {
  const retailOrder: OrderRecord = {
    id: 'ord-retail-1',
    orderCode: 'D6B191800 MINH',
    orderType: 'retail',
    customerName: 'Minh',
    phone: '0901234567',
    address: 'Hà Nội',
    note: '',
    deliveryMethod: 'pickup',
    paymentMethod: 'cash',
    items: [],
    subtotal: 100000,
    shippingFee: 0,
    total: 100000,
    status: 'completed',
    isConfirmed: true,
    isDelivered: true,
    isPaid: true,
    createdAt: '2026-12-19 18:00',
  };
  const wholesaleOrder: OrderRecord = {
    ...retailOrder,
    id: 'ord-ws-1',
    orderCode: 'S6B191801 DAILY',
    orderType: 'wholesale',
    customerName: 'Đại lý A',
  };
  const lookup = buildCashVoucherOrderLookup([retailOrder, wholesaleOrder]);

  const baseVoucher = {
    id: 'v-1',
    voucherCode: 'T6B191800 MINH',
    voucherType: 'receipt' as const,
    category: 'sales_income' as const,
    amount: 100000,
    paymentMethod: 'cash' as const,
    relatedCode: '',
    counterpartyName: 'Minh',
    note: '',
    voucherDate: '2026-12-19 18:00',
    createdByEmail: 'admin@vpphuonglong.vn',
  };

  // Linked to retail order by id
  assert.equal(
    isRetailOrderCashVoucher({ ...baseVoucher, orderId: 'ord-retail-1' }, lookup),
    true,
  );
  // Linked to retail order by base code suffix match
  assert.equal(
    isRetailOrderCashVoucher({ ...baseVoucher, relatedCode: 'D6B191800' }, lookup),
    true,
  );
  // Retail order refund payment is also from retail order
  assert.equal(
    isRetailOrderCashVoucher(
      {
        ...baseVoucher,
        voucherType: 'payment',
        category: 'customer_refund',
        orderId: 'ord-retail-1',
      },
      lookup,
    ),
    true,
  );
  // Archived/missing retail order matched by D-prefix or PT-AUTO-D code
  assert.equal(
    isRetailOrderCashVoucher(
      {
        ...baseVoucher,
        voucherCode: 'PT-AUTO-D6B180900',
        relatedCode: 'D6B180900 AN',
        isAutoGenerated: true,
      },
      lookup,
    ),
    true,
  );
  // Linked to wholesale order by id or S-prefix -> NOT retail
  assert.equal(
    isRetailOrderCashVoucher({ ...baseVoucher, orderId: 'ord-ws-1' }, lookup),
    false,
  );
  assert.equal(
    isRetailOrderCashVoucher(
      { ...baseVoucher, relatedCode: 'S6B181000 DAILY' },
      lookup,
    ),
    false,
  );
  // Purchase order voucher -> NOT retail
  assert.equal(
    isRetailOrderCashVoucher(
      {
        ...baseVoucher,
        voucherType: 'payment',
        category: 'purchase_expense',
        purchaseOrderId: 'po-1',
        relatedCode: 'N6B191200 NCC',
      },
      lookup,
    ),
    false,
  );
  // General customer debt voucher without specific order -> NOT retail
  assert.equal(
    isRetailOrderCashVoucher(
      {
        ...baseVoucher,
        category: 'customer_debt',
        customerId: 'cust-1',
        orderId: null,
        relatedCode: '',
      },
      lookup,
    ),
    false,
  );
  assert.equal(
    isRetailOrderCashVoucher(
      {
        ...baseVoucher,
        voucherType: 'payment',
        category: 'operating_expense',
        orderId: null,
        relatedCode: '',
      },
      lookup,
    ),
    false,
  );
});

test('autoConvertPosItemPacks converts retail quantities into optimal pack tiers and preserves other items and custom prices', () => {
  const envelope2Tier: Product = {
    ...sampleProducts[0],
    id: 'env-2',
    sku: 'PB-02',
    name: 'Phong bì trắng',
    unit: 'Chiếc',
    baseUnit: 'Chiếc',
    price: 1000,
    costPrice: 203,
    variants: ['Tiêu chuẩn'],
    purchasePackOptions: [
      { label: 'Chiếc', factor: 1, sellingPrice: 1000 },
      { label: 'Tập', factor: 100, sellingPrice: 60000 },
    ],
  };

  // User example: 230 Chiếc -> 2 Tập + 30 Chiếc
  const added230 = addPosItemToDraft([], envelope2Tier, 'Tiêu chuẩn', 230);
  const res230 = autoConvertPosItemPacks(added230, envelope2Tier, 'Tiêu chuẩn');
  assert.equal(res230.converted, true);
  assert.equal(res230.items.length, 2);
  assert.equal(res230.items[0].unit, 'Tập');
  assert.equal(res230.items[0].quantity, 2);
  assert.equal(res230.items[0].conversionFactor, 100);
  assert.equal(res230.items[0].unitPrice, 60000);
  assert.equal(res230.items[1].unit, 'Chiếc');
  assert.equal(res230.items[1].quantity, 30);
  assert.equal(res230.items[1].conversionFactor, 1);
  assert.equal(res230.items[1].unitPrice, 1000);
  assert.equal(res230.summaryText, 'Đã tự quy đổi Phong bì trắng: 2 Tập + 30 Chiếc');

  // Re-running on already optimal breakdown is a no-op
  const resNoOp = autoConvertPosItemPacks(res230.items, envelope2Tier, 'Tiêu chuẩn');
  assert.equal(resNoOp.converted, false);

  // Exact multiple: 100 Chiếc -> 1 Tập (single row)
  const exact100 = autoConvertPosItemPacks(
    addPosItemToDraft([], envelope2Tier, 'Tiêu chuẩn', 100),
    envelope2Tier,
    'Tiêu chuẩn',
  );
  assert.equal(exact100.converted, true);
  assert.equal(exact100.items.length, 1);
  assert.equal(exact100.items[0].unit, 'Tập');
  assert.equal(exact100.items[0].quantity, 1);

  // 3-tier product: Chiếc (1), Tập (100), Lô (500) -> 730 Chiếc = 1 Lô + 2 Tập + 30 Chiếc
  const envelope3Tier: Product = {
    ...envelope2Tier,
    id: 'env-3',
    purchasePackOptions: [
      { label: 'Chiếc', factor: 1, sellingPrice: 1000 },
      { label: 'Tập', factor: 100, sellingPrice: 60000 },
      { label: 'Lô', factor: 500, sellingPrice: 250000 },
    ],
  };
  const res730 = autoConvertPosItemPacks(
    addPosItemToDraft([], envelope3Tier, 'Tiêu chuẩn', 730),
    envelope3Tier,
    'Tiêu chuẩn',
  );
  assert.equal(res730.converted, true);
  assert.deepEqual(
    res730.items.map((it) => [it.unit, it.quantity, it.unitPrice]),
    [
      ['Lô', 1, 250000],
      ['Tập', 2, 60000],
      ['Chiếc', 30, 1000],
    ],
  );

  // Pooling existing 1 Tập (with custom price 58.000) + 130 Chiếc + unrelated product stays in place
  const unrelated = addPosItemToDraft([], sampleProducts[1], 'Mực xanh', 1);
  const withTap = addPosItemToDraft(
    unrelated,
    envelope2Tier,
    'Tiêu chuẩn',
    1,
    { label: 'Tập', factor: 100, sellingPrice: 58000 },
  );
  const withMore = addPosItemToDraft(withTap, envelope2Tier, 'Tiêu chuẩn', 130);
  const pooled = autoConvertPosItemPacks(withMore, envelope2Tier, 'Tiêu chuẩn');
  assert.equal(pooled.converted, true);
  assert.equal(pooled.items.length, 3);
  assert.equal(pooled.items[0].productId, sampleProducts[1].id);
  assert.equal(pooled.items[1].unit, 'Tập');
  assert.equal(pooled.items[1].quantity, 2);
  assert.equal(pooled.items[1].unitPrice, 58000);
  assert.equal(pooled.items[2].unit, 'Chiếc');
  assert.equal(pooled.items[2].quantity, 30);

  // Single-pack product never converts
  const singlePack = autoConvertPosItemPacks(
    addPosItemToDraft([], sampleProducts[1], 'Mực xanh', 50),
    sampleProducts[1],
    'Mực xanh',
  );
  assert.equal(singlePack.converted, false);
});

test('buildPurchaseOrderRecordFromDraft strips blank rows, resolves supplier/totals, and returns null when empty', () => {
  const suppliers = [
    {
      id: 'sup-1',
      name: 'VPP Hồng Hà',
      phone: '0912345678',
      address: 'Hà Nội',
      notes: '',
      totalPurchased: 0,
      totalPaid: 0,
      debtAmount: 0,
    },
  ];
  const emptyDraft = {
    id: 'draft-empty',
    poCode: 'N6C201000',
    supplierMode: 'existing' as const,
    selectedSupplierId: 'sup-1',
    newSupplier: {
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
    },
    note: '',
    updateCostPrice: true,
    items: [
      {
        productId: '',
        sku: '',
        productName: '',
        unitLabel: 'Cái',
        conversionFactor: 1,
        quantity: 1,
        unitCost: 0,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 0,
        lineTotal: 0,
      },
    ],
    extraFees: [],
    paidAmountInput: '',
    isPaidManual: false,
    autoCreatePaymentVoucher: false,
    purchasePaymentMethod: 'transfer' as const,
    savedAtIso: '2026-12-20T03:00:00.000Z',
  };
  assert.equal(buildPurchaseOrderRecordFromDraft(emptyDraft, suppliers), null);

  const validDraft = {
    ...emptyDraft,
    id: 'draft-1',
    poCode: 'N6C201015 HH',
    note: 'Đơn tạm chờ duyệt',
    items: [
      ...emptyDraft.items,
      {
        productId: 'p1',
        sku: 'SKU-1',
        barcode: '8930000000011',
        productName: 'Bút bi Thiên Long',
        unitLabel: 'Hộp',
        conversionFactor: 20,
        quantity: 3,
        unitCost: 50000,
        discountPercent: 0,
        discountAmount: 0,
        netUnitCost: 50000,
        sellingPrice: 70000,
        lineTotal: 150000,
      },
    ],
    extraFees: [{ label: 'Giao hàng', amount: 15000 }],
    paidAmountInput: '100000',
  };
  const record = buildPurchaseOrderRecordFromDraft(validDraft, suppliers);
  assert.ok(record);
  assert.equal(record.poCode, 'N6C201015 HH');
  assert.equal(record.supplierName, 'VPP Hồng Hà');
  assert.equal(record.items.length, 1);
  assert.equal(record.itemCount, 1);
  assert.equal(record.extraFeeTotal, 15000);
  assert.equal(record.totalAmount, 165000);
  assert.equal(record.paidAmount, 100000);
  assert.equal(record.note, 'Đơn tạm chờ duyệt');
});

test('buildNeedImportCandidates includes manualProductIds with reason manual-added without affecting suggested items', () => {
  const manualProd: Product = {
    ...sampleProducts[0],
    id: 'prod-manual-only',
    sku: 'MANUAL-1',
    name: 'Sổ tay bìa da cao cấp',
    stock: 25,
    orderedQuantity: 0,
    minStock: 5,
    maxStock: 30,
  };
  const candidates = buildNeedImportCandidates({
    products: [manualProd],
    purchaseOrders: [],
    includeOutOfStock: false,
    manualStockThreshold: null,
    manualProductIds: [],
  });
  assert.equal(candidates.length, 0);

  const withManual = buildNeedImportCandidates({
    products: [manualProd],
    purchaseOrders: [],
    includeOutOfStock: false,
    manualStockThreshold: null,
    manualProductIds: ['prod-manual-only'],
  });
  assert.equal(withManual.length, 1);
  assert.equal(withManual[0].reason, 'manual-added');
  assert.equal(withManual[0].suggestedQty, 5);
});

test('Need-Import workspace supports persistence, duplicate merge preserving qty, reorder, dismiss, and clear-all', () => {
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };

  let state = createEmptyNeedImportWorkspace();

  // Select new product 'p1' -> added, auto-checked, placed at end
  const addP1 = selectNeedImportRowProduct({
    state,
    currentCandidateIds: ['pA', 'pB'],
    productId: 'p1',
  });
  assert.equal(addP1.wasMerged, false);
  state = addP1.nextState;
  assert.deepEqual(state.manualProductIds, ['p1']);
  assert.equal(state.selectedMap.p1, true);
  assert.deepEqual(state.rowOrderIds, ['pA', 'pB', 'p1']);

  // Set custom qty for 'pA', then select 'pA' again -> merged, qty preserved, auto-checked, moved to end
  state = {
    ...state,
    customQtyMap: { ...state.customQtyMap, pA: '12' },
    selectedMap: { ...state.selectedMap, pA: false },
  };
  const mergePA = selectNeedImportRowProduct({
    state,
    currentCandidateIds: ['pA', 'pB', 'p1'],
    productId: 'pA',
  });
  assert.equal(mergePA.wasMerged, true);
  state = mergePA.nextState;
  assert.equal(state.customQtyMap.pA, '12');
  assert.equal(state.selectedMap.pA, true);
  assert.deepEqual(state.rowOrderIds, ['pB', 'p1', 'pA']);

  // Drag-and-drop reorder moves 'pA' to top
  const reordered = reorderNeedImportRowIds(state.rowOrderIds, 'pA', 'pB');
  assert.deepEqual(reordered, ['pA', 'pB', 'p1']);
  state = { ...state, rowOrderIds: reordered };

  const orderedCandidates = orderNeedImportCandidates(
    [
      { product: { ...sampleProducts[0], id: 'p1' }, reason: 'manual-added', netAvailable: 1, suggestedQty: 1, lastImportPrice: 1000 },
      { product: { ...sampleProducts[0], id: 'pB' }, reason: 'below-min', netAvailable: 0, suggestedQty: 2, lastImportPrice: 1000 },
      { product: { ...sampleProducts[0], id: 'pA' }, reason: 'below-min', netAvailable: 0, suggestedQty: 3, lastImportPrice: 1000 },
    ],
    state.rowOrderIds,
  );
  assert.deepEqual(
    orderedCandidates.map((c) => c.product.id),
    ['pA', 'pB', 'p1'],
  );

  // Persist & reload from localStorage
  saveNeedImportWorkspace(state, mockStorage);
  const reloaded = loadNeedImportWorkspace(mockStorage);
  assert.deepEqual(reloaded, state);

  // Dismiss single row removes it from manual/order/qty/selected and adds to dismissed
  const afterDismiss = dismissNeedImportRow({ state: reloaded, productId: 'pA' });
  assert.equal(afterDismiss.dismissedProductIds.includes('pA'), true);
  assert.equal('pA' in afterDismiss.selectedMap, false);
  assert.equal('pA' in afterDismiss.customQtyMap, false);
  assert.deepEqual(afterDismiss.rowOrderIds, ['pB', 'p1']);

  // Selecting a dismissed row restores it to the bottom and checks it
  const afterReAdd = selectNeedImportRowProduct({
    state: afterDismiss,
    currentCandidateIds: ['pB', 'p1'],
    productId: 'pA',
  });
  assert.equal(afterReAdd.nextState.dismissedProductIds.includes('pA'), false);
  assert.equal(afterReAdd.nextState.selectedMap.pA, true);
  assert.deepEqual(afterReAdd.nextState.rowOrderIds, ['pB', 'p1', 'pA']);

  // Clear all hides all visible rows and clears selections/order/qty
  const cleared = clearAllNeedImportRows({
    state: afterReAdd.nextState,
    currentCandidateIds: ['pB', 'p1', 'pA'],
  });
  assert.deepEqual(cleared.manualProductIds, []);
  assert.deepEqual(cleared.rowOrderIds, []);
  assert.deepEqual(cleared.selectedMap, {});
  assert.deepEqual(cleared.customQtyMap, {});
  assert.deepEqual(cleared.dismissedProductIds.sort(), ['p1', 'pA', 'pB']);
});

test('getLatestProductImportPricingMap & resolveUnitPricingForPack preserve gross cost and prioritize cash discount', () => {
  const prods: Product[] = [
    {
      id: 'p-gross',
      sku: 'GROSS-01',
      name: 'Bút dạ quang',
      category: 'Bút',
      categoryLabel: 'Bút',
      price: 12000,
      costPrice: 7000,
      unit: 'Cái',
      baseUnit: 'Cái',
      stock: 5,
      popularRank: 1,
      variants: ['Chuẩn'],
      image: '',
      description: '',
      purchasePackOptions: [
        { label: 'Cái', factor: 1 },
        { label: 'Hộp', factor: 10 },
        { label: 'Thùng', factor: 20 },
      ],
    },
    {
      id: 'p-pct-only',
      sku: 'PCT-01',
      name: 'Kéo văn phòng',
      category: 'Dụng cụ',
      categoryLabel: 'Dụng cụ',
      price: 25000,
      costPrice: 15000,
      unit: 'Cái',
      baseUnit: 'Cái',
      stock: 2,
      popularRank: 2,
      variants: ['Chuẩn'],
      image: '',
      description: '',
    },
    {
      id: 'p-no-history',
      sku: 'NEW-01',
      name: 'Sản phẩm chưa nhập',
      category: 'Khác',
      categoryLabel: 'Khác',
      price: 10000,
      costPrice: 6500,
      unit: 'Cái',
      baseUnit: 'Cái',
      stock: 0,
      popularRank: 3,
      variants: ['Chuẩn'],
      image: '',
      description: '',
    },
  ];

  const poList: PurchaseOrderRecord[] = [
    {
      id: 'po-cancelled',
      poCode: 'NH-03',
      supplierName: 'NCC C',
      status: 'cancelled',
      note: '',
      totalAmount: 100000,
      itemCount: 1,
      importedAt: '20/12/2026',
      importedAtIso: '2026-12-20T10:00:00Z',
      createdByEmail: 'admin@test.vn',
      items: [
        {
          productId: 'p-gross',
          sku: 'GROSS-01',
          productName: 'Bút dạ quang',
          unitLabel: 'Cái',
          conversionFactor: 1,
          quantity: 1,
          unitCost: 99999,
          discountPercent: 0,
          discountAmount: 0,
          netUnitCost: 99999,
          lineTotal: 99999,
        },
      ],
    },
    {
      id: 'po-latest',
      poCode: 'NH-02',
      supplierName: 'NCC B',
      note: '',
      totalAmount: 170000,
      itemCount: 2,
      importedAt: '15/12/2026',
      importedAtIso: '2026-12-15T10:00:00Z',
      createdByEmail: 'admin@test.vn',
      items: [
        {
          productId: 'p-gross',
          sku: 'GROSS-01',
          productName: 'Bút dạ quang',
          unitLabel: 'Thùng',
          conversionFactor: 20,
          quantity: 1,
          unitCost: 200000,
          discountPercent: 15,
          discountAmount: 30000,
          netUnitCost: 170000,
          lineTotal: 170000,
        },
        {
          productId: 'p-pct-only',
          sku: 'PCT-01',
          productName: 'Kéo văn phòng',
          unitLabel: 'Cái',
          conversionFactor: 1,
          quantity: 5,
          unitCost: 20000,
          discountPercent: 10,
          discountAmount: 0,
          netUnitCost: 18000,
          lineTotal: 90000,
        },
      ],
    },
    {
      id: 'po-older',
      poCode: 'NH-01',
      supplierName: 'NCC A',
      note: '',
      totalAmount: 100000,
      itemCount: 1,
      importedAt: '01/12/2026',
      importedAtIso: '2026-12-01T10:00:00Z',
      createdByEmail: 'admin@test.vn',
      items: [
        {
          productId: 'p-gross',
          sku: 'GROSS-01',
          productName: 'Bút dạ quang',
          unitLabel: 'Cái',
          conversionFactor: 1,
          quantity: 10,
          unitCost: 10000,
          discountPercent: 0,
          discountAmount: 0,
          netUnitCost: 10000,
          lineTotal: 100000,
        },
      ],
    },
  ];

  const pricingMap = getLatestProductImportPricingMap(poList, prods);
  const grossPricing = pricingMap.get('p-gross')!;
  assert.equal(grossPricing.hasHistory, true);
  assert.equal(grossPricing.baseGrossCost, 10000);
  assert.equal(grossPricing.baseDiscountAmount, 1500);
  assert.equal(grossPricing.baseNetCost, 8500);
  assert.equal(grossPricing.discountPercent, 15);
  assert.equal(grossPricing.lastConversionFactor, 20);

  // Same pack (x20) restores exact unitCost & cash discount without rounding drift
  const samePack = resolveUnitPricingForPack({
    latestPricing: grossPricing,
    conversionFactor: 20,
  });
  assert.deepEqual(samePack, {
    unitCost: 200000,
    discountPercent: 15,
    discountAmount: 30000,
    netUnitCost: 170000,
  });

  // Switching pack (x20 -> x10) scales cash discount first
  const halfPack = resolveUnitPricingForPack({
    latestPricing: grossPricing,
    conversionFactor: 10,
  });
  assert.deepEqual(halfPack, {
    unitCost: 100000,
    discountPercent: 15,
    discountAmount: 15000,
    netUnitCost: 85000,
  });

  // Legacy item with discountPercent only derives cash discountAmount
  const pctPricing = pricingMap.get('p-pct-only')!;
  assert.equal(pctPricing.baseGrossCost, 20000);
  assert.equal(pctPricing.baseDiscountAmount, 2000);
  assert.equal(pctPricing.discountPercent, 10);
  assert.equal(pctPricing.baseNetCost, 18000);

  // No history falls back cleanly to product.costPrice with 0 discount
  const noHistoryPricing = pricingMap.get('p-no-history')!;
  assert.equal(noHistoryPricing.hasHistory, false);
  assert.equal(noHistoryPricing.baseGrossCost, 6500);
  assert.equal(noHistoryPricing.baseNetCost, 6500);
  assert.equal(noHistoryPricing.baseDiscountAmount, 0);

  // resolvePurchaseRowOnProductSelect auto-fills pre-discount unitCost + discount (no double discount!)
  const costMap = getLatestProductImportCostMap(poList, prods);
  const autoRow = resolvePurchaseRowOnProductSelect({
    currentRow: {
      productId: '',
      sku: '',
      productName: '',
      unitLabel: 'Cái',
      conversionFactor: 1,
      quantity: 4,
      unitCost: 0,
      discountPercent: 0,
      discountAmount: 0,
      netUnitCost: 0,
      lineTotal: 0,
    },
    product: prods[0],
    latestCostMap: costMap,
    latestPricingMap: pricingMap,
  });
  assert.equal(autoRow.unitCost, 10000);
  assert.equal(autoRow.discountAmount, 1500);
  assert.equal(autoRow.discountPercent, 15);
  assert.equal(autoRow.netUnitCost, 8500);
  assert.equal(autoRow.lineTotal, 34000);
});

test('reorderArrayByIndex and remapRowIndexMapAfterReorder keep sparse row maps aligned', () => {
  const rows = ['A', '', 'C', 'D'];
  const searchMap: Record<number, string> = { 0: 'Alpha', 2: 'Charlie', 3: 'Delta' };
  const customUomMap: Record<number, boolean> = { 2: true };
  const qtyMap: Record<number, string> = { 1: '99', 3: '5' };

  // Drag blank row at index 1 down to index 3 -> ['A', 'C', 'D', '']
  const movedDown = reorderArrayByIndex(rows, 1, 3);
  assert.deepEqual(movedDown, ['A', 'C', 'D', '']);
  assert.deepEqual(remapRowIndexMapAfterReorder(searchMap, 4, 1, 3), {
    0: 'Alpha',
    1: 'Charlie',
    2: 'Delta',
  });
  assert.deepEqual(remapRowIndexMapAfterReorder(customUomMap, 4, 1, 3), {
    1: true,
  });
  assert.deepEqual(remapRowIndexMapAfterReorder(qtyMap, 4, 1, 3), {
    2: '5',
    3: '99',
  });

  // Drag row at index 3 up to index 0 -> ['D', 'A', '', 'C']
  const movedUp = reorderArrayByIndex(rows, 3, 0);
  assert.deepEqual(movedUp, ['D', 'A', '', 'C']);
  assert.deepEqual(remapRowIndexMapAfterReorder(searchMap, 4, 3, 0), {
    0: 'Delta',
    1: 'Alpha',
    3: 'Charlie',
  });
});





