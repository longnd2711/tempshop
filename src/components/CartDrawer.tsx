import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ImageDown,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  CartItem,
  CheckoutErrors,
  CheckoutFormData,
  CustomerRecord,
  OrderRecord,
  ShopSettings,
} from '../types/shop';
import {
  calculateCartSummary,
  clampCartQuantity,
  clearSavedGuestCheckout,
  customerPhoneMatchesQuery,
  formatVnd,
  generateOrderCode,
  getNextDailyOrderSequence,
  loadSavedGuestCheckout,
  MAX_ORDER_QUANTITY,
  saveGuestCheckout,
  validateCheckoutForm,
} from '../utils/shopLogic';
import { DEFAULT_SHOP_SETTINGS } from '../utils/shopSettings';
import { hasSupabaseOrderConfig } from '../lib/supabaseOrders';
import { downloadOrderReceiptImage } from '../utils/orderReceiptImage';
import { BankTransferQR } from './BankTransferQR';
import { SafeImage } from './SafeImage';

interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  items: CartItem[];
  orders?: OrderRecord[];
  isAuthenticated?: boolean;
  customers?: CustomerRecord[];
  shopSettings?: ShopSettings;
  onUpdateQuantity: (productId: string, variant: string, delta: number) => void;
  onSetQuantity: (productId: string, variant: string, quantity: number) => void;
  onRemoveItem: (productId: string, variant: string) => void;
  onClearCart: () => void;
  onOrderConfirmed: (
    order: OrderRecord,
  ) =>
    | Promise<{ synced: boolean; order?: OrderRecord; errorMessage?: string } | void>
    | void;
}

function CartItemQuantityStepper({
  item,
  onUpdateQuantity,
  onSetQuantity,
}: {
  item: CartItem;
  onUpdateQuantity: (productId: string, variant: string, delta: number) => void;
  onSetQuantity: (productId: string, variant: string, quantity: number) => void;
}) {
  const [qtyInput, setQtyInput] = useState(String(item.quantity));

  useEffect(() => {
    setQtyInput(String(item.quantity));
  }, [item.quantity]);

  const commitTypedQuantity = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setQtyInput(String(item.quantity));
      return;
    }
    const clamped = clampCartQuantity(trimmed, MAX_ORDER_QUANTITY);
    onSetQuantity(item.productId, item.variant, clamped);
    setQtyInput(String(clamped));
  };

  return (
    <div className="inline-flex items-center border border-slate-300 rounded-lg">
      <button
        type="button"
        onClick={() => onUpdateQuantity(item.productId, item.variant, -1)}
        aria-label={`Giảm số lượng ${item.name}`}
        className="w-8 h-8 inline-flex items-center justify-center text-slate-700 hover:bg-slate-100 rounded-l-lg cursor-pointer"
      >
        <Minus className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <input
        type="number"
        min={0}
        max={MAX_ORDER_QUANTITY}
        inputMode="numeric"
        value={qtyInput}
        onChange={(e) => {
          const val = e.target.value;
          setQtyInput(val);
          const parsed = Number(val);
          if (
            val.trim() !== '' &&
            Number.isFinite(parsed) &&
            parsed > 0 &&
            parsed <= MAX_ORDER_QUANTITY
          ) {
            onSetQuantity(item.productId, item.variant, Math.round(parsed));
          }
        }}
        onBlur={() => commitTypedQuantity(qtyInput)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          }
        }}
        aria-label={`Nhập số lượng ${item.name}`}
        className="w-12 h-8 text-center text-xs font-semibold tabular-nums bg-transparent focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
      />
      <button
        type="button"
        disabled={item.quantity >= MAX_ORDER_QUANTITY}
        onClick={() => onUpdateQuantity(item.productId, item.variant, 1)}
        aria-label={`Tăng số lượng ${item.name}`}
        className="w-8 h-8 inline-flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed rounded-r-lg cursor-pointer"
      >
        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

function buildInitialCheckoutForm(isAuthenticated: boolean): CheckoutFormData {
  if (isAuthenticated) {
    return {
      customerName: 'Khách lẻ',
      phone: '',
      address: 'Tại quầy',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
    };
  }
  const saved = loadSavedGuestCheckout();
  if (saved) {
    return {
      customerName: saved.customerName,
      phone: saved.phone,
      address: saved.address,
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
    };
  }
  return {
    customerName: '',
    phone: '',
    address: '',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
  };
}

export function CartDrawer({
  isOpen,
  onClose,
  items,
  orders = [],
  isAuthenticated = false,
  customers = [],
  shopSettings = DEFAULT_SHOP_SETTINGS,
  onUpdateQuantity,
  onSetQuantity,
  onRemoveItem,
  onClearCart,
  onOrderConfirmed,
}: CartDrawerProps) {
  const [form, setForm] = useState<CheckoutFormData>(() =>
    buildInitialCheckoutForm(isAuthenticated),
  );
  const [hasSavedGuestInfo, setHasSavedGuestInfo] = useState<boolean>(
    () => !isAuthenticated && Boolean(loadSavedGuestCheckout()),
  );
  const [isFormDirty, setIsFormDirty] = useState(false);
  const [errors, setErrors] = useState<CheckoutErrors>({});
  const [confirmedOrder, setConfirmedOrder] = useState<OrderRecord | null>(null);
  const [draftOrderCode, setDraftOrderCode] = useState<string>(() => {
    const now = new Date();
    return generateOrderCode(now, getNextDailyOrderSequence(orders, now));
  });
  const [isDownloadingImage, setIsDownloadingImage] = useState(false);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [receiptImageNotice, setReceiptImageNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const isSubmittingRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen && !confirmedOrder) {
      const now = new Date();
      setDraftOrderCode(
        generateOrderCode(now, getNextDailyOrderSequence(orders, now)),
      );
    }
  }, [isOpen, confirmedOrder, orders]);

  useEffect(() => {
    if (!isFormDirty && !confirmedOrder) {
      setForm(buildInitialCheckoutForm(isAuthenticated));
      setHasSavedGuestInfo(!isAuthenticated && Boolean(loadSavedGuestCheckout()));
    }
  }, [isAuthenticated, isOpen, isFormDirty, confirmedOrder]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    setReceiptImageNotice(null);
    setSubmitError(null);
  }, [confirmedOrder, isOpen]);

  const matchedCustomer = useMemo(() => {
    if (!isAuthenticated || customers.length === 0) return null;
    const clean = form.phone.replace(/[\s.-]/g, '').trim();
    if (clean.length < 4) return null;
    return (
      customers.find(
        (c) => c.phone === clean || customerPhoneMatchesQuery(c.phone, clean),
      ) ?? null
    );
  }, [isAuthenticated, customers, form.phone]);

  if (!isOpen) return null;

  const summary = calculateCartSummary(items, 'delivery');

  const handleFieldChange = <K extends keyof CheckoutFormData>(
    key: K,
    value: CheckoutFormData[K],
  ) => {
    setIsFormDirty(true);
    setSubmitError(null);
    setForm((prev) => ({ ...prev, [key]: value }));
    if (key in errors) {
      setErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  };

  const handleApplyMatchedCustomer = () => {
    if (!matchedCustomer) return;
    setIsFormDirty(true);
    setSubmitError(null);
    setForm((prev) => ({
      ...prev,
      customerName: matchedCustomer.fullName || prev.customerName,
      address: matchedCustomer.defaultAddress || prev.address,
    }));
    setErrors((prev) => ({ ...prev, address: undefined }));
  };

  const handleSubmitOrder = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmittingRef.current || isSubmittingOrder || items.length === 0) {
      return;
    }

    const checkoutForm: CheckoutFormData = {
      ...form,
      deliveryMethod: 'delivery',
    };

    const validationErrors = validateCheckoutForm(checkoutForm, {
      allowEmptyPhone: isAuthenticated,
    });
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    const now = new Date();
    const order: OrderRecord = {
      orderCode: draftOrderCode,
      createdAt: now.toLocaleString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      createdAtIso: now.toISOString(),
      customerName: form.customerName.trim(),
      phone: form.phone.replace(/[\s.-]/g, '').trim(),
      address: form.address.trim(),
      note: form.note.trim(),
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
      items: [...items],
      subtotal: summary.subtotal,
      shippingFee: 0,
      total: summary.total,
      status: 'pending',
      isConfirmed: false,
      isDelivered: false,
      isPaid: false,
      confirmedAt: null,
      deliveredAt: null,
      paidAt: null,
    };

    isSubmittingRef.current = true;
    setIsSubmittingOrder(true);
    setSubmitError(null);

    try {
      const result = await onOrderConfirmed(order);
      if (
        result &&
        !result.synced &&
        (hasSupabaseOrderConfig() || result.errorMessage)
      ) {
        setSubmitError(
          result.errorMessage ||
            'Không thể gửi đơn hàng lên hệ thống. Vui lòng kiểm tra kết nối và thử lại.',
        );
        return;
      }

      const finalOrder = result?.order ?? order;

      if (!isAuthenticated) {
        saveGuestCheckout({
          customerName: finalOrder.customerName,
          deliveryMethod: 'delivery',
          phone: finalOrder.phone,
          address: form.address.trim(),
        });
        setHasSavedGuestInfo(true);
      }

      setConfirmedOrder(finalOrder);
      onClearCart();
      setIsFormDirty(false);
      setForm(buildInitialCheckoutForm(isAuthenticated));
      setErrors({});
      setDraftOrderCode(
        generateOrderCode(
          now,
          getNextDailyOrderSequence(orders, now, [finalOrder.orderCode]),
        ),
      );
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Không thể gửi đơn hàng lên hệ thống. Vui lòng thử lại.',
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSubmittingOrder(false);
    }
  };

  const handleStartNewShopping = () => {
    setConfirmedOrder(null);
    setIsFormDirty(false);
    setForm(buildInitialCheckoutForm(isAuthenticated));
    setHasSavedGuestInfo(!isAuthenticated && Boolean(loadSavedGuestCheckout()));
    onClose();
  };

  const handleClearSavedGuestDetails = () => {
    clearSavedGuestCheckout();
    setHasSavedGuestInfo(false);
    setIsFormDirty(false);
    setErrors({});
    setForm({
      customerName: '',
      phone: '',
      address: '',
      note: '',
      deliveryMethod: 'delivery',
      paymentMethod: 'transfer',
    });
  };

  const handleDownloadOrderImage = async (targetOrder?: OrderRecord) => {
    if (isDownloadingImage) return;
    if (!targetOrder && items.length === 0) return;

    setIsDownloadingImage(true);
    setReceiptImageNotice(null);
    try {
      const now = new Date();
      const orderForImage: OrderRecord =
        targetOrder ?? {
          orderCode: draftOrderCode,
          createdAt: now.toLocaleString('vi-VN', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
          createdAtIso: now.toISOString(),
          customerName: form.customerName.trim() || 'Khách đặt hàng',
          phone: form.phone.replace(/[\s.-]/g, '').trim(),
          address: form.address.trim(),
          note: form.note.trim(),
          deliveryMethod: 'delivery',
          paymentMethod: 'transfer',
          items: [...items],
          subtotal: summary.subtotal,
          shippingFee: 0,
          total: summary.total,
          status: 'pending',
          isConfirmed: false,
          isDelivered: false,
          isPaid: false,
          confirmedAt: null,
          deliveredAt: null,
          paidAt: null,
        };

      const exportResult = await downloadOrderReceiptImage(
        orderForImage,
        shopSettings,
        'order',
      );
      if (!exportResult.ok) {
        setReceiptImageNotice({
          type: 'error',
          text: exportResult.errorMessage ?? 'Không thể tạo ảnh đơn hàng.',
        });
        return;
      }
      setReceiptImageNotice({
        type: 'success',
        text: `Đã tải ảnh đơn hàng ${orderForImage.orderCode} (${exportResult.fileName}, khổ 80mm kèm mã QR).`,
      });
    } catch (error) {
      setReceiptImageNotice({
        type: 'error',
        text:
          error instanceof Error
            ? `Không thể tạo ảnh đơn hàng: ${error.message}`
            : 'Không thể tạo ảnh đơn hàng.',
      });
    } finally {
      setIsDownloadingImage(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Giỏ hàng và đặt hàng nhanh"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg h-full bg-white border-l border-slate-200 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="w-5 h-5 text-blue-700 shrink-0" aria-hidden="true" />
            <h2 className="font-display text-lg font-bold text-slate-900">
              {confirmedOrder
                ? 'Xác nhận đơn hàng'
                : `Giỏ hàng (${summary.itemCount})`}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng giỏ hàng"
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto px-6 py-5"
        >
          {confirmedOrder ? (
            <div data-testid="order-receipt" className="space-y-5">
              <div className="p-5 bg-emerald-50 border border-emerald-200 rounded-xl">
                <div className="flex items-start gap-3">
                  <CheckCircle2
                    className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-display text-base font-bold text-emerald-950">
                      Đặt hàng thành công · Mã {confirmedOrder.orderCode}
                    </p>
                    <p className="mt-1 text-sm text-emerald-800">
                      Shop đã tiếp nhận lúc {confirmedOrder.createdAt} và sẽ giao tận nơi trong khung giờ {shopSettings.deliveryHours}.
                    </p>
                  </div>
                </div>
              </div>

              <BankTransferQR
                amount={confirmedOrder.total}
                orderId={confirmedOrder.orderCode}
                bankName={shopSettings.bankName}
                bankBin={shopSettings.bankBin}
                accountNumber={shopSettings.bankAccountNumber}
                accountName={shopSettings.bankAccountName}
              />

              <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-3 text-sm">
                <h3 className="font-display font-semibold text-slate-900">
                  Thông tin nhận hàng
                </h3>
                <div className="space-y-1.5 text-slate-600">
                  {confirmedOrder.customerName && (
                    <p>
                      Tên người nhận:{' '}
                      <span className="font-medium text-slate-900">
                        {confirmedOrder.customerName}
                      </span>
                    </p>
                  )}
                  <p>
                    Điện thoại:{' '}
                    <span className="font-mono text-slate-900">
                      {confirmedOrder.phone || 'Khách lẻ tại quầy'}
                    </span>
                  </p>
                  <p>
                    Địa chỉ:{' '}
                    <span className="text-slate-900">{confirmedOrder.address}</span>
                  </p>
                  <p>
                    Thanh toán:{' '}
                    <span className="text-slate-900">
                      Chuyển khoản hoặc thanh toán khi nhận hàng
                    </span>
                  </p>
                  {confirmedOrder.note && (
                    <p>
                      Ghi chú:{' '}
                      <span className="text-slate-900">{confirmedOrder.note}</span>
                    </p>
                  )}
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                  Chi tiết sản phẩm đã đặt
                </div>
                <ul className="divide-y divide-slate-100">
                  {confirmedOrder.items.map((item) => (
                    <li
                      key={`${item.productId}-${item.variant}`}
                      className="px-4 py-3 flex items-center justify-between gap-3 text-sm"
                    >
                      <div>
                        <p className="font-medium text-slate-900">{item.name}</p>
                        <p className="text-xs text-slate-500">
                          {item.variant} · SL: {item.quantity}
                        </p>
                      </div>
                      <span className="font-semibold text-slate-900 tabular-nums shrink-0">
                        {formatVnd(item.unitPrice * item.quantity)}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 text-sm">
                  <div className="flex justify-between font-bold text-slate-900">
                    <span>Tổng cộng</span>
                    <span className="text-blue-700 tabular-nums">
                      {formatVnd(confirmedOrder.total)}
                    </span>
                  </div>
                </div>
              </div>

              {receiptImageNotice && (
                <p
                  role={receiptImageNotice.type === 'error' ? 'alert' : 'status'}
                  className={`px-3 py-2 text-xs rounded-lg border ${
                    receiptImageNotice.type === 'error'
                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  }`}
                >
                  {receiptImageNotice.text}
                </p>
              )}

              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={isDownloadingImage}
                  onClick={() => void handleDownloadOrderImage(confirmedOrder)}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  <ImageDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {isDownloadingImage
                      ? 'Đang tạo ảnh đơn hàng...'
                      : 'Tải ảnh đơn hàng'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleStartNewShopping}
                  className="w-full py-3 px-4 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                >
                  Tiếp tục xem sản phẩm
                </button>
              </div>
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center">
              <ShoppingBag
                className="w-10 h-10 text-slate-300 mx-auto mb-3 stroke-[1.5]"
                aria-hidden="true"
              />
              <p className="font-display text-base font-semibold text-slate-900">
                Giỏ hàng đang trống
              </p>
              <p className="mt-1.5 text-sm text-slate-500 max-w-xs mx-auto">
                Hãy chọn bút vở, đồ chơi hoặc nhu yếu phẩm ở danh mục để đặt hàng nhanh.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
              >
                Quay lại chọn sản phẩm
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              <ul className="divide-y divide-slate-200 border-t border-b border-slate-200">
                {items.map((item) => (
                  <li
                    key={`${item.productId}-${item.variant}`}
                    className="py-4 flex gap-3.5 items-start"
                  >
                    <div className="w-16 h-16 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                      <SafeImage
                        src={item.image}
                        alt={item.name}
                        fallbackLabel={item.name}
                        className="w-full h-full object-cover"
                      />
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-semibold text-slate-900 leading-snug">
                          {item.name}
                        </p>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.productId, item.variant)}
                          aria-label={`Xóa ${item.name} khỏi giỏ`}
                          className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>

                      <p className="mt-0.5 text-xs text-slate-500">
                        {item.variant} · {formatVnd(item.unitPrice)}
                        {isAuthenticated ? ` / ${item.unit}` : ''}
                      </p>

                      <div className="mt-2.5 flex items-center justify-between gap-3">
                        <CartItemQuantityStepper
                          item={item}
                          onUpdateQuantity={onUpdateQuantity}
                          onSetQuantity={onSetQuantity}
                        />

                        <span className="text-sm font-semibold text-slate-900 tabular-nums">
                          {formatVnd(item.unitPrice * item.quantity)}
                        </span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>

              <form
                id="fast-checkout-form"
                onSubmit={(e) => void handleSubmitOrder(e)}
                noValidate
                className="space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-base font-bold text-slate-900">
                    Thông tin đặt hàng nhanh
                  </h3>
                  {isAuthenticated ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-md">
                      Chế độ nhân viên
                    </span>
                  ) : hasSavedGuestInfo ? (
                    <button
                      type="button"
                      onClick={handleClearSavedGuestDetails}
                      className="text-[11px] font-medium text-blue-700 hover:text-blue-900 underline underline-offset-2 cursor-pointer"
                    >
                      Xóa thông tin đã lưu
                    </button>
                  ) : null}
                </div>


                <div>
                  <label
                    htmlFor="checkout-name"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Tên người nhận (không bắt buộc)
                  </label>
                  <input
                    id="checkout-name"
                    type="text"
                    value={form.customerName}
                    onChange={(e) =>
                      handleFieldChange('customerName', e.target.value)
                    }
                    placeholder="Không bắt buộc — ví dụ: Chị Hương"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
                  />
                </div>

                <div>
                  <label
                    htmlFor="checkout-phone"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Số điện thoại liên hệ *
                  </label>
                  <input
                    id="checkout-phone"
                    type="tel"
                    required={!isAuthenticated}
                    value={form.phone}
                    onChange={(e) => handleFieldChange('phone', e.target.value)}
                    placeholder={
                      isAuthenticated
                        ? 'Để trống nếu khách lẻ tại quầy, hoặc nhập SĐT'
                        : '0916319452'
                    }
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
                  />
                  {isAuthenticated && !errors.phone && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Đang đăng nhập: có thể để trống SĐT cho khách lẻ tại quầy.
                    </p>
                  )}
                  {errors.phone && (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {errors.phone}
                    </p>
                  )}

                  {matchedCustomer && (
                    <div className="mt-2 p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 font-semibold text-blue-900">
                          <UserCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            Khách quen: {matchedCustomer.fullName || matchedCustomer.phone}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={handleApplyMatchedCustomer}
                          className="px-2 py-0.5 text-[11px] font-semibold text-blue-700 bg-white hover:bg-blue-100 border border-blue-300 rounded cursor-pointer"
                        >
                          Điền tên &amp; địa chỉ
                        </button>
                      </div>
                      {matchedCustomer.notes && (
                        <p className="text-amber-900 bg-amber-50 border border-amber-200 px-2 py-1 rounded">
                          Lưu ý: {matchedCustomer.notes}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="checkout-address"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Địa chỉ giao hàng *
                  </label>
                  <input
                    id="checkout-address"
                    type="text"
                    required
                    value={form.address}
                    onChange={(e) =>
                      handleFieldChange('address', e.target.value)
                    }
                    placeholder="Ví dụ: Phòng 1205 tòa CT2 Green Star..."
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
                  />
                  {errors.address && (
                    <p role="alert" className="mt-1 text-xs text-red-600">
                      {errors.address}
                    </p>
                  )}
                </div>

                <BankTransferQR
                  amount={summary.total}
                  orderId={draftOrderCode}
                  bankName={shopSettings.bankName}
                  bankBin={shopSettings.bankBin}
                  accountNumber={shopSettings.bankAccountNumber}
                  accountName={shopSettings.bankAccountName}
                />

                <div>
                  <label
                    htmlFor="checkout-note"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Ghi chú cho cửa hàng (tùy chọn)
                  </label>
                  <input
                    id="checkout-note"
                    type="text"
                    value={form.note}
                    onChange={(e) => handleFieldChange('note', e.target.value)}
                    placeholder="Ví dụ: Giao sau 20h, gói quà giúp..."
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
                  />
                </div>
              </form>
            </div>
          )}
        </div>

        {!confirmedOrder && items.length > 0 && (
          <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 space-y-2.5">
            <div className="flex justify-between text-base font-bold text-slate-900">
              <span>Tổng thanh toán</span>
              <span className="text-blue-700 tabular-nums">
                {formatVnd(summary.total)}
              </span>
            </div>

            {receiptImageNotice && (
              <p
                role={receiptImageNotice.type === 'error' ? 'alert' : 'status'}
                className={`px-3 py-2 text-xs rounded-lg border ${
                  receiptImageNotice.type === 'error'
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                {receiptImageNotice.text}
              </p>
            )}

            {submitError && (
              <p
                role="alert"
                className="px-3 py-2 text-xs rounded-lg border bg-rose-50 text-rose-800 border-rose-200"
              >
                {submitError}
              </p>
            )}

            <button
              type="button"
              disabled={isDownloadingImage || isSubmittingOrder}
              onClick={() => void handleDownloadOrderImage()}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <ImageDown className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                {isDownloadingImage
                  ? 'Đang tạo ảnh đơn hàng...'
                  : 'Tải ảnh đơn hàng'}
              </span>
            </button>

            <button
              type="submit"
              form="fast-checkout-form"
              disabled={isSubmittingOrder}
              className="w-full py-3 px-4 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60"
            >
              {isSubmittingOrder
                ? 'Đang gửi đơn hàng...'
                : `Xác nhận đặt hàng · ${formatVnd(summary.total)}`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
