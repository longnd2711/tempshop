import { Clock, MapPin, Receipt, Truck } from 'lucide-react';
import type { OrderRecord, ShopSettings } from '../types/shop';
import { formatVnd } from '../utils/shopLogic';
import { DEFAULT_SHOP_SETTINGS } from '../utils/shopSettings';

interface StoreInfoSectionProps {
  lastOrder: OrderRecord | null;
  onOpenCart: () => void;
  shopSettings?: ShopSettings;
}

export function StoreInfoSection({
  lastOrder,
  onOpenCart,
  shopSettings = DEFAULT_SHOP_SETTINGS,
}: StoreInfoSectionProps) {
  const showMainInfo = shopSettings.showStoreInfo;
  const showRightColumn = Boolean(lastOrder) || shopSettings.showQuickOrderCard;

  if (!showMainInfo && !showRightColumn) {
    return null;
  }

  const cardIcons = [Truck, Clock, MapPin];
  const visibleCards = shopSettings.infoCards
    .map((card, index) => ({ card, index }))
    .filter((entry) => entry.card.visible);

  return (
    <section id="store-info" className="scroll-mt-20 py-12 lg:py-16">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {showMainInfo && (
            <div className={showRightColumn ? 'lg:col-span-7' : 'lg:col-span-12'}>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
                {shopSettings.storeInfoHeading}
              </h2>
              {shopSettings.storeInfoSubtitle && (
                <p className="mt-2 text-sm sm:text-base text-slate-600 max-w-[62ch]">
                  {shopSettings.storeInfoSubtitle}
                </p>
              )}

              {visibleCards.length > 0 && (
                <div
                  className={`mt-6 grid grid-cols-1 ${
                    visibleCards.length > 1 ? 'sm:grid-cols-2' : ''
                  } gap-4`}
                >
                  {visibleCards.map(({ card, index }) => {
                    const Icon = cardIcons[index] ?? MapPin;
                    const isWideCard = visibleCards.length === 1 || index === 2;
                    return (
                      <div
                        key={card.id}
                        className={`p-5 bg-white border border-slate-200 rounded-xl ${
                          isWideCard && visibleCards.length > 1 ? 'sm:col-span-2' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2.5 text-slate-900 font-semibold text-sm">
                          <Icon className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
                          <span>{card.title}</span>
                        </div>
                        <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                          {card.description}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {showRightColumn && (
            <div className={showMainInfo ? 'lg:col-span-5' : 'lg:col-span-12'}>
              {lastOrder ? (
                <div
                  data-testid="recent-order-card"
                  className="p-6 bg-white border border-slate-200 rounded-xl"
                >
                  <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-200">
                    <div className="flex items-center gap-2">
                      <Receipt className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
                      <h3 className="font-display text-base font-bold text-slate-900">
                        Đơn vừa đặt gần nhất
                      </h3>
                    </div>
                    <span className="font-mono text-xs font-medium text-blue-700">
                      {lastOrder.orderCode}
                    </span>
                  </div>

                  <dl className="mt-4 space-y-2 text-sm">
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-500">Người nhận</dt>
                      <dd className="font-medium text-slate-900 text-right">
                        {lastOrder.customerName
                          ? `${lastOrder.customerName} · ${lastOrder.phone}`
                          : lastOrder.phone}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-500">Hình thức</dt>
                      <dd className="font-medium text-slate-900 text-right">
                        {lastOrder.deliveryMethod === 'delivery'
                          ? 'Giao tận nơi'
                          : shopSettings.pickupButtonLabel || `Nhận tại ${shopSettings.pickupAddress}`}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-500">Số mặt hàng</dt>
                      <dd className="font-medium text-slate-900 tabular-nums">
                        {lastOrder.items.reduce((s, i) => s + i.quantity, 0)} sản phẩm
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3 pt-2 border-t border-slate-100">
                      <dt className="font-semibold text-slate-900">Tổng thanh toán</dt>
                      <dd className="font-bold text-blue-700 tabular-nums">
                        {formatVnd(lastOrder.total)}
                      </dd>
                    </div>
                  </dl>
                </div>
              ) : (
                <div className="p-6 bg-white border border-slate-200 rounded-xl">
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    {shopSettings.quickOrderTitle}
                  </h3>
                  <ol className="mt-4 space-y-3 text-sm text-slate-600">
                    <li className="flex gap-3">
                      <span className="font-mono font-medium text-slate-900 tabular-nums">
                        01.
                      </span>
                      <span>{shopSettings.quickOrderStep1}</span>
                    </li>
                    <li className="flex gap-3">
                      <span className="font-mono font-medium text-slate-900 tabular-nums">
                        02.
                      </span>
                      <span>{shopSettings.quickOrderStep2}</span>
                    </li>
                    <li className="flex gap-3">
                      <span className="font-mono font-medium text-slate-900 tabular-nums">
                        03.
                      </span>
                      <span>{shopSettings.quickOrderStep3}</span>
                    </li>
                  </ol>
                  <button
                    type="button"
                    onClick={onOpenCart}
                    className="mt-5 w-full py-2.5 px-4 text-sm font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    {shopSettings.quickOrderButtonLabel}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
