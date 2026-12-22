import { useState } from 'react';
import {
  ChevronDown,
  LogOut,
  Menu,
  PlusSquare,
  ShoppingBag,
  Store,
  X,
} from 'lucide-react';
import { APP_BUILD_TIME } from '../utils/buildInfo';
import type {
  AdminTab,
  AdminUser,
  CategoryId,
  ShopSettings,
} from '../types/shop';
import { getAdminNavGroups, getQuickAdminNavItems } from '../utils/adminLogic';
import { formatVnNumber, formatVnd } from '../utils/shopLogic';
import { DEFAULT_SHOP_SETTINGS } from '../utils/shopSettings';

interface HeaderProps {
  categories: string[];
  cartCount: number;
  cartSubtotal: number;
  isAuthenticated?: boolean;
  adminUser?: AdminUser | null;
  currentPage?: 'shop' | 'admin';
  activeAdminTab?: AdminTab;
  shopSettings?: ShopSettings;
  onOpenCart: () => void;
  onSelectNavCategory: (category: CategoryId) => void;
  onNavigateShop: () => void;
  onOpenAdminPortal?: () => void;
  onSelectAdminTab?: (tab: AdminTab) => void;
  onOpenPos?: () => void;
  onSignOut?: () => void;
}

function getRoleDisplayLabel(role: AdminUser['role']): string {
  if (role === 'admin') return 'Quản trị (Admin)';
  if (role === 'manager') return 'Quản lý (Manager)';
  return 'Nhân viên (Staff)';
}

export function Header({
  categories,
  cartCount,
  cartSubtotal,
  isAuthenticated = false,
  adminUser = null,
  currentPage = 'shop',
  activeAdminTab = 'overview',
  shopSettings = DEFAULT_SHOP_SETTINGS,
  onOpenCart,
  onSelectNavCategory,
  onNavigateShop,
  onOpenAdminPortal,
  onSelectAdminTab,
  onOpenPos,
  onSignOut,
}: HeaderProps) {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [openAdminGroup, setOpenAdminGroup] = useState<string | null>(null);

  const adminNavGroups =
    isAuthenticated && adminUser ? getAdminNavGroups(adminUser.role) : [];
  const quickAdminItems =
    isAuthenticated && adminUser ? getQuickAdminNavItems(adminUser.role) : [];

  const handleMenuItemClick = (category: string) => {
    onSelectNavCategory(category);
    setIsMobileMenuOpen(false);
  };

  const handleAdminNavClick = (tab: AdminTab) => {
    setIsMobileMenuOpen(false);
    setOpenAdminGroup(null);
    if (onSelectAdminTab) {
      onSelectAdminTab(tab);
    } else {
      onOpenAdminPortal?.();
    }
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-4 md:gap-6">
        <a
          href="#hero"
          onClick={(e) => {
            e.preventDefault();
            setIsMobileMenuOpen(false);
            onNavigateShop();
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700 rounded-sm"
        >
          {shopSettings.shopName || DEFAULT_SHOP_SETTINGS.shopName}
        </a>

        {isAuthenticated && adminUser ? (
          <nav
            aria-label="Nhóm chức năng quản lý"
            className="hidden md:flex items-center gap-2 lg:gap-3 text-xs lg:text-sm font-medium text-slate-700"
          >
            {adminNavGroups.map((group) => {
              const isGroupActive = group.items.some(
                (item) => currentPage === 'admin' && activeAdminTab === item.id,
              );
              const isOpen = openAdminGroup === group.id;
              return (
                <div
                  key={group.id}
                  className="relative"
                  onMouseEnter={() => setOpenAdminGroup(group.id)}
                  onMouseLeave={() => setOpenAdminGroup(null)}
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() =>
                      setOpenAdminGroup(isOpen ? null : group.id)
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg transition-colors cursor-pointer select-none ${
                      isGroupActive
                        ? 'text-blue-700 bg-blue-50/80 font-semibold'
                        : 'text-slate-700 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <span>{group.label}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {isOpen && (
                    <div className="absolute left-0 mt-1 w-52 bg-white border border-slate-200 rounded-xl shadow-xl py-2 z-50 space-y-0.5">
                      {group.items.map((item) => {
                        const isActive =
                          currentPage === 'admin' && activeAdminTab === item.id;
                        return (
                          <a
                            key={item.id}
                            href={item.hash}
                            aria-current={isActive ? 'page' : undefined}
                            onClick={(e) => {
                              e.preventDefault();
                              handleAdminNavClick(item.id);
                            }}
                            className={`flex items-center justify-between px-3.5 py-2 text-xs sm:text-sm transition-colors ${
                              isActive
                                ? 'bg-blue-50 text-blue-700 font-semibold'
                                : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-medium'
                            }`}
                          >
                            <span>{item.label}</span>
                            {isActive && (
                              <span className="text-[11px] text-blue-700">
                                Đang mở
                              </span>
                            )}
                          </a>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        ) : (
          <nav
            aria-label="Điều hướng chính"
            className="hidden md:flex items-center gap-5 lg:gap-6 text-sm font-medium text-slate-600 overflow-x-auto no-scrollbar"
          >
            {categories.map((categoryName) => (
              <a
                key={categoryName}
                href="#catalog"
                onClick={(e) => {
                  e.preventDefault();
                  handleMenuItemClick(categoryName);
                }}
                className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700 rounded-sm"
              >
                {categoryName}
              </a>
            ))}
          </nav>
        )}

        <div className="flex items-center gap-2.5 shrink-0">
          {isAuthenticated && adminUser ? (
            <>
              {currentPage === 'admin' ? (
                <button
                  type="button"
                  onClick={onNavigateShop}
                  className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Store className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Cửa hàng</span>
                </button>
              ) : (
                onOpenAdminPortal && (
                  <a
                    href="#/admin"
                    onClick={(e) => {
                      e.preventDefault();
                      onOpenAdminPortal();
                    }}
                    className="hidden md:inline-flex items-center px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Trang quản lý
                  </a>
                )
              )}

              <button
                type="button"
                onClick={() => (onOpenPos ? onOpenPos() : onOpenAdminPortal?.())}
                aria-label="Mở giao diện Bán hàng nhiều đơn"
                className="hidden md:inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 active:scale-[0.99] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 cursor-pointer"
              >
                <PlusSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Bán hàng</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onOpenCart}
              aria-label={`Mở giỏ hàng, hiện có ${formatVnNumber(cartCount, { maximumFractionDigits: 0 })} sản phẩm`}
              className="hidden md:inline-flex items-center gap-2.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 active:scale-[0.99] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 cursor-pointer"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">
                {cartCount > 0
                  ? `Giỏ hàng (${formatVnNumber(cartCount, { maximumFractionDigits: 0 })}) · ${formatVnd(cartSubtotal)}`
                  : 'Giỏ hàng (0)'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsMobileMenuOpen((prev) => !prev)}
            aria-expanded={isMobileMenuOpen}
            aria-controls="mobile-nav-menu"
            aria-label={isMobileMenuOpen ? 'Đóng menu' : 'Mở menu'}
            className="md:hidden inline-flex items-center justify-center gap-1.5 min-w-[44px] h-11 px-3 text-sm font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            {isMobileMenuOpen ? (
              <X className="w-5 h-5 shrink-0" aria-hidden="true" />
            ) : (
              <Menu className="w-5 h-5 shrink-0" aria-hidden="true" />
            )}
            <span>Menu</span>
          </button>
        </div>
      </div>

      {isMobileMenuOpen && (
        <nav
          id="mobile-nav-menu"
          aria-label={
            isAuthenticated && adminUser
              ? 'Menu chức năng quản lý trên điện thoại'
              : 'Menu danh mục trên điện thoại'
          }
          className="md:hidden border-t border-slate-200 bg-white px-4 py-3 shadow-lg max-h-[calc(100vh-3.5rem)] overflow-y-auto"
        >
          {isAuthenticated && adminUser ? (
            <div className="space-y-3">
              <div className="pb-2.5 border-b border-slate-200 flex items-center justify-between gap-2 text-xs text-slate-600">
                <span className="font-medium text-slate-900 truncate">
                  {adminUser.email}
                </span>
                <span className="shrink-0 font-semibold text-blue-700">
                  {getRoleDisplayLabel(adminUser.role)}
                </span>
              </div>

              {onOpenPos && (
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    onOpenPos();
                  }}
                  className="w-full flex items-center justify-between min-h-[44px] px-3.5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <PlusSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Bán hàng (nhiều tab)</span>
                  </span>
                  <span className="text-xs text-blue-100">Mở POS</span>
                </button>
              )}

              <div className="space-y-4">
                {adminNavGroups.map((group) => (
                  <div key={group.id} className="space-y-1">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-400 px-1">
                      {group.label}
                    </p>
                    <ul className="divide-y divide-slate-100 bg-slate-50/60 rounded-xl p-1.5 border border-slate-200">
                      {group.items.map((item) => {
                        const isActive =
                          currentPage === 'admin' && activeAdminTab === item.id;
                        return (
                          <li key={item.id}>
                            <a
                              href={item.hash}
                              aria-current={isActive ? 'page' : undefined}
                              onClick={(e) => {
                                e.preventDefault();
                                handleAdminNavClick(item.id);
                              }}
                              className={`flex items-center justify-between min-h-[42px] py-2 px-2.5 text-sm rounded-lg transition-colors ${
                                isActive
                                  ? 'font-bold text-blue-700 bg-white shadow-xs'
                                  : 'font-medium text-slate-800 hover:text-blue-700 hover:bg-white/60'
                              }`}
                            >
                              <span>{item.label}</span>
                              <span
                                className={`text-xs ${
                                  isActive
                                    ? 'text-blue-700 font-semibold'
                                    : 'text-slate-400'
                                }`}
                              >
                                {isActive ? 'Đang mở' : 'Mở'}
                              </span>
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>

              <div className="pt-2.5 border-t border-slate-200 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    onNavigateShop();
                  }}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg cursor-pointer"
                >
                  <Store className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Trang cửa hàng</span>
                </button>

                {onSignOut && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      onSignOut();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Đăng xuất</span>
                  </button>
                )}
              </div>
              {onSignOut && (
                <p className="text-[11px] font-mono text-slate-400 text-right tabular-nums select-none">
                  {APP_BUILD_TIME}
                </p>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {categories.map((categoryName) => (
                <li key={categoryName}>
                  <a
                    href="#catalog"
                    onClick={(e) => {
                      e.preventDefault();
                      handleMenuItemClick(categoryName);
                    }}
                    className="flex items-center justify-between min-h-[44px] py-2.5 text-sm font-medium text-slate-800 hover:text-blue-700 active:bg-slate-50 rounded-md transition-colors"
                  >
                    <span>{categoryName}</span>
                    <span className="text-xs text-slate-400">Chọn</span>
                  </a>
                </li>
              ))}
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    onOpenCart();
                  }}
                  className="w-full flex items-center justify-between min-h-[44px] py-2.5 text-sm font-semibold text-blue-700 hover:text-blue-800 rounded-md transition-colors cursor-pointer"
                >
                  <span>Giỏ hàng ({formatVnNumber(cartCount, { maximumFractionDigits: 0 })})</span>
                  <span className="text-xs font-mono tabular-nums text-blue-600">
                    {formatVnd(cartSubtotal)}
                  </span>
                </button>
              </li>
            </ul>
          )}
        </nav>
      )}
    </header>
  );
}
