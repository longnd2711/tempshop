import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  CartItem,
  CategoryId,
  CategoryNode,
  Product,
  SortOption,
} from '../types/shop';
import {
  buildCategorySidebarTree,
  FEATURED_CATEGORY_FILTER,
  filterAndSortProducts,
  formatVnNumber,
  normalizeCategoryKey,
} from '../utils/shopLogic';
import { ProductCard } from './ProductCard';

const PAGE_SIZE = 30;

interface CatalogSectionProps {
  products: Product[];
  allProducts?: Product[];
  allProductsCount: number;
  categories: string[];
  categoryTree?: CategoryNode[];
  selectedCategory: CategoryId;
  onSelectCategory: (category: CategoryId) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  sortBy: SortOption;
  onSortChange: (value: SortOption) => void;
  cartItems: CartItem[];
  onQuickAdd: (product: Product) => void;
  onUpdateQuantity: (productId: string, variant: string, delta: number) => void;
  onSetQuantity?: (productId: string, variant: string, quantity: number) => void;
  onOpenDetail: (product: Product) => void;
  onResetFilters: () => void;
  isLoadingCatalog?: boolean;
  catalogNotice?: string;
}

export function CatalogSection({
  products,
  allProducts,
  allProductsCount,
  categories,
  categoryTree = [],
  selectedCategory,
  onSelectCategory,
  searchQuery,
  onSearchChange,
  sortBy,
  onSortChange,
  cartItems,
  onQuickAdd,
  onUpdateQuantity,
  onSetQuantity,
  onOpenDetail,
  onResetFilters,
  isLoadingCatalog = false,
  catalogNotice,
}: CatalogSectionProps) {
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [isDesktopFilterOpen, setIsDesktopFilterOpen] = useState(true);
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>(
    {},
  );

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [selectedCategory, searchQuery, sortBy]);

  useEffect(() => {
    if (!isMobileFilterOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsMobileFilterOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMobileFilterOpen]);

  const baseProductsForCounts = useMemo(() => {
    const source = allProducts && allProducts.length > 0 ? allProducts : products;
    if (!searchQuery.trim()) return source;
    return filterAndSortProducts(source, {
      category: 'all',
      query: searchQuery,
      sortBy,
      inStockOnly: false,
      categoryTree,
    });
  }, [allProducts, products, searchQuery, sortBy, categoryTree]);

  const sidebarGroups = useMemo(
    () =>
      buildCategorySidebarTree(baseProductsForCounts, categories, categoryTree),
    [baseProductsForCounts, categories, categoryTree],
  );

  const selectedNode = useMemo(
    () =>
      categoryTree.find(
        (c) =>
          normalizeCategoryKey(c.name) === normalizeCategoryKey(selectedCategory) ||
          c.id === selectedCategory,
      ),
    [categoryTree, selectedCategory],
  );

  const activeParentId = selectedNode?.parentId ?? selectedNode?.id ?? null;

  useEffect(() => {
    if (!activeParentId) return;
    setExpandedParents((prev) =>
      prev[activeParentId] ? prev : { ...prev, [activeParentId]: true },
    );
  }, [activeParentId]);

  const featuredCategories = useMemo(
    () =>
      categoryTree
        .filter((c) => c.isActive && c.isFeatured)
        .sort(
          (a, b) =>
            a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'),
        ),
    [categoryTree],
  );

  const visibleProducts = products.slice(0, visibleCount);
  const remainingCount = Math.max(0, products.length - visibleProducts.length);

  const getDefaultCartQty = (product: Product) => {
    const defaultVariant = product.variants[0] ?? 'Tiêu chuẩn';
    const found = cartItems.find(
      (item) => item.productId === product.id && item.variant === defaultVariant,
    );
    return found ? found.quantity : 0;
  };

  const isCategorySelected = (nameOrId: string) =>
    normalizeCategoryKey(selectedCategory) === normalizeCategoryKey(nameOrId);

  const toggleParentExpand = (parentId: string) => {
    setExpandedParents((prev) => ({
      ...prev,
      [parentId]: !prev[parentId],
    }));
  };

  const handleSelectSidebarCategory = (
    categoryName: CategoryId,
    isMobileDrawer: boolean,
    hasChildren: boolean,
    parentId?: string,
  ) => {
    onSelectCategory(categoryName);
    if (hasChildren && parentId) {
      setExpandedParents((prev) => ({ ...prev, [parentId]: true }));
    }
    if (isMobileDrawer && !hasChildren) {
      setIsMobileFilterOpen(false);
    }
  };

  const renderCategoryTreeList = (isMobileDrawer: boolean) => (
    <nav aria-label="Bộ lọc theo nhóm sản phẩm" className="space-y-1">
      <div className="flex items-center gap-1">
        <span className="w-7 shrink-0" aria-hidden="true" />
        <button
          type="button"
          onClick={() => {
            onSelectCategory('all');
            if (isMobileDrawer) setIsMobileFilterOpen(false);
          }}
          className={`flex-1 min-w-0 flex items-center justify-between gap-2 min-h-[40px] lg:min-h-[36px] px-2.5 py-1.5 text-sm rounded-lg transition-colors text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700 ${
            selectedCategory === 'all'
              ? 'bg-blue-50 text-blue-700 font-semibold'
              : 'text-slate-700 hover:bg-slate-100 font-medium'
          }`}
        >
          <span className="truncate">Tất cả sản phẩm</span>
          <span className="text-xs text-slate-400 tabular-nums shrink-0">
            {formatVnNumber(baseProductsForCounts.length, { maximumFractionDigits: 0 })}
          </span>
        </button>
      </div>

      {sidebarGroups.map((group) => {
        const hasChildren = group.children.length > 0;
        const isGroupActive = isCategorySelected(group.name);
        const isExpanded =
          Boolean(expandedParents[group.id]) ||
          isGroupActive ||
          group.children.some((child) => isCategorySelected(child.name));

        return (
          <div key={group.id} className="space-y-0.5">
            <div className="flex items-center gap-1">
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() => toggleParentExpand(group.id)}
                  aria-expanded={isExpanded}
                  aria-label={`${isExpanded ? 'Thu gọn' : 'Mở rộng'} nhóm ${group.name}`}
                  className="w-7 h-9 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-md shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              ) : (
                <span className="w-7 shrink-0" aria-hidden="true" />
              )}

              <button
                type="button"
                onClick={() =>
                  handleSelectSidebarCategory(
                    group.name,
                    isMobileDrawer,
                    hasChildren,
                    group.id,
                  )
                }
                className={`flex-1 min-w-0 flex items-center justify-between gap-2 min-h-[40px] lg:min-h-[36px] px-2.5 py-1.5 text-sm rounded-lg transition-colors text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700 ${
                  isGroupActive
                    ? 'bg-blue-50 text-blue-700 font-semibold'
                    : 'text-slate-700 hover:bg-slate-100 font-medium'
                }`}
              >
                <span className="truncate">{group.name}</span>
                <span className="text-xs text-slate-400 tabular-nums shrink-0">
                  {formatVnNumber(group.count, { maximumFractionDigits: 0 })}
                </span>
              </button>
            </div>

            {hasChildren && isExpanded && (
              <ul className="pl-7 space-y-0.5">
                {group.children.map((child) => {
                  const childActive = isCategorySelected(child.name);
                  return (
                    <li key={child.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectCategory(child.name);
                          if (isMobileDrawer) setIsMobileFilterOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 min-h-[38px] lg:min-h-[32px] px-2.5 py-1 text-xs sm:text-[13px] rounded-md transition-colors text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700 ${
                          childActive
                            ? 'bg-blue-50 text-blue-700 font-semibold'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <span className="truncate">{child.name}</span>
                        <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                          {formatVnNumber(child.count, { maximumFractionDigits: 0 })}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );

  const hasActiveFilter = selectedCategory !== 'all' || searchQuery.trim() !== '';

  return (
    <section id="catalog" className="scroll-mt-16 md:scroll-mt-20 py-6 sm:py-10 lg:py-12">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 sm:pb-5 border-b border-slate-200">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Tìm kiếm hàng hóa
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Hiển thị{' '}
              <span className="font-medium text-slate-900 tabular-nums">
                {formatVnNumber(visibleProducts.length, { maximumFractionDigits: 0 })}
              </span>{' '}
              {products.length !== visibleProducts.length && (
                <>
                  /{' '}
                  <span className="tabular-nums">
                    {formatVnNumber(products.length, { maximumFractionDigits: 0 })}
                  </span>{' '}
                </>
              )}
              mặt hàng phù hợp trong tổng số{' '}
              <span className="tabular-nums">
                {formatVnNumber(allProductsCount, { maximumFractionDigits: 0 })}
              </span>{' '}
              sản phẩm.
            </p>
          </div>

          <div className="flex items-center justify-between sm:justify-start gap-2">
            <label htmlFor="catalog-sort" className="text-sm text-slate-500 whitespace-nowrap">
              Sắp xếp:
            </label>
            <select
              id="catalog-sort"
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as SortOption)}
              className="min-h-[44px] sm:min-h-[38px] flex-1 sm:flex-none px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-2 focus:outline-blue-700 cursor-pointer"
            >
              <option value="popular">Phổ biến &amp; thường bán</option>
              <option value="newest">Cập nhật gần nhất</option>
              <option value="name-asc">Theo tên (A–Z)</option>
              <option value="price-asc">Giá thấp đến cao</option>
              <option value="price-desc">Giá cao đến thấp</option>
            </select>
          </div>
        </div>

        {catalogNotice && (
          <div
            role="status"
            className="mt-4 px-4 py-3 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg"
          >
            {catalogNotice}
          </div>
        )}

        <div className="mt-4 sm:mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Nút ẩn/hiện bộ lọc trên màn hình lớn (desktop) */}
            <button
              type="button"
              onClick={() => setIsDesktopFilterOpen((prev) => !prev)}
              aria-expanded={isDesktopFilterOpen}
              aria-controls="desktop-category-filter-panel"
              className="hidden lg:inline-flex items-center gap-2 min-h-[38px] px-3.5 py-2 text-sm font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700"
            >
              {isDesktopFilterOpen ? (
                <PanelLeftClose className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
              ) : (
                <PanelLeftOpen className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
              )}
              <span>{isDesktopFilterOpen ? 'Ẩn bộ lọc' : 'Hiện bộ lọc'}</span>
            </button>

            {/* Nút ẩn/hiện bộ lọc trên màn hình hẹp (iPad, điện thoại) */}
            <button
              type="button"
              onClick={() => setIsMobileFilterOpen((prev) => !prev)}
              aria-expanded={isMobileFilterOpen}
              aria-controls="mobile-category-filter-drawer"
              className="lg:hidden inline-flex items-center gap-2 min-h-[44px] px-3.5 py-2 text-sm font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700"
            >
              <SlidersHorizontal className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
              <span>{isMobileFilterOpen ? 'Ẩn bộ lọc' : 'Hiện bộ lọc'}</span>
            </button>

            {hasActiveFilter && (
              <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-600">
                {selectedCategory !== 'all' && (
                  <span>
                    Nhóm:{' '}
                    <strong className="font-semibold text-slate-900">
                      {selectedCategory === FEATURED_CATEGORY_FILTER
                        ? 'Hàng thường bán'
                        : selectedCategory}
                    </strong>
                  </span>
                )}
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 text-xs font-medium text-blue-700 hover:text-blue-800 hover:bg-blue-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Xóa lọc</span>
                </button>
              </div>
            )}
          </div>

          <div className="relative w-full sm:w-80">
            <label htmlFor="catalog-search" className="sr-only">
              Tìm kiếm sản phẩm theo tên, hãng hoặc mã SKU
            </label>
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="catalog-search"
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Tìm tên hàng, hãng, mã SKU..."
              className="w-full min-h-[44px] sm:min-h-[40px] pl-10 pr-10 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-blue-700"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Xóa từ khóa tìm kiếm"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 rounded cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 flex items-start gap-6">
          {isDesktopFilterOpen && (
            <aside
              id="desktop-category-filter-panel"
              aria-label="Thanh lọc nhóm sản phẩm bên trái"
              className="hidden lg:block w-60 xl:w-64 shrink-0 sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto bg-white border border-slate-200 rounded-xl p-3.5"
            >
              <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-100">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Nhóm sản phẩm
                </h3>
                {selectedCategory !== 'all' && (
                  <button
                    type="button"
                    onClick={() => onSelectCategory('all')}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                  >
                    Tất cả
                  </button>
                )}
              </div>
              {renderCategoryTreeList(false)}
            </aside>
          )}

          <div className="flex-1 min-w-0">
            <div
              data-testid="catalog-quick-filters"
              aria-label="Lọc nhanh nhóm nổi bật"
              className="mb-3 flex flex-wrap items-center gap-1.5"
            >
              <button
                type="button"
                onClick={() => onSelectCategory('all')}
                className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                  selectedCategory === 'all'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                Tất cả
              </button>
              <button
                type="button"
                onClick={() => onSelectCategory(FEATURED_CATEGORY_FILTER)}
                className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                  selectedCategory === FEATURED_CATEGORY_FILTER
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white text-blue-700 border-blue-200 hover:bg-blue-50'
                }`}
              >
                Hàng thường bán
              </button>
              {featuredCategories.map((cat) => {
                const isCatActive = isCategorySelected(cat.name);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => onSelectCategory(cat.name)}
                    className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                      isCatActive
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {cat.name}
                  </button>
                );
              })}
            </div>

            {isLoadingCatalog ? (
              <div
                className={`grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:gap-4 ${
                  isDesktopFilterOpen
                    ? 'lg:grid-cols-4 xl:grid-cols-5'
                    : 'lg:grid-cols-5 xl:grid-cols-6'
                }`}
              >
                {Array.from({ length: 10 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse"
                  />
                ))}
              </div>
            ) : products.length === 0 ? (
              <div className="py-12 px-6 text-center bg-white border border-slate-200 rounded-xl">
                <p className="font-display text-lg font-semibold text-slate-900">
                  Không tìm thấy mặt hàng phù hợp
                </p>
                <p className="mt-1.5 text-sm text-slate-600">
                  Thử đổi từ khóa ngắn hơn (ví dụ: bút, vở, sữa) hoặc chuyển về tất cả danh mục.
                </p>
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="mt-5 min-h-[44px] px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                >
                  Xem lại toàn bộ sản phẩm
                </button>
              </div>
            ) : (
              <>
                <div
                  data-testid="product-grid"
                  className={`grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:gap-4 ${
                    isDesktopFilterOpen
                      ? 'lg:grid-cols-4 xl:grid-cols-5'
                      : 'lg:grid-cols-5 xl:grid-cols-6'
                  }`}
                >
                  {visibleProducts.map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      cartQuantity={getDefaultCartQty(product)}
                      onQuickAdd={onQuickAdd}
                      onUpdateQuantity={onUpdateQuantity}
                      onSetQuantity={onSetQuantity}
                      onOpenDetail={onOpenDetail}
                    />
                  ))}
                </div>

                {remainingCount > 0 && (
                  <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 text-sm font-semibold text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-lg transition-colors cursor-pointer"
                    >
                      <span>
                        Xem thêm {formatVnNumber(Math.min(PAGE_SIZE, remainingCount), { maximumFractionDigits: 0 })} sản phẩm (còn {formatVnNumber(remainingCount, { maximumFractionDigits: 0 })})
                      </span>
                      <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibleCount(products.length)}
                      className="inline-flex items-center justify-center min-h-[44px] px-4 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors cursor-pointer"
                    >
                      Hiển thị tất cả
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {isMobileFilterOpen && (
        <div
          id="mobile-category-filter-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Bộ lọc nhóm sản phẩm"
          className="lg:hidden fixed inset-0 z-50 flex"
        >
          <div
            onClick={() => setIsMobileFilterOpen(false)}
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            aria-hidden="true"
          />

          <div className="relative z-10 w-[290px] max-w-[85vw] h-full bg-white shadow-2xl border-r border-slate-200 flex flex-col">
            <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
                <h3 className="font-display text-base font-bold text-slate-900">
                  Nhóm sản phẩm
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileFilterOpen(false)}
                aria-label="Ẩn bộ lọc nhóm sản phẩm"
                className="w-10 h-10 inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5">
              {renderCategoryTreeList(true)}
            </div>

            <div className="p-3.5 border-t border-slate-200 bg-slate-50 flex items-center gap-2">
              {selectedCategory !== 'all' && (
                <button
                  type="button"
                  onClick={() => onSelectCategory('all')}
                  className="min-h-[44px] px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Xóa lọc
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsMobileFilterOpen(false)}
                className="flex-1 min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                Xem {formatVnNumber(products.length, { maximumFractionDigits: 0 })} sản phẩm
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
