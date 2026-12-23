import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { getSupabaseClient } from './supabaseClient';
import { isValidUuid, removeOrdersFromStoredCache } from './supabaseOrders';
import { mapSupabaseRowToCategory, mapSupabaseRowToProduct } from './supabaseProducts';
import {
  derivePurchaseOrderStatus,
  filterCashVouchersForRole,
  generateVoucherCode,
  getPurchaseOrderRemainingDebt,
  normalizeExtraFees,
  sumExtraFees,
} from '../utils/adminLogic';
import {
  customerPhoneMatchesQuery,
  formatDisplayDateTime,
  normalizeCustomerPhoneInput,
  sortProductsByNewest,
} from '../utils/shopLogic';
import { mergeCustomerAddresses } from '../utils/posLogic';
import { DEFAULT_PRICE_TIERS } from '../utils/wholesaleLogic';
import type {
  AdminUser,
  CashVoucherCategory,
  CashVoucherPaymentMethod,
  CashVoucherRecord,
  CashVoucherType,
  CategoryNode,
  CustomerRecord,
  ExtraFeeItem,
  OrderRecord,
  PriceTierRecord,
  Product,
  ProductTierPriceRecord,
  PurchaseOrderItem,
  PurchaseOrderRecord,
  PurchaseOrderStatus,
  PurchasePackOption,
  StockMovementRecord,
  StockMovementType,
  SupplierRecord,
  UserProfileRecord,
  UserRole,
} from '../types/shop';

function getAdminConfig() {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
  const adminProductsTable =
    import.meta.env.VITE_SUPABASE_ADMIN_PRODUCTS_TABLE?.trim() || 'products';
  const categoriesTable =
    import.meta.env.VITE_SUPABASE_CATEGORIES_TABLE?.trim() || 'categories';
  const profilesTable =
    import.meta.env.VITE_SUPABASE_PROFILES_TABLE?.trim() || 'user_profiles';
  const purchaseOrdersTable =
    import.meta.env.VITE_SUPABASE_PURCHASE_ORDERS_TABLE?.trim() || 'purchase_orders';
  const purchaseItemsTable =
    import.meta.env.VITE_SUPABASE_PURCHASE_ITEMS_TABLE?.trim() ||
    'purchase_order_items';
  const customersTable =
    import.meta.env.VITE_SUPABASE_CUSTOMERS_TABLE?.trim() || 'customers';
  const suppliersTable =
    import.meta.env.VITE_SUPABASE_SUPPLIERS_TABLE?.trim() || 'suppliers';
  const ordersTable =
    import.meta.env.VITE_SUPABASE_ORDERS_TABLE?.trim() || 'orders';
  const cashVouchersTable =
    import.meta.env.VITE_SUPABASE_CASH_VOUCHERS_TABLE?.trim() || 'cash_vouchers';
  const priceTiersTable =
    import.meta.env.VITE_SUPABASE_PRICE_TIERS_TABLE?.trim() || 'price_tiers';
  const productTierPricesTable =
    import.meta.env.VITE_SUPABASE_PRODUCT_TIER_PRICES_TABLE?.trim() ||
    'product_tier_prices';

  return {
    supabaseUrl,
    supabaseAnonKey,
    adminProductsTable,
    categoriesTable,
    profilesTable,
    purchaseOrdersTable,
    purchaseItemsTable,
    customersTable,
    suppliersTable,
    ordersTable,
    cashVouchersTable,
    priceTiersTable,
    productTierPricesTable,
  };
}

function normalizeRole(value: unknown): UserRole {
  if (value === 'admin') return 'admin';
  if (value === 'manager') return 'manager';
  return 'staff';
}

function formatDateTimeDisplay(isoString: unknown): string {
  return formatDisplayDateTime(isoString);
}

async function resolveSessionUser(session: Session | null): Promise<AdminUser | null> {
  if (!session?.user) return null;

  const { supabaseUrl, supabaseAnonKey, profilesTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) return null;

  const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
  let role: UserRole = 'staff';
  let fullName = '';
  let phone = '';
  let notes = '';

  try {
    let { data, error } = await supabase
      .from(profilesTable)
      .select('role, full_name, phone, notes')
      .eq('user_id', session.user.id)
      .maybeSingle();

    if (error) {
      const fallback = await supabase
        .from(profilesTable)
        .select('role, full_name')
        .eq('user_id', session.user.id)
        .maybeSingle();
      data = fallback.data as typeof data;
      error = fallback.error;
    }

    if (!error && data) {
      const row = data as Record<string, unknown>;
      role = normalizeRole(row.role);
      fullName = String(row.full_name ?? '');
      phone = String(row.phone ?? '');
      notes = String(row.notes ?? '');
    }
  } catch {
    role = 'staff';
  }

  return {
    id: session.user.id,
    email: session.user.email ?? '',
    fullName,
    phone,
    notes,
    role,
  };
}

export async function getAdminSessionUser(): Promise<AdminUser | null> {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) return null;
  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data } = await supabase.auth.getSession();
    return await resolveSessionUser(data.session);
  } catch {
    return null;
  }
}

export function onAdminUserAuthChange(
  callback: (user: AdminUser | null) => void,
): () => void {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) return () => {};

  const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange(
    (_event: AuthChangeEvent, session: Session | null) => {
      void resolveSessionUser(session).then((resolved) => {
        callback(resolved);
      });
    },
  );
  return () => subscription.unsubscribe();
}

export async function signInAdminUser(
  email: string,
  password: string,
): Promise<{ user: AdminUser | null; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      user: null,
      errorMessage: 'Chưa cấu hình kết nối Supabase (.env).',
    };
  }
  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error || !data.session) {
      return {
        user: null,
        errorMessage:
          error?.message === 'Invalid login credentials'
            ? 'Email hoặc mật khẩu chưa đúng.'
            : error?.message ?? 'Không thể đăng nhập.',
      };
    }
    const resolved = await resolveSessionUser(data.session);
    return { user: resolved };
  } catch (err) {
    return {
      user: null,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi kết nối khi đăng nhập',
    };
  }
}

export async function signOutAdminUser(): Promise<void> {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) return;
  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    await supabase.auth.signOut();
  } catch {
    // Ignore signout errors
  }
}

export async function updateAdminUserPassword(
  newPassword: string,
): Promise<{ success: boolean; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { success: false, errorMessage: 'Chưa cấu hình Supabase.' };
  }
  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      return { success: false, errorMessage: error.message };
    }
    return { success: true };
  } catch (err) {
    return {
      success: false,
      errorMessage:
        err instanceof Error ? err.message : 'Không thể đổi mật khẩu.',
    };
  }
}

export function mapSupabaseCustomerRow(row: Record<string, unknown>): CustomerRecord {
  const lastOrderIso =
    typeof row.last_order_at === 'string'
      ? row.last_order_at
      : typeof row.updated_at === 'string'
        ? row.updated_at
        : undefined;

  return {
    id: String(row.id ?? ''),
    phone: String(row.phone ?? ''),
    fullName: String(row.full_name ?? ''),
    defaultAddress: String(row.default_address ?? ''),
    area: parseNullableText(row.area),
    customerGroup: parseNullableText(row.customer_group) ?? 'Khách lẻ',
    taxCode: parseNullableText(row.tax_code),
    bankAccount: parseNullableText(row.bank_account),
    bankName: parseNullableText(row.bank_name),
    email: parseNullableText(row.email),
    defaultPriceTierId: parseNullableText(row.default_price_tier_id),
    notes: String(row.notes ?? ''),
    totalOrders: Number(row.total_orders ?? 0),
    totalSpent: Number(row.total_spent ?? 0),
    lastOrderAt: lastOrderIso ? formatDateTimeDisplay(lastOrderIso) : '',
    lastOrderAtIso: lastOrderIso,
  };
}

export async function fetchAdminCustomers(): Promise<{
  customers: CustomerRecord[];
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey, customersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { customers: [], errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase
      .from(customersTable)
      .select('*')
      .order('last_order_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false });

    if (error) {
      return { customers: [], errorMessage: error.message };
    }

    return {
      customers: (data ?? []).map((row) =>
        mapSupabaseCustomerRow(row as Record<string, unknown>),
      ),
    };
  } catch (err) {
    return {
      customers: [],
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi tải danh sách khách hàng',
    };
  }
}

export interface UpsertCustomerInput {
  id?: string;
  phone: string;
  fullName: string;
  defaultAddress: string;
  area?: string | null;
  customerGroup?: string | null;
  taxCode?: string | null;
  bankAccount?: string | null;
  bankName?: string | null;
  email?: string | null;
  defaultPriceTierId?: string | null;
  notes: string;
  allowEmptyPhone?: boolean;
}

export async function upsertAdminCustomer(
  input: UpsertCustomerInput,
): Promise<{ customer?: CustomerRecord; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, customersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const rawName = input.fullName.trim();
    const rawPhone = normalizeCustomerPhoneInput(input.phone);
    const cleanPhone = rawPhone;
    const cleanName = rawName || cleanPhone;
    const cleanNullable = (val?: string | null) => {
      const trimmed = (val ?? '').trim();
      return trimmed.length > 0 ? trimmed : null;
    };

    const basePayload: Record<string, unknown> = {
      phone: cleanPhone,
      full_name: cleanName,
      default_address: input.defaultAddress.trim(),
      notes: input.notes.trim(),
    };

    const extendedPayload: Record<string, unknown> = {
      ...basePayload,
      area: cleanNullable(input.area),
      customer_group: cleanNullable(input.customerGroup) ?? 'Khách lẻ',
      tax_code: cleanNullable(input.taxCode),
      bank_account: cleanNullable(input.bankAccount),
      bank_name: cleanNullable(input.bankName),
      email: cleanNullable(input.email),
      default_price_tier_id: isValidUuid(input.defaultPriceTierId)
        ? input.defaultPriceTierId
        : null,
    };

    const runSave = (payloadToSend: Record<string, unknown>) =>
      (input.id
        ? supabase.from(customersTable).update(payloadToSend).eq('id', input.id)
        : supabase.from(customersTable).insert(payloadToSend)
      )
        .select()
        .single();

    let { data, error } = await runSave(extendedPayload);

    if (error && /default_price_tier_id/i.test(error.message)) {
      if (extendedPayload.default_price_tier_id === null) {
        const withoutTier = { ...extendedPayload };
        delete withoutTier.default_price_tier_id;
        const retryWithoutTier = await runSave(withoutTier);
        data = retryWithoutTier.data;
        error = retryWithoutTier.error;
      } else {
        return {
          errorMessage:
            'Bảng customers trên Supabase chưa có cột default_price_tier_id. Vui lòng chạy script db_creat/upgrade_schema_08.sql trong Supabase SQL Editor.',
        };
      }
    }

    if (
      error &&
      /area|customer_group|tax_code|bank_account|bank_name|email/i.test(
        error.message,
      )
    ) {
      const hasExtendedValues =
        extendedPayload.area !== null ||
        (extendedPayload.customer_group !== null &&
          extendedPayload.customer_group !== 'Khách lẻ') ||
        extendedPayload.tax_code !== null ||
        extendedPayload.bank_account !== null ||
        extendedPayload.bank_name !== null ||
        extendedPayload.email !== null;
      if (!hasExtendedValues) {
        const retry = await runSave(basePayload);
        data = retry.data;
        error = retry.error;
      } else {
        return {
          errorMessage:
            'Bảng customers trên Supabase chưa có các cột mở rộng (khu vực, nhóm khách, MST, tài khoản NH). Vui lòng chạy script db_creat/upgrade_schema_06.sql trong Supabase SQL Editor.',
        };
      }
    }

    if (error || !data) {
      if (error && /customers_phone_key/i.test(error.message)) {
        return {
          errorMessage:
            'Cần chạy script db_creat/upgrade_schema_13.sql trong Supabase SQL Editor để cho phép lưu nhiều khách hàng chưa có số điện thoại.',
        };
      }
      if (error && /uq_customers_nonempty_full_name/i.test(error.message)) {
        return {
          errorMessage:
            'Tên khách hàng này đã tồn tại (không phân biệt chữ hoa/thường và dấu cách thừa). Vui lòng chọn khách cũ hoặc đặt tên khác để phân biệt.',
        };
      }
      return { errorMessage: error?.message ?? 'Không thể lưu thông tin khách hàng.' };
    }
    return {
      customer: mapSupabaseCustomerRow(data as Record<string, unknown>),
    };
  } catch (err) {
    return {
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi lưu thông tin khách hàng',
    };
  }
}

export async function upsertPosCustomerInSupabase(input: {
  customerId?: string | null;
  fullName: string;
  phone: string;
  address: string;
}): Promise<{ customer?: CustomerRecord; errorMessage?: string }> {
  const rawName = input.fullName.trim();
  const rawPhone = normalizeCustomerPhoneInput(input.phone);
  const cleanAddress = input.address.trim();

  if (!rawName && !rawPhone) {
    return {};
  }
  const isAnonymousWalkIn =
    !rawPhone && rawName.toLowerCase() === 'khách lẻ';
  if (isAnonymousWalkIn) {
    return {};
  }
  const cleanPhone = rawPhone;
  const cleanName = rawName || cleanPhone;

  const { supabaseUrl, supabaseAnonKey, customersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    let existingRow: Record<string, unknown> | null = null;

    if (isValidUuid(input.customerId)) {
      const { data } = await supabase
        .from(customersTable)
        .select('*')
        .eq('id', input.customerId)
        .maybeSingle();
      if (data) {
        existingRow = data as Record<string, unknown>;
      }
    }

    if (!existingRow && cleanPhone) {
      const { data } = await supabase
        .from(customersTable)
        .select('*')
        .eq('phone', cleanPhone)
        .maybeSingle();
      if (data) {
        existingRow = data as Record<string, unknown>;
      } else if (/^[\d\s.\-,;/]+$/.test(cleanPhone)) {
        const { data: candidates } = await supabase
          .from(customersTable)
          .select('*')
          .neq('phone', '')
          .ilike('phone', `%${cleanPhone.split(/[,;/]+/)[0] || cleanPhone}%`)
          .limit(10);
        if (Array.isArray(candidates)) {
          const tokenMatch = candidates.find((row) =>
            customerPhoneMatchesQuery(
              String((row as Record<string, unknown>).phone ?? ''),
              cleanPhone,
            ),
          );
          if (tokenMatch) {
            existingRow = tokenMatch as Record<string, unknown>;
          }
        }
      }
    }

    if (!existingRow && !rawPhone && cleanName) {
      const { data } = await supabase
        .from(customersTable)
        .select('*')
        .eq('phone', '')
        .ilike('full_name', cleanName)
        .limit(1)
        .maybeSingle();
      if (data) {
        existingRow = data as Record<string, unknown>;
      }
    }

    if (existingRow && typeof existingRow.id === 'string') {
      const existingAddress =
        typeof existingRow.default_address === 'string'
          ? existingRow.default_address
          : '';
      const mergedAddress = cleanAddress
        ? mergeCustomerAddresses(existingAddress, cleanAddress)
        : existingAddress;

      const updatePayload: Record<string, unknown> = {};
      if (cleanName) updatePayload.full_name = cleanName;
      if (cleanPhone && !existingRow.phone) updatePayload.phone = cleanPhone;
      if (mergedAddress !== existingAddress) {
        updatePayload.default_address = mergedAddress;
      }

      if (Object.keys(updatePayload).length === 0) {
        return { customer: mapSupabaseCustomerRow(existingRow) };
      }

      const { data, error } = await supabase
        .from(customersTable)
        .update(updatePayload)
        .eq('id', existingRow.id)
        .select()
        .single();

      if (error || !data) {
        return {
          errorMessage: error?.message ?? 'Không thể cập nhật thông tin khách hàng.',
        };
      }
      return {
        customer: mapSupabaseCustomerRow(data as Record<string, unknown>),
      };
    }

    const mergedAddress = mergeCustomerAddresses('', cleanAddress);
    const { data, error } = await supabase
      .from(customersTable)
      .insert({
        phone: cleanPhone,
        full_name: cleanName,
        default_address: mergedAddress,
        notes: '',
      })
      .select()
      .single();

    if (error || !data) {
      if (error && /customers_phone_key/i.test(error.message)) {
        return {
          errorMessage:
            'Cần chạy script db_creat/upgrade_schema_13.sql trong Supabase SQL Editor để cho phép tạo nhiều khách hàng POS mới chưa có SĐT.',
        };
      }
      if (error && /uq_customers_nonempty_full_name/i.test(error.message)) {
        return {
          errorMessage:
            'Tên khách hàng này đã tồn tại trong danh sách khách hàng. Vui lòng chọn khách cũ hoặc đổi tên khác để phân biệt.',
        };
      }
      return {
        errorMessage: error?.message ?? 'Không thể lưu khách hàng mới.',
      };
    }

    return {
      customer: mapSupabaseCustomerRow(data as Record<string, unknown>),
    };
  } catch (err) {
    return {
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi lưu khách hàng POS',
    };
  }
}

export async function deleteCustomersToGuest(
  customerIds: string[],
): Promise<{ deletedCount: number; unlinkedOrders: number; errorMessage?: string }> {
  const cleanIds = Array.from(
    new Set(customerIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (cleanIds.length === 0) {
    return { deletedCount: 0, unlinkedOrders: 0 };
  }

  const { supabaseUrl, supabaseAnonKey, customersTable, ordersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { deletedCount: 0, unlinkedOrders: 0, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const rpcRes = await supabase.rpc('delete_customers_to_guest', {
      p_customer_ids: cleanIds,
    });

    if (!rpcRes.error && rpcRes.data) {
      const resData = rpcRes.data as Record<string, unknown>;
      return {
        deletedCount: Number(resData.deleted_count ?? cleanIds.length),
        unlinkedOrders: Number(resData.unlinked_orders ?? 0),
      };
    }

    // Fallback: unlink customer_id on orders while preserving customer_name, phone, address
    if (
      rpcRes.error &&
      /delete_customers_to_guest|function|schema cache/i.test(rpcRes.error.message)
    ) {
      const { error: unlinkErr } = await supabase
        .from(ordersTable)
        .update({ customer_id: null })
        .in('customer_id', cleanIds);
      if (unlinkErr) {
        return { deletedCount: 0, unlinkedOrders: 0, errorMessage: unlinkErr.message };
      }
      const { error: delErr } = await supabase
        .from(customersTable)
        .delete()
        .in('id', cleanIds);
      if (delErr) {
        return { deletedCount: 0, unlinkedOrders: 0, errorMessage: delErr.message };
      }
      return { deletedCount: cleanIds.length, unlinkedOrders: 0 };
    }

    return {
      deletedCount: 0,
      unlinkedOrders: 0,
      errorMessage: rpcRes.error?.message ?? 'Không thể xóa khách hàng đã chọn.',
    };
  } catch (err) {
    return {
      deletedCount: 0,
      unlinkedOrders: 0,
      errorMessage: err instanceof Error ? err.message : 'Lỗi xóa khách hàng',
    };
  }
}

export async function mergeCustomersInSupabase(input: {
  primaryId: string;
  duplicateIds: string[];
  merged: {
    phone: string;
    fullName: string;
    defaultAddress: string;
    area?: string | null;
    customerGroup?: string | null;
    taxCode?: string | null;
    bankAccount?: string | null;
    bankName?: string | null;
    email?: string | null;
    notes: string;
  };
}): Promise<{ customer?: CustomerRecord; movedOrders?: number; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, customersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase.rpc('merge_customers', {
      p_primary_id: input.primaryId,
      p_duplicate_ids: input.duplicateIds,
      p_merged: {
        phone: input.merged.phone.replace(/[\s.-]/g, '').trim(),
        full_name: input.merged.fullName.trim(),
        default_address: input.merged.defaultAddress.trim(),
        area: input.merged.area?.trim() || null,
        customer_group: input.merged.customerGroup?.trim() || 'Khách lẻ',
        tax_code: input.merged.taxCode?.trim() || null,
        bank_account: input.merged.bankAccount?.trim() || null,
        bank_name: input.merged.bankName?.trim() || null,
        email: input.merged.email?.trim() || null,
        notes: input.merged.notes.trim(),
      },
    });

    if (error) {
      if (/uq_customers_nonempty_full_name/i.test(error.message)) {
        return {
          errorMessage:
            'Tên khách hàng sau khi gộp đã trùng với một khách hàng khác. Vui lòng chọn tên khác hoặc gộp luôn khách hàng đó.',
        };
      }
      return {
        errorMessage: /merge_customers|function|schema cache/i.test(error.message)
          ? 'Chưa có hàm gộp khách hàng merge_customers trên Supabase. Vui lòng chạy script db_creat/upgrade_schema_06.sql trong Supabase SQL Editor.'
          : error.message,
      };
    }

    const resObj = (data ?? {}) as Record<string, unknown>;
    const movedOrders = Number(resObj.moved_orders ?? 0);

    const { data: refreshed } = await supabase
      .from(customersTable)
      .select('*')
      .eq('id', input.primaryId)
      .maybeSingle();

    return {
      customer: refreshed
        ? mapSupabaseCustomerRow(refreshed as Record<string, unknown>)
        : undefined,
      movedOrders,
    };
  } catch (err) {
    return {
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi gộp khách hàng trên Supabase',
    };
  }
}

export async function deleteAdminCustomer(
  customerId: string,
): Promise<{ errorMessage?: string }> {
  const res = await deleteCustomersToGuest([customerId]);
  return res.errorMessage ? { errorMessage: res.errorMessage } : {};
}

export async function fetchAdminCategories(): Promise<{
  categories: CategoryNode[];
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey, categoriesTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { categories: [], errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase
      .from(categoriesTable)
      .select('*')
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });

    if (error) {
      return { categories: [], errorMessage: error.message };
    }

    return {
      categories: (data ?? []).map((row, idx) =>
        mapSupabaseRowToCategory(row as Record<string, unknown>, idx),
      ),
    };
  } catch (err) {
    return {
      categories: [],
      errorMessage: err instanceof Error ? err.message : 'Lỗi tải nhóm hàng',
    };
  }
}

export interface UpsertCategoryInput {
  id?: string;
  name: string;
  slug: string;
  parentId: string | null;
  sortOrder: number;
  isActive: boolean;
  vatPercent?: number | null;
  isFeatured?: boolean;
}

export async function upsertAdminCategory(
  input: UpsertCategoryInput,
): Promise<{ category?: CategoryNode; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, categoriesTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const normalizedVat =
      input.vatPercent !== null &&
      input.vatPercent !== undefined &&
      Number.isFinite(Number(input.vatPercent))
        ? Math.min(100, Math.max(0, Number(Number(input.vatPercent).toFixed(2))))
        : null;

    const basePayload = {
      name: input.name.trim(),
      slug: input.slug.trim(),
      parent_id: input.parentId || null,
      sort_order: Number(input.sortOrder) || 0,
      is_active: Boolean(input.isActive),
    };
    const extendedPayload: Record<string, unknown> = {
      ...basePayload,
      vat_percent: normalizedVat,
      is_featured: Boolean(input.isFeatured),
    };

    const runSave = (payloadToSend: Record<string, unknown>) =>
      input.id
        ? supabase
            .from(categoriesTable)
            .update(payloadToSend)
            .eq('id', input.id)
            .select()
            .single()
        : supabase.from(categoriesTable).insert(payloadToSend).select().single();

    let { data, error } = await runSave(extendedPayload);

    if (error && (/vat_percent/i.test(error.message) || /is_featured/i.test(error.message))) {
      if (/is_featured/i.test(error.message) && input.isFeatured) {
        return {
          errorMessage:
            'Bảng categories trên Supabase chưa có cột is_featured. Vui lòng chạy file db_creat/upgrade_schema_13.sql trong Supabase SQL Editor.',
        };
      }
      if (/vat_percent/i.test(error.message) && normalizedVat !== null) {
        return {
          errorMessage:
            'Bảng categories trên Supabase chưa có cột vat_percent. Vui lòng chạy file db_creat/upgrade_schema_12.sql trong Supabase SQL Editor.',
        };
      }
      const fallbackPayload: Record<string, unknown> = { ...extendedPayload };
      if (/is_featured/i.test(error.message)) delete fallbackPayload.is_featured;
      if (/vat_percent/i.test(error.message)) delete fallbackPayload.vat_percent;
      const retry = await runSave(fallbackPayload);
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) {
      return { errorMessage: error?.message ?? 'Không thể lưu nhóm hàng.' };
    }
    return {
      category: mapSupabaseRowToCategory(data as Record<string, unknown>, 0),
    };
  } catch (err) {
    return {
      errorMessage: err instanceof Error ? err.message : 'Lỗi lưu nhóm hàng',
    };
  }
}

export async function deleteAdminCategory(
  categoryId: string,
): Promise<{ errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, categoriesTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { errorMessage: 'Chưa cấu hình Supabase.' };
  }
  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { error } = await supabase
      .from(categoriesTable)
      .delete()
      .eq('id', categoryId);
    return error ? { errorMessage: error.message } : {};
  } catch (err) {
    return {
      errorMessage: err instanceof Error ? err.message : 'Lỗi xóa nhóm hàng',
    };
  }
}

export async function bulkUpdateAdminCategories(input: {
  categoryIds: string[];
  vatPercent?: number | null;
  isActive?: boolean;
  isFeatured?: boolean;
}): Promise<{ updatedCount: number; errorMessage?: string }> {
  const remoteIds = Array.from(
    new Set(input.categoryIds.map((id) => id.trim()).filter((id) => isValidUuid(id))),
  );
  if (remoteIds.length === 0) {
    return { updatedCount: 0, errorMessage: 'Không có nhóm hàng hợp lệ để cập nhật.' };
  }

  const { supabaseUrl, supabaseAnonKey, categoriesTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { updatedCount: 0, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  const payload: Record<string, unknown> = {};
  if (input.vatPercent !== undefined) {
    payload.vat_percent =
      input.vatPercent !== null && Number.isFinite(Number(input.vatPercent))
        ? Math.min(100, Math.max(0, Number(Number(input.vatPercent).toFixed(2))))
        : null;
  }
  if (typeof input.isActive === 'boolean') {
    payload.is_active = input.isActive;
  }
  if (typeof input.isFeatured === 'boolean') {
    payload.is_featured = input.isFeatured;
  }

  if (Object.keys(payload).length === 0) {
    return { updatedCount: 0, errorMessage: 'Chưa có trường nào được chọn để cập nhật.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { error } = await supabase
      .from(categoriesTable)
      .update(payload)
      .in('id', remoteIds);

    if (error && /is_featured/i.test(error.message)) {
      return {
        updatedCount: 0,
        errorMessage:
          'Bảng categories trên Supabase chưa có cột is_featured. Vui lòng chạy file db_creat/upgrade_schema_13.sql trong Supabase SQL Editor.',
      };
    }

    if (error && /vat_percent/i.test(error.message)) {
      return {
        updatedCount: 0,
        errorMessage:
          'Bảng categories trên Supabase chưa có cột vat_percent. Vui lòng chạy file db_creat/upgrade_schema_12.sql trong Supabase SQL Editor.',
      };
    }

    if (error) {
      return { updatedCount: 0, errorMessage: error.message };
    }
    return { updatedCount: remoteIds.length };
  } catch (err) {
    return {
      updatedCount: 0,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi cập nhật hàng loạt nhóm hàng',
    };
  }
}

export async function bulkDeleteAdminCategories(
  categoryIds: string[],
): Promise<{ deletedCount: number; errorMessage?: string }> {
  const remoteIds = Array.from(
    new Set(categoryIds.map((id) => id.trim()).filter((id) => isValidUuid(id))),
  );
  if (remoteIds.length === 0) {
    return { deletedCount: 0, errorMessage: 'Không có nhóm hàng hợp lệ để xóa.' };
  }
  const { supabaseUrl, supabaseAnonKey, categoriesTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { deletedCount: 0, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { error } = await supabase
      .from(categoriesTable)
      .delete()
      .in('id', remoteIds);
    if (error) {
      return { deletedCount: 0, errorMessage: error.message };
    }
    return { deletedCount: remoteIds.length };
  } catch (err) {
    return {
      deletedCount: 0,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi xóa hàng loạt nhóm hàng',
    };
  }
}

export async function fetchAdminProducts(
  categories: CategoryNode[] = [],
): Promise<{
  products: Product[];
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey, adminProductsTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { products: [], errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    let { data, error } = await supabase
      .from(adminProductsTable)
      .select('*')
      .order('updated_at', { ascending: false });

    if (error && /updated_at/i.test(error.message)) {
      const retry = await supabase.from(adminProductsTable).select('*');
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      return { products: [], errorMessage: error.message };
    }

    const categoryMap = new Map(categories.map((c) => [c.id, c]));
    const products = sortProductsByNewest(
      (data ?? []).map((row, idx) => {
        const rec = row as Record<string, unknown>;
        const catId =
          typeof rec.category_id === 'string' ? rec.category_id : null;
        const matchedCat = catId ? categoryMap.get(catId) : undefined;
        const mapped = mapSupabaseRowToProduct(
          {
            ...rec,
            category_name: matchedCat?.name ?? rec.category_name,
            category_slug: matchedCat?.slug ?? rec.category_slug,
            category_vat_percent:
              matchedCat?.vatPercent ?? rec.category_vat_percent ?? null,
            category_is_featured:
              matchedCat?.isFeatured ?? rec.category_is_featured ?? false,
          },
          idx,
        );
        return {
          ...mapped,
          isActive: rec.is_active !== false,
        };
      }),
    );

    return { products };
  } catch (err) {
    return {
      products: [],
      errorMessage: err instanceof Error ? err.message : 'Lỗi tải hàng hóa',
    };
  }
}

export interface UpsertProductInput {
  id?: string;
  categoryId: string | null;
  sku: string;
  barcode?: string;
  name: string;
  brand?: string;
  sellingPrice: number;
  costPrice: number;
  stockQuantity: number;
  purchasePackOptions?: PurchasePackOption[];
  minStock: number | null;
  maxStock: number | null;
  baseUnit: string;
  unit: string;
  conversionRate: number;
  variants?: string[];
  imageUrls: string[];
  notes?: string;
  isActive: boolean;
  isFeatured?: boolean;
  vatPercent?: number | null;
}

export async function upsertAdminProduct(
  input: UpsertProductInput,
): Promise<{ product?: Product; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, adminProductsTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const cleanedVariants = (input.variants ?? [])
      .map((v) => v.trim())
      .filter(Boolean);
    const cleanedPacks = (input.purchasePackOptions ?? [])
      .filter((p) => p.label.trim() && Number.isFinite(p.factor) && p.factor > 0)
      .map((p) => {
        const rawSp =
          p.sellingPrice !== null && p.sellingPrice !== undefined
            ? Number(p.sellingPrice)
            : NaN;
        const cleanSp =
          Number.isFinite(rawSp) && rawSp > 0 ? Math.round(rawSp) : null;
        return cleanSp !== null
          ? { label: p.label.trim(), factor: Number(p.factor), sellingPrice: cleanSp }
          : { label: p.label.trim(), factor: Number(p.factor) };
      });
    const normalizedVat =
      input.vatPercent !== null &&
      input.vatPercent !== undefined &&
      Number.isFinite(Number(input.vatPercent))
        ? Math.min(100, Math.max(0, Number(Number(input.vatPercent).toFixed(2))))
        : null;

    const basePayload: Record<string, unknown> = {
      category_id: input.categoryId || null,
      sku: input.sku.trim().toUpperCase(),
      barcode: input.barcode?.trim() || null,
      name: input.name.trim(),
      brand: input.brand?.trim() || null,
      selling_price: Math.max(0, Math.round(Number(input.sellingPrice) || 0)),
      cost_price: Math.max(0, Math.round(Number(input.costPrice) || 0)),
      stock_quantity: Number(input.stockQuantity) || 0,
      min_stock:
        input.minStock !== null &&
        input.minStock !== undefined &&
        Number.isFinite(input.minStock)
          ? Number(input.minStock)
          : null,
      max_stock:
        input.maxStock !== null &&
        input.maxStock !== undefined &&
        Number.isFinite(input.maxStock)
          ? Number(input.maxStock)
          : null,
      base_unit: input.baseUnit.trim() || 'Cái',
      unit: input.unit.trim() || input.baseUnit.trim() || 'Cái',
      conversion_rate: Math.max(0.01, Number(input.conversionRate) || 1),
      image_urls: input.imageUrls.length > 0 ? input.imageUrls : null,
      notes: input.notes?.trim() || null,
      is_active: Boolean(input.isActive),
    };

    const extendedPayload: Record<string, unknown> = {
      ...basePayload,
      variants: cleanedVariants,
      purchase_pack_options: cleanedPacks,
      vat_percent: normalizedVat,
      is_featured: Boolean(input.isFeatured),
    };

    const runSave = (payloadToSend: Record<string, unknown>) =>
      input.id
        ? supabase
            .from(adminProductsTable)
            .update(payloadToSend)
            .eq('id', input.id)
            .select()
            .single()
        : supabase
            .from(adminProductsTable)
            .insert(payloadToSend)
            .select()
            .single();

    let { data, error } = await runSave(extendedPayload);

    // Fallback gracefully if DB hasn't run upgrade_schema_03/12/13 yet or image_urls/min_stock NOT NULL
    if (error) {
      const retryPayload = { ...extendedPayload };
      let shouldRetry = false;

      if (/is_featured/i.test(error.message)) {
        if (!input.isFeatured) {
          delete retryPayload.is_featured;
          shouldRetry = true;
        } else {
          return {
            errorMessage:
              'Bảng products trên Supabase chưa có cột is_featured. Vui lòng chạy file db_creat/upgrade_schema_13.sql trong Supabase SQL Editor.',
          };
        }
      }
      if (/vat_percent/i.test(error.message)) {
        if (normalizedVat === null) {
          delete retryPayload.vat_percent;
          shouldRetry = true;
        } else {
          return {
            errorMessage:
              'Bảng products trên Supabase chưa có cột vat_percent. Vui lòng chạy file db_creat/upgrade_schema_12.sql trong Supabase SQL Editor.',
          };
        }
      }
      if (/purchase_pack_options/i.test(error.message)) {
        delete retryPayload.purchase_pack_options;
        shouldRetry = true;
      }
      if (/variants/i.test(error.message) && cleanedVariants.length === 0) {
        delete retryPayload.variants;
        shouldRetry = true;
      }
      if (/image_urls/i.test(error.message) && retryPayload.image_urls === null) {
        retryPayload.image_urls = [];
        shouldRetry = true;
      }
      if (/min_stock/i.test(error.message) && retryPayload.min_stock === null) {
        retryPayload.min_stock = 0;
        shouldRetry = true;
      }

      if (shouldRetry) {
        const retry = await runSave(retryPayload);
        data = retry.data;
        error = retry.error;
      } else if (/variants/i.test(error.message)) {
        return {
          errorMessage:
            'Bảng products trên Supabase chưa có cột variants. Vui lòng chạy file db_creat/upgrade_schema_02.sql trong Supabase SQL Editor.',
        };
      }
    }

    if (error || !data) {
      return { errorMessage: error?.message ?? 'Không thể lưu hàng hóa.' };
    }
    const rec = data as Record<string, unknown>;
    return {
      product: {
        ...mapSupabaseRowToProduct(rec, 0),
        isActive: rec.is_active !== false,
      },
    };
  } catch (err) {
    return {
      errorMessage: err instanceof Error ? err.message : 'Lỗi lưu hàng hóa',
    };
  }
}

export async function deleteAdminProduct(
  productId: string,
): Promise<{ errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, adminProductsTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { errorMessage: 'Chưa cấu hình Supabase.' };
  }
  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { error } = await supabase
      .from(adminProductsTable)
      .delete()
      .eq('id', productId);
    return error ? { errorMessage: error.message } : {};
  } catch (err) {
    return {
      errorMessage: err instanceof Error ? err.message : 'Lỗi xóa hàng hóa',
    };
  }
}

export async function updateProductStockBounds(
  productId: string,
  minStock: number | null,
  maxStock: number | null,
): Promise<{ product?: Product; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, adminProductsTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { errorMessage: 'Chưa cấu hình Supabase.' };
  }

  const normalizeBound = (val: number | null) =>
    val !== null && val !== undefined && Number.isFinite(Number(val))
      ? Math.max(0, Number(val))
      : null;

  const cleanMin = normalizeBound(minStock);
  const cleanMax = normalizeBound(maxStock);

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    let { data, error } = await supabase
      .from(adminProductsTable)
      .update({
        min_stock: cleanMin,
        max_stock: cleanMax,
      })
      .eq('id', productId)
      .select()
      .single();

    if (error && /min_stock/i.test(error.message) && cleanMin === null) {
      const retry = await supabase
        .from(adminProductsTable)
        .update({
          min_stock: 0,
          max_stock: cleanMax,
        })
        .eq('id', productId)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) {
      return {
        errorMessage:
          error?.message ?? 'Không thể cập nhật tồn nhỏ nhất / lớn nhất.',
      };
    }

    const rec = data as Record<string, unknown>;
    return {
      product: {
        ...mapSupabaseRowToProduct(rec, 0),
        isActive: rec.is_active !== false,
      },
    };
  } catch (err) {
    return {
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Lỗi cập nhật tồn nhỏ nhất / lớn nhất',
    };
  }
}

export function mapSupabasePurchaseOrderRow(
  row: Record<string, unknown>,
  itemRows: Record<string, unknown>[],
): PurchaseOrderRecord {
  const poId = String(row.id ?? '');
  const items: PurchaseOrderItem[] = itemRows
    .filter((item) => String(item.purchase_order_id ?? '') === poId)
    .map((item) => {
      const unitCost = Number(item.unit_cost ?? 0);
      const discountAmount = Number(item.discount_amount ?? 0);
      const discountPercent =
        Number(item.discount_percent ?? 0) ||
        (unitCost > 0 && discountAmount > 0
          ? Number(((discountAmount / unitCost) * 100).toFixed(2))
          : 0);
      const netUnitCost = Math.max(0, unitCost - discountAmount);
      const quantity = Number(item.quantity ?? 0);
      const sellingPriceRaw = item.selling_price;
      return {
        id: String(item.id ?? ''),
        productId: String(item.product_id ?? ''),
        sku: String(item.sku ?? ''),
        barcode: item.barcode ? String(item.barcode) : undefined,
        productName: String(item.product_name ?? 'Sản phẩm'),
        unitLabel: String(item.unit_label ?? 'Cái'),
        conversionFactor: Number(item.conversion_factor ?? 1),
        quantity,
        unitCost,
        discountPercent,
        discountAmount,
        netUnitCost,
        sellingPrice:
          sellingPriceRaw !== null && sellingPriceRaw !== undefined
            ? Number(sellingPriceRaw)
            : undefined,
        lineTotal:
          item.line_total !== null && item.line_total !== undefined
            ? Number(item.line_total)
            : Math.round(quantity * netUnitCost),
      };
    });

  const importedIso =
    typeof row.imported_at === 'string'
      ? row.imported_at
      : typeof row.created_at === 'string'
        ? row.created_at
        : undefined;

  const extraFees = normalizeExtraFees(row.extra_fees);
  const extraFeeTotal =
    row.extra_fee_total !== undefined && row.extra_fee_total !== null
      ? Math.max(0, Math.round(Number(row.extra_fee_total) || 0))
      : sumExtraFees(extraFees);
  const totalAmount = Number(row.total_amount ?? 0);
  const rawStatus =
    typeof row.status === 'string' ? row.status.trim() : undefined;
  const validStatuses: ReadonlySet<PurchaseOrderStatus> = new Set([
    'pending',
    'confirmed',
    'completed',
    'cancelled',
  ]);
  const isPaid =
    typeof row.is_paid === 'boolean' ? row.is_paid : true;
  const isConfirmed =
    typeof row.is_confirmed === 'boolean'
      ? row.is_confirmed
      : rawStatus
        ? rawStatus !== 'pending'
        : true;
  const isDelivered =
    typeof row.is_delivered === 'boolean'
      ? row.is_delivered
      : rawStatus
        ? rawStatus !== 'pending'
        : true;
  const stockAdded =
    typeof row.stock_added === 'boolean' ? row.stock_added : isDelivered;
  const status: PurchaseOrderStatus =
    rawStatus && validStatuses.has(rawStatus as PurchaseOrderStatus)
      ? (rawStatus as PurchaseOrderStatus)
      : derivePurchaseOrderStatus({
          isConfirmed,
          isDelivered,
          isPaid,
        });
  const paymentMethod =
    typeof row.payment_method === 'string' && row.payment_method.trim()
      ? row.payment_method.trim()
      : 'cash';
  const paidAmount =
    row.paid_amount !== undefined && row.paid_amount !== null
      ? Math.max(0, Math.round(Number(row.paid_amount) || 0))
      : status === 'cancelled'
        ? 0
        : isPaid
          ? totalAmount
          : 0;

  return {
    id: poId || undefined,
    poCode: String(row.po_code ?? ''),
    supplierId:
      typeof row.supplier_id === 'string' && row.supplier_id
        ? row.supplier_id
        : null,
    supplierName: String(row.supplier_name ?? ''),
    note: String(row.note ?? ''),
    extraFees,
    extraFeeTotal,
    paidAmount,
    isPaid,
    status,
    isConfirmed,
    isDelivered,
    stockAdded,
    paymentMethod,
    totalAmount,
    itemCount: Number(row.item_count ?? items.length),
    createdByEmail: String(row.created_by_email ?? ''),
    importedAt: importedIso ? formatDateTimeDisplay(importedIso) : '',
    importedAtIso: importedIso,
    items,
  };
}

function parseNullableText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function mapSupabaseSupplierRow(
  row: Record<string, unknown>,
): SupplierRecord {
  const createdIso =
    typeof row.created_at === 'string' ? row.created_at : undefined;
  const updatedIso =
    typeof row.updated_at === 'string' ? row.updated_at : undefined;

  return {
    id: String(row.id ?? ''),
    name: String(row.name ?? ''),
    shortName: parseNullableText(row.short_name),
    taxCode: parseNullableText(row.tax_code),
    phone: String(row.phone ?? ''),
    address: String(row.address ?? ''),
    area: parseNullableText(row.area),
    paymentTerms: parseNullableText(row.payment_terms),
    bankAccount: parseNullableText(row.bank_account),
    bankName: parseNullableText(row.bank_name),
    email: parseNullableText(row.email),
    supplyCategory: parseNullableText(row.supply_category),
    notes: String(row.notes ?? ''),
    createdAt: createdIso ? formatDateTimeDisplay(createdIso) : undefined,
    updatedAt: updatedIso ? formatDateTimeDisplay(updatedIso) : undefined,
  };
}

export async function fetchAdminSuppliers(): Promise<{
  suppliers: SupplierRecord[];
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey, suppliersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { suppliers: [], errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase
      .from(suppliersTable)
      .select('*')
      .order('name', { ascending: true });

    if (error) {
      return {
        suppliers: [],
        errorMessage: /suppliers|schema cache|does not exist/i.test(error.message)
          ? 'Chưa có bảng suppliers trên Supabase. Vui lòng chạy script db_creat/upgrade_schema_04.sql trong Supabase SQL Editor.'
          : error.message,
      };
    }

    return {
      suppliers: (data ?? []).map((row) =>
        mapSupabaseSupplierRow(row as Record<string, unknown>),
      ),
    };
  } catch (err) {
    return {
      suppliers: [],
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi tải danh sách nhà cung cấp',
    };
  }
}

export interface UpsertSupplierInput {
  id?: string;
  name: string;
  shortName?: string | null;
  taxCode?: string | null;
  phone: string;
  address: string;
  area?: string | null;
  paymentTerms?: string | null;
  bankAccount?: string | null;
  bankName?: string | null;
  email?: string | null;
  supplyCategory?: string | null;
  notes: string;
}

export async function upsertAdminSupplier(
  input: UpsertSupplierInput,
): Promise<{ supplier: SupplierRecord | null; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, suppliersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { supplier: null, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  const cleanName = input.name.trim();
  if (!cleanName) {
    return { supplier: null, errorMessage: 'Tên nhà cung cấp không được để trống.' };
  }

  const cleanNullable = (val?: string | null) => {
    const trimmed = (val ?? '').trim();
    return trimmed.length > 0 ? trimmed : null;
  };

  const basePayload: Record<string, unknown> = {
    name: cleanName,
    phone: input.phone.replace(/[\s.-]/g, '').trim(),
    address: input.address.trim(),
    notes: input.notes.trim(),
  };

  const extendedV5Payload: Record<string, unknown> = {
    ...basePayload,
    short_name: cleanNullable(input.shortName),
    tax_code: cleanNullable(input.taxCode),
    bank_account: cleanNullable(input.bankAccount),
    bank_name: cleanNullable(input.bankName),
    email: cleanNullable(input.email),
    supply_category: cleanNullable(input.supplyCategory),
  };

  const extendedPayload: Record<string, unknown> = {
    ...extendedV5Payload,
    area: cleanNullable(input.area),
    payment_terms: cleanNullable(input.paymentTerms),
  };

  const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
  const runSave = (payloadToSend: Record<string, unknown>) =>
    (input.id
      ? supabase.from(suppliersTable).update(payloadToSend).eq('id', input.id)
      : supabase.from(suppliersTable).insert(payloadToSend)
    )
      .select('*')
      .single();

  try {
    let { data, error } = await runSave(extendedPayload);

    if (error && /area|payment_terms/i.test(error.message)) {
      const hasV6Values =
        extendedPayload.area !== null || extendedPayload.payment_terms !== null;
      if (!hasV6Values) {
        const retryV5 = await runSave(extendedV5Payload);
        data = retryV5.data;
        error = retryV5.error;
      } else {
        return {
          supplier: null,
          errorMessage:
            'Bảng suppliers trên Supabase chưa có cột khu vực / điều khoản thanh toán (area, payment_terms). Vui lòng chạy script db_creat/upgrade_schema_06.sql trong Supabase SQL Editor.',
        };
      }
    }

    if (
      error &&
      /short_name|tax_code|bank_account|bank_name|email|supply_category/i.test(
        error.message,
      )
    ) {
      const hasExtendedValues =
        extendedPayload.short_name !== null ||
        extendedPayload.tax_code !== null ||
        extendedPayload.bank_account !== null ||
        extendedPayload.bank_name !== null ||
        extendedPayload.email !== null ||
        extendedPayload.supply_category !== null;
      if (!hasExtendedValues) {
        const retry = await runSave(basePayload);
        data = retry.data;
        error = retry.error;
      } else {
        return {
          supplier: null,
          errorMessage:
            'Bảng suppliers trên Supabase chưa có các cột mới (short_name, tax_code, bank_account, bank_name, email, supply_category). Vui lòng chạy script db_creat/upgrade_schema_05.sql trong Supabase SQL Editor.',
        };
      }
    }

    if (error) {
      return {
        supplier: null,
        errorMessage: /suppliers|schema cache|does not exist/i.test(error.message)
          ? 'Chưa có bảng suppliers trên Supabase. Vui lòng chạy script db_creat/upgrade_schema_04.sql trong Supabase SQL Editor.'
          : error.message,
      };
    }

    return {
      supplier: data
        ? mapSupabaseSupplierRow(data as Record<string, unknown>)
        : null,
    };
  } catch (err) {
    return {
      supplier: null,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi lưu thông tin nhà cung cấp',
    };
  }
}

export async function deleteAdminSupplier(
  supplierId: string,
): Promise<{ ok: boolean; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, suppliersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: false, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { error } = await supabase
      .from(suppliersTable)
      .delete()
      .eq('id', supplierId);

    if (error) {
      return { ok: false, errorMessage: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi xóa nhà cung cấp',
    };
  }
}

export async function fetchPurchaseOrders(): Promise<{
  purchaseOrders: PurchaseOrderRecord[];
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey, purchaseOrdersTable, purchaseItemsTable } =
    getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { purchaseOrders: [], errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const [poRes, itemsRes] = await Promise.all([
      supabase
        .from(purchaseOrdersTable)
        .select('*')
        .order('imported_at', { ascending: false }),
      supabase.from(purchaseItemsTable).select('*'),
    ]);

    if (poRes.error) {
      return { purchaseOrders: [], errorMessage: poRes.error.message };
    }

    const mapped = (poRes.data ?? []).map((row) =>
      mapSupabasePurchaseOrderRow(
        row as Record<string, unknown>,
        (itemsRes.data ?? []) as Record<string, unknown>[],
      ),
    );
    return { purchaseOrders: mapped };
  } catch (err) {
    return {
      purchaseOrders: [],
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi tải danh sách đơn nhập hàng',
    };
  }
}

export interface CreatePurchaseOrderInput {
  poCode: string;
  supplierId?: string | null;
  supplierName: string;
  note: string;
  updateCostPrice: boolean;
  items: PurchaseOrderItem[];
  extraFees?: ExtraFeeItem[];
  paidAmount?: number | null;
  autoCreateVoucher?: boolean;
  paymentMethod?: CashVoucherPaymentMethod;
  status?: PurchaseOrderStatus;
  isConfirmed?: boolean;
  isDelivered?: boolean;
}

export async function createPurchaseOrderInSupabase(
  input: CreatePurchaseOrderInput,
): Promise<{
  ok: boolean;
  poId?: string;
  voucherCode?: string;
  createdVoucherInRpc?: boolean;
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: false, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const itemPayloads = input.items.map((item) => ({
      product_id: item.productId || null,
      sku: item.sku,
      product_name: item.productName,
      unit_label: item.unitLabel,
      conversion_factor: item.conversionFactor,
      quantity: item.quantity,
      unit_cost: item.unitCost,
      discount_percent: item.discountPercent,
      discount_amount: item.discountAmount,
      selling_price:
        item.sellingPrice !== undefined && Number.isFinite(item.sellingPrice)
          ? Math.max(0, Number(item.sellingPrice))
          : null,
      is_new_product: Boolean(item.isNewProduct),
      category_id: item.newProductCategoryId || null,
      barcode: (item.barcode ?? item.newProductBarcode ?? '').trim() || null,
      brand: item.newProductBrand || null,
      base_unit: item.newProductBaseUnit || item.unitLabel,
      unit: item.newProductUnit || item.unitLabel,
      conversion_rate: item.newProductConversionRate || item.conversionFactor || 1,
      image_urls: item.newProductImageUrls ?? [],
      vat_percent:
        item.newProductVatPercent !== null &&
        item.newProductVatPercent !== undefined &&
        Number.isFinite(Number(item.newProductVatPercent))
          ? Math.min(100, Math.max(0, Number(item.newProductVatPercent)))
          : null,
    }));

    const basePayload = {
      p_po_code: input.poCode.trim(),
      p_supplier_name: input.supplierName.trim(),
      p_note: input.note.trim(),
      p_update_cost_price: input.updateCostPrice,
      p_items: itemPayloads,
    };

    const normalizedFees = normalizeExtraFees(input.extraFees);
    const hasPaidParam =
      input.paidAmount !== null &&
      input.paidAmount !== undefined &&
      Number.isFinite(Number(input.paidAmount));
    const normalizedPaymentMethod =
      input.paymentMethod === 'transfer' ? 'transfer' : 'cash';
    const autoCreateVoucher = input.autoCreateVoucher ?? true;
    const resolvedIsConfirmed =
      input.isConfirmed ?? (input.status !== 'pending');
    const resolvedIsDelivered =
      input.isDelivered ?? (input.status !== 'pending');
    const resolvedStatus: PurchaseOrderStatus =
      input.status ??
      derivePurchaseOrderStatus({
        isConfirmed: resolvedIsConfirmed,
        isDelivered: resolvedIsDelivered,
        isPaid: false,
      });

    let usedAtomicVoucherRpc = true;
    let rpcRes = await supabase.rpc('create_purchase_order', {
      ...basePayload,
      p_supplier_id: input.supplierId || null,
      p_extra_fees: normalizedFees,
      p_paid_amount: hasPaidParam ? Math.max(0, Number(input.paidAmount)) : null,
      p_auto_create_voucher: autoCreateVoucher,
      p_payment_method: normalizedPaymentMethod,
      p_status: resolvedStatus,
      p_is_confirmed: resolvedIsConfirmed,
      p_is_delivered: resolvedIsDelivered,
    });

    // Tương thích ngược với DB 10 tham số (chưa chạy upgrade_schema_19.sql)
    if (
      rpcRes.error &&
      /function|parameter|create_purchase_order|p_status|p_is_confirmed|p_is_delivered/i.test(
        rpcRes.error.message,
      )
    ) {
      if (resolvedStatus === 'pending' || !resolvedIsDelivered) {
        return {
          ok: false,
          errorMessage:
            'Cơ sở dữ liệu chưa có cột trạng thái đơn nhập hàng (Đã đặt hàng / Chưa giao). Vui lòng chạy db_creat/upgrade_schema_19.sql trong Supabase SQL Editor.',
        };
      }
      rpcRes = await supabase.rpc('create_purchase_order', {
        ...basePayload,
        p_supplier_id: input.supplierId || null,
        p_extra_fees: normalizedFees,
        p_paid_amount: hasPaidParam ? Math.max(0, Number(input.paidAmount)) : null,
        p_auto_create_voucher: autoCreateVoucher,
        p_payment_method: normalizedPaymentMethod,
      });
    }

    // Tương thích ngược với DB 8 tham số (chưa chạy upgrade_schema_16.sql)
    if (
      rpcRes.error &&
      /function|parameter|create_purchase_order|p_auto_create_voucher|p_payment_method/i.test(
        rpcRes.error.message,
      )
    ) {
      usedAtomicVoucherRpc = false;
      rpcRes = await supabase.rpc('create_purchase_order', {
        ...basePayload,
        p_supplier_id: input.supplierId || null,
        p_extra_fees: normalizedFees,
        p_paid_amount: hasPaidParam ? Math.max(0, Number(input.paidAmount)) : null,
      });
    }

    // Tương thích ngược với DB 6 tham số hoặc 5 tham số
    if (
      rpcRes.error &&
      /function|parameter|create_purchase_order|p_extra_fees|p_paid_amount/i.test(
        rpcRes.error.message,
      )
    ) {
      usedAtomicVoucherRpc = false;
      rpcRes = await supabase.rpc('create_purchase_order', {
        ...basePayload,
        p_supplier_id: input.supplierId || null,
      });
    }

    if (
      rpcRes.error &&
      /function|parameter|create_purchase_order|p_supplier_id/i.test(
        rpcRes.error.message,
      )
    ) {
      usedAtomicVoucherRpc = false;
      rpcRes = await supabase.rpc('create_purchase_order', basePayload);
    }

    if (rpcRes.error) {
      return { ok: false, errorMessage: rpcRes.error.message };
    }
    const resObj = (rpcRes.data ?? {}) as Record<string, unknown>;
    const voucherCode =
      typeof resObj.voucher_code === 'string' && resObj.voucher_code.trim()
        ? resObj.voucher_code.trim()
        : undefined;
    return {
      ok: true,
      poId: typeof resObj.id === 'string' ? resObj.id : undefined,
      voucherCode,
      createdVoucherInRpc: usedAtomicVoucherRpc,
    };
  } catch (err) {
    return {
      ok: false,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi tạo đơn nhập hàng',
    };
  }
}

export interface UpdatePurchaseOrderInput {
  poId: string;
  poCode: string;
  supplierId?: string | null;
  supplierName: string;
  note: string;
  updateCostPrice: boolean;
  items: PurchaseOrderItem[];
  extraFees?: ExtraFeeItem[];
  paidAmount?: number | null;
  autoCreateVoucher?: boolean;
  paymentMethod?: CashVoucherPaymentMethod;
}

export async function updatePurchaseOrderInSupabase(
  input: UpdatePurchaseOrderInput,
): Promise<{
  ok: boolean;
  poId?: string;
  poCode?: string;
  voucherCode?: string;
  status?: PurchaseOrderStatus;
  totalAmount?: number;
  paidAmount?: number;
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: false, errorMessage: 'Chưa cấu hình Supabase.' };
  }
  if (!input.poId || !isValidUuid(input.poId)) {
    return {
      ok: false,
      errorMessage: 'Phiếu nhập hàng chưa đồng bộ UUID hợp lệ từ Supabase.',
    };
  }
  if (!input.poCode.trim()) {
    return { ok: false, errorMessage: 'Thiếu mã đơn nhập hàng.' };
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return { ok: false, errorMessage: 'Đơn nhập hàng phải có ít nhất 1 mặt hàng.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const itemPayloads = input.items.map((item) => ({
      product_id: item.productId || null,
      sku: item.sku,
      product_name: item.productName,
      unit_label: item.unitLabel,
      conversion_factor: item.conversionFactor,
      quantity: item.quantity,
      unit_cost: item.unitCost,
      discount_percent: item.discountPercent,
      discount_amount: item.discountAmount,
      selling_price:
        item.sellingPrice !== undefined && Number.isFinite(item.sellingPrice)
          ? Math.max(0, Number(item.sellingPrice))
          : null,
      is_new_product: Boolean(item.isNewProduct),
      category_id: item.newProductCategoryId || null,
      barcode: (item.barcode ?? item.newProductBarcode ?? '').trim() || null,
      brand: item.newProductBrand || null,
      base_unit: item.newProductBaseUnit || item.unitLabel,
      unit: item.newProductUnit || item.unitLabel,
      conversion_rate: item.newProductConversionRate || item.conversionFactor || 1,
      image_urls: item.newProductImageUrls ?? [],
      vat_percent:
        item.newProductVatPercent !== null &&
        item.newProductVatPercent !== undefined &&
        Number.isFinite(Number(item.newProductVatPercent))
          ? Math.min(100, Math.max(0, Number(item.newProductVatPercent)))
          : null,
    }));

    const normalizedFees = normalizeExtraFees(input.extraFees);
    const hasPaidParam =
      input.paidAmount !== null &&
      input.paidAmount !== undefined &&
      Number.isFinite(Number(input.paidAmount));
    const normalizedPaymentMethod =
      input.paymentMethod === 'transfer' ? 'transfer' : 'cash';

    const rpcRes = await supabase.rpc('update_purchase_order', {
      p_po_id: input.poId,
      p_po_code: input.poCode.trim(),
      p_supplier_name: input.supplierName.trim(),
      p_note: input.note.trim(),
      p_update_cost_price: input.updateCostPrice,
      p_items: itemPayloads,
      p_supplier_id: input.supplierId || null,
      p_extra_fees: normalizedFees,
      p_paid_amount: hasPaidParam ? Math.max(0, Number(input.paidAmount)) : null,
      p_auto_create_voucher: input.autoCreateVoucher ?? true,
      p_payment_method: normalizedPaymentMethod,
    });

    if (rpcRes.error) {
      if (
        /function|update_purchase_order|does not exist|schema cache/i.test(
          rpcRes.error.message,
        )
      ) {
        return {
          ok: false,
          errorMessage:
            'Cơ sở dữ liệu chưa có hàm sửa đơn nhập hàng (update_purchase_order). Vui lòng chạy db_creat/upgrade_schema_24.sql trong Supabase SQL Editor.',
        };
      }
      return { ok: false, errorMessage: rpcRes.error.message };
    }

    const resObj = (rpcRes.data ?? {}) as Record<string, unknown>;
    const voucherCode =
      typeof resObj.voucher_code === 'string' && resObj.voucher_code.trim()
        ? resObj.voucher_code.trim()
        : undefined;
    return {
      ok: true,
      poId: typeof resObj.id === 'string' ? resObj.id : input.poId,
      poCode: typeof resObj.po_code === 'string' ? resObj.po_code : input.poCode.trim(),
      voucherCode,
      status:
        typeof resObj.status === 'string'
          ? (resObj.status as PurchaseOrderStatus)
          : undefined,
      totalAmount:
        resObj.total_amount !== undefined && resObj.total_amount !== null
          ? Number(resObj.total_amount)
          : undefined,
      paidAmount:
        resObj.paid_amount !== undefined && resObj.paid_amount !== null
          ? Number(resObj.paid_amount)
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi cập nhật đơn nhập hàng',
    };
  }
}

export interface UpdatePurchaseOrderStatusPatch {
  isConfirmed?: boolean;
  isDelivered?: boolean;
  isPaid?: boolean;
  paymentMethod?: CashVoucherPaymentMethod;
  status?: PurchaseOrderStatus;
}

export async function updatePurchaseOrderStatusInSupabase(
  po: PurchaseOrderRecord,
  patch: UpdatePurchaseOrderStatusPatch,
): Promise<{
  ok: boolean;
  purchaseOrder?: Partial<PurchaseOrderRecord>;
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: false, errorMessage: 'Chưa cấu hình Supabase.' };
  }
  if (!po.id || !isValidUuid(po.id)) {
    return {
      ok: false,
      errorMessage: 'Phiếu nhập hàng chưa đồng bộ UUID từ Supabase.',
    };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const rpcRes = await supabase.rpc('update_purchase_order_status', {
      p_po_id: po.id,
      p_is_confirmed: patch.isConfirmed ?? null,
      p_is_delivered: patch.isDelivered ?? null,
      p_is_paid: patch.isPaid ?? null,
      p_payment_method: patch.paymentMethod ?? null,
      p_status: patch.status ?? null,
    });

    if (rpcRes.error) {
      if (
        /function|update_purchase_order_status|does not exist|schema cache/i.test(
          rpcRes.error.message,
        )
      ) {
        return {
          ok: false,
          errorMessage:
            'Cơ sở dữ liệu chưa có hàm cập nhật trạng thái đơn nhập (update_purchase_order_status). Vui lòng chạy db_creat/upgrade_schema_19.sql trong Supabase SQL Editor.',
        };
      }
      return { ok: false, errorMessage: rpcRes.error.message };
    }

    const data = (rpcRes.data ?? {}) as Record<string, unknown>;
    return {
      ok: true,
      purchaseOrder: {
        id: typeof data.id === 'string' ? data.id : po.id,
        status: (typeof data.status === 'string'
          ? data.status
          : po.status) as PurchaseOrderStatus | undefined,
        isConfirmed:
          typeof data.is_confirmed === 'boolean'
            ? data.is_confirmed
            : po.isConfirmed,
        isDelivered:
          typeof data.is_delivered === 'boolean'
            ? data.is_delivered
            : po.isDelivered,
        isPaid:
          typeof data.is_paid === 'boolean' ? data.is_paid : po.isPaid,
        paidAmount:
          data.paid_amount !== undefined && data.paid_amount !== null
            ? Number(data.paid_amount)
            : po.paidAmount,
        stockAdded:
          typeof data.stock_added === 'boolean'
            ? data.stock_added
            : po.stockAdded,
        paymentMethod:
          typeof data.payment_method === 'string'
            ? data.payment_method
            : po.paymentMethod,
      },
    };
  } catch (err) {
    return {
      ok: false,
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Lỗi cập nhật trạng thái phiếu nhập hàng',
    };
  }
}

export function mapSupabaseUserProfileRow(
  row: Record<string, unknown>,
): UserProfileRecord {
  const createdIso =
    typeof row.created_at === 'string' ? row.created_at : undefined;
  const updatedIso =
    typeof row.updated_at === 'string' ? row.updated_at : undefined;

  return {
    userId: String(row.user_id ?? ''),
    email: String(row.email ?? ''),
    fullName: String(row.full_name ?? ''),
    phone: String(row.phone ?? ''),
    notes: String(row.notes ?? ''),
    role: normalizeRole(row.role),
    createdAt: createdIso ? formatDateTimeDisplay(createdIso) : undefined,
    updatedAt: updatedIso ? formatDateTimeDisplay(updatedIso) : undefined,
  };
}

export async function fetchAdminUsers(): Promise<{
  users: UserProfileRecord[];
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey, profilesTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { users: [], errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase
      .from(profilesTable)
      .select('*')
      .order('created_at', { ascending: true });

    if (error) {
      return { users: [], errorMessage: error.message };
    }

    return {
      users: (data ?? []).map((row) =>
        mapSupabaseUserProfileRow(row as Record<string, unknown>),
      ),
    };
  } catch (err) {
    return {
      users: [],
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi tải danh sách người dùng',
    };
  }
}

export interface UpdateAdminUserProfileInput {
  userId: string;
  fullName: string;
  phone: string;
  notes: string;
  role: UserRole;
}

export async function updateAdminUserProfile(
  input: UpdateAdminUserProfileInput,
): Promise<{ user: UserProfileRecord | null; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, profilesTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { user: null, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  const cleanPhone = input.phone.replace(/[\s.-]/g, '').trim();
  const safeRole: UserRole =
    input.role === 'admin'
      ? 'admin'
      : input.role === 'manager'
        ? 'manager'
        : 'staff';
  const payload = {
    full_name: input.fullName.trim(),
    phone: cleanPhone,
    notes: input.notes.trim(),
    role: safeRole,
  };

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase
      .from(profilesTable)
      .update(payload)
      .eq('user_id', input.userId)
      .select('*')
      .single();

    if (error) {
      return {
        user: null,
        errorMessage:
          error.message.includes('phone') ||
          error.message.includes('notes') ||
          error.message.includes('user_profiles_role_check')
            ? 'Cấu trúc bảng user_profiles chưa được cập nhật quyền manager hoặc cột phone/notes. Vui lòng chạy script db_creat/upgrade_schema_01.sql (hoặc db_creat/schema.sql nếu tạo mới) trong Supabase SQL Editor.'
            : error.message,
      };
    }

    return {
      user: data
        ? mapSupabaseUserProfileRow(data as Record<string, unknown>)
        : null,
    };
  } catch (err) {
    return {
      user: null,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi cập nhật hồ sơ người dùng',
    };
  }
}

export function mapSupabaseCashVoucherRow(
  row: Record<string, unknown>,
): CashVoucherRecord {
  const voucherDateIso =
    typeof row.voucher_date === 'string'
      ? row.voucher_date
      : typeof row.created_at === 'string'
        ? row.created_at
        : undefined;

  return {
    id: String(row.id ?? ''),
    voucherCode: String(row.voucher_code ?? ''),
    voucherType: row.voucher_type === 'payment' ? 'payment' : 'receipt',
    category: String(row.category ?? 'other_income') as CashVoucherCategory,
    amount: Math.max(0, Number(row.amount ?? 0)),
    paymentMethod: String(row.payment_method ?? 'cash') as CashVoucherPaymentMethod,
    customerId:
      typeof row.customer_id === 'string' && row.customer_id
        ? row.customer_id
        : null,
    supplierId:
      typeof row.supplier_id === 'string' && row.supplier_id
        ? row.supplier_id
        : null,
    orderId:
      typeof row.order_id === 'string' && row.order_id ? row.order_id : null,
    purchaseOrderId:
      typeof row.purchase_order_id === 'string' && row.purchase_order_id
        ? row.purchase_order_id
        : null,
    relatedCode: String(row.related_code ?? ''),
    counterpartyName: String(row.counterparty_name ?? ''),
    note: String(row.note ?? ''),
    voucherDate: voucherDateIso ? formatDateTimeDisplay(voucherDateIso) : '',
    voucherDateIso,
    createdByEmail: String(row.created_by_email ?? ''),
    isAutoGenerated: Boolean(row.is_auto_generated),
    createdAt:
      typeof row.created_at === 'string'
        ? formatDateTimeDisplay(row.created_at)
        : undefined,
  };
}

export async function fetchCashVouchers(
  userRole?: UserRole,
  currentUserEmail?: string | null,
): Promise<{
  vouchers: CashVoucherRecord[];
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey, cashVouchersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { vouchers: [], errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase
      .from(cashVouchersTable)
      .select('*')
      .order('voucher_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) {
      return {
        vouchers: [],
        errorMessage: /cash_vouchers|schema cache|does not exist/i.test(error.message)
          ? 'Chưa có bảng phiếu thu chi cash_vouchers trên Supabase. Vui lòng chạy script db_creat/upgrade_schema_06.sql trong Supabase SQL Editor.'
          : error.message,
      };
    }

    const mapped = (data ?? []).map((row) =>
      mapSupabaseCashVoucherRow(row as Record<string, unknown>),
    );
    return {
      vouchers: userRole
        ? filterCashVouchersForRole(mapped, userRole, currentUserEmail)
        : mapped,
    };
  } catch (err) {
    return {
      vouchers: [],
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi tải danh sách phiếu thu/chi',
    };
  }
}

export interface CreateCashVoucherInput {
  voucherCode: string;
  voucherType: CashVoucherType;
  category: CashVoucherCategory;
  amount: number;
  paymentMethod: CashVoucherPaymentMethod | string;
  customerId?: string | null;
  supplierId?: string | null;
  orderId?: string | null;
  purchaseOrderId?: string | null;
  relatedCode?: string;
  counterpartyName?: string;
  note?: string;
  voucherDateIso?: string;
}

export async function createCashVoucherInSupabase(
  input: CreateCashVoucherInput,
): Promise<{ id?: string; voucherCode?: string; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase.rpc('create_cash_voucher', {
      p_voucher_code: input.voucherCode.trim(),
      p_voucher_type: input.voucherType,
      p_category: input.category,
      p_amount: Math.max(0, Number(input.amount) || 0),
      p_payment_method: input.paymentMethod || 'cash',
      p_customer_id: input.customerId || null,
      p_supplier_id: input.supplierId || null,
      p_order_id: input.orderId || null,
      p_purchase_order_id: input.purchaseOrderId || null,
      p_related_code: (input.relatedCode ?? '').trim(),
      p_counterparty_name: (input.counterpartyName ?? '').trim(),
      p_note: (input.note ?? '').trim(),
      p_voucher_date: input.voucherDateIso || new Date().toISOString(),
    });

    if (error) {
      return {
        errorMessage: /create_cash_voucher|cash_vouchers|function|schema cache/i.test(
          error.message,
        )
          ? 'Chưa có hàm create_cash_voucher hoặc bảng cash_vouchers trên Supabase. Vui lòng chạy script db_creat/upgrade_schema_06.sql trong Supabase SQL Editor.'
          : error.message,
      };
    }

    const resObj = (data ?? {}) as Record<string, unknown>;
    return {
      id: typeof resObj.id === 'string' ? resObj.id : undefined,
      voucherCode:
        typeof resObj.voucher_code === 'string'
          ? resObj.voucher_code
          : input.voucherCode.trim(),
    };
  } catch (err) {
    return {
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi lập phiếu thu/chi trên Supabase',
    };
  }
}

export async function deleteCashVoucherInSupabase(
  voucherId: string,
): Promise<{ ok: boolean; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: false, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { error } = await supabase.rpc('delete_cash_voucher', {
      p_voucher_id: voucherId,
    });

    if (error) {
      return {
        ok: false,
        errorMessage: /delete_cash_voucher|cash_vouchers|function|schema cache/i.test(
          error.message,
        )
          ? 'Chưa có hàm delete_cash_voucher trên Supabase. Vui lòng chạy script db_creat/upgrade_schema_06.sql trong Supabase SQL Editor.'
          : error.message,
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi xóa phiếu thu/chi trên Supabase',
    };
  }
}

export interface BulkDeleteResult {
  ok: boolean;
  deletedCount: number;
  adjustedProductCount: number;
  deletedVoucherCount: number;
  errorMessage?: string;
}

export async function adminBulkDeleteOrdersInSupabase(input: {
  orderIds: string[];
  orderCodes: string[];
  adjustStock: boolean;
  deleteLinkedVouchers?: boolean;
}): Promise<BulkDeleteResult> {
  const cleanOrderCodes = Array.from(
    new Set(input.orderCodes.map((c) => c.trim()).filter(Boolean)),
  );
  const remoteUuids = Array.from(
    new Set(input.orderIds.map((id) => id.trim()).filter((id) => isValidUuid(id))),
  );

  if (remoteUuids.length === 0 && cleanOrderCodes.length === 0) {
    return {
      ok: true,
      deletedCount: 0,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
    };
  }

  const { supabaseUrl, supabaseAnonKey, ordersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    removeOrdersFromStoredCache(input.orderIds, cleanOrderCodes);
    return {
      ok: true,
      deletedCount: cleanOrderCodes.length || input.orderIds.length,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
    };
  }

  if (remoteUuids.length === 0) {
    removeOrdersFromStoredCache(input.orderIds, cleanOrderCodes);
    return {
      ok: true,
      deletedCount: cleanOrderCodes.length,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
    };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase.rpc('admin_bulk_delete_orders', {
      p_order_ids: remoteUuids,
      p_adjust_stock: Boolean(input.adjustStock),
      p_delete_linked_vouchers: input.deleteLinkedVouchers !== false,
    });

    if (!error && data) {
      removeOrdersFromStoredCache(input.orderIds, cleanOrderCodes);
      const resObj = data as Record<string, unknown>;
      return {
        ok: true,
        deletedCount: Number(resObj.deleted_count ?? remoteUuids.length),
        adjustedProductCount: Number(resObj.adjusted_products ?? 0),
        deletedVoucherCount: Number(resObj.deleted_vouchers ?? 0),
      };
    }

    if (
      error &&
      /admin_bulk_delete_orders|function|schema cache/i.test(error.message)
    ) {
      if (input.adjustStock) {
        return {
          ok: false,
          deletedCount: 0,
          adjustedProductCount: 0,
          deletedVoucherCount: 0,
          errorMessage:
            'Cần chạy script db_creat/upgrade_schema_07.sql trong Supabase SQL Editor để hỗ trợ xóa đơn hàng hàng loạt kèm điều chỉnh tồn kho.',
        };
      }
      const delRes = await supabase
        .from(ordersTable)
        .delete()
        .in('id', remoteUuids);
      if (delRes.error) {
        return {
          ok: false,
          deletedCount: 0,
          adjustedProductCount: 0,
          deletedVoucherCount: 0,
          errorMessage: delRes.error.message,
        };
      }
      removeOrdersFromStoredCache(input.orderIds, cleanOrderCodes);
      return {
        ok: true,
        deletedCount: remoteUuids.length,
        adjustedProductCount: 0,
        deletedVoucherCount: 0,
      };
    }

    return {
      ok: false,
      deletedCount: 0,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
      errorMessage: error?.message ?? 'Không thể xóa hàng loạt đơn hàng.',
    };
  } catch (err) {
    return {
      ok: false,
      deletedCount: 0,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi xóa hàng loạt đơn hàng',
    };
  }
}

export async function adminBulkDeletePurchaseOrdersInSupabase(input: {
  poIds: string[];
  adjustStock: boolean;
  deleteLinkedVouchers?: boolean;
}): Promise<BulkDeleteResult> {
  const remoteUuids = Array.from(
    new Set(input.poIds.map((id) => id.trim()).filter((id) => isValidUuid(id))),
  );
  if (remoteUuids.length === 0) {
    return {
      ok: true,
      deletedCount: 0,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
    };
  }

  const { supabaseUrl, supabaseAnonKey, purchaseOrdersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      ok: false,
      deletedCount: 0,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
      errorMessage: 'Chưa cấu hình Supabase.',
    };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase.rpc(
      'admin_bulk_delete_purchase_orders',
      {
        p_po_ids: remoteUuids,
        p_adjust_stock: Boolean(input.adjustStock),
        p_delete_linked_vouchers: input.deleteLinkedVouchers !== false,
      },
    );

    if (!error && data) {
      const resObj = data as Record<string, unknown>;
      return {
        ok: true,
        deletedCount: Number(resObj.deleted_count ?? remoteUuids.length),
        adjustedProductCount: Number(resObj.adjusted_products ?? 0),
        deletedVoucherCount: Number(resObj.deleted_vouchers ?? 0),
      };
    }

    if (
      error &&
      /admin_bulk_delete_purchase_orders|function|schema cache/i.test(
        error.message,
      )
    ) {
      if (input.adjustStock) {
        return {
          ok: false,
          deletedCount: 0,
          adjustedProductCount: 0,
          deletedVoucherCount: 0,
          errorMessage:
            'Cần chạy script db_creat/upgrade_schema_07.sql trong Supabase SQL Editor để hỗ trợ xóa phiếu nhập hàng loạt kèm hoàn tác tồn kho.',
        };
      }
      const delRes = await supabase
        .from(purchaseOrdersTable)
        .delete()
        .in('id', remoteUuids);
      if (delRes.error) {
        return {
          ok: false,
          deletedCount: 0,
          adjustedProductCount: 0,
          deletedVoucherCount: 0,
          errorMessage: delRes.error.message,
        };
      }
      return {
        ok: true,
        deletedCount: remoteUuids.length,
        adjustedProductCount: 0,
        deletedVoucherCount: 0,
      };
    }

    return {
      ok: false,
      deletedCount: 0,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
      errorMessage: error?.message ?? 'Không thể xóa hàng loạt phiếu nhập hàng.',
    };
  } catch (err) {
    return {
      ok: false,
      deletedCount: 0,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Lỗi xóa hàng loạt phiếu nhập hàng',
    };
  }
}

export function mapPriceTierRow(row: Record<string, unknown>): PriceTierRecord {
  return {
    id: String(row.id ?? ''),
    code: String(row.code ?? ''),
    name: String(row.name ?? ''),
    discountPercent: Math.min(100, Math.max(0, Number(row.discount_percent ?? 0) || 0)),
    sortOrder: Number(row.sort_order ?? 0) || 0,
    isDefault: Boolean(row.is_default),
    isActive: row.is_active !== false,
    notes: String(row.notes ?? ''),
  };
}

export async function fetchPriceTiers(): Promise<{
  priceTiers: PriceTierRecord[];
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey, priceTiersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      priceTiers: DEFAULT_PRICE_TIERS,
      errorMessage: 'Chưa cấu hình Supabase, đang dùng bảng giá mặc định trên máy.',
    };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase
      .from(priceTiersTable)
      .select('*')
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });

    if (error) {
      return {
        priceTiers: DEFAULT_PRICE_TIERS,
        errorMessage: /price_tiers|schema cache|does not exist/i.test(error.message)
          ? 'Chưa có bảng price_tiers trên Supabase. Hãy chạy script db_creat/upgrade_schema_08.sql trong Supabase SQL Editor (hiện đang dùng bảng giá mẫu tạm thời).'
          : error.message,
      };
    }

    const mapped = (data ?? []).map((row) =>
      mapPriceTierRow(row as Record<string, unknown>),
    );
    return {
      priceTiers: mapped.length > 0 ? mapped : DEFAULT_PRICE_TIERS,
    };
  } catch (err) {
    return {
      priceTiers: DEFAULT_PRICE_TIERS,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi tải danh sách bảng giá',
    };
  }
}

export async function upsertPriceTier(input: {
  id?: string;
  code: string;
  name: string;
  discountPercent: number;
  sortOrder: number;
  isDefault: boolean;
  isActive: boolean;
  notes: string;
}): Promise<{ priceTier?: PriceTierRecord; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, priceTiersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const cleanCode = input.code
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_');
    if (!cleanCode || !input.name.trim()) {
      return { errorMessage: 'Cần nhập mã bảng giá và tên bảng giá.' };
    }

    if (input.isDefault) {
      await supabase
        .from(priceTiersTable)
        .update({ is_default: false })
        .neq('code', cleanCode);
    }

    const payload = {
      code: cleanCode,
      name: input.name.trim(),
      discount_percent:
        Math.round(
          Math.min(100, Math.max(0, Number(input.discountPercent) || 0)) *
            100 *
            (1 + Number.EPSILON),
        ) / 100,
      sort_order: Number(input.sortOrder) || 0,
      is_default: Boolean(input.isDefault),
      is_active: Boolean(input.isActive),
      notes: input.notes.trim(),
    };

    const query =
      input.id && isValidUuid(input.id)
        ? supabase
            .from(priceTiersTable)
            .update(payload)
            .eq('id', input.id)
            .select()
            .single()
        : supabase.from(priceTiersTable).insert(payload).select().single();

    const { data, error } = await query;
    if (error || !data) {
      return {
        errorMessage: /price_tiers|schema cache|does not exist/i.test(
          error?.message ?? '',
        )
          ? 'Chưa có bảng price_tiers trên Supabase. Hãy chạy script db_creat/upgrade_schema_08.sql trong Supabase SQL Editor.'
          : error?.message ?? 'Không thể lưu bảng giá.',
      };
    }

    return { priceTier: mapPriceTierRow(data as Record<string, unknown>) };
  } catch (err) {
    return {
      errorMessage: err instanceof Error ? err.message : 'Lỗi lưu bảng giá',
    };
  }
}

export async function deletePriceTier(
  tierId: string,
): Promise<{ errorMessage?: string }> {
  if (!isValidUuid(tierId)) {
    return { errorMessage: 'Không thể xóa bảng giá mẫu chưa đồng bộ Supabase.' };
  }
  const { supabaseUrl, supabaseAnonKey, priceTiersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { error } = await supabase
      .from(priceTiersTable)
      .delete()
      .eq('id', tierId);
    return error ? { errorMessage: error.message } : {};
  } catch (err) {
    return {
      errorMessage: err instanceof Error ? err.message : 'Lỗi xóa bảng giá',
    };
  }
}

export async function fetchProductTierPrices(): Promise<{
  productTierPrices: ProductTierPriceRecord[];
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey, productTierPricesTable } =
    getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { productTierPrices: [] };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase
      .from(productTierPricesTable)
      .select('id, product_id, price_tier_id, price');

    if (error) {
      return {
        productTierPrices: [],
        errorMessage: /product_tier_prices|schema cache|does not exist/i.test(
          error.message,
        )
          ? undefined
          : error.message,
      };
    }

    return {
      productTierPrices: (data ?? []).map((row) => {
        const rec = row as Record<string, unknown>;
        return {
          id: typeof rec.id === 'string' ? rec.id : undefined,
          productId: String(rec.product_id ?? ''),
          priceTierId: String(rec.price_tier_id ?? ''),
          price: Math.max(0, Number(rec.price ?? 0) || 0),
        };
      }),
    };
  } catch (err) {
    return {
      productTierPrices: [],
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi tải giá sỉ theo sản phẩm',
    };
  }
}

export async function upsertProductTierPrices(
  entries: Array<{ productId: string; priceTierId: string; price: number | null }>,
): Promise<{ savedCount: number; deletedCount: number; errorMessage?: string }> {
  const { supabaseUrl, supabaseAnonKey, productTierPricesTable } =
    getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { savedCount: 0, deletedCount: 0, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  const toUpsert = entries.filter(
    (e) =>
      isValidUuid(e.productId) &&
      isValidUuid(e.priceTierId) &&
      e.price !== null &&
      Number.isFinite(Number(e.price)) &&
      Number(e.price) >= 0,
  );
  const toDelete = entries.filter(
    (e) => isValidUuid(e.productId) && isValidUuid(e.priceTierId) && e.price === null,
  );

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);

    if (toUpsert.length > 0) {
      const payload = toUpsert.map((e) => ({
        product_id: e.productId,
        price_tier_id: e.priceTierId,
        price: Math.max(0, Math.round(Number(e.price))),
      }));
      const { error } = await supabase
        .from(productTierPricesTable)
        .upsert(payload, { onConflict: 'product_id,price_tier_id' });
      if (error) {
        return {
          savedCount: 0,
          deletedCount: 0,
          errorMessage: /product_tier_prices|schema cache|does not exist/i.test(
            error.message,
          )
            ? 'Chưa có bảng product_tier_prices trên Supabase. Hãy chạy script db_creat/upgrade_schema_08.sql trong Supabase SQL Editor.'
            : error.message,
        };
      }
    }

    for (const del of toDelete) {
      const { error } = await supabase
        .from(productTierPricesTable)
        .delete()
        .eq('product_id', del.productId)
        .eq('price_tier_id', del.priceTierId);
      if (error) {
        return {
          savedCount: toUpsert.length,
          deletedCount: 0,
          errorMessage: error.message,
        };
      }
    }

    return {
      savedCount: toUpsert.length,
      deletedCount: toDelete.length,
    };
  } catch (err) {
    return {
      savedCount: 0,
      deletedCount: 0,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi lưu bảng giá sản phẩm',
    };
  }
}

export async function createWholesaleOrderInSupabase(
  order: OrderRecord,
): Promise<{
  order: OrderRecord;
  synced: boolean;
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { order, synced: false };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      return {
        order,
        synced: false,
        errorMessage: 'Phiên đăng nhập quản lý đã hết hạn.',
      };
    }

    const itemPayloads = order.items.map((item) => ({
      product_id: isValidUuid(item.productId) ? item.productId : null,
      sku: item.sku,
      product_name: item.name,
      variant: item.variant,
      unit: item.unit,
      unit_price: item.unitPrice,
      cost_price:
        item.costPrice !== undefined && Number.isFinite(Number(item.costPrice))
          ? Math.max(0, Number(item.costPrice))
          : null,
      quantity: item.quantity,
      conversion_factor: Math.max(0.01, Number(item.conversionFactor ?? 1) || 1),
      discount_percent: Math.max(0, Number(item.discountPercent ?? 0) || 0),
      discount_amount: Math.max(0, Number(item.discountAmount ?? 0) || 0),
      line_total: Math.round(item.unitPrice * item.quantity),
      image_url: item.image || null,
    }));

    const normalizedExtraFees = normalizeExtraFees(order.extraFees);
    const { data, error } = await supabase.rpc('create_wholesale_order', {
      p_order_code: order.orderCode,
      p_customer_id: isValidUuid(order.customerId) ? order.customerId : null,
      p_customer_name: order.customerName,
      p_phone: order.phone,
      p_delivery_method: order.deliveryMethod,
      p_address: order.address,
      p_note: order.note,
      p_payment_method: order.paymentMethod,
      p_price_tier_id: isValidUuid(order.priceTierId) ? order.priceTierId : null,
      p_price_tier_name: order.priceTierName ?? 'Bán buôn',
      p_items: itemPayloads,
      p_discount_amount: Math.max(0, Number(order.discountAmount ?? 0)),
      p_extra_fees: normalizedExtraFees,
      p_paid_amount:
        order.paidAmount !== undefined && order.paidAmount !== null
          ? Math.max(0, Number(order.paidAmount))
          : null,
      p_mark_completed: Boolean(order.isDelivered),
    });

    if (error || !data) {
      const msg = error?.message ?? 'Không thể lưu phiếu xuất bán buôn.';
      return {
        order,
        synced: false,
        errorMessage: /create_wholesale_order|function|schema cache/i.test(msg)
          ? 'Chưa có hàm create_wholesale_order trên Supabase. Vui lòng chạy script db_creat/upgrade_schema_08.sql trong Supabase SQL Editor.'
          : msg,
      };
    }

    const rpcData = data as Record<string, unknown>;
    const orderUuid =
      typeof rpcData.id === 'string' && rpcData.id ? rpcData.id : order.id;
    const customerUuid =
      typeof rpcData.customer_id === 'string' && rpcData.customer_id
        ? rpcData.customer_id
        : order.customerId;

    return {
      order: {
        ...order,
        id: orderUuid,
        customerId: customerUuid ?? null,
        subtotal:
          rpcData.subtotal !== undefined
            ? Number(rpcData.subtotal)
            : order.subtotal,
        discountAmount:
          rpcData.discount_amount !== undefined
            ? Number(rpcData.discount_amount)
            : order.discountAmount,
        extraFeeTotal:
          rpcData.extra_fee_total !== undefined
            ? Number(rpcData.extra_fee_total)
            : order.extraFeeTotal,
        total:
          rpcData.total_amount !== undefined
            ? Number(rpcData.total_amount)
            : order.total,
        paidAmount:
          rpcData.paid_amount !== undefined
            ? Number(rpcData.paid_amount)
            : order.paidAmount,
        isPaid:
          rpcData.is_paid !== undefined ? Boolean(rpcData.is_paid) : order.isPaid,
        orderType: 'wholesale',
        priceTierId:
          typeof rpcData.price_tier_id === 'string' && rpcData.price_tier_id
            ? rpcData.price_tier_id
            : order.priceTierId,
        priceTierName:
          typeof rpcData.price_tier_name === 'string' && rpcData.price_tier_name
            ? rpcData.price_tier_name
            : order.priceTierName,
        syncedToSupabase: true,
      },
      synced: true,
    };
  } catch (err) {
    return {
      order,
      synced: false,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi kết nối Supabase khi xuất bán buôn',
    };
  }
}

export async function bulkUpdateAdminProducts(input: {
  productIds: string[];
  categoryId?: string | null;
  vatPercent?: number | null;
  baseUnit?: string;
  isActive?: boolean;
  isFeatured?: boolean;
  minStock?: number | null;
  maxStock?: number | null;
}): Promise<{ updatedCount: number; errorMessage?: string }> {
  const remoteIds = Array.from(
    new Set(input.productIds.map((id) => id.trim()).filter((id) => isValidUuid(id))),
  );
  if (remoteIds.length === 0) {
    return { updatedCount: 0, errorMessage: 'Không có mã hàng hợp lệ để cập nhật.' };
  }

  const { supabaseUrl, supabaseAnonKey, adminProductsTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { updatedCount: 0, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  const payload: Record<string, unknown> = {};
  if (input.categoryId !== undefined) {
    payload.category_id = input.categoryId || null;
  }
  if (input.vatPercent !== undefined) {
    payload.vat_percent =
      input.vatPercent !== null && Number.isFinite(Number(input.vatPercent))
        ? Math.min(100, Math.max(0, Number(Number(input.vatPercent).toFixed(2))))
        : null;
  }
  if (input.baseUnit !== undefined && input.baseUnit.trim()) {
    payload.base_unit = input.baseUnit.trim();
  }
  if (typeof input.isActive === 'boolean') {
    payload.is_active = input.isActive;
  }
  if (typeof input.isFeatured === 'boolean') {
    payload.is_featured = input.isFeatured;
  }
  if (input.minStock !== undefined) {
    payload.min_stock =
      input.minStock !== null && Number.isFinite(Number(input.minStock))
        ? Math.max(0, Number(input.minStock))
        : null;
  }
  if (input.maxStock !== undefined) {
    payload.max_stock =
      input.maxStock !== null && Number.isFinite(Number(input.maxStock))
        ? Math.max(0, Number(input.maxStock))
        : null;
  }

  if (Object.keys(payload).length === 0) {
    return { updatedCount: 0, errorMessage: 'Chưa có trường nào được chọn để cập nhật.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    let { error } = await supabase
      .from(adminProductsTable)
      .update(payload)
      .in('id', remoteIds);

    if (error && /min_stock/i.test(error.message) && payload.min_stock === null) {
      const retry = await supabase
        .from(adminProductsTable)
        .update({ ...payload, min_stock: 0 })
        .in('id', remoteIds);
      error = retry.error;
    }

    if (error && /is_featured/i.test(error.message)) {
      return {
        updatedCount: 0,
        errorMessage:
          'Bảng products trên Supabase chưa có cột is_featured. Vui lòng chạy file db_creat/upgrade_schema_13.sql trong Supabase SQL Editor.',
      };
    }

    if (error && /vat_percent/i.test(error.message)) {
      return {
        updatedCount: 0,
        errorMessage:
          'Bảng products trên Supabase chưa có cột vat_percent. Vui lòng chạy file db_creat/upgrade_schema_12.sql trong Supabase SQL Editor.',
      };
    }

    if (error) {
      return { updatedCount: 0, errorMessage: error.message };
    }
    return { updatedCount: remoteIds.length };
  } catch (err) {
    return {
      updatedCount: 0,
      errorMessage: err instanceof Error ? err.message : 'Lỗi cập nhật hàng loạt hàng hóa',
    };
  }
}

export async function bulkDeleteAdminProducts(
  productIds: string[],
): Promise<{ deletedCount: number; errorMessage?: string }> {
  const remoteIds = Array.from(
    new Set(productIds.map((id) => id.trim()).filter((id) => isValidUuid(id))),
  );
  if (remoteIds.length === 0) {
    return { deletedCount: 0, errorMessage: 'Không có hàng hóa hợp lệ để xóa.' };
  }
  const { supabaseUrl, supabaseAnonKey, adminProductsTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { deletedCount: 0, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { error } = await supabase
      .from(adminProductsTable)
      .delete()
      .in('id', remoteIds);
    if (error) {
      return { deletedCount: 0, errorMessage: error.message };
    }
    return { deletedCount: remoteIds.length };
  } catch (err) {
    return {
      deletedCount: 0,
      errorMessage: err instanceof Error ? err.message : 'Lỗi xóa hàng loạt hàng hóa',
    };
  }
}

export async function bulkDeletePurchaseOrdersAutoStock(
  poIds: string[],
): Promise<BulkDeleteResult> {
  const remoteUuids = Array.from(
    new Set(poIds.map((id) => id.trim()).filter((id) => isValidUuid(id))),
  );
  if (remoteUuids.length === 0) {
    return {
      ok: true,
      deletedCount: 0,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
    };
  }

  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      ok: false,
      deletedCount: 0,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
      errorMessage: 'Chưa cấu hình Supabase.',
    };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase.rpc(
      'bulk_delete_purchase_orders_auto_stock',
      { p_po_ids: remoteUuids },
    );

    if (error) {
      return {
        ok: false,
        deletedCount: 0,
        adjustedProductCount: 0,
        deletedVoucherCount: 0,
        errorMessage: /bulk_delete_purchase_orders_auto_stock|function|schema cache/i.test(
          error.message,
        )
          ? 'Cần chạy script db_creat/upgrade_schema_10.sql trong Supabase SQL Editor để xóa phiếu nhập hàng kèm tự động hoàn tác tồn kho.'
          : error.message,
      };
    }

    const resObj = (data ?? {}) as Record<string, unknown>;
    return {
      ok: true,
      deletedCount: Number(resObj.deleted_count ?? remoteUuids.length),
      adjustedProductCount: Number(resObj.adjusted_products ?? 0),
      deletedVoucherCount: Number(resObj.deleted_vouchers ?? 0),
    };
  } catch (err) {
    return {
      ok: false,
      deletedCount: 0,
      adjustedProductCount: 0,
      deletedVoucherCount: 0,
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Lỗi xóa hàng loạt phiếu nhập hàng',
    };
  }
}

export async function bulkUpdatePurchaseOrdersNote(
  poIds: string[],
  note: string,
): Promise<{ updatedCount: number; errorMessage?: string }> {
  const remoteUuids = Array.from(
    new Set(poIds.map((id) => id.trim()).filter((id) => isValidUuid(id))),
  );
  if (remoteUuids.length === 0) {
    return { updatedCount: 0, errorMessage: 'Chưa chọn phiếu nhập hợp lệ.' };
  }
  const { supabaseUrl, supabaseAnonKey, purchaseOrdersTable } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { updatedCount: 0, errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { error } = await supabase
      .from(purchaseOrdersTable)
      .update({ note: note.trim() })
      .in('id', remoteUuids);
    if (error) {
      return { updatedCount: 0, errorMessage: error.message };
    }
    return { updatedCount: remoteUuids.length };
  } catch (err) {
    return {
      updatedCount: 0,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi cập nhật ghi chú phiếu nhập',
    };
  }
}

export async function bulkSettlePurchaseOrdersPaid(
  purchaseOrders: PurchaseOrderRecord[],
  existingVoucherCodes: string[],
): Promise<{ settledCount: number; totalPaidAmount: number; errorMessage?: string }> {
  const usedCodes = [...existingVoucherCodes];
  let settledCount = 0;
  let totalPaidAmount = 0;
  const now = new Date();

  for (const po of purchaseOrders) {
    const debt = getPurchaseOrderRemainingDebt(po);
    if (debt <= 0) continue;
    const code = generateVoucherCode('payment', now, usedCodes, po.supplierName);
    usedCodes.push(code);
    const res = await createCashVoucherInSupabase({
      voucherCode: code,
      voucherType: 'payment',
      category: 'supplier_debt',
      amount: debt,
      paymentMethod: 'cash',
      supplierId: po.supplierId ?? null,
      purchaseOrderId: po.id ?? null,
      relatedCode: po.poCode,
      counterpartyName: po.supplierName || 'Nhà cung cấp',
      note: `Chi trả công nợ phiếu nhập ${po.poCode}`,
    });
    if (res.errorMessage) {
      return {
        settledCount,
        totalPaidAmount,
        errorMessage: `Lỗi thanh toán phiếu ${po.poCode}: ${res.errorMessage}`,
      };
    }
    settledCount += 1;
    totalPaidAmount += debt;
  }

  return { settledCount, totalPaidAmount };
}

export async function bulkDeleteCashVouchersInSupabase(
  voucherIds: string[],
): Promise<{ deletedCount: number; errorMessage?: string }> {
  const remoteUuids = Array.from(
    new Set(voucherIds.map((id) => id.trim()).filter((id) => isValidUuid(id))),
  );
  if (remoteUuids.length === 0) {
    return { deletedCount: 0, errorMessage: 'Chưa chọn phiếu thu/chi hợp lệ.' };
  }

  let deletedCount = 0;
  for (const id of remoteUuids) {
    const res = await deleteCashVoucherInSupabase(id);
    if (!res.ok) {
      return {
        deletedCount,
        errorMessage: res.errorMessage ?? 'Không thể xóa phiếu thu/chi.',
      };
    }
    deletedCount += 1;
  }

  return { deletedCount };
}

const VALID_STOCK_MOVEMENT_TYPES: ReadonlySet<StockMovementType> = new Set([
  'purchase_in',
  'sale_out',
  'sale_cancel_in',
  'order_edit_adjust',
  'manual_adjust',
  'initial_stock',
]);

export function mapStockMovementRow(
  row: Record<string, unknown>,
): StockMovementRecord {
  const rawType = String(row.movement_type ?? 'manual_adjust');
  const movementType: StockMovementType = VALID_STOCK_MOVEMENT_TYPES.has(
    rawType as StockMovementType,
  )
    ? (rawType as StockMovementType)
    : 'manual_adjust';
  const createdAtIso =
    typeof row.created_at === 'string' ? row.created_at : undefined;

  return {
    id: String(row.id ?? ''),
    productId: String(row.product_id ?? ''),
    sku: String(row.sku ?? ''),
    productName: String(row.product_name ?? ''),
    movementType,
    quantityDelta: Number(row.quantity_delta ?? 0),
    stockBefore: Number(row.stock_before ?? 0),
    stockAfter: Number(row.stock_after ?? 0),
    referenceCode: String(row.reference_code ?? ''),
    referenceType: String(row.reference_type ?? 'manual'),
    referenceId:
      typeof row.reference_id === 'string' && row.reference_id
        ? row.reference_id
        : null,
    note: String(row.note ?? ''),
    actorEmail: String(row.actor_email ?? ''),
    createdAt: createdAtIso ? formatDateTimeDisplay(createdAtIso) : '',
    createdAtIso,
  };
}

export async function fetchProductStockMovements(productId: string): Promise<{
  movements: StockMovementRecord[];
  errorMessage?: string;
}> {
  if (!isValidUuid(productId)) {
    return {
      movements: [],
      errorMessage: 'Sản phẩm chưa được lưu trên Supabase nên chưa có thẻ kho.',
    };
  }
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return { movements: [], errorMessage: 'Chưa cấu hình Supabase.' };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase
      .from('stock_movements')
      .select('*')
      .eq('product_id', productId)
      .order('created_at', { ascending: false })
      .limit(500);

    if (error) {
      if (
        /stock_movements|relation|does not exist|schema cache/i.test(
          error.message,
        )
      ) {
        return {
          movements: [],
          errorMessage:
            'Bảng thẻ kho (stock_movements) chưa được tạo trên Supabase. Vui lòng chạy file db_creat/upgrade_schema_14.sql trong Supabase SQL Editor.',
        };
      }
      return { movements: [], errorMessage: error.message };
    }

    return {
      movements: (data ?? []).map((row) =>
        mapStockMovementRow(row as Record<string, unknown>),
      ),
    };
  } catch (err) {
    return {
      movements: [],
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi tải thẻ kho sản phẩm',
    };
  }
}

export async function recalculateShopMetricsInSupabase(): Promise<{
  ok: boolean;
  productsUpdated: number;
  ordersUpdated: number;
  customersUpdated: number;
  purchaseOrdersUpdated: number;
  errorMessage?: string;
}> {
  const { supabaseUrl, supabaseAnonKey } = getAdminConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      ok: false,
      productsUpdated: 0,
      ordersUpdated: 0,
      customersUpdated: 0,
      purchaseOrdersUpdated: 0,
      errorMessage: 'Chưa cấu hình Supabase.',
    };
  }

  try {
    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      return {
        ok: false,
        productsUpdated: 0,
        ordersUpdated: 0,
        customersUpdated: 0,
        purchaseOrdersUpdated: 0,
        errorMessage: 'Phiên đăng nhập quản trị đã hết hạn.',
      };
    }

    const { data, error } = await supabase.rpc('recalculate_shop_metrics');
    if (error) {
      return {
        ok: false,
        productsUpdated: 0,
        ordersUpdated: 0,
        customersUpdated: 0,
        purchaseOrdersUpdated: 0,
        errorMessage: /recalculate_shop_metrics|function|schema cache/i.test(
          error.message,
        )
          ? 'Chưa có hàm recalculate_shop_metrics trên Supabase. Vui lòng chạy file db_creat/upgrade_schema_19.sql trong Supabase SQL Editor.'
          : error.message,
      };
    }

    const resObj = (data ?? {}) as Record<string, unknown>;
    return {
      ok: true,
      productsUpdated: Number(resObj.products_updated ?? 0),
      ordersUpdated: Number(resObj.orders_updated ?? 0),
      customersUpdated: Number(resObj.customers_updated ?? 0),
      purchaseOrdersUpdated: Number(resObj.purchase_orders_updated ?? 0),
    };
  } catch (err) {
    return {
      ok: false,
      productsUpdated: 0,
      ordersUpdated: 0,
      customersUpdated: 0,
      purchaseOrdersUpdated: 0,
      errorMessage:
        err instanceof Error ? err.message : 'Lỗi đối soát số liệu toàn hệ thống',
    };
  }
}





