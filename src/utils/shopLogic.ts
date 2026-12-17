import type {
  CartItem,
  CategoryId,
  CategoryNode,
  CheckoutErrors,
  CheckoutFormData,
  DeliveryMethod,
  OrderRecord,
  Product,
  PurchasePackOption,
  SortOption,
} from '../types/shop';

export const FREE_SHIP_THRESHOLD = 150000;
export const STANDARD_SHIPPING_FEE = 15000;
export const MAX_ORDER_QUANTITY = 999;

export function clampOrderQuantity(
  rawValue: unknown,
  max: number = MAX_ORDER_QUANTITY,
): number {
  const num = Number(rawValue);
  if (!Number.isFinite(num) || num <= 0) return 1;
  return Math.min(max, Math.max(1, Math.round(num)));
}

export function clampCartQuantity(
  rawValue: unknown,
  max: number = MAX_ORDER_QUANTITY,
): number {
  const num = Number(rawValue);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(max, Math.max(0, Math.round(num)));
}

export function sanitizeIntegerVndInput(raw: string): string {
  return raw.replace(/[^\d]/g, '');
}

export function parseRoundedVnd(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  }
  const normalized = String(raw ?? '').trim().replace(/,/g, '.');
  if (!normalized) return 0;
  const num = Number(normalized);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
}

export function parseClampedPercent(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  const cleaned = String(raw).trim().replace(/%/g, '').replace(/,/g, '.');
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const clamped = Math.min(100, Math.max(0, num));
  return Math.round(clamped * 100 * (1 + Number.EPSILON)) / 100;
}

export function sanitizePercentDraftInput(raw: string): string {
  const normalized = raw.replace(/,/g, '.').replace(/[^\d.]/g, '');
  if (normalized === '') return '';
  const firstDot = normalized.indexOf('.');
  if (firstDot === -1) {
    const intNum = Number(normalized);
    if (Number.isFinite(intNum) && intNum > 100) return '100';
    return normalized;
  }
  const intPartRaw = normalized.slice(0, firstDot);
  const decPart = normalized
    .slice(firstDot + 1)
    .replace(/\./g, '')
    .slice(0, 2);
  const intPart = intPartRaw === '' ? '0' : intPartRaw;
  const intNum = Number(intPart);
  if (Number.isFinite(intNum) && intNum >= 100) {
    return '100';
  }
  return `${intPart}.${decPart}`;
}

export function sanitizeDecimalDraftInput(
  raw: string,
  options: { maxDecimals?: number; allowNegative?: boolean } = {},
): string {
  const maxDecimals = Math.max(0, options.maxDecimals ?? 2);
  const allowNegative = Boolean(options.allowNegative);
  const trimmed = raw.trim();
  const hasLeadingMinus = allowNegative && trimmed.startsWith('-');
  const normalized = raw.replace(/,/g, '.').replace(/[^\d.]/g, '');
  if (normalized === '') {
    return hasLeadingMinus ? '-' : '';
  }
  if (maxDecimals === 0) {
    return `${hasLeadingMinus ? '-' : ''}${normalized.replace(/\./g, '')}`;
  }
  const firstDot = normalized.indexOf('.');
  if (firstDot === -1) {
    return `${hasLeadingMinus ? '-' : ''}${normalized}`;
  }
  const intPartRaw = normalized.slice(0, firstDot);
  const decPart = normalized
    .slice(firstDot + 1)
    .replace(/\./g, '')
    .slice(0, maxDecimals);
  const intPart = intPartRaw === '' ? '0' : intPartRaw;
  return `${hasLeadingMinus ? '-' : ''}${intPart}.${decPart}`;
}

export function calculateVndFromPercent(
  baseVndInput: number,
  percentInput: unknown,
): number {
  const baseVnd = Math.max(0, Math.round(Number(baseVndInput) || 0));
  const pct = parseClampedPercent(percentInput);
  if (baseVnd <= 0 || pct <= 0) return 0;
  return Math.round((baseVnd * pct) / 100);
}

export interface FormatVnNumberOptions {
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
}

export function formatVnNumber(
  rawValue: unknown,
  options: FormatVnNumberOptions = {},
): string {
  const num = Number(rawValue ?? 0);
  if (!Number.isFinite(num)) return '0';

  const maxDigits = Math.max(
    0,
    Math.min(10, Math.trunc(options.maximumFractionDigits ?? 2)),
  );
  const minDigits = Math.max(
    0,
    Math.min(maxDigits, Math.trunc(options.minimumFractionDigits ?? 0)),
  );

  const isNeg = num < 0;
  const absRaw = Math.abs(num);
  let roundedAbs: number;
  if (maxDigits === 0) {
    roundedAbs = Math.round(absRaw);
  } else {
    const factor = 10 ** maxDigits;
    roundedAbs = Math.round(absRaw * factor * (1 + Number.EPSILON)) / factor;
  }

  const sign = isNeg && roundedAbs > 0 ? '-' : '';
  const fixed = roundedAbs.toFixed(maxDigits);
  const [rawIntPart, rawFracPart = ''] = fixed.split('.');
  const groupedInt = rawIntPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  if (maxDigits === 0) {
    return `${sign}${groupedInt}`;
  }

  let trimmedFrac = rawFracPart;
  while (trimmedFrac.length > minDigits && trimmedFrac.endsWith('0')) {
    trimmedFrac = trimmedFrac.slice(0, -1);
  }

  if (!trimmedFrac) {
    return `${sign}${groupedInt}`;
  }

  return `${sign}${groupedInt},${trimmedFrac}`;
}

export function formatStockQuantity(rawStock: unknown): string {
  const num = Number(rawStock ?? 0);
  if (!Number.isFinite(num)) return '000';
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  if (abs < 1000) {
    const rounded = Math.round(abs * 100 * (1 + Number.EPSILON)) / 100;
    if (rounded >= 1000) {
      return `${sign}${formatVnNumber(rounded, { maximumFractionDigits: 2 })}`;
    }
    const intPart = Math.floor(rounded);
    const fracFormatted = formatVnNumber(rounded - intPart, {
      maximumFractionDigits: 2,
    });
    const decPart = fracFormatted.includes(',')
      ? fracFormatted.slice(fracFormatted.indexOf(','))
      : '';
    return `${sign}${String(intPart).padStart(3, '0')}${decPart}`;
  }
  return `${sign}${formatVnNumber(abs, { maximumFractionDigits: 2 })}`;
}

export function formatStockDisplay(rawStock: unknown, unit: string): string {
  const cleanUnit = unit.trim() || 'Cái';
  return `Còn ${formatStockQuantity(rawStock)} ${cleanUnit}`;
}

export function formatCleanStockCount(rawValue: unknown): string {
  return formatVnNumber(rawValue, { maximumFractionDigits: 2 });
}

export function formatStockAndOrderedDisplay(
  rawStock: unknown,
  _unit: string,
  rawOrdered: unknown,
): string {
  return `Còn: ${formatCleanStockCount(rawStock)}; Khách đặt: ${formatCleanStockCount(rawOrdered)}`;
}

export function getProductActivityTimestamp(
  product: Pick<Product, 'updatedAtIso' | 'createdAtIso'>,
): number {
  const updatedTs = product.updatedAtIso ? Date.parse(product.updatedAtIso) : NaN;
  const createdTs = product.createdAtIso ? Date.parse(product.createdAtIso) : NaN;
  const validUpdated = Number.isFinite(updatedTs) ? updatedTs : 0;
  const validCreated = Number.isFinite(createdTs) ? createdTs : 0;
  return Math.max(validUpdated, validCreated);
}

export const DEFAULT_SORT_OPTION: SortOption = 'popular';
export const FEATURED_CATEGORY_FILTER = '__featured__';

export function sortProductsByNewest(products: Product[]): Product[] {
  return [...products].sort(
    (a, b) => getProductActivityTimestamp(b) - getProductActivityTimestamp(a),
  );
}

export function isProductFeatured(
  product: Pick<Product, 'isFeatured' | 'categoryIsFeatured' | 'categoryId' | 'category' | 'categoryLabel'>,
  categoryTree: CategoryNode[] = [],
): boolean {
  if (product.isFeatured || product.categoryIsFeatured) {
    return true;
  }
  if (categoryTree.length === 0) return false;
  const prodCatKey = normalizeCategoryKey(
    product.category || product.categoryLabel || '',
  );
  return categoryTree.some(
    (cat) =>
      Boolean(cat.isFeatured) &&
      ((product.categoryId && cat.id === product.categoryId) ||
        (prodCatKey.length > 0 && normalizeCategoryKey(cat.name) === prodCatKey)),
  );
}

export function compareProductsByPopularCombined(
  a: Product,
  b: Product,
  categoryTree: CategoryNode[] = [],
): number {
  // 1. In-stock products ALWAYS rank before out-of-stock products
  const aInStock = a.stock > 0 ? 0 : 1;
  const bInStock = b.stock > 0 ? 0 : 1;
  if (aInStock !== bInStock) {
    return aInStock - bInStock;
  }

  // 2. Featured tier (product.isFeatured = 2, category-featured = 1, regular = 0)
  const aFeaturedTier = a.isFeatured
    ? 2
    : isProductFeatured(a, categoryTree)
      ? 1
      : 0;
  const bFeaturedTier = b.isFeatured
    ? 2
    : isProductFeatured(b, categoryTree)
      ? 1
      : 0;
  if (aFeaturedTier !== bFeaturedTier) {
    return bFeaturedTier - aFeaturedTier;
  }

  // 3. 90-day sales volume descending
  const aSales90 = Number.isFinite(Number(a.salesCount90d))
    ? Number(a.salesCount90d)
    : 0;
  const bSales90 = Number.isFinite(Number(b.salesCount90d))
    ? Number(b.salesCount90d)
    : 0;
  if (aSales90 !== bSales90) {
    return bSales90 - aSales90;
  }

  // 4. Products with images before missing-image items
  const aHasImage = a.image ? 0 : 1;
  const bHasImage = b.image ? 0 : 1;
  if (aHasImage !== bHasImage) {
    return aHasImage - bHasImage;
  }

  // 5. Fallback to popularRank, recent activity, and Vietnamese name
  if (a.popularRank !== b.popularRank) {
    return a.popularRank - b.popularRank;
  }
  const timeDiff = getProductActivityTimestamp(b) - getProductActivityTimestamp(a);
  if (timeDiff !== 0) {
    return timeDiff;
  }
  return a.name.localeCompare(b.name, 'vi');
}

export function normalizeVietnameseText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function normalizeVietnameseWithDiacritics(input: string): string {
  return input
    .normalize('NFC')
    .toLocaleLowerCase('vi')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCategoryKey(input: string): string {
  return normalizeVietnameseText(input)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeSearchText(input: string): string[] {
  return input.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function normalizeCodeCompact(input: string): string {
  return normalizeVietnameseText(input).replace(/[^a-z0-9]/g, '');
}

function damerauDistanceBounded(
  a: string,
  b: string,
  maxDist: number,
): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (m === 0) return n <= maxDist ? n : maxDist + 1;
  if (n === 0) return m <= maxDist ? m : maxDist + 1;

  const d: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let j = 0; j <= n; j++) d[0][j] = j;

  for (let i = 1; i <= m; i++) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, d[i - 2][j - 2] + cost);
      }
      d[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return d[m][n] <= maxDist ? d[m][n] : maxDist + 1;
}

interface PreparedProductQuery {
  rawDiacritic: string;
  norm: string;
  compact: string;
  hasDiacritics: boolean;
  tokensRaw: string[];
  tokensNorm: string[];
}

function prepareProductQuery(rawQuery: string): PreparedProductQuery {
  const rawDiacritic = normalizeVietnameseWithDiacritics(rawQuery);
  const norm = normalizeVietnameseText(rawQuery);
  const tokensRaw = tokenizeSearchText(rawDiacritic);
  const tokensNorm = tokensRaw.map((t) => normalizeVietnameseText(t));
  return {
    rawDiacritic,
    norm,
    compact: normalizeCodeCompact(rawQuery),
    hasDiacritics: rawDiacritic !== norm,
    tokensRaw,
    tokensNorm,
  };
}

interface TokenMatchSummary {
  matched: boolean;
  allInName: boolean;
  exactCount: number;
  prefixCount: number;
  diacriticExactCount: number;
  outOfOrderPenalty: number;
  firstPos: number;
}

function matchTokensInPool(
  qTokensRaw: string[],
  qTokensNorm: string[],
  pTokensRaw: string[],
  pTokensNorm: string[],
  nameTokenCount: number,
  requireDiacritics: boolean,
): TokenMatchSummary {
  if (qTokensNorm.length === 0) {
    return {
      matched: false,
      allInName: false,
      exactCount: 0,
      prefixCount: 0,
      diacriticExactCount: 0,
      outOfOrderPenalty: 0,
      firstPos: 999,
    };
  }

  let allInName = true;
  let exactCount = 0;
  let prefixCount = 0;
  let diacriticExactCount = 0;
  let lastPos = -1;
  let outOfOrderPenalty = 0;
  let firstPos = 999;

  for (let qi = 0; qi < qTokensNorm.length; qi++) {
    const qRaw = qTokensRaw[qi];
    const qNorm = qTokensNorm[qi];
    if (!qNorm) continue;

    let bestIdx = -1;
    let bestSubRank = 99;
    let bestInName = false;
    let bestRawMatched = false;

    for (let pi = 0; pi < pTokensNorm.length; pi++) {
      const pRaw = pTokensRaw[pi] ?? '';
      const pNorm = pTokensNorm[pi] ?? '';
      const inName = pi < nameTokenCount;
      let rank = 99;
      let rawMatched = false;

      if (pRaw === qRaw) {
        rank = 0;
        rawMatched = true;
      } else if (pRaw.startsWith(qRaw)) {
        rank = 1;
        rawMatched = true;
      } else if (!requireDiacritics) {
        if (pNorm === qNorm) {
          rank = 2;
        } else if (pNorm.startsWith(qNorm)) {
          rank = 3;
        } else if (qNorm.length >= 4 && pNorm.includes(qNorm)) {
          rank = 4;
        }
      } else if (qRaw.length >= 4 && pRaw.includes(qRaw)) {
        rank = 2;
        rawMatched = true;
      }

      if (rank < 99) {
        const weightedRank = rank * 10 + (inName ? 0 : 5);
        const currentBestWeighted = bestSubRank * 10 + (bestInName ? 0 : 5);
        if (bestIdx === -1 || weightedRank < currentBestWeighted) {
          bestIdx = pi;
          bestSubRank = rank;
          bestInName = inName;
          bestRawMatched = rawMatched;
        }
      }
    }

    if (bestIdx === -1) {
      return {
        matched: false,
        allInName: false,
        exactCount: 0,
        prefixCount: 0,
        diacriticExactCount: 0,
        outOfOrderPenalty: 0,
        firstPos: 999,
      };
    }

    if (!bestInName) allInName = false;
    if (bestRawMatched) diacriticExactCount += 1;
    if (bestSubRank === 0 || bestSubRank === 2) {
      exactCount += 1;
    } else {
      prefixCount += 1;
    }
    if (bestIdx < firstPos) firstPos = bestIdx;
    if (lastPos > bestIdx) outOfOrderPenalty += 1;
    lastPos = bestIdx;
  }

  return {
    matched: true,
    allInName,
    exactCount,
    prefixCount,
    diacriticExactCount,
    outOfOrderPenalty,
    firstPos,
  };
}

function evaluateDirectProductMatch(
  product: Product,
  q: PreparedProductQuery,
  includeExtraFields: boolean,
): number | null {
  const skuCompact = normalizeCodeCompact(product.sku);
  const barcodeCompact = normalizeCodeCompact(product.barcode ?? '');
  const isCodeLikeQuery = !q.hasDiacritics && !q.rawDiacritic.includes(' ');

  // Tier 0: Exact barcode / SKU (for non-diacritic code-like queries)
  if (q.compact && isCodeLikeQuery) {
    if (barcodeCompact && barcodeCompact === q.compact) return 0;
    if (skuCompact && skuCompact === q.compact) return 10;
  }

  // Tier 1: Prefix barcode / SKU (only for single-token code queries like "TL-02" or "893500")
  if (q.compact && isCodeLikeQuery) {
    if (barcodeCompact && barcodeCompact.startsWith(q.compact)) return 20;
    if (skuCompact && skuCompact.startsWith(q.compact)) return 30;
  }

  const nameRaw = normalizeVietnameseWithDiacritics(product.name);
  const nameNorm = normalizeVietnameseText(product.name);
  const nameTokensRaw = tokenizeSearchText(nameRaw);
  const nameTokensNorm = nameTokensRaw.map((t) => normalizeVietnameseText(t));

  const extraSource = includeExtraFields
    ? `${product.sku} ${product.barcode ?? ''} ${product.brand ?? ''} ${product.category} ${product.categoryLabel} ${product.notes ?? ''} ${product.description}`
    : `${product.sku} ${product.barcode ?? ''} ${product.brand ?? ''} ${product.categoryLabel || product.category}`;
  const extraRaw = normalizeVietnameseWithDiacritics(extraSource);
  const extraNorm = normalizeVietnameseText(extraSource);
  const extraTokensRaw = tokenizeSearchText(extraRaw);
  const extraTokensNorm = extraTokensRaw.map((t) => normalizeVietnameseText(t));

  const allTokensRaw = [...nameTokensRaw, ...extraTokensRaw];
  const allTokensNorm = [...nameTokensNorm, ...extraTokensNorm];

  // Tier 2: Contiguous name match WITH exact Vietnamese diacritics
  if (q.rawDiacritic) {
    if (nameRaw === q.rawDiacritic) return 40;
    if (nameRaw.startsWith(q.rawDiacritic)) return 50;
    if (nameRaw.includes(q.rawDiacritic)) {
      return 60 + Math.min(39, nameRaw.indexOf(q.rawDiacritic));
    }
  }

  // Tier 3: All query tokens match WITH exact Vietnamese diacritics (e.g. "gọt lợn" -> "Gọt bút chì hình lợn con")
  const diacriticTokenMatch = matchTokensInPool(
    q.tokensRaw,
    q.tokensNorm,
    allTokensRaw,
    allTokensNorm,
    nameTokensNorm.length,
    true,
  );
  if (diacriticTokenMatch.matched) {
    return (
      100 +
      (diacriticTokenMatch.allInName ? 0 : 80) +
      diacriticTokenMatch.prefixCount * 10 +
      diacriticTokenMatch.outOfOrderPenalty * 15 +
      Math.min(20, diacriticTokenMatch.firstPos)
    );
  }

  // Tier 4: Contiguous name match without diacritics
  if (q.norm) {
    if (nameNorm === q.norm) return 250;
    if (nameNorm.startsWith(q.norm)) return 260;
    if (nameNorm.includes(q.norm)) {
      return 270 + Math.min(39, nameNorm.indexOf(q.norm));
    }
  }

  // Tier 5: All query tokens match without diacritics (preferring partial diacritic hits)
  const normTokenMatch = matchTokensInPool(
    q.tokensRaw,
    q.tokensNorm,
    allTokensRaw,
    allTokensNorm,
    nameTokensNorm.length,
    false,
  );
  if (normTokenMatch.matched) {
    const missingDiacriticPenalty = q.hasDiacritics
      ? Math.max(0, q.tokensNorm.length - normTokenMatch.diacriticExactCount) * 20
      : 0;
    return (
      320 +
      missingDiacriticPenalty +
      (normTokenMatch.allInName ? 0 : 80) +
      normTokenMatch.prefixCount * 10 +
      normTokenMatch.outOfOrderPenalty * 15 +
      Math.min(20, normTokenMatch.firstPos)
    );
  }

  // Tier 6: Substring fallback in SKU/barcode/extra fields or collapsed SKU code
  if (q.rawDiacritic && extraRaw.includes(q.rawDiacritic)) return 520;
  if (q.norm && extraNorm.includes(q.norm)) return 550;
  if (
    q.compact &&
    q.compact.length >= 3 &&
    (skuCompact.includes(q.compact) || barcodeCompact.includes(q.compact))
  ) {
    return 570;
  }

  return null;
}

function evaluateFuzzyProductMatch(
  product: Product,
  q: PreparedProductQuery,
  includeExtraFields: boolean,
): number | null {
  if (!q.norm || q.norm.length < 2) return null;

  const nameRaw = normalizeVietnameseWithDiacritics(product.name);
  const nameNorm = normalizeVietnameseText(product.name);
  const nameTokensRaw = tokenizeSearchText(nameRaw);
  const nameTokensNorm = nameTokensRaw.map((t) => normalizeVietnameseText(t));

  const extraSource = includeExtraFields
    ? `${product.sku} ${product.barcode ?? ''} ${product.brand ?? ''} ${product.category} ${product.categoryLabel}`
    : `${product.sku} ${product.barcode ?? ''} ${product.categoryLabel || product.category}`;
  const extraRaw = normalizeVietnameseWithDiacritics(extraSource);
  const extraTokensRaw = tokenizeSearchText(extraRaw);
  const extraTokensNorm = extraTokensRaw.map((t) => normalizeVietnameseText(t));

  const allTokensRaw = [...nameTokensRaw, ...extraTokensRaw];
  const allTokensNorm = [...nameTokensNorm, ...extraTokensNorm];

  if (q.tokensNorm.length === 0 || allTokensNorm.length === 0) return null;

  // Handle single collapsed multi-word query like "gotbutchi" against "gotbutchihinhloncon"
  if (q.tokensNorm.length === 1 && q.norm.length >= 5) {
    const collapsedName = nameNorm.replace(/\s+/g, '');
    if (collapsedName.includes(q.norm)) {
      return 700;
    }
    const maxCollapsedDist = q.norm.length >= 8 ? 2 : 1;
    const prefixSlice = collapsedName.slice(0, q.norm.length);
    const prefixDist = damerauDistanceBounded(
      q.norm,
      prefixSlice,
      maxCollapsedDist,
    );
    if (prefixDist <= maxCollapsedDist) {
      return 720 + prefixDist * 40;
    }
  }

  let totalNormDist = 0;
  let totalRawDist = 0;
  let allInName = true;

  for (let qi = 0; qi < q.tokensNorm.length; qi++) {
    const qNorm = q.tokensNorm[qi];
    const qRaw = q.tokensRaw[qi] ?? qNorm;
    const maxDist = qNorm.length <= 2 ? 0 : qNorm.length <= 4 ? 1 : 2;

    let bestScore = Number.POSITIVE_INFINITY;
    let bestNormDist = maxDist + 1;
    let bestRawDist = maxDist + 1;
    let bestInName = false;

    for (let pi = 0; pi < allTokensNorm.length; pi++) {
      const pNorm = allTokensNorm[pi] ?? '';
      const pRaw = allTokensRaw[pi] ?? pNorm;
      const inName = pi < nameTokensNorm.length;

      let normDist: number;
      if (pNorm === qNorm || pNorm.startsWith(qNorm)) {
        normDist = 0;
      } else if (maxDist === 0) {
        continue;
      } else {
        normDist = damerauDistanceBounded(qNorm, pNorm, maxDist);
        if (normDist > maxDist && pNorm.length > qNorm.length + 1) {
          normDist = Math.min(
            normDist,
            damerauDistanceBounded(
              qNorm,
              pNorm.slice(0, qNorm.length),
              Math.min(1, maxDist),
            ),
          );
        }
      }

      if (normDist > maxDist) continue;

      const rawDist =
        pRaw === qRaw || pRaw.startsWith(qRaw)
          ? 0
          : damerauDistanceBounded(qRaw, pRaw, maxDist + 1);
      const tokenScore =
        normDist * 100 + rawDist * 10 + (inName ? 0 : 40);

      if (tokenScore < bestScore) {
        bestScore = tokenScore;
        bestNormDist = normDist;
        bestRawDist = rawDist;
        bestInName = inName;
      }
    }

    if (!Number.isFinite(bestScore)) {
      return null;
    }
    if (!bestInName) allInName = false;
    totalNormDist += bestNormDist;
    totalRawDist += bestRawDist;
  }

  return (
    800 +
    totalNormDist * 100 +
    totalRawDist * 10 +
    (allInName ? 0 : 60)
  );
}

export interface SearchProductsOptions<T extends Product> {
  secondaryComparator?: (a: T, b: T) => number;
  includeExtraFields?: boolean;
}

export function searchAndRankProducts<T extends Product>(
  products: T[],
  rawQuery: string,
  options: SearchProductsOptions<T> = {},
): T[] {
  const prepared = prepareProductQuery(rawQuery);
  if (!prepared.norm && !prepared.compact) {
    return options.secondaryComparator
      ? [...products].sort(options.secondaryComparator)
      : [...products];
  }

  const includeExtraFields = options.includeExtraFields ?? true;
  const directMatches: Array<{ product: T; score: number }> = [];

  for (const product of products) {
    const score = evaluateDirectProductMatch(
      product,
      prepared,
      includeExtraFields,
    );
    if (score !== null) {
      directMatches.push({ product, score });
    }
  }

  const matches =
    directMatches.length > 0
      ? directMatches
      : products.reduce<Array<{ product: T; score: number }>>((acc, product) => {
          const fuzzyScore = evaluateFuzzyProductMatch(
            product,
            prepared,
            includeExtraFields,
          );
          if (fuzzyScore !== null) {
            acc.push({ product, score: fuzzyScore });
          }
          return acc;
        }, []);

  matches.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    if (options.secondaryComparator) {
      const tie = options.secondaryComparator(a.product, b.product);
      if (tie !== 0) return tie;
    }
    return a.product.name.localeCompare(b.product.name, 'vi');
  });

  return matches.map((entry) => entry.product);
}

export function formatVnd(amount: number): string {
  const rounded = Math.round(Number(amount) || 0);
  return `${formatVnNumber(rounded, { maximumFractionDigits: 0 })}₫`;
}

export function extractCategories(products: Product[]): string[] {
  const seen = new Set<string>();
  const categories: string[] = [];

  for (const product of products) {
    const raw = (product.category || product.categoryLabel || '').trim();
    if (!raw) continue;
    const key = normalizeCategoryKey(raw);
    if (!seen.has(key)) {
      seen.add(key);
      categories.push(raw);
    }
  }

  return categories;
}

export function resolveMatchingCategory(
  targetLabel: string,
  availableCategories: string[],
): string {
  const normTarget = normalizeCategoryKey(targetLabel);
  if (!normTarget || normTarget === 'all') return 'all';

  const exact = availableCategories.find(
    (cat) => normalizeCategoryKey(cat) === normTarget,
  );
  if (exact) return exact;

  // Handle menu label variations (e.g. "Đồ chơi & Quà tặng" -> "Đồ chơi Quà tặng")
  const partial = availableCategories.find((cat) => {
    const normCat = normalizeCategoryKey(cat);
    return normTarget.includes(normCat) || normCat.includes(normTarget);
  });
  if (partial) return partial;

  return targetLabel;
}

export function buildCategoryDescendantSet(
  categoryTree: CategoryNode[],
  selectedCategory: string,
): { ids: Set<string>; keys: Set<string> } {
  const ids = new Set<string>();
  const keys = new Set<string>();
  if (!categoryTree.length) return { ids, keys };

  const normSelected = normalizeCategoryKey(selectedCategory);
  const root = categoryTree.find(
    (c) =>
      c.id === selectedCategory ||
      normalizeCategoryKey(c.name) === normSelected ||
      normalizeCategoryKey(c.slug) === normSelected,
  );
  if (!root) return { ids, keys };

  const queue: CategoryNode[] = [root];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (ids.has(current.id)) continue;
    ids.add(current.id);
    keys.add(normalizeCategoryKey(current.name));
    for (const node of categoryTree) {
      if (node.parentId === current.id && !ids.has(node.id)) {
        queue.push(node);
      }
    }
  }
  return { ids, keys };
}

export function extractTopCategories(
  products: Product[],
  categoryTree: CategoryNode[] = [],
): string[] {
  if (categoryTree.length > 0) {
    const topNodes = categoryTree
      .filter((c) => c.isActive && !c.parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'));
    if (topNodes.length > 0) {
      return topNodes.map((c) => c.name);
    }
  }
  return extractCategories(products);
}

export interface FilterProductsOptions {
  category: CategoryId;
  query: string;
  sortBy: SortOption;
  inStockOnly: boolean;
  categoryTree?: CategoryNode[];
}

export function filterAndSortProducts(
  products: Product[],
  options: FilterProductsOptions,
): Product[] {
  const normalizedSelectedCat = normalizeCategoryKey(options.category);
  const isFeaturedFilter = options.category === FEATURED_CATEGORY_FILTER;
  const descendants =
    !isFeaturedFilter &&
    options.category !== 'all' &&
    normalizedSelectedCat !== 'all' &&
    options.categoryTree &&
    options.categoryTree.length > 0
      ? buildCategoryDescendantSet(options.categoryTree, options.category)
      : null;

  const baseFiltered = products.filter((product) => {
    if (isFeaturedFilter) {
      if (!isProductFeatured(product, options.categoryTree ?? [])) {
        return false;
      }
    } else if (options.category !== 'all' && normalizedSelectedCat !== 'all') {
      const normProdCat = normalizeCategoryKey(
        product.category || product.categoryLabel || '',
      );
      const matchesTree =
        descendants !== null &&
        ((product.categoryId && descendants.ids.has(product.categoryId)) ||
          descendants.keys.has(normProdCat));
      const matchesCategory =
        matchesTree ||
        normProdCat === normalizedSelectedCat ||
        normalizedSelectedCat.includes(normProdCat) ||
        normProdCat.includes(normalizedSelectedCat);
      if (!matchesCategory) {
        return false;
      }
    }
    if (options.inStockOnly && product.stock <= 0) {
      return false;
    }
    return true;
  });

  const hasQuery = Boolean(options.query.trim());
  const popularTieBreaker = (a: Product, b: Product) =>
    compareProductsByPopularCombined(a, b, options.categoryTree ?? []);

  if (hasQuery) {
    const matched = searchAndRankProducts(baseFiltered, options.query, {
      secondaryComparator: popularTieBreaker,
      includeExtraFields: true,
    });
    if (options.sortBy === 'popular') {
      return matched;
    }
    return [...matched].sort((a, b) => {
      if (options.sortBy === 'newest') {
        return getProductActivityTimestamp(b) - getProductActivityTimestamp(a);
      }
      if (options.sortBy === 'name-asc') {
        return a.name.localeCompare(b.name, 'vi');
      }
      if (options.sortBy === 'price-asc') {
        return a.price - b.price;
      }
      if (options.sortBy === 'price-desc') {
        return b.price - a.price;
      }
      return 0;
    });
  }

  return [...baseFiltered].sort((a, b) => {
    if (options.sortBy === 'newest') {
      return getProductActivityTimestamp(b) - getProductActivityTimestamp(a);
    }
    if (options.sortBy === 'name-asc') {
      return a.name.localeCompare(b.name, 'vi');
    }
    if (options.sortBy === 'price-asc') {
      return a.price - b.price;
    }
    if (options.sortBy === 'price-desc') {
      return b.price - a.price;
    }
    return popularTieBreaker(a, b);
  });
}

export interface CartSummary {
  itemCount: number;
  subtotal: number;
  shippingFee: number;
  total: number;
  amountToFreeShip: number;
  freeShipProgress: number;
}

export function calculateCartSummary(
  items: CartItem[],
  _deliveryMethod: DeliveryMethod,
): CartSummary {
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = items.reduce(
    (sum, item) =>
      sum +
      Math.round(
        Math.max(0, Number(item.unitPrice) || 0) *
          Math.max(0, Number(item.quantity) || 0),
      ),
    0,
  );

  return {
    itemCount,
    subtotal,
    shippingFee: 0,
    total: subtotal,
    amountToFreeShip: 0,
    freeShipProgress: 100,
  };
}

export interface ValidateCheckoutOptions {
  allowEmptyPhone?: boolean;
  minAddressLength?: number;
}

export function validateCheckoutForm(
  form: CheckoutFormData,
  options: ValidateCheckoutOptions = {},
): CheckoutErrors {
  const errors: CheckoutErrors = {};
  const cleanPhone = normalizeCustomerPhoneInput(form.phone);
  const trimmedName = form.customerName.trim();
  const isNameCopiedPhone = Boolean(
    options.allowEmptyPhone &&
      cleanPhone.length > 0 &&
      trimmedName.length > 0 &&
      cleanPhone === trimmedName &&
      !/^[\d\s.\-,;/]+$/.test(cleanPhone),
  );
  const trimmedAddress = form.address.trim();
  const minAddressLength = options.minAddressLength ?? 4;

  if (cleanPhone.length === 0) {
    if (!options.allowEmptyPhone) {
      errors.phone =
        'Số điện thoại cần gồm 10 chữ số (hoặc 9–11 số bắt đầu bằng 0), có thể nhập 2 số cách nhau bởi dấu , ; /.';
    }
  } else if (!isNameCopiedPhone && !isValidCustomerPhoneInput(form.phone)) {
    errors.phone =
      'Số điện thoại cần gồm 10 chữ số (hoặc 9–11 số bắt đầu bằng 0), có thể nhập 2 số cách nhau bởi dấu , ; /.';
  }

  if (
    form.deliveryMethod === 'delivery' &&
    minAddressLength > 0 &&
    trimmedAddress.length < minAddressLength
  ) {
    errors.address = 'Vui lòng nhập địa chỉ giao hàng (tòa nhà, số căn hộ hoặc tên đường).';
  }

  return errors;
}

export const RFC4648_BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function encodeRfc4648Base32(
  value: number,
  minWidth: number = 2,
): string {
  const safeNum = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  let remaining = safeNum;
  let encoded = '';
  do {
    encoded = RFC4648_BASE32_ALPHABET[remaining % 32] + encoded;
    remaining = Math.floor(remaining / 32);
  } while (remaining > 0);
  return encoded.padStart(minWidth, 'A');
}

export function decodeRfc4648Base32(encoded: string): number | null {
  const clean = encoded.trim().toUpperCase();
  if (!clean) return null;
  let result = 0;
  for (const ch of clean) {
    const idx = RFC4648_BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) return null;
    result = result * 32 + idx;
  }
  return result;
}

export function encodeOrderMonthCode(month1Based: number): string {
  const m = Math.floor(month1Based);
  if (m === 10) return '0';
  if (m === 11) return 'A';
  if (m === 12) return 'B';
  return String(Math.min(9, Math.max(1, m)));
}

export function formatOrderCustomerSlug(customerName?: string | null): string {
  const raw = (customerName ?? '').trim();
  if (!raw) return '';
  const normLower = normalizeVietnameseText(raw);
  if (!normLower || normLower === 'khach le') return '';

  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatCompactTimestamp(now: Date = new Date()): string {
  const yearDigit = String(now.getFullYear()).slice(-1);
  const monthCode = encodeOrderMonthCode(now.getMonth() + 1);
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${yearDigit}${monthCode}${dd}${hh}${mm}`;
}

export function stripOrderCodeCustomerSuffix(orderCode: string): string {
  const trimmed = (orderCode ?? '').trim();
  const dashIdx = trimmed.indexOf(' - ');
  if (dashIdx >= 0) {
    return trimmed.slice(0, dashIdx).trim();
  }
  const minuteMatch = trimmed.match(
    /^([DNSTC]\d[0-9AB]\d{6}(?:-\d+)?)(?:\s+.*)?$/i,
  );
  if (minuteMatch?.[1]) {
    return minuteMatch[1].toUpperCase();
  }
  return trimmed;
}

export function applyCustomerNameToOrderCode(
  orderCode: string,
  customerName?: string | null,
): string {
  const base = stripOrderCodeCustomerSuffix(orderCode);
  if (!base) return '';
  const slug = formatOrderCustomerSlug(customerName);
  return slug ? `${base} ${slug}` : base;
}

export function generateTimestampCode(
  prefix: string,
  now: Date = new Date(),
  suffix?: string | null,
): string {
  const cleanPrefix = prefix.trim().toUpperCase();
  const base = `${cleanPrefix}${formatCompactTimestamp(now)}`;
  const cleanSuffix = (suffix ?? '').trim();
  return cleanSuffix ? `${base} ${cleanSuffix}` : base;
}

export function generateUniqueTimestampCode(params: {
  prefix: string;
  now?: Date;
  existingCodes?: string[];
  suffix?: string | null;
}): string {
  const now = params.now ?? new Date();
  const existingCodes = params.existingCodes ?? [];
  const cleanPrefix = params.prefix.trim().toUpperCase();
  const cleanSuffix = (params.suffix ?? '').trim();

  const takenFullCodes = new Set<string>();
  const takenBaseCodes = new Set<string>();
  for (const raw of existingCodes) {
    const clean = (raw ?? '').trim().toUpperCase();
    if (!clean) continue;
    takenFullCodes.add(clean);
    const base = stripOrderCodeCustomerSuffix(clean).toUpperCase();
    if (base) takenBaseCodes.add(base);
  }

  const baseTime = now.getTime();
  for (let minuteOffset = 0; minuteOffset < 720; minuteOffset += 1) {
    const candidateDate = new Date(baseTime + minuteOffset * 60_000);
    const candidate = generateTimestampCode(cleanPrefix, candidateDate, cleanSuffix);
    const candidateBase = stripOrderCodeCustomerSuffix(candidate).toUpperCase();
    if (
      !takenFullCodes.has(candidate.toUpperCase()) &&
      !takenBaseCodes.has(candidateBase)
    ) {
      return candidate;
    }
  }

  const base = generateTimestampCode(cleanPrefix, now);
  let suffixNum = 2;
  while (suffixNum < 10000) {
    const candidateBase = `${base}-${suffixNum}`.toUpperCase();
    const candidate = cleanSuffix
      ? `${base}-${suffixNum} ${cleanSuffix}`
      : `${base}-${suffixNum}`;
    if (
      !takenFullCodes.has(candidate.toUpperCase()) &&
      !takenBaseCodes.has(candidateBase)
    ) {
      return candidate;
    }
    suffixNum += 1;
  }
  return generateTimestampCode(cleanPrefix, now, cleanSuffix);
}

export function getNextDailyOrderSequence(
  orders: Array<Pick<OrderRecord, 'createdAtIso' | 'createdAt' | 'orderCode'>>,
  now: Date = new Date(),
  extraOrderCodes: string[] = [],
): number {
  const yyyy = now.getFullYear();
  const mm = now.getMonth() + 1;
  const dd = now.getDate();
  const yearDigit = String(yyyy).slice(-1);
  const monthCode = encodeOrderMonthCode(mm);
  const mmStr = String(mm).padStart(2, '0');
  const ddStr = String(dd).padStart(2, '0');
  const newDayPrefix = `D${yearDigit}${monthCode}${ddStr}`;
  const legacyDayPrefix = `DH-${mmStr}${ddStr}-`;
  const vnDateSuffix = `${ddStr}/${mmStr}/${yyyy}`;

  let sameDayCount = 0;
  let maxSeqFound = 0;
  const seenBaseCodes = new Set<string>();

  const inspectCode = (rawCode?: string) => {
    const baseCode = stripOrderCodeCustomerSuffix(rawCode ?? '').toUpperCase();
    if (!baseCode || seenBaseCodes.has(baseCode)) return false;
    seenBaseCodes.add(baseCode);

    if (baseCode.startsWith(newDayPrefix)) {
      const match = baseCode.match(/^D[0-9][0-9AB]\d{2}([A-Z2-7]{2,})$/);
      if (match?.[1]) {
        const decoded = decodeRfc4648Base32(match[1]);
        if (decoded !== null && decoded > maxSeqFound) {
          maxSeqFound = decoded;
        }
      }
      return true;
    }

    if (baseCode.startsWith(legacyDayPrefix)) {
      const match = baseCode.match(/^DH-\d{4}-\d{4}-([A-Z2-7]{2,})$/);
      if (match?.[1]) {
        const decoded = decodeRfc4648Base32(match[1]);
        if (decoded !== null && decoded > maxSeqFound) {
          maxSeqFound = decoded;
        }
      }
      return true;
    }
    return false;
  };

  for (const order of orders) {
    let isToday = false;
    if (order.createdAtIso) {
      const d = new Date(order.createdAtIso);
      if (
        !Number.isNaN(d.getTime()) &&
        d.getFullYear() === yyyy &&
        d.getMonth() + 1 === mm &&
        d.getDate() === dd
      ) {
        isToday = true;
      }
    } else if (order.createdAt && order.createdAt.includes(vnDateSuffix)) {
      isToday = true;
    }

    const codeMatchesToday = inspectCode(order.orderCode);
    if (isToday || codeMatchesToday) {
      sameDayCount += 1;
    }
  }

  for (const extra of extraOrderCodes) {
    if (inspectCode(extra)) {
      sameDayCount += 1;
    }
  }

  return Math.max(sameDayCount + 1, maxSeqFound + 1, 1);
}

export function generateOrderCode(
  now: Date = new Date(),
  _dailySequence: number = 1,
  customerName?: string | null,
): string {
  return generateTimestampCode('D', now, formatOrderCustomerSlug(customerName));
}

export function generateUniqueOrderCode(
  now: Date = new Date(),
  existingOrderCodes: string[] = [],
  customerName?: string | null,
): string {
  return generateUniqueTimestampCode({
    prefix: 'D',
    now,
    existingCodes: existingOrderCodes,
    suffix: formatOrderCustomerSlug(customerName),
  });
}

export const GUEST_CHECKOUT_STORAGE_KEY = 'vpp_huong_long_guest_checkout_v1';

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadSavedGuestCheckout(
  storage: StorageLike | null = getDefaultStorage(),
): import('../types/shop').SavedGuestCheckoutInfo | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(GUEST_CHECKOUT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<
      import('../types/shop').SavedGuestCheckoutInfo
    >;
    if (!parsed || typeof parsed !== 'object') return null;
    const customerName =
      typeof parsed.customerName === 'string' ? parsed.customerName.trim() : '';
    const phone = typeof parsed.phone === 'string' ? parsed.phone.trim() : '';
    const address =
      typeof parsed.address === 'string' ? parsed.address.trim() : '';
    const deliveryMethod: DeliveryMethod =
      parsed.deliveryMethod === 'pickup' ? 'pickup' : 'delivery';

    if (!customerName && !phone && !address && deliveryMethod === 'delivery') {
      return null;
    }

    return {
      customerName,
      deliveryMethod,
      phone,
      address,
    };
  } catch {
    return null;
  }
}

export function saveGuestCheckout(
  info: import('../types/shop').SavedGuestCheckoutInfo,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    const sanitized: import('../types/shop').SavedGuestCheckoutInfo = {
      customerName: info.customerName.trim(),
      deliveryMethod: info.deliveryMethod === 'pickup' ? 'pickup' : 'delivery',
      phone: info.phone.replace(/[\s.-]/g, '').trim(),
      address: info.address.trim(),
    };
    storage.setItem(GUEST_CHECKOUT_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSavedGuestCheckout(
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    if (storage.removeItem) {
      storage.removeItem(GUEST_CHECKOUT_STORAGE_KEY);
    } else {
      storage.setItem(GUEST_CHECKOUT_STORAGE_KEY, '');
    }
  } catch {
    // Ignore storage errors
  }
}

export interface CategorySidebarChild {
  id: string;
  name: string;
  count: number;
}

export interface CategorySidebarGroup {
  id: string;
  name: string;
  count: number;
  children: CategorySidebarChild[];
}

function countMatchingProductsForCategory(
  products: Product[],
  categoryName: string,
  categoryTree: CategoryNode[],
): number {
  const normalizedTarget = normalizeCategoryKey(categoryName);
  const descendants =
    categoryTree.length > 0
      ? buildCategoryDescendantSet(categoryTree, categoryName)
      : null;

  let count = 0;
  for (const product of products) {
    const normProdCat = normalizeCategoryKey(
      product.category || product.categoryLabel || '',
    );
    const matchesTree =
      descendants !== null &&
      ((product.categoryId && descendants.ids.has(product.categoryId)) ||
        descendants.keys.has(normProdCat));
    const matchesName =
      normProdCat === normalizedTarget ||
      (normProdCat.length > 0 &&
        (normalizedTarget.includes(normProdCat) ||
          normProdCat.includes(normalizedTarget)));
    if (matchesTree || matchesName) {
      count += 1;
    }
  }
  return count;
}

export function buildCategorySidebarTree(
  products: Product[],
  categories: string[],
  categoryTree: CategoryNode[] = [],
): CategorySidebarGroup[] {
  const activeNodes = categoryTree.filter((node) => node.isActive);
  const topNodes = activeNodes
    .filter((node) => !node.parentId)
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'),
    );

  if (topNodes.length > 0) {
    return topNodes.map((parent) => {
      const childNodes = activeNodes
        .filter((node) => node.parentId === parent.id)
        .sort(
          (a, b) =>
            a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'),
        );

      return {
        id: parent.id,
        name: parent.name,
        count: countMatchingProductsForCategory(
          products,
          parent.name,
          categoryTree,
        ),
        children: childNodes.map((child) => ({
          id: child.id,
          name: child.name,
          count: countMatchingProductsForCategory(
            products,
            child.name,
            categoryTree,
          ),
        })),
      };
    });
  }

  return categories.map((catName) => ({
    id: catName,
    name: catName,
    count: countMatchingProductsForCategory(products, catName, []),
    children: [],
  }));
}

export function splitPhoneTokens(raw: string): string[] {
  return raw
    .split(/[,;/]+/)
    .map((part) => part.replace(/[\s.-]/g, '').trim())
    .filter(Boolean);
}

export function normalizePhoneToken(
  token: string,
  autoPrependZero: boolean = false,
): string {
  const stripped = token.replace(/[\s.-]/g, '').trim();
  if (!stripped) return '';
  if (autoPrependZero && /^[235789]\d{8}$/.test(stripped)) {
    return `0${stripped}`;
  }
  return stripped;
}

export function isValidSinglePhoneToken(token: string): boolean {
  const stripped = token.replace(/[\s.-]/g, '').trim();
  return /^\d{10}$/.test(stripped) || /^0\d{8,10}$/.test(stripped);
}

export function normalizeCustomerPhoneInput(
  raw: string,
  options: { autoPrependZero?: boolean } = {},
): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!/^[\d\s.\-,;/]+$/.test(trimmed)) {
    return trimmed;
  }
  const autoPrependZero = Boolean(options.autoPrependZero);
  const parts = trimmed.split(/([,;/]+)/);
  let normalized = '';
  let lastSep = '';

  for (const part of parts) {
    if (/^[,;/]+$/.test(part)) {
      if (normalized.length > 0) {
        lastSep = part[0];
      }
      continue;
    }
    const token = normalizePhoneToken(part, autoPrependZero);
    if (!token) continue;
    if (normalized.length > 0) {
      normalized += lastSep || ',';
      lastSep = '';
    }
    normalized += token;
  }

  return normalized;
}

export function isValidCustomerPhoneInput(
  raw: string,
  options: { autoPrependZero?: boolean; maxPhones?: number } = {},
): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (!/^[\d\s.\-,;/]+$/.test(trimmed)) return false;

  const rawSegments = trimmed
    .replace(/^[,;/\s]+|[,;/\s]+$/g, '')
    .split(/[,;/]/);
  if (
    rawSegments.length === 0 ||
    rawSegments.some((seg) => seg.replace(/[\s.-]/g, '').trim().length === 0)
  ) {
    return false;
  }

  const normalized = normalizeCustomerPhoneInput(trimmed, {
    autoPrependZero: options.autoPrependZero,
  });
  if (!normalized) return false;

  const maxPhones = options.maxPhones ?? 2;
  const tokens = splitPhoneTokens(normalized);
  return (
    tokens.length >= 1 &&
    tokens.length <= maxPhones &&
    tokens.every((token) => isValidSinglePhoneToken(token))
  );
}

export function resolveCustomerNameAndPhone(input: {
  fullName: string;
  phone: string;
  autoPrependZero?: boolean;
  allowEmptyPhone?: boolean;
}): {
  fullName: string;
  phone: string;
  hasError: boolean;
  errorMessage?: string;
} {
  const rawName = input.fullName.trim();
  const rawPhone = input.phone.trim();
  if (!rawName && !rawPhone) {
    return {
      fullName: '',
      phone: '',
      hasError: true,
      errorMessage: 'Vui lòng nhập ít nhất Họ tên hoặc Số điện thoại.',
    };
  }

  const isNameCopiedPhone = Boolean(
    rawName &&
      rawPhone &&
      rawPhone === rawName &&
      !/^[\d\s.\-,;/]+$/.test(rawPhone),
  );

  if (
    rawPhone &&
    !isNameCopiedPhone &&
    !isValidCustomerPhoneInput(rawPhone, {
      autoPrependZero: input.autoPrependZero,
    })
  ) {
    return {
      fullName: rawName,
      phone: rawPhone,
      hasError: true,
      errorMessage:
        'SĐT chưa hợp lệ (cần 10 chữ số, 9–11 số bắt đầu bằng 0, hoặc 2 SĐT cách nhau bởi dấu , ; /).',
    };
  }

  const normalizedPhone = rawPhone
    ? isNameCopiedPhone
      ? rawPhone
      : normalizeCustomerPhoneInput(rawPhone, {
          autoPrependZero: input.autoPrependZero,
        })
    : input.allowEmptyPhone
      ? ''
      : rawName;
  const resolvedFullName = rawName || normalizedPhone;

  return {
    fullName: resolvedFullName,
    phone: normalizedPhone,
    hasError: false,
  };
}

export function customerPhoneMatchesQuery(
  customerPhone: string,
  queryPhone: string,
): boolean {
  const cleanCust = normalizeCustomerPhoneInput(customerPhone);
  const cleanQuery = normalizeCustomerPhoneInput(queryPhone);
  if (!cleanCust || !cleanQuery) return false;
  if (cleanCust === cleanQuery) return true;
  if (!/^[\d\s.\-,;/]+$/.test(cleanCust) || !/^[\d\s.\-,;/]+$/.test(cleanQuery)) {
    return cleanCust.toLowerCase() === cleanQuery.toLowerCase();
  }
  const custTokens = splitPhoneTokens(cleanCust);
  const queryTokens = splitPhoneTokens(cleanQuery);
  return queryTokens.some((qt) => custTokens.includes(qt));
}

const VN_SHORT_WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'] as const;

function pad2Digits(value: number): string {
  return String(value).padStart(2, '0');
}

export function resolveValidDate(input: Date | string | number): Date | null {
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? null : input;
  }
  if (typeof input === 'number') {
    const d = new Date(input);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const raw = String(input ?? '').trim();
  if (!raw) return null;

  // Legacy "DD/MM/YYYY, HH:mm" or "HH:mm DD/MM/YYYY" (must run BEFORE Date.parse so 5/2/2026 isn't misread as May 2)
  const vnMatch = raw.match(
    /(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[\s,]+(\d{1,2}):(\d{2}))?/,
  );
  if (vnMatch) {
    const day = Number(vnMatch[1]);
    const month = Number(vnMatch[2]) - 1;
    const year = Number(vnMatch[3]);
    const timeBefore = raw.match(/^(\d{1,2}):(\d{2})\s+\d{1,2}\//);
    const hour = timeBefore
      ? Number(timeBefore[1])
      : vnMatch[4]
        ? Number(vnMatch[4])
        : 0;
    const minute = timeBefore
      ? Number(timeBefore[2])
      : vnMatch[5]
        ? Number(vnMatch[5])
        : 0;
    const d = new Date(year, month, day, hour, minute, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // Format "tMM/DD [T2..CN] [HH:mm]"
  const compactMatch = raw.match(
    /^t(\d{1,2})\/(\d{1,2})(?:\s+(?:CN|T[2-7]))?(?:\s+(\d{1,2}):(\d{2}))?/i,
  );
  if (compactMatch) {
    const nowYear = new Date().getFullYear();
    const month = Number(compactMatch[1]) - 1;
    const day = Number(compactMatch[2]);
    const hour = compactMatch[3] ? Number(compactMatch[3]) : 0;
    const minute = compactMatch[4] ? Number(compactMatch[4]) : 0;
    const d = new Date(nowYear, month, day, hour, minute, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const isoTime = Date.parse(raw);
  if (!Number.isNaN(isoTime)) {
    return new Date(isoTime);
  }

  return null;
}

export function formatShortMonthDay(input: Date | string | number): string {
  const d = resolveValidDate(input);
  if (!d) return typeof input === 'string' ? input : '';
  return `t${pad2Digits(d.getMonth() + 1)}/${pad2Digits(d.getDate())}`;
}

export function formatDateWithWeekday(input: Date | string | number): string {
  const d = resolveValidDate(input);
  if (!d) return typeof input === 'string' ? input : '';
  const weekday = VN_SHORT_WEEKDAYS[d.getDay()] ?? '';
  return `t${pad2Digits(d.getMonth() + 1)}/${pad2Digits(d.getDate())} ${weekday}`;
}

export function formatDateTime24hWithWeekday(
  input: Date | string | number,
): string {
  const d = resolveValidDate(input);
  if (!d) return typeof input === 'string' ? input : '';
  const weekday = VN_SHORT_WEEKDAYS[d.getDay()] ?? '';
  const hh = pad2Digits(d.getHours());
  const min = pad2Digits(d.getMinutes());
  return `t${pad2Digits(d.getMonth() + 1)}/${pad2Digits(d.getDate())} ${weekday} ${hh}:${min}`;
}

export function formatDisplayDateTime(
  isoString?: unknown,
  fallbackDisplay?: string,
): string {
  if (typeof isoString === 'string' && isoString.trim()) {
    const parsed = resolveValidDate(isoString);
    if (parsed) {
      return formatDateTime24hWithWeekday(parsed);
    }
    return isoString;
  }
  const cleanFallback = (fallbackDisplay ?? '').trim();
  if (!cleanFallback) return '';
  const parsedFallback = resolveValidDate(cleanFallback);
  if (parsedFallback) {
    const hasTime = /\d{1,2}:\d{2}/.test(cleanFallback);
    return hasTime
      ? formatDateTime24hWithWeekday(parsedFallback)
      : formatDateWithWeekday(parsedFallback);
  }
  return cleanFallback;
}

export interface EffectiveSellingPackOption {
  label: string;
  factor: number;
  sellingPrice: number;
  hasCustomSellingPrice: boolean;
}

export function getEffectiveSellingPackOptions(
  product: Pick<
    Product,
    'price' | 'baseUnit' | 'unit' | 'conversionRate' | 'purchasePackOptions'
  >,
): EffectiveSellingPackOption[] {
  const basePrice = Math.max(0, Math.round(Number(product.price) || 0));
  const baseLabel = product.baseUnit?.trim() || product.unit?.trim() || 'Cái';
  const configuredRaw = Array.isArray(product.purchasePackOptions)
    ? product.purchasePackOptions
    : [];

  if (configuredRaw.length > 0) {
    const seen = new Set<string>();
    const normalized: EffectiveSellingPackOption[] = [];
    for (const entry of configuredRaw) {
      if (!entry || typeof entry !== 'object') continue;
      const factor = Number(entry.factor);
      if (!Number.isFinite(factor) || factor <= 0) continue;
      const roundedFactor = Number(factor.toFixed(2));
      const label =
        typeof entry.label === 'string' && entry.label.trim()
          ? entry.label.trim()
          : baseLabel;
      const key = `${label.toLowerCase()}__${roundedFactor}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const rec = entry as PurchasePackOption & { selling_price?: unknown };
      const rawCustom = rec.sellingPrice ?? rec.selling_price;
      const parsedCustom =
        rawCustom !== null && rawCustom !== undefined && rawCustom !== ''
          ? Number(rawCustom)
          : NaN;
      const hasCustom = Number.isFinite(parsedCustom) && parsedCustom > 0;
      const resolvedPrice = hasCustom
        ? Math.round(parsedCustom)
        : roundedFactor === 1
          ? basePrice
          : Math.max(0, Math.round(basePrice * roundedFactor));

      normalized.push({
        label,
        factor: roundedFactor,
        sellingPrice: resolvedPrice,
        hasCustomSellingPrice: hasCustom,
      });
    }
    if (normalized.length > 0) {
      return normalized.sort(
        (a, b) => a.factor - b.factor || a.label.localeCompare(b.label, 'vi'),
      );
    }
  }

  const conv = Number(product.conversionRate ?? 1);
  const packLabel = product.unit?.trim();
  if (
    Number.isFinite(conv) &&
    conv > 1 &&
    packLabel &&
    packLabel !== baseLabel
  ) {
    const cleanConv = Number(conv.toFixed(2));
    return [
      {
        label: baseLabel,
        factor: 1,
        sellingPrice: basePrice,
        hasCustomSellingPrice: false,
      },
      {
        label: packLabel,
        factor: cleanConv,
        sellingPrice: Math.max(0, Math.round(basePrice * cleanConv)),
        hasCustomSellingPrice: false,
      },
    ];
  }

  const singleLabel = packLabel || baseLabel;
  return [
    {
      label: singleLabel,
      factor: 1,
      sellingPrice: basePrice,
      hasCustomSellingPrice: false,
    },
  ];
}

export function resolveSellingPackOption(
  product: Pick<
    Product,
    'price' | 'baseUnit' | 'unit' | 'conversionRate' | 'purchasePackOptions'
  >,
  preferredUnitLabel?: string | null,
  preferredFactor?: number | null,
): EffectiveSellingPackOption {
  const options = getEffectiveSellingPackOptions(product);
  const cleanLabel = (preferredUnitLabel ?? '').trim().toLowerCase();
  if (cleanLabel) {
    const exactMatch = options.find(
      (opt) => opt.label.trim().toLowerCase() === cleanLabel,
    );
    if (exactMatch) return exactMatch;
  }
  if (
    preferredFactor !== null &&
    preferredFactor !== undefined &&
    Number.isFinite(Number(preferredFactor)) &&
    Number(preferredFactor) > 0
  ) {
    const cleanFac = Number(Number(preferredFactor).toFixed(2));
    const factorMatch = options.find(
      (opt) => Math.abs(opt.factor - cleanFac) < 0.01,
    );
    if (factorMatch) return factorMatch;
  }
  return options[0];
}

export function resolveSellingPackUnitPrice(
  product: Pick<
    Product,
    'price' | 'baseUnit' | 'unit' | 'conversionRate' | 'purchasePackOptions'
  >,
  pack?: Pick<PurchasePackOption, 'label' | 'factor' | 'sellingPrice'> | null,
): number {
  const basePrice = Math.max(0, Math.round(Number(product.price) || 0));
  if (!pack) return basePrice;
  const rawCustom = pack.sellingPrice;
  if (
    rawCustom !== null &&
    rawCustom !== undefined &&
    Number.isFinite(Number(rawCustom)) &&
    Number(rawCustom) > 0
  ) {
    return Math.round(Number(rawCustom));
  }
  const factor = Math.max(0.01, Number(pack.factor) || 1);
  return factor === 1 ? basePrice : Math.max(0, Math.round(basePrice * factor));
}


