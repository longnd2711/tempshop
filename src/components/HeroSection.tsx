import { ArrowRight } from 'lucide-react';
import { HERO_IMAGE } from '../data/catalog';
import type { ShopSettings } from '../types/shop';
import { DEFAULT_SHOP_SETTINGS } from '../utils/shopSettings';
import { SafeImage } from './SafeImage';

interface HeroSectionProps {
  onExploreCatalog: () => void;
  shopSettings?: ShopSettings;
}

export function HeroSection({
  onExploreCatalog,
  shopSettings = DEFAULT_SHOP_SETTINGS,
}: HeroSectionProps) {
  if (!shopSettings.showHero) return null;

  return (
    <section id="hero" className="hidden md:block bg-white border-b border-slate-200">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-6 pb-8 sm:pt-10 sm:pb-10 lg:pt-14 lg:pb-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 lg:gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between py-1">
            <div>
              {shopSettings.heroBadge && (
                <p className="text-xs font-medium tracking-wide text-slate-500 mb-2.5 sm:mb-3">
                  {shopSettings.heroBadge}
                </p>
              )}
              <h1 className="font-display text-2xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-slate-900 leading-[1.18] [text-wrap:balance]">
                {shopSettings.heroTitle}
              </h1>
              {shopSettings.heroDescription && (
                <p className="mt-3 sm:mt-4 text-sm sm:text-base text-slate-600 leading-relaxed max-w-[54ch]">
                  {shopSettings.heroDescription}
                </p>
              )}
            </div>

            <div className="mt-6 sm:mt-8 flex flex-wrap items-center gap-3 sm:gap-4">
              <button
                type="button"
                onClick={onExploreCatalog}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 cursor-pointer"
              >
                <span>{shopSettings.heroCtaLabel || 'Chọn sản phẩm ngay'}</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-full min-h-[210px] sm:min-h-[300px] lg:min-h-[340px] rounded-xl overflow-hidden bg-slate-100 border border-slate-200">
              <SafeImage
                src={shopSettings.heroImageUrl || HERO_IMAGE}
                alt={`Bàn trưng bày văn phòng phẩm tại ${shopSettings.shopName}`}
                fallbackLabel={shopSettings.shopName}
                className="w-full h-full lg:h-full object-cover object-center"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
