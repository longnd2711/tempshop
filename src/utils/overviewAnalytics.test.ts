import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  CashVoucherRecord,
  CustomerRecord,
  OrderRecord,
  Product,
  PurchaseOrderRecord,
  SupplierRecord,
} from '../types/shop';
import {
  computeOverviewMetrics,
  isOrderIncludedInAccountingMode,
  resolveOverviewDateRange,
} from './overviewAnalytics';

const NOW = new Date(2026, 4, 15, 14, 0, 0); // 15/05/2026 14:00

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: 'p1',
    sku: 'VO-96',
    name: 'Vở 96 trang',
    category: 'Vở',
    categoryLabel: 'Vở',
    price: 10000,
    costPrice: 6000,
    unit: 'Quyển',
    baseUnit: 'Quyển',
    conversionRate: 1,
    stock: 20,
    minStock: 10,
    popularRank: 1,
    variants: ['Tiêu chuẩn'],
    image: '',
    description: '',
  },
  {
    id: 'p2',
    sku: 'BUT-01',
    name: 'Bút bi xanh',
    category: 'Bút',
    categoryLabel: 'Bút',
    price: 5000,
    costPrice: 3000,
    unit: 'Cây',
    baseUnit: 'Cây',
    conversionRate: 1,
    stock: 3, // below minStock (5)
    minStock: 5,
    popularRank: 2,
    variants: ['Tiêu chuẩn'],
    image: '',
    description: '',
  },
  {
    id: 'p3',
    sku: 'THUOC-01',
    name: 'Thước kẻ 20cm',
    category: 'Dụng cụ',
    categoryLabel: 'Dụng cụ',
    price: 8000,
    costPrice: 4000,
    unit: 'Cái',
    baseUnit: 'Cái',
    conversionRate: 1,
    stock: 0, // out-of-stock & below minStock (2)
    minStock: 2,
    popularRank: 3,
    variants: ['Tiêu chuẩn'],
    image: '',
    description: '',
  },
];

const SAMPLE_CUSTOMERS: CustomerRecord[] = [
  {
    id: 'c1',
    phone: '0911111111',
    fullName: 'Chị Lan',
    defaultAddress: 'CT2',
    notes: '',
    totalOrders: 2,
    totalSpent: 300000,
    lastOrderAt: '15/05/2026',
  },
  {
    id: 'c2',
    phone: '0922222222',
    fullName: 'Trường MN Green',
    defaultAddress: 'Green Star',
    notes: '',
    totalOrders: 1,
    totalSpent: 500000,
    lastOrderAt: '14/05/2026',
  },
];

const SAMPLE_SUPPLIERS: SupplierRecord[] = [
  {
    id: 's1',
    name: 'NPP Hồng Hà',
    phone: '0988888888',
    address: 'Hà Nội',
    notes: '',
  },
];

const SAMPLE_ORDERS: OrderRecord[] = [
  // Retail confirmed + paid this month (using snapshot costPrice = 5500, different from current product costPrice = 6000)
  {
    id: 'o1',
    orderCode: 'DH-01',
    customerId: 'c1',
    createdAt: '15/05/2026, 09:00',
    createdAtIso: '2026-05-15T09:00:00.000+07:00',
    customerName: 'Chị Lan',
    phone: '0911111111',
    address: 'CT2',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'cash',
    items: [
      {
        productId: 'p1',
        sku: 'VO-96',
        name: 'Vở 96 trang',
        categoryLabel: 'Vở',
        unit: 'Quyển',
        variant: 'Tiêu chuẩn',
        unitPrice: 10000,
        costPrice: 5500,
        quantity: 10,
        conversionFactor: 1,
        image: '',
      },
    ],
    subtotal: 100000,
    shippingFee: 0,
    paidAmount: 100000,
    total: 100000,
    status: 'completed',
    isConfirmed: true,
    isDelivered: true,
    isPaid: true,
    orderType: 'retail',
  },
  // Wholesale confirmed, unpaid (debt = 200,000), without costPrice snapshot -> fallback to product costPrice * conv
  {
    id: 'o2',
    orderCode: 'WS-01',
    customerId: 'c2',
    createdAt: '14/05/2026, 10:00',
    createdAtIso: '2026-05-14T10:00:00.000+07:00',
    customerName: 'Trường MN Green',
    phone: '0922222222',
    address: 'Green Star',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    items: [
      {
        productId: 'p2',
        sku: 'BUT-01',
        name: 'Bút bi xanh',
        categoryLabel: 'Bút',
        unit: 'Hộp',
        variant: 'Tiêu chuẩn',
        unitPrice: 50000,
        quantity: 4,
        conversionFactor: 10, // 4 * 10 * 3000 = 120,000
        image: '',
      },
    ],
    subtotal: 200000,
    shippingFee: 0,
    paidAmount: 0,
    total: 200000,
    status: 'confirmed',
    isConfirmed: true,
    isDelivered: false,
    isPaid: false,
    orderType: 'wholesale',
  },
  // Pending order (excluded in both modes, counted in live action queue)
  {
    id: 'o3',
    orderCode: 'DH-02',
    customerId: 'c1',
    createdAt: '15/05/2026, 11:00',
    createdAtIso: '2026-05-15T11:00:00.000+07:00',
    customerName: 'Chị Lan',
    phone: '0911111111',
    address: 'CT2',
    note: '',
    deliveryMethod: 'pickup',
    paymentMethod: 'cash',
    items: [
      {
        productId: 'p1',
        sku: 'VO-96',
        name: 'Vở 96 trang',
        categoryLabel: 'Vở',
        unit: 'Quyển',
        variant: 'Tiêu chuẩn',
        unitPrice: 10000,
        quantity: 5,
        image: '',
      },
    ],
    subtotal: 50000,
    shippingFee: 0,
    paidAmount: 0,
    total: 50000,
    status: 'pending',
    isConfirmed: false,
    isDelivered: false,
    isPaid: false,
    orderType: 'retail',
  },
  // Cancelled order (excluded from revenue and queue)
  {
    id: 'o4',
    orderCode: 'DH-03',
    customerId: 'c1',
    createdAt: '13/05/2026, 10:00',
    createdAtIso: '2026-05-13T10:00:00.000+07:00',
    customerName: 'Chị Lan',
    phone: '0911111111',
    address: 'CT2',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'transfer',
    items: [],
    subtotal: 90000,
    shippingFee: 0,
    paidAmount: 0,
    total: 90000,
    status: 'cancelled',
    isConfirmed: true,
    isDelivered: false,
    isPaid: false,
    orderType: 'retail',
  },
  // Previous month completed order for % change check
  {
    id: 'o5',
    orderCode: 'DH-PREV',
    customerId: 'c1',
    createdAt: '10/04/2026, 10:00',
    createdAtIso: '2026-04-10T10:00:00.000+07:00',
    customerName: 'Chị Lan',
    phone: '0911111111',
    address: 'CT2',
    note: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'cash',
    items: [
      {
        productId: 'p1',
        sku: 'VO-96',
        name: 'Vở 96 trang',
        categoryLabel: 'Vở',
        unit: 'Quyển',
        variant: 'Tiêu chuẩn',
        unitPrice: 10000,
        costPrice: 6000,
        quantity: 15,
        image: '',
      },
    ],
    subtotal: 150000,
    shippingFee: 0,
    paidAmount: 150000,
    total: 150000,
    status: 'completed',
    isConfirmed: true,
    isDelivered: true,
    isPaid: true,
    orderType: 'retail',
  },
];

const SAMPLE_PURCHASES: PurchaseOrderRecord[] = [
  {
    id: 'po1',
    poCode: 'NH-0510-HH',
    supplierId: 's1',
    supplierName: 'NPP Hồng Hà',
    note: '',
    extraFees: [{ label: 'Gửi xe', amount: 15000 }],
    extraFeeTotal: 15000,
    totalAmount: 500000,
    paidAmount: 300000,
    isPaid: false,
    itemCount: 1,
    createdByEmail: 'admin@shop.vn',
    importedAt: '10/05/2026, 15:00',
    importedAtIso: '2026-05-10T15:00:00.000+07:00',
    items: [],
  },
];

const SAMPLE_VOUCHERS: CashVoucherRecord[] = [
  {
    id: 'v1',
    voucherCode: 'PT-AUTO-DH-01',
    voucherType: 'receipt',
    category: 'sales_income',
    amount: 100000,
    paymentMethod: 'cash',
    orderId: 'o1',
    relatedCode: 'DH-01',
    counterpartyName: 'Chị Lan',
    note: '',
    voucherDate: '15/05/2026, 09:00',
    voucherDateIso: '2026-05-15T09:00:00.000+07:00',
    createdByEmail: 'admin@shop.vn',
  },
  {
    id: 'v2',
    voucherCode: 'PT-0515-01',
    voucherType: 'receipt',
    category: 'other_income',
    amount: 30000,
    paymentMethod: 'transfer',
    relatedCode: '',
    counterpartyName: 'Bán phế liệu',
    note: '',
    voucherDate: '15/05/2026, 10:00',
    voucherDateIso: '2026-05-15T10:00:00.000+07:00',
    createdByEmail: 'admin@shop.vn',
  },
  {
    id: 'v3',
    voucherCode: 'PC-0515-01',
    voucherType: 'payment',
    category: 'shipping_fee',
    amount: 20000,
    paymentMethod: 'cash',
    relatedCode: '',
    counterpartyName: 'Shipper',
    note: '',
    voucherDate: '15/05/2026, 11:00',
    voucherDateIso: '2026-05-15T11:00:00.000+07:00',
    createdByEmail: 'admin@shop.vn',
  },
  {
    id: 'v4',
    voucherCode: 'PC-0515-02',
    voucherType: 'payment',
    category: 'operating_expense',
    amount: 25000,
    paymentMethod: 'transfer',
    relatedCode: '',
    counterpartyName: 'Điện nước',
    note: '',
    voucherDate: '15/05/2026, 12:00',
    voucherDateIso: '2026-05-15T12:00:00.000+07:00',
    createdByEmail: 'admin@shop.vn',
  },
  {
    id: 'v5',
    voucherCode: 'PC-0515-03',
    voucherType: 'payment',
    category: 'customer_refund',
    amount: 10000,
    paymentMethod: 'cash',
    relatedCode: '',
    counterpartyName: 'Chị Lan',
    note: '',
    voucherDate: '15/05/2026, 12:30',
    voucherDateIso: '2026-05-15T12:30:00.000+07:00',
    createdByEmail: 'admin@shop.vn',
  },
];

test('isOrderIncludedInAccountingMode separates confirmed vs paid orders and excludes cancelled/pending', () => {
  assert.equal(isOrderIncludedInAccountingMode(SAMPLE_ORDERS[0], 'confirmed'), true);
  assert.equal(isOrderIncludedInAccountingMode(SAMPLE_ORDERS[0], 'paid'), true);

  // Confirmed & unpaid wholesale order
  assert.equal(isOrderIncludedInAccountingMode(SAMPLE_ORDERS[1], 'confirmed'), true);
  assert.equal(isOrderIncludedInAccountingMode(SAMPLE_ORDERS[1], 'paid'), false);

  // Pending & cancelled excluded in both modes
  assert.equal(isOrderIncludedInAccountingMode(SAMPLE_ORDERS[2], 'confirmed'), false);
  assert.equal(isOrderIncludedInAccountingMode(SAMPLE_ORDERS[2], 'paid'), false);
  assert.equal(isOrderIncludedInAccountingMode(SAMPLE_ORDERS[3], 'confirmed'), false);
  assert.equal(isOrderIncludedInAccountingMode(SAMPLE_ORDERS[3], 'paid'), false);
});

test('computeOverviewMetrics computes revenue split, snapshot COGS, expenses, cashflow, debt, inventory, and queue accurately', () => {
  const confirmedMetrics = computeOverviewMetrics({
    orders: SAMPLE_ORDERS,
    purchaseOrders: SAMPLE_PURCHASES,
    vouchers: SAMPLE_VOUCHERS,
    products: SAMPLE_PRODUCTS,
    customers: SAMPLE_CUSTOMERS,
    suppliers: SAMPLE_SUPPLIERS,
    preset: 'month',
    accountingMode: 'confirmed',
    now: NOW,
  });

  // Net Revenue = o1 (100,000 retail) + o2 (200,000 wholesale) = 300,000
  assert.equal(confirmedMetrics.netRevenue, 300000);
  assert.equal(confirmedMetrics.retailRevenue, 100000);
  assert.equal(confirmedMetrics.wholesaleRevenue, 200000);
  assert.equal(confirmedMetrics.prevNetRevenue, 150000);
  assert.equal(confirmedMetrics.revenueChangePercent, 100);

  // COGS = o1 (10 * 5500 snapshot = 55,000) + o2 (4 * 10 * 3000 fallback = 120,000) = 175,000
  assert.equal(confirmedMetrics.cogs, 175000);
  assert.equal(confirmedMetrics.grossProfit, 125000);
  assert.equal(confirmedMetrics.grossMarginPercent, 41.7);

  // Operating expenses = shipping (20,000) + operating (25,000) + PO extra fee (15,000) = 60,000
  assert.equal(confirmedMetrics.operatingExpenses, 60000);
  assert.equal(confirmedMetrics.otherIncome, 30000);
  assert.equal(confirmedMetrics.customerRefunds, 10000);
  // Estimated net profit = 125,000 + 30,000 - 60,000 - 10,000 = 85,000
  assert.equal(confirmedMetrics.estimatedNetProfit, 85000);

  // Cashbook balances:
  // Cash: +100,000 -20,000 -10,000 = 70,000
  // Transfer: +30,000 -25,000 = 5,000
  assert.equal(confirmedMetrics.allTimeCashBalance, 70000);
  assert.equal(confirmedMetrics.allTimeTransferBalance, 5000);
  assert.equal(confirmedMetrics.allTimeTotalFund, 75000);
  assert.equal(confirmedMetrics.periodNetCashflow, 75000);

  // Receivable = o2 (200,000; pending o3 excluded) = 200,000
  assert.equal(confirmedMetrics.totalReceivable, 200000);
  assert.equal(confirmedMetrics.indebtedCustomerCount, 1);
  assert.equal(confirmedMetrics.topCustomerDebtors[0].customerId, 'c2');
  assert.equal(confirmedMetrics.topCustomerDebtors[0].debtAmount, 200000);

  // Payable = po1 (500,000 - 300,000 = 200,000)
  assert.equal(confirmedMetrics.totalPayable, 200000);
  assert.equal(confirmedMetrics.indebtedSupplierCount, 1);
  assert.equal(confirmedMetrics.topSupplierCreditors[0].supplierId, 's1');

  // Inventory value = 20*6000 + 3*3000 + 0*4000 = 129,000
  assert.equal(confirmedMetrics.totalInventoryValue, 129000);
  assert.equal(confirmedMetrics.belowMinStockCount, 2); // p2 & p3
  assert.equal(confirmedMetrics.outOfStockCount, 1); // p3

  // Action queue (excluding cancelled):
  // Unconfirmed: o3 -> 1
  // Undelivered: o2, o3 -> 2
  // Unpaid orders: o2, o3 -> 2
  // Unpaid POs: po1 -> 1
  assert.equal(confirmedMetrics.unconfirmedOrdersCount, 1);
  assert.equal(confirmedMetrics.undeliveredOrdersCount, 2);
  assert.equal(confirmedMetrics.unpaidOrdersCount, 2);
  assert.equal(confirmedMetrics.unpaidPurchaseOrdersCount, 1);

  // Paid accounting mode excludes o2
  const paidMetrics = computeOverviewMetrics({
    orders: SAMPLE_ORDERS,
    purchaseOrders: SAMPLE_PURCHASES,
    vouchers: SAMPLE_VOUCHERS,
    products: SAMPLE_PRODUCTS,
    customers: SAMPLE_CUSTOMERS,
    suppliers: SAMPLE_SUPPLIERS,
    preset: 'month',
    accountingMode: 'paid',
    now: NOW,
  });
  assert.equal(paidMetrics.netRevenue, 100000);
  assert.equal(paidMetrics.cogs, 55000);
  assert.equal(paidMetrics.grossProfit, 45000);
});

test('resolveOverviewDateRange selects appropriate chart granularities', () => {
  assert.equal(resolveOverviewDateRange('today', '', '', NOW).granularity, 'hour');
  assert.equal(resolveOverviewDateRange('7d', '', '', NOW).granularity, 'day');
  assert.equal(resolveOverviewDateRange('month', '', '', NOW).granularity, 'day');
  assert.equal(resolveOverviewDateRange('quarter', '', '', NOW).granularity, 'month');
  assert.equal(resolveOverviewDateRange('year', '', '', NOW).granularity, 'month');
  assert.equal(
    resolveOverviewDateRange('custom', '2026-05-01', '2026-05-10', NOW).granularity,
    'day',
  );
  assert.equal(
    resolveOverviewDateRange('custom', '2026-05-10', '2026-05-01', NOW).customInvalid,
    true,
  );
});
