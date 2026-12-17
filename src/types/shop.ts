export type CategoryId = string;

export type SortOption = 'newest' | 'name-asc' | 'price-asc' | 'price-desc' | 'popular';

export type DeliveryMethod = 'delivery' | 'pickup';

export type PaymentMethod = 'cash' | 'cod' | 'transfer';

export type OrderLifecycleStatus =
  | 'pending'
  | 'confirmed'
  | 'shipping'
  | 'completed'
  | 'cancelled';

export interface CategoryNode {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  sortOrder: number;
  isActive: boolean;
  vatPercent?: number | null;
  isFeatured?: boolean;
}

export interface PurchasePackOption {
  label: string;
  factor: number;
  sellingPrice?: number | null;
}

export interface Product {
  id: string;
  sku: string;
  barcode?: string;
  name: string;
  brand?: string;
  category: string;
  categoryLabel: string;
  categoryId?: string | null;
  categorySlug?: string;
  price: number;
  costPrice?: number;
  unit: string;
  baseUnit?: string;
  conversionRate?: number;
  stock: number;
  orderedQuantity?: number;
  purchasePackOptions?: PurchasePackOption[];
  minStock?: number | null;
  maxStock?: number | null;
  popularRank: number;
  variants: string[];
  image: string;
  images?: string[];
  imageFocusClass?: string;
  description: string;
  notes?: string;
  featuredTag?: string;
  isActive?: boolean;
  isFeatured?: boolean;
  categoryIsFeatured?: boolean;
  salesCount90d?: number;
  vatPercent?: number | null;
  categoryVatPercent?: number | null;
  createdAtIso?: string;
  updatedAtIso?: string;
}

export interface CartItem {
  productId: string;
  sku: string;
  name: string;
  categoryLabel: string;
  unit: string;
  variant: string;
  unitPrice: number;
  costPrice?: number;
  quantity: number;
  conversionFactor?: number;
  discountPercent?: number;
  discountAmount?: number;
  image: string;
}

export interface CheckoutFormData {
  customerName: string;
  phone: string;
  address: string;
  note: string;
  deliveryMethod: DeliveryMethod;
  paymentMethod: PaymentMethod;
}

export interface CheckoutErrors {
  customerName?: string;
  phone?: string;
  address?: string;
}

export interface ExtraFeeItem {
  label: string;
  amount: number;
}

export interface OrderRecord {
  id?: string;
  orderCode: string;
  customerId?: string | null;
  createdAt: string;
  createdAtIso?: string;
  customerName: string;
  phone: string;
  address: string;
  note: string;
  deliveryMethod: DeliveryMethod;
  paymentMethod: PaymentMethod;
  items: CartItem[];
  subtotal: number;
  discountAmount?: number;
  shippingFee: number;
  extraFees?: ExtraFeeItem[];
  extraFeeTotal?: number;
  paidAmount?: number;
  total: number;
  status?: OrderLifecycleStatus;
  isConfirmed: boolean;
  isDelivered: boolean;
  isPaid: boolean;
  confirmedAt?: string | null;
  deliveredAt?: string | null;
  paidAt?: string | null;
  confirmedByEmail?: string;
  deliveredByEmail?: string;
  paidByEmail?: string;
  syncedToSupabase?: boolean;
  orderType?: 'retail' | 'wholesale';
  orderSource?: 'storefront' | 'pos' | 'wholesale';
  priceTierId?: string | null;
  priceTierName?: string;
}

export interface DeletedOrderRecord {
  id: string;
  originalOrderId: string;
  orderCode: string;
  customerId?: string | null;
  customerName: string;
  phone: string;
  address: string;
  note: string;
  deliveryMethod: DeliveryMethod;
  paymentMethod: PaymentMethod;
  subtotal: number;
  discountAmount?: number;
  shippingFee: number;
  extraFees?: ExtraFeeItem[];
  extraFeeTotal?: number;
  total: number;
  orderType?: 'retail' | 'wholesale';
  orderSource?: 'storefront' | 'pos' | 'wholesale';
  priceTierId?: string | null;
  priceTierName?: string;
  originalCreatedAt: string;
  originalCreatedAtIso?: string;
  deletedAt: string;
  deletedAtIso: string;
  deletedByEmail: string;
  deleteSource?: string;
  stockRestored: boolean;
  deletedVouchersCount: number;
  items: CartItem[];
  orderSnapshot?: Record<string, unknown>;
}

export interface PosDraftTab {
  id: string;
  label: string;
  orderCode: string;
  sourceOrderId?: string | null;
  sourceOrderCode?: string | null;
  items: CartItem[];
  customerId?: string | null;
  customerName: string;
  phone: string;
  address: string;
  note: string;
  deliveryMethod: DeliveryMethod;
  paymentMethod: PaymentMethod;
  discountPercent: number;
  discountAmount: number;
  extraFees?: ExtraFeeItem[];
  isConfirmed?: boolean;
  isDelivered?: boolean;
  isPaid?: boolean;
  createdAtIso: string;
  openedAtIso?: string;
  lastActivityAtIso?: string;
}

export type UserRole = 'staff' | 'manager' | 'admin';

export type AdminTab =
  | 'overview'
  | 'pos'
  | 'orders'
  | 'wholesale'
  | 'customers'
  | 'products'
  | 'purchases'
  | 'suppliers'
  | 'cashbook'
  | 'users'
  | 'bulk'
  | 'settings';

export interface OrderNavigationRequest {
  customerId?: string | null;
  customerPhone?: string;
  query: string;
  label?: string;
  confirmFilter?: 'all' | 'confirmed' | 'unconfirmed';
  deliveryFilter?: 'all' | 'delivered' | 'undelivered';
  payFilter?: 'all' | 'paid' | 'paid_cash' | 'paid_transfer' | 'unpaid';
  resetDates?: boolean;
  nonce: number;
}

export interface CustomerEditRequest {
  customerId?: string | null;
  customerName?: string;
  phone?: string;
  address?: string;
  nonce: number;
}

export interface PurchaseNavigationRequest {
  subTab?: 'history' | 'create' | 'need-import' | 'suppliers';
  paymentFilter?: 'all' | 'unpaid' | 'paid';
  query?: string;
  nonce: number;
}

export type PrintPaperSize = 'K80' | 'A5' | 'A4';

export type MobilePrintMethod = 'rawbt-escpos' | 'browser-print' | 'bridge-http';

export type EscPosTextEncoding = 'ascii' | 'utf8';

export interface LanPrinterConfig {
  enabled: boolean;
  printerName: string;
  ipAddress: string;
  port: number;
  paperWidthMm: 58 | 80;
  charsPerLine: number;
  mobilePrintMode: MobilePrintMethod;
  bridgeUrl: string;
  textEncoding: EscPosTextEncoding;
  autoCut: boolean;
  printQrInEscPos: boolean;
  beepOnPrint: boolean;
  openCashDrawer: boolean;
  autoPrintOnMobile: boolean;
  desktopUseBridge: boolean;
}

export interface PrintTemplateConfig {
  title: string;
  headerText: string;
  footerText: string;
  paperSize: PrintPaperSize;
  paperWidthMm?: number;
  showShopContact: boolean;
  showCustomerAddress: boolean;
  showBankQr: boolean;
  showNote: boolean;
  showSignature: boolean;
}

export interface StoreInfoCardConfig {
  id: string;
  visible: boolean;
  title: string;
  description: string;
}

export interface ShopSettings {
  pageTitle: string;
  pageDescription: string;
  shopName: string;
  zaloPhone: string;
  facebookHandle: string;
  pickupAddress: string;
  pickupButtonLabel: string;
  deliveryHours: string;
  bankName: string;
  bankBin: string;
  bankAccountNumber: string;
  bankAccountName: string;
  showHero: boolean;
  heroBadge: string;
  heroTitle: string;
  heroDescription: string;
  heroCtaLabel: string;
  heroImageUrl: string;
  showStoreInfo: boolean;
  storeInfoHeading: string;
  storeInfoSubtitle: string;
  infoCards: StoreInfoCardConfig[];
  showQuickOrderCard: boolean;
  quickOrderTitle: string;
  quickOrderStep1: string;
  quickOrderStep2: string;
  quickOrderStep3: string;
  quickOrderButtonLabel: string;
  showFooter: boolean;
  footerShopTitle: string;
  footerNote: string;
  orderTemplate: PrintTemplateConfig;
  invoiceTemplate: PrintTemplateConfig;
  lanPrinter?: LanPrinterConfig;
  defaultCatalogSort?: SortOption;
}

export interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  phone?: string;
  notes?: string;
  role: UserRole;
}

export interface UserProfileRecord {
  userId: string;
  email: string;
  fullName: string;
  phone: string;
  notes: string;
  role: UserRole;
  createdAt?: string;
  updatedAt?: string;
}

export interface SavedGuestCheckoutInfo {
  customerName: string;
  deliveryMethod: DeliveryMethod;
  phone: string;
  address: string;
}

export type RevenuePeriodMode =
  | 'day'
  | 'week'
  | 'month'
  | 'quarter'
  | 'year'
  | 'custom';

export type RevenueGranularity = 'hour' | 'day' | 'month';

export interface RevenueChartBucket {
  key: string;
  label: string;
  fullLabel: string;
  revenue: number;
  orderCount: number;
}

export interface RevenueChartSummary {
  mode: RevenuePeriodMode;
  granularity: RevenueGranularity;
  rangeLabel: string;
  buckets: RevenueChartBucket[];
  totalRevenue: number;
  totalOrders: number;
  averageOrderValue: number;
  maxBucketRevenue: number;
  matchedQuantity?: number;
  customRangeInvalid?: boolean;
}

export type ProductStockFilter = 'all' | 'below-min' | 'out-of-stock';

export type CustomerGroup =
  | 'Khách lẻ'
  | 'Cơ quan - Trường học'
  | 'Khách sỉ'
  | string;

export interface CustomerRecord {
  id: string;
  phone: string;
  fullName: string;
  defaultAddress: string;
  area?: string | null;
  customerGroup?: CustomerGroup | null;
  taxCode?: string | null;
  bankAccount?: string | null;
  bankName?: string | null;
  email?: string | null;
  defaultPriceTierId?: string | null;
  notes: string;
  totalOrders: number;
  totalSpent: number;
  lastOrderAt: string;
  lastOrderAtIso?: string;
}

export interface PriceTierRecord {
  id: string;
  code: string;
  name: string;
  discountPercent: number;
  sortOrder: number;
  isDefault: boolean;
  isActive: boolean;
  notes: string;
}

export interface ProductTierPriceRecord {
  id?: string;
  productId: string;
  priceTierId: string;
  price: number;
}

export interface WholesaleOrderItemDraft {
  id: string;
  productId: string;
  sku: string;
  name: string;
  categoryLabel: string;
  unitLabel: string;
  conversionFactor: number;
  variant: string;
  unitPrice: number;
  discountPercent: number;
  discountAmount: number;
  quantity: number;
  costPrice: number;
  image: string;
}

export interface WholesaleDraftTab {
  id: string;
  label: string;
  orderCode: string;
  customerId?: string | null;
  customerName: string;
  phone: string;
  address: string;
  note: string;
  priceTierId: string;
  deliveryMethod: DeliveryMethod;
  paymentMethod: PaymentMethod;
  items: WholesaleOrderItemDraft[];
  discountPercent: number;
  discountAmount: number;
  extraFees: ExtraFeeItem[];
  paidAmount: number | null;
  createdAtIso: string;
}

export interface SupplierRecord {
  id: string;
  name: string;
  shortName?: string | null;
  taxCode?: string | null;
  phone: string;
  address: string;
  area?: string | null;
  paymentTerms?: string | null;
  bankAccount?: string | null;
  bankName?: string | null;
  email?: string | null;
  supplyCategory?: string | null;
  notes: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PurchaseOrderItem {
  id?: string;
  productId: string;
  sku: string;
  barcode?: string;
  productName: string;
  unitLabel: string;
  conversionFactor: number;
  quantity: number;
  unitCost: number;
  manualUnitCost?: boolean;
  discountPercent: number;
  discountAmount: number;
  netUnitCost: number;
  sellingPrice?: number;
  lineTotal: number;
  isNewProduct?: boolean;
  identityConfirmed?: boolean;
  newProductCategoryId?: string | null;
  newProductBarcode?: string;
  newProductBrand?: string;
  newProductBaseUnit?: string;
  newProductUnit?: string;
  newProductConversionRate?: number;
  newProductImageUrls?: string[];
  newProductVatPercent?: number | null;
}

export type PurchaseOrderStatus =
  | 'pending'
  | 'confirmed'
  | 'completed'
  | 'cancelled';

export interface PurchaseOrderRecord {
  id?: string;
  poCode: string;
  supplierId?: string | null;
  supplierName: string;
  note: string;
  extraFees?: ExtraFeeItem[];
  extraFeeTotal?: number;
  paidAmount?: number;
  isPaid?: boolean;
  status?: PurchaseOrderStatus;
  isConfirmed?: boolean;
  isDelivered?: boolean;
  stockAdded?: boolean;
  paymentMethod?: CashVoucherPaymentMethod | string;
  totalAmount: number;
  itemCount: number;
  createdByEmail: string;
  importedAt: string;
  importedAtIso?: string;
  items: PurchaseOrderItem[];
}

export type CashVoucherType = 'receipt' | 'payment';

export type CashVoucherCategory =
  | 'customer_debt'
  | 'sales_income'
  | 'supplier_refund'
  | 'other_income'
  | 'supplier_debt'
  | 'purchase_expense'
  | 'shipping_fee'
  | 'operating_expense'
  | 'customer_refund'
  | 'other_expense';

export type CashVoucherPaymentMethod = 'cash' | 'transfer' | 'cod';

export interface CashVoucherRecord {
  id: string;
  voucherCode: string;
  voucherType: CashVoucherType;
  category: CashVoucherCategory;
  amount: number;
  paymentMethod: CashVoucherPaymentMethod | string;
  customerId?: string | null;
  supplierId?: string | null;
  orderId?: string | null;
  purchaseOrderId?: string | null;
  relatedCode: string;
  counterpartyName: string;
  note: string;
  voucherDate: string;
  voucherDateIso?: string;
  createdByEmail: string;
  isAutoGenerated?: boolean;
  createdAt?: string;
}

export interface QuickVoucherDraft {
  voucherType: CashVoucherType;
  category: CashVoucherCategory;
  amount?: number;
  paymentMethod?: CashVoucherPaymentMethod;
  customerId?: string | null;
  supplierId?: string | null;
  orderId?: string | null;
  purchaseOrderId?: string | null;
  relatedCode?: string;
  counterpartyName?: string;
  note?: string;
}

export interface CustomerDebtSummary {
  customerId: string;
  totalOrderAmount: number;
  totalPaidAmount: number;
  debtAmount: number;
  unpaidOrderCount: number;
}

export type StockMovementType =
  | 'purchase_in'
  | 'sale_out'
  | 'sale_cancel_in'
  | 'order_edit_adjust'
  | 'manual_adjust'
  | 'initial_stock';

export interface StockMovementRecord {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  movementType: StockMovementType;
  quantityDelta: number;
  stockBefore: number;
  stockAfter: number;
  referenceCode: string;
  referenceType: string;
  referenceId?: string | null;
  note: string;
  actorEmail: string;
  createdAt: string;
  createdAtIso?: string;
}

export interface SupplierDebtSummary {
  supplierId: string;
  totalPurchaseAmount: number;
  totalPaidAmount: number;
  debtAmount: number;
  unpaidPoCount: number;
}

export interface CashbookSummary {
  totalReceipts: number;
  totalPayments: number;
  netCashflow: number;
  totalReceivable: number;
  totalPayable: number;
  operatingAndExtraExpenses: number;
}

export interface BundlePackItem {
  productId: string;
  productName?: string;
  quantity: number;
}

export interface BundlePack {
  id: string;
  comboCode: string;
  title: string;
  subtitle: string;
  image?: string;
  discountAmount: number;
  bundlePrice: number;
  originalPrice: number;
  items: BundlePackItem[];
}
