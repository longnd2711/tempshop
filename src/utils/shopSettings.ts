import { HERO_IMAGE } from '../data/catalog';
import type {
  OrderRecord,
  PrintPaperSize,
  PrintTemplateConfig,
  ShopSettings,
  StoreInfoCardConfig,
} from '../types/shop';
import { formatVnd } from './shopLogic';

export const SHOP_SETTINGS_STORAGE_KEY = 'vpp_huong_long_shop_settings_v1';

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
    {
      id: 'pickup-ct2',
      visible: true,
      title: 'Soạn sẵn nhận tại CT2.1111',
      description:
        'Đặt trước để shop đóng gói sẵn. Shop sẽ nhắn ngay khi sẵn chuẩn bị xong.',
    },
    {
      id: 'payment-direct',
      visible: true,
      title: 'Điểm nhận hàng trực tiếp: CT2.1111 · Zalo 0916 319 452',
      description:
        'Giao hàng buổi tối 19:00 – 22:00 hằng ngày · Hỗ trợ chuyển khoản VIB hoặc thanh toán tiền mặt khi nhận hàng (COD).',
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
    title: 'PHIẾU ĐẶT HÀNG',
    headerText: 'Giao hàng buổi tối 19:00 – 22:00 · Nhận tại CT2.1111',
    footerText:
      'Shop sẽ kiểm tra & đóng gói đơn hàng sớm nhất. Xin cảm ơn quý khách đã ủng hộ!',
    paperSize: 'K80',
    showShopContact: true,
    showCustomerAddress: true,
    showBankQr: true,
    showNote: true,
    showSignature: false,
  },
  invoiceTemplate: {
    title: 'HÓA ĐƠN BÁN HÀNG',
    headerText: 'Văn phòng phẩm Hương Long · Đồ dùng học sinh & Tạp hóa',
    footerText:
      'Cảm ơn quý khách đã mua hàng! Kiểm tra hàng kỹ khi nhận, liên hệ Zalo shop nếu cần hỗ trợ.',
    paperSize: 'A5',
    showShopContact: true,
    showCustomerAddress: true,
    showBankQr: true,
    showNote: true,
    showSignature: true,
  },
};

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

function normalizePrintTemplate(
  raw: unknown,
  fallback: PrintTemplateConfig,
): PrintTemplateConfig {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    title: sanitizeString(obj.title, fallback.title),
    headerText: sanitizeString(obj.headerText, fallback.headerText),
    footerText: sanitizeString(obj.footerText, fallback.footerText),
    paperSize: normalizePaperSize(obj.paperSize, fallback.paperSize),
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

export function buildOrderPrintHtml(
  order: OrderRecord,
  settings: ShopSettings,
  mode: 'order' | 'invoice',
): string {
  const tpl =
    mode === 'invoice' ? settings.invoiceTemplate : settings.orderTemplate;
  const pageWidth =
    tpl.paperSize === 'K80'
      ? '80mm'
      : tpl.paperSize === 'A5'
        ? '148mm'
        : '210mm';
  const bodyMaxWidth =
    tpl.paperSize === 'K80'
      ? '74mm'
      : tpl.paperSize === 'A5'
        ? '136mm'
        : '190mm';
  const fontSize = tpl.paperSize === 'K80' ? '12px' : '13px';

  const itemsRowsHtml = order.items
    .map((item, idx) => {
      const qty = Math.max(0, Number(item.quantity) || 0);
      const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
      const lineTotal = Math.round(unitPrice * qty);
      const variantLabel =
        item.variant && item.variant !== 'Tiêu chuẩn'
          ? ` (${escapeHtml(item.variant)})`
          : '';
      return `
        <tr>
          <td class="col-idx">${idx + 1}</td>
          <td class="col-name">
            <div class="item-title">${escapeHtml(item.name)}${variantLabel}</div>
            <div class="item-meta">${escapeHtml(item.sku)} · ${escapeHtml(item.unit)}</div>
          </td>
          <td class="col-qty">${qty}</td>
          <td class="col-price">${escapeHtml(formatVnd(unitPrice))}</td>
          <td class="col-total">${escapeHtml(formatVnd(lineTotal))}</td>
        </tr>
      `;
    })
    .join('');

  const extraFeesHtml =
    Array.isArray(order.extraFees) && order.extraFees.length > 0
      ? order.extraFees
          .map(
            (fee) => `
          <div class="summary-row">
            <span>Phụ phí (${escapeHtml(fee.label)})</span>
            <span>+${escapeHtml(formatVnd(fee.amount))}</span>
          </div>
        `,
          )
          .join('')
      : '';

  const discountAmount = Math.max(0, Number(order.discountAmount ?? 0) || 0);
  const shippingFee = Math.max(0, Number(order.shippingFee ?? 0) || 0);
  const paidAmount = Math.max(0, Number(order.paidAmount ?? 0) || 0);
  const remainingAmount = Math.max(0, Math.round(order.total - paidAmount));

  const deliveryLabel =
    order.deliveryMethod === 'pickup'
      ? `Nhận tại ${settings.pickupAddress}`
      : 'Giao tận nơi';
  const paymentLabel =
    order.paymentMethod === 'transfer'
      ? `Chuyển khoản (${settings.bankName})`
      : 'Tiền mặt (COD)';

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(tpl.title)} - ${escapeHtml(order.orderCode)}</title>
  <style>
    @page { size: ${pageWidth} auto; margin: ${tpl.paperSize === 'K80' ? '3mm' : '8mm'}; }
    * { box-sizing: border-box; }
    body {
      margin: 0 auto;
      padding: ${tpl.paperSize === 'K80' ? '8px' : '16px'};
      max-width: ${bodyMaxWidth};
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: ${fontSize};
      line-height: 1.45;
      color: #0f172a;
      background: #ffffff;
    }
    .doc-header {
      text-align: center;
      border-bottom: 1.5px dashed #cbd5e1;
      padding-bottom: 10px;
      margin-bottom: 10px;
    }
    .shop-name {
      font-size: ${tpl.paperSize === 'K80' ? '15px' : '18px'};
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.02em;
    }
    .header-sub {
      font-size: 11px;
      color: #475569;
      margin-top: 2px;
    }
    .doc-title {
      margin-top: 8px;
      font-size: ${tpl.paperSize === 'K80' ? '14px' : '16px'};
      font-weight: 800;
      letter-spacing: 0.04em;
    }
    .meta-grid {
      font-size: ${tpl.paperSize === 'K80' ? '11.5px' : '12.5px'};
      margin-bottom: 10px;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 3px;
    }
    .meta-label { color: #64748b; white-space: nowrap; }
    .meta-val { font-weight: 600; text-align: right; word-break: break-word; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 8px 0 10px;
      font-size: ${tpl.paperSize === 'K80' ? '11px' : '12.5px'};
    }
    th {
      border-top: 1px solid #334155;
      border-bottom: 1px solid #334155;
      padding: 5px 3px;
      text-align: left;
      font-weight: 700;
      color: #0f172a;
    }
    td {
      border-bottom: 1px dashed #e2e8f0;
      padding: 5px 3px;
      vertical-align: top;
    }
    .col-idx { width: 22px; text-align: center; }
    .col-qty { width: 34px; text-align: center; font-weight: 600; }
    .col-price, .col-total, th.col-price, th.col-total { text-align: right; white-space: nowrap; }
    .col-total { font-weight: 700; }
    .item-title { font-weight: 600; }
    .item-meta { font-size: 10.5px; color: #64748b; }
    .summary-box {
      border-top: 1.5px solid #0f172a;
      padding-top: 8px;
      margin-top: 4px;
    }
    .summary-row {
      display: flex;
      justify-content: space-between;
      margin-bottom: 4px;
      font-size: ${tpl.paperSize === 'K80' ? '11.5px' : '12.5px'};
    }
    .summary-total {
      display: flex;
      justify-content: space-between;
      font-size: ${tpl.paperSize === 'K80' ? '14px' : '16px'};
      font-weight: 800;
      margin-top: 6px;
      padding-top: 6px;
      border-top: 1px dashed #94a3b8;
    }
    .note-box {
      margin-top: 8px;
      padding: 6px 8px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      font-size: 11.5px;
    }
    .bank-box {
      margin-top: 10px;
      padding: 8px;
      border: 1px dashed #64748b;
      border-radius: 6px;
      font-size: 11.5px;
    }
    .signatures {
      margin-top: 18px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      text-align: center;
      font-size: 11.5px;
    }
    .sig-col { min-height: 58px; }
    .doc-footer {
      margin-top: 14px;
      text-align: center;
      font-size: 11px;
      color: #475569;
      border-top: 1px dashed #cbd5e1;
      padding-top: 8px;
    }
  </style>
</head>
<body>
  <div class="doc-header">
    <div class="shop-name">${escapeHtml(settings.shopName)}</div>
    ${tpl.headerText ? `<div class="header-sub">${escapeHtml(tpl.headerText)}</div>` : ''}
    ${
      tpl.showShopContact
        ? `<div class="header-sub">Zalo: ${escapeHtml(settings.zaloPhone)} · Điểm nhận: ${escapeHtml(settings.pickupAddress)}</div>`
        : ''
    }
    <div class="doc-title">${escapeHtml(tpl.title)}</div>
  </div>

  <div class="meta-grid">
    <div class="meta-row">
      <span class="meta-label">Mã đơn:</span>
      <span class="meta-val">${escapeHtml(order.orderCode)}</span>
    </div>
    <div class="meta-row">
      <span class="meta-label">Thời gian:</span>
      <span class="meta-val">${escapeHtml(order.createdAt || '')}</span>
    </div>
    <div class="meta-row">
      <span class="meta-label">Khách hàng:</span>
      <span class="meta-val">${escapeHtml(order.customerName)} · ${escapeHtml(order.phone)}</span>
    </div>
    ${
      tpl.showCustomerAddress && order.address
        ? `<div class="meta-row"><span class="meta-label">Địa chỉ:</span><span class="meta-val">${escapeHtml(order.address)}</span></div>`
        : ''
    }
    <div class="meta-row">
      <span class="meta-label">Hình thức:</span>
      <span class="meta-val">${escapeHtml(deliveryLabel)} · ${escapeHtml(paymentLabel)}</span>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th class="col-idx">#</th>
        <th>Sản phẩm</th>
        <th class="col-qty">SL</th>
        <th class="col-price">Đơn giá</th>
        <th class="col-total">Thành tiền</th>
      </tr>
    </thead>
    <tbody>
      ${itemsRowsHtml}
    </tbody>
  </table>

  <div class="summary-box">
    <div class="summary-row">
      <span>Tạm tính</span>
      <span>${escapeHtml(formatVnd(order.subtotal))}</span>
    </div>
    ${
      discountAmount > 0
        ? `<div class="summary-row"><span>Chiết khấu / Giảm giá</span><span>-${escapeHtml(formatVnd(discountAmount))}</span></div>`
        : ''
    }
    ${
      shippingFee > 0
        ? `<div class="summary-row"><span>Phí giao hàng</span><span>+${escapeHtml(formatVnd(shippingFee))}</span></div>`
        : ''
    }
    ${extraFeesHtml}
    <div class="summary-total">
      <span>TỔNG THANH TOÁN</span>
      <span>${escapeHtml(formatVnd(order.total))}</span>
    </div>
    ${
      paidAmount > 0
        ? `<div class="summary-row"><span>Đã thanh toán</span><span>${escapeHtml(formatVnd(paidAmount))}</span></div>
           <div class="summary-row"><span>Còn lại</span><span>${escapeHtml(formatVnd(remainingAmount))}</span></div>`
        : ''
    }
  </div>

  ${
    tpl.showNote && order.note
      ? `<div class="note-box"><strong>Ghi chú:</strong> ${escapeHtml(order.note)}</div>`
      : ''
  }

  ${
    tpl.showBankQr && settings.bankAccountNumber
      ? `<div class="bank-box">
          <strong>Chuyển khoản ${escapeHtml(settings.bankName)}:</strong>
          STK <strong>${escapeHtml(settings.bankAccountNumber)}</strong> · Chủ TK: ${escapeHtml(settings.bankAccountName)}<br/>
          Nội dung CK: <strong>${escapeHtml(order.orderCode)}</strong>
        </div>`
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
    tpl.footerText
      ? `<div class="doc-footer">${escapeHtml(tpl.footerText)}</div>`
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
