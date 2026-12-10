import QRCode from 'qrcode';
import { HERO_IMAGE } from '../data/catalog';
import type {
  EscPosTextEncoding,
  LanPrinterConfig,
  MobilePrintMethod,
  OrderRecord,
  PrintPaperSize,
  PrintTemplateConfig,
  ShopSettings,
  SortOption,
  StoreInfoCardConfig,
} from '../types/shop';
import { buildVietQrPayload } from './vietqr';
import {
  formatCleanStockCount,
  formatShortMonthDay,
  formatVnNumber,
  resolveValidDate,
} from './shopLogic';

export const SHOP_SETTINGS_STORAGE_KEY = 'vpp_huong_long_shop_settings_v1';
export const K80_MIN_WIDTH_MM = 55;
export const K80_MAX_WIDTH_MM = 90;
export const K80_DEFAULT_WIDTH_MM = 80;

export const DEFAULT_LAN_PRINTER_CONFIG: LanPrinterConfig = {
  enabled: false,
  printerName: 'KiotViet KV804',
  ipAddress: '192.168.1.200',
  port: 9100,
  paperWidthMm: 80,
  charsPerLine: 48,
  mobilePrintMode: 'rawbt-escpos',
  bridgeUrl: 'http://localhost:9109/print',
  textEncoding: 'ascii',
  autoCut: true,
  printQrInEscPos: true,
  beepOnPrint: false,
  openCashDrawer: false,
  autoPrintOnMobile: true,
  desktopUseBridge: false,
};

export const DEFAULT_SHOP_SETTINGS: ShopSettings = {
  pageTitle: 'Văn phòng phẩm Hương Long — Đồ dùng học sinh, Đồ chơi & Tạp hóa',
  pageDescription:
    'Văn phòng phẩm Hương Long — Chọn nhanh văn phòng phẩm, đồ dùng học sinh, đồ chơi và tạp hóa, giao tận nơi 19:00 – 22:00 hằng ngày.',
  shopName: 'VPP Hương Long',
  zaloPhone: '0916 319 452',
  facebookHandle: 'thuhuong.nguyen.180',
  pickupAddress: 'CT2.1111',
  pickupButtonLabel: 'Nhận tại CT2.1111',
  deliveryHours: '19:00 – 22:00 hằng ngày',
  bankName: 'VIB',
  bankBin: '970441',
  bankAccountNumber: '916219452',
  bankAccountName: 'Nguyễn Thu Hương',
  showHero: true,
  heroBadge: 'Giao hàng tận nơi · 19:00 - 22:00 hàng ngày.',
  heroTitle: 'Giao hàng tận nơi Chung cư BCA, Green Star, An Bình',
  heroDescription:
    'Shop vẫn chưa tìm thuê được mặt bằng, bố mẹ đặt đơn bút, vở, đồ dùng cho học tập cho các con, shop sẽ giao buổi tối từ 19:00 – 22:00 hằng ngày.',
  heroCtaLabel: 'Chọn sản phẩm ngay',
  heroImageUrl: HERO_IMAGE,
  showStoreInfo: true,
  storeInfoHeading:
    'Giao hàng Chung cư Chiến Sĩ Bộ Công An, Green Star, An Bình',
  storeInfoSubtitle:
    'Cửa hàng tạm thời chỉ nhận giao khu dân cư và trường học lân cận. Khách có yêu cầu khác vui lòng liên hệ zalo 0916 319 452 hoặc fb: thuhuong.nguyen.180',
  infoCards: [
    {
      id: 'evening-delivery',
      visible: true,
      title: 'Giao trong ngày 19:00-22:00',
      description:
        'Miễn phí ship Chung cư Chiến Sĩ Bộ Công An, Green Star, An Bình. Giao điểm khác hoặc giờ hành chính vui lòng liên hệ shop.',
    },
  ],
  showQuickOrderCard: true,
  quickOrderTitle: 'Đặt hàng nhanh',
  quickOrderStep1: 'Chọn sản phẩm bằng nút Thêm nhanh.',
  quickOrderStep2:
    'Mở giỏ hàng, kiểm tra số lượng và điền Tên, số điện thoại, địa chỉ nhận.',
  quickOrderStep3: 'Xác nhận đơn, chuyển khoản hoặc thanh toán khi nhận hàng.',
  quickOrderButtonLabel: 'Kiểm tra giỏ hàng hiện tại',
  showFooter: true,
  footerShopTitle: 'Shop VPP Hương Long',
  footerNote:
    'Hiện tại shop chỉ nhận giao hàng buổi tối, dự kiến sang năm sẽ mở cửa hàng trong khu, cảm ơn gia đình đã ủng hộ.',
  orderTemplate: {
    title: 'HÓA ĐƠN ĐẶT HÀNG',
    headerText: 'Văn phòng phẩm · Đồ dùng học sinh · Tạp hóa',
    footerText: 'Cảm ơn quý khách đã ủng hộ cửa hàng!',
    paperSize: 'K80',
    paperWidthMm: K80_DEFAULT_WIDTH_MM,
    showShopContact: false,
    showCustomerAddress: true,
    showBankQr: true,
    showNote: true,
    showSignature: false,
  },
  invoiceTemplate: {
    title: 'HÓA ĐƠN BÁN HÀNG',
    headerText: 'Văn phòng phẩm · Đồ dùng học sinh · Tạp hóa',
    footerText: 'Cảm ơn quý khách đã ủng hộ cửa hàng!',
    paperSize: 'K80',
    paperWidthMm: K80_DEFAULT_WIDTH_MM,
    showShopContact: false,
    showCustomerAddress: true,
    showBankQr: true,
    showNote: true,
    showSignature: false,
  },
  lanPrinter: { ...DEFAULT_LAN_PRINTER_CONFIG },
  defaultCatalogSort: 'popular',
};

export function isValidIpv4Address(raw: string): boolean {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  return match.slice(1).every((part) => {
    if (part.length > 1 && part.startsWith('0')) return false;
    const num = Number(part);
    return Number.isInteger(num) && num >= 0 && num <= 255;
  });
}

export function isValidTcpPort(port: unknown): boolean {
  const num = Number(port);
  return Number.isInteger(num) && num >= 1 && num <= 65535;
}

export function resolveEscPosCharsPerLine(paperWidthMm: number): number {
  return paperWidthMm <= 60 ? 32 : 48;
}

export function normalizeLanPrinterConfig(raw: unknown): LanPrinterConfig {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const def = DEFAULT_LAN_PRINTER_CONFIG;

  const rawWidth = Number(obj.paperWidthMm);
  const paperWidthMm: 58 | 80 = rawWidth === 58 ? 58 : 80;

  const rawChars = Number(obj.charsPerLine);
  const defaultChars = resolveEscPosCharsPerLine(paperWidthMm);
  const charsPerLine =
    Number.isInteger(rawChars) && rawChars >= 24 && rawChars <= 64
      ? rawChars
      : defaultChars;

  const rawPort = Number(obj.port);
  const port = isValidTcpPort(rawPort) ? rawPort : def.port;

  const rawMode = obj.mobilePrintMode;
  const mobilePrintMode: MobilePrintMethod =
    rawMode === 'rawbt-escpos' ||
    rawMode === 'browser-print' ||
    rawMode === 'bridge-http'
      ? rawMode
      : def.mobilePrintMode;

  const rawEncoding = obj.textEncoding;
  const textEncoding: EscPosTextEncoding =
    rawEncoding === 'utf8' || rawEncoding === 'ascii'
      ? rawEncoding
      : def.textEncoding;

  const rawIp = typeof obj.ipAddress === 'string' ? obj.ipAddress.trim() : '';
  const rawName =
    typeof obj.printerName === 'string' ? obj.printerName.trim() : '';
  const rawBridge =
    typeof obj.bridgeUrl === 'string' ? obj.bridgeUrl.trim() : '';

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : def.enabled,
    printerName: rawName || def.printerName,
    ipAddress: rawIp || def.ipAddress,
    port,
    paperWidthMm,
    charsPerLine,
    mobilePrintMode,
    bridgeUrl: rawBridge || def.bridgeUrl,
    textEncoding,
    autoCut: typeof obj.autoCut === 'boolean' ? obj.autoCut : def.autoCut,
    printQrInEscPos:
      typeof obj.printQrInEscPos === 'boolean'
        ? obj.printQrInEscPos
        : def.printQrInEscPos,
    beepOnPrint:
      typeof obj.beepOnPrint === 'boolean' ? obj.beepOnPrint : def.beepOnPrint,
    openCashDrawer:
      typeof obj.openCashDrawer === 'boolean'
        ? obj.openCashDrawer
        : def.openCashDrawer,
    autoPrintOnMobile:
      typeof obj.autoPrintOnMobile === 'boolean'
        ? obj.autoPrintOnMobile
        : def.autoPrintOnMobile,
    desktopUseBridge:
      typeof obj.desktopUseBridge === 'boolean'
        ? obj.desktopUseBridge
        : def.desktopUseBridge,
  };
}

export function normalizeSortOption(
  value: unknown,
  fallback: SortOption = 'popular',
): SortOption {
  if (
    value === 'popular' ||
    value === 'newest' ||
    value === 'name-asc' ||
    value === 'price-asc' ||
    value === 'price-desc'
  ) {
    return value;
  }
  return fallback;
}

function sanitizeString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function sanitizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizePaperSize(
  value: unknown,
  fallback: PrintPaperSize,
): PrintPaperSize {
  if (value === 'K80' || value === 'A5' || value === 'A4') {
    return value;
  }
  return fallback;
}

export function clampK80PaperWidthMm(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return K80_DEFAULT_WIDTH_MM;
  }
  return Math.min(K80_MAX_WIDTH_MM, Math.max(K80_MIN_WIDTH_MM, Math.round(num)));
}

function normalizePrintTitle(rawTitle: unknown, fallbackTitle: string): string {
  const cleaned = sanitizeString(rawTitle, fallbackTitle).trim();
  if (!cleaned || cleaned.toUpperCase() === 'PHIẾU ĐẶT HÀNG') {
    return fallbackTitle;
  }
  return cleaned;
}

function normalizePrintTemplate(
  raw: unknown,
  fallback: PrintTemplateConfig,
): PrintTemplateConfig {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    title: normalizePrintTitle(obj.title, fallback.title),
    headerText: sanitizeString(obj.headerText, fallback.headerText),
    footerText: sanitizeString(obj.footerText, fallback.footerText),
    paperSize: normalizePaperSize(obj.paperSize, fallback.paperSize),
    paperWidthMm: clampK80PaperWidthMm(
      obj.paperWidthMm ?? fallback.paperWidthMm ?? K80_DEFAULT_WIDTH_MM,
    ),
    showShopContact: sanitizeBoolean(
      obj.showShopContact,
      fallback.showShopContact,
    ),
    showCustomerAddress: sanitizeBoolean(
      obj.showCustomerAddress,
      fallback.showCustomerAddress,
    ),
    showBankQr: sanitizeBoolean(obj.showBankQr, fallback.showBankQr),
    showNote: sanitizeBoolean(obj.showNote, fallback.showNote),
    showSignature: sanitizeBoolean(obj.showSignature, fallback.showSignature),
  };
}

function normalizeInfoCards(
  raw: unknown,
  fallback: StoreInfoCardConfig[],
): StoreInfoCardConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return fallback.map((card) => ({ ...card }));
  }
  return fallback.map((defCard, index) => {
    const candidate = raw[index];
    const obj =
      candidate && typeof candidate === 'object'
        ? (candidate as Record<string, unknown>)
        : {};
    return {
      id: sanitizeString(obj.id, defCard.id) || defCard.id,
      visible: sanitizeBoolean(obj.visible, defCard.visible),
      title: sanitizeString(obj.title, defCard.title),
      description: sanitizeString(obj.description, defCard.description),
    };
  });
}

export function normalizeShopSettings(raw: unknown): ShopSettings {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const def = DEFAULT_SHOP_SETTINGS;
  return {
    pageTitle: sanitizeString(obj.pageTitle, def.pageTitle),
    pageDescription: sanitizeString(obj.pageDescription, def.pageDescription),
    shopName: sanitizeString(obj.shopName, def.shopName),
    zaloPhone: sanitizeString(obj.zaloPhone, def.zaloPhone),
    facebookHandle: sanitizeString(obj.facebookHandle, def.facebookHandle),
    pickupAddress: sanitizeString(obj.pickupAddress, def.pickupAddress),
    pickupButtonLabel: sanitizeString(
      obj.pickupButtonLabel,
      def.pickupButtonLabel,
    ),
    deliveryHours: sanitizeString(obj.deliveryHours, def.deliveryHours),
    bankName: sanitizeString(obj.bankName, def.bankName),
    bankBin: sanitizeString(obj.bankBin, def.bankBin),
    bankAccountNumber: sanitizeString(
      obj.bankAccountNumber,
      def.bankAccountNumber,
    ),
    bankAccountName: sanitizeString(obj.bankAccountName, def.bankAccountName),
    showHero: sanitizeBoolean(obj.showHero, def.showHero),
    heroBadge: sanitizeString(obj.heroBadge, def.heroBadge),
    heroTitle: sanitizeString(obj.heroTitle, def.heroTitle),
    heroDescription: sanitizeString(obj.heroDescription, def.heroDescription),
    heroCtaLabel: sanitizeString(obj.heroCtaLabel, def.heroCtaLabel),
    heroImageUrl: sanitizeString(obj.heroImageUrl, def.heroImageUrl) || HERO_IMAGE,
    showStoreInfo: sanitizeBoolean(obj.showStoreInfo, def.showStoreInfo),
    storeInfoHeading: sanitizeString(
      obj.storeInfoHeading,
      def.storeInfoHeading,
    ),
    storeInfoSubtitle: sanitizeString(
      obj.storeInfoSubtitle,
      def.storeInfoSubtitle,
    ),
    infoCards: normalizeInfoCards(obj.infoCards, def.infoCards),
    showQuickOrderCard: sanitizeBoolean(
      obj.showQuickOrderCard,
      def.showQuickOrderCard,
    ),
    quickOrderTitle: sanitizeString(obj.quickOrderTitle, def.quickOrderTitle),
    quickOrderStep1: sanitizeString(obj.quickOrderStep1, def.quickOrderStep1),
    quickOrderStep2: sanitizeString(obj.quickOrderStep2, def.quickOrderStep2),
    quickOrderStep3: sanitizeString(obj.quickOrderStep3, def.quickOrderStep3),
    quickOrderButtonLabel: sanitizeString(
      obj.quickOrderButtonLabel,
      def.quickOrderButtonLabel,
    ),
    showFooter: sanitizeBoolean(obj.showFooter, def.showFooter),
    footerShopTitle: sanitizeString(obj.footerShopTitle, def.footerShopTitle),
    footerNote: sanitizeString(obj.footerNote, def.footerNote),
    orderTemplate: normalizePrintTemplate(obj.orderTemplate, def.orderTemplate),
    invoiceTemplate: normalizePrintTemplate(
      obj.invoiceTemplate,
      def.invoiceTemplate,
    ),
    lanPrinter: normalizeLanPrinterConfig(obj.lanPrinter),
    defaultCatalogSort: normalizeSortOption(
      obj.defaultCatalogSort,
      def.defaultCatalogSort ?? 'popular',
    ),
  };
}

export function formatZaloHref(zaloPhone: string): string {
  const digits = zaloPhone.replace(/\D/g, '');
  return `https://zalo.me/${digits || '0916319452'}`;
}

export function formatFacebookHref(facebookHandle: string): string {
  const trimmed = facebookHandle.trim();
  if (!trimmed) return 'https://www.facebook.com/thuhuong.nguyen.180';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://www.facebook.com/${trimmed.replace(/^\/+/, '')}`;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatPrintNumber(amount: number): string {
  const clean = Math.round(Number(amount) || 0);
  return formatVnNumber(clean, { maximumFractionDigits: 0 });
}

export function formatOrderDayMonth(
  order: Pick<OrderRecord, 'createdAt' | 'createdAtIso'>,
): string {
  if (order.createdAtIso) {
    const parsedIso = resolveValidDate(order.createdAtIso);
    if (parsedIso) return formatShortMonthDay(parsedIso);
  }
  const rawDisplay = (order.createdAt || '').trim();
  if (rawDisplay) {
    const parsedDisplay = resolveValidDate(rawDisplay);
    if (parsedDisplay) return formatShortMonthDay(parsedDisplay);
    const vnMatch = rawDisplay.match(/(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?/);
    if (vnMatch) {
      return `t${vnMatch[2].padStart(2, '0')}/${vnMatch[1].padStart(2, '0')}`;
    }
  }
  return formatShortMonthDay(new Date());
}

const VN_DIGITS = [
  'không',
  'một',
  'hai',
  'ba',
  'bốn',
  'năm',
  'sáu',
  'bảy',
  'tám',
  'chín',
];

function readThreeDigitsVn(num: number, showZeroHundreds: boolean): string {
  const hundreds = Math.floor(num / 100);
  const tens = Math.floor((num % 100) / 10);
  const ones = num % 10;
  const parts: string[] = [];

  if (hundreds > 0 || showZeroHundreds) {
    parts.push(`${VN_DIGITS[hundreds]} trăm`);
  }
  if (tens === 0 && ones > 0 && (hundreds > 0 || showZeroHundreds)) {
    parts.push('linh');
  } else if (tens === 1) {
    parts.push('mười');
  } else if (tens > 1) {
    parts.push(`${VN_DIGITS[tens]} mươi`);
  }

  if (ones > 0) {
    if (ones === 1 && tens > 1) {
      parts.push('mốt');
    } else if (ones === 5 && tens >= 1) {
      parts.push('lăm');
    } else {
      parts.push(VN_DIGITS[ones]);
    }
  }

  return parts.join(' ');
}

export function formatVndInWords(amount: number): string {
  const clean = Math.max(0, Math.round(Number(amount) || 0));
  if (clean === 0) return 'Không đồng';

  const units = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];
  const groups: number[] = [];
  let remaining = clean;
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  const words: string[] = [];
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const groupVal = groups[i];
    if (groupVal === 0) continue;
    const hasHigherGroup = i < groups.length - 1;
    const chunk = readThreeDigitsVn(groupVal, hasHigherGroup);
    if (chunk) {
      words.push(units[i] ? `${chunk} ${units[i]}` : chunk);
    }
  }

  const joined = `${words.join(' ').replace(/\s+/g, ' ').trim()} đồng`;
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export function resolveOrderPrintTitle(
  tpl: PrintTemplateConfig,
  _mode: 'order' | 'invoice' = 'invoice',
): string {
  const raw = (tpl.title ?? '').trim();
  if (
    !raw ||
    raw.toUpperCase() === 'PHIẾU ĐẶT HÀNG' ||
    raw.toUpperCase() === 'HÓA ĐƠN ĐẶT HÀNG'
  ) {
    return 'HÓA ĐƠN BÁN HÀNG';
  }
  return raw;
}

function buildInlineVietQrSvg(
  params: {
    bankBin?: string;
    accountNumber: string;
    amount: number;
    orderId: string;
  },
  sizePx: number,
): string {
  try {
    const payload = buildVietQrPayload(params);
    const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const margin = 2;
    const totalSize = count + margin * 2;
    const pathParts: string[] = [];

    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.modules.get(row, col)) {
          pathParts.push(`M${col + margin},${row + margin}h1v1h-1z`);
        }
      }
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalSize} ${totalSize}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="Mã QR chuyển khoản ${escapeHtml(params.orderId)}"><rect width="100%" height="100%" fill="#ffffff"/><path d="${pathParts.join('')}" fill="#0f172a"/></svg>`;
  } catch {
    return '';
  }
}

export function buildOrderPrintHtml(
  order: OrderRecord,
  settings: ShopSettings,
  _mode: 'order' | 'invoice' = 'invoice',
): string {
  const tpl = settings.invoiceTemplate;
  const resolvedTitle = resolveOrderPrintTitle(tpl, 'invoice');
  const k80WidthMm = clampK80PaperWidthMm(tpl.paperWidthMm);
  const scale = tpl.paperSize === 'K80' ? k80WidthMm / 80 : tpl.paperSize === 'A5' ? 1.08 : 1.16;

  const pageWidth =
    tpl.paperSize === 'K80'
      ? `${k80WidthMm}mm`
      : tpl.paperSize === 'A5'
        ? '148mm'
        : '210mm';
  const bodyMaxWidth =
    tpl.paperSize === 'K80'
      ? `${k80WidthMm}mm`
      : tpl.paperSize === 'A5'
        ? '138mm'
        : '192mm';
  const px = (base: number) => `${(base * scale).toFixed(1)}px`;

  const customerInfoParts = [
    (order.customerName || '').trim(),
    ...(tpl.showCustomerAddress
      ? [(order.address || '').trim(), (order.phone || '').trim()]
      : []),
  ].filter(Boolean);
  const customerSummaryLine = customerInfoParts.join(' - ');

  const itemsRowsHtml = order.items
    .map((item) => {
      const qty = Math.max(0, Number(item.quantity) || 0);
      const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
      const lineTotal = Math.round(unitPrice * qty);
      const variantLabel =
        item.variant && item.variant !== 'Tiêu chuẩn'
          ? ` - ${escapeHtml(item.variant)}`
          : '';
      const unitLabel = item.unit ? ` (${escapeHtml(item.unit)})` : '';
      return `
        <tr class="item-name-row">
          <td colspan="3" class="item-title">${escapeHtml(item.name)}${variantLabel}${unitLabel}</td>
        </tr>
        <tr class="item-detail-row">
          <td class="col-price">${escapeHtml(formatPrintNumber(unitPrice))}</td>
          <td class="col-qty">${escapeHtml(formatCleanStockCount(qty))}</td>
          <td class="col-total">${escapeHtml(formatPrintNumber(lineTotal))}</td>
        </tr>
      `;
    })
    .join('');

  const discountAmount = Math.max(0, Number(order.discountAmount ?? 0) || 0);
  const shippingFee = Math.max(0, Number(order.shippingFee ?? 0) || 0);
  const extraFeesList = Array.isArray(order.extraFees)
    ? order.extraFees.filter((f) => Math.max(0, Number(f.amount) || 0) > 0)
    : [];
  const extraFeeTotal = Math.max(
    0,
    Math.round(Number(order.extraFeeTotal ?? 0) || 0),
  );
  const paidAmount = Math.max(0, Number(order.paidAmount ?? 0) || 0);
  const remainingAmount = Math.max(0, Math.round(order.total - paidAmount));
  const qrAmount =
    paidAmount > 0 && remainingAmount > 0
      ? remainingAmount
      : Math.max(0, Math.round(order.total));

  const extraFeesRowsHtml =
    extraFeesList.length > 0
      ? extraFeesList
          .map(
            (fee) => `
          <tr>
            <td class="sum-label">Phụ phí (${escapeHtml(fee.label)}):</td>
            <td class="sum-val">${escapeHtml(formatPrintNumber(fee.amount))}</td>
          </tr>
        `,
          )
          .join('')
      : extraFeeTotal > 0
        ? `
          <tr>
            <td class="sum-label">Phụ phí:</td>
            <td class="sum-val">${escapeHtml(formatPrintNumber(extraFeeTotal))}</td>
          </tr>
        `
        : '';

  const qrSizePx = Math.round(
    (tpl.paperSize === 'K80' ? 156 : 168) * Math.min(1.2, Math.max(0.68, scale)),
  );
  const qrSvg =
    tpl.showBankQr && settings.bankAccountNumber
      ? buildInlineVietQrSvg(
          {
            bankBin: settings.bankBin,
            accountNumber: settings.bankAccountNumber,
            amount: qrAmount,
            orderId: order.orderCode,
          },
          qrSizePx,
        )
      : '';

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(resolvedTitle)} - ${escapeHtml(order.orderCode)}</title>
  <style>
    @page { size: ${pageWidth} auto; margin: ${tpl.paperSize === 'K80' ? '1.5mm' : '8mm'}; }
    * { box-sizing: border-box; }
    @media screen {
      html {
        background: #e2e8f0;
        padding: 12px 0;
      }
      body {
        box-shadow: 0 2px 10px rgba(15, 23, 42, 0.08);
      }
    }
    @media print {
      html, body {
        background: #ffffff !important;
        padding: 0;
        box-shadow: none !important;
      }
    }
    body {
      margin: 0 auto;
      padding: ${tpl.paperSize === 'K80' ? `${(2.5 * scale).toFixed(1)}mm ${(3 * scale).toFixed(1)}mm` : '16px'};
      width: ${bodyMaxWidth};
      max-width: 100%;
      font-family: "Times New Roman", Times, Georgia, serif;
      font-size: ${px(11.5)};
      line-height: 1.38;
      color: #0f172a;
      background: #ffffff;
    }
    .doc-header {
      text-align: center;
      margin-bottom: ${px(8)};
    }
    .shop-name {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: ${px(14.5)};
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.02em;
    }
    .header-sub {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: ${px(10)};
      color: #475569;
      margin-top: ${px(2)};
    }
    .doc-title {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      margin-top: ${px(7)};
      font-size: ${px(13.5)};
      font-weight: 800;
      letter-spacing: 0.03em;
      text-transform: uppercase;
    }
    .doc-meta-line {
      margin-top: ${px(4)};
      font-size: ${px(11)};
      font-weight: 600;
      color: #0f172a;
    }
    .doc-customer-line {
      margin-top: ${px(2)};
      font-size: ${px(11)};
      color: #1e293b;
      word-break: break-word;
    }
    .items-table {
      width: 100%;
      border-collapse: collapse;
      margin: ${px(7)} 0 ${px(6)};
      font-size: ${px(11.5)};
      font-variant-numeric: tabular-nums;
    }
    .items-table thead th {
      border-top: 1.5px solid #0f172a;
      border-bottom: 1.5px solid #0f172a;
      padding: ${px(4)} ${px(2)};
      font-weight: 700;
      color: #0f172a;
    }
    .col-price { width: 38%; text-align: left; }
    .col-qty { width: 22%; text-align: center; }
    .col-total { width: 40%; text-align: right; }
    .item-name-row td {
      padding: ${px(4.5)} ${px(2)} ${px(1)};
      font-weight: 500;
      border-bottom: none;
      word-break: break-word;
    }
    .item-detail-row td {
      padding: ${px(1)} ${px(2)} ${px(4.5)};
      border-bottom: 1px dashed #334155;
      vertical-align: middle;
    }
    .item-detail-row .col-total {
      font-weight: 500;
    }
    .summary-wrap {
      margin-top: ${px(5)};
    }
    .summary-table {
      margin-left: auto;
      border-collapse: collapse;
      font-size: ${px(11.5)};
      font-variant-numeric: tabular-nums;
    }
    .summary-table td {
      padding: ${px(1.5)} ${px(2)};
      vertical-align: baseline;
    }
    .sum-label {
      text-align: right;
      font-weight: 700;
      padding-right: ${px(12)} !important;
      white-space: nowrap;
    }
    .sum-val {
      text-align: right;
      font-weight: 700;
      min-width: ${px(58)};
      white-space: nowrap;
    }
    .sum-grand td {
      padding-top: ${px(3)};
      font-size: ${px(12.2)};
      font-weight: 800;
    }
    .amount-words {
      margin-top: ${px(4)};
      text-align: center;
      font-style: italic;
      font-size: ${px(11)};
      color: #0f172a;
    }
    .note-box {
      margin-top: ${px(7)};
      padding: ${px(4)} ${px(6)};
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: ${px(10.5)};
    }
    .doc-footer {
      margin-top: ${px(8)};
      text-align: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: ${px(10)};
      color: #475569;
    }
    .signatures {
      margin-top: ${px(12)};
      display: grid;
      grid-template-columns: 1fr 1fr;
      text-align: center;
      font-size: ${px(10.5)};
    }
    .sig-col { min-height: ${px(46)}; }
    .bank-qr-footer {
      margin-top: ${px(9)};
      padding-top: ${px(8)};
      border-top: 1px dashed #64748b;
      text-align: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    }
    .qr-title {
      font-size: ${px(10.5)};
      font-weight: 700;
      text-transform: uppercase;
      margin-bottom: ${px(5)};
      color: #0f172a;
    }
    .qr-svg-wrap {
      display: inline-flex;
      padding: ${px(3)};
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
    }
    .qr-info {
      margin-top: ${px(5)};
      font-size: ${px(10.5)};
      line-height: 1.4;
      color: #0f172a;
    }
    .qr-info strong {
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="doc-header">
    <div class="shop-name">${escapeHtml(settings.shopName)}</div>
    ${tpl.headerText ? `<div class="header-sub">${escapeHtml(tpl.headerText)}</div>` : ''}
    <div class="doc-title">${escapeHtml(resolvedTitle)}</div>
    ${customerSummaryLine ? `<div class="doc-customer-line">${escapeHtml(customerSummaryLine)}</div>` : ''}
  </div>

  <table class="items-table">
    <thead>
      <tr>
        <th class="col-price">Đơn giá</th>
        <th class="col-qty">SL</th>
        <th class="col-total">Thành tiền</th>
      </tr>
    </thead>
    <tbody>
      ${itemsRowsHtml}
    </tbody>
  </table>

  <div class="summary-wrap">
    <table class="summary-table">
      <tbody>
        <tr>
          <td class="sum-label">Tổng tiền hàng:</td>
          <td class="sum-val">${escapeHtml(formatPrintNumber(order.subtotal))}</td>
        </tr>
        ${
          discountAmount > 0
            ? `<tr>
                <td class="sum-label">Giảm giá :</td>
                <td class="sum-val">${escapeHtml(formatPrintNumber(discountAmount))}</td>
              </tr>`
            : ''
        }
        ${
          shippingFee > 0
            ? `<tr>
                <td class="sum-label">Phí giao hàng:</td>
                <td class="sum-val">${escapeHtml(formatPrintNumber(shippingFee))}</td>
              </tr>`
            : ''
        }
        ${extraFeesRowsHtml}
        <tr class="sum-grand">
          <td class="sum-label">Tổng thanh toán:</td>
          <td class="sum-val">${escapeHtml(formatPrintNumber(order.total))}</td>
        </tr>
      </tbody>
    </table>
    <div class="amount-words">(${escapeHtml(formatVndInWords(order.total))})</div>
  </div>

  ${
    tpl.showNote && order.note
      ? `<div class="note-box"><strong>Ghi chú:</strong> ${escapeHtml(order.note)}</div>`
      : ''
  }

  ${
    tpl.footerText
      ? `<div class="doc-footer">${escapeHtml(tpl.footerText)}</div>`
      : ''
  }

  ${
    tpl.showSignature
      ? `<div class="signatures">
          <div class="sig-col"><strong>Người mua hàng</strong></div>
          <div class="sig-col"><strong>Người lập phiếu</strong></div>
        </div>`
      : ''
  }

  ${
    tpl.showBankQr && settings.bankAccountNumber
      ? `<div class="bank-qr-footer">
          ${qrSvg ? `<div class="qr-svg-wrap">${qrSvg}</div>` : ''}
          <div class="qr-info">
            <div>Ngân hàng: <strong>${escapeHtml(settings.bankName)}</strong> · STK: <strong>${escapeHtml(settings.bankAccountNumber)}</strong></div>
            <div>Chủ TK: <strong>${escapeHtml(settings.bankAccountName)}</strong></div>
            <div>Số tiền: <strong>${escapeHtml(formatPrintNumber(qrAmount))} đ</strong> · Nội dung: <strong>${escapeHtml(order.orderCode)}</strong></div>
          </div>
        </div>`
      : ''
  }
</body>
</html>`;
}

export function printOrderDocument(
  order: OrderRecord,
  settings: ShopSettings,
  mode: 'order' | 'invoice',
): void {
  if (typeof document === 'undefined') return;
  const html = buildOrderPrintHtml(order, settings, mode);

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  let printed = false;
  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      cleanup();
    }
  };

  iframe.onload = triggerPrint;
  window.setTimeout(triggerPrint, 250);
}
