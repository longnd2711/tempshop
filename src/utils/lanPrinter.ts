import type {
  EscPosTextEncoding,
  LanPrinterConfig,
  OrderRecord,
  ShopSettings,
} from '../types/shop';
import {
  DEFAULT_LAN_PRINTER_CONFIG,
  DEFAULT_SHOP_SETTINGS,
  formatPrintNumber,
  formatVndInWords,
  isValidIpv4Address,
  isValidTcpPort,
  normalizeLanPrinterConfig,
  printOrderDocument,
  resolveEscPosCharsPerLine,
  resolveOrderPrintTitle,
} from './shopSettings';
import { formatCleanStockCount } from './shopLogic';
import { buildVietQrPayload } from './vietqr';

export {
  DEFAULT_LAN_PRINTER_CONFIG,
  isValidIpv4Address,
  isValidTcpPort,
  normalizeLanPrinterConfig,
  resolveEscPosCharsPerLine,
};

export interface SmartPrintResult {
  triggered: boolean;
  channel: 'browser' | 'rawbt' | 'bridge' | 'skipped';
  ok: boolean;
  message: string;
}

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export function stripVietnameseForEscPos(raw: string): string {
  return String(raw ?? '')
    .replace(/[Đ]/g, 'D')
    .replace(/[đ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[·•]/g, '-')
    .replace(/[₫]/g, 'd')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\n]/g, '?');
}

export function encodeEscPosText(
  text: string,
  encoding: EscPosTextEncoding = 'ascii',
): Uint8Array {
  const prepared =
    encoding === 'utf8' ? String(text ?? '') : stripVietnameseForEscPos(text);
  return new TextEncoder().encode(prepared);
}

export function wrapReceiptText(text: string, maxWidth: number): string[] {
  const width = Math.max(16, Math.floor(maxWidth));
  const cleaned = String(text ?? '').trim();
  if (!cleaned) return [];

  const paragraphs = cleaned.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let current = '';
    for (const word of words) {
      if (word.length > width) {
        if (current) {
          lines.push(current);
          current = '';
        }
        for (let i = 0; i < word.length; i += width) {
          lines.push(word.slice(i, i + width));
        }
        continue;
      }
      const next = current ? `${current} ${word}` : word;
      if (next.length <= width) {
        current = next;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }

  return lines;
}

export function formatLeftRightLine(
  left: string,
  right: string,
  width: number,
): string {
  const cleanLeft = String(left ?? '').trim();
  const cleanRight = String(right ?? '').trim();
  const safeWidth = Math.max(16, width);
  if (!cleanRight) return cleanLeft.slice(0, safeWidth);
  if (cleanRight.length >= safeWidth) return cleanRight.slice(0, safeWidth);
  const maxLeft = safeWidth - cleanRight.length - 1;
  const trimmedLeft =
    cleanLeft.length > maxLeft ? cleanLeft.slice(0, Math.max(0, maxLeft)) : cleanLeft;
  const gap = Math.max(1, safeWidth - trimmedLeft.length - cleanRight.length);
  return `${trimmedLeft}${' '.repeat(gap)}${cleanRight}`;
}

export function formatEscPosQrCommands(
  payload: string,
  moduleSize = 6,
): Uint8Array {
  const payloadBytes = new TextEncoder().encode(payload);
  const storeLen = payloadBytes.length + 3;
  const pL = storeLen & 0xff;
  const pH = (storeLen >> 8) & 0xff;
  const clampedModule = Math.min(8, Math.max(3, Math.round(moduleSize)));

  const parts: number[] = [
    // Select QR model 2
    GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00,
    // Set module size
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, clampedModule,
    // Set error correction level M (49 = 0x31)
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31,
    // Store QR data
    GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30,
    ...payloadBytes,
    // Print stored QR symbol
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30,
  ];
  return new Uint8Array(parts);
}

class EscPosByteBuilder {
  private chunks: Uint8Array[] = [];
  private readonly encoding: EscPosTextEncoding;

  constructor(encoding: EscPosTextEncoding) {
    this.encoding = encoding;
  }

  raw(bytes: number[] | Uint8Array): this {
    this.chunks.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    return this;
  }

  init(): this {
    return this.raw([ESC, 0x40, ESC, 0x74, 0x00]);
  }

  align(mode: 'left' | 'center' | 'right'): this {
    const code = mode === 'center' ? 1 : mode === 'right' ? 2 : 0;
    return this.raw([ESC, 0x61, code]);
  }

  bold(on: boolean): this {
    return this.raw([ESC, 0x45, on ? 1 : 0]);
  }

  size(scale: 'normal' | 'tall' | 'large'): this {
    const val = scale === 'large' ? 0x11 : scale === 'tall' ? 0x01 : 0x00;
    return this.raw([GS, 0x21, val]);
  }

  textLine(text: string): this {
    const encoded = encodeEscPosText(text, this.encoding);
    this.chunks.push(encoded);
    this.chunks.push(new Uint8Array([LF]));
    return this;
  }

  feed(lines = 1): this {
    const count = Math.max(0, Math.min(10, Math.round(lines)));
    if (count > 0) {
      this.chunks.push(new Uint8Array(Array(count).fill(LF)));
    }
    return this;
  }

  cut(): this {
    return this.raw([GS, 0x56, 0x42, 0x00]);
  }

  beep(): this {
    return this.raw([ESC, 0x42, 0x02, 0x02]);
  }

  kickCashDrawer(): this {
    return this.raw([ESC, 0x70, 0x00, 0x19, 0xfa]);
  }

  toUint8Array(): Uint8Array {
    const totalLength = this.chunks.reduce((sum, c) => sum + c.length, 0);
    const out = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}

export function buildEscPosReceiptBytes(
  order: OrderRecord,
  settings: ShopSettings = DEFAULT_SHOP_SETTINGS,
): Uint8Array {
  const lan = normalizeLanPrinterConfig(settings.lanPrinter);
  const tpl = settings.invoiceTemplate ?? DEFAULT_SHOP_SETTINGS.invoiceTemplate;
  const width = lan.charsPerLine || resolveEscPosCharsPerLine(lan.paperWidthMm);
  const title = resolveOrderPrintTitle(tpl, 'invoice');
  const eqDivider = '='.repeat(width);
  const dashDivider = '-'.repeat(width);
  const b = new EscPosByteBuilder(lan.textEncoding);

  b.init();

  // Header
  b.align('center').bold(true).size('tall');
  for (const line of wrapReceiptText(
    (settings.shopName || 'VPP Huong Long').toUpperCase(),
    width,
  )) {
    b.textLine(line);
  }
  b.size('normal').bold(false);

  if (tpl.headerText) {
    for (const line of wrapReceiptText(tpl.headerText, width)) {
      b.textLine(line);
    }
  }

  b.bold(true);
  for (const line of wrapReceiptText(title.toUpperCase(), width)) {
    b.textLine(line);
  }
  b.bold(false);

  const customerParts = [
    (order.customerName || '').trim(),
    ...(tpl.showCustomerAddress
      ? [(order.address || '').trim(), (order.phone || '').trim()]
      : []),
  ].filter(Boolean);

  if (customerParts.length > 0) {
    for (const line of wrapReceiptText(customerParts.join(' - '), width)) {
      b.textLine(line);
    }
  }

  b.align('left').textLine(eqDivider);
  b.bold(true)
    .textLine(formatLeftRightLine('Don gia x SL', 'Thanh tien', width))
    .bold(false)
    .textLine(dashDivider);

  for (const item of order.items) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
    const lineTotal = Math.round(unitPrice * qty);
    const variantSuffix =
      item.variant && item.variant !== 'Tiêu chuẩn' ? ` - ${item.variant}` : '';
    const unitSuffix = item.unit ? ` (${item.unit})` : '';
    const fullName = `${item.name}${variantSuffix}${unitSuffix}`;

    for (const line of wrapReceiptText(fullName, width)) {
      b.textLine(line);
    }
    const leftDetail = `  ${formatPrintNumber(unitPrice)} x ${formatCleanStockCount(qty)}`;
    const rightDetail = formatPrintNumber(lineTotal);
    b.textLine(formatLeftRightLine(leftDetail, rightDetail, width));
  }

  b.textLine(dashDivider);

  b.textLine(
    formatLeftRightLine(
      'Tong tien hang:',
      formatPrintNumber(order.subtotal),
      width,
    ),
  );

  const discountAmount = Math.max(0, Number(order.discountAmount ?? 0) || 0);
  if (discountAmount > 0) {
    b.textLine(
      formatLeftRightLine(
        'Giam gia:',
        `-${formatPrintNumber(discountAmount)}`,
        width,
      ),
    );
  }

  const shippingFee = Math.max(0, Number(order.shippingFee ?? 0) || 0);
  if (shippingFee > 0) {
    b.textLine(
      formatLeftRightLine(
        'Phi giao hang:',
        formatPrintNumber(shippingFee),
        width,
      ),
    );
  }

  const extraFeesList = Array.isArray(order.extraFees)
    ? order.extraFees.filter((f) => Math.max(0, Number(f.amount) || 0) > 0)
    : [];
  const extraFeeTotal = Math.max(
    0,
    Math.round(Number(order.extraFeeTotal ?? 0) || 0),
  );

  if (extraFeesList.length > 0) {
    for (const fee of extraFeesList) {
      b.textLine(
        formatLeftRightLine(
          `Phu phi (${fee.label}):`,
          formatPrintNumber(fee.amount),
          width,
        ),
      );
    }
  } else if (extraFeeTotal > 0) {
    b.textLine(
      formatLeftRightLine('Phu phi:', formatPrintNumber(extraFeeTotal), width),
    );
  }

  b.bold(true).size('tall');
  b.textLine(
    formatLeftRightLine(
      'TONG THANH TOAN:',
      `${formatPrintNumber(order.total)}d`,
      width,
    ),
  );
  b.size('normal').bold(false);

  b.align('center');
  for (const line of wrapReceiptText(
    `(${formatVndInWords(order.total)})`,
    width,
  )) {
    b.textLine(line);
  }

  if (tpl.showNote && order.note) {
    b.align('left').textLine(dashDivider);
    for (const line of wrapReceiptText(`Ghi chu: ${order.note}`, width)) {
      b.textLine(line);
    }
  }

  if (tpl.footerText) {
    b.align('center').feed(1);
    for (const line of wrapReceiptText(tpl.footerText, width)) {
      b.textLine(line);
    }
  }

  if (tpl.showBankQr && lan.printQrInEscPos && settings.bankAccountNumber) {
    const paidAmount = Math.max(0, Number(order.paidAmount ?? 0) || 0);
    const remainingAmount = Math.max(0, Math.round(order.total - paidAmount));
    const qrAmount =
      paidAmount > 0 && remainingAmount > 0
        ? remainingAmount
        : Math.max(0, Math.round(order.total));
    const payload = buildVietQrPayload({
      bankBin: settings.bankBin,
      accountNumber: settings.bankAccountNumber,
      amount: qrAmount,
      orderId: order.orderCode,
    });

    b.align('center').textLine(dashDivider);
    b.raw(formatEscPosQrCommands(payload, lan.paperWidthMm <= 58 ? 5 : 6));
    b.feed(1);
    b.textLine(
      `${settings.bankName} - STK: ${settings.bankAccountNumber}`.slice(
        0,
        width,
      ),
    );
    if (settings.bankAccountName) {
      b.textLine(`Chu TK: ${settings.bankAccountName}`.slice(0, width));
    }
    b.textLine(
      `${formatPrintNumber(qrAmount)}d - ND: ${order.orderCode}`.slice(0, width),
    );
  }

  b.feed(4);

  if (lan.beepOnPrint) {
    b.beep();
  }
  if (lan.autoCut) {
    b.cut();
  }
  if (lan.openCashDrawer) {
    b.kickCashDrawer();
  }

  return b.toUint8Array();
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function buildRawBtDeepLink(bytes: Uint8Array): string {
  return `rawbt:base64,${bytesToBase64(bytes)}`;
}

export function isMixedContentLanUrlBlocked(
  bridgeUrl: string,
  pageProtocol?: string,
): boolean {
  const protocol =
    pageProtocol ??
    (typeof window !== 'undefined' ? window.location.protocol : 'https:');
  if (protocol !== 'https:') return false;
  try {
    const parsed = new URL(bridgeUrl);
    if (parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]';
  } catch {
    return false;
  }
}

export function dispatchRawBtDeepLink(url: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    window.setTimeout(() => {
      anchor.remove();
    }, 300);
    return true;
  } catch {
    return false;
  }
}

export async function printOrderViaLanBridge(
  order: OrderRecord,
  settings: ShopSettings,
  fetchImpl: typeof fetch = fetch,
): Promise<SmartPrintResult> {
  const lan: LanPrinterConfig = normalizeLanPrinterConfig(settings.lanPrinter);
  if (!isValidIpv4Address(lan.ipAddress)) {
    return {
      triggered: false,
      channel: 'bridge',
      ok: false,
      message: `Địa chỉ IP máy in "${lan.ipAddress}" không hợp lệ (ví dụ đúng: 192.168.1.200).`,
    };
  }
  if (!isValidTcpPort(lan.port)) {
    return {
      triggered: false,
      channel: 'bridge',
      ok: false,
      message: `Cổng TCP máy in "${lan.port}" không hợp lệ (mặc định: 9100).`,
    };
  }
  const bridgeUrl = lan.bridgeUrl.trim();
  if (!/^https?:\/\/.+/i.test(bridgeUrl)) {
    return {
      triggered: false,
      channel: 'bridge',
      ok: false,
      message: 'Chưa cấu hình URL Print Bridge hợp lệ (http:// hoặc https://).',
    };
  }
  if (isMixedContentLanUrlBlocked(bridgeUrl)) {
    return {
      triggered: false,
      channel: 'bridge',
      ok: false,
      message:
        'Trang đang chạy HTTPS nên trình duyệt chặn gọi HTTP tới IP nội bộ. Hãy dùng URL https:// cho Bridge (ví dụ Cloudflare Tunnel), http://localhost:9109/print trên cùng máy, hoặc chọn chế độ RawBT trên Android.',
    };
  }

  const bytes = buildEscPosReceiptBytes(order, settings);
  const dataBase64 = bytesToBase64(bytes);
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller && typeof setTimeout !== 'undefined'
      ? setTimeout(() => controller.abort(), 5000)
      : null;

  try {
    const res = await fetchImpl(bridgeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        printerName: lan.printerName,
        ipAddress: lan.ipAddress,
        port: lan.port,
        paperWidthMm: lan.paperWidthMm,
        orderCode: order.orderCode,
        dataBase64,
      }),
      signal: controller?.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        triggered: true,
        channel: 'bridge',
        ok: false,
        message: `Print Bridge trả lỗi HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ''}.`,
      };
    }

    return {
      triggered: true,
      channel: 'bridge',
      ok: true,
      message: `Đã gửi lệnh in tới ${lan.printerName} (${lan.ipAddress}:${lan.port}).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không kết nối được Bridge';
    return {
      triggered: true,
      channel: 'bridge',
      ok: false,
      message: `Không gửi được tới Print Bridge (${bridgeUrl}): ${msg}`,
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

export function downloadEscPosBinaryFile(
  order: OrderRecord,
  settings: ShopSettings,
): { ok: boolean; fileName: string; byteLength: number } {
  const bytes = buildEscPosReceiptBytes(order, settings);
  const safeCode = (order.orderCode || 'hoadon')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40);
  const fileName = `escpos-${safeCode}.bin`;
  if (typeof document === 'undefined' || typeof Blob === 'undefined') {
    return { ok: false, fileName, byteLength: bytes.length };
  }
  const blobCopy = new Uint8Array(bytes);
  const blob = new Blob([blobCopy.buffer], {
    type: 'application/octet-stream',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 400);
  return { ok: true, fileName, byteLength: bytes.length };
}

export async function executeSmartOrderPrint(
  order: OrderRecord,
  settings: ShopSettings = DEFAULT_SHOP_SETTINGS,
  mode: 'order' | 'invoice' = 'invoice',
  options?: {
    isMobileViewport?: boolean;
    forcePrint?: boolean;
    browserPrintFn?: (
      o: OrderRecord,
      s: ShopSettings,
      m: 'order' | 'invoice',
    ) => void;
    rawBtDispatchFn?: (deepLink: string) => boolean;
    fetchImpl?: typeof fetch;
  },
): Promise<SmartPrintResult> {
  const lan = normalizeLanPrinterConfig(settings.lanPrinter);
  const isMobile =
    options?.isMobileViewport ??
    (typeof window !== 'undefined' ? window.innerWidth < 768 : false);
  const browserPrint = options?.browserPrintFn ?? printOrderDocument;
  const rawBtDispatch = options?.rawBtDispatchFn ?? dispatchRawBtDeepLink;

  // Legacy default when LAN printer config is disabled
  if (!lan.enabled) {
    if (isMobile && !options?.forcePrint) {
      return {
        triggered: false,
        channel: 'skipped',
        ok: true,
        message: '',
      };
    }
    browserPrint(order, settings, mode);
    return {
      triggered: true,
      channel: 'browser',
      ok: true,
      message: 'Đã mở lệnh in hóa đơn.',
    };
  }

  // Desktop behavior when LAN config is enabled
  if (!isMobile) {
    if (lan.desktopUseBridge && lan.mobilePrintMode === 'bridge-http') {
      return printOrderViaLanBridge(order, settings, options?.fetchImpl);
    }
    browserPrint(order, settings, mode);
    return {
      triggered: true,
      channel: 'browser',
      ok: true,
      message: 'Đã mở lệnh in hóa đơn.',
    };
  }

  // Mobile behavior when LAN config is enabled
  if (!options?.forcePrint && !lan.autoPrintOnMobile) {
    return {
      triggered: false,
      channel: 'skipped',
      ok: true,
      message: '',
    };
  }

  if (lan.mobilePrintMode === 'browser-print') {
    browserPrint(order, settings, mode);
    return {
      triggered: true,
      channel: 'browser',
      ok: true,
      message: `Đã mở hộp thoại in Android cho ${lan.printerName}.`,
    };
  }

  if (lan.mobilePrintMode === 'bridge-http') {
    return printOrderViaLanBridge(order, settings, options?.fetchImpl);
  }

  // rawbt-escpos mode on Android
  if (!isValidIpv4Address(lan.ipAddress)) {
    return {
      triggered: false,
      channel: 'rawbt',
      ok: false,
      message: `IP máy in "${lan.ipAddress}" chưa đúng định dạng IPv4 (ví dụ: 192.168.1.200).`,
    };
  }

  const bytes = buildEscPosReceiptBytes(order, settings);
  const deepLink = buildRawBtDeepLink(bytes);
  const dispatched = rawBtDispatch(deepLink);
  return {
    triggered: dispatched,
    channel: 'rawbt',
    ok: dispatched,
    message: dispatched
      ? `Đã chuyển lệnh in ESC/POS sang ứng dụng RawBT (${lan.printerName} · ${lan.ipAddress}:${lan.port}).`
      : 'Không mở được ứng dụng RawBT trên thiết bị này.',
  };
}
