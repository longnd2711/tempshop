import test from 'node:test';
import assert from 'node:assert/strict';
import type { OrderRecord, ShopSettings } from '../types/shop';
import {
  DEFAULT_LAN_PRINTER_CONFIG,
  buildEscPosReceiptBytes,
  buildRawBtDeepLink,
  executeSmartOrderPrint,
  formatLeftRightLine,
  isMixedContentLanUrlBlocked,
  isValidIpv4Address,
  isValidTcpPort,
  normalizeLanPrinterConfig,
  resolveEscPosCharsPerLine,
  stripVietnameseForEscPos,
  wrapReceiptText,
} from './lanPrinter';
import { DEFAULT_SHOP_SETTINGS, normalizeShopSettings } from './shopSettings';

const sampleOrder: OrderRecord = {
  orderCode: 'D6B18AB - chi_Lan_CT2',
  createdAt: '18/12/2026, 19:45',
  customerName: 'Chị Nguyễn Thu Lan',
  phone: '0916319452',
  address: 'P1204 CT2 Green Star',
  note: 'Giao buổi tối sau 19h30',
  deliveryMethod: 'delivery',
  paymentMethod: 'transfer',
  items: [
    {
      productId: 'p1',
      sku: 'TL-027',
      name: 'Bút bi Thiên Long TL-027 nét 0.5mm',
      categoryLabel: 'Bút viết',
      unit: 'Cây',
      variant: 'Mực xanh',
      unitPrice: 5000,
      quantity: 10,
      image: '',
    },
    {
      productId: 'p2',
      sku: 'VO-48',
      name: 'Vở ô ly Hồng Hà 48 trang',
      categoryLabel: 'Sách vở',
      unit: 'Quyển',
      variant: 'Tiêu chuẩn',
      unitPrice: 8500,
      quantity: 5,
      image: '',
    },
  ],
  subtotal: 92500,
  discountAmount: 2500,
  shippingFee: 0,
  extraFees: [{ label: 'Đóng gói quà', amount: 5000 }],
  extraFeeTotal: 5000,
  paidAmount: 0,
  total: 95000,
  status: 'confirmed',
  isConfirmed: true,
  isDelivered: false,
  isPaid: false,
};

function bytesIncludeSubarray(haystack: Uint8Array, needle: number[]): boolean {
  if (needle.length === 0) return true;
  for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    let matched = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

test('IPv4, TCP port, and LAN printer normalization validate and keep backwards compatibility', () => {
  assert.equal(isValidIpv4Address('192.168.1.200'), true);
  assert.equal(isValidIpv4Address('10.0.0.15'), true);
  assert.equal(isValidIpv4Address('256.168.1.1'), false);
  assert.equal(isValidIpv4Address('192.168.1'), false);
  assert.equal(isValidIpv4Address('192.168.01.5'), false);
  assert.equal(isValidIpv4Address('localhost'), false);

  assert.equal(isValidTcpPort(9100), true);
  assert.equal(isValidTcpPort(1), true);
  assert.equal(isValidTcpPort(65535), true);
  assert.equal(isValidTcpPort(0), false);
  assert.equal(isValidTcpPort(70000), false);

  assert.equal(resolveEscPosCharsPerLine(80), 48);
  assert.equal(resolveEscPosCharsPerLine(58), 32);

  // Legacy ShopSettings without lanPrinter normalizes cleanly
  const legacyNormalized = normalizeShopSettings({ shopName: 'Shop Mới' });
  assert.deepEqual(legacyNormalized.lanPrinter, DEFAULT_LAN_PRINTER_CONFIG);

  const custom58 = normalizeLanPrinterConfig({
    enabled: true,
    printerName: 'KV804 Quầy 1',
    ipAddress: '192.168.1.222',
    port: 9101,
    paperWidthMm: 58,
    mobilePrintMode: 'bridge-http',
    bridgeUrl: 'https://print.shop.vn/print',
    beepOnPrint: true,
    openCashDrawer: true,
  });
  assert.equal(custom58.enabled, true);
  assert.equal(custom58.paperWidthMm, 58);
  assert.equal(custom58.charsPerLine, 32);
  assert.equal(custom58.port, 9101);
  assert.equal(custom58.mobilePrintMode, 'bridge-http');
  assert.equal(custom58.beepOnPrint, true);
  assert.equal(custom58.openCashDrawer, true);
});

test('ESC/POS text stripping, wrapping, and left/right formatting respect paper width', () => {
  assert.equal(
    stripVietnameseForEscPos('Đồ dùng học sinh · 95.000₫'),
    'Do dung hoc sinh - 95.000d',
  );

  const wrapped = wrapReceiptText(
    'But bi Thien Long TL-027 net 0.5mm muc xanh chinh hang',
    24,
  );
  assert.ok(wrapped.length >= 2);
  assert.ok(wrapped.every((line) => line.length <= 24));

  const row = formatLeftRightLine('  5,000 x 10', '50,000', 32);
  assert.equal(row.length, 32);
  assert.ok(row.endsWith('50,000'));
});

test('buildEscPosReceiptBytes emits valid ESC/POS init, items, VietQR GS ( k, auto-cut, beep, and drawer kick', () => {
  const settings: ShopSettings = {
    ...DEFAULT_SHOP_SETTINGS,
    lanPrinter: {
      ...DEFAULT_LAN_PRINTER_CONFIG,
      enabled: true,
      ipAddress: '192.168.1.200',
      port: 9100,
      autoCut: true,
      printQrInEscPos: true,
      beepOnPrint: true,
      openCashDrawer: true,
    },
  };

  const bytes = buildEscPosReceiptBytes(sampleOrder, settings);
  // ESC @ init + ESC t 0
  assert.equal(bytes[0], 0x1b);
  assert.equal(bytes[1], 0x40);
  // Native GS ( k QR Code command sequence
  assert.equal(bytesIncludeSubarray(bytes, [0x1d, 0x28, 0x6b, 0x04, 0x00]), true);
  // ESC B beep
  assert.equal(bytesIncludeSubarray(bytes, [0x1b, 0x42, 0x02, 0x02]), true);
  // GS V 66 0 cut
  assert.equal(bytesIncludeSubarray(bytes, [0x1d, 0x56, 0x42, 0x00]), true);
  // ESC p cash drawer kick
  assert.equal(bytesIncludeSubarray(bytes, [0x1b, 0x70, 0x00, 0x19, 0xfa]), true);

  const asciiDump = new TextDecoder().decode(bytes);
  assert.ok(asciiDump.includes('VPP HUONG LONG'));
  assert.ok(asciiDump.includes('HOA DON BAN HANG'));
  assert.ok(asciiDump.includes('But bi Thien Long'));
  assert.ok(asciiDump.includes('95,000d'));
  assert.ok(asciiDump.includes('D6B18AB - chi_Lan_CT2'));

  // RawBT deep link roundtrip
  const deepLink = buildRawBtDeepLink(bytes);
  assert.ok(deepLink.startsWith('rawbt:base64,'));
  const decoded = Buffer.from(deepLink.slice('rawbt:base64,'.length), 'base64');
  assert.equal(decoded.length, bytes.length);
  assert.equal(decoded[0], 0x1b);
  assert.equal(decoded[1], 0x40);
});

test('isMixedContentLanUrlBlocked allows localhost/HTTPS and blocks plain HTTP LAN IP from HTTPS origin', () => {
  assert.equal(
    isMixedContentLanUrlBlocked('http://192.168.1.20:9109/print', 'https:'),
    true,
  );
  assert.equal(
    isMixedContentLanUrlBlocked('http://localhost:9109/print', 'https:'),
    false,
  );
  assert.equal(
    isMixedContentLanUrlBlocked('http://127.0.0.1:9109/print', 'https:'),
    false,
  );
  assert.equal(
    isMixedContentLanUrlBlocked('https://print.shop.vn/print', 'https:'),
    false,
  );
  assert.equal(
    isMixedContentLanUrlBlocked('http://192.168.1.20:9109/print', 'http:'),
    false,
  );
});

test('executeSmartOrderPrint routes desktop, RawBT Android, Browser Print, and Bridge HTTP accurately', async () => {
  let browserCount = 0;
  let capturedDeepLink = '';
  const bridgeRequests: Array<Record<string, unknown>> = [];

  const mockBrowser = () => {
    browserCount += 1;
  };
  const mockRawBt = (url: string) => {
    capturedDeepLink = url;
    return true;
  };
  const mockFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    bridgeRequests.push(
      JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    );
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  // 1. Disabled on mobile -> skipped when auto-printing
  const skippedMobile = await executeSmartOrderPrint(
    sampleOrder,
    DEFAULT_SHOP_SETTINGS,
    'invoice',
    { isMobileViewport: true, browserPrintFn: mockBrowser },
  );
  assert.equal(skippedMobile.channel, 'skipped');
  assert.equal(skippedMobile.triggered, false);
  assert.equal(browserCount, 0);

  // 2. Desktop default -> browser print
  const desktopDefault = await executeSmartOrderPrint(
    sampleOrder,
    DEFAULT_SHOP_SETTINGS,
    'invoice',
    { isMobileViewport: false, browserPrintFn: mockBrowser },
  );
  assert.equal(desktopDefault.channel, 'browser');
  assert.equal(desktopDefault.triggered, true);
  assert.equal(browserCount, 1);

  // 3. Enabled RawBT on Android mobile
  const rawBtSettings: ShopSettings = {
    ...DEFAULT_SHOP_SETTINGS,
    lanPrinter: {
      ...DEFAULT_LAN_PRINTER_CONFIG,
      enabled: true,
      ipAddress: '192.168.1.200',
      port: 9100,
      mobilePrintMode: 'rawbt-escpos',
      autoPrintOnMobile: true,
    },
  };
  const rawBtRes = await executeSmartOrderPrint(
    sampleOrder,
    rawBtSettings,
    'invoice',
    { isMobileViewport: true, rawBtDispatchFn: mockRawBt },
  );
  assert.equal(rawBtRes.channel, 'rawbt');
  assert.equal(rawBtRes.ok, true);
  assert.ok(capturedDeepLink.startsWith('rawbt:base64,'));

  // 4. Invalid IP blocks RawBT cleanly with error message
  const badIpSettings: ShopSettings = {
    ...rawBtSettings,
    lanPrinter: {
      ...rawBtSettings.lanPrinter!,
      ipAddress: '999.999.1.1',
    },
  };
  const badIpRes = await executeSmartOrderPrint(
    sampleOrder,
    badIpSettings,
    'invoice',
    { isMobileViewport: true, rawBtDispatchFn: mockRawBt },
  );
  assert.equal(badIpRes.ok, false);
  assert.ok(badIpRes.message.includes('IPv4'));

  // 5. Enabled Bridge HTTP on mobile posts ESC/POS payload to bridgeUrl
  const bridgeSettings: ShopSettings = {
    ...DEFAULT_SHOP_SETTINGS,
    lanPrinter: {
      ...DEFAULT_LAN_PRINTER_CONFIG,
      enabled: true,
      printerName: 'KV804',
      ipAddress: '192.168.1.200',
      port: 9100,
      mobilePrintMode: 'bridge-http',
      bridgeUrl: 'https://print.vpphuonglong.vn/print',
      autoPrintOnMobile: true,
    },
  };
  const bridgeRes = await executeSmartOrderPrint(
    sampleOrder,
    bridgeSettings,
    'invoice',
    { isMobileViewport: true, fetchImpl: mockFetch },
  );
  assert.equal(bridgeRes.channel, 'bridge');
  assert.equal(bridgeRes.ok, true);
  assert.equal(bridgeRequests.length, 1);
  const bridgeBody = bridgeRequests[0];
  assert.equal(bridgeBody.ipAddress, '192.168.1.200');
  assert.equal(bridgeBody.port, 9100);
  assert.equal(bridgeBody.orderCode, 'D6B18AB - chi_Lan_CT2');
  assert.ok(typeof bridgeBody.dataBase64 === 'string' && bridgeBody.dataBase64.length > 20);
});
