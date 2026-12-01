-- ============================================================================
-- NÂNG CẤP DATABASE SUPABASE - PHIÊN BẢN 11 (KHÔNG MẤT DỮ LIỆU)
-- Nội dung:
--   1. Tạo bảng public.shop_settings lưu cấu hình thông tin cửa hàng, tiêu đề
--      trang, các khối nội dung hiển thị trên trang chủ và mẫu in đặt hàng /
--      mẫu in hóa đơn bán hàng.
--   2. Mở quyền SELECT cho anon/authenticated để trang chủ hiển thị ngay,
--      và chỉ cho phép vai trò 'admin' cập nhật/ghi dữ liệu.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.shop_settings (
    id TEXT PRIMARY KEY DEFAULT 'default',
    settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_shop_settings_updated_at ON public.shop_settings;
CREATE TRIGGER trg_shop_settings_updated_at
    BEFORE UPDATE ON public.shop_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.shop_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read shop settings" ON public.shop_settings;
CREATE POLICY "Public read shop settings"
    ON public.shop_settings
    FOR SELECT
    TO anon, authenticated
    USING (true);

DROP POLICY IF EXISTS "Admin manage shop settings" ON public.shop_settings;
CREATE POLICY "Admin manage shop settings"
    ON public.shop_settings
    FOR ALL
    TO authenticated
    USING (public.current_app_role() = 'admin')
    WITH CHECK (public.current_app_role() = 'admin');

GRANT SELECT ON public.shop_settings TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.shop_settings TO authenticated;

INSERT INTO public.shop_settings (id, settings)
VALUES ('default', '{}'::jsonb)
ON CONFLICT (id) DO NOTHING;
