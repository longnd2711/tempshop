import assert from 'node:assert/strict';
import test from 'node:test';
import type { OrderRecord } from '../types/shop';
import {
  buildK80ReceiptLayoutModel,
  K80_RECEIPT_CANVAS_WIDTH,
  sanitizeOrderReceiptFilename,
} from './orderReceiptImage';
import { buildOrderPrintHtml, DEFAULT_SHOP_SETTINGS } from './shopSettings';
import { getQuickAdminNavItems } from './adminLogic';

const sampleOrder: OrderRecord = {
  orderCode: 'DH-1206-0001',
  customerId: 'cust-1',
  customerName: 'Chị Lan',
  phone: '0912345678',
  address: 'P1205 CT2 Green Star',
  note: 'Giao sau 19h30',
  deliveryMethod: 'delivery',
  paymentMethod: 'transfer',
  items: [
    {
      productId: 'p1',
      sku: 'TL-GEL-012',
      name: 'Bút nước Thiên Long GEL-012 Starlit',
      categoryLabel: 'Bút viết',
      variant: 'Xanh',
      unitPrice: 8000,
      quantity: 3,
      unit: 'Cây',
      image: '/images/gel012.png',
    },
    {
      productId: 'p2',
      sku: 'VO-4OL-96',
      name: 'Vở 4 ô ly 96 trang',
      categoryLabel: 'Vở viết',
      variant: 'Tiêu chuẩn',
      unitPrice: 12000,
      quantity: 2,
      unit: 'Quyển',
      image: '/images/vo96.png',
    },
  ],
  subtotal: 48000,
  discountAmount: 3000,
  shippingFee: 0,
  extraFees: [{ label: 'Bọc vở', amount: 5000 }],
  extraFeeTotal: 5000,
  total: 50000,
  paidAmount: 20000,
  createdAt: '06/12/2026 19:10',
  createdAtIso: '2026-12-06T12:10:00.000Z',
  isConfirmed: true,
  isDelivered: false,
  isPaid: false,
};

test('sanitizeOrderReceiptFilename strips unsafe characters and builds png filename', () => {
  assert.equal(
    sanitizeOrderReceiptFilename('DH-1206/0001 ABC'),
    'don-hang-DH-1206-0001-ABC.png',
  );
  assert.equal(sanitizeOrderReceiptFilename(''), 'don-hang-DON-HANG.png');
});

test('buildK80ReceiptLayoutModel computes items, discounts, extra fees, remaining QR amount, and K80 width without metaLine', () => {
  assert.equal(K80_RECEIPT_CANVAS_WIDTH, 576);

  const model = buildK80ReceiptLayoutModel(
    sampleOrder,
    DEFAULT_SHOP_SETTINGS,
    'invoice',
  );

  assert.equal(model.fileName, 'don-hang-DH-1206-0001.png');
  assert.equal(model.title, 'HÓA ĐƠN BÁN HÀNG');
  assert.equal(model.metaLine, '');
  assert.match(model.customerLine, /Chị Lan/);
  assert.match(model.customerLine, /0912345678/);

  assert.equal(model.items.length, 2);
  assert.equal(
    model.items[0].title,
    'Bút nước Thiên Long GEL-012 Starlit - Xanh (Cây)',
  );
  assert.equal(model.items[0].lineTotalText, '24.000');
  assert.equal(model.items[1].title, 'Vở 4 ô ly 96 trang (Quyển)');

  assert.deepEqual(
    model.summaryLines.map((l) => l.label),
    [
      'Tổng tiền hàng:',
      'Giảm giá:',
      'Phụ phí (Bọc vở):',
      'Tổng thanh toán:',
    ],
  );
  assert.equal(model.summaryLines.at(-1)?.valueText, '50.000');
  assert.equal(model.amountInWords, '(Năm mươi nghìn đồng)');
  assert.equal(model.noteText, 'Ghi chú: Giao sau 19h30');

  assert.ok(model.qrBlock);
  // Remaining debt is 50.000 - 20.000 = 30.000
  assert.equal(model.qrBlock.amountText, '30.000 đ');
  assert.equal(model.qrBlock.contentText, 'DH-1206-0001');
  assert.ok(model.qrBlock.payload.length > 20);

  // Even when called with legacy 'order' arg, it resolves to HÓA ĐƠN BÁN HÀNG
  const forcedInvoice = buildK80ReceiptLayoutModel(
    sampleOrder,
    DEFAULT_SHOP_SETTINGS,
    'order',
  );
  assert.equal(forcedInvoice.title, 'HÓA ĐƠN BÁN HÀNG');

  // Print HTML omits orderCode-date meta line, QR heading, and amount below QR
  const html = buildOrderPrintHtml(sampleOrder, DEFAULT_SHOP_SETTINGS, 'invoice');
  assert.match(html, /HÓA ĐƠN BÁN HÀNG/);
  assert.doesNotMatch(html, /HÓA ĐƠN ĐẶT HÀNG/);
  assert.doesNotMatch(html, /class="doc-meta-line"/);
  assert.doesNotMatch(html, /Quét mã QR chuyển khoản/);
  const qrFooterMatch = html.match(/<div class="bank-qr-footer">[\s\S]*?<\/div>\s*<\/div>/);
  assert.ok(qrFooterMatch);
  assert.doesNotMatch(qrFooterMatch[0], /Số tiền:/);
  assert.match(qrFooterMatch[0], /Nội dung:\s*<strong>DH-1206-0001<\/strong>/);
});

test('buildK80ReceiptLayoutModel omits QR block when showBankQr is false or bankAccountNumber is empty', () => {
  const noQrSettings = {
    ...DEFAULT_SHOP_SETTINGS,
    bankAccountNumber: '',
  };
  const model = buildK80ReceiptLayoutModel(sampleOrder, noQrSettings, 'order');
  assert.equal(model.qrBlock, null);
});

test('getQuickAdminNavItems filters quick header admin links by role', () => {
  assert.deepEqual(getQuickAdminNavItems(null), []);
  assert.deepEqual(
    getQuickAdminNavItems('staff').map((item) => item.id),
    ['pos', 'orders', 'customers', 'cashbook'],
  );
  assert.deepEqual(
    getQuickAdminNavItems('manager').map((item) => item.id),
    [
      'overview',
      'pos',
      'orders',
      'wholesale',
      'customers',
      'products',
      'purchases',
      'cashbook',
    ],
  );
  assert.equal(getQuickAdminNavItems('admin').length, 11);
  assert.equal(getQuickAdminNavItems('admin')[0].label, 'Tổng quan');
});
