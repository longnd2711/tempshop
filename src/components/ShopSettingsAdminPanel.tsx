import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  LayoutTemplate,
  Printer,
  RotateCcw,
  Save,
  Settings2,
  Store,
} from 'lucide-react';
import type {
  OrderRecord,
  PrintPaperSize,
  PrintTemplateConfig,
  ShopSettings,
} from '../types/shop';
import {
  DEFAULT_SHOP_SETTINGS,
  buildOrderPrintHtml,
  printOrderDocument,
} from '../utils/shopSettings';

interface ShopSettingsAdminPanelProps {
  settings: ShopSettings;
  onSaveSettings: (next: ShopSettings) => Promise<{
    success: boolean;
    savedToSupabase: boolean;
    message: string;
    settings: ShopSettings;
  }>;
}

const SAMPLE_PREVIEW_ORDER: OrderRecord = {
  orderCode: 'DH-MAU-001',
  createdAt: '01/12/2026, 19:45',
  customerName: 'Chị Nguyễn Thu Lan',
  phone: '0987654321',
  address: 'P1204 CT2 Chung cư BCA',
  note: 'Giao buổi tối sau 19h30 giúp em ạ',
  deliveryMethod: 'delivery',
  paymentMethod: 'transfer',
  items: [
    {
      productId: 'sample-1',
      sku: 'BUT-TL-027',
      name: 'Bút bi Thiên Long TL-027',
      categoryLabel: 'Bút viết',
      unit: 'Cây',
      variant: 'Mực xanh',
      unitPrice: 5000,
      quantity: 10,
      image: '',
    },
    {
      productId: 'sample-2',
      sku: 'VO-HH-48T',
      name: 'Vở ô ly Hồng Hà 48 trang',
      categoryLabel: 'Sách vở',
      unit: 'Quyển',
      variant: '4 ô ly',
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

type SettingsSectionTab = 'general' | 'homepage' | 'print';

export function ShopSettingsAdminPanel({
  settings,
  onSaveSettings,
}: ShopSettingsAdminPanelProps) {
  const [draft, setDraft] = useState<ShopSettings>(() => ({
    ...settings,
    infoCards: settings.infoCards.map((c) => ({ ...c })),
    orderTemplate: { ...settings.orderTemplate },
    invoiceTemplate: { ...settings.invoiceTemplate },
  }));
  const [activeSubTab, setActiveSubTab] = useState<SettingsSectionTab>('general');
  const [previewMode, setPreviewMode] = useState<'order' | 'invoice'>('invoice');
  const [isSaving, setIsSaving] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const previewHtml = useMemo(
    () => buildOrderPrintHtml(SAMPLE_PREVIEW_ORDER, draft, previewMode),
    [draft, previewMode],
  );

  const updateField = <K extends keyof ShopSettings>(
    key: K,
    value: ShopSettings[K],
  ) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setStatusNotice(null);
  };

  const updateInfoCard = (
    idx: number,
    patch: Partial<ShopSettings['infoCards'][number]>,
  ) => {
    setDraft((prev) => ({
      ...prev,
      infoCards: prev.infoCards.map((card, i) =>
        i === idx ? { ...card, ...patch } : card,
      ),
    }));
    setStatusNotice(null);
  };

  const updatePrintTemplate = (
    which: 'orderTemplate' | 'invoiceTemplate',
    patch: Partial<PrintTemplateConfig>,
  ) => {
    setDraft((prev) => ({
      ...prev,
      [which]: {
        ...prev[which],
        ...patch,
      },
    }));
    setStatusNotice(null);
  };

  const handleSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setStatusNotice(null);
    try {
      const res = await onSaveSettings(draft);
      setDraft(res.settings);
      setStatusNotice({
        type: res.success ? 'success' : 'error',
        text: res.message,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setDraft({
      ...DEFAULT_SHOP_SETTINGS,
      infoCards: DEFAULT_SHOP_SETTINGS.infoCards.map((c) => ({ ...c })),
      orderTemplate: { ...DEFAULT_SHOP_SETTINGS.orderTemplate },
      invoiceTemplate: { ...DEFAULT_SHOP_SETTINGS.invoiceTemplate },
    });
    setStatusNotice({
      type: 'success',
      text: 'Đã khôi phục biểu mẫu về nội dung mặc định. Bấm "Lưu cài đặt" để áp dụng.',
    });
  };

  const renderTemplateEditor = (
    label: string,
    which: 'orderTemplate' | 'invoiceTemplate',
  ) => {
    const tpl = draft[which];
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <h4 className="font-display text-sm font-bold text-slate-900">{label}</h4>
          <button
            type="button"
            onClick={() => {
              const mode = which === 'invoiceTemplate' ? 'invoice' : 'order';
              setPreviewMode(mode);
              printOrderDocument(SAMPLE_PREVIEW_ORDER, draft, mode);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            In thử mẫu
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Tiêu đề phiếu in
            </label>
            <input
              type="text"
              value={tpl.title}
              onChange={(e) => updatePrintTemplate(which, { title: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Khổ giấy in
            </label>
            <select
              value={tpl.paperSize}
              onChange={(e) =>
                updatePrintTemplate(which, {
                  paperSize: e.target.value as PrintPaperSize,
                })
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-2 focus:outline-blue-700"
            >
              <option value="K80">Khổ K80 (Máy in bill nhiệt 80mm)</option>
              <option value="A5">Khổ A5 (148mm × 210mm)</option>
              <option value="A4">Khổ A4 (210mm × 297mm)</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Dòng giới thiệu đầu phiếu
          </label>
          <input
            type="text"
            value={tpl.headerText}
            onChange={(e) =>
              updatePrintTemplate(which, { headerText: e.target.value })
            }
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Lời cảm ơn / chân phiếu
          </label>
          <textarea
            rows={2}
            value={tpl.footerText}
            onChange={(e) =>
              updatePrintTemplate(which, { footerText: e.target.value })
            }
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 text-xs">
          {(
            [
              ['showShopContact', 'Hiện Zalo & Điểm nhận'],
              ['showCustomerAddress', 'Hiện địa chỉ khách'],
              ['showBankQr', 'Hiện thông tin CK'],
              ['showNote', 'Hiện ghi chú đơn'],
              ['showSignature', 'Hiện ô chữ ký'],
            ] as const
          ).map(([fieldKey, fieldLabel]) => (
            <label
              key={fieldKey}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-2 cursor-pointer hover:bg-slate-50"
            >
              <input
                type="checkbox"
                checked={tpl[fieldKey]}
                onChange={(e) =>
                  updatePrintTemplate(which, { [fieldKey]: e.target.checked })
                }
                className="rounded border-slate-300 text-blue-700"
              />
              <span className="text-slate-700 font-medium">{fieldLabel}</span>
            </label>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
            <Settings2 className="w-5 h-5 text-blue-700" />
            Cài đặt thông tin cửa hàng &amp; Mẫu in
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Chỉnh sửa tên shop, tiêu đề trang, bật/tắt nội dung trang chủ và mẫu in phiếu đặt hàng / hóa đơn bán hàng.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetDefaults}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Khôi phục mặc định
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {isSaving ? 'Đang lưu...' : 'Lưu cài đặt'}
          </button>
        </div>
      </div>

      {statusNotice && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            statusNotice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusNotice.text}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveSubTab('general')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg cursor-pointer ${
            activeSubTab === 'general'
              ? 'bg-blue-700 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Store className="w-4 h-4" />
          Thông tin shop, SEO &amp; Ngân hàng
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('homepage')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg cursor-pointer ${
            activeSubTab === 'homepage'
              ? 'bg-blue-700 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <LayoutTemplate className="w-4 h-4" />
          Các khối nội dung trang chủ
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('print')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg cursor-pointer ${
            activeSubTab === 'print'
              ? 'bg-blue-700 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Printer className="w-4 h-4" />
          Mẫu in Đặt hàng &amp; Hóa đơn
        </button>
      </div>

      {activeSubTab === 'general' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">
              Tên shop, Tiêu đề trang &amp; Liên hệ
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tên cửa hàng trên thanh menu (Header)
              </label>
              <input
                type="text"
                value={draft.shopName}
                onChange={(e) => updateField('shopName', e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tiêu đề trang trình duyệt (&lt;title&gt;)
              </label>
              <input
                type="text"
                value={draft.pageTitle}
                onChange={(e) => updateField('pageTitle', e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mô tả SEO trang web (&lt;meta description&gt;)
              </label>
              <textarea
                rows={2}
                value={draft.pageDescription}
                onChange={(e) => updateField('pageDescription', e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Số Zalo liên hệ
                </label>
                <input
                  type="text"
                  value={draft.zaloPhone}
                  onChange={(e) => updateField('zaloPhone', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Facebook handle / URL
                </label>
                <input
                  type="text"
                  value={draft.facebookHandle}
                  onChange={(e) => updateField('facebookHandle', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Điểm nhận hàng trực tiếp
                </label>
                <input
                  type="text"
                  value={draft.pickupAddress}
                  onChange={(e) => updateField('pickupAddress', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nút nhận tại điểm (Giỏ hàng)
                </label>
                <input
                  type="text"
                  value={draft.pickupButtonLabel}
                  onChange={(e) =>
                    updateField('pickupButtonLabel', e.target.value)
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Khung giờ giao hàng mặc định
              </label>
              <input
                type="text"
                value={draft.deliveryHours}
                onChange={(e) => updateField('deliveryHours', e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">
              Tài khoản ngân hàng &amp; Mã QR chuyển khoản
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tên ngân hàng (vd: VIB)
                </label>
                <input
                  type="text"
                  value={draft.bankName}
                  onChange={(e) => updateField('bankName', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Mã BIN VietQR (VIB: 970441)
                </label>
                <input
                  type="text"
                  value={draft.bankBin}
                  onChange={(e) => updateField('bankBin', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Số tài khoản nhận tiền
              </label>
              <input
                type="text"
                value={draft.bankAccountNumber}
                onChange={(e) =>
                  updateField('bankAccountNumber', e.target.value)
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tên chủ tài khoản
              </label>
              <input
                type="text"
                value={draft.bankAccountName}
                onChange={(e) => updateField('bankAccountName', e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600">
              Mã QR VietQR trong giỏ hàng và thông tin chuyển khoản trên phiếu in sẽ tự động cập nhật theo cấu hình này ngay sau khi lưu.
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'homepage' && (
        <div className="space-y-5">
          {/* 1. Khối giới thiệu đầu trang (Hero) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  1. Khối giới thiệu đầu trang (Hero Banner)
                </h3>
                <p className="text-xs text-slate-500">
                  Hiển thị trên màn hình máy tính / tablet ngang phía trên danh mục sản phẩm.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.showHero}
                  onChange={(e) => updateField('showHero', e.target.checked)}
                  className="rounded border-slate-300 text-blue-700"
                />
                Hiển thị khối này
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Dòng nhãn nhỏ trên cùng
                </label>
                <input
                  type="text"
                  value={draft.heroBadge}
                  onChange={(e) => updateField('heroBadge', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nhãn nút kêu gọi hành động
                </label>
                <input
                  type="text"
                  value={draft.heroCtaLabel}
                  onChange={(e) => updateField('heroCtaLabel', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tiêu đề lớn (H1)
              </label>
              <input
                type="text"
                value={draft.heroTitle}
                onChange={(e) => updateField('heroTitle', e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Đoạn giới thiệu cửa hàng
              </label>
              <textarea
                rows={2}
                value={draft.heroDescription}
                onChange={(e) => updateField('heroDescription', e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Đường dẫn ảnh minh họa Hero
              </label>
              <input
                type="text"
                value={draft.heroImageUrl}
                onChange={(e) => updateField('heroImageUrl', e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>
          </div>

          {/* 2. Khối thông tin giao hàng & 3 thẻ chính sách */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  2. Khối thông tin giao hàng &amp; Các thẻ hướng dẫn
                </h3>
                <p className="text-xs text-slate-500">
                  Hiển thị bên dưới danh mục sản phẩm trên trang chủ.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.showStoreInfo}
                  onChange={(e) => updateField('showStoreInfo', e.target.checked)}
                  className="rounded border-slate-300 text-blue-700"
                />
                Hiển thị toàn khối thông tin
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tiêu đề khu vực giao hàng
              </label>
              <input
                type="text"
                value={draft.storeInfoHeading}
                onChange={(e) => updateField('storeInfoHeading', e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mô tả phạm vi giao hàng &amp; liên hệ
              </label>
              <textarea
                rows={2}
                value={draft.storeInfoSubtitle}
                onChange={(e) =>
                  updateField('storeInfoSubtitle', e.target.value)
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-2 focus:outline-blue-700"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
              {draft.infoCards.map((card, idx) => (
                <div
                  key={card.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700">
                      Thẻ thông tin #{idx + 1}
                    </span>
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={card.visible}
                        onChange={(e) =>
                          updateInfoCard(idx, { visible: e.target.checked })
                        }
                        className="rounded border-slate-300 text-blue-700"
                      />
                      Hiện thẻ
                    </label>
                  </div>
                  <input
                    type="text"
                    value={card.title}
                    onChange={(e) =>
                      updateInfoCard(idx, { title: e.target.value })
                    }
                    placeholder="Tiêu đề thẻ"
                    className="w-full px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg"
                  />
                  <textarea
                    rows={3}
                    value={card.description}
                    onChange={(e) =>
                      updateInfoCard(idx, { description: e.target.value })
                    }
                    placeholder="Nội dung chi tiết thẻ"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* 3. Khối Đặt hàng nhanh & Chân trang */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <h3 className="font-display text-base font-bold text-slate-900">
                  3. Khối hướng dẫn &quot;Đặt hàng nhanh&quot;
                </h3>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.showQuickOrderCard}
                    onChange={(e) =>
                      updateField('showQuickOrderCard', e.target.checked)
                    }
                    className="rounded border-slate-300 text-blue-700"
                  />
                  Hiển thị khối này
                </label>
              </div>
              <input
                type="text"
                value={draft.quickOrderTitle}
                onChange={(e) => updateField('quickOrderTitle', e.target.value)}
                placeholder="Tiêu đề khối"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={draft.quickOrderStep1}
                onChange={(e) => updateField('quickOrderStep1', e.target.value)}
                placeholder="Bước 01"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={draft.quickOrderStep2}
                onChange={(e) => updateField('quickOrderStep2', e.target.value)}
                placeholder="Bước 02"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={draft.quickOrderStep3}
                onChange={(e) => updateField('quickOrderStep3', e.target.value)}
                placeholder="Bước 03"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={draft.quickOrderButtonLabel}
                onChange={(e) =>
                  updateField('quickOrderButtonLabel', e.target.value)
                }
                placeholder="Nhãn nút kiểm tra giỏ hàng"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <h3 className="font-display text-base font-bold text-slate-900">
                  4. Khối thông tin chân trang (Footer)
                </h3>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.showFooter}
                    onChange={(e) => updateField('showFooter', e.target.checked)}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  Hiển thị nội dung chân trang
                </label>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tên shop ở chân trang
                </label>
                <input
                  type="text"
                  value={draft.footerShopTitle}
                  onChange={(e) =>
                    updateField('footerShopTitle', e.target.value)
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Lời nhắn ở chân trang
                </label>
                <textarea
                  rows={3}
                  value={draft.footerNote}
                  onChange={(e) => updateField('footerNote', e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'print' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-6 space-y-5">
            {renderTemplateEditor('Mẫu in Phiếu đặt hàng', 'orderTemplate')}
            {renderTemplateEditor(
              'Mẫu in Hóa đơn bán hàng',
              'invoiceTemplate',
            )}
          </div>

          <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-blue-700" />
                <h4 className="font-display text-sm font-bold text-slate-900">
                  Xem trước mẫu in trực tiếp
                </h4>
              </div>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setPreviewMode('order')}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    previewMode === 'order'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Phiếu đặt hàng
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('invoice')}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    previewMode === 'invoice'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Hóa đơn bán hàng
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-100 p-3 overflow-auto">
              <iframe
                title="Xem trước mẫu in"
                srcDoc={previewHtml}
                className="w-full h-[540px] bg-white rounded border border-slate-200"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
