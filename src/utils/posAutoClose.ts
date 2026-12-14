import { upsertPosCustomerInSupabase } from '../lib/supabaseAdmin';
import type {
  CustomerRecord,
  OrderRecord,
  PosDraftTab,
  UserRole,
} from '../types/shop';
import {
  getOrderPaidAmount,
  getOrderPermissionLockReason,
} from './adminLogic';
import {
  buildOrderRecordFromPosTab,
  closePosTab,
  resolvePosTabAutoCloseAction,
  type PosTabAutoCloseAction,
} from './posLogic';
import {
  customerPhoneMatchesQuery,
  isValidCustomerPhoneInput,
  normalizeCustomerPhoneInput,
} from './shopLogic';

export interface AutoCloseExpiredPosTabOutcome {
  tabId: string;
  orderCode: string;
  action: Exclude<PosTabAutoCloseAction, 'skip'>;
  synced: boolean;
  errorMessage?: string;
}

export async function processExpiredPosTab(params: {
  tab: PosDraftTab;
  orders: OrderRecord[];
  customers: CustomerRecord[];
  userRole?: UserRole;
  onCreateOrder: (order: OrderRecord) => Promise<{
    synced: boolean;
    order?: OrderRecord;
    errorMessage?: string;
  }>;
  onUpdateOrder?: (order: OrderRecord) => Promise<{
    synced: boolean;
    order?: OrderRecord;
    errorMessage?: string;
  }>;
  onRefreshCustomers?: () => Promise<void> | void;
}): Promise<AutoCloseExpiredPosTabOutcome | null> {
  const {
    tab,
    orders,
    customers,
    userRole,
    onCreateOrder,
    onUpdateOrder,
    onRefreshCustomers,
  } = params;

  const sourceOrder =
    tab.sourceOrderId || tab.sourceOrderCode
      ? orders.find(
          (o) =>
            (tab.sourceOrderId && o.id === tab.sourceOrderId) ||
            (tab.sourceOrderCode && o.orderCode === tab.sourceOrderCode),
        ) ?? null
      : null;

  const lockReason =
    tab.sourceOrderCode || tab.sourceOrderId
      ? getOrderPermissionLockReason(
          userRole,
          sourceOrder ?? {
            isConfirmed: tab.isConfirmed,
            isDelivered: tab.isDelivered,
            isPaid: tab.isPaid,
            createdAtIso: tab.createdAtIso,
          },
        )
      : null;

  const action = resolvePosTabAutoCloseAction({
    tab,
    sourceOrder,
    isLocked: Boolean(lockReason),
  });

  if (action === 'skip') {
    return null;
  }

  const displayOrderCode = tab.sourceOrderCode || tab.orderCode;
  if (action !== 'save_and_close') {
    return {
      tabId: tab.id,
      orderCode: displayOrderCode,
      action,
      synced: true,
    };
  }

  let tabWithCustomer = tab;
  let customerError: string | undefined;

  const cleanName = tab.customerName.trim();
  const cleanPhone = normalizeCustomerPhoneInput(tab.phone);
  const cleanAddress = tab.address.trim();
  const isAnonymousWalkIn =
    !cleanPhone && cleanName.toLowerCase() === 'khách lẻ';
  const hasPersistableCustomer =
    Boolean(cleanName || cleanPhone) &&
    !isAnonymousWalkIn &&
    (!cleanPhone || isValidCustomerPhoneInput(tab.phone));

  if (hasPersistableCustomer) {
    const matchedCustomer =
      (tab.customerId
        ? customers.find((c) => c.id === tab.customerId)
        : undefined) ??
      (cleanPhone.length >= 4
        ? customers.find(
            (c) =>
              c.phone === cleanPhone ||
              customerPhoneMatchesQuery(c.phone, cleanPhone),
          )
        : undefined);

    const resolvedPhone = cleanPhone || cleanName;
    const resolvedName = cleanName || resolvedPhone;

    const customerRes = await upsertPosCustomerInSupabase({
      customerId: tab.customerId ?? matchedCustomer?.id ?? null,
      fullName: resolvedName,
      phone: resolvedPhone,
      address: cleanAddress,
    });
    if (customerRes.customer) {
      tabWithCustomer = {
        ...tab,
        customerId: customerRes.customer.id,
      };
    } else if (customerRes.errorMessage) {
      customerError = customerRes.errorMessage;
    }
  }

  const draftOrder = buildOrderRecordFromPosTab(tabWithCustomer, {
    markConfirmedAndPaid: false,
  });
  const orderRecord: OrderRecord = {
    ...draftOrder,
    paidAmount: draftOrder.isPaid
      ? draftOrder.total
      : sourceOrder
        ? Math.min(draftOrder.total, getOrderPaidAmount(sourceOrder))
        : 0,
  };

  const isEditingExistingOrder = Boolean(
    tabWithCustomer.sourceOrderCode && onUpdateOrder,
  );
  const saveRes = isEditingExistingOrder
    ? await onUpdateOrder!(orderRecord)
    : await onCreateOrder(orderRecord);

  if (saveRes.synced) {
    await onRefreshCustomers?.();
  }

  const finalOrderCode =
    saveRes.order?.orderCode || orderRecord.orderCode || displayOrderCode;

  return {
    tabId: tab.id,
    orderCode: finalOrderCode,
    action: 'save_and_close',
    synced: saveRes.synced,
    errorMessage: saveRes.errorMessage || customerError,
  };
}

export function closeProcessedPosTabs(params: {
  tabs: PosDraftTab[];
  activeTabId: string;
  closedTabIds: string[];
  orders: OrderRecord[];
  now?: Date;
}): {
  tabs: PosDraftTab[];
  activeTabId: string;
} {
  const { tabs, activeTabId, closedTabIds, orders, now = new Date() } = params;
  let nextTabs = tabs;
  let nextActiveId = activeTabId;

  for (const tabId of closedTabIds) {
    if (!nextTabs.some((t) => t.id === tabId)) continue;
    const existingCodes = [
      ...orders.map((o) => o.orderCode),
      ...nextTabs.map((t) => t.orderCode),
    ];
    const closedState = closePosTab(
      nextTabs,
      nextActiveId,
      tabId,
      now,
      1,
      existingCodes,
    );
    nextTabs = closedState.tabs;
    nextActiveId = closedState.activeTabId;
  }

  return {
    tabs: nextTabs,
    activeTabId: nextActiveId,
  };
}

export function formatPosAutoCloseSummaryMessage(
  outcomes: AutoCloseExpiredPosTabOutcome[],
): { type: 'success' | 'warning'; text: string } | null {
  if (outcomes.length === 0) return null;

  if (outcomes.length === 1) {
    const item = outcomes[0];
    if (item.action === 'save_and_close') {
      if (item.synced) {
        return {
          type: 'success',
          text: `Đơn ${item.orderCode} đã tự động lưu tình trạng và đóng do mở quá 5 phút không thao tác để tránh tác động nhầm đơn.`,
        };
      }
      return {
        type: 'warning',
        text: `Đơn ${item.orderCode} đã tự động lưu tạm trên máy và đóng do mở quá 5 phút không thao tác (chưa đồng bộ Supabase${item.errorMessage ? `: ${item.errorMessage}` : ''}).`,
      };
    }
    if (item.action === 'close_readonly') {
      return {
        type: 'warning',
        text: `Đơn ${item.orderCode} (chế độ chỉ xem) đã tự động đóng do mở quá 5 phút để tránh tác động nhầm đơn.`,
      };
    }
    if (item.action === 'close_unchanged') {
      return {
        type: 'success',
        text: `Đơn ${item.orderCode} không có thay đổi mới và đã tự động đóng do mở quá 5 phút để tránh tác động nhầm đơn.`,
      };
    }
    return {
      type: 'warning',
      text: `Tab đơn ${item.orderCode} (chưa có sản phẩm) đã tự động đóng do mở quá 5 phút không thao tác để tránh tác động nhầm đơn.`,
    };
  }

  const savedCodes = outcomes
    .filter((o) => o.action === 'save_and_close')
    .map((o) => o.orderCode);
  const closedOnlyCodes = outcomes
    .filter((o) => o.action !== 'save_and_close')
    .map((o) => o.orderCode);
  const hasUnsynced = outcomes.some(
    (o) => o.action === 'save_and_close' && !o.synced,
  );

  const parts: string[] = [];
  if (savedCodes.length > 0) {
    parts.push(
      hasUnsynced
        ? `tự động lưu tạm & đóng ${savedCodes.length} đơn (${savedCodes.join(', ')})`
        : `tự động lưu tình trạng & đóng ${savedCodes.length} đơn (${savedCodes.join(', ')})`,
    );
  }
  if (closedOnlyCodes.length > 0) {
    parts.push(
      `tự động đóng ${closedOnlyCodes.length} đơn (${closedOnlyCodes.join(', ')})`,
    );
  }

  return {
    type: hasUnsynced ? 'warning' : 'success',
    text: `Đã ${parts.join(' và ')} do mở quá 5 phút không thao tác để tránh tác động nhầm đơn.`,
  };
}
