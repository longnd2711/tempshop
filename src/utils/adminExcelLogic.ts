import * as XLSX from 'xlsx';
import type {
  CashVoucherCategory,
  CashVoucherPaymentMethod,
  CashVoucherRecord,
  CashVoucherType,
  CategoryNode,
  CustomerRecord,
  DeliveryMethod,
  ExtraFeeItem,
  OrderLifecycleStatus,
  OrderRecord,
  PaymentMethod,
  Product,
  PurchaseOrderItem,
  PurchaseOrderRecord,
  SupplierRecord,
} from '../types/shop';
import type {
  CreateCashVoucherInput,
  CreatePurchaseOrderInput,
  UpsertCustomerInput,
  UpsertProductInput,
} from '../lib/supabaseAdmin';
import {
  CASH_VOUCHER_CATEGORY_LABELS,
  calculatePurchaseSummary,
  computePurchaseLineTotal,
  generatePurchaseCode,
  generateVoucherCode,
  getEffectivePurchasePackOptions,
  normalizeExtraFees,
  parseNullableStockBound,
  parseNullableVatPercent,
  parsePurchaseIntegerInput,
  parseVariantsInput,
  sumExtraFees,
  syncDiscountFromAmount,
  syncDiscountFromPercent,
  formatVariantsInput,
  type PurchaseOrderDraft,
} from './adminLogic';
import { decodeWorkbookFromUpload, parseExcelNumber } from './purchaseExcelLogic';
import {
  calculateCartSummary,
  formatDateTime24hWithWeekday,
  generateUniqueOrderCode,
  normalizeCustomerPhoneInput,
  normalizeVietnameseText,
  resolveCustomerNameAndPhone,
  splitPhoneTokens,
} from './shopLogic';

export interface ParsedExcelImportResult<T> {
  rows: T[];
  matchedCount: number;
  newCount: number;
  skippedCount: number;
  errors: string[];
  errorMessage?: string;
}

function getDateTag(now: Date = new Date()): string {
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${mm}${dd}`;
}

function writeWorkbookFile(
  rows: Record<string, unknown>[],
  headers: string[],
  colWidths: number[],
  sheetName: string,
  fileName: string,
): void {
  const worksheet = XLSX.utils.json_to_sheet(rows, { header: headers });
  worksheet['!cols'] = colWidths.map((wch) => ({ wch }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  XLSX.writeFile(workbook, fileName);
}

function readFirstSheetMatrix(
  data: ArrayBuffer | string,
  fileName: string,
): { matrix: unknown[][]; errorMessage?: string } {
  try {
    const workbook = decodeWorkbookFromUpload(data, fileName);
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return { matrix: [], errorMessage: 'File không có sheet dữ liệu nào.' };
    }
    const sheet = workbook.Sheets[firstSheetName];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
    });
    if (!matrix || matrix.length === 0) {
      return { matrix: [], errorMessage: 'File dữ liệu trống.' };
    }
    return { matrix };
  } catch (err) {
    return {
      matrix: [],
      errorMessage:
        err instanceof Error
          ? `Không thể đọc file Excel/CSV (${err.message}).`
          : 'Không thể đọc file Excel/CSV.',
    };
  }
}

function normalizeHeaderText(rawHeader: unknown): string {
  return normalizeVietnameseText(String(rawHeader ?? ''))
    .replace(/[():\/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function locateHeaderRow<K extends string>(
  matrix: unknown[][],
  matcher: (normalizedHeader: string) => K | null,
  requiredOneOf: K[],
): { headerRowIdx: number; colMap: Map<K, number> } | null {
  for (let r = 0; r < Math.min(10, matrix.length); r++) {
    const row = matrix[r] ?? [];
    const candidate = new Map<K, number>();
    row.forEach((cell, idx) => {
      const key = matcher(normalizeHeaderText(cell));
      if (key && !candidate.has(key)) {
        candidate.set(key, idx);
      }
    });
    if (requiredOneOf.some((req) => candidate.has(req))) {
      return { headerRowIdx: r, colMap: candidate };
    }
  }
  return null;
}

function cellStr(
  row: unknown[],
  colMap: Map<string, number>,
  key: string,
): string {
  const idx = colMap.get(key);
  if (idx === undefined) return '';
  const val = row[idx];
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function cellRaw(
  row: unknown[],
  colMap: Map<string, number>,
  key: string,
): unknown {
  const idx = colMap.get(key);
  return idx !== undefined ? row[idx] : '';
}

function parseVietnameseBoolean(raw: unknown, fallback: boolean): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  const norm = normalizeVietnameseText(String(raw ?? ''));
  if (!norm) return fallback;
  if (['co', 'yes', 'true', '1', 'x', 'hien', 'da'].includes(norm)) {
    return true;
  }
  if (['khong', 'no', 'false', '0', 'an', 'chua'].includes(norm)) {
    return false;
  }
  return fallback;
}

export function formatExtraFeesCell(fees?: ExtraFeeItem[]): string {
  if (!Array.isArray(fees) || fees.length === 0) return '';
  return fees
    .filter((f) => f && (f.label.trim() || f.amount > 0))
    .map((f) => `${f.label.trim() || 'Phụ phí'}:${Math.round(f.amount || 0)}`)
    .join('; ');
}

export function parseExtraFeesCell(raw: string): ExtraFeeItem[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const fees: ExtraFeeItem[] = [];
  for (const part of trimmed.split(/[;|]+/)) {
    const item = part.trim();
    if (!item) continue;
    const colonIdx = item.lastIndexOf(':');
    if (colonIdx > 0) {
      const label = item.slice(0, colonIdx).trim();
      const amt = Math.max(0, Math.round(parseExcelNumber(item.slice(colonIdx + 1))));
      if (label || amt > 0) {
        fees.push({ label: label || 'Phụ phí', amount: amt });
      }
    } else {
      const amt = Math.max(0, Math.round(parseExcelNumber(item)));
      if (amt > 0) {
        fees.push({ label: 'Phụ phí', amount: amt });
      }
    }
  }
  return fees;
}

function cleanPhoneNumber(raw: string): string {
  return normalizeCustomerPhoneInput(raw, { autoPrependZero: true });
}

function parseFlexibleDateIso(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  // Match DD/MM/YYYY [HH:mm]
  const vnMatch = trimmed.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[\s,]+(\d{1,2}):(\d{2}))?$/,
  );
  if (vnMatch) {
    const d = Number(vnMatch[1]);
    const m = Number(vnMatch[2]) - 1;
    const y = Number(vnMatch[3]);
    const hh = vnMatch[4] ? Number(vnMatch[4]) : 12;
    const mm = vnMatch[5] ? Number(vnMatch[5]) : 0;
    const date = new Date(y, m, d, hh, mm, 0, 0);
    if (!Number.isNaN(date.getTime())) {
      return date.toISOString();
    }
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
}

// ============================================================================
// 1. HÀNG HÓA (PRODUCTS)
// ============================================================================

export const PRODUCT_EXCEL_HEADERS = [
  'Mã hàng (SKU)',
  'Mã vạch',
  'Tên hàng',
  'Nhóm hàng',
  'Thương hiệu',
  'ĐVT cơ bản',
  'ĐVT đóng gói',
  'Quy đổi',
  'Giá bán',
  'Giá nhập',
  'Tồn kho',
  'Tồn nhỏ nhất',
  'Tồn lớn nhất',
  'Phân loại',
  'Ghi chú',
  'Hiển thị trang chủ',
  'Thuế VAT (%)',
];

export function buildProductSampleRows(): Record<string, unknown>[] {
  return [
    {
      'Mã hàng (SKU)': 'BUT-TL-027',
      'Mã vạch': '8935001800271',
      'Tên hàng': 'Bút bi Thiên Long TL-027 ngòi 0.5mm',
      'Nhóm hàng': 'Bút viết',
      'Thương hiệu': 'Thiên Long',
      'ĐVT cơ bản': 'Cây',
      'ĐVT đóng gói': 'Hộp 20 cây',
      'Quy đổi': 20,
      'Giá bán': 5000,
      'Giá nhập': 3200,
      'Tồn kho': 120,
      'Tồn nhỏ nhất': 20,
      'Tồn lớn nhất': 200,
      'Phân loại': 'Xanh, Đen, Đỏ',
      'Ghi chú': 'Mực êm, bán chạy đầu năm học',
      'Hiển thị trang chủ': 'Có',
      'Thuế VAT (%)': 8,
    },
    {
      'Mã hàng (SKU)': 'VO-HH-48T',
      'Mã vạch': '8934814012048',
      'Tên hàng': 'Vở ô ly Hồng Hà 48 trang giấy dày',
      'Nhóm hàng': 'Sách vở & Giấy',
      'Thương hiệu': 'Hồng Hà',
      'ĐVT cơ bản': 'Quyển',
      'ĐVT đóng gói': 'Lốc 10 quyển',
      'Quy đổi': 10,
      'Giá bán': 8500,
      'Giá nhập': 6000,
      'Tồn kho': 80,
      'Tồn nhỏ nhất': 30,
      'Tồn lớn nhất': 150,
      'Phân loại': '4 ô ly, 5 ô ly',
      'Ghi chú': 'Chống lóa 100gsm',
      'Hiển thị trang chủ': 'Có',
      'Thuế VAT (%)': '',
    },
  ];
}

export function buildProductExportRows(
  products: Product[],
  categories: CategoryNode[],
): Record<string, unknown>[] {
  const catNameById = new Map(categories.map((c) => [c.id, c.name]));
  return products.map((p) => ({
    'Mã hàng (SKU)': p.sku || '',
    'Mã vạch': p.barcode || '',
    'Tên hàng': p.name || '',
    'Nhóm hàng':
      (p.categoryId ? catNameById.get(p.categoryId) : undefined) ||
      p.categoryLabel ||
      p.category ||
      '',
    'Thương hiệu': p.brand || '',
    'ĐVT cơ bản': p.baseUnit || p.unit || 'Cái',
    'ĐVT đóng gói': p.unit || p.baseUnit || 'Cái',
    'Quy đổi': p.conversionRate ?? 1,
    'Giá bán': Math.round(p.price || 0),
    'Giá nhập': Math.round(p.costPrice ?? 0),
    'Tồn kho': p.stock ?? 0,
    'Tồn nhỏ nhất': p.minStock ?? '',
    'Tồn lớn nhất': p.maxStock ?? '',
    'Phân loại': formatVariantsInput(p.variants),
    'Ghi chú': p.notes || p.description || '',
    'Hiển thị trang chủ': p.isActive !== false ? 'Có' : 'Không',
    'Thuế VAT (%)':
      p.vatPercent !== null && p.vatPercent !== undefined ? p.vatPercent : '',
  }));
}

export function exportProductsToExcel(
  products: Product[],
  categories: CategoryNode[],
  fileName?: string,
): void {
  const rows = buildProductExportRows(products, categories);
  writeWorkbookFile(
    rows,
    PRODUCT_EXCEL_HEADERS,
    [16, 16, 36, 20, 14, 12, 16, 10, 14, 14, 10, 12, 12, 22, 26, 16, 14],
    'HangHoa',
    fileName || `hang-hoa-${getDateTag()}.xlsx`,
  );
}

export function downloadProductTemplateExcel(): void {
  writeWorkbookFile(
    buildProductSampleRows(),
    PRODUCT_EXCEL_HEADERS,
    [16, 16, 36, 20, 14, 12, 16, 10, 14, 14, 10, 12, 12, 22, 26, 16, 14],
    'MauHangHoa',
    'mau-nhap-hang-hoa.xlsx',
  );
}

type ProductColKey =
  | 'sku'
  | 'barcode'
  | 'name'
  | 'category'
  | 'brand'
  | 'baseUnit'
  | 'unit'
  | 'conversionRate'
  | 'sellingPrice'
  | 'costPrice'
  | 'stockQuantity'
  | 'minStock'
  | 'maxStock'
  | 'variants'
  | 'notes'
  | 'isActive'
  | 'vatPercent';

function matchProductHeader(norm: string): ProductColKey | null {
  if (['ma hang sku', 'ma hang', 'sku', 'ma sp', 'ma san pham'].includes(norm)) return 'sku';
  if (['ma vach', 'barcode'].includes(norm)) return 'barcode';
  if (['ten hang', 'ten san pham', 'ten hang hoa', 'name', 'san pham'].includes(norm)) return 'name';
  if (['nhom hang', 'danh muc', 'nhom san pham', 'category'].includes(norm)) return 'category';
  if (['thuong hieu', 'hang sx', 'brand'].includes(norm)) return 'brand';
  if (['dvt co ban', 'don vi co ban', 'base unit'].includes(norm)) return 'baseUnit';
  if (['dvt dong goi', 'don vi dong goi', 'dvt', 'don vi', 'unit'].includes(norm)) return 'unit';
  if (['quy doi', 'he so quy doi', 'conversion rate'].includes(norm)) return 'conversionRate';
  if (['gia ban', 'gia ban le', 'selling price', 'price'].includes(norm)) return 'sellingPrice';
  if (['gia nhap', 'gia von', 'cost price', 'cost'].includes(norm)) return 'costPrice';
  if (['ton kho', 'ton', 'so luong ton', 'stock'].includes(norm)) return 'stockQuantity';
  if (['ton nho nhat', 'ton toi thieu', 'min stock', 'min'].includes(norm)) return 'minStock';
  if (['ton lon nhat', 'ton toi da', 'max stock', 'max'].includes(norm)) return 'maxStock';
  if (['phan loai', 'bien the', 'variants'].includes(norm)) return 'variants';
  if (['ghi chu', 'mo ta', 'notes', 'note'].includes(norm)) return 'notes';
  if (['hien thi trang chu', 'hien thi', 'trang thai', 'is active', 'active'].includes(norm)) return 'isActive';
  if (['thue vat %', 'thue vat', 'vat %', 'vat', 'thue gtgt', 'thue gtgt %', 'vat percent'].includes(norm)) return 'vatPercent';
  return null;
}

export function parseProductsImportWorkbook(
  data: ArrayBuffer | string,
  fileName: string,
  existingProducts: Product[],
  categories: CategoryNode[],
): ParsedExcelImportResult<UpsertProductInput> {
  const { matrix, errorMessage } = readFirstSheetMatrix(data, fileName);
  if (errorMessage) {
    return { rows: [], matchedCount: 0, newCount: 0, skippedCount: 0, errors: [], errorMessage };
  }

  const located = locateHeaderRow<ProductColKey>(matrix, matchProductHeader, ['sku', 'name']);
  if (!located) {
    return {
      rows: [],
      matchedCount: 0,
      newCount: 0,
      skippedCount: 0,
      errors: [],
      errorMessage: 'Không nhận diện được cột tiêu đề (cần có cột Mã hàng (SKU) hoặc Tên hàng).',
    };
  }

  const { headerRowIdx, colMap } = located;
  const existingBySku = new Map<string, Product>();
  for (const p of existingProducts) {
    if (p.sku) existingBySku.set(p.sku.trim().toUpperCase(), p);
  }
  const catByKey = new Map<string, CategoryNode>();
  for (const c of categories) {
    catByKey.set(normalizeVietnameseText(c.name), c);
    catByKey.set(normalizeVietnameseText(c.slug), c);
  }

  const rows: UpsertProductInput[] = [];
  const errors: string[] = [];
  let matchedCount = 0;
  let newCount = 0;
  let skippedCount = 0;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    const rawSku = cellStr(row, colMap, 'sku').toUpperCase();
    const rawName = cellStr(row, colMap, 'name');
    if (!rawSku && !rawName) continue;

    if (!rawSku || !rawName) {
      skippedCount += 1;
      errors.push(`Dòng ${r + 1}: Thiếu Mã hàng (SKU) hoặc Tên hàng.`);
      continue;
    }

    const existing = existingBySku.get(rawSku);
    const catName = cellStr(row, colMap, 'category');
    const matchedCat = catName ? catByKey.get(normalizeVietnameseText(catName)) : undefined;

    const baseUnit = cellStr(row, colMap, 'baseUnit') || existing?.baseUnit || 'Cái';
    const unit = cellStr(row, colMap, 'unit') || existing?.unit || baseUnit;
    const convRaw = parseExcelNumber(cellRaw(row, colMap, 'conversionRate'));
    const conversionRate = convRaw > 0 ? convRaw : existing?.conversionRate ?? 1;
    const sellingPrice = Math.max(
      0,
      colMap.has('sellingPrice')
        ? parseExcelNumber(cellRaw(row, colMap, 'sellingPrice'))
        : existing?.price ?? 0,
    );
    const costPrice = Math.max(
      0,
      colMap.has('costPrice')
        ? parseExcelNumber(cellRaw(row, colMap, 'costPrice'))
        : existing?.costPrice ?? 0,
    );
    const stockQuantity = colMap.has('stockQuantity')
      ? parseExcelNumber(cellRaw(row, colMap, 'stockQuantity'))
      : existing?.stock ?? 0;

    const minRaw = cellStr(row, colMap, 'minStock');
    const maxRaw = cellStr(row, colMap, 'maxStock');
    const minStock = colMap.has('minStock')
      ? parseNullableStockBound(minRaw)
      : existing?.minStock ?? null;
    const maxStock = colMap.has('maxStock')
      ? parseNullableStockBound(maxRaw)
      : existing?.maxStock ?? null;

    const variantsRaw = cellStr(row, colMap, 'variants');
    const variants = colMap.has('variants')
      ? parseVariantsInput(variantsRaw)
      : existing?.variants ?? [];

    const isActive = colMap.has('isActive')
      ? parseVietnameseBoolean(cellRaw(row, colMap, 'isActive'), existing?.isActive !== false)
      : existing?.isActive !== false;

    const vatRaw = cellStr(row, colMap, 'vatPercent');
    const parsedVat = colMap.has('vatPercent')
      ? parseNullableVatPercent(vatRaw)
      : { value: existing?.vatPercent ?? null, isValid: true };

    rows.push({
      id: existing?.id,
      categoryId: matchedCat?.id ?? existing?.categoryId ?? null,
      sku: rawSku,
      barcode: cellStr(row, colMap, 'barcode') || existing?.barcode || undefined,
      name: rawName,
      brand: cellStr(row, colMap, 'brand') || existing?.brand || undefined,
      sellingPrice,
      costPrice,
      stockQuantity,
      minStock,
      maxStock,
      baseUnit,
      unit,
      conversionRate,
      variants,
      imageUrls: existing?.images && existing.images.length > 0 ? existing.images : existing?.image ? [existing.image] : [],
      notes: colMap.has('notes') ? cellStr(row, colMap, 'notes') : existing?.notes || '',
      isActive,
      vatPercent: parsedVat.isValid ? parsedVat.value : existing?.vatPercent ?? null,
      purchasePackOptions: existing?.purchasePackOptions,
    });

    if (existing) matchedCount += 1;
    else newCount += 1;
  }

  return {
    rows,
    matchedCount,
    newCount,
    skippedCount,
    errors,
    errorMessage:
      rows.length === 0 ? 'Không tìm thấy dòng hàng hóa hợp lệ nào trong file.' : undefined,
  };
}

// ============================================================================
// 2. KHÁCH HÀNG (CUSTOMERS)
// ============================================================================

export const CUSTOMER_EXCEL_HEADERS = [
  'Họ và tên',
  'Số điện thoại',
  'Địa chỉ',
  'Khu vực',
  'Nhóm khách hàng',
  'Mã số thuế',
  'Số tài khoản',
  'Ngân hàng',
  'Email',
  'Ghi chú',
];

export function buildCustomerSampleRows(): Record<string, unknown>[] {
  return [
    {
      'Họ và tên': 'Chị Nguyễn Thu Lan',
      'Số điện thoại': '0987654321',
      'Địa chỉ': 'P1204 CT2 Chung cư Bộ Công An',
      'Khu vực': 'Chung cư BCA',
      'Nhóm khách hàng': 'Khách lẻ',
      'Mã số thuế': '',
      'Số tài khoản': '',
      'Ngân hàng': '',
      Email: 'lan.nguyen@example.com',
      'Ghi chú': 'Thường nhận hàng buổi tối sau 19h30',
    },
    {
      'Họ và tên': 'Trường Tiểu học Cổ Nhuế 2',
      'Số điện thoại': '0912345678',
      'Địa chỉ': 'Ngõ 43 Cổ Nhuế, Bắc Từ Liêm, Hà Nội',
      'Khu vực': 'Cổ Nhuế',
      'Nhóm khách hàng': 'Cơ quan - Trường học',
      'Mã số thuế': '0109876543',
      'Số tài khoản': '1903456789012',
      'Ngân hàng': 'Techcombank',
      Email: 'ketoan.conhue2@example.com',
      'Ghi chú': 'Xuất phiếu giao hàng có đóng dấu',
    },
  ];
}

export function buildCustomerExportRows(
  customers: CustomerRecord[],
): Record<string, unknown>[] {
  return customers.map((c) => ({
    'Họ và tên': c.fullName || '',
    'Số điện thoại': c.phone || '',
    'Địa chỉ': c.defaultAddress || '',
    'Khu vực': c.area || '',
    'Nhóm khách hàng': c.customerGroup || 'Khách lẻ',
    'Mã số thuế': c.taxCode || '',
    'Số tài khoản': c.bankAccount || '',
    'Ngân hàng': c.bankName || '',
    Email: c.email || '',
    'Ghi chú': c.notes || '',
  }));
}

export function exportCustomersToExcel(
  customers: CustomerRecord[],
  fileName?: string,
): void {
  writeWorkbookFile(
    buildCustomerExportRows(customers),
    CUSTOMER_EXCEL_HEADERS,
    [28, 15, 34, 18, 22, 16, 18, 16, 24, 28],
    'KhachHang',
    fileName || `khach-hang-${getDateTag()}.xlsx`,
  );
}

export function downloadCustomerTemplateExcel(): void {
  writeWorkbookFile(
    buildCustomerSampleRows(),
    CUSTOMER_EXCEL_HEADERS,
    [28, 15, 34, 18, 22, 16, 18, 16, 24, 28],
    'MauKhachHang',
    'mau-nhap-khach-hang.xlsx',
  );
}

type CustomerColKey =
  | 'fullName'
  | 'phone'
  | 'address'
  | 'area'
  | 'group'
  | 'taxCode'
  | 'bankAccount'
  | 'bankName'
  | 'email'
  | 'notes';

function matchCustomerHeader(norm: string): CustomerColKey | null {
  if (['ho va ten', 'ho ten', 'ten khach hang', 'khach hang', 'full name', 'name'].includes(norm)) return 'fullName';
  if (['so dien thoai', 'dien thoai', 'sdt', 'phone'].includes(norm)) return 'phone';
  if (['dia chi', 'dia chi mac dinh', 'address'].includes(norm)) return 'address';
  if (['khu vuc', 'area'].includes(norm)) return 'area';
  if (['nhom khach hang', 'nhom khach', 'customer group', 'group'].includes(norm)) return 'group';
  if (['ma so thue', 'mst', 'tax code'].includes(norm)) return 'taxCode';
  if (['so tai khoan', 'tai khoan ngan hang', 'stk', 'bank account'].includes(norm)) return 'bankAccount';
  if (['ngan hang', 'bank name', 'bank'].includes(norm)) return 'bankName';
  if (['email', 'mail'].includes(norm)) return 'email';
  if (['ghi chu', 'notes', 'note'].includes(norm)) return 'notes';
  return null;
}

export function parseCustomersImportWorkbook(
  data: ArrayBuffer | string,
  fileName: string,
  existingCustomers: CustomerRecord[],
): ParsedExcelImportResult<UpsertCustomerInput> {
  const { matrix, errorMessage } = readFirstSheetMatrix(data, fileName);
  if (errorMessage) {
    return { rows: [], matchedCount: 0, newCount: 0, skippedCount: 0, errors: [], errorMessage };
  }

  const located = locateHeaderRow<CustomerColKey>(matrix, matchCustomerHeader, [
    'fullName',
    'phone',
  ]);
  if (!located) {
    return {
      rows: [],
      matchedCount: 0,
      newCount: 0,
      skippedCount: 0,
      errors: [],
      errorMessage: 'Không nhận diện được cột tiêu đề (cần cột Họ và tên và Số điện thoại).',
    };
  }

  const { headerRowIdx, colMap } = located;
  const existingByPhone = new Map<string, CustomerRecord>();
  const existingEmptyPhoneByName = new Map<string, CustomerRecord>();
  for (const c of existingCustomers) {
    const clean = cleanPhoneNumber(c.phone);
    const trimmedName = c.fullName.trim();
    const isLegacyNameCopiedPhone =
      Boolean(clean) &&
      trimmedName.length > 0 &&
      clean === trimmedName &&
      !/^[\d\s.\-,;/]+$/.test(clean);
    if (clean) {
      existingByPhone.set(clean, c);
      if (/^[\d\s.\-,;/]+$/.test(clean)) {
        for (const token of splitPhoneTokens(clean)) {
          if (!existingByPhone.has(token)) {
            existingByPhone.set(token, c);
          }
        }
      }
    }
    if ((!clean || isLegacyNameCopiedPhone) && trimmedName) {
      const normName = normalizeVietnameseText(trimmedName);
      if (normName && !existingEmptyPhoneByName.has(normName)) {
        existingEmptyPhoneByName.set(normName, c);
      }
    }
  }

  const rows: UpsertCustomerInput[] = [];
  const errors: string[] = [];
  let matchedCount = 0;
  let newCount = 0;
  let skippedCount = 0;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    const rawFullName = cellStr(row, colMap, 'fullName');
    const rawPhone = cellStr(row, colMap, 'phone');
    if (!rawFullName && !rawPhone) continue;

    const resolved = resolveCustomerNameAndPhone({
      fullName: rawFullName,
      phone: rawPhone,
      autoPrependZero: true,
    });
    if (resolved.hasError) {
      skippedCount += 1;
      errors.push(`Dòng ${r + 1}: ${resolved.errorMessage}`);
      continue;
    }

    const { fullName, phone } = resolved;

    let existing = existingByPhone.get(phone);
    if (!existing && /^[\d\s.\-,;/]+$/.test(phone)) {
      for (const token of splitPhoneTokens(phone)) {
        const matched = existingByPhone.get(token);
        if (matched) {
          existing = matched;
          break;
        }
      }
    }
    if (!existing && !rawPhone && rawFullName) {
      existing = existingEmptyPhoneByName.get(
        normalizeVietnameseText(rawFullName),
      );
    }

    rows.push({
      id: existing?.id,
      phone,
      fullName,
      defaultAddress: cellStr(row, colMap, 'address') || existing?.defaultAddress || '',
      area: cellStr(row, colMap, 'area') || existing?.area || null,
      customerGroup: cellStr(row, colMap, 'group') || existing?.customerGroup || 'Khách lẻ',
      taxCode: cellStr(row, colMap, 'taxCode') || existing?.taxCode || null,
      bankAccount: cellStr(row, colMap, 'bankAccount') || existing?.bankAccount || null,
      bankName: cellStr(row, colMap, 'bankName') || existing?.bankName || null,
      email: cellStr(row, colMap, 'email') || existing?.email || null,
      notes: colMap.has('notes') ? cellStr(row, colMap, 'notes') : existing?.notes || '',
    });

    if (existing) matchedCount += 1;
    else newCount += 1;
  }

  return {
    rows,
    matchedCount,
    newCount,
    skippedCount,
    errors,
    errorMessage:
      rows.length === 0 ? 'Không tìm thấy khách hàng hợp lệ nào trong file.' : undefined,
  };
}

// ============================================================================
// 3. ĐƠN HÀNG (ORDERS)
// ============================================================================

export const ORDER_EXCEL_HEADERS = [
  'Mã đơn',
  'Ngày tạo',
  'Tên khách hàng',
  'Số điện thoại',
  'Địa chỉ',
  'Hình thức giao',
  'Thanh toán',
  'Trạng thái',
  'Đã xác nhận',
  'Đã giao',
  'Đã thanh toán',
  'Mã hàng (SKU)',
  'Tên hàng',
  'Phân loại',
  'ĐVT',
  'Đơn giá',
  'Số lượng',
  'Giảm giá đơn',
  'Phí giao hàng',
  'Phụ phí',
  'Ghi chú',
];

const ORDER_STATUS_LABELS: Record<OrderLifecycleStatus, string> = {
  pending: 'Chờ xác nhận',
  confirmed: 'Đã xác nhận',
  shipping: 'Đang giao',
  completed: 'Hoàn thành',
  cancelled: 'Đã hủy',
};

export function buildOrderSampleRows(): Record<string, unknown>[] {
  return [
    {
      'Mã đơn': 'DH-MAU-01',
      'Ngày tạo': '01/12/2026 19:30',
      'Tên khách hàng': 'Chị Nguyễn Thu Lan',
      'Số điện thoại': '0987654321',
      'Địa chỉ': 'P1204 CT2 Chung cư BCA',
      'Hình thức giao': 'Giao tận nơi',
      'Thanh toán': 'Chuyển khoản',
      'Trạng thái': 'Đã xác nhận',
      'Đã xác nhận': 'Có',
      'Đã giao': 'Không',
      'Đã thanh toán': 'Có',
      'Mã hàng (SKU)': 'BUT-TL-027',
      'Tên hàng': 'Bút bi Thiên Long TL-027 ngòi 0.5mm',
      'Phân loại': 'Xanh',
      ĐVT: 'Cây',
      'Đơn giá': 5000,
      'Số lượng': 5,
      'Giảm giá đơn': 0,
      'Phí giao hàng': 0,
      'Phụ phí': '',
      'Ghi chú': 'Giao buổi tối sau 19h30',
    },
    {
      'Mã đơn': 'DH-MAU-02',
      'Ngày tạo': '01/12/2026 20:00',
      'Tên khách hàng': 'Anh Trần Văn Minh',
      'Số điện thoại': '0912345678',
      'Địa chỉ': 'Tòa 27A1 Green Star',
      'Hình thức giao': 'Giao tận nơi',
      'Thanh toán': 'Tiền mặt (COD)',
      'Trạng thái': 'Hoàn thành',
      'Đã xác nhận': 'Có',
      'Đã giao': 'Có',
      'Đã thanh toán': 'Có',
      'Mã hàng (SKU)': 'VO-HH-48T',
      'Tên hàng': 'Vở ô ly Hồng Hà 48 trang giấy dày',
      'Phân loại': '4 ô ly',
      ĐVT: 'Quyển',
      'Đơn giá': 8500,
      'Số lượng': 10,
      'Giảm giá đơn': 5000,
      'Phí giao hàng': 15000,
      'Phụ phí': 'Đóng gói:5000',
      'Ghi chú': 'Gọi điện trước khi tới sảnh',
    },
  ];
}

export function buildOrderExportRows(orders: OrderRecord[]): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (const order of orders) {
    const statusLabel =
      ORDER_STATUS_LABELS[order.status ?? (order.isConfirmed ? 'confirmed' : 'pending')] ||
      'Chờ xác nhận';
    const deliveryLabel =
      order.deliveryMethod === 'pickup' ? 'Nhận tại CT2.1111' : 'Giao tận nơi';
    const paymentLabel =
      order.paymentMethod === 'cash'
        ? 'Tiền mặt'
        : order.paymentMethod === 'cod'
          ? 'Tiền mặt (COD)'
          : 'Chuyển khoản';
    const extraFeesStr = formatExtraFeesCell(order.extraFees);

    const items = order.items.length > 0 ? order.items : [
      {
        productId: '',
        sku: '',
        name: 'Đơn hàng',
        categoryLabel: '',
        unit: 'Cái',
        variant: 'Tiêu chuẩn',
        unitPrice: order.total,
        quantity: 1,
        image: '',
      },
    ];

    items.forEach((item, idx) => {
      rows.push({
        'Mã đơn': order.orderCode,
        'Ngày tạo': order.createdAt || '',
        'Tên khách hàng': order.customerName,
        'Số điện thoại': order.phone,
        'Địa chỉ': order.address,
        'Hình thức giao': deliveryLabel,
        'Thanh toán': paymentLabel,
        'Trạng thái': statusLabel,
        'Đã xác nhận': order.isConfirmed ? 'Có' : 'Không',
        'Đã giao': order.isDelivered ? 'Có' : 'Không',
        'Đã thanh toán': order.isPaid ? 'Có' : 'Không',
        'Mã hàng (SKU)': item.sku || '',
        'Tên hàng': item.name,
        'Phân loại': item.variant || 'Tiêu chuẩn',
        ĐVT: item.unit || 'Cái',
        'Đơn giá': Math.round(item.unitPrice || 0),
        'Số lượng': item.quantity || 1,
        'Giảm giá đơn': idx === 0 ? Math.round(order.discountAmount ?? 0) : 0,
        'Phí giao hàng': idx === 0 ? Math.round(order.shippingFee ?? 0) : 0,
        'Phụ phí': idx === 0 ? extraFeesStr : '',
        'Ghi chú': order.note || '',
      });
    });
  }
  return rows;
}

export function exportOrdersToExcel(
  orders: OrderRecord[],
  fileName?: string,
): void {
  writeWorkbookFile(
    buildOrderExportRows(orders),
    ORDER_EXCEL_HEADERS,
    [18, 18, 22, 14, 28, 16, 16, 14, 12, 10, 12, 14, 30, 14, 10, 12, 10, 12, 12, 22, 24],
    'DonHang',
    fileName || `don-hang-${getDateTag()}.xlsx`,
  );
}

export function downloadOrderTemplateExcel(): void {
  writeWorkbookFile(
    buildOrderSampleRows(),
    ORDER_EXCEL_HEADERS,
    [18, 18, 22, 14, 28, 16, 16, 14, 12, 10, 12, 14, 30, 14, 10, 12, 10, 12, 12, 22, 24],
    'MauDonHang',
    'mau-nhap-don-hang.xlsx',
  );
}

type OrderColKey =
  | 'orderCode'
  | 'createdAt'
  | 'customerName'
  | 'phone'
  | 'address'
  | 'deliveryMethod'
  | 'paymentMethod'
  | 'status'
  | 'isConfirmed'
  | 'isDelivered'
  | 'isPaid'
  | 'sku'
  | 'productName'
  | 'variant'
  | 'unit'
  | 'unitPrice'
  | 'quantity'
  | 'discountAmount'
  | 'shippingFee'
  | 'extraFees'
  | 'note';

function matchOrderHeader(norm: string): OrderColKey | null {
  if (['ma don', 'ma don hang', 'order code'].includes(norm)) return 'orderCode';
  if (['ngay tao', 'thoi gian', 'created at'].includes(norm)) return 'createdAt';
  if (['ten khach hang', 'khach hang', 'ho ten', 'customer name'].includes(norm)) return 'customerName';
  if (['so dien thoai', 'sdt', 'dien thoai', 'phone'].includes(norm)) return 'phone';
  if (['dia chi', 'dia chi giao', 'address'].includes(norm)) return 'address';
  if (['hinh thuc giao', 'giao nhan', 'delivery method'].includes(norm)) return 'deliveryMethod';
  if (['thanh toan', 'phuong thuc thanh toan', 'payment method'].includes(norm)) return 'paymentMethod';
  if (['trang thai', 'status'].includes(norm)) return 'status';
  if (['da xac nhan', 'xac nhan', 'confirmed'].includes(norm)) return 'isConfirmed';
  if (['da giao', 'giao hang', 'delivered'].includes(norm)) return 'isDelivered';
  if (['da thanh toan', 'da thu tien', 'paid'].includes(norm)) return 'isPaid';
  if (['ma hang sku', 'ma hang', 'sku'].includes(norm)) return 'sku';
  if (['ten hang', 'san pham', 'ten san pham', 'product name'].includes(norm)) return 'productName';
  if (['phan loai', 'variant'].includes(norm)) return 'variant';
  if (['dvt', 'don vi', 'unit'].includes(norm)) return 'unit';
  if (['don gia', 'gia ban', 'unit price', 'price'].includes(norm)) return 'unitPrice';
  if (['so luong', 'sl', 'quantity', 'qty'].includes(norm)) return 'quantity';
  if (['giam gia don', 'giam gia', 'chiet khau', 'discount'].includes(norm)) return 'discountAmount';
  if (['phi giao hang', 'phi ship', 'shipping fee'].includes(norm)) return 'shippingFee';
  if (['phu phi', 'extra fees'].includes(norm)) return 'extraFees';
  if (['ghi chu', 'note'].includes(norm)) return 'note';
  return null;
}

function parseOrderStatusCell(raw: string, isConfirmed: boolean, isDelivered: boolean): OrderLifecycleStatus {
  const norm = normalizeVietnameseText(raw);
  if (norm.includes('huy') || norm === 'cancelled') return 'cancelled';
  if (norm.includes('hoan thanh') || norm === 'completed') return 'completed';
  if (norm.includes('dang giao') || norm === 'shipping') return 'shipping';
  if (norm.includes('xac nhan') || norm === 'confirmed') return 'confirmed';
  if (norm.includes('cho') || norm === 'pending') return 'pending';
  if (isDelivered) return 'completed';
  if (isConfirmed) return 'confirmed';
  return 'pending';
}

export function parseOrdersImportWorkbook(
  data: ArrayBuffer | string,
  fileName: string,
  products: Product[],
  existingOrders: OrderRecord[] = [],
): ParsedExcelImportResult<OrderRecord> {
  const { matrix, errorMessage } = readFirstSheetMatrix(data, fileName);
  if (errorMessage) {
    return { rows: [], matchedCount: 0, newCount: 0, skippedCount: 0, errors: [], errorMessage };
  }

  const located = locateHeaderRow<OrderColKey>(matrix, matchOrderHeader, [
    'customerName',
    'phone',
    'productName',
    'orderCode',
  ]);
  if (!located) {
    return {
      rows: [],
      matchedCount: 0,
      newCount: 0,
      skippedCount: 0,
      errors: [],
      errorMessage: 'Không nhận diện được cột tiêu đề đơn hàng.',
    };
  }

  const { headerRowIdx, colMap } = located;
  const prodBySku = new Map<string, Product>();
  const prodByName = new Map<string, Product>();
  for (const p of products) {
    if (p.sku) prodBySku.set(p.sku.trim().toUpperCase(), p);
    if (p.name) prodByName.set(normalizeVietnameseText(p.name), p);
  }

  const existingCodeSet = new Set(
    existingOrders.map((o) => o.orderCode.trim().toUpperCase()).filter(Boolean),
  );

  interface GroupedOrderDraft {
    orderCode: string;
    createdAtIso?: string;
    customerName: string;
    phone: string;
    address: string;
    deliveryMethod: DeliveryMethod;
    paymentMethod: PaymentMethod;
    status: OrderLifecycleStatus;
    isConfirmed: boolean;
    isDelivered: boolean;
    isPaid: boolean;
    discountAmount: number;
    shippingFee: number;
    extraFees: ExtraFeeItem[];
    note: string;
    items: OrderRecord['items'];
  }

  const groups = new Map<string, GroupedOrderDraft>();
  const errors: string[] = [];
  let skippedCount = 0;
  let seqOffset = existingOrders.length + 1;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    const rawCode = cellStr(row, colMap, 'orderCode');
    const customerName = cellStr(row, colMap, 'customerName');
    const phone = cleanPhoneNumber(cellStr(row, colMap, 'phone'));
    const sku = cellStr(row, colMap, 'sku').toUpperCase();
    const productName = cellStr(row, colMap, 'productName');

    if (!rawCode && !customerName && !phone && !sku && !productName) continue;
    if (!productName && !sku) {
      skippedCount += 1;
      errors.push(`Dòng ${r + 1}: Thiếu Tên hàng hoặc Mã hàng (SKU).`);
      continue;
    }

    const groupKey = rawCode
      ? rawCode.toUpperCase()
      : `AUTO-ROW-${r + 1}-${phone || customerName}`;

    const matchedProd =
      (sku ? prodBySku.get(sku) : undefined) ??
      (productName ? prodByName.get(normalizeVietnameseText(productName)) : undefined);

    const qty = Math.max(1, Math.round(parseExcelNumber(cellRaw(row, colMap, 'quantity')) || 1));
    const unitPrice = colMap.has('unitPrice')
      ? Math.max(0, Math.round(parseExcelNumber(cellRaw(row, colMap, 'unitPrice'))))
      : matchedProd?.price ?? 0;

    const itemEntry = {
      productId: matchedProd?.id ?? sku ?? `imp-${r + 1}`,
      sku: matchedProd?.sku || sku || `IMP-${r + 1}`,
      name: productName || matchedProd?.name || sku,
      categoryLabel: matchedProd?.categoryLabel || matchedProd?.category || '',
      unit: cellStr(row, colMap, 'unit') || matchedProd?.unit || 'Cái',
      variant: cellStr(row, colMap, 'variant') || matchedProd?.variants[0] || 'Tiêu chuẩn',
      unitPrice,
      quantity: qty,
      conversionFactor: 1,
      image: matchedProd?.image || '',
    };

    let draft = groups.get(groupKey);
    if (!draft) {
      let resolvedCode = rawCode.trim();
      if (!resolvedCode || existingCodeSet.has(resolvedCode.toUpperCase())) {
        const candidate = generateUniqueOrderCode(
          new Date(),
          Array.from(existingCodeSet),
          customerName,
        );
        resolvedCode = rawCode ? `${rawCode}-${seqOffset++}` : candidate;
        if (existingCodeSet.has(resolvedCode.toUpperCase())) {
          resolvedCode = candidate;
        }
      }
      existingCodeSet.add(resolvedCode.toUpperCase());

      const delivNorm = normalizeVietnameseText(cellStr(row, colMap, 'deliveryMethod'));
      const deliveryMethod: DeliveryMethod = delivNorm.includes('ct2') || delivNorm.includes('nhan tai') || delivNorm === 'pickup'
        ? 'pickup'
        : 'delivery';

      const payNorm = normalizeVietnameseText(cellStr(row, colMap, 'paymentMethod'));
      const paymentMethod: PaymentMethod =
        payNorm.includes('tien mat') || payNorm === 'cash' || payNorm === 'cod'
          ? 'cash'
          : 'transfer';

      const isConfirmed = parseVietnameseBoolean(cellRaw(row, colMap, 'isConfirmed'), false);
      const isDelivered = parseVietnameseBoolean(cellRaw(row, colMap, 'isDelivered'), false);
      const isPaid = parseVietnameseBoolean(cellRaw(row, colMap, 'isPaid'), false);
      const status = parseOrderStatusCell(cellStr(row, colMap, 'status'), isConfirmed, isDelivered);

      draft = {
        orderCode: resolvedCode,
        createdAtIso: parseFlexibleDateIso(cellStr(row, colMap, 'createdAt')) || new Date().toISOString(),
        customerName: customerName || 'Khách lẻ',
        phone: phone || '0900000000',
        address:
          cellStr(row, colMap, 'address') ||
          (deliveryMethod === 'pickup' ? 'Nhận trực tiếp tại CT2.1111' : ''),
        deliveryMethod,
        paymentMethod,
        status,
        isConfirmed: status === 'confirmed' || status === 'shipping' || status === 'completed' || isConfirmed,
        isDelivered: status === 'completed' || isDelivered,
        isPaid,
        discountAmount: Math.max(0, Math.round(parseExcelNumber(cellRaw(row, colMap, 'discountAmount')))),
        shippingFee: Math.max(0, Math.round(parseExcelNumber(cellRaw(row, colMap, 'shippingFee')))),
        extraFees: parseExtraFeesCell(cellStr(row, colMap, 'extraFees')),
        note: cellStr(row, colMap, 'note'),
        items: [],
      };
      groups.set(groupKey, draft);
    }

    draft.items.push(itemEntry);
  }

  const rows: OrderRecord[] = Array.from(groups.values()).map((g) => {
    const summary = calculateCartSummary(g.items, g.deliveryMethod);
    const extraFeeTotal = sumExtraFees(g.extraFees);
    const total = Math.max(
      0,
      summary.subtotal + g.shippingFee + extraFeeTotal - g.discountAmount,
    );
    const nowDate = g.createdAtIso ? new Date(g.createdAtIso) : new Date();
    return {
      orderCode: g.orderCode,
      createdAt: formatDateTime24hWithWeekday(nowDate),
      createdAtIso: nowDate.toISOString(),
      customerName: g.customerName,
      phone: g.phone,
      address: g.address,
      note: g.note,
      deliveryMethod: g.deliveryMethod,
      paymentMethod: g.paymentMethod,
      items: g.items,
      subtotal: summary.subtotal,
      discountAmount: g.discountAmount,
      shippingFee: g.shippingFee,
      extraFees: g.extraFees,
      extraFeeTotal,
      paidAmount: g.isPaid ? total : 0,
      total,
      status: g.status,
      isConfirmed: g.isConfirmed,
      isDelivered: g.isDelivered,
      isPaid: g.isPaid,
    };
  });

  return {
    rows,
    matchedCount: rows.length,
    newCount: rows.length,
    skippedCount,
    errors,
    errorMessage:
      rows.length === 0 ? 'Không tìm thấy đơn hàng hợp lệ nào trong file.' : undefined,
  };
}

// ============================================================================
// 4. NHẬP HÀNG (PURCHASE ORDERS)
// ============================================================================

export const PURCHASE_EXCEL_HEADERS = [
  'Mã phiếu nhập',
  'Nhà cung cấp',
  'Ngày nhập',
  'Mã hàng (SKU)',
  'Mã vạch',
  'Tên hàng',
  'ĐVT nhập',
  'Hệ số quy đổi',
  'Số lượng',
  'Đơn giá nhập',
  'Chiết khấu %',
  'Chiết khấu (đ)',
  'Giá bán mới',
  'Phụ phí',
  'Đã thanh toán (đ)',
  'Ghi chú',
];

export function buildPurchaseOrdersSampleRows(): Record<string, unknown>[] {
  return [
    {
      'Mã phiếu nhập': 'N6C010900 Hong Ha',
      'Nhà cung cấp': 'VPP Hồng Hà',
      'Ngày nhập': '01/12/2026 09:00',
      'Mã hàng (SKU)': 'BUT-TL-027',
      'Mã vạch': '8935001800271',
      'Tên hàng': 'Bút bi Thiên Long TL-027 ngòi 0.5mm',
      'ĐVT nhập': 'Hộp 20 cây',
      'Hệ số quy đổi': 20,
      'Số lượng': 5,
      'Đơn giá nhập': 64000,
      'Chiết khấu %': 5,
      'Chiết khấu (đ)': 3200,
      'Giá bán mới': 5000,
      'Phụ phí': 'Giao hàng:20000',
      'Đã thanh toán (đ)': 324000,
      'Ghi chú': 'Nhập bổ sung đầu tháng',
    },
    {
      'Mã phiếu nhập': 'N6C011430',
      'Nhà cung cấp': 'Tổng kho Văn phòng phẩm Ba Đình',
      'Ngày nhập': '01/12/2026 14:30',
      'Mã hàng (SKU)': 'VO-HH-48T',
      'Mã vạch': '8934814012048',
      'Tên hàng': 'Vở ô ly Hồng Hà 48 trang giấy dày',
      'ĐVT nhập': 'Quyển',
      'Hệ số quy đổi': 1,
      'Số lượng': 100,
      'Đơn giá nhập': 6000,
      'Chiết khấu %': 0,
      'Chiết khấu (đ)': 0,
      'Giá bán mới': 8500,
      'Phụ phí': '',
      'Đã thanh toán (đ)': 600000,
      'Ghi chú': 'Hàng mới về kho CT2',
    },
  ];
}

export function buildPurchaseOrdersExportRows(
  purchaseOrders: PurchaseOrderRecord[],
): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (const po of purchaseOrders) {
    const extraStr = formatExtraFeesCell(po.extraFees);
    const items = po.items.length > 0 ? po.items : [];
    items.forEach((item, idx) => {
      rows.push({
        'Mã phiếu nhập': po.poCode,
        'Nhà cung cấp': po.supplierName || '',
        'Ngày nhập': po.importedAt || '',
        'Mã hàng (SKU)': item.sku || '',
        'Mã vạch': item.barcode ?? item.newProductBarcode ?? '',
        'Tên hàng': item.productName,
        'ĐVT nhập': item.unitLabel || 'Cái',
        'Hệ số quy đổi': item.conversionFactor || 1,
        'Số lượng': item.quantity,
        'Đơn giá nhập': Math.round(item.unitCost || 0),
        'Chiết khấu %': item.discountPercent || 0,
        'Chiết khấu (đ)': Math.round(item.discountAmount || 0),
        'Giá bán mới': item.sellingPrice !== undefined ? Math.round(item.sellingPrice) : '',
        'Phụ phí': idx === 0 ? extraStr : '',
        'Đã thanh toán (đ)': idx === 0 ? Math.round(po.paidAmount ?? po.totalAmount) : '',
        'Ghi chú': po.note || '',
      });
    });
  }
  return rows;
}

export function exportPurchaseOrdersToExcel(
  purchaseOrders: PurchaseOrderRecord[],
  fileName?: string,
): void {
  writeWorkbookFile(
    buildPurchaseOrdersExportRows(purchaseOrders),
    PURCHASE_EXCEL_HEADERS,
    [18, 26, 18, 16, 18, 32, 14, 12, 10, 14, 12, 14, 14, 22, 16, 26],
    'PhieuNhapHang',
    fileName || `phieu-nhap-hang-${getDateTag()}.xlsx`,
  );
}

export function buildPurchaseOrderRecordFromDraft(
  draft: PurchaseOrderDraft,
  suppliers: SupplierRecord[],
): PurchaseOrderRecord | null {
  const validItems = draft.items.filter((it) =>
    Boolean(
      it.productId ||
        it.isNewProduct ||
        it.sku.trim() ||
        (it.barcode ?? it.newProductBarcode ?? '').trim() ||
        it.productName.trim(),
    ),
  );
  if (validItems.length === 0) return null;

  const extraFees = normalizeExtraFees(draft.extraFees);
  const summary = calculatePurchaseSummary(validItems, extraFees);
  const supplierName =
    draft.supplierMode === 'new'
      ? draft.newSupplier.name.trim() || 'NCC mới'
      : suppliers.find((s) => s.id === draft.selectedSupplierId)?.name ||
        'Chưa chọn NCC';
  const savedDate = draft.savedAtIso ? new Date(draft.savedAtIso) : new Date();
  const validDate = Number.isNaN(savedDate.getTime()) ? new Date() : savedDate;
  const rawPaid = draft.paidAmountInput.trim();
  const paidAmount = rawPaid
    ? Math.max(0, Math.min(summary.totalAmount, parsePurchaseIntegerInput(rawPaid)))
    : 0;

  return {
    id: draft.id,
    poCode: draft.poCode.trim() || 'NH-TAM',
    supplierId:
      draft.supplierMode === 'existing' ? draft.selectedSupplierId || null : null,
    supplierName,
    note: draft.note || '',
    extraFees,
    extraFeeTotal: summary.extraFeeTotal,
    paidAmount,
    isPaid: summary.totalAmount > 0 && paidAmount >= summary.totalAmount,
    status: 'pending',
    isConfirmed: false,
    isDelivered: false,
    stockAdded: false,
    paymentMethod: draft.purchasePaymentMethod,
    totalAmount: summary.totalAmount,
    itemCount: validItems.length,
    createdByEmail: '',
    importedAt: formatDateTime24hWithWeekday(validDate),
    importedAtIso: validDate.toISOString(),
    items: validItems,
  };
}

export function exportPurchaseOrderDraftToExcel(
  draft: PurchaseOrderDraft,
  suppliers: SupplierRecord[],
): boolean {
  const record = buildPurchaseOrderRecordFromDraft(draft, suppliers);
  if (!record) return false;
  const safeCode = (record.poCode || 'TAM')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'TAM';
  exportPurchaseOrdersToExcel([record], `phieu-nhap-tam-${safeCode}.xlsx`);
  return true;
}

export function downloadPurchaseOrdersTemplateExcel(): void {
  writeWorkbookFile(
    buildPurchaseOrdersSampleRows(),
    PURCHASE_EXCEL_HEADERS,
    [18, 26, 18, 16, 18, 32, 14, 12, 10, 14, 12, 14, 14, 22, 16, 26],
    'MauNhapHang',
    'mau-nhap-phieu-nhap-hang.xlsx',
  );
}

type PurchaseDocColKey =
  | 'poCode'
  | 'supplierName'
  | 'importedAt'
  | 'sku'
  | 'barcode'
  | 'productName'
  | 'unitLabel'
  | 'conversionFactor'
  | 'quantity'
  | 'unitCost'
  | 'discountPercent'
  | 'discountAmount'
  | 'sellingPrice'
  | 'extraFees'
  | 'paidAmount'
  | 'note';

function matchPurchaseDocHeader(norm: string): PurchaseDocColKey | null {
  if (['ma phieu nhap', 'ma phieu', 'ma nhap', 'po code'].includes(norm)) return 'poCode';
  if (['nha cung cap', 'ncc', 'supplier'].includes(norm)) return 'supplierName';
  if (['ngay nhap', 'thoi gian', 'imported at'].includes(norm)) return 'importedAt';
  if (['ma hang sku', 'ma hang', 'ma hang hoa', 'ma sp', 'ma san pham', 'ma sku', 'sku', 'product code'].includes(norm)) return 'sku';
  if (['ma vach', 'ma vach barcode', 'so ma vach', 'barcode', 'ean', 'upc'].includes(norm)) return 'barcode';
  if (['ten hang', 'ten hang hoa', 'san pham', 'ten san pham', 'product name'].includes(norm)) return 'productName';
  if (['dvt nhap', 'dvt', 'don vi', 'unit'].includes(norm)) return 'unitLabel';
  if (['he so quy doi', 'quy doi', 'conversion factor'].includes(norm)) return 'conversionFactor';
  if (['so luong', 'sl', 'quantity', 'qty'].includes(norm)) return 'quantity';
  if (['don gia nhap', 'gia nhap', 'don gia', 'unit cost'].includes(norm)) return 'unitCost';
  if (['chiet khau %', 'giam gia %', 'ck %'].includes(norm)) return 'discountPercent';
  if (['chiet khau d', 'chiet khau vnd', 'chiet khau', 'giam gia'].includes(norm)) return 'discountAmount';
  if (['gia ban moi', 'gia ban', 'selling price'].includes(norm)) return 'sellingPrice';
  if (['phu phi', 'extra fees'].includes(norm)) return 'extraFees';
  if (['da thanh toan d', 'da thanh toan', 'da tra', 'paid amount'].includes(norm)) return 'paidAmount';
  if (['ghi chu', 'note'].includes(norm)) return 'note';
  return null;
}

export function parsePurchaseOrdersImportWorkbook(
  data: ArrayBuffer | string,
  fileName: string,
  products: Product[],
  suppliers: SupplierRecord[],
  existingPurchaseOrders: PurchaseOrderRecord[],
): ParsedExcelImportResult<CreatePurchaseOrderInput> {
  const { matrix, errorMessage } = readFirstSheetMatrix(data, fileName);
  if (errorMessage) {
    return { rows: [], matchedCount: 0, newCount: 0, skippedCount: 0, errors: [], errorMessage };
  }

  const located = locateHeaderRow<PurchaseDocColKey>(matrix, matchPurchaseDocHeader, [
    'sku',
    'barcode',
    'productName',
    'poCode',
  ]);
  if (!located) {
    return {
      rows: [],
      matchedCount: 0,
      newCount: 0,
      skippedCount: 0,
      errors: [],
      errorMessage: 'Không nhận diện được cột tiêu đề phiếu nhập hàng.',
    };
  }

  const { headerRowIdx, colMap } = located;
  const prodBySku = new Map<string, Product>();
  const prodByBarcode = new Map<string, Product>();
  for (const p of products) {
    if (p.sku?.trim()) prodBySku.set(p.sku.trim().toUpperCase(), p);
    if (p.barcode?.trim()) prodByBarcode.set(p.barcode.trim().toLowerCase(), p);
  }
  const supplierByName = new Map<string, SupplierRecord>();
  for (const s of suppliers) {
    supplierByName.set(normalizeVietnameseText(s.name), s);
    if (s.shortName) supplierByName.set(normalizeVietnameseText(s.shortName), s);
  }

  const existingCodes = existingPurchaseOrders.map((p) => p.poCode);
  const groups = new Map<string, CreatePurchaseOrderInput>();
  const errors: string[] = [];
  let skippedCount = 0;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    const rawPoCode = cellStr(row, colMap, 'poCode');
    const supplierName = cellStr(row, colMap, 'supplierName');
    const sku = cellStr(row, colMap, 'sku').toUpperCase();
    const barcode = cellStr(row, colMap, 'barcode');
    const productName = cellStr(row, colMap, 'productName');
    if (!rawPoCode && !supplierName && !sku && !barcode && !productName) continue;

    if (!sku && !barcode && !productName) {
      skippedCount += 1;
      errors.push(`Dòng ${r + 1}: Thiếu Mã hàng (SKU), Mã vạch hoặc Tên hàng.`);
      continue;
    }

    const groupKey = rawPoCode
      ? rawPoCode.toUpperCase()
      : `AUTO-PO-${supplierName || 'NCC'}`;

    const skuMatch = sku ? prodBySku.get(sku) : undefined;
    const barcodeMatch = barcode ? prodByBarcode.get(barcode.toLowerCase()) : undefined;
    const matchedProd = skuMatch ?? barcodeMatch;

    if (!matchedProd && !sku) {
      skippedCount += 1;
      errors.push(`Dòng ${r + 1}: Hàng mới "${productName || barcode}" chưa có Mã hàng (SKU).`);
      continue;
    }

    const quantity = Math.max(1, parseExcelNumber(cellRaw(row, colMap, 'quantity')) || 1);
    const unitCost = Math.max(0, Math.round(parseExcelNumber(cellRaw(row, colMap, 'unitCost'))));
    const discPct = parseExcelNumber(cellRaw(row, colMap, 'discountPercent'));
    const discAmt = parseExcelNumber(cellRaw(row, colMap, 'discountAmount'));
    const synced =
      discAmt > 0
        ? syncDiscountFromAmount(unitCost, discAmt)
        : syncDiscountFromPercent(unitCost, discPct);
    const { netUnitCost, lineTotal } = computePurchaseLineTotal(
      quantity,
      unitCost,
      synced.discountAmount,
    );

    const rawUnitLabel = cellStr(row, colMap, 'unitLabel');
    const rawConv = parseExcelNumber(cellRaw(row, colMap, 'conversionFactor'));
    let conversionFactor = rawConv > 0 ? rawConv : 1;
    let unitLabel = rawUnitLabel || 'Cái';

    if (matchedProd) {
      const packs = getEffectivePurchasePackOptions(matchedProd);
      const packMatch = rawUnitLabel
        ? packs.find((p) => normalizeVietnameseText(p.label) === normalizeVietnameseText(rawUnitLabel))
        : packs[0];
      if (packMatch) {
        unitLabel = packMatch.label;
        if (rawConv <= 0) conversionFactor = packMatch.factor;
      } else {
        unitLabel = rawUnitLabel || matchedProd.baseUnit || matchedProd.unit || 'Cái';
      }
    }

    const sellingColVal = cellStr(row, colMap, 'sellingPrice');
    const sellingPrice = sellingColVal
      ? Math.max(0, Math.round(parseExcelNumber(sellingColVal)))
      : matchedProd?.price;

    const resolvedSku = matchedProd?.sku?.trim().toUpperCase() || sku;
    const resolvedBarcode = barcode || matchedProd?.barcode?.trim() || undefined;

    const poItem: PurchaseOrderItem = {
      productId: matchedProd?.id ?? '',
      sku: resolvedSku,
      barcode: resolvedBarcode,
      productName: productName || matchedProd?.name || resolvedSku,
      unitLabel,
      conversionFactor,
      quantity,
      unitCost,
      discountPercent: synced.discountPercent,
      discountAmount: synced.discountAmount,
      netUnitCost,
      sellingPrice,
      lineTotal,
      isNewProduct: !matchedProd,
      newProductBarcode: !matchedProd ? resolvedBarcode : undefined,
      newProductBaseUnit: matchedProd ? undefined : unitLabel,
      newProductUnit: matchedProd ? undefined : unitLabel,
      newProductConversionRate: matchedProd ? undefined : conversionFactor,
      newProductImageUrls: [],
    };

    let group = groups.get(groupKey);
    if (!group) {
      const matchedSupplier = supplierName
        ? supplierByName.get(normalizeVietnameseText(supplierName))
        : undefined;
      const poCode =
        rawPoCode.trim() ||
        generatePurchaseCode(new Date(), matchedSupplier?.shortName || supplierName, existingCodes);
      existingCodes.push(poCode);
      const paidCol = cellStr(row, colMap, 'paidAmount');
      group = {
        poCode,
        supplierId: matchedSupplier?.id ?? null,
        supplierName: supplierName || matchedSupplier?.name || 'Nhà cung cấp lẻ',
        note: cellStr(row, colMap, 'note'),
        updateCostPrice: true,
        items: [],
        extraFees: parseExtraFeesCell(cellStr(row, colMap, 'extraFees')),
        paidAmount: paidCol ? Math.max(0, Math.round(parseExcelNumber(paidCol))) : null,
      };
      groups.set(groupKey, group);
    }

    group.items.push(poItem);
  }

  const rows = Array.from(groups.values());
  return {
    rows,
    matchedCount: rows.length,
    newCount: rows.length,
    skippedCount,
    errors,
    errorMessage:
      rows.length === 0 ? 'Không tìm thấy phiếu nhập hàng hợp lệ nào trong file.' : undefined,
  };
}

// ============================================================================
// 5. THU CHI (CASHBOOK VOUCHERS)
// ============================================================================

export const CASHBOOK_EXCEL_HEADERS = [
  'Mã phiếu',
  'Loại phiếu (Thu/Chi)',
  'Hạng mục',
  'Số tiền',
  'Phương thức',
  'Đối tượng',
  'Mã chứng từ liên quan',
  'Ngày chứng từ',
  'Ghi chú',
];

export function buildCashbookSampleRows(): Record<string, unknown>[] {
  return [
    {
      'Mã phiếu': 'T6C012015',
      'Loại phiếu (Thu/Chi)': 'Thu',
      'Hạng mục': 'Thu nợ khách hàng',
      'Số tiền': 250000,
      'Phương thức': 'Chuyển khoản',
      'Đối tượng': 'Chị Nguyễn Thu Lan',
      'Mã chứng từ liên quan': 'DH-MAU-01',
      'Ngày chứng từ': '01/12/2026 20:15',
      'Ghi chú': 'Khách chuyển khoản VIB phần tiền còn lại',
    },
    {
      'Mã phiếu': 'C6C012100',
      'Loại phiếu (Thu/Chi)': 'Chi',
      'Hạng mục': 'Chi phí giao hàng / vận chuyển / gửi xe',
      'Số tiền': 35000,
      'Phương thức': 'Tiền mặt',
      'Đối tượng': 'Shipper khu vực BCA',
      'Mã chứng từ liên quan': '',
      'Ngày chứng từ': '01/12/2026 21:00',
      'Ghi chú': 'Tiền gửi xe và xăng giao hàng buổi tối',
    },
  ];
}

function formatPaymentMethodLabel(method: string): string {
  if (method === 'transfer') return 'Chuyển khoản';
  if (method === 'cod') return 'COD';
  return 'Tiền mặt';
}

export function buildCashbookExportRows(
  vouchers: CashVoucherRecord[],
): Record<string, unknown>[] {
  return vouchers.map((v) => ({
    'Mã phiếu': v.voucherCode,
    'Loại phiếu (Thu/Chi)': v.voucherType === 'receipt' ? 'Thu' : 'Chi',
    'Hạng mục': CASH_VOUCHER_CATEGORY_LABELS[v.category] || v.category,
    'Số tiền': Math.round(v.amount || 0),
    'Phương thức': formatPaymentMethodLabel(v.paymentMethod),
    'Đối tượng': v.counterpartyName || '',
    'Mã chứng từ liên quan': v.relatedCode || '',
    'Ngày chứng từ': v.voucherDate || '',
    'Ghi chú': v.note || '',
  }));
}

export function exportCashbookToExcel(
  vouchers: CashVoucherRecord[],
  fileName?: string,
): void {
  writeWorkbookFile(
    buildCashbookExportRows(vouchers),
    CASHBOOK_EXCEL_HEADERS,
    [18, 18, 32, 16, 16, 26, 20, 18, 32],
    'ThuChi',
    fileName || `so-quy-thu-chi-${getDateTag()}.xlsx`,
  );
}

export function downloadCashbookTemplateExcel(): void {
  writeWorkbookFile(
    buildCashbookSampleRows(),
    CASHBOOK_EXCEL_HEADERS,
    [18, 18, 32, 16, 16, 26, 20, 18, 32],
    'MauThuChi',
    'mau-nhap-thu-chi.xlsx',
  );
}

type CashColKey =
  | 'voucherCode'
  | 'voucherType'
  | 'category'
  | 'amount'
  | 'paymentMethod'
  | 'counterpartyName'
  | 'relatedCode'
  | 'voucherDate'
  | 'note';

function matchCashHeader(norm: string): CashColKey | null {
  if (['ma phieu', 'ma chung tu', 'voucher code'].includes(norm)) return 'voucherCode';
  if (['loai phieu thu chi', 'loai phieu', 'loai', 'voucher type'].includes(norm)) return 'voucherType';
  if (['hang muc', 'khoan muc', 'category'].includes(norm)) return 'category';
  if (['so tien', 'amount'].includes(norm)) return 'amount';
  if (['phuong thuc', 'thanh toan', 'payment method'].includes(norm)) return 'paymentMethod';
  if (['doi tuong khach ncc', 'doi tuong', 'nguoi nop nhan', 'counterparty'].includes(norm)) return 'counterpartyName';
  if (['ma chung tu lien quan', 'chung tu lien quan', 'related code'].includes(norm)) return 'relatedCode';
  if (['ngay chung tu', 'ngay lap', 'thoi gian', 'voucher date'].includes(norm)) return 'voucherDate';
  if (['ghi chu', 'note'].includes(norm)) return 'note';
  return null;
}

function resolveVoucherCategory(
  raw: string,
  voucherType: CashVoucherType,
): CashVoucherCategory {
  const norm = normalizeVietnameseText(raw);
  if (norm) {
    for (const [key, label] of Object.entries(CASH_VOUCHER_CATEGORY_LABELS)) {
      if (
        norm === key.replace(/_/g, ' ') ||
        norm === key ||
        normalizeVietnameseText(label) === norm ||
        normalizeVietnameseText(label).includes(norm)
      ) {
        return key as CashVoucherCategory;
      }
    }
    if (norm.includes('no khach') || norm.includes('thu no')) return 'customer_debt';
    if (norm.includes('ban hang')) return 'sales_income';
    if (norm.includes('no ncc') || norm.includes('nha cung cap')) return 'supplier_debt';
    if (norm.includes('nhap hang')) return 'purchase_expense';
    if (norm.includes('giao hang') || norm.includes('gui xe') || norm.includes('van chuyen')) {
      return 'shipping_fee';
    }
    if (norm.includes('van hanh')) return 'operating_expense';
    if (norm.includes('hoan tien khach')) return 'customer_refund';
  }
  return voucherType === 'receipt' ? 'other_income' : 'other_expense';
}

export interface CashbookImportContext {
  customers: CustomerRecord[];
  suppliers: SupplierRecord[];
  orders: OrderRecord[];
  purchaseOrders: PurchaseOrderRecord[];
  existingVouchers: CashVoucherRecord[];
}

export function parseCashbookImportWorkbook(
  data: ArrayBuffer | string,
  fileName: string,
  ctx: CashbookImportContext,
): ParsedExcelImportResult<CreateCashVoucherInput> {
  const { matrix, errorMessage } = readFirstSheetMatrix(data, fileName);
  if (errorMessage) {
    return { rows: [], matchedCount: 0, newCount: 0, skippedCount: 0, errors: [], errorMessage };
  }

  const located = locateHeaderRow<CashColKey>(matrix, matchCashHeader, [
    'amount',
    'voucherType',
    'voucherCode',
  ]);
  if (!located) {
    return {
      rows: [],
      matchedCount: 0,
      newCount: 0,
      skippedCount: 0,
      errors: [],
      errorMessage: 'Không nhận diện được cột tiêu đề phiếu thu chi.',
    };
  }

  const { headerRowIdx, colMap } = located;
  const custByName = new Map(ctx.customers.map((c) => [normalizeVietnameseText(c.fullName), c]));
  const suppByName = new Map(ctx.suppliers.map((s) => [normalizeVietnameseText(s.name), s]));
  const orderByCode = new Map(ctx.orders.map((o) => [o.orderCode.trim().toUpperCase(), o]));
  const poByCode = new Map(ctx.purchaseOrders.map((p) => [p.poCode.trim().toUpperCase(), p]));
  const existingCodes = ctx.existingVouchers.map((v) => v.voucherCode);

  const rows: CreateCashVoucherInput[] = [];
  const errors: string[] = [];
  let skippedCount = 0;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    const rawCode = cellStr(row, colMap, 'voucherCode');
    const rawType = cellStr(row, colMap, 'voucherType');
    const amount = Math.max(0, Math.round(parseExcelNumber(cellRaw(row, colMap, 'amount'))));
    if (!rawCode && !rawType && amount <= 0) continue;

    if (amount <= 0) {
      skippedCount += 1;
      errors.push(`Dòng ${r + 1}: Số tiền phải lớn hơn 0.`);
      continue;
    }

    const typeNorm = normalizeVietnameseText(rawType);
    const upperCode = rawCode.trim().toUpperCase();
    const voucherType: CashVoucherType =
      typeNorm.includes('chi') ||
      typeNorm === 'payment' ||
      upperCode.startsWith('PC-') ||
      /^C\d/.test(upperCode)
        ? 'payment'
        : 'receipt';

    const category = resolveVoucherCategory(cellStr(row, colMap, 'category'), voucherType);
    const payNorm = normalizeVietnameseText(cellStr(row, colMap, 'paymentMethod'));
    const paymentMethod: CashVoucherPaymentMethod = payNorm.includes('chuyen')
      ? 'transfer'
      : payNorm.includes('cod')
        ? 'cod'
        : 'cash';

    const counterpartyName = cellStr(row, colMap, 'counterpartyName');
    const relatedCode = cellStr(row, colMap, 'relatedCode');
    const matchedOrder = relatedCode ? orderByCode.get(relatedCode.toUpperCase()) : undefined;
    const matchedPo = relatedCode ? poByCode.get(relatedCode.toUpperCase()) : undefined;
    const matchedCust = counterpartyName
      ? custByName.get(normalizeVietnameseText(counterpartyName))
      : undefined;
    const matchedSupp = counterpartyName
      ? suppByName.get(normalizeVietnameseText(counterpartyName))
      : undefined;

    const voucherCode =
      rawCode.trim() ||
      generateVoucherCode(voucherType, new Date(), existingCodes, counterpartyName);
    existingCodes.push(voucherCode);

    rows.push({
      voucherCode,
      voucherType,
      category,
      amount,
      paymentMethod,
      customerId: matchedOrder?.customerId ?? matchedCust?.id ?? null,
      supplierId: matchedPo?.supplierId ?? matchedSupp?.id ?? null,
      orderId: matchedOrder?.id ?? null,
      purchaseOrderId: matchedPo?.id ?? null,
      relatedCode,
      counterpartyName,
      note: cellStr(row, colMap, 'note'),
      voucherDateIso: parseFlexibleDateIso(cellStr(row, colMap, 'voucherDate')) || new Date().toISOString(),
    });
  }

  return {
    rows,
    matchedCount: rows.length,
    newCount: rows.length,
    skippedCount,
    errors,
    errorMessage:
      rows.length === 0 ? 'Không tìm thấy phiếu thu chi hợp lệ nào trong file.' : undefined,
  };
}
