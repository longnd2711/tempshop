import { getSupabaseClient } from './supabaseClient';
import type { ShopSettings } from '../types/shop';
import {
  DEFAULT_SHOP_SETTINGS,
  SHOP_SETTINGS_STORAGE_KEY,
  normalizeShopSettings,
} from '../utils/shopSettings';

function getSettingsClient() {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
  const supabaseUrl = env?.VITE_SUPABASE_URL?.trim();
  const supabaseAnonKey = env?.VITE_SUPABASE_ANON_KEY?.trim();
  if (!supabaseUrl || !supabaseAnonKey) {
    return null;
  }
  return getSupabaseClient(supabaseUrl, supabaseAnonKey);
}

export function loadCachedShopSettings(): ShopSettings {
  if (typeof window === 'undefined') {
    return DEFAULT_SHOP_SETTINGS;
  }
  try {
    const raw = window.localStorage.getItem(SHOP_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SHOP_SETTINGS;
    return normalizeShopSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_SHOP_SETTINGS;
  }
}

export function saveCachedShopSettings(settings: ShopSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      SHOP_SETTINGS_STORAGE_KEY,
      JSON.stringify(settings),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchShopSettingsFromSupabase(): Promise<ShopSettings> {
  const cached = loadCachedShopSettings();
  const supabase = getSettingsClient();
  if (!supabase) {
    return cached;
  }

  try {
    const { data, error } = await supabase
      .from('shop_settings')
      .select('settings')
      .eq('id', 'default')
      .maybeSingle();

    if (error || !data || !data.settings) {
      return cached;
    }

    const normalized = normalizeShopSettings(data.settings);
    saveCachedShopSettings(normalized);
    return normalized;
  } catch {
    return cached;
  }
}

export async function saveShopSettingsToSupabase(
  settings: ShopSettings,
): Promise<{
  success: boolean;
  savedToSupabase: boolean;
  message: string;
  settings: ShopSettings;
}> {
  const normalized = normalizeShopSettings(settings);
  saveCachedShopSettings(normalized);

  const supabase = getSettingsClient();
  if (!supabase) {
    return {
      success: true,
      savedToSupabase: false,
      message: 'Đã lưu cài đặt vào trình duyệt (chưa cấu hình Supabase).',
      settings: normalized,
    };
  }

  try {
    const { error } = await supabase.from('shop_settings').upsert(
      {
        id: 'default',
        settings: normalized,
      },
      { onConflict: 'id' },
    );

    if (error) {
      const msg = error.message || '';
      if (
        msg.includes('shop_settings') &&
        (msg.includes('does not exist') || msg.includes('schema cache'))
      ) {
        return {
          success: false,
          savedToSupabase: false,
          message:
            'Đã lưu tạm trên trình duyệt. Vui lòng chạy file db_creat/upgrade_schema_11.sql trong Supabase SQL Editor để đồng bộ cho mọi thiết bị.',
          settings: normalized,
        };
      }
      return {
        success: false,
        savedToSupabase: false,
        message: `Không thể lưu cài đặt lên Supabase: ${msg}`,
        settings: normalized,
      };
    }

    return {
      success: true,
      savedToSupabase: true,
      message: 'Đã lưu cài đặt cửa hàng và đồng bộ lên trang chủ!',
      settings: normalized,
    };
  } catch (err) {
    return {
      success: false,
      savedToSupabase: false,
      message:
        err instanceof Error
          ? `Lỗi kết nối khi lưu cài đặt: ${err.message}`
          : 'Lỗi kết nối khi lưu cài đặt.',
      settings: normalized,
    };
  }
}
