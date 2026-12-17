import { useEffect, useMemo, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { CartItem, Product } from '../types/shop';
import {
  clampCartQuantity,
  formatCleanStockCount,
  formatStockAndOrderedDisplay,
  formatVnNumber,
  formatVnd,
  getEffectiveSellingPackOptions,
  MAX_ORDER_QUANTITY,
  resolveSellingPackOption,
  sanitizeIntegerVndInput,
  type EffectiveSellingPackOption,
} from '../utils/shopLogic';
import { SafeImage } from './SafeImage';

interface ProductCardProps {
  product: Product;
  cartItems: CartItem[];
  onQuickAdd: (product: Product, packOption?: EffectiveSellingPackOption) => void;
  onUpdateQuantity: (
    productId: string,
    variant: string,
    delta: number,
    unit?: string,
  ) => void;
  onSetQuantity?: (
    productId: string,
    variant: string,
    quantity: number,
    unit?: string,
  ) => void;
  onOpenDetail: (product: Product) => void;
}

export function ProductCard({
  product,
  cartItems,
  onQuickAdd,
  onUpdateQuantity,
  onSetQuantity,
  onOpenDetail,
}: ProductCardProps) {
  const defaultVariant = product.variants[0] ?? 'Tiêu chuẩn';
  const packOptions = useMemo(
    () => getEffectiveSellingPackOptions(product),
    [product],
  );
  const [selectedUnitLabel, setSelectedUnitLabel] = useState(
    () => packOptions[0]?.label ?? product.unit,
  );

  useEffect(() => {
    if (
      !packOptions.some(
        (opt) =>
          opt.label.trim().toLowerCase() ===
          selectedUnitLabel.trim().toLowerCase(),
      )
    ) {
      setSelectedUnitLabel(packOptions[0]?.label ?? product.unit);
    }
  }, [packOptions, product.unit, selectedUnitLabel]);

  const activePack = useMemo(
    () => resolveSellingPackOption(product, selectedUnitLabel),
    [product, selectedUnitLabel],
  );

  const cartQuantity = useMemo(() => {
    const targetUnit = activePack.label.trim().toLowerCase();
    const found = cartItems.find(
      (item) =>
        item.productId === product.id &&
        item.variant === defaultVariant &&
        item.unit.trim().toLowerCase() === targetUnit,
    );
    return found ? found.quantity : 0;
  }, [activePack.label, cartItems, defaultVariant, product.id]);

  const [qtyInput, setQtyInput] = useState(String(cartQuantity));

  useEffect(() => {
    setQtyInput(String(cartQuantity));
  }, [cartQuantity]);

  const commitTypedQuantity = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setQtyInput(String(cartQuantity));
      return;
    }
    const clamped = clampCartQuantity(trimmed, MAX_ORDER_QUANTITY);
    if (onSetQuantity) {
      onSetQuantity(product.id, defaultVariant, clamped, activePack.label);
    } else {
      onUpdateQuantity(
        product.id,
        defaultVariant,
        clamped - cartQuantity,
        activePack.label,
      );
    }
    setQtyInput(String(clamped));
  };

  return (
    <article className="group flex flex-col bg-white border border-slate-200 rounded-xl overflow-hidden transition-all duration-150 hover:-translate-y-0.5 hover:shadow-sm">
      <button
        type="button"
        onClick={() => onOpenDetail(product)}
        aria-label={`Xem chi tiết ${product.name}`}
        className="block w-full text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-700 cursor-pointer"
      >
        <div className="h-28 sm:h-36 lg:h-28 xl:h-32 w-full bg-slate-100 overflow-hidden border-b border-slate-100">
          <SafeImage
            src={product.image}
            alt={product.name}
            fallbackLabel={product.name}
            className={`w-full h-full object-cover object-center transition-transform duration-200 group-hover:scale-[1.03] ${product.imageFocusClass ?? ''}`}
          />
        </div>
      </button>

      <div className="flex flex-col flex-1 p-2.5 sm:p-3">
        <div className="text-[11px] text-slate-500 truncate">
          <span>{product.categoryLabel || product.category}</span>
          <span aria-hidden="true"> · </span>
          <span className="font-mono">{product.sku}</span>
        </div>

        <button
          type="button"
          onClick={() => onOpenDetail(product)}
          aria-label={`Mở thông tin ${product.name}`}
          className="mt-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 rounded-sm cursor-pointer"
        >
          <h3 className="font-display text-[13px] sm:text-sm font-semibold text-slate-900 leading-snug line-clamp-2 min-h-[2.4em] group-hover:text-blue-700 transition-colors">
            {product.name}
          </h3>
        </button>

        <p className="mt-1 text-[11px] text-slate-500 truncate">
          {product.brand
            ? `Hãng: ${product.brand}${
                product.variants.length > 1
                  ? ` · ${product.variants.length} phân loại`
                  : ''
              }`
            : `Phân loại: ${defaultVariant}${
                product.variants.length > 1
                  ? ` (+${product.variants.length - 1})`
                  : ''
              }`}
        </p>

        <div className="mt-auto pt-2.5 flex flex-col gap-2 border-t border-slate-100">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-sm sm:text-[15px] font-bold text-slate-900 tabular-nums leading-tight">
              {formatVnd(activePack.sellingPrice)}
              {(packOptions.length > 1 || activePack.factor !== 1) && (
                <span className="text-[11px] font-normal text-slate-500">
                  /{activePack.label}
                </span>
              )}
            </p>
            {(product.featuredTag ||
              product.isFeatured ||
              product.categoryIsFeatured) && (
              <span className="text-[11px] text-blue-700 font-medium whitespace-nowrap shrink-0 truncate max-w-[45%]">
                {product.featuredTag || 'Thường bán'}
              </span>
            )}
          </div>

          <p className="text-[11px] text-slate-500 tabular-nums leading-snug -mt-1">
            {packOptions.length > 1
              ? `Còn: ${formatCleanStockCount(product.stock)} ${product.baseUnit || product.unit}; Khách đặt: ${formatCleanStockCount(product.orderedQuantity)}`
              : formatStockAndOrderedDisplay(
                  product.stock,
                  product.baseUnit || product.unit,
                  product.orderedQuantity,
                )}
          </p>

          {packOptions.length > 1 && (
            <select
              aria-label={`Chọn quy cách ${product.name}`}
              value={activePack.label}
              onChange={(e) => setSelectedUnitLabel(e.target.value)}
              className="w-full min-h-[34px] px-1.5 py-1 text-[11px] font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-2 focus:outline-blue-700 cursor-pointer"
            >
              {packOptions.map((opt) => (
                <option key={opt.label} value={opt.label}>
                  {opt.label}
                  {opt.factor !== 1
                    ? ` (x${formatVnNumber(opt.factor, { maximumFractionDigits: 2 })})`
                    : ''}
                  {` · ${formatVnd(opt.sellingPrice)}`}
                </option>
              ))}
            </select>
          )}

          {cartQuantity > 0 ? (
            <div
              className="w-full flex items-center justify-between border border-blue-200 bg-blue-50/70 rounded-lg h-10 sm:h-9"
              aria-label={`Số lượng trong giỏ của ${product.name}`}
            >
              <button
                type="button"
                onClick={() =>
                  onUpdateQuantity(
                    product.id,
                    defaultVariant,
                    -1,
                    activePack.label,
                  )
                }
                aria-label={`Giảm số lượng ${product.name}`}
                className="w-9 h-full inline-flex items-center justify-center text-blue-800 hover:bg-blue-100 rounded-l-lg transition-colors focus-visible:outline-2 focus-visible:outline-blue-700 cursor-pointer shrink-0"
              >
                <Minus className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <input
                type="text"
                inputMode="numeric"
                value={qtyInput}
                onChange={(e) => {
                  const val = sanitizeIntegerVndInput(e.target.value);
                  setQtyInput(val);
                  const parsed = Number(val);
                  if (
                    val.trim() !== '' &&
                    Number.isFinite(parsed) &&
                    parsed > 0 &&
                    parsed <= MAX_ORDER_QUANTITY
                  ) {
                    const rounded = Math.round(parsed);
                    if (onSetQuantity) {
                      onSetQuantity(
                        product.id,
                        defaultVariant,
                        rounded,
                        activePack.label,
                      );
                    } else {
                      onUpdateQuantity(
                        product.id,
                        defaultVariant,
                        rounded - cartQuantity,
                        activePack.label,
                      );
                    }
                  }
                }}
                onBlur={() => commitTypedQuantity(qtyInput)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                aria-label={`Nhập số lượng ${product.name}`}
                className="flex-1 min-w-0 h-full bg-transparent text-center text-sm font-semibold text-blue-900 tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <button
                type="button"
                disabled={cartQuantity >= MAX_ORDER_QUANTITY}
                onClick={() =>
                  onUpdateQuantity(
                    product.id,
                    defaultVariant,
                    1,
                    activePack.label,
                  )
                }
                aria-label={`Tăng số lượng ${product.name}`}
                className="w-9 h-full inline-flex items-center justify-center text-blue-800 hover:bg-blue-100 disabled:opacity-40 disabled:cursor-not-allowed rounded-r-lg transition-colors focus-visible:outline-2 focus-visible:outline-blue-700 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onQuickAdd(product, activePack)}
              aria-label={`Thêm ${product.name} vào giỏ hàng`}
              className="w-full inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Thêm nhanh</span>
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
