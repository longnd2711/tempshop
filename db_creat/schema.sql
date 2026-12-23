-- ============================================================================
-- SCHEMA KHỞI TẠO CƠ SỞ DỮ LIỆU SUPABASE MỚI (DÙNG CHO CỬA HÀNG MỚI TỪ ĐẦU)
-- Chú ý: Script này sẽ XÓA và TẠO LẠI toàn bộ bảng/hàm/view nếu đã tồn tại.
-- Chỉ dùng khi khởi tạo database mới tinh cho một shop mới.
-- Nếu muốn nâng cấp DB đang chạy mà KHÔNG mất dữ liệu, hãy chạy lần lượt các file
-- db_creat/upgrade_schema_01.sql, upgrade_schema_02.sql, ...
-- ============================================================================

-- 00. DỌN DẸP CẤU TRÚC CŨ (Nếu chạy trên DB mới reset)
DROP VIEW IF EXISTS public.staff_order_items;
DROP VIEW IF EXISTS public.public_products;
DROP TRIGGER IF EXISTS on_auth_user_created_profile ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user_profile();
DROP FUNCTION IF EXISTS public.create_wholesale_order(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, NUMERIC, JSONB, NUMERIC, BOOLEAN);
DROP FUNCTION IF EXISTS public.trg_fn_orders_stock_on_status_change();
DROP FUNCTION IF EXISTS public.trg_fn_products_stock_movement();
DROP FUNCTION IF EXISTS public.trg_fn_orders_audit_actors();
DROP FUNCTION IF EXISTS public.trg_fn_orders_sync_customer_stats();
DROP FUNCTION IF EXISTS public.refresh_customer_order_stats(UUID);
DROP FUNCTION IF EXISTS public.trg_fn_orders_before_delete();
DROP FUNCTION IF EXISTS public.trg_fn_purchase_orders_sync_cash_voucher();
DROP FUNCTION IF EXISTS public.trg_fn_purchase_orders_audit();
DROP FUNCTION IF EXISTS public.trg_fn_purchase_orders_before_delete();
DROP FUNCTION IF EXISTS public.recalculate_shop_metrics(BOOLEAN);
DROP FUNCTION IF EXISTS public.update_purchase_order(UUID, TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS public.update_purchase_order_status(UUID, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.bulk_delete_purchase_orders_auto_stock(UUID[]);
DROP FUNCTION IF EXISTS public.bulk_delete_orders_auto_stock(UUID[]);
DROP FUNCTION IF EXISTS public.bulk_update_orders_status(UUID[], TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.admin_bulk_delete_purchase_orders(UUID[], BOOLEAN, BOOLEAN);
DROP FUNCTION IF EXISTS public.admin_bulk_delete_orders(UUID[], BOOLEAN, BOOLEAN);
DROP FUNCTION IF EXISTS public.delete_cash_voucher(UUID);
DROP FUNCTION IF EXISTS public.create_cash_voucher(TEXT, TEXT, TEXT, NUMERIC, TEXT, UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS public.merge_customers(UUID, UUID[], JSONB);
DROP FUNCTION IF EXISTS public.delete_customers_to_guest(UUID[]);
DROP FUNCTION IF EXISTS public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC, BOOLEAN, TEXT, TEXT, BOOLEAN, BOOLEAN);
DROP FUNCTION IF EXISTS public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC);
DROP FUNCTION IF EXISTS public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID);
DROP FUNCTION IF EXISTS public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB);
DROP FUNCTION IF EXISTS public.trg_fn_orders_sync_cash_voucher();
DROP FUNCTION IF EXISTS public.update_public_order(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, JSONB, UUID);
DROP FUNCTION IF EXISTS public.update_public_order(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.update_public_order(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS public.create_public_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, TEXT, BOOLEAN, JSONB, UUID, TEXT);
DROP FUNCTION IF EXISTS public.create_public_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, TEXT, BOOLEAN, JSONB, UUID);
DROP FUNCTION IF EXISTS public.create_public_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, TEXT, BOOLEAN, JSONB);
DROP FUNCTION IF EXISTS public.create_public_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.create_public_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS public.create_public_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.merge_customer_addresses(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.trg_fn_refresh_product_ordered_on_order();
DROP FUNCTION IF EXISTS public.trg_fn_refresh_product_ordered_on_item();
DROP FUNCTION IF EXISTS public.refresh_product_ordered_quantity(UUID);
DROP FUNCTION IF EXISTS public.get_product_sales_90d();
DROP FUNCTION IF EXISTS public.current_app_user_email();
DROP FUNCTION IF EXISTS public.current_app_role();

DROP TABLE IF EXISTS public.shop_settings CASCADE;
DROP TABLE IF EXISTS public.stock_movements CASCADE;
DROP TABLE IF EXISTS public.product_tier_prices CASCADE;
DROP TABLE IF EXISTS public.cash_vouchers CASCADE;
DROP TABLE IF EXISTS public.purchase_order_items CASCADE;
DROP TABLE IF EXISTS public.purchase_orders CASCADE;
DROP TABLE IF EXISTS public.suppliers CASCADE;
DROP TABLE IF EXISTS public.deleted_orders CASCADE;
DROP TABLE IF EXISTS public.order_items CASCADE;
DROP TABLE IF EXISTS public.orders CASCADE;
DROP TABLE IF EXISTS public.customers CASCADE;
DROP TABLE IF EXISTS public.price_tiers CASCADE;
DROP TABLE IF EXISTS public.products CASCADE;
DROP TABLE IF EXISTS public.categories CASCADE;
DROP TABLE IF EXISTS public.user_profiles CASCADE;

DROP FUNCTION IF EXISTS public.customer_phone_tokens(TEXT) CASCADE;
DROP FUNCTION IF EXISTS public.normalize_customer_phone(TEXT) CASCADE;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Hàm tự động cập nhật cột updated_at khi sửa dữ liệu
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- ============================================================================
-- 01. Bảng Hồ sơ & Phân quyền Người dùng (user_profiles)
-- Phân loại role:
--   - 'staff':   Nhân viên    -> chỉ truy cập Đơn hàng & Khách hàng
--   - 'manager': Quản lý      -> Đơn hàng, Khách hàng, Hàng hóa, Nhập hàng
--   - 'admin':   Quản trị viên -> toàn quyền hệ thống (bao gồm Người dùng)
-- ============================================================================
CREATE TABLE public.user_profiles (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT NOT NULL DEFAULT '',
    full_name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('staff', 'manager', 'admin')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_user_profiles_updated_at
    BEFORE UPDATE ON public.user_profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- Hàm lấy role hiện tại của user đang đăng nhập (SECURITY DEFINER tránh đệ quy RLS)
CREATE OR REPLACE FUNCTION public.current_app_role()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT role INTO v_role
    FROM public.user_profiles
    WHERE user_id = auth.uid();

    RETURN COALESCE(v_role, 'staff');
END;
$$;

REVOKE ALL ON FUNCTION public.current_app_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_app_role() TO anon, authenticated;

-- Hàm lấy email hiện tại của user đang đăng nhập
CREATE OR REPLACE FUNCTION public.current_app_user_email()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_email TEXT;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN '';
    END IF;

    SELECT NULLIF(TRIM(email), '')
    INTO v_email
    FROM public.user_profiles
    WHERE user_id = auth.uid();

    IF v_email IS NULL THEN
        v_email := NULLIF(TRIM(COALESCE(auth.jwt()->>'email', '')), '');
    END IF;

    RETURN COALESCE(v_email, '');
END;
$$;

REVOKE ALL ON FUNCTION public.current_app_user_email() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_app_user_email() TO anon, authenticated;

-- Tự động tạo hồ sơ mặc định role = 'staff' khi tạo user mới trong Authentication
CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    INSERT INTO public.user_profiles (user_id, email, full_name, phone, notes, role)
    VALUES (
        NEW.id,
        COALESCE(NEW.email, ''),
        COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
        COALESCE(NULLIF(NEW.phone, ''), NEW.raw_user_meta_data->>'phone', ''),
        '',
        'staff'
    )
    ON CONFLICT (user_id) DO NOTHING;
    RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created_profile
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user_profile();

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own profile"
    ON public.user_profiles FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

CREATE POLICY "Admin manage all profiles"
    ON public.user_profiles FOR ALL
    TO authenticated
    USING (public.current_app_role() = 'admin')
    WITH CHECK (public.current_app_role() = 'admin');

INSERT INTO public.user_profiles (user_id, email, phone, notes, role)
SELECT id, COALESCE(email, ''), COALESCE(phone, ''), '', 'staff'
FROM auth.users
ON CONFLICT (user_id) DO NOTHING;

-- ============================================================================
-- 02. Bảng Danh mục đa cấp (categories)
-- ============================================================================
CREATE TABLE public.categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    parent_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    is_featured BOOLEAN NOT NULL DEFAULT false,
    vat_percent NUMERIC(5, 2) DEFAULT NULL CHECK (vat_percent IS NULL OR (vat_percent >= 0 AND vat_percent <= 100)),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_categories_parent_id ON public.categories(parent_id);

CREATE TRIGGER trg_categories_updated_at
    BEFORE UPDATE ON public.categories
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read active categories"
    ON public.categories FOR SELECT
    TO anon, authenticated
    USING (is_active = true OR public.current_app_role() IN ('manager', 'admin'));

CREATE POLICY "Manager and Admin full access on categories"
    ON public.categories FOR ALL
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

-- ============================================================================
-- 03. Bảng Hàng hóa (products)
-- ============================================================================
CREATE TABLE public.products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
    sku TEXT NOT NULL UNIQUE,
    barcode TEXT UNIQUE,
    name TEXT NOT NULL,
    brand TEXT,
    selling_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
    cost_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
    stock_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ordered_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0,
    purchase_pack_options JSONB NOT NULL DEFAULT '[]'::jsonb,
    min_stock NUMERIC(12, 2),
    max_stock NUMERIC(12, 2),
    base_unit TEXT NOT NULL DEFAULT 'Cái',
    unit TEXT NOT NULL DEFAULT 'Cái',
    conversion_rate NUMERIC(10, 2) NOT NULL DEFAULT 1 CHECK (conversion_rate > 0),
    variants TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
    image_urls TEXT[],
    notes TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    is_featured BOOLEAN NOT NULL DEFAULT false,
    vat_percent NUMERIC(5, 2) DEFAULT NULL CHECK (vat_percent IS NULL OR (vat_percent >= 0 AND vat_percent <= 100)),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_products_category_id ON public.products(category_id);
CREATE INDEX idx_products_name ON public.products(name);

CREATE TRIGGER trg_products_updated_at
    BEFORE UPDATE ON public.products
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Manager and Admin full access on products"
    ON public.products FOR ALL
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

CREATE OR REPLACE FUNCTION public.get_product_sales_90d()
RETURNS TABLE (
    product_id UUID,
    sales_count_90d NUMERIC
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT
        oi.product_id,
        SUM(
            GREATEST(COALESCE(oi.quantity, 0), 0) *
            GREATEST(COALESCE(oi.conversion_factor, 1), 0.01)
        )::NUMERIC AS sales_count_90d
    FROM public.order_items oi
    INNER JOIN public.orders o ON o.id = oi.order_id
    WHERE oi.product_id IS NOT NULL
      AND COALESCE(o.status, 'pending') <> 'cancelled'
      AND o.created_at >= NOW() - INTERVAL '90 days'
    GROUP BY oi.product_id;
$$;

REVOKE ALL ON FUNCTION public.get_product_sales_90d() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_product_sales_90d() TO anon, authenticated;

-- ============================================================================
-- VIEW CÔNG KHAI CHO TRANG BÁN HÀNG (public_products)
-- Ẩn cost_price, notes; công khai stock_quantity và ordered_quantity cho mọi người
-- ============================================================================
CREATE VIEW public.public_products AS
SELECT
    p.id,
    p.category_id,
    c.name AS category_name,
    c.slug AS category_slug,
    p.sku,
    p.barcode,
    p.name,
    p.brand,
    p.selling_price,
    p.stock_quantity,
    p.ordered_quantity,
    p.base_unit,
    p.unit,
    p.conversion_rate,
    p.variants,
    p.image_urls,
    p.created_at,
    p.updated_at,
    p.vat_percent,
    c.vat_percent AS category_vat_percent,
    p.is_featured,
    COALESCE(c.is_featured, false) AS category_is_featured,
    COALESCE(s90.sales_count_90d, 0) AS sales_count_90d,
    p.purchase_pack_options
FROM public.products p
LEFT JOIN public.categories c ON p.category_id = c.id
LEFT JOIN public.get_product_sales_90d() s90 ON s90.product_id = p.id
WHERE p.is_active = true
  AND (c.is_active IS NULL OR c.is_active = true);

GRANT SELECT ON public.public_products TO anon, authenticated;

-- ============================================================================
-- 03b. Bảng giá bán buôn / nhiều mức giá (price_tiers & product_tier_prices)
-- ============================================================================
CREATE TABLE public.price_tiers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_default BOOLEAN NOT NULL DEFAULT false,
    is_active BOOLEAN NOT NULL DEFAULT true,
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_price_tiers_updated_at
    BEFORE UPDATE ON public.price_tiers
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.price_tiers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff, Manager and Admin read price_tiers"
    ON public.price_tiers FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('staff', 'manager', 'admin'));

CREATE POLICY "Manager and Admin full access on price_tiers"
    ON public.price_tiers FOR ALL
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

INSERT INTO public.price_tiers (code, name, discount_percent, sort_order, is_default, is_active, notes)
VALUES
    ('retail', 'Bán lẻ', 0, 1, true, true, 'Giá bán lẻ niêm yết chuẩn'),
    ('wholesale', 'Khách sỉ', 10, 2, false, true, 'Áp dụng cho khách mua sỉ thường xuyên'),
    ('enterprise', 'Doanh nghiệp', 12, 3, false, true, 'Công ty, trường học, văn phòng đặt định kỳ'),
    ('agent_1', 'Đại lý cấp 1', 18, 4, false, true, 'Đại lý phân phối lớn, đơn hàng số lượng cao'),
    ('agent_2', 'Đại lý cấp 2', 14, 5, false, true, 'Đại lý tuyến dưới / cửa hàng tạp hóa')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE public.product_tier_prices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    price_tier_id UUID NOT NULL REFERENCES public.price_tiers(id) ON DELETE CASCADE,
    price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (price >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (product_id, price_tier_id)
);

CREATE INDEX idx_product_tier_prices_product ON public.product_tier_prices(product_id);
CREATE INDEX idx_product_tier_prices_tier ON public.product_tier_prices(price_tier_id);

CREATE TRIGGER trg_product_tier_prices_updated_at
    BEFORE UPDATE ON public.product_tier_prices
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.product_tier_prices ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff, Manager and Admin read product_tier_prices"
    ON public.product_tier_prices FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('staff', 'manager', 'admin'));

CREATE POLICY "Manager and Admin full access on product_tier_prices"
    ON public.product_tier_prices FOR ALL
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

-- ============================================================================
-- 04. Bảng Khách hàng (customers)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.normalize_customer_phone(p_raw TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
AS $$
    SELECT CASE
        WHEN COALESCE(TRIM(p_raw), '') = '' THEN ''
        WHEN TRIM(p_raw) ~ '^[\d\s.\-,;/]+$'
            THEN REGEXP_REPLACE(TRIM(p_raw), '[\s.-]', '', 'g')
        ELSE TRIM(p_raw)
    END;
$$;

CREATE OR REPLACE FUNCTION public.customer_phone_tokens(p_raw TEXT)
RETURNS TEXT[]
LANGUAGE SQL
IMMUTABLE
AS $$
    SELECT CASE
        WHEN COALESCE(TRIM(p_raw), '') = '' THEN ARRAY[]::TEXT[]
        WHEN TRIM(p_raw) ~ '^[\d\s.\-,;/]+$'
            THEN ARRAY_REMOVE(
                REGEXP_SPLIT_TO_ARRAY(public.normalize_customer_phone(p_raw), '[,;/]+'),
                ''
            )
        ELSE ARRAY[TRIM(p_raw)]
    END;
$$;

CREATE TABLE public.customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone TEXT NOT NULL DEFAULT '',
    full_name TEXT NOT NULL DEFAULT '',
    default_address TEXT NOT NULL DEFAULT '',
    area TEXT,
    customer_group TEXT NOT NULL DEFAULT 'Khách lẻ',
    default_price_tier_id UUID REFERENCES public.price_tiers(id) ON DELETE SET NULL,
    tax_code TEXT,
    bank_account TEXT,
    bank_name TEXT,
    email TEXT,
    notes TEXT NOT NULL DEFAULT '',
    total_orders INTEGER NOT NULL DEFAULT 0 CHECK (total_orders >= 0),
    total_spent NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_spent >= 0),
    last_order_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.normalize_customer_full_name(p_name TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT LOWER(REGEXP_REPLACE(TRIM(COALESCE(p_name, '')), '\s+', ' ', 'g'));
$$;

CREATE INDEX idx_customers_phone ON public.customers(phone);
CREATE UNIQUE INDEX uq_customers_nonempty_phone ON public.customers(phone) WHERE phone <> '';
CREATE UNIQUE INDEX uq_customers_nonempty_full_name
    ON public.customers (public.normalize_customer_full_name(full_name))
    WHERE public.normalize_customer_full_name(full_name) NOT IN ('', 'khách lẻ', 'khách sỉ');
CREATE INDEX idx_customers_phone_tokens
    ON public.customers USING GIN (public.customer_phone_tokens(phone))
    WHERE phone <> '';
CREATE INDEX idx_customers_fullname_empty_phone ON public.customers(LOWER(full_name)) WHERE phone = '';
CREATE INDEX idx_customers_last_order ON public.customers(last_order_at DESC);
CREATE INDEX idx_customers_area ON public.customers(area);
CREATE INDEX idx_customers_group ON public.customers(customer_group);

CREATE TRIGGER trg_customers_updated_at
    BEFORE UPDATE ON public.customers
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff, Manager and Admin read customers"
    ON public.customers FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('staff', 'manager', 'admin'));

CREATE POLICY "Staff, Manager and Admin insert customers"
    ON public.customers FOR INSERT
    TO authenticated
    WITH CHECK (public.current_app_role() IN ('staff', 'manager', 'admin'));

CREATE POLICY "Staff, Manager and Admin update customers"
    ON public.customers FOR UPDATE
    TO authenticated
    USING (public.current_app_role() IN ('staff', 'manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('staff', 'manager', 'admin'));

CREATE POLICY "Manager and Admin delete customers"
    ON public.customers FOR DELETE
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'));

-- ============================================================================
-- 05. Bảng Đơn hàng (orders) & Chi tiết Đơn hàng (order_items)
-- ============================================================================
CREATE TABLE public.orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_code TEXT NOT NULL UNIQUE,
    customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
    customer_name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    delivery_method TEXT NOT NULL DEFAULT 'delivery'
        CHECK (delivery_method IN ('delivery', 'pickup')),
    address TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT 'transfer'
        CONSTRAINT orders_payment_method_check CHECK (payment_method IN ('transfer', 'cash', 'cod')),
    subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
    discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    shipping_fee NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (shipping_fee >= 0),
    extra_fees JSONB NOT NULL DEFAULT '[]'::jsonb,
    extra_fee_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (extra_fee_total >= 0),
    total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'confirmed', 'shipping', 'completed', 'cancelled')),
    is_confirmed BOOLEAN NOT NULL DEFAULT false,
    is_delivered BOOLEAN NOT NULL DEFAULT false,
    is_paid BOOLEAN NOT NULL DEFAULT false,
    order_type TEXT NOT NULL DEFAULT 'retail' CHECK (order_type IN ('retail', 'wholesale')),
    order_source TEXT NOT NULL DEFAULT 'pos' CHECK (order_source IN ('storefront', 'pos', 'wholesale')),
    price_tier_id UUID REFERENCES public.price_tiers(id) ON DELETE SET NULL,
    price_tier_name TEXT,
    stock_deducted BOOLEAN NOT NULL DEFAULT false,
    confirmed_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    paid_at TIMESTAMPTZ,
    confirmed_by_email TEXT NOT NULL DEFAULT '',
    delivered_by_email TEXT NOT NULL DEFAULT '',
    paid_by_email TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_orders_phone ON public.orders(phone);
CREATE INDEX idx_orders_customer_id ON public.orders(customer_id);
CREATE INDEX idx_orders_created_at ON public.orders(created_at DESC);
CREATE INDEX idx_orders_status ON public.orders(status, is_paid);
CREATE INDEX idx_orders_order_type ON public.orders(order_type);
CREATE INDEX idx_orders_order_source ON public.orders(order_source);

CREATE TRIGGER trg_orders_updated_at
    BEFORE UPDATE ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.trg_fn_orders_audit_actors()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor TEXT := '';
    v_role TEXT := NULL;
    v_skip_voucher_sync BOOLEAN := (current_setting('app.skip_order_voucher_sync', true) = '1');
    v_staff_debt_receipt BOOLEAN := (current_setting('app.staff_receipt_payment_update', true) = '1');
    v_only_customer_relink BOOLEAN := false;
BEGIN
    IF auth.uid() IS NOT NULL THEN
        v_actor := public.current_app_user_email();
        v_role := public.current_app_role();
    END IF;

    IF TG_OP = 'UPDATE' AND v_role = 'staff' THEN
        v_only_customer_relink := (
            NEW.customer_id IS DISTINCT FROM OLD.customer_id
            AND NEW.order_code IS NOT DISTINCT FROM OLD.order_code
            AND NEW.customer_name IS NOT DISTINCT FROM OLD.customer_name
            AND NEW.phone IS NOT DISTINCT FROM OLD.phone
            AND NEW.delivery_method IS NOT DISTINCT FROM OLD.delivery_method
            AND NEW.address IS NOT DISTINCT FROM OLD.address
            AND NEW.note IS NOT DISTINCT FROM OLD.note
            AND NEW.payment_method IS NOT DISTINCT FROM OLD.payment_method
            AND NEW.subtotal IS NOT DISTINCT FROM OLD.subtotal
            AND NEW.discount_amount IS NOT DISTINCT FROM OLD.discount_amount
            AND NEW.shipping_fee IS NOT DISTINCT FROM OLD.shipping_fee
            AND NEW.extra_fees IS NOT DISTINCT FROM OLD.extra_fees
            AND NEW.extra_fee_total IS NOT DISTINCT FROM OLD.extra_fee_total
            AND NEW.total_amount IS NOT DISTINCT FROM OLD.total_amount
            AND NEW.paid_amount IS NOT DISTINCT FROM OLD.paid_amount
            AND NEW.status IS NOT DISTINCT FROM OLD.status
            AND NEW.is_confirmed IS NOT DISTINCT FROM OLD.is_confirmed
            AND NEW.is_delivered IS NOT DISTINCT FROM OLD.is_delivered
            AND NEW.is_paid IS NOT DISTINCT FROM OLD.is_paid
        );

        IF NOT v_only_customer_relink THEN
            IF COALESCE(OLD.status, 'pending') = 'cancelled' THEN
                RAISE EXCEPTION 'Nhân viên không có quyền chỉnh sửa đơn đã hủy';
            END IF;

            IF (
                (COALESCE(OLD.is_confirmed, false) = true
                 AND COALESCE(OLD.is_delivered, false) = true
                 AND COALESCE(OLD.is_paid, false) = true)
                OR COALESCE(OLD.status, 'pending') = 'completed'
            ) THEN
                RAISE EXCEPTION 'Nhân viên không có quyền chỉnh sửa đơn đã hoàn tất';
            END IF;

            IF COALESCE(NEW.status, 'pending') = 'cancelled' THEN
                RAISE EXCEPTION 'Nhân viên không có quyền hủy đơn hàng';
            END IF;

            IF COALESCE(OLD.is_paid, false) = true AND COALESCE(NEW.is_paid, false) = false THEN
                RAISE EXCEPTION 'Nhân viên không có quyền hủy trạng thái đã thanh toán của đơn hàng';
            END IF;

            IF NOT v_staff_debt_receipt AND OLD.created_at < NOW() - INTERVAL '24 hours' THEN
                RAISE EXCEPTION 'Nhân viên chỉ được phép chỉnh sửa đơn hàng phát sinh trong 24 giờ gần nhất';
            END IF;
        END IF;
    END IF;

    NEW.payment_method := CASE
        WHEN LOWER(TRIM(COALESCE(NEW.payment_method, ''))) IN ('cash', 'cod')
            THEN LOWER(TRIM(NEW.payment_method))
        ELSE 'transfer'
    END;

    IF COALESCE(NEW.status, 'pending') = 'cancelled' THEN
        NEW.is_paid := false;
        NEW.paid_amount := 0;
        NEW.paid_at := NULL;
        NEW.paid_by_email := '';
    ELSE
        IF NOT v_skip_voucher_sync THEN
            IF COALESCE(NEW.is_paid, false) = true THEN
                NEW.paid_amount := GREATEST(COALESCE(NEW.total_amount, 0), 0);
            ELSE
                IF TG_OP = 'UPDATE'
                   AND COALESCE(OLD.is_paid, false) = true
                   AND NEW.paid_amount IS NOT DISTINCT FROM OLD.paid_amount THEN
                    NEW.paid_amount := 0;
                ELSE
                    NEW.paid_amount := LEAST(
                        GREATEST(COALESCE(NEW.paid_amount, 0), 0),
                        GREATEST(COALESCE(NEW.total_amount, 0), 0)
                    );
                END IF;
            END IF;
        END IF;

        IF COALESCE(NEW.is_confirmed, false) = true
           AND COALESCE(NEW.is_delivered, false) = true
           AND COALESCE(NEW.is_paid, false) = true THEN
            NEW.status := 'completed';
        ELSIF NEW.status = 'shipping' AND COALESCE(NEW.is_confirmed, false) = true THEN
            NEW.status := 'shipping';
        ELSIF COALESCE(NEW.is_confirmed, false) = true THEN
            NEW.status := 'confirmed';
        ELSE
            NEW.status := 'pending';
        END IF;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF COALESCE(NEW.is_confirmed, false) = true THEN
            NEW.confirmed_at := COALESCE(NEW.confirmed_at, NOW());
            IF v_actor <> '' AND NULLIF(TRIM(COALESCE(NEW.confirmed_by_email, '')), '') IS NULL THEN
                NEW.confirmed_by_email := v_actor;
            END IF;
        ELSE
            NEW.confirmed_at := NULL;
            NEW.confirmed_by_email := '';
        END IF;

        IF COALESCE(NEW.is_delivered, false) = true THEN
            NEW.delivered_at := COALESCE(NEW.delivered_at, NOW());
            IF v_actor <> '' AND NULLIF(TRIM(COALESCE(NEW.delivered_by_email, '')), '') IS NULL THEN
                NEW.delivered_by_email := v_actor;
            END IF;
        ELSE
            NEW.delivered_at := NULL;
            NEW.delivered_by_email := '';
        END IF;

        IF COALESCE(NEW.is_paid, false) = true THEN
            NEW.paid_at := COALESCE(NEW.paid_at, NOW());
            IF v_actor <> '' AND NULLIF(TRIM(COALESCE(NEW.paid_by_email, '')), '') IS NULL THEN
                NEW.paid_by_email := v_actor;
            END IF;
        ELSE
            IF COALESCE(NEW.paid_amount, 0) <= 0 THEN
                NEW.paid_at := NULL;
            END IF;
            NEW.paid_by_email := '';
        END IF;
    ELSE
        IF COALESCE(NEW.is_confirmed, false) = true THEN
            NEW.confirmed_at := COALESCE(NEW.confirmed_at, NOW());
            IF COALESCE(OLD.is_confirmed, false) = false
               OR NULLIF(TRIM(COALESCE(NEW.confirmed_by_email, '')), '') IS NULL THEN
                IF v_actor <> '' THEN
                    NEW.confirmed_by_email := v_actor;
                END IF;
            END IF;
        ELSE
            NEW.confirmed_at := NULL;
            NEW.confirmed_by_email := '';
        END IF;

        IF COALESCE(NEW.is_delivered, false) = true THEN
            NEW.delivered_at := COALESCE(NEW.delivered_at, NOW());
            IF COALESCE(OLD.is_delivered, false) = false
               OR NULLIF(TRIM(COALESCE(NEW.delivered_by_email, '')), '') IS NULL THEN
                IF v_actor <> '' THEN
                    NEW.delivered_by_email := v_actor;
                END IF;
            END IF;
        ELSE
            NEW.delivered_at := NULL;
            NEW.delivered_by_email := '';
        END IF;

        IF COALESCE(NEW.is_paid, false) = true THEN
            NEW.paid_at := COALESCE(NEW.paid_at, NOW());
            IF COALESCE(OLD.is_paid, false) = false
               OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
               OR NULLIF(TRIM(COALESCE(NEW.paid_by_email, '')), '') IS NULL THEN
                IF v_actor <> '' THEN
                    NEW.paid_by_email := v_actor;
                END IF;
            END IF;
        ELSE
            IF COALESCE(NEW.paid_amount, 0) <= 0 THEN
                NEW.paid_at := NULL;
            END IF;
            NEW.paid_by_email := '';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_orders_audit_actors
    BEFORE INSERT OR UPDATE ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_orders_audit_actors();

CREATE OR REPLACE FUNCTION public.refresh_customer_order_stats(p_customer_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_total_orders INTEGER := 0;
    v_total_spent NUMERIC(12, 2) := 0;
    v_last_order_at TIMESTAMPTZ := NULL;
BEGIN
    IF p_customer_id IS NULL THEN
        RETURN;
    END IF;

    SELECT
        COUNT(*)::INTEGER,
        COALESCE(SUM(total_amount), 0),
        MAX(created_at)
    INTO v_total_orders, v_total_spent, v_last_order_at
    FROM public.orders
    WHERE customer_id = p_customer_id
      AND COALESCE(status, 'pending') <> 'cancelled';

    UPDATE public.customers
    SET
        total_orders = COALESCE(v_total_orders, 0),
        total_spent = COALESCE(v_total_spent, 0),
        last_order_at = v_last_order_at
    WHERE id = p_customer_id;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_customer_order_stats(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.refresh_customer_order_stats(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.trg_fn_orders_sync_customer_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM public.refresh_customer_order_stats(OLD.customer_id);
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.customer_id IS DISTINCT FROM NEW.customer_id THEN
            PERFORM public.refresh_customer_order_stats(OLD.customer_id);
        END IF;
        PERFORM public.refresh_customer_order_stats(NEW.customer_id);
        RETURN NEW;
    ELSE
        PERFORM public.refresh_customer_order_stats(NEW.customer_id);
        RETURN NEW;
    END IF;
END;
$$;

CREATE TRIGGER trg_orders_sync_customer_stats
    AFTER INSERT OR UPDATE OF customer_id, total_amount, status OR DELETE ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_orders_sync_customer_stats();

CREATE OR REPLACE FUNCTION public.trg_fn_orders_before_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prod RECORD;
    v_items_snapshot JSONB := '[]'::jsonb;
    v_vouchers_snapshot JSONB := '[]'::jsonb;
    v_voucher_count INTEGER := 0;
    v_stock_restored BOOLEAN := false;
BEGIN
    IF current_setting('app.skip_deleted_order_archive', true) IS DISTINCT FROM '1' THEN
        SELECT COALESCE(jsonb_agg(to_jsonb(oi.*) ORDER BY oi.created_at ASC, oi.id ASC), '[]'::jsonb)
        INTO v_items_snapshot
        FROM public.order_items oi
        WHERE oi.order_id = OLD.id;

        SELECT
            COALESCE(jsonb_agg(to_jsonb(cv.*) ORDER BY cv.created_at ASC, cv.id ASC), '[]'::jsonb),
            COUNT(*)::INTEGER
        INTO v_vouchers_snapshot, v_voucher_count
        FROM public.cash_vouchers cv
        WHERE cv.order_id = OLD.id;

        v_stock_restored := (
            current_setting('app.skip_order_delete_stock', true) IS DISTINCT FROM '1'
            AND COALESCE(OLD.status, 'pending') <> 'cancelled'
            AND COALESCE(OLD.stock_deducted, false) = true
        );

        PERFORM public.archive_order_to_deleted_orders(
            OLD,
            v_items_snapshot,
            v_vouchers_snapshot,
            v_stock_restored,
            CASE WHEN current_setting('app.skip_order_delete_vouchers', true) IS DISTINCT FROM '1' THEN v_voucher_count ELSE 0 END,
            'direct_delete'
        );
    END IF;

    IF current_setting('app.skip_order_delete_stock', true) IS DISTINCT FROM '1'
       AND COALESCE(OLD.status, 'pending') <> 'cancelled'
       AND COALESCE(OLD.stock_deducted, false) = true THEN
        PERFORM set_config('app.stock_movement_type', 'sale_cancel_in', true);
        PERFORM set_config('app.stock_ref_type', 'order', true);
        PERFORM set_config('app.stock_ref_id', OLD.id::text, true);
        PERFORM set_config('app.stock_ref_code', COALESCE(OLD.order_code, ''), true);
        PERFORM set_config('app.stock_note', 'Hoàn kho do xóa đơn ' || COALESCE(OLD.order_code, ''), true);

        FOR v_prod IN
            SELECT
                COALESCE(oi.product_id, p.id) AS resolved_product_id,
                SUM(
                    GREATEST(COALESCE(oi.quantity, 0), 0)
                    * GREATEST(COALESCE(oi.conversion_factor, 1), 0.01)
                ) AS restore_qty
            FROM public.order_items oi
            LEFT JOIN public.products p
                ON oi.product_id IS NULL
               AND NULLIF(TRIM(oi.sku), '') IS NOT NULL
               AND UPPER(p.sku) = UPPER(TRIM(oi.sku))
            WHERE oi.order_id = OLD.id
              AND COALESCE(oi.product_id, p.id) IS NOT NULL
            GROUP BY COALESCE(oi.product_id, p.id)
        LOOP
            IF COALESCE(v_prod.restore_qty, 0) > 0 THEN
                UPDATE public.products
                SET stock_quantity = stock_quantity + v_prod.restore_qty
                WHERE id = v_prod.resolved_product_id;
            END IF;
        END LOOP;
    END IF;

    IF current_setting('app.skip_order_delete_vouchers', true) IS DISTINCT FROM '1' THEN
        DELETE FROM public.cash_vouchers
        WHERE order_id = OLD.id
          AND (
              COALESCE(is_auto_generated, false) = true
              OR category IN ('sales_income', 'customer_refund')
              OR (
                  category = 'customer_debt'
                  AND (customer_id IS NULL OR amount <= COALESCE(OLD.total_amount, 0))
              )
          );
    END IF;

    RETURN OLD;
END;
$$;

CREATE TRIGGER trg_orders_before_delete
    BEFORE DELETE ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_orders_before_delete();

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public insert orders"
    ON public.orders FOR INSERT
    TO anon
    WITH CHECK (true);

CREATE POLICY "Manager and Admin read all orders"
    ON public.orders FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'));

CREATE POLICY "Staff read orders last 7 days"
    ON public.orders FOR SELECT
    TO authenticated
    USING (
        public.current_app_role() = 'staff'
        AND created_at >= NOW() - INTERVAL '7 days'
    );

CREATE POLICY "Staff, Manager and Admin update orders"
    ON public.orders FOR UPDATE
    TO authenticated
    USING (public.current_app_role() IN ('staff', 'manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('staff', 'manager', 'admin'));

CREATE POLICY "Manager and Admin delete orders"
    ON public.orders FOR DELETE
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'));

CREATE TABLE public.order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
    sku TEXT NOT NULL DEFAULT '',
    product_name TEXT NOT NULL,
    variant TEXT NOT NULL DEFAULT 'Tiêu chuẩn',
    unit TEXT NOT NULL DEFAULT 'Cái',
    unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
    cost_price NUMERIC(12, 2),
    quantity NUMERIC(12, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
    conversion_factor NUMERIC(10, 2) NOT NULL DEFAULT 1 CHECK (conversion_factor > 0),
    discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
    discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    line_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (line_total >= 0),
    image_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_order_items_order_id ON public.order_items(order_id);
CREATE INDEX idx_order_items_product_id ON public.order_items(product_id);

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public insert order_items"
    ON public.order_items FOR INSERT
    TO anon
    WITH CHECK (true);

CREATE POLICY "Manager and Admin read order_items"
    ON public.order_items FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'));

CREATE POLICY "Manager and Admin manage order_items"
    ON public.order_items FOR ALL
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

CREATE OR REPLACE VIEW public.staff_order_items AS
SELECT
    oi.id,
    oi.order_id,
    oi.product_id,
    oi.sku,
    oi.product_name,
    oi.variant,
    oi.unit,
    oi.unit_price,
    oi.quantity,
    oi.conversion_factor,
    oi.discount_percent,
    oi.discount_amount,
    oi.line_total,
    oi.image_url,
    oi.created_at
FROM public.order_items oi
JOIN public.orders o ON o.id = oi.order_id
WHERE public.current_app_role() IN ('staff', 'manager', 'admin')
  AND (
      public.current_app_role() IN ('manager', 'admin')
      OR o.created_at >= NOW() - INTERVAL '7 days'
  );

GRANT SELECT ON public.staff_order_items TO authenticated;

CREATE TABLE public.deleted_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    original_order_id UUID NOT NULL,
    order_code TEXT NOT NULL DEFAULT '',
    customer_id UUID,
    customer_name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    delivery_method TEXT NOT NULL DEFAULT 'delivery',
    address TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT 'transfer',
    subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
    discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    shipping_fee NUMERIC(12, 2) NOT NULL DEFAULT 0,
    extra_fees JSONB NOT NULL DEFAULT '[]'::jsonb,
    extra_fee_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
    total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    order_type TEXT NOT NULL DEFAULT 'retail',
    order_source TEXT NOT NULL DEFAULT 'pos',
    price_tier_id UUID,
    price_tier_name TEXT,
    original_created_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_by_email TEXT NOT NULL DEFAULT '',
    delete_source TEXT NOT NULL DEFAULT 'manual',
    stock_restored BOOLEAN NOT NULL DEFAULT true,
    deleted_vouchers_count INTEGER NOT NULL DEFAULT 0,
    order_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    items_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
    vouchers_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX idx_deleted_orders_deleted_at ON public.deleted_orders(deleted_at DESC);
CREATE INDEX idx_deleted_orders_original_order_id ON public.deleted_orders(original_order_id);
CREATE INDEX idx_deleted_orders_order_code ON public.deleted_orders(order_code);

ALTER TABLE public.deleted_orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Manager and Admin read deleted_orders"
    ON public.deleted_orders FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'));

CREATE POLICY "Manager and Admin insert deleted_orders"
    ON public.deleted_orders FOR INSERT
    TO authenticated
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

CREATE POLICY "Manager and Admin delete deleted_orders"
    ON public.deleted_orders FOR DELETE
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'));

GRANT SELECT, INSERT, DELETE ON public.deleted_orders TO authenticated;

CREATE OR REPLACE FUNCTION public.archive_order_to_deleted_orders(
    p_order public.orders,
    p_items_snapshot JSONB,
    p_vouchers_snapshot JSONB,
    p_stock_restored BOOLEAN,
    p_deleted_vouchers_count INTEGER,
    p_delete_source TEXT DEFAULT 'manual'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor TEXT := '';
    v_archive_id UUID;
BEGIN
    IF auth.uid() IS NOT NULL THEN
        v_actor := COALESCE(public.current_app_user_email(), '');
    END IF;

    INSERT INTO public.deleted_orders (
        original_order_id,
        order_code,
        customer_id,
        customer_name,
        phone,
        delivery_method,
        address,
        note,
        payment_method,
        subtotal,
        discount_amount,
        shipping_fee,
        extra_fees,
        extra_fee_total,
        total_amount,
        paid_amount,
        order_type,
        order_source,
        price_tier_id,
        price_tier_name,
        original_created_at,
        deleted_at,
        deleted_by_email,
        delete_source,
        stock_restored,
        deleted_vouchers_count,
        order_snapshot,
        items_snapshot,
        vouchers_snapshot
    )
    VALUES (
        p_order.id,
        COALESCE(p_order.order_code, ''),
        p_order.customer_id,
        COALESCE(p_order.customer_name, ''),
        COALESCE(p_order.phone, ''),
        COALESCE(p_order.delivery_method, 'delivery'),
        COALESCE(p_order.address, ''),
        COALESCE(p_order.note, ''),
        COALESCE(p_order.payment_method, 'transfer'),
        COALESCE(p_order.subtotal, 0),
        COALESCE(p_order.discount_amount, 0),
        COALESCE(p_order.shipping_fee, 0),
        COALESCE(p_order.extra_fees, '[]'::jsonb),
        COALESCE(p_order.extra_fee_total, 0),
        COALESCE(p_order.total_amount, 0),
        COALESCE(p_order.paid_amount, 0),
        COALESCE(p_order.order_type, 'retail'),
        COALESCE(p_order.order_source, 'pos'),
        p_order.price_tier_id,
        p_order.price_tier_name,
        p_order.created_at,
        NOW(),
        v_actor,
        COALESCE(NULLIF(TRIM(p_delete_source), ''), 'manual'),
        COALESCE(p_stock_restored, false),
        GREATEST(COALESCE(p_deleted_vouchers_count, 0), 0),
        to_jsonb(p_order),
        COALESCE(p_items_snapshot, '[]'::jsonb),
        COALESCE(p_vouchers_snapshot, '[]'::jsonb)
    )
    RETURNING id INTO v_archive_id;

    RETURN v_archive_id;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_order_to_deleted_orders(public.orders, JSONB, JSONB, BOOLEAN, INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.archive_order_to_deleted_orders(public.orders, JSONB, JSONB, BOOLEAN, INTEGER, TEXT) TO authenticated;

-- Hàm & Trigger tự động tính cột ordered_quantity trong products
CREATE OR REPLACE FUNCTION public.refresh_product_ordered_quantity(p_product_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_total NUMERIC(12, 2);
BEGIN
    IF p_product_id IS NULL THEN
        RETURN;
    END IF;

    SELECT COALESCE(SUM(oi.quantity * GREATEST(COALESCE(oi.conversion_factor, 1), 0.01)), 0)
    INTO v_total
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    WHERE oi.product_id = p_product_id
      AND COALESCE(o.is_delivered, false) = false
      AND o.status NOT IN ('completed', 'cancelled');

    UPDATE public.products
    SET ordered_quantity = GREATEST(COALESCE(v_total, 0), 0)
    WHERE id = p_product_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fn_refresh_product_ordered_on_item()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM public.refresh_product_ordered_quantity(OLD.product_id);
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.product_id IS DISTINCT FROM NEW.product_id THEN
            PERFORM public.refresh_product_ordered_quantity(OLD.product_id);
        END IF;
        PERFORM public.refresh_product_ordered_quantity(NEW.product_id);
        RETURN NEW;
    ELSE
        PERFORM public.refresh_product_ordered_quantity(NEW.product_id);
        RETURN NEW;
    END IF;
END;
$$;

CREATE TRIGGER trg_refresh_product_ordered_on_item_change
    AFTER INSERT OR UPDATE OR DELETE ON public.order_items
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_refresh_product_ordered_on_item();

CREATE OR REPLACE FUNCTION public.trg_fn_refresh_product_ordered_on_order()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prod_id UUID;
BEGIN
    FOR v_prod_id IN
        SELECT DISTINCT product_id
        FROM public.order_items
        WHERE order_id = NEW.id
          AND product_id IS NOT NULL
    LOOP
        PERFORM public.refresh_product_ordered_quantity(v_prod_id);
    END LOOP;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_refresh_product_ordered_on_order_change
    AFTER UPDATE OF status, is_delivered ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_refresh_product_ordered_on_order();

CREATE OR REPLACE FUNCTION public.trg_fn_orders_stock_on_status_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prod RECORD;
BEGIN
    IF NEW.stock_deducted IS DISTINCT FROM OLD.stock_deducted THEN
        RETURN NEW;
    END IF;

    IF COALESCE(OLD.status, 'pending') <> 'cancelled'
       AND COALESCE(NEW.status, 'pending') = 'cancelled'
       AND COALESCE(OLD.stock_deducted, false) = true THEN
        PERFORM set_config('app.stock_movement_type', 'sale_cancel_in', true);
        PERFORM set_config('app.stock_ref_type', 'order', true);
        PERFORM set_config('app.stock_ref_id', NEW.id::text, true);
        PERFORM set_config('app.stock_ref_code', COALESCE(NEW.order_code, ''), true);
        PERFORM set_config('app.stock_note', 'Hoàn kho do hủy đơn ' || COALESCE(NEW.order_code, ''), true);

        FOR v_prod IN
            SELECT
                COALESCE(oi.product_id, p.id) AS resolved_product_id,
                SUM(GREATEST(COALESCE(oi.quantity, 0), 0) * GREATEST(COALESCE(oi.conversion_factor, 1), 0.01)) AS qty_base
            FROM public.order_items oi
            LEFT JOIN public.products p
                ON oi.product_id IS NULL
               AND NULLIF(TRIM(oi.sku), '') IS NOT NULL
               AND UPPER(p.sku) = UPPER(TRIM(oi.sku))
            WHERE oi.order_id = NEW.id
              AND COALESCE(oi.product_id, p.id) IS NOT NULL
            GROUP BY COALESCE(oi.product_id, p.id)
        LOOP
            UPDATE public.products
            SET stock_quantity = stock_quantity + v_prod.qty_base
            WHERE id = v_prod.resolved_product_id;
        END LOOP;
        NEW.stock_deducted := false;
    ELSIF COALESCE(OLD.status, 'pending') = 'cancelled'
          AND COALESCE(NEW.status, 'pending') <> 'cancelled'
          AND COALESCE(OLD.stock_deducted, false) = false THEN
        PERFORM set_config('app.stock_movement_type', 'sale_out', true);
        PERFORM set_config('app.stock_ref_type', 'order', true);
        PERFORM set_config('app.stock_ref_id', NEW.id::text, true);
        PERFORM set_config('app.stock_ref_code', COALESCE(NEW.order_code, ''), true);
        PERFORM set_config('app.stock_note', 'Trừ kho do mở lại đơn ' || COALESCE(NEW.order_code, ''), true);

        FOR v_prod IN
            SELECT
                COALESCE(oi.product_id, p.id) AS resolved_product_id,
                SUM(GREATEST(COALESCE(oi.quantity, 0), 0) * GREATEST(COALESCE(oi.conversion_factor, 1), 0.01)) AS qty_base
            FROM public.order_items oi
            LEFT JOIN public.products p
                ON oi.product_id IS NULL
               AND NULLIF(TRIM(oi.sku), '') IS NOT NULL
               AND UPPER(p.sku) = UPPER(TRIM(oi.sku))
            WHERE oi.order_id = NEW.id
              AND COALESCE(oi.product_id, p.id) IS NOT NULL
            GROUP BY COALESCE(oi.product_id, p.id)
        LOOP
            UPDATE public.products
            SET stock_quantity = stock_quantity - v_prod.qty_base
            WHERE id = v_prod.resolved_product_id;
        END LOOP;
        NEW.stock_deducted := true;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_orders_stock_on_status_change
    BEFORE UPDATE OF status ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_orders_stock_on_status_change();

-- ============================================================================
-- 05b. Bảng Thẻ kho (stock_movements) & trigger tự động ghi biến động tồn kho
-- ============================================================================
CREATE TABLE public.stock_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    sku TEXT NOT NULL DEFAULT '',
    product_name TEXT NOT NULL DEFAULT '',
    movement_type TEXT NOT NULL CHECK (
        movement_type IN (
            'purchase_in',
            'sale_out',
            'sale_cancel_in',
            'order_edit_adjust',
            'manual_adjust',
            'initial_stock'
        )
    ),
    quantity_delta NUMERIC(12, 2) NOT NULL,
    stock_before NUMERIC(12, 2) NOT NULL,
    stock_after NUMERIC(12, 2) NOT NULL,
    reference_code TEXT NOT NULL DEFAULT '',
    reference_type TEXT NOT NULL DEFAULT 'manual',
    reference_id UUID,
    note TEXT NOT NULL DEFAULT '',
    actor_email TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_stock_movements_product_date ON public.stock_movements(product_id, created_at DESC);
CREATE INDEX idx_stock_movements_created_at ON public.stock_movements(created_at DESC);
CREATE INDEX idx_stock_movements_ref_code ON public.stock_movements(reference_code);

ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Manager and Admin manage stock_movements"
    ON public.stock_movements
    FOR ALL
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

GRANT SELECT, INSERT ON public.stock_movements TO authenticated;

CREATE OR REPLACE FUNCTION public.trg_fn_products_stock_movement()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_before NUMERIC(12, 2);
    v_after NUMERIC(12, 2);
    v_delta NUMERIC(12, 2);
    v_movement_type TEXT;
    v_ref_type TEXT;
    v_raw_ref_id TEXT;
    v_ref_id UUID := NULL;
    v_ref_code TEXT;
    v_note TEXT;
    v_actor TEXT;
BEGIN
    v_actor := public.current_app_user_email();
    v_ref_type := COALESCE(NULLIF(TRIM(current_setting('app.stock_ref_type', true)), ''), 'manual');
    v_raw_ref_id := NULLIF(TRIM(COALESCE(current_setting('app.stock_ref_id', true), '')), '');
    IF v_raw_ref_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
        v_ref_id := v_raw_ref_id::UUID;
    END IF;
    v_ref_code := COALESCE(TRIM(current_setting('app.stock_ref_code', true)), '');
    v_note := COALESCE(TRIM(current_setting('app.stock_note', true)), '');

    IF TG_OP = 'INSERT' THEN
        v_before := 0;
        v_after := COALESCE(NEW.stock_quantity, 0);
        v_delta := v_after;
        IF v_delta = 0 THEN
            RETURN NEW;
        END IF;

        v_movement_type := COALESCE(NULLIF(TRIM(current_setting('app.stock_movement_type', true)), ''), 'initial_stock');
        IF v_movement_type NOT IN ('purchase_in', 'sale_out', 'sale_cancel_in', 'order_edit_adjust', 'manual_adjust', 'initial_stock') THEN
            v_movement_type := 'initial_stock';
        END IF;

        INSERT INTO public.stock_movements (
            product_id, sku, product_name, movement_type,
            quantity_delta, stock_before, stock_after,
            reference_code, reference_type, reference_id, note, actor_email
        )
        VALUES (
            NEW.id,
            COALESCE(NEW.sku, ''),
            COALESCE(NEW.name, ''),
            v_movement_type,
            v_delta,
            v_before,
            v_after,
            v_ref_code,
            v_ref_type,
            v_ref_id,
            COALESCE(NULLIF(v_note, ''), 'Khởi tạo tồn kho ban đầu'),
            v_actor
        );
        RETURN NEW;
    END IF;

    v_before := COALESCE(OLD.stock_quantity, 0);
    v_after := COALESCE(NEW.stock_quantity, 0);
    v_delta := v_after - v_before;
    IF v_delta = 0 THEN
        RETURN NEW;
    END IF;

    v_movement_type := NULLIF(TRIM(COALESCE(current_setting('app.stock_movement_type', true), '')), '');
    IF v_movement_type IS NULL OR v_movement_type NOT IN (
        'purchase_in', 'sale_out', 'sale_cancel_in', 'order_edit_adjust', 'manual_adjust', 'initial_stock'
    ) THEN
        v_movement_type := 'manual_adjust';
    END IF;

    IF v_note = '' THEN
        v_note := CASE v_movement_type
            WHEN 'purchase_in' THEN 'Nhập kho từ đơn nhập hàng'
            WHEN 'sale_out' THEN 'Xuất bán theo đơn hàng'
            WHEN 'sale_cancel_in' THEN 'Hoàn kho do hủy / xóa đơn hàng'
            WHEN 'order_edit_adjust' THEN 'Điều chỉnh do sửa / xóa chứng từ'
            ELSE 'Điều chỉnh tồn kho thủ công'
        END;
    END IF;

    INSERT INTO public.stock_movements (
        product_id, sku, product_name, movement_type,
        quantity_delta, stock_before, stock_after,
        reference_code, reference_type, reference_id, note, actor_email
    )
    VALUES (
        NEW.id,
        COALESCE(NEW.sku, ''),
        COALESCE(NEW.name, ''),
        v_movement_type,
        v_delta,
        v_before,
        v_after,
        v_ref_code,
        v_ref_type,
        v_ref_id,
        v_note,
        v_actor
    );

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_products_stock_movement
    AFTER INSERT OR UPDATE OF stock_quantity ON public.products
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_products_stock_movement();

-- ============================================================================
-- 06. Bảng Nhà cung cấp (suppliers), Đơn nhập hàng (purchase_orders) & Chi tiết nhập
-- ============================================================================
CREATE TABLE public.suppliers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    short_name TEXT,
    tax_code TEXT,
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    area TEXT,
    payment_terms TEXT,
    bank_account TEXT,
    bank_name TEXT,
    email TEXT,
    supply_category TEXT,
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_suppliers_name ON public.suppliers(name);
CREATE INDEX idx_suppliers_short_name ON public.suppliers(short_name);
CREATE INDEX idx_suppliers_phone ON public.suppliers(phone);

CREATE TRIGGER trg_suppliers_updated_at
    BEFORE UPDATE ON public.suppliers
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Manager and Admin full access on suppliers"
    ON public.suppliers FOR ALL
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

CREATE TABLE public.purchase_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    po_code TEXT NOT NULL UNIQUE,
    supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
    supplier_name TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    extra_fees JSONB NOT NULL DEFAULT '[]'::jsonb,
    extra_fee_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (extra_fee_total >= 0),
    total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
    is_paid BOOLEAN NOT NULL DEFAULT true,
    status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'confirmed', 'completed', 'cancelled')),
    is_confirmed BOOLEAN NOT NULL DEFAULT true,
    is_delivered BOOLEAN NOT NULL DEFAULT true,
    stock_added BOOLEAN NOT NULL DEFAULT true,
    payment_method TEXT NOT NULL DEFAULT 'cash',
    item_count INTEGER NOT NULL DEFAULT 0 CHECK (item_count >= 0),
    created_by_email TEXT NOT NULL DEFAULT '',
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_purchase_orders_supplier_id ON public.purchase_orders(supplier_id);
CREATE INDEX idx_purchase_orders_imported_at ON public.purchase_orders(imported_at DESC);
CREATE INDEX idx_purchase_orders_status ON public.purchase_orders(status, is_paid);

CREATE TRIGGER trg_purchase_orders_updated_at
    BEFORE UPDATE ON public.purchase_orders
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.trg_fn_purchase_orders_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_skip_voucher_sync BOOLEAN := (current_setting('app.skip_po_voucher_sync', true) = '1');
BEGIN
    NEW.payment_method := CASE
        WHEN LOWER(TRIM(COALESCE(NEW.payment_method, ''))) = 'transfer' THEN 'transfer'
        ELSE 'cash'
    END;

    IF COALESCE(NEW.status, 'completed') = 'cancelled' THEN
        NEW.is_paid := false;
        NEW.paid_amount := 0;
        RETURN NEW;
    END IF;

    IF COALESCE(NEW.is_delivered, false) = true THEN
        NEW.is_confirmed := true;
    END IF;

    IF NOT v_skip_voucher_sync THEN
        IF COALESCE(NEW.is_paid, false) = true THEN
            NEW.is_confirmed := true;
            NEW.paid_amount := GREATEST(COALESCE(NEW.total_amount, 0), 0);
        ELSE
            IF TG_OP = 'UPDATE'
               AND COALESCE(OLD.is_paid, false) = true
               AND NEW.paid_amount IS NOT DISTINCT FROM OLD.paid_amount
               AND current_setting('app.po_edit_preserve_paid', true) IS DISTINCT FROM '1' THEN
                NEW.paid_amount := 0;
            ELSE
                NEW.paid_amount := LEAST(
                    GREATEST(COALESCE(NEW.paid_amount, 0), 0),
                    GREATEST(COALESCE(NEW.total_amount, 0), 0)
                );
            END IF;
        END IF;
    END IF;

    IF COALESCE(NEW.paid_amount, 0) > 0 THEN
        NEW.is_confirmed := true;
    END IF;

    IF COALESCE(NEW.is_confirmed, false) = true
       AND COALESCE(NEW.is_delivered, false) = true
       AND COALESCE(NEW.is_paid, false) = true THEN
        NEW.status := 'completed';
    ELSIF COALESCE(NEW.is_confirmed, false) = true
          OR COALESCE(NEW.is_delivered, false) = true
          OR COALESCE(NEW.is_paid, false) = true
          OR COALESCE(NEW.paid_amount, 0) > 0 THEN
        NEW.status := 'confirmed';
    ELSE
        NEW.status := 'pending';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_purchase_orders_audit
    BEFORE INSERT OR UPDATE ON public.purchase_orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_purchase_orders_audit();

CREATE OR REPLACE FUNCTION public.trg_fn_purchase_orders_before_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prod RECORD;
BEGIN
    IF current_setting('app.skip_po_delete_stock', true) IS DISTINCT FROM '1'
       AND COALESCE(OLD.stock_added, true) = true
       AND COALESCE(OLD.status, 'completed') <> 'cancelled' THEN
        PERFORM set_config('app.stock_movement_type', 'order_edit_adjust', true);
        PERFORM set_config('app.stock_ref_type', 'purchase_order', true);
        PERFORM set_config('app.stock_ref_id', OLD.id::text, true);
        PERFORM set_config('app.stock_ref_code', COALESCE(OLD.po_code, ''), true);
        PERFORM set_config('app.stock_note', 'Hoàn tác tồn kho do xóa phiếu nhập ' || COALESCE(OLD.po_code, ''), true);

        FOR v_prod IN
            SELECT
                COALESCE(poi.product_id, p.id) AS resolved_product_id,
                SUM(
                    GREATEST(COALESCE(poi.quantity, 0), 0)
                    * GREATEST(COALESCE(poi.conversion_factor, 1), 0.01)
                ) AS revert_qty
            FROM public.purchase_order_items poi
            LEFT JOIN public.products p
                ON poi.product_id IS NULL
               AND NULLIF(TRIM(poi.sku), '') IS NOT NULL
               AND UPPER(p.sku) = UPPER(TRIM(poi.sku))
            WHERE poi.purchase_order_id = OLD.id
              AND COALESCE(poi.product_id, p.id) IS NOT NULL
            GROUP BY COALESCE(poi.product_id, p.id)
        LOOP
            IF COALESCE(v_prod.revert_qty, 0) > 0 THEN
                UPDATE public.products
                SET stock_quantity = stock_quantity - v_prod.revert_qty
                WHERE id = v_prod.resolved_product_id;
            END IF;
        END LOOP;
    END IF;

    IF current_setting('app.skip_po_delete_vouchers', true) IS DISTINCT FROM '1' THEN
        DELETE FROM public.cash_vouchers
        WHERE purchase_order_id = OLD.id
          AND (
              COALESCE(is_auto_generated, false) = true
              OR category IN ('purchase_expense', 'supplier_refund')
              OR (
                  category = 'supplier_debt'
                  AND (supplier_id IS NULL OR amount <= COALESCE(OLD.total_amount, 0))
              )
          );
    END IF;

    RETURN OLD;
END;
$$;

CREATE TRIGGER trg_purchase_orders_before_delete
    BEFORE DELETE ON public.purchase_orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_purchase_orders_before_delete();

ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Manager and Admin full access on purchase_orders"
    ON public.purchase_orders FOR ALL
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

CREATE TABLE public.purchase_order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purchase_order_id UUID NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
    product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
    sku TEXT NOT NULL DEFAULT '',
    product_name TEXT NOT NULL,
    unit_label TEXT NOT NULL DEFAULT 'Cái',
    conversion_factor NUMERIC(10, 2) NOT NULL DEFAULT 1 CHECK (conversion_factor > 0),
    quantity NUMERIC(12, 2) NOT NULL CHECK (quantity > 0),
    unit_cost NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
    discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    selling_price NUMERIC(12, 2),
    line_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (line_total >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_po_items_po_id ON public.purchase_order_items(purchase_order_id);
CREATE INDEX idx_po_items_product_id ON public.purchase_order_items(product_id);

ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Manager and Admin full access on purchase_order_items"
    ON public.purchase_order_items FOR ALL
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

-- ============================================================================
-- 06b. Bảng Phiếu Thu / Phiếu Chi (cash_vouchers)
-- ============================================================================
CREATE TABLE public.cash_vouchers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    voucher_code TEXT NOT NULL UNIQUE,
    voucher_type TEXT NOT NULL CHECK (voucher_type IN ('receipt', 'payment')),
    category TEXT NOT NULL CHECK (
        category IN (
            'customer_debt',
            'sales_income',
            'supplier_refund',
            'other_income',
            'supplier_debt',
            'purchase_expense',
            'shipping_fee',
            'operating_expense',
            'customer_refund',
            'other_expense'
        )
    ),
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    payment_method TEXT NOT NULL DEFAULT 'cash',
    customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
    supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
    order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
    purchase_order_id UUID REFERENCES public.purchase_orders(id) ON DELETE SET NULL,
    related_code TEXT NOT NULL DEFAULT '',
    counterparty_name TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    voucher_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by_email TEXT NOT NULL DEFAULT '',
    is_auto_generated BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_cash_vouchers_type ON public.cash_vouchers(voucher_type);
CREATE INDEX idx_cash_vouchers_category ON public.cash_vouchers(category);
CREATE INDEX idx_cash_vouchers_date ON public.cash_vouchers(voucher_date DESC);
CREATE INDEX idx_cash_vouchers_customer ON public.cash_vouchers(customer_id);
CREATE INDEX idx_cash_vouchers_supplier ON public.cash_vouchers(supplier_id);
CREATE INDEX idx_cash_vouchers_order ON public.cash_vouchers(order_id);
CREATE INDEX idx_cash_vouchers_po ON public.cash_vouchers(purchase_order_id);
CREATE UNIQUE INDEX uq_cash_vouchers_auto_order
    ON public.cash_vouchers(order_id)
    WHERE is_auto_generated = true AND order_id IS NOT NULL AND voucher_type = 'receipt';
CREATE UNIQUE INDEX uq_cash_vouchers_auto_purchase
    ON public.cash_vouchers(purchase_order_id)
    WHERE is_auto_generated = true AND purchase_order_id IS NOT NULL AND voucher_type = 'payment';

CREATE TRIGGER trg_cash_vouchers_updated_at
    BEFORE UPDATE ON public.cash_vouchers
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.cash_vouchers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Manager and Admin read all cash_vouchers"
    ON public.cash_vouchers FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'));

CREATE POLICY "Staff read own recent customer cash_vouchers"
    ON public.cash_vouchers FOR SELECT
    TO authenticated
    USING (
        public.current_app_role() = 'staff'
        AND category IN ('customer_debt', 'sales_income', 'customer_refund')
        AND NULLIF(TRIM(COALESCE(created_by_email, '')), '') IS NOT NULL
        AND LOWER(TRIM(created_by_email)) = LOWER(TRIM(COALESCE(public.current_app_user_email(), '')))
        AND voucher_date >= NOW() - INTERVAL '7 days'
    );

CREATE POLICY "Staff insert customer cash_vouchers"
    ON public.cash_vouchers FOR INSERT
    TO authenticated
    WITH CHECK (
        public.current_app_role() = 'staff'
        AND category IN ('customer_debt', 'sales_income', 'customer_refund')
        AND LOWER(TRIM(COALESCE(created_by_email, ''))) = LOWER(TRIM(COALESCE(public.current_app_user_email(), '')))
        AND voucher_date >= NOW() - INTERVAL '7 days'
    );

CREATE POLICY "Manager and Admin full access on cash_vouchers"
    ON public.cash_vouchers FOR ALL
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

CREATE OR REPLACE FUNCTION public.trg_fn_orders_sync_cash_voucher()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_manual_paid NUMERIC(12, 2) := 0;
    v_manual_refunds NUMERIC(12, 2) := 0;
    v_existing_auto NUMERIC(12, 2) := 0;
    v_target_paid NUMERIC(12, 2) := 0;
    v_auto_amount NUMERIC(12, 2) := 0;
    v_order_cap NUMERIC(12, 2) := 0;
    v_payment_method TEXT;
    v_counterparty TEXT;
    v_actor TEXT;
    v_base_code TEXT;
    v_voucher_code TEXT;
    v_note TEXT;
BEGIN
    IF current_setting('app.skip_order_voucher_sync', true) = '1' THEN
        RETURN NEW;
    END IF;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_manual_paid
    FROM public.cash_vouchers
    WHERE order_id = NEW.id
      AND voucher_type = 'receipt'
      AND category IN ('customer_debt', 'sales_income')
      AND COALESCE(is_auto_generated, false) = false;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_manual_refunds
    FROM public.cash_vouchers
    WHERE order_id = NEW.id
      AND voucher_type = 'payment'
      AND category = 'customer_refund';

    SELECT COALESCE(SUM(amount), 0)
    INTO v_existing_auto
    FROM public.cash_vouchers
    WHERE order_id = NEW.id
      AND voucher_type = 'receipt'
      AND COALESCE(is_auto_generated, false) = true;

    IF COALESCE(NEW.status, 'pending') = 'cancelled' THEN
        v_target_paid := 0;
    ELSIF COALESCE(NEW.is_paid, false) = true THEN
        v_target_paid := GREATEST(COALESCE(NEW.total_amount, 0), COALESCE(NEW.paid_amount, 0), 0);
    ELSE
        v_target_paid := GREATEST(COALESCE(NEW.paid_amount, 0), 0);
    END IF;

    IF v_target_paid <= 0 THEN
        IF v_manual_refunds <= 0 THEN
            DELETE FROM public.cash_vouchers
            WHERE order_id = NEW.id
              AND voucher_type = 'receipt'
              AND COALESCE(is_auto_generated, false) = true;

            v_order_cap := CASE
                WHEN TG_OP = 'UPDATE' THEN GREATEST(COALESCE(OLD.total_amount, 0), COALESCE(NEW.total_amount, 0), 0)
                ELSE GREATEST(COALESCE(NEW.total_amount, 0), 0)
            END;

            DELETE FROM public.cash_vouchers cv
            WHERE cv.order_id = NEW.id
              AND cv.voucher_type = 'receipt'
              AND COALESCE(cv.is_auto_generated, false) = false
              AND (
                  cv.category = 'sales_income'
                  OR (
                      cv.category = 'customer_debt'
                      AND (
                          cv.customer_id IS NULL
                          OR (
                              v_manual_paid <= v_order_cap
                              AND NOT EXISTS (
                                  SELECT 1
                                  FROM public.cash_vouchers cv2
                                  WHERE cv2.customer_id = cv.customer_id
                                    AND cv2.id <> cv.id
                                    AND cv2.voucher_type = 'receipt'
                                    AND cv2.category = 'customer_debt'
                                    AND cv2.order_id IS DISTINCT FROM NEW.id
                              )
                          )
                      )
                  )
              );
            RETURN NEW;
        ELSE
            v_auto_amount := LEAST(v_existing_auto, GREATEST(v_manual_refunds - v_manual_paid, 0));
        END IF;
    ELSE
        v_auto_amount := GREATEST(ROUND(v_target_paid + v_manual_refunds - v_manual_paid, 2), 0);
    END IF;

    IF v_auto_amount <= 0 THEN
        DELETE FROM public.cash_vouchers
        WHERE order_id = NEW.id
          AND voucher_type = 'receipt'
          AND COALESCE(is_auto_generated, false) = true;
        RETURN NEW;
    END IF;

    v_payment_method := CASE
        WHEN LOWER(TRIM(COALESCE(NEW.payment_method, ''))) IN ('cash', 'cod') THEN 'cash'
        ELSE 'transfer'
    END;
    v_counterparty := COALESCE(
        NULLIF(TRIM(NEW.customer_name), ''),
        NULLIF(TRIM(NEW.phone), ''),
        'Khách lẻ'
    );
    v_actor := COALESCE(
        NULLIF(TRIM(NEW.paid_by_email), ''),
        NULLIF(TRIM(NEW.confirmed_by_email), ''),
        NULLIF(public.current_app_user_email(), ''),
        ''
    );
    v_note := 'Thu tiền bán hàng đơn ' || COALESCE(NULLIF(TRIM(NEW.order_code), ''), NEW.id::text);

    UPDATE public.cash_vouchers
    SET
        amount = v_auto_amount,
        payment_method = v_payment_method,
        customer_id = NEW.customer_id,
        related_code = COALESCE(TRIM(NEW.order_code), ''),
        counterparty_name = v_counterparty,
        note = v_note,
        voucher_date = COALESCE(NEW.paid_at, voucher_date, NOW()),
        created_by_email = COALESCE(NULLIF(created_by_email, ''), v_actor)
    WHERE order_id = NEW.id
      AND voucher_type = 'receipt'
      AND COALESCE(is_auto_generated, false) = true;

    IF NOT FOUND THEN
        v_base_code := 'PT-AUTO-' || COALESCE(
            NULLIF(UPPER(TRIM(NEW.order_code)), ''),
            UPPER(LEFT(NEW.id::text, 8))
        );
        v_voucher_code := v_base_code;
        IF EXISTS (SELECT 1 FROM public.cash_vouchers WHERE voucher_code = v_voucher_code) THEN
            v_voucher_code := v_base_code || '-' || UPPER(LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 4));
        END IF;

        INSERT INTO public.cash_vouchers (
            voucher_code, voucher_type, category, amount, payment_method,
            customer_id, order_id, related_code, counterparty_name,
            note, voucher_date, created_by_email, is_auto_generated
        )
        VALUES (
            v_voucher_code,
            'receipt',
            'sales_income',
            v_auto_amount,
            v_payment_method,
            NEW.customer_id,
            NEW.id,
            COALESCE(TRIM(NEW.order_code), ''),
            v_counterparty,
            v_note,
            COALESCE(NEW.paid_at, NOW()),
            v_actor,
            true
        );
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_orders_sync_cash_voucher
    AFTER INSERT OR UPDATE ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_orders_sync_cash_voucher();

CREATE OR REPLACE FUNCTION public.trg_fn_purchase_orders_sync_cash_voucher()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_manual_paid NUMERIC(12, 2) := 0;
    v_manual_refunds NUMERIC(12, 2) := 0;
    v_existing_auto NUMERIC(12, 2) := 0;
    v_target_paid NUMERIC(12, 2) := 0;
    v_auto_amount NUMERIC(12, 2) := 0;
    v_po_cap NUMERIC(12, 2) := 0;
    v_payment_method TEXT;
    v_counterparty TEXT;
    v_actor TEXT;
    v_base_code TEXT;
    v_voucher_code TEXT;
    v_note TEXT;
BEGIN
    IF current_setting('app.skip_po_voucher_sync', true) = '1' THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' AND current_setting('app.skip_po_auto_voucher_insert', true) = '1' THEN
        RETURN NEW;
    END IF;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_manual_paid
    FROM public.cash_vouchers
    WHERE purchase_order_id = NEW.id
      AND voucher_type = 'payment'
      AND category IN ('purchase_expense', 'supplier_debt')
      AND COALESCE(is_auto_generated, false) = false;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_manual_refunds
    FROM public.cash_vouchers
    WHERE purchase_order_id = NEW.id
      AND voucher_type = 'receipt'
      AND category = 'supplier_refund';

    SELECT COALESCE(SUM(amount), 0)
    INTO v_existing_auto
    FROM public.cash_vouchers
    WHERE purchase_order_id = NEW.id
      AND voucher_type = 'payment'
      AND COALESCE(is_auto_generated, false) = true;

    IF COALESCE(NEW.status, 'completed') = 'cancelled' THEN
        v_target_paid := 0;
    ELSIF COALESCE(NEW.is_paid, false) = true THEN
        v_target_paid := GREATEST(COALESCE(NEW.total_amount, 0), COALESCE(NEW.paid_amount, 0), 0);
    ELSE
        v_target_paid := GREATEST(COALESCE(NEW.paid_amount, 0), 0);
    END IF;

    IF v_target_paid <= 0 THEN
        IF v_manual_refunds <= 0 THEN
            DELETE FROM public.cash_vouchers
            WHERE purchase_order_id = NEW.id
              AND voucher_type = 'payment'
              AND COALESCE(is_auto_generated, false) = true;

            v_po_cap := CASE
                WHEN TG_OP = 'UPDATE' THEN GREATEST(COALESCE(OLD.total_amount, 0), COALESCE(NEW.total_amount, 0), 0)
                ELSE GREATEST(COALESCE(NEW.total_amount, 0), 0)
            END;

            DELETE FROM public.cash_vouchers cv
            WHERE cv.purchase_order_id = NEW.id
              AND cv.voucher_type = 'payment'
              AND COALESCE(cv.is_auto_generated, false) = false
              AND (
                  cv.category = 'purchase_expense'
                  OR (
                      cv.category = 'supplier_debt'
                      AND (
                          cv.supplier_id IS NULL
                          OR (
                              v_manual_paid <= v_po_cap
                              AND NOT EXISTS (
                                  SELECT 1
                                  FROM public.cash_vouchers cv2
                                  WHERE cv2.supplier_id = cv.supplier_id
                                    AND cv2.id <> cv.id
                                    AND cv2.voucher_type = 'payment'
                                    AND cv2.category = 'supplier_debt'
                                    AND cv2.purchase_order_id IS DISTINCT FROM NEW.id
                              )
                          )
                      )
                  )
              );
            RETURN NEW;
        ELSE
            v_auto_amount := LEAST(v_existing_auto, GREATEST(v_manual_refunds - v_manual_paid, 0));
        END IF;
    ELSE
        v_auto_amount := GREATEST(ROUND(v_target_paid + v_manual_refunds - v_manual_paid, 2), 0);
    END IF;

    IF v_auto_amount <= 0 THEN
        DELETE FROM public.cash_vouchers
        WHERE purchase_order_id = NEW.id
          AND voucher_type = 'payment'
          AND COALESCE(is_auto_generated, false) = true;
        RETURN NEW;
    END IF;

    v_payment_method := CASE
        WHEN LOWER(TRIM(COALESCE(NEW.payment_method, ''))) = 'transfer' THEN 'transfer'
        ELSE 'cash'
    END;
    v_counterparty := COALESCE(NULLIF(TRIM(NEW.supplier_name), ''), 'Nhà cung cấp');
    v_actor := COALESCE(
        NULLIF(TRIM(NEW.created_by_email), ''),
        NULLIF(public.current_app_user_email(), ''),
        ''
    );
    v_note := 'Thanh toán khi nhập phiếu ' || COALESCE(NULLIF(TRIM(NEW.po_code), ''), NEW.id::text);

    UPDATE public.cash_vouchers
    SET
        amount = v_auto_amount,
        payment_method = v_payment_method,
        supplier_id = NEW.supplier_id,
        related_code = COALESCE(TRIM(NEW.po_code), ''),
        counterparty_name = v_counterparty,
        note = v_note,
        voucher_date = COALESCE(voucher_date, NEW.imported_at, NOW()),
        created_by_email = COALESCE(NULLIF(created_by_email, ''), v_actor)
    WHERE purchase_order_id = NEW.id
      AND voucher_type = 'payment'
      AND COALESCE(is_auto_generated, false) = true;

    IF NOT FOUND THEN
        v_base_code := 'PC-NH-' || COALESCE(
            NULLIF(UPPER(TRIM(NEW.po_code)), ''),
            UPPER(LEFT(NEW.id::text, 8))
        );
        v_voucher_code := v_base_code;
        IF EXISTS (SELECT 1 FROM public.cash_vouchers WHERE voucher_code = v_voucher_code) THEN
            v_voucher_code := v_base_code || '-' || UPPER(LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 4));
        END IF;

        INSERT INTO public.cash_vouchers (
            voucher_code, voucher_type, category, amount, payment_method,
            supplier_id, purchase_order_id, related_code, counterparty_name,
            note, voucher_date, created_by_email, is_auto_generated
        )
        VALUES (
            v_voucher_code,
            'payment',
            'purchase_expense',
            v_auto_amount,
            v_payment_method,
            NEW.supplier_id,
            NEW.id,
            COALESCE(TRIM(NEW.po_code), ''),
            v_counterparty,
            v_note,
            COALESCE(NEW.imported_at, NOW()),
            v_actor,
            true
        );
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_purchase_orders_sync_cash_voucher
    AFTER INSERT OR UPDATE ON public.purchase_orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_purchase_orders_sync_cash_voucher();

-- ============================================================================
-- 07. RPC đặt hàng công khai & POS tại quầy (create_public_order)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.merge_customer_addresses(
    p_existing TEXT,
    p_next TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_parts TEXT[] := ARRAY[]::TEXT[];
    v_seen TEXT[] := ARRAY[]::TEXT[];
    v_raw TEXT;
    v_item TEXT;
    v_key TEXT;
BEGIN
    FOR v_raw IN
        SELECT part
        FROM unnest(
            string_to_array(COALESCE(p_existing, ''), ';') ||
            string_to_array(COALESCE(p_next, ''), ';')
        ) AS part
    LOOP
        v_item := TRIM(v_raw);
        v_key := LOWER(v_item);
        IF v_item <> ''
           AND v_key NOT IN ('tại quầy', 'tai quay', 'nhận tại ct2.1111')
           AND NOT (v_key = ANY(v_seen)) THEN
            v_seen := array_append(v_seen, v_key);
            v_parts := array_append(v_parts, v_item);
        END IF;
    END LOOP;
    RETURN array_to_string(v_parts, '; ');
END;
$$;

CREATE OR REPLACE FUNCTION public.create_public_order(
    p_order_code TEXT,
    p_customer_name TEXT DEFAULT '',
    p_phone TEXT DEFAULT '',
    p_delivery_method TEXT DEFAULT 'delivery',
    p_address TEXT DEFAULT '',
    p_note TEXT DEFAULT '',
    p_payment_method TEXT DEFAULT 'transfer',
    p_items JSONB DEFAULT '[]'::jsonb,
    p_discount_amount NUMERIC(12, 2) DEFAULT 0,
    p_mark_confirmed BOOLEAN DEFAULT false,
    p_mark_paid BOOLEAN DEFAULT false,
    p_status TEXT DEFAULT 'pending',
    p_mark_delivered BOOLEAN DEFAULT false,
    p_extra_fees JSONB DEFAULT '[]'::jsonb,
    p_customer_id UUID DEFAULT NULL,
    p_order_source TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order_id UUID;
    v_customer_id UUID := NULL;
    v_created_at TIMESTAMPTZ;
    v_item JSONB;
    v_fee JSONB;
    v_fee_label TEXT;
    v_fee_amount NUMERIC(12, 2);
    v_clean_extra_fees JSONB := '[]'::jsonb;
    v_extra_fee_total NUMERIC(12, 2) := 0;
    v_product_id UUID;
    v_prod_cost NUMERIC(12, 2) := 0;
    v_raw_product_id TEXT;
    v_raw_cost TEXT;
    v_item_sku TEXT;
    v_unit_price NUMERIC(12, 2);
    v_cost_price NUMERIC(12, 2);
    v_quantity NUMERIC(12, 2);
    v_conv NUMERIC(10, 2);
    v_disc_pct NUMERIC(5, 2);
    v_disc_amt NUMERIC(12, 2);
    v_line_total NUMERIC(12, 2);
    v_subtotal NUMERIC(12, 2) := 0;
    v_discount NUMERIC(12, 2) := 0;
    v_total_amount NUMERIC(12, 2) := 0;
    v_clean_phone TEXT;
    v_clean_name TEXT;
    v_clean_address TEXT;
    v_clean_payment TEXT;
    v_merged_address TEXT;
    v_role TEXT;
    v_actor_email TEXT := '';
    v_is_staff BOOLEAN := false;
    v_is_confirmed BOOLEAN := false;
    v_is_delivered BOOLEAN := false;
    v_is_paid BOOLEAN := false;
    v_paid_amount NUMERIC(12, 2) := 0;
    v_status TEXT := 'pending';
    v_stock_deducted BOOLEAN := false;
    v_order_source TEXT := 'storefront';
BEGIN
    IF COALESCE(TRIM(p_order_code), '') = '' THEN
        RAISE EXCEPTION 'Thiếu mã đơn hàng';
    END IF;

    v_clean_phone := public.normalize_customer_phone(p_phone);
    v_clean_name := COALESCE(TRIM(p_customer_name), '');
    v_clean_address := COALESCE(TRIM(p_address), '');
    v_clean_payment := CASE
        WHEN LOWER(TRIM(COALESCE(p_payment_method, ''))) IN ('cash', 'cod')
            THEN LOWER(TRIM(p_payment_method))
        ELSE 'transfer'
    END;
    v_role := public.current_app_role();
    v_is_staff := auth.uid() IS NOT NULL AND v_role IN ('staff', 'manager', 'admin');
    IF v_is_staff THEN
        v_actor_email := public.current_app_user_email();
        v_order_source := CASE
            WHEN LOWER(TRIM(COALESCE(p_order_source, ''))) IN ('storefront', 'pos', 'wholesale')
                THEN LOWER(TRIM(p_order_source))
            ELSE 'pos'
        END;
    ELSE
        v_order_source := 'storefront';
    END IF;

    IF v_role = 'staff' AND LOWER(TRIM(COALESCE(p_status, ''))) = 'cancelled' THEN
        RAISE EXCEPTION 'Nhân viên không có quyền tạo đơn ở trạng thái đã hủy';
    END IF;

    IF auth.uid() IS NULL AND v_clean_phone = '' THEN
        RAISE EXCEPTION 'Thiếu số điện thoại liên hệ';
    END IF;

    IF p_delivery_method NOT IN ('delivery', 'pickup') THEN
        RAISE EXCEPTION 'Hình thức nhận hàng không hợp lệ';
    END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Đơn hàng phải có ít nhất 1 sản phẩm';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 0);
        IF v_quantity <= 0 THEN
            RAISE EXCEPTION 'Số lượng sản phẩm phải lớn hơn 0';
        END IF;
        v_subtotal := v_subtotal + (v_unit_price * v_quantity);
    END LOOP;

    IF v_is_staff THEN
        v_discount := LEAST(GREATEST(COALESCE(p_discount_amount, 0), 0), v_subtotal);

        IF jsonb_typeof(p_extra_fees) = 'array' THEN
            FOR v_fee IN SELECT * FROM jsonb_array_elements(p_extra_fees)
            LOOP
                v_fee_label := COALESCE(NULLIF(TRIM(v_fee->>'label'), ''), 'Phụ phí');
                v_fee_amount := GREATEST(COALESCE((v_fee->>'amount')::NUMERIC(12, 2), 0), 0);
                IF v_fee_amount > 0 THEN
                    v_extra_fee_total := v_extra_fee_total + v_fee_amount;
                    v_clean_extra_fees := v_clean_extra_fees || jsonb_build_object(
                        'label', v_fee_label,
                        'amount', v_fee_amount
                    );
                END IF;
            END LOOP;
        END IF;

        v_is_paid := COALESCE(p_mark_paid, false);
        v_status := CASE
            WHEN p_status IN ('pending', 'confirmed', 'shipping', 'completed', 'cancelled') THEN p_status
            ELSE 'pending'
        END;
        v_is_delivered := COALESCE(p_mark_delivered, false) OR v_status = 'completed';
        v_is_confirmed := COALESCE(p_mark_confirmed, false) OR v_status IN ('confirmed', 'shipping', 'completed');
        IF v_status <> 'cancelled' THEN
            v_status := CASE
                WHEN v_is_confirmed AND v_is_delivered AND v_is_paid THEN 'completed'
                WHEN v_status = 'shipping' AND v_is_confirmed THEN 'shipping'
                WHEN v_is_confirmed THEN 'confirmed'
                ELSE 'pending'
            END;
        END IF;
    END IF;

    v_total_amount := GREATEST(v_subtotal - v_discount, 0) + v_extra_fee_total;
    v_paid_amount := CASE WHEN v_status <> 'cancelled' AND v_is_paid THEN v_total_amount ELSE 0 END;
    v_stock_deducted := (v_status <> 'cancelled');

    IF v_is_staff AND p_customer_id IS NOT NULL THEN
        SELECT id INTO v_customer_id FROM public.customers WHERE id = p_customer_id;
        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET
                full_name = COALESCE(
                    NULLIF(CASE WHEN LOWER(v_clean_name) = 'khách lẻ' THEN '' ELSE v_clean_name END, ''),
                    full_name
                ),
                phone = CASE WHEN v_clean_phone <> '' AND phone = '' THEN v_clean_phone ELSE phone END,
                default_address = public.merge_customer_addresses(default_address, v_clean_address)
            WHERE id = v_customer_id;
        END IF;
    END IF;

    IF v_customer_id IS NULL AND v_clean_phone <> '' THEN
        SELECT id INTO v_customer_id
        FROM public.customers
        WHERE phone <> ''
          AND (
            public.normalize_customer_phone(phone) = v_clean_phone
            OR public.customer_phone_tokens(phone) && public.customer_phone_tokens(v_clean_phone)
          )
        ORDER BY
          CASE WHEN public.normalize_customer_phone(phone) = v_clean_phone THEN 0 ELSE 1 END,
          updated_at DESC
        LIMIT 1;

        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET
                full_name = COALESCE(
                    NULLIF(CASE WHEN LOWER(v_clean_name) = 'khách lẻ' THEN '' ELSE v_clean_name END, ''),
                    full_name
                ),
                default_address = public.merge_customer_addresses(default_address, v_clean_address)
            WHERE id = v_customer_id;
        ELSE
            v_merged_address := public.merge_customer_addresses('', v_clean_address);
            INSERT INTO public.customers (
                phone, full_name, default_address, total_orders, total_spent
            )
            VALUES (
                v_clean_phone,
                CASE WHEN LOWER(v_clean_name) = 'khách lẻ' THEN '' ELSE v_clean_name END,
                v_merged_address,
                0,
                0
            )
            ON CONFLICT (phone) WHERE phone <> '' DO UPDATE SET
                full_name = COALESCE(
                    NULLIF(CASE WHEN LOWER(EXCLUDED.full_name) = 'khách lẻ' THEN '' ELSE EXCLUDED.full_name END, ''),
                    public.customers.full_name
                ),
                default_address = public.merge_customer_addresses(
                    public.customers.default_address,
                    EXCLUDED.default_address
                )
            RETURNING id INTO v_customer_id;
        END IF;
    ELSIF v_customer_id IS NULL AND v_is_staff AND v_clean_name <> '' AND LOWER(v_clean_name) <> 'khách lẻ' THEN
        SELECT id INTO v_customer_id
        FROM public.customers
        WHERE (phone = '' OR LOWER(TRIM(phone)) = LOWER(v_clean_name))
          AND LOWER(TRIM(full_name)) = LOWER(v_clean_name)
        ORDER BY
            CASE WHEN phone = '' THEN 0 ELSE 1 END,
            updated_at DESC
        LIMIT 1;

        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET default_address = public.merge_customer_addresses(default_address, v_clean_address)
            WHERE id = v_customer_id;
        ELSE
            INSERT INTO public.customers (
                phone, full_name, default_address, total_orders, total_spent
            )
            VALUES (
                '',
                v_clean_name,
                public.merge_customer_addresses('', v_clean_address),
                0,
                0
            )
            RETURNING id INTO v_customer_id;
        END IF;
    END IF;

    INSERT INTO public.orders (
        order_code, customer_id, customer_name, phone, delivery_method, address, note,
        payment_method, subtotal, discount_amount, shipping_fee, extra_fees, extra_fee_total,
        total_amount, paid_amount, status, is_confirmed, is_delivered, is_paid,
        confirmed_at, delivered_at, paid_at,
        confirmed_by_email, delivered_by_email, paid_by_email,
        order_type, order_source, stock_deducted
    )
    VALUES (
        TRIM(p_order_code),
        v_customer_id,
        v_clean_name,
        v_clean_phone,
        p_delivery_method,
        v_clean_address,
        COALESCE(TRIM(p_note), ''),
        v_clean_payment,
        v_subtotal,
        v_discount,
        0,
        v_clean_extra_fees,
        v_extra_fee_total,
        v_total_amount,
        v_paid_amount,
        v_status,
        v_is_confirmed,
        v_is_delivered,
        (v_status <> 'cancelled' AND v_is_paid),
        CASE WHEN v_is_confirmed THEN NOW() ELSE NULL END,
        CASE WHEN v_is_delivered THEN NOW() ELSE NULL END,
        CASE WHEN v_status <> 'cancelled' AND v_is_paid THEN NOW() ELSE NULL END,
        CASE WHEN v_is_confirmed THEN v_actor_email ELSE '' END,
        CASE WHEN v_is_delivered THEN v_actor_email ELSE '' END,
        CASE WHEN v_status <> 'cancelled' AND v_is_paid THEN v_actor_email ELSE '' END,
        'retail',
        v_order_source,
        v_stock_deducted
    )
    RETURNING id, created_at INTO v_order_id, v_created_at;

    PERFORM set_config('app.stock_movement_type', 'sale_out', true);
    PERFORM set_config('app.stock_ref_type', 'order', true);
    PERFORM set_config('app.stock_ref_id', v_order_id::text, true);
    PERFORM set_config('app.stock_ref_code', TRIM(p_order_code), true);
    PERFORM set_config('app.stock_note', 'Xuất bán đơn ' || TRIM(p_order_code), true);

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_raw_product_id := NULLIF(TRIM(COALESCE(v_item->>'product_id', '')), '');
        v_item_sku := COALESCE(TRIM(v_item->>'sku'), '');
        v_product_id := NULL;
        v_prod_cost := 0;
        IF v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
            SELECT id, COALESCE(cost_price, 0) INTO v_product_id, v_prod_cost FROM public.products WHERE id = v_raw_product_id::UUID;
        END IF;
        IF v_product_id IS NULL AND v_item_sku <> '' THEN
            SELECT id, COALESCE(cost_price, 0) INTO v_product_id, v_prod_cost FROM public.products WHERE UPPER(sku) = UPPER(v_item_sku) LIMIT 1;
        END IF;

        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 1);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::NUMERIC(10, 2), 1), 0.01);
        v_raw_cost := NULLIF(TRIM(COALESCE(v_item->>'cost_price', '')), '');
        IF v_role IN ('manager', 'admin') AND v_raw_cost IS NOT NULL THEN
            v_cost_price := GREATEST(v_raw_cost::NUMERIC(12, 2), 0);
        ELSE
            v_cost_price := GREATEST(ROUND(COALESCE(v_prod_cost, 0) * v_conv, 2), 0);
        END IF;
        v_disc_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_disc_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        v_line_total := v_unit_price * v_quantity;

        INSERT INTO public.order_items (
            order_id, product_id, sku, product_name, variant, unit,
            unit_price, cost_price, quantity, conversion_factor, discount_percent, discount_amount,
            line_total, image_url
        )
        VALUES (
            v_order_id,
            v_product_id,
            v_item_sku,
            COALESCE(NULLIF(TRIM(v_item->>'product_name'), ''), 'Sản phẩm'),
            COALESCE(NULLIF(TRIM(v_item->>'variant'), ''), 'Tiêu chuẩn'),
            COALESCE(NULLIF(TRIM(v_item->>'unit'), ''), 'Cái'),
            v_unit_price,
            v_cost_price,
            v_quantity,
            v_conv,
            v_disc_pct,
            v_disc_amt,
            v_line_total,
            NULLIF(TRIM(COALESCE(v_item->>'image_url', '')), '')
        );

        IF v_stock_deducted AND v_product_id IS NOT NULL THEN
            UPDATE public.products
            SET stock_quantity = stock_quantity - (v_quantity * v_conv)
            WHERE id = v_product_id;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'id', v_order_id,
        'customer_id', v_customer_id,
        'order_code', TRIM(p_order_code),
        'created_at', v_created_at,
        'subtotal', v_subtotal,
        'discount_amount', v_discount,
        'extra_fee_total', v_extra_fee_total,
        'total_amount', v_total_amount,
        'paid_amount', v_paid_amount,
        'order_source', v_order_source,
        'stock_deducted', v_stock_deducted
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_public_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, TEXT, BOOLEAN, JSONB, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, TEXT, BOOLEAN, JSONB, UUID, TEXT) TO anon, authenticated;

-- RPC cập nhật đơn hàng đã đặt từ tab POS (update_public_order)
CREATE OR REPLACE FUNCTION public.update_public_order(
    p_order_id UUID DEFAULT NULL,
    p_order_code TEXT DEFAULT '',
    p_customer_name TEXT DEFAULT '',
    p_phone TEXT DEFAULT '',
    p_delivery_method TEXT DEFAULT 'delivery',
    p_address TEXT DEFAULT '',
    p_note TEXT DEFAULT '',
    p_payment_method TEXT DEFAULT 'transfer',
    p_items JSONB DEFAULT '[]'::jsonb,
    p_discount_amount NUMERIC(12, 2) DEFAULT 0,
    p_mark_confirmed BOOLEAN DEFAULT false,
    p_mark_delivered BOOLEAN DEFAULT false,
    p_mark_paid BOOLEAN DEFAULT false,
    p_status TEXT DEFAULT 'pending',
    p_extra_fees JSONB DEFAULT '[]'::jsonb,
    p_customer_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_target_order_id UUID;
    v_prev_customer_id UUID;
    v_customer_id UUID := NULL;
    v_prev_status TEXT := 'pending';
    v_prev_is_confirmed BOOLEAN := false;
    v_prev_is_delivered BOOLEAN := false;
    v_prev_is_paid BOOLEAN := false;
    v_prev_paid_amount NUMERIC(12, 2) := 0;
    v_prev_created_at TIMESTAMPTZ;
    v_prev_stock_deducted BOOLEAN := false;
    v_prev_prod RECORD;
    v_clean_phone TEXT;
    v_clean_name TEXT;
    v_clean_address TEXT;
    v_clean_payment TEXT;
    v_item JSONB;
    v_fee JSONB;
    v_fee_label TEXT;
    v_fee_amount NUMERIC(12, 2);
    v_clean_extra_fees JSONB := '[]'::jsonb;
    v_extra_fee_total NUMERIC(12, 2) := 0;
    v_product_id UUID;
    v_prod_cost NUMERIC(12, 2) := 0;
    v_raw_product_id TEXT;
    v_raw_cost TEXT;
    v_item_sku TEXT;
    v_unit_price NUMERIC(12, 2);
    v_cost_price NUMERIC(12, 2);
    v_quantity NUMERIC(12, 2);
    v_conv NUMERIC(10, 2);
    v_disc_pct NUMERIC(5, 2);
    v_disc_amt NUMERIC(12, 2);
    v_line_total NUMERIC(12, 2);
    v_subtotal NUMERIC(12, 2) := 0;
    v_discount NUMERIC(12, 2) := 0;
    v_total_amount NUMERIC(12, 2) := 0;
    v_is_confirmed BOOLEAN := false;
    v_is_delivered BOOLEAN := false;
    v_is_paid BOOLEAN := false;
    v_paid_amount NUMERIC(12, 2) := 0;
    v_status TEXT := 'pending';
    v_next_stock_deducted BOOLEAN := false;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ nhân viên, quản lý hoặc quản trị viên mới được phép sửa đơn hàng';
    END IF;

    IF p_order_id IS NOT NULL THEN
        SELECT
            id, customer_id, status, is_confirmed, is_delivered, is_paid,
            paid_amount, created_at, COALESCE(stock_deducted, false)
        INTO
            v_target_order_id, v_prev_customer_id, v_prev_status, v_prev_is_confirmed,
            v_prev_is_delivered, v_prev_is_paid, v_prev_paid_amount, v_prev_created_at,
            v_prev_stock_deducted
        FROM public.orders
        WHERE id = p_order_id;
    END IF;

    IF v_target_order_id IS NULL AND COALESCE(TRIM(p_order_code), '') <> '' THEN
        SELECT
            id, customer_id, status, is_confirmed, is_delivered, is_paid,
            paid_amount, created_at, COALESCE(stock_deducted, false)
        INTO
            v_target_order_id, v_prev_customer_id, v_prev_status, v_prev_is_confirmed,
            v_prev_is_delivered, v_prev_is_paid, v_prev_paid_amount, v_prev_created_at,
            v_prev_stock_deducted
        FROM public.orders
        WHERE order_code = TRIM(p_order_code);
    END IF;

    IF v_target_order_id IS NULL THEN
        RAISE EXCEPTION 'Không tìm thấy đơn hàng cần cập nhật';
    END IF;

    IF v_role = 'staff' THEN
        IF COALESCE(v_prev_status, 'pending') = 'cancelled' THEN
            RAISE EXCEPTION 'Nhân viên không có quyền chỉnh sửa đơn đã hủy';
        END IF;
        IF (
            (COALESCE(v_prev_is_confirmed, false)
             AND COALESCE(v_prev_is_delivered, false)
             AND COALESCE(v_prev_is_paid, false))
            OR COALESCE(v_prev_status, 'pending') = 'completed'
        ) THEN
            RAISE EXCEPTION 'Nhân viên không có quyền chỉnh sửa đơn đã hoàn tất';
        END IF;
        IF v_prev_created_at < NOW() - INTERVAL '24 hours' THEN
            RAISE EXCEPTION 'Nhân viên chỉ được phép chỉnh sửa đơn hàng phát sinh trong 24 giờ gần nhất';
        END IF;
        IF LOWER(TRIM(COALESCE(p_status, ''))) = 'cancelled' THEN
            RAISE EXCEPTION 'Nhân viên không có quyền hủy đơn hàng';
        END IF;
        IF COALESCE(v_prev_is_paid, false) = true AND COALESCE(p_mark_paid, false) = false THEN
            RAISE EXCEPTION 'Nhân viên không có quyền hủy trạng thái đã thanh toán của đơn hàng';
        END IF;
    END IF;

    IF p_delivery_method NOT IN ('delivery', 'pickup') THEN
        RAISE EXCEPTION 'Hình thức nhận hàng không hợp lệ';
    END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Đơn hàng phải có ít nhất 1 sản phẩm';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 0);
        IF v_quantity <= 0 THEN
            RAISE EXCEPTION 'Số lượng sản phẩm phải lớn hơn 0';
        END IF;
        v_subtotal := v_subtotal + (v_unit_price * v_quantity);
    END LOOP;

    IF jsonb_typeof(p_extra_fees) = 'array' THEN
        FOR v_fee IN SELECT * FROM jsonb_array_elements(p_extra_fees)
        LOOP
            v_fee_label := COALESCE(NULLIF(TRIM(v_fee->>'label'), ''), 'Phụ phí');
            v_fee_amount := GREATEST(COALESCE((v_fee->>'amount')::NUMERIC(12, 2), 0), 0);
            IF v_fee_amount > 0 THEN
                v_extra_fee_total := v_extra_fee_total + v_fee_amount;
                v_clean_extra_fees := v_clean_extra_fees || jsonb_build_object(
                    'label', v_fee_label,
                    'amount', v_fee_amount
                );
            END IF;
        END LOOP;
    END IF;

    v_discount := LEAST(GREATEST(COALESCE(p_discount_amount, 0), 0), v_subtotal);
    v_total_amount := GREATEST(v_subtotal - v_discount, 0) + v_extra_fee_total;
    v_status := CASE
        WHEN p_status IN ('pending', 'confirmed', 'shipping', 'completed', 'cancelled') THEN p_status
        ELSE 'pending'
    END;
    v_is_delivered := COALESCE(p_mark_delivered, false) OR v_status = 'completed';
    v_is_confirmed := COALESCE(p_mark_confirmed, false) OR v_status IN ('confirmed', 'shipping', 'completed');
    v_is_paid := COALESCE(p_mark_paid, false);
    IF v_status <> 'cancelled' THEN
        v_status := CASE
            WHEN v_is_confirmed AND v_is_delivered AND v_is_paid THEN 'completed'
            WHEN v_status = 'shipping' AND v_is_confirmed THEN 'shipping'
            WHEN v_is_confirmed THEN 'confirmed'
            ELSE 'pending'
        END;
    ELSE
        v_is_paid := false;
    END IF;
    v_paid_amount := CASE
        WHEN v_status = 'cancelled' THEN 0
        WHEN v_is_paid THEN v_total_amount
        WHEN v_prev_is_paid AND NOT v_is_paid THEN 0
        ELSE LEAST(v_total_amount, GREATEST(COALESCE(v_prev_paid_amount, 0), 0))
    END;
    v_next_stock_deducted := (v_status <> 'cancelled');

    v_clean_phone := public.normalize_customer_phone(p_phone);
    v_clean_name := COALESCE(TRIM(p_customer_name), '');
    v_clean_address := COALESCE(TRIM(p_address), '');
    v_clean_payment := CASE
        WHEN LOWER(TRIM(COALESCE(p_payment_method, ''))) IN ('cash', 'cod')
            THEN LOWER(TRIM(p_payment_method))
        ELSE 'transfer'
    END;

    IF COALESCE(p_customer_id, v_prev_customer_id) IS NOT NULL THEN
        SELECT id INTO v_customer_id
        FROM public.customers
        WHERE id = COALESCE(p_customer_id, v_prev_customer_id);
        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET
                full_name = COALESCE(
                    NULLIF(CASE WHEN LOWER(v_clean_name) = 'khách lẻ' THEN '' ELSE v_clean_name END, ''),
                    full_name
                ),
                phone = CASE WHEN v_clean_phone <> '' AND phone = '' THEN v_clean_phone ELSE phone END,
                default_address = public.merge_customer_addresses(default_address, v_clean_address)
            WHERE id = v_customer_id;
        END IF;
    ELSIF v_clean_phone <> '' THEN
        SELECT id INTO v_customer_id
        FROM public.customers
        WHERE phone <> ''
          AND (
            public.normalize_customer_phone(phone) = v_clean_phone
            OR public.customer_phone_tokens(phone) && public.customer_phone_tokens(v_clean_phone)
          )
        ORDER BY
          CASE WHEN public.normalize_customer_phone(phone) = v_clean_phone THEN 0 ELSE 1 END,
          updated_at DESC
        LIMIT 1;

        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET
                full_name = COALESCE(
                    NULLIF(CASE WHEN LOWER(v_clean_name) = 'khách lẻ' THEN '' ELSE v_clean_name END, ''),
                    full_name
                ),
                default_address = public.merge_customer_addresses(default_address, v_clean_address)
            WHERE id = v_customer_id;
        ELSE
            INSERT INTO public.customers (
                phone, full_name, default_address, total_orders, total_spent
            )
            VALUES (
                v_clean_phone,
                CASE WHEN LOWER(v_clean_name) = 'khách lẻ' THEN '' ELSE v_clean_name END,
                public.merge_customer_addresses('', v_clean_address),
                0,
                0
            )
            ON CONFLICT (phone) WHERE phone <> '' DO UPDATE SET
                full_name = COALESCE(
                    NULLIF(CASE WHEN LOWER(EXCLUDED.full_name) = 'khách lẻ' THEN '' ELSE EXCLUDED.full_name END, ''),
                    public.customers.full_name
                ),
                default_address = public.merge_customer_addresses(
                    public.customers.default_address,
                    EXCLUDED.default_address
                )
            RETURNING id INTO v_customer_id;
        END IF;
    ELSIF v_clean_name <> '' AND LOWER(v_clean_name) <> 'khách lẻ' THEN
        SELECT id INTO v_customer_id
        FROM public.customers
        WHERE (phone = '' OR LOWER(TRIM(phone)) = LOWER(v_clean_name))
          AND LOWER(TRIM(full_name)) = LOWER(v_clean_name)
        ORDER BY
            CASE WHEN phone = '' THEN 0 ELSE 1 END,
            updated_at DESC
        LIMIT 1;

        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET default_address = public.merge_customer_addresses(default_address, v_clean_address)
            WHERE id = v_customer_id;
        ELSE
            INSERT INTO public.customers (
                phone, full_name, default_address, total_orders, total_spent
            )
            VALUES (
                '',
                v_clean_name,
                public.merge_customer_addresses('', v_clean_address),
                0,
                0
            )
            RETURNING id INTO v_customer_id;
        END IF;
    END IF;

    PERFORM set_config('app.stock_movement_type', 'order_edit_adjust', true);
    PERFORM set_config('app.stock_ref_type', 'order', true);
    PERFORM set_config('app.stock_ref_id', v_target_order_id::text, true);
    PERFORM set_config('app.stock_ref_code', TRIM(p_order_code), true);
    PERFORM set_config('app.stock_note', 'Cập nhật mặt hàng đơn ' || TRIM(p_order_code), true);

    IF v_prev_stock_deducted THEN
        FOR v_prev_prod IN
            SELECT
                COALESCE(oi.product_id, p.id) AS resolved_product_id,
                SUM(GREATEST(COALESCE(oi.quantity, 0), 0) * GREATEST(COALESCE(oi.conversion_factor, 1), 0.01)) AS qty_base
            FROM public.order_items oi
            LEFT JOIN public.products p
                ON oi.product_id IS NULL
               AND NULLIF(TRIM(oi.sku), '') IS NOT NULL
               AND UPPER(p.sku) = UPPER(TRIM(oi.sku))
            WHERE oi.order_id = v_target_order_id
              AND COALESCE(oi.product_id, p.id) IS NOT NULL
            GROUP BY COALESCE(oi.product_id, p.id)
        LOOP
            UPDATE public.products
            SET stock_quantity = stock_quantity + v_prev_prod.qty_base
            WHERE id = v_prev_prod.resolved_product_id;
        END LOOP;
    END IF;

    UPDATE public.orders
    SET
        customer_id = COALESCE(v_customer_id, customer_id),
        customer_name = v_clean_name,
        phone = v_clean_phone,
        delivery_method = p_delivery_method,
        address = v_clean_address,
        note = COALESCE(TRIM(p_note), ''),
        payment_method = v_clean_payment,
        subtotal = v_subtotal,
        discount_amount = v_discount,
        extra_fees = v_clean_extra_fees,
        extra_fee_total = v_extra_fee_total,
        total_amount = v_total_amount,
        paid_amount = v_paid_amount,
        status = v_status,
        is_confirmed = v_is_confirmed,
        is_delivered = v_is_delivered,
        is_paid = v_is_paid,
        stock_deducted = v_next_stock_deducted,
        confirmed_at = CASE WHEN v_is_confirmed THEN COALESCE(confirmed_at, NOW()) ELSE NULL END,
        delivered_at = CASE WHEN v_is_delivered THEN COALESCE(delivered_at, NOW()) ELSE NULL END,
        paid_at = CASE WHEN v_is_paid THEN COALESCE(paid_at, NOW()) ELSE NULL END
    WHERE id = v_target_order_id;

    DELETE FROM public.order_items WHERE order_id = v_target_order_id;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_raw_product_id := NULLIF(TRIM(COALESCE(v_item->>'product_id', '')), '');
        v_item_sku := COALESCE(TRIM(v_item->>'sku'), '');
        v_product_id := NULL;
        v_prod_cost := 0;
        IF v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
            SELECT id, COALESCE(cost_price, 0) INTO v_product_id, v_prod_cost FROM public.products WHERE id = v_raw_product_id::UUID;
        END IF;
        IF v_product_id IS NULL AND v_item_sku <> '' THEN
            SELECT id, COALESCE(cost_price, 0) INTO v_product_id, v_prod_cost FROM public.products WHERE UPPER(sku) = UPPER(v_item_sku) LIMIT 1;
        END IF;

        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 1);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::NUMERIC(10, 2), 1), 0.01);
        v_raw_cost := NULLIF(TRIM(COALESCE(v_item->>'cost_price', '')), '');
        IF v_role IN ('manager', 'admin') AND v_raw_cost IS NOT NULL THEN
            v_cost_price := GREATEST(v_raw_cost::NUMERIC(12, 2), 0);
        ELSE
            v_cost_price := GREATEST(ROUND(COALESCE(v_prod_cost, 0) * v_conv, 2), 0);
        END IF;
        v_disc_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_disc_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        v_line_total := v_unit_price * v_quantity;

        INSERT INTO public.order_items (
            order_id, product_id, sku, product_name, variant, unit,
            unit_price, cost_price, quantity, conversion_factor, discount_percent, discount_amount,
            line_total, image_url
        )
        VALUES (
            v_target_order_id,
            v_product_id,
            v_item_sku,
            COALESCE(NULLIF(TRIM(v_item->>'product_name'), ''), 'Sản phẩm'),
            COALESCE(NULLIF(TRIM(v_item->>'variant'), ''), 'Tiêu chuẩn'),
            COALESCE(NULLIF(TRIM(v_item->>'unit'), ''), 'Cái'),
            v_unit_price,
            v_cost_price,
            v_quantity,
            v_conv,
            v_disc_pct,
            v_disc_amt,
            v_line_total,
            NULLIF(TRIM(COALESCE(v_item->>'image_url', '')), '')
        );

        IF v_next_stock_deducted AND v_product_id IS NOT NULL THEN
            UPDATE public.products
            SET stock_quantity = stock_quantity - (v_quantity * v_conv)
            WHERE id = v_product_id;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'id', v_target_order_id,
        'customer_id', v_customer_id,
        'order_code', TRIM(p_order_code),
        'subtotal', v_subtotal,
        'discount_amount', v_discount,
        'extra_fee_total', v_extra_fee_total,
        'total_amount', v_total_amount,
        'paid_amount', v_paid_amount,
        'stock_deducted', v_next_stock_deducted
    );
END;
$$;

REVOKE ALL ON FUNCTION public.update_public_order(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_public_order(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, JSONB, UUID) TO authenticated;

-- RPC Xuất bán buôn (create_wholesale_order) - Manager & Admin
CREATE OR REPLACE FUNCTION public.create_wholesale_order(
    p_order_code TEXT,
    p_customer_id UUID DEFAULT NULL,
    p_customer_name TEXT DEFAULT '',
    p_phone TEXT DEFAULT '',
    p_delivery_method TEXT DEFAULT 'delivery',
    p_address TEXT DEFAULT '',
    p_note TEXT DEFAULT '',
    p_payment_method TEXT DEFAULT 'transfer',
    p_price_tier_id UUID DEFAULT NULL,
    p_price_tier_name TEXT DEFAULT '',
    p_items JSONB DEFAULT '[]'::jsonb,
    p_discount_amount NUMERIC(12, 2) DEFAULT 0,
    p_extra_fees JSONB DEFAULT '[]'::jsonb,
    p_paid_amount NUMERIC(12, 2) DEFAULT NULL,
    p_mark_completed BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_actor_email TEXT := '';
    v_order_id UUID;
    v_created_at TIMESTAMPTZ;
    v_customer_id UUID := NULL;
    v_tier_id UUID := NULL;
    v_tier_name TEXT := COALESCE(TRIM(p_price_tier_name), '');
    v_clean_phone TEXT;
    v_clean_name TEXT;
    v_clean_address TEXT;
    v_clean_payment TEXT;
    v_item JSONB;
    v_fee JSONB;
    v_fee_label TEXT;
    v_fee_amount NUMERIC(12, 2);
    v_clean_extra_fees JSONB := '[]'::jsonb;
    v_extra_fee_total NUMERIC(12, 2) := 0;
    v_product_id UUID;
    v_prod_cost NUMERIC(12, 2) := 0;
    v_raw_product_id TEXT;
    v_raw_cost TEXT;
    v_item_sku TEXT;
    v_unit_price NUMERIC(12, 2);
    v_cost_price NUMERIC(12, 2);
    v_quantity NUMERIC(12, 2);
    v_conv NUMERIC(10, 2);
    v_disc_pct NUMERIC(5, 2);
    v_disc_amt NUMERIC(12, 2);
    v_line_total NUMERIC(12, 2);
    v_subtotal NUMERIC(12, 2) := 0;
    v_discount NUMERIC(12, 2) := 0;
    v_total_amount NUMERIC(12, 2) := 0;
    v_paid_amount NUMERIC(12, 2) := 0;
    v_is_delivered BOOLEAN := true;
    v_is_paid BOOLEAN := false;
    v_status TEXT := 'completed';
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản lý (manager/admin) mới được phép lập đơn xuất bán buôn';
    END IF;
    v_actor_email := public.current_app_user_email();

    IF COALESCE(TRIM(p_order_code), '') = '' THEN
        RAISE EXCEPTION 'Thiếu mã phiếu xuất bán buôn';
    END IF;

    IF p_delivery_method NOT IN ('delivery', 'pickup') THEN
        RAISE EXCEPTION 'Hình thức nhận hàng không hợp lệ';
    END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Phiếu xuất bán buôn phải có ít nhất 1 mặt hàng';
    END IF;

    IF p_price_tier_id IS NOT NULL THEN
        SELECT id, COALESCE(NULLIF(v_tier_name, ''), name)
        INTO v_tier_id, v_tier_name
        FROM public.price_tiers
        WHERE id = p_price_tier_id;
    END IF;
    v_tier_name := COALESCE(NULLIF(v_tier_name, ''), 'Bán buôn');

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 0);
        IF v_quantity <= 0 THEN
            RAISE EXCEPTION 'Số lượng xuất phải lớn hơn 0';
        END IF;
        v_subtotal := v_subtotal + ROUND(v_unit_price * v_quantity, 0);
    END LOOP;

    IF jsonb_typeof(p_extra_fees) = 'array' THEN
        FOR v_fee IN SELECT * FROM jsonb_array_elements(p_extra_fees)
        LOOP
            v_fee_label := COALESCE(NULLIF(TRIM(v_fee->>'label'), ''), 'Phụ phí');
            v_fee_amount := GREATEST(COALESCE((v_fee->>'amount')::NUMERIC(12, 2), 0), 0);
            IF v_fee_amount > 0 THEN
                v_extra_fee_total := v_extra_fee_total + v_fee_amount;
                v_clean_extra_fees := v_clean_extra_fees || jsonb_build_object(
                    'label', v_fee_label,
                    'amount', v_fee_amount
                );
            END IF;
        END LOOP;
    END IF;

    v_discount := LEAST(GREATEST(COALESCE(p_discount_amount, 0), 0), v_subtotal);
    v_total_amount := GREATEST(v_subtotal - v_discount, 0) + v_extra_fee_total;
    v_is_delivered := COALESCE(p_mark_completed, true);

    v_paid_amount := CASE
        WHEN p_paid_amount IS NULL THEN CASE WHEN v_is_delivered THEN v_total_amount ELSE 0 END
        ELSE LEAST(v_total_amount, GREATEST(p_paid_amount, 0))
    END;
    v_is_paid := CASE
        WHEN v_total_amount = 0 THEN v_is_delivered
        ELSE v_paid_amount >= v_total_amount
    END;
    v_status := CASE
        WHEN v_is_delivered AND v_is_paid THEN 'completed'
        ELSE 'confirmed'
    END;

    v_clean_phone := public.normalize_customer_phone(p_phone);
    v_clean_name := COALESCE(NULLIF(TRIM(p_customer_name), ''), 'Khách sỉ');
    v_clean_address := COALESCE(TRIM(p_address), '');
    v_clean_payment := CASE
        WHEN LOWER(TRIM(COALESCE(p_payment_method, ''))) IN ('cash', 'cod')
            THEN LOWER(TRIM(p_payment_method))
        ELSE 'transfer'
    END;

    IF p_customer_id IS NOT NULL THEN
        SELECT id INTO v_customer_id FROM public.customers WHERE id = p_customer_id;
        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET default_address = public.merge_customer_addresses(default_address, v_clean_address)
            WHERE id = v_customer_id;
        END IF;
    END IF;

    IF v_customer_id IS NULL AND v_clean_phone <> '' THEN
        SELECT id INTO v_customer_id
        FROM public.customers
        WHERE phone <> ''
          AND (
            public.normalize_customer_phone(phone) = v_clean_phone
            OR public.customer_phone_tokens(phone) && public.customer_phone_tokens(v_clean_phone)
          )
        ORDER BY
          CASE WHEN public.normalize_customer_phone(phone) = v_clean_phone THEN 0 ELSE 1 END,
          updated_at DESC
        LIMIT 1;

        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET
                full_name = COALESCE(NULLIF(CASE WHEN v_clean_name = 'Khách sỉ' THEN '' ELSE v_clean_name END, ''), full_name),
                default_address = public.merge_customer_addresses(default_address, v_clean_address),
                default_price_tier_id = COALESCE(default_price_tier_id, v_tier_id)
            WHERE id = v_customer_id;
        ELSE
            INSERT INTO public.customers (
                phone, full_name, default_address, customer_group, default_price_tier_id,
                total_orders, total_spent
            )
            VALUES (
                v_clean_phone,
                CASE WHEN v_clean_name = 'Khách sỉ' THEN '' ELSE v_clean_name END,
                public.merge_customer_addresses('', v_clean_address),
                'Khách sỉ',
                v_tier_id,
                0,
                0
            )
            ON CONFLICT (phone) WHERE phone <> '' DO UPDATE SET
                full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.customers.full_name),
                default_address = public.merge_customer_addresses(public.customers.default_address, EXCLUDED.default_address),
                default_price_tier_id = COALESCE(public.customers.default_price_tier_id, v_tier_id)
            RETURNING id INTO v_customer_id;
        END IF;
    END IF;

    INSERT INTO public.orders (
        order_code, customer_id, customer_name, phone, delivery_method, address, note,
        payment_method, subtotal, discount_amount, shipping_fee, extra_fees, extra_fee_total,
        total_amount, paid_amount, status, is_confirmed, is_delivered, is_paid,
        confirmed_at, delivered_at, paid_at,
        confirmed_by_email, delivered_by_email, paid_by_email,
        order_type, order_source, price_tier_id, price_tier_name, stock_deducted
    )
    VALUES (
        TRIM(p_order_code),
        v_customer_id,
        v_clean_name,
        v_clean_phone,
        p_delivery_method,
        v_clean_address,
        COALESCE(TRIM(p_note), ''),
        v_clean_payment,
        v_subtotal,
        v_discount,
        0,
        v_clean_extra_fees,
        v_extra_fee_total,
        v_total_amount,
        v_paid_amount,
        v_status,
        true,
        v_is_delivered,
        v_is_paid,
        NOW(),
        CASE WHEN v_is_delivered THEN NOW() ELSE NULL END,
        CASE WHEN v_is_paid THEN NOW() ELSE NULL END,
        v_actor_email,
        CASE WHEN v_is_delivered THEN v_actor_email ELSE '' END,
        CASE WHEN v_is_paid THEN v_actor_email ELSE '' END,
        'wholesale',
        'wholesale',
        v_tier_id,
        v_tier_name,
        true
    )
    RETURNING id, created_at INTO v_order_id, v_created_at;

    PERFORM set_config('app.stock_movement_type', 'sale_out', true);
    PERFORM set_config('app.stock_ref_type', 'order', true);
    PERFORM set_config('app.stock_ref_id', v_order_id::text, true);
    PERFORM set_config('app.stock_ref_code', TRIM(p_order_code), true);
    PERFORM set_config('app.stock_note', 'Xuất bán buôn ' || TRIM(p_order_code), true);

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_raw_product_id := NULLIF(TRIM(COALESCE(v_item->>'product_id', '')), '');
        v_item_sku := COALESCE(TRIM(v_item->>'sku'), '');
        v_product_id := NULL;
        v_prod_cost := 0;
        IF v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
            SELECT id, COALESCE(cost_price, 0) INTO v_product_id, v_prod_cost FROM public.products WHERE id = v_raw_product_id::UUID;
        END IF;
        IF v_product_id IS NULL AND v_item_sku <> '' THEN
            SELECT id, COALESCE(cost_price, 0) INTO v_product_id, v_prod_cost FROM public.products WHERE UPPER(sku) = UPPER(v_item_sku) LIMIT 1;
        END IF;

        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 1);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::NUMERIC(10, 2), 1), 0.01);
        v_raw_cost := NULLIF(TRIM(COALESCE(v_item->>'cost_price', '')), '');
        IF v_raw_cost IS NOT NULL THEN
            v_cost_price := GREATEST(v_raw_cost::NUMERIC(12, 2), 0);
        ELSE
            v_cost_price := GREATEST(ROUND(COALESCE(v_prod_cost, 0) * v_conv, 2), 0);
        END IF;
        v_disc_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_disc_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        v_line_total := ROUND(v_unit_price * v_quantity, 0);

        INSERT INTO public.order_items (
            order_id, product_id, sku, product_name, variant, unit,
            unit_price, cost_price, quantity, conversion_factor, discount_percent, discount_amount,
            line_total, image_url
        )
        VALUES (
            v_order_id,
            v_product_id,
            v_item_sku,
            COALESCE(NULLIF(TRIM(v_item->>'product_name'), ''), 'Sản phẩm'),
            COALESCE(NULLIF(TRIM(v_item->>'variant'), ''), 'Tiêu chuẩn'),
            COALESCE(NULLIF(TRIM(v_item->>'unit'), ''), 'Cái'),
            v_unit_price,
            v_cost_price,
            v_quantity,
            v_conv,
            v_disc_pct,
            v_disc_amt,
            v_line_total,
            NULLIF(TRIM(COALESCE(v_item->>'image_url', '')), '')
        );

        IF v_product_id IS NOT NULL THEN
            UPDATE public.products
            SET stock_quantity = stock_quantity - (v_quantity * v_conv)
            WHERE id = v_product_id;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'id', v_order_id,
        'customer_id', v_customer_id,
        'order_code', TRIM(p_order_code),
        'created_at', v_created_at,
        'subtotal', v_subtotal,
        'discount_amount', v_discount,
        'extra_fee_total', v_extra_fee_total,
        'total_amount', v_total_amount,
        'paid_amount', v_paid_amount,
        'is_paid', v_is_paid,
        'order_type', 'wholesale',
        'price_tier_id', v_tier_id,
        'price_tier_name', v_tier_name,
        'stock_deducted', true
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_wholesale_order(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, NUMERIC, JSONB, NUMERIC, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_wholesale_order(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, NUMERIC, JSONB, NUMERIC, BOOLEAN) TO authenticated;

-- ============================================================================
-- 08. RPC tạo đơn nhập hàng (create_purchase_order) - Manager & Admin
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_purchase_order(
    p_po_code TEXT,
    p_supplier_name TEXT DEFAULT '',
    p_note TEXT DEFAULT '',
    p_update_cost_price BOOLEAN DEFAULT true,
    p_items JSONB DEFAULT '[]'::jsonb,
    p_supplier_id UUID DEFAULT NULL,
    p_extra_fees JSONB DEFAULT '[]'::jsonb,
    p_paid_amount NUMERIC(12, 2) DEFAULT NULL,
    p_auto_create_voucher BOOLEAN DEFAULT true,
    p_payment_method TEXT DEFAULT 'cash',
    p_status TEXT DEFAULT 'completed',
    p_is_confirmed BOOLEAN DEFAULT true,
    p_is_delivered BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_email TEXT;
    v_po_id UUID;
    v_imported_at TIMESTAMPTZ;
    v_supplier_id UUID := p_supplier_id;
    v_supplier_name TEXT := COALESCE(TRIM(p_supplier_name), '');
    v_item JSONB;
    v_fee JSONB;
    v_fee_label TEXT;
    v_fee_amount NUMERIC(12, 2);
    v_clean_extra_fees JSONB := '[]'::jsonb;
    v_extra_fee_total NUMERIC(12, 2) := 0;
    v_product_id UUID;
    v_raw_product_id TEXT;
    v_raw_cat_id TEXT;
    v_cat_id UUID;
    v_sku TEXT;
    v_product_name TEXT;
    v_qty NUMERIC(12, 2);
    v_conv NUMERIC(10, 2);
    v_unit_cost NUMERIC(12, 2);
    v_discount_pct NUMERIC(5, 2);
    v_discount_amt NUMERIC(12, 2);
    v_net_unit_cost NUMERIC(12, 2);
    v_selling_price NUMERIC(12, 2);
    v_has_selling_price BOOLEAN;
    v_new_vat_percent NUMERIC(5, 2);
    v_is_new_product BOOLEAN;
    v_line_total NUMERIC(12, 2);
    v_items_total NUMERIC(12, 2) := 0;
    v_total_amount NUMERIC(12, 2) := 0;
    v_paid_amount NUMERIC(12, 2) := 0;
    v_is_paid BOOLEAN := true;
    v_is_confirmed BOOLEAN := true;
    v_is_delivered BOOLEAN := true;
    v_stock_added BOOLEAN := true;
    v_status TEXT := 'completed';
    v_raw_status TEXT := LOWER(TRIM(COALESCE(p_status, 'completed')));
    v_item_count INTEGER := 0;
    v_payment_method TEXT;
    v_voucher_id UUID := NULL;
    v_voucher_code TEXT := NULL;
BEGIN
    v_role := public.current_app_role();
    IF v_role IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản lý (manager/admin) mới được phép tạo đơn nhập hàng';
    END IF;

    IF COALESCE(TRIM(p_po_code), '') = '' THEN
        RAISE EXCEPTION 'Thiếu mã đơn nhập hàng';
    END IF;

    IF v_raw_status = 'cancelled' THEN
        RAISE EXCEPTION 'Không thể tạo phiếu nhập mới ở trạng thái Đã hủy';
    END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Đơn nhập hàng phải có ít nhất 1 mặt hàng';
    END IF;

    v_payment_method := CASE
        WHEN LOWER(TRIM(COALESCE(p_payment_method, ''))) = 'transfer' THEN 'transfer'
        ELSE 'cash'
    END;

    v_is_delivered := COALESCE(p_is_delivered, v_raw_status <> 'pending');
    v_is_confirmed := COALESCE(p_is_confirmed, v_raw_status <> 'pending');
    IF v_is_delivered THEN
        v_is_confirmed := true;
    END IF;

    IF p_supplier_id IS NOT NULL THEN
        SELECT id, COALESCE(NULLIF(v_supplier_name, ''), name)
        INTO v_supplier_id, v_supplier_name
        FROM public.suppliers
        WHERE id = p_supplier_id;
    END IF;

    SELECT COALESCE(email, '') INTO v_email FROM public.user_profiles WHERE user_id = auth.uid();

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_qty := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 0);
        v_unit_cost := GREATEST(COALESCE((v_item->>'unit_cost')::NUMERIC(12, 2), 0), 0);
        v_discount_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_discount_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        IF v_discount_amt = 0 AND v_discount_pct > 0 AND v_unit_cost > 0 THEN
            v_discount_amt := ROUND((v_unit_cost * v_discount_pct) / 100, 2);
        END IF;
        IF v_discount_amt > v_unit_cost THEN
            v_discount_amt := v_unit_cost;
        END IF;
        v_net_unit_cost := GREATEST(v_unit_cost - v_discount_amt, 0);
        IF v_qty <= 0 THEN
            RAISE EXCEPTION 'Số lượng nhập phải lớn hơn 0';
        END IF;
        v_items_total := v_items_total + (v_qty * v_net_unit_cost);
        v_item_count := v_item_count + 1;
    END LOOP;

    IF jsonb_typeof(p_extra_fees) = 'array' THEN
        FOR v_fee IN SELECT * FROM jsonb_array_elements(p_extra_fees)
        LOOP
            v_fee_label := COALESCE(NULLIF(TRIM(v_fee->>'label'), ''), 'Phụ phí');
            v_fee_amount := GREATEST(COALESCE((v_fee->>'amount')::NUMERIC(12, 2), 0), 0);
            IF v_fee_amount > 0 THEN
                v_extra_fee_total := v_extra_fee_total + v_fee_amount;
                v_clean_extra_fees := v_clean_extra_fees || jsonb_build_object(
                    'label', v_fee_label,
                    'amount', v_fee_amount
                );
            END IF;
        END LOOP;
    END IF;

    v_total_amount := v_items_total + v_extra_fee_total;
    v_stock_added := v_is_delivered;

    IF NOT v_is_confirmed AND NOT v_is_delivered THEN
        v_paid_amount := 0;
        v_is_paid := false;
        v_status := 'pending';
    ELSE
        v_paid_amount := CASE
            WHEN p_paid_amount IS NULL THEN v_total_amount
            ELSE LEAST(v_total_amount, GREATEST(p_paid_amount, 0))
        END;
        v_is_paid := (v_total_amount = 0 AND v_is_delivered) OR (v_total_amount > 0 AND v_paid_amount >= v_total_amount);
        v_status := CASE
            WHEN v_is_confirmed AND v_is_delivered AND v_is_paid THEN 'completed'
            ELSE 'confirmed'
        END;
    END IF;

    IF COALESCE(p_auto_create_voucher, true) = false OR v_paid_amount <= 0 THEN
        PERFORM set_config('app.skip_po_auto_voucher_insert', '1', true);
    END IF;

    INSERT INTO public.purchase_orders (
        po_code, supplier_id, supplier_name, note,
        extra_fees, extra_fee_total, total_amount, paid_amount, is_paid,
        status, is_confirmed, is_delivered, stock_added, payment_method,
        item_count, created_by_email
    )
    VALUES (
        TRIM(p_po_code),
        v_supplier_id,
        COALESCE(v_supplier_name, ''),
        COALESCE(TRIM(p_note), ''),
        v_clean_extra_fees,
        v_extra_fee_total,
        v_total_amount,
        v_paid_amount,
        v_is_paid,
        v_status,
        v_is_confirmed,
        v_is_delivered,
        v_stock_added,
        v_payment_method,
        v_item_count,
        COALESCE(v_email, '')
    )
    RETURNING id, imported_at INTO v_po_id, v_imported_at;

    PERFORM set_config('app.skip_po_auto_voucher_insert', '0', true);

    IF v_stock_added THEN
        PERFORM set_config('app.stock_movement_type', 'purchase_in', true);
        PERFORM set_config('app.stock_ref_type', 'purchase_order', true);
        PERFORM set_config('app.stock_ref_id', v_po_id::text, true);
        PERFORM set_config('app.stock_ref_code', TRIM(p_po_code), true);
        PERFORM set_config('app.stock_note', 'Nhập kho phiếu ' || TRIM(p_po_code), true);
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_raw_product_id := NULLIF(TRIM(COALESCE(v_item->>'product_id', '')), '');
        v_sku := UPPER(TRIM(COALESCE(v_item->>'sku', '')));
        v_product_name := COALESCE(NULLIF(TRIM(v_item->>'product_name'), ''), 'Sản phẩm');
        v_is_new_product := COALESCE((v_item->>'is_new_product')::BOOLEAN, false);

        v_qty := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 1);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::NUMERIC(10, 2), 1), 0.01);
        v_unit_cost := GREATEST(COALESCE((v_item->>'unit_cost')::NUMERIC(12, 2), 0), 0);
        v_discount_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_discount_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        IF v_discount_amt = 0 AND v_discount_pct > 0 AND v_unit_cost > 0 THEN
            v_discount_amt := ROUND((v_unit_cost * v_discount_pct) / 100, 2);
        END IF;
        v_discount_amt := LEAST(v_discount_amt, v_unit_cost);
        IF v_discount_pct = 0 AND v_unit_cost > 0 AND v_discount_amt > 0 THEN
            v_discount_pct := ROUND((v_discount_amt / v_unit_cost) * 100, 2);
        END IF;
        v_net_unit_cost := GREATEST(v_unit_cost - v_discount_amt, 0);
        v_line_total := v_qty * v_net_unit_cost;

        v_has_selling_price := (v_item ? 'selling_price') AND NULLIF(TRIM(COALESCE(v_item->>'selling_price', '')), '') IS NOT NULL;
        v_selling_price := CASE
            WHEN v_has_selling_price THEN GREATEST(COALESCE((v_item->>'selling_price')::NUMERIC(12, 2), 0), 0)
            ELSE NULL
        END;

        v_new_vat_percent := CASE
            WHEN (v_item ? 'vat_percent') AND NULLIF(TRIM(COALESCE(v_item->>'vat_percent', '')), '') IS NOT NULL
                THEN LEAST(GREATEST((v_item->>'vat_percent')::NUMERIC(5, 2), 0), 100)
            ELSE NULL
        END;

        v_product_id := NULL;
        IF v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
            SELECT id INTO v_product_id FROM public.products WHERE id = v_raw_product_id::UUID;
        END IF;

        IF v_product_id IS NULL AND v_is_new_product THEN
            IF v_sku = '' THEN
                RAISE EXCEPTION 'Thiếu mã hàng (SKU) cho sản phẩm mới "%"', v_product_name;
            END IF;

            SELECT id INTO v_product_id FROM public.products WHERE UPPER(sku) = v_sku;
            IF v_product_id IS NULL THEN
                v_raw_cat_id := NULLIF(TRIM(COALESCE(v_item->>'category_id', '')), '');
                v_cat_id := NULL;
                IF v_raw_cat_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
                    SELECT id INTO v_cat_id FROM public.categories WHERE id = v_raw_cat_id::UUID;
                END IF;

                INSERT INTO public.products (
                    category_id, sku, barcode, name, brand, selling_price, cost_price,
                    stock_quantity, base_unit, unit, conversion_rate, image_urls, is_active, vat_percent
                )
                VALUES (
                    v_cat_id,
                    v_sku,
                    NULLIF(TRIM(COALESCE(v_item->>'barcode', '')), ''),
                    v_product_name,
                    NULLIF(TRIM(COALESCE(v_item->>'brand', '')), ''),
                    COALESCE(v_selling_price, 0),
                    ROUND(v_net_unit_cost / v_conv, 2),
                    0,
                    COALESCE(NULLIF(TRIM(v_item->>'base_unit'), ''), NULLIF(TRIM(v_item->>'unit_label'), ''), 'Cái'),
                    COALESCE(NULLIF(TRIM(v_item->>'unit'), ''), NULLIF(TRIM(v_item->>'unit_label'), ''), 'Cái'),
                    GREATEST(COALESCE((v_item->>'conversion_rate')::NUMERIC(10, 2), v_conv), 0.01),
                    CASE
                        WHEN jsonb_typeof(v_item->'image_urls') = 'array' AND jsonb_array_length(v_item->'image_urls') > 0 THEN
                            ARRAY(SELECT jsonb_array_elements_text(v_item->'image_urls'))
                        ELSE NULL
                    END,
                    true,
                    v_new_vat_percent
                )
                RETURNING id INTO v_product_id;
            END IF;
        END IF;

        INSERT INTO public.purchase_order_items (
            purchase_order_id, product_id, sku, product_name, unit_label,
            conversion_factor, quantity, unit_cost, discount_percent, discount_amount,
            selling_price, line_total
        )
        VALUES (
            v_po_id,
            v_product_id,
            v_sku,
            v_product_name,
            COALESCE(NULLIF(TRIM(v_item->>'unit_label'), ''), 'Cái'),
            v_conv,
            v_qty,
            v_unit_cost,
            v_discount_pct,
            v_discount_amt,
            v_selling_price,
            v_line_total
        );

        IF v_stock_added AND v_product_id IS NOT NULL THEN
            UPDATE public.products
            SET
                stock_quantity = stock_quantity + (v_qty * v_conv),
                cost_price = CASE
                    WHEN p_update_cost_price AND v_net_unit_cost >= 0 AND v_unit_cost >= 0
                    THEN ROUND(v_net_unit_cost / v_conv, 2)
                    ELSE cost_price
                END,
                selling_price = CASE
                    WHEN v_selling_price IS NOT NULL
                    THEN v_selling_price
                    ELSE selling_price
                END
            WHERE id = v_product_id;
        END IF;
    END LOOP;

    SELECT id, voucher_code
    INTO v_voucher_id, v_voucher_code
    FROM public.cash_vouchers
    WHERE purchase_order_id = v_po_id
      AND voucher_type = 'payment'
      AND COALESCE(is_auto_generated, false) = true
    LIMIT 1;

    RETURN jsonb_build_object(
        'id', v_po_id,
        'po_code', TRIM(p_po_code),
        'supplier_id', v_supplier_id,
        'imported_at', v_imported_at,
        'extra_fee_total', v_extra_fee_total,
        'total_amount', v_total_amount,
        'paid_amount', v_paid_amount,
        'is_paid', v_is_paid,
        'status', v_status,
        'is_confirmed', v_is_confirmed,
        'is_delivered', v_is_delivered,
        'stock_added', v_stock_added,
        'item_count', v_item_count,
        'voucher_id', v_voucher_id,
        'voucher_code', v_voucher_code
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC, BOOLEAN, TEXT, TEXT, BOOLEAN, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC, BOOLEAN, TEXT, TEXT, BOOLEAN, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_purchase_order_status(
    p_po_id UUID,
    p_is_confirmed BOOLEAN DEFAULT NULL,
    p_is_delivered BOOLEAN DEFAULT NULL,
    p_is_paid BOOLEAN DEFAULT NULL,
    p_payment_method TEXT DEFAULT NULL,
    p_status TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_po public.purchase_orders%ROWTYPE;
    v_updated public.purchase_orders%ROWTYPE;
    v_next_confirmed BOOLEAN;
    v_next_delivered BOOLEAN;
    v_next_paid BOOLEAN;
    v_next_paid_amount NUMERIC(12, 2);
    v_next_payment_method TEXT;
    v_next_status TEXT;
    v_target_stock_added BOOLEAN;
    v_prod RECORD;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản lý (manager/admin) mới được phép cập nhật trạng thái đơn nhập hàng';
    END IF;

    SELECT * INTO v_po FROM public.purchase_orders WHERE id = p_po_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Không tìm thấy phiếu nhập hàng cần cập nhật';
    END IF;

    v_next_payment_method := CASE
        WHEN p_payment_method IS NOT NULL AND LOWER(TRIM(p_payment_method)) = 'transfer' THEN 'transfer'
        WHEN p_payment_method IS NOT NULL AND LOWER(TRIM(p_payment_method)) IN ('cash', 'cod') THEN 'cash'
        ELSE COALESCE(NULLIF(TRIM(v_po.payment_method), ''), 'cash')
    END;

    IF LOWER(TRIM(COALESCE(p_status, ''))) = 'cancelled' THEN
        v_next_status := 'cancelled';
        v_next_confirmed := COALESCE(p_is_confirmed, v_po.is_confirmed);
        v_next_delivered := COALESCE(p_is_delivered, v_po.is_delivered);
        v_next_paid := false;
        v_next_paid_amount := 0;
        v_target_stock_added := false;
    ELSE
        v_next_delivered := COALESCE(p_is_delivered, v_po.is_delivered, false);
        v_next_confirmed := COALESCE(
            p_is_confirmed,
            CASE WHEN v_next_delivered THEN true ELSE COALESCE(v_po.is_confirmed, false) END
        );
        IF v_next_delivered THEN
            v_next_confirmed := true;
        END IF;

        v_next_paid := COALESCE(p_is_paid, v_po.is_paid, false);
        IF p_is_paid = false THEN
            v_next_paid_amount := 0;
        ELSIF p_is_paid = true THEN
            v_next_paid_amount := GREATEST(COALESCE(v_po.total_amount, 0), 0);
            v_next_confirmed := true;
        ELSIF NOT v_next_confirmed AND NOT v_next_delivered THEN
            v_next_paid := false;
            v_next_paid_amount := 0;
        ELSE
            v_next_paid_amount := COALESCE(v_po.paid_amount, 0);
        END IF;

        v_target_stock_added := v_next_delivered;
        IF v_next_confirmed AND v_next_delivered AND v_next_paid THEN
            v_next_status := 'completed';
        ELSIF v_next_confirmed OR v_next_delivered OR v_next_paid OR v_next_paid_amount > 0 THEN
            v_next_status := 'confirmed';
        ELSE
            v_next_status := 'pending';
        END IF;
    END IF;

    IF COALESCE(v_po.stock_added, false) = false AND v_target_stock_added = true THEN
        PERFORM set_config('app.stock_movement_type', 'purchase_in', true);
        PERFORM set_config('app.stock_ref_type', 'purchase_order', true);
        PERFORM set_config('app.stock_ref_id', v_po.id::text, true);
        PERFORM set_config('app.stock_ref_code', COALESCE(v_po.po_code, ''), true);
        PERFORM set_config('app.stock_note', 'Nhập kho khi nhận hàng phiếu ' || COALESCE(v_po.po_code, ''), true);

        FOR v_prod IN
            SELECT
                COALESCE(poi.product_id, p.id) AS resolved_product_id,
                SUM(GREATEST(COALESCE(poi.quantity, 0), 0) * GREATEST(COALESCE(poi.conversion_factor, 1), 0.01)) AS qty_base
            FROM public.purchase_order_items poi
            LEFT JOIN public.products p
                ON poi.product_id IS NULL
               AND NULLIF(TRIM(poi.sku), '') IS NOT NULL
               AND UPPER(p.sku) = UPPER(TRIM(poi.sku))
            WHERE poi.purchase_order_id = v_po.id
              AND COALESCE(poi.product_id, p.id) IS NOT NULL
            GROUP BY COALESCE(poi.product_id, p.id)
        LOOP
            IF COALESCE(v_prod.qty_base, 0) > 0 THEN
                UPDATE public.products
                SET stock_quantity = stock_quantity + v_prod.qty_base
                WHERE id = v_prod.resolved_product_id;
            END IF;
        END LOOP;
    ELSIF COALESCE(v_po.stock_added, false) = true AND v_target_stock_added = false THEN
        PERFORM set_config('app.stock_movement_type', 'order_edit_adjust', true);
        PERFORM set_config('app.stock_ref_type', 'purchase_order', true);
        PERFORM set_config('app.stock_ref_id', v_po.id::text, true);
        PERFORM set_config('app.stock_ref_code', COALESCE(v_po.po_code, ''), true);
        PERFORM set_config('app.stock_note', 'Hoàn tác tồn kho do chuyển phiếu ' || COALESCE(v_po.po_code, '') || ' sang chưa giao/hủy', true);

        FOR v_prod IN
            SELECT
                COALESCE(poi.product_id, p.id) AS resolved_product_id,
                SUM(GREATEST(COALESCE(poi.quantity, 0), 0) * GREATEST(COALESCE(poi.conversion_factor, 1), 0.01)) AS qty_base
            FROM public.purchase_order_items poi
            LEFT JOIN public.products p
                ON poi.product_id IS NULL
               AND NULLIF(TRIM(poi.sku), '') IS NOT NULL
               AND UPPER(p.sku) = UPPER(TRIM(poi.sku))
            WHERE poi.purchase_order_id = v_po.id
              AND COALESCE(poi.product_id, p.id) IS NOT NULL
            GROUP BY COALESCE(poi.product_id, p.id)
        LOOP
            IF COALESCE(v_prod.qty_base, 0) > 0 THEN
                UPDATE public.products
                SET stock_quantity = stock_quantity - v_prod.qty_base
                WHERE id = v_prod.resolved_product_id;
            END IF;
        END LOOP;
    END IF;

    UPDATE public.purchase_orders
    SET
        status = v_next_status,
        is_confirmed = v_next_confirmed,
        is_delivered = v_next_delivered,
        stock_added = v_target_stock_added,
        is_paid = v_next_paid,
        paid_amount = v_next_paid_amount,
        payment_method = v_next_payment_method
    WHERE id = v_po.id
    RETURNING * INTO v_updated;

    RETURN jsonb_build_object(
        'id', v_updated.id,
        'po_code', v_updated.po_code,
        'status', v_updated.status,
        'is_confirmed', v_updated.is_confirmed,
        'is_delivered', v_updated.is_delivered,
        'stock_added', v_updated.stock_added,
        'is_paid', v_updated.is_paid,
        'paid_amount', v_updated.paid_amount,
        'payment_method', v_updated.payment_method
    );
END;
$$;

REVOKE ALL ON FUNCTION public.update_purchase_order_status(UUID, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_purchase_order_status(UUID, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_purchase_order(
    p_po_id UUID,
    p_po_code TEXT,
    p_supplier_name TEXT DEFAULT '',
    p_note TEXT DEFAULT '',
    p_update_cost_price BOOLEAN DEFAULT true,
    p_items JSONB DEFAULT '[]'::jsonb,
    p_supplier_id UUID DEFAULT NULL,
    p_extra_fees JSONB DEFAULT '[]'::jsonb,
    p_paid_amount NUMERIC(12, 2) DEFAULT NULL,
    p_auto_create_voucher BOOLEAN DEFAULT true,
    p_payment_method TEXT DEFAULT 'cash'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_po public.purchase_orders%ROWTYPE;
    v_updated public.purchase_orders%ROWTYPE;
    v_clean_po_code TEXT := TRIM(COALESCE(p_po_code, ''));
    v_supplier_id UUID := p_supplier_id;
    v_supplier_name TEXT := COALESCE(TRIM(p_supplier_name), '');
    v_item JSONB;
    v_fee JSONB;
    v_fee_label TEXT;
    v_fee_amount NUMERIC(12, 2);
    v_clean_extra_fees JSONB := '[]'::jsonb;
    v_extra_fee_total NUMERIC(12, 2) := 0;
    v_product_id UUID;
    v_raw_product_id TEXT;
    v_raw_cat_id TEXT;
    v_cat_id UUID;
    v_sku TEXT;
    v_product_name TEXT;
    v_qty NUMERIC(12, 2);
    v_conv NUMERIC(10, 2);
    v_unit_cost NUMERIC(12, 2);
    v_discount_pct NUMERIC(5, 2);
    v_discount_amt NUMERIC(12, 2);
    v_net_unit_cost NUMERIC(12, 2);
    v_selling_price NUMERIC(12, 2);
    v_has_selling_price BOOLEAN;
    v_new_vat_percent NUMERIC(5, 2);
    v_is_new_product BOOLEAN;
    v_line_total NUMERIC(12, 2);
    v_items_total NUMERIC(12, 2) := 0;
    v_total_amount NUMERIC(12, 2) := 0;
    v_paid_amount NUMERIC(12, 2) := 0;
    v_is_paid BOOLEAN := true;
    v_is_confirmed BOOLEAN := true;
    v_is_delivered BOOLEAN := true;
    v_stock_added BOOLEAN := true;
    v_status TEXT := 'completed';
    v_item_count INTEGER := 0;
    v_payment_method TEXT;
    v_old_items_json JSONB := '[]'::jsonb;
    v_diff RECORD;
    v_voucher_id UUID := NULL;
    v_voucher_code TEXT := NULL;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản lý (manager/admin) mới được phép sửa đơn nhập hàng';
    END IF;

    SELECT *
    INTO v_po
    FROM public.purchase_orders
    WHERE id = p_po_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Không tìm thấy phiếu nhập hàng cần sửa';
    END IF;

    IF COALESCE(v_po.status, 'completed') = 'cancelled' THEN
        RAISE EXCEPTION 'Không thể sửa phiếu nhập hàng đã hủy';
    END IF;

    IF v_clean_po_code = '' THEN
        RAISE EXCEPTION 'Thiếu mã đơn nhập hàng';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.purchase_orders
        WHERE po_code = v_clean_po_code
          AND id <> v_po.id
    ) THEN
        RAISE EXCEPTION 'Mã đơn nhập "%" đã tồn tại ở phiếu khác', v_clean_po_code;
    END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Đơn nhập hàng phải có ít nhất 1 mặt hàng';
    END IF;

    v_payment_method := CASE
        WHEN LOWER(TRIM(COALESCE(p_payment_method, ''))) = 'transfer' THEN 'transfer'
        ELSE 'cash'
    END;

    IF p_supplier_id IS NOT NULL THEN
        SELECT id, COALESCE(NULLIF(v_supplier_name, ''), name)
        INTO v_supplier_id, v_supplier_name
        FROM public.suppliers
        WHERE id = p_supplier_id;
    ELSE
        v_supplier_id := NULL;
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_qty := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 0);
        v_unit_cost := GREATEST(COALESCE((v_item->>'unit_cost')::NUMERIC(12, 2), 0), 0);
        v_discount_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_discount_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        IF v_discount_amt = 0 AND v_discount_pct > 0 AND v_unit_cost > 0 THEN
            v_discount_amt := ROUND((v_unit_cost * v_discount_pct) / 100, 2);
        END IF;
        IF v_discount_amt > v_unit_cost THEN
            v_discount_amt := v_unit_cost;
        END IF;
        v_net_unit_cost := GREATEST(v_unit_cost - v_discount_amt, 0);
        IF v_qty <= 0 THEN
            RAISE EXCEPTION 'Số lượng nhập phải lớn hơn 0';
        END IF;
        v_items_total := v_items_total + (v_qty * v_net_unit_cost);
        v_item_count := v_item_count + 1;
    END LOOP;

    IF jsonb_typeof(p_extra_fees) = 'array' THEN
        FOR v_fee IN SELECT * FROM jsonb_array_elements(p_extra_fees)
        LOOP
            v_fee_label := COALESCE(NULLIF(TRIM(v_fee->>'label'), ''), 'Phụ phí');
            v_fee_amount := GREATEST(COALESCE((v_fee->>'amount')::NUMERIC(12, 2), 0), 0);
            IF v_fee_amount > 0 THEN
                v_extra_fee_total := v_extra_fee_total + v_fee_amount;
                v_clean_extra_fees := v_clean_extra_fees || jsonb_build_object(
                    'label', v_fee_label,
                    'amount', v_fee_amount
                );
            END IF;
        END LOOP;
    END IF;

    v_total_amount := v_items_total + v_extra_fee_total;
    v_is_delivered := COALESCE(v_po.is_delivered, true);
    v_stock_added := COALESCE(v_po.stock_added, v_is_delivered);
    v_is_confirmed := COALESCE(v_po.is_confirmed, true);

    IF NOT v_is_confirmed AND NOT v_is_delivered AND COALESCE(p_paid_amount, 0) <= 0 THEN
        v_paid_amount := 0;
        v_is_paid := false;
        v_status := 'pending';
    ELSE
        v_is_confirmed := true;
        v_paid_amount := CASE
            WHEN p_paid_amount IS NULL THEN v_total_amount
            ELSE LEAST(v_total_amount, GREATEST(p_paid_amount, 0))
        END;
        v_is_paid := (v_total_amount = 0 AND v_is_delivered) OR (v_total_amount > 0 AND v_paid_amount >= v_total_amount);
        v_status := CASE
            WHEN v_is_confirmed AND v_is_delivered AND v_is_paid THEN 'completed'
            ELSE 'confirmed'
        END;
    END IF;

    IF v_stock_added THEN
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'product_id', t.resolved_product_id,
                    'qty', t.qty_base
                )
            ),
            '[]'::jsonb
        )
        INTO v_old_items_json
        FROM (
            SELECT
                COALESCE(poi.product_id, p.id) AS resolved_product_id,
                SUM(
                    GREATEST(COALESCE(poi.quantity, 0), 0)
                    * GREATEST(COALESCE(poi.conversion_factor, 1), 0.01)
                ) AS qty_base
            FROM public.purchase_order_items poi
            LEFT JOIN public.products p
                ON poi.product_id IS NULL
               AND NULLIF(TRIM(poi.sku), '') IS NOT NULL
               AND UPPER(p.sku) = UPPER(TRIM(poi.sku))
            WHERE poi.purchase_order_id = v_po.id
              AND COALESCE(poi.product_id, p.id) IS NOT NULL
            GROUP BY COALESCE(poi.product_id, p.id)
        ) t;
    END IF;

    DELETE FROM public.purchase_order_items
    WHERE purchase_order_id = v_po.id;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_raw_product_id := NULLIF(TRIM(COALESCE(v_item->>'product_id', '')), '');
        v_sku := UPPER(TRIM(COALESCE(v_item->>'sku', '')));
        v_product_name := COALESCE(NULLIF(TRIM(v_item->>'product_name'), ''), 'Sản phẩm');
        v_is_new_product := COALESCE((v_item->>'is_new_product')::BOOLEAN, false);

        v_qty := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 1);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::NUMERIC(10, 2), 1), 0.01);
        v_unit_cost := GREATEST(COALESCE((v_item->>'unit_cost')::NUMERIC(12, 2), 0), 0);
        v_discount_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_discount_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        IF v_discount_amt = 0 AND v_discount_pct > 0 AND v_unit_cost > 0 THEN
            v_discount_amt := ROUND((v_unit_cost * v_discount_pct) / 100, 2);
        END IF;
        v_discount_amt := LEAST(v_discount_amt, v_unit_cost);
        IF v_discount_pct = 0 AND v_unit_cost > 0 AND v_discount_amt > 0 THEN
            v_discount_pct := ROUND((v_discount_amt / v_unit_cost) * 100, 2);
        END IF;
        v_net_unit_cost := GREATEST(v_unit_cost - v_discount_amt, 0);
        v_line_total := v_qty * v_net_unit_cost;

        v_has_selling_price := (v_item ? 'selling_price') AND NULLIF(TRIM(COALESCE(v_item->>'selling_price', '')), '') IS NOT NULL;
        v_selling_price := CASE
            WHEN v_has_selling_price THEN GREATEST(COALESCE((v_item->>'selling_price')::NUMERIC(12, 2), 0), 0)
            ELSE NULL
        END;

        v_new_vat_percent := CASE
            WHEN (v_item ? 'vat_percent') AND NULLIF(TRIM(COALESCE(v_item->>'vat_percent', '')), '') IS NOT NULL
                THEN LEAST(GREATEST((v_item->>'vat_percent')::NUMERIC(5, 2), 0), 100)
            ELSE NULL
        END;

        v_product_id := NULL;
        IF v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
            SELECT id INTO v_product_id FROM public.products WHERE id = v_raw_product_id::UUID;
        END IF;

        IF v_product_id IS NULL AND v_is_new_product THEN
            IF v_sku = '' THEN
                RAISE EXCEPTION 'Thiếu mã hàng (SKU) cho sản phẩm mới "%"', v_product_name;
            END IF;

            SELECT id INTO v_product_id FROM public.products WHERE UPPER(sku) = v_sku;
            IF v_product_id IS NULL THEN
                v_raw_cat_id := NULLIF(TRIM(COALESCE(v_item->>'category_id', '')), '');
                v_cat_id := NULL;
                IF v_raw_cat_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
                    SELECT id INTO v_cat_id FROM public.categories WHERE id = v_raw_cat_id::UUID;
                END IF;

                INSERT INTO public.products (
                    category_id, sku, barcode, name, brand, selling_price, cost_price,
                    stock_quantity, base_unit, unit, conversion_rate, image_urls, is_active, vat_percent
                )
                VALUES (
                    v_cat_id,
                    v_sku,
                    NULLIF(TRIM(COALESCE(v_item->>'barcode', '')), ''),
                    v_product_name,
                    NULLIF(TRIM(COALESCE(v_item->>'brand', '')), ''),
                    COALESCE(v_selling_price, 0),
                    ROUND(v_net_unit_cost / v_conv, 2),
                    0,
                    COALESCE(NULLIF(TRIM(v_item->>'base_unit'), ''), NULLIF(TRIM(v_item->>'unit_label'), ''), 'Cái'),
                    COALESCE(NULLIF(TRIM(v_item->>'unit'), ''), NULLIF(TRIM(v_item->>'unit_label'), ''), 'Cái'),
                    GREATEST(COALESCE((v_item->>'conversion_rate')::NUMERIC(10, 2), v_conv), 0.01),
                    CASE
                        WHEN jsonb_typeof(v_item->'image_urls') = 'array' AND jsonb_array_length(v_item->'image_urls') > 0 THEN
                            ARRAY(SELECT jsonb_array_elements_text(v_item->'image_urls'))
                        ELSE NULL
                    END,
                    true,
                    v_new_vat_percent
                )
                RETURNING id INTO v_product_id;
            END IF;
        END IF;

        INSERT INTO public.purchase_order_items (
            purchase_order_id, product_id, sku, product_name, unit_label,
            conversion_factor, quantity, unit_cost, discount_percent, discount_amount,
            selling_price, line_total
        )
        VALUES (
            v_po.id,
            v_product_id,
            v_sku,
            v_product_name,
            COALESCE(NULLIF(TRIM(v_item->>'unit_label'), ''), 'Cái'),
            v_conv,
            v_qty,
            v_unit_cost,
            v_discount_pct,
            v_discount_amt,
            v_selling_price,
            v_line_total
        );

        IF v_stock_added AND v_product_id IS NOT NULL THEN
            UPDATE public.products
            SET
                cost_price = CASE
                    WHEN p_update_cost_price AND v_net_unit_cost >= 0 AND v_unit_cost >= 0
                    THEN ROUND(v_net_unit_cost / v_conv, 2)
                    ELSE cost_price
                END,
                selling_price = CASE
                    WHEN v_selling_price IS NOT NULL
                    THEN v_selling_price
                    ELSE selling_price
                END
            WHERE id = v_product_id;
        END IF;
    END LOOP;

    IF v_stock_added THEN
        FOR v_diff IN
            WITH old_q AS (
                SELECT (elem->>'product_id')::UUID AS product_id,
                       SUM((elem->>'qty')::NUMERIC(12, 2)) AS old_qty
                FROM jsonb_array_elements(v_old_items_json) elem
                GROUP BY (elem->>'product_id')::UUID
            ),
            new_q AS (
                SELECT COALESCE(poi.product_id, p.id) AS product_id,
                       SUM(
                           GREATEST(COALESCE(poi.quantity, 0), 0)
                           * GREATEST(COALESCE(poi.conversion_factor, 1), 0.01)
                       ) AS new_qty
                FROM public.purchase_order_items poi
                LEFT JOIN public.products p
                    ON poi.product_id IS NULL
                   AND NULLIF(TRIM(poi.sku), '') IS NOT NULL
                   AND UPPER(p.sku) = UPPER(TRIM(poi.sku))
                WHERE poi.purchase_order_id = v_po.id
                  AND COALESCE(poi.product_id, p.id) IS NOT NULL
                GROUP BY COALESCE(poi.product_id, p.id)
            )
            SELECT
                COALESCE(n.product_id, o.product_id) AS product_id,
                COALESCE(o.old_qty, 0) AS old_qty,
                COALESCE(n.new_qty, 0) AS new_qty,
                COALESCE(n.new_qty, 0) - COALESCE(o.old_qty, 0) AS delta_qty
            FROM old_q o
            FULL OUTER JOIN new_q n ON n.product_id = o.product_id
            WHERE COALESCE(n.new_qty, 0) <> COALESCE(o.old_qty, 0)
        LOOP
            IF v_diff.old_qty = 0 AND v_diff.delta_qty > 0 THEN
                PERFORM set_config('app.stock_movement_type', 'purchase_in', true);
                PERFORM set_config('app.stock_note', 'Bổ sung nhập kho khi sửa phiếu ' || v_clean_po_code, true);
            ELSE
                PERFORM set_config('app.stock_movement_type', 'order_edit_adjust', true);
                PERFORM set_config('app.stock_note', 'Điều chỉnh tồn kho khi sửa phiếu nhập ' || v_clean_po_code, true);
            END IF;
            PERFORM set_config('app.stock_ref_type', 'purchase_order', true);
            PERFORM set_config('app.stock_ref_id', v_po.id::text, true);
            PERFORM set_config('app.stock_ref_code', v_clean_po_code, true);

            UPDATE public.products
            SET stock_quantity = stock_quantity + v_diff.delta_qty
            WHERE id = v_diff.product_id;
        END LOOP;
    END IF;

    IF COALESCE(p_auto_create_voucher, true) = false THEN
        DELETE FROM public.cash_vouchers
        WHERE purchase_order_id = v_po.id
          AND voucher_type = 'payment'
          AND COALESCE(is_auto_generated, false) = true;
        PERFORM set_config('app.skip_po_voucher_sync', '1', true);
    END IF;

    PERFORM set_config('app.po_edit_preserve_paid', '1', true);

    UPDATE public.purchase_orders
    SET
        po_code = v_clean_po_code,
        supplier_id = v_supplier_id,
        supplier_name = v_supplier_name,
        note = COALESCE(TRIM(p_note), ''),
        extra_fees = v_clean_extra_fees,
        extra_fee_total = v_extra_fee_total,
        total_amount = v_total_amount,
        paid_amount = v_paid_amount,
        is_paid = v_is_paid,
        status = v_status,
        is_confirmed = v_is_confirmed,
        is_delivered = v_is_delivered,
        stock_added = v_stock_added,
        payment_method = v_payment_method,
        item_count = v_item_count
    WHERE id = v_po.id
    RETURNING * INTO v_updated;

    PERFORM set_config('app.po_edit_preserve_paid', '0', true);
    PERFORM set_config('app.skip_po_voucher_sync', '0', true);

    SELECT id, voucher_code
    INTO v_voucher_id, v_voucher_code
    FROM public.cash_vouchers
    WHERE purchase_order_id = v_po.id
      AND voucher_type = 'payment'
      AND COALESCE(is_auto_generated, false) = true
    LIMIT 1;

    RETURN jsonb_build_object(
        'id', v_updated.id,
        'po_code', v_updated.po_code,
        'supplier_id', v_updated.supplier_id,
        'imported_at', v_updated.imported_at,
        'extra_fee_total', v_updated.extra_fee_total,
        'total_amount', v_updated.total_amount,
        'paid_amount', v_updated.paid_amount,
        'is_paid', v_updated.is_paid,
        'status', v_updated.status,
        'is_confirmed', v_updated.is_confirmed,
        'is_delivered', v_updated.is_delivered,
        'stock_added', v_updated.stock_added,
        'item_count', v_updated.item_count,
        'voucher_id', v_voucher_id,
        'voucher_code', v_voucher_code
    );
END;
$$;

REVOKE ALL ON FUNCTION public.update_purchase_order(UUID, TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_purchase_order(UUID, TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC, BOOLEAN, TEXT) TO authenticated;

-- ============================================================================
-- 08b. RPC quản lý Khách hàng (xóa chuyển khách lẻ, gộp) & Phiếu Thu/Chi
-- ============================================================================
CREATE OR REPLACE FUNCTION public.delete_customers_to_guest(
    p_customer_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_unlinked_orders INTEGER := 0;
    v_deleted_count INTEGER := 0;
BEGIN
    v_role := public.current_app_role();
    IF v_role IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ quản lý (manager/admin) mới được phép xóa khách hàng';
    END IF;

    IF p_customer_ids IS NULL OR COALESCE(array_length(p_customer_ids, 1), 0) = 0 THEN
        RETURN jsonb_build_object('deleted_count', 0, 'unlinked_orders', 0);
    END IF;

    UPDATE public.orders
    SET customer_id = NULL
    WHERE customer_id = ANY(p_customer_ids);
    GET DIAGNOSTICS v_unlinked_orders = ROW_COUNT;

    UPDATE public.cash_vouchers
    SET customer_id = NULL
    WHERE customer_id = ANY(p_customer_ids);

    DELETE FROM public.customers
    WHERE id = ANY(p_customer_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'deleted_count', v_deleted_count,
        'unlinked_orders', v_unlinked_orders
    );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_customers_to_guest(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_customers_to_guest(UUID[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.merge_customers(
    p_primary_id UUID,
    p_duplicate_ids UUID[],
    p_merged JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_dup_ids UUID[];
    v_primary public.customers%ROWTYPE;
    v_moved_orders INTEGER := 0;
    v_moved_vouchers INTEGER := 0;
    v_total_orders INTEGER := 0;
    v_total_spent NUMERIC(12, 2) := 0;
    v_last_order_at TIMESTAMPTZ;
    v_next_phone TEXT;
BEGIN
    v_role := public.current_app_role();
    IF v_role IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ nhân viên, quản lý hoặc quản trị viên mới được phép gộp khách hàng';
    END IF;

    IF p_primary_id IS NULL THEN
        RAISE EXCEPTION 'Thiếu ID khách hàng chính';
    END IF;

    SELECT * INTO v_primary FROM public.customers WHERE id = p_primary_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Không tìm thấy khách hàng chính để gộp';
    END IF;

    SELECT ARRAY_AGG(DISTINCT x)
    INTO v_dup_ids
    FROM UNNEST(COALESCE(p_duplicate_ids, ARRAY[]::UUID[])) AS x
    WHERE x IS NOT NULL AND x <> p_primary_id;

    IF v_dup_ids IS NULL OR COALESCE(array_length(v_dup_ids, 1), 0) = 0 THEN
        RAISE EXCEPTION 'Cần chọn ít nhất 2 khách hàng để thực hiện gộp';
    END IF;

    UPDATE public.orders
    SET customer_id = p_primary_id
    WHERE customer_id = ANY(v_dup_ids);
    GET DIAGNOSTICS v_moved_orders = ROW_COUNT;

    UPDATE public.cash_vouchers
    SET customer_id = p_primary_id
    WHERE customer_id = ANY(v_dup_ids);
    GET DIAGNOSTICS v_moved_vouchers = ROW_COUNT;

    DELETE FROM public.customers
    WHERE id = ANY(v_dup_ids);

    SELECT
        COUNT(*)::INTEGER,
        COALESCE(SUM(total_amount), 0),
        MAX(created_at)
    INTO v_total_orders, v_total_spent, v_last_order_at
    FROM public.orders
    WHERE customer_id = p_primary_id
      AND COALESCE(status, 'pending') <> 'cancelled';

    v_next_phone := public.normalize_customer_phone(
        COALESCE(NULLIF(TRIM(COALESCE(p_merged->>'phone', '')), ''), v_primary.phone)
    );

    UPDATE public.customers
    SET
        phone = v_next_phone,
        full_name = CASE
            WHEN p_merged ? 'full_name' THEN COALESCE(TRIM(p_merged->>'full_name'), '')
            ELSE full_name
        END,
        default_address = CASE
            WHEN p_merged ? 'default_address' THEN COALESCE(TRIM(p_merged->>'default_address'), '')
            ELSE default_address
        END,
        area = CASE
            WHEN p_merged ? 'area' THEN NULLIF(TRIM(COALESCE(p_merged->>'area', '')), '')
            ELSE area
        END,
        customer_group = CASE
            WHEN p_merged ? 'customer_group' THEN COALESCE(NULLIF(TRIM(COALESCE(p_merged->>'customer_group', '')), ''), 'Khách lẻ')
            ELSE customer_group
        END,
        tax_code = CASE
            WHEN p_merged ? 'tax_code' THEN NULLIF(TRIM(COALESCE(p_merged->>'tax_code', '')), '')
            ELSE tax_code
        END,
        bank_account = CASE
            WHEN p_merged ? 'bank_account' THEN NULLIF(TRIM(COALESCE(p_merged->>'bank_account', '')), '')
            ELSE bank_account
        END,
        bank_name = CASE
            WHEN p_merged ? 'bank_name' THEN NULLIF(TRIM(COALESCE(p_merged->>'bank_name', '')), '')
            ELSE bank_name
        END,
        email = CASE
            WHEN p_merged ? 'email' THEN NULLIF(TRIM(COALESCE(p_merged->>'email', '')), '')
            ELSE email
        END,
        notes = CASE
            WHEN p_merged ? 'notes' THEN COALESCE(TRIM(p_merged->>'notes'), '')
            ELSE notes
        END,
        total_orders = COALESCE(v_total_orders, 0),
        total_spent = COALESCE(v_total_spent, 0),
        last_order_at = COALESCE(v_last_order_at, last_order_at)
    WHERE id = p_primary_id;

    RETURN jsonb_build_object(
        'primary_id', p_primary_id,
        'merged_duplicates', array_length(v_dup_ids, 1),
        'moved_orders', v_moved_orders,
        'moved_vouchers', v_moved_vouchers,
        'total_orders', COALESCE(v_total_orders, 0),
        'total_spent', COALESCE(v_total_spent, 0)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.merge_customers(UUID, UUID[], JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.merge_customers(UUID, UUID[], JSONB) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_cash_voucher(
    p_voucher_code TEXT,
    p_voucher_type TEXT,
    p_category TEXT,
    p_amount NUMERIC(12, 2),
    p_payment_method TEXT DEFAULT 'cash',
    p_customer_id UUID DEFAULT NULL,
    p_supplier_id UUID DEFAULT NULL,
    p_order_id UUID DEFAULT NULL,
    p_purchase_order_id UUID DEFAULT NULL,
    p_related_code TEXT DEFAULT '',
    p_counterparty_name TEXT DEFAULT '',
    p_note TEXT DEFAULT '',
    p_voucher_date TIMESTAMPTZ DEFAULT NOW()
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_email TEXT;
    v_voucher_id UUID;
    v_remaining NUMERIC(12, 2);
    v_due NUMERIC(12, 2);
    v_apply NUMERIC(12, 2);
    v_next_paid NUMERIC(12, 2);
    v_ord RECORD;
    v_po RECORD;
    v_resolved_related_code TEXT := COALESCE(TRIM(p_related_code), '');
    v_resolved_counterparty TEXT := COALESCE(TRIM(p_counterparty_name), '');
    v_resolved_customer_id UUID := p_customer_id;
    v_resolved_supplier_id UUID := p_supplier_id;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
        RAISE EXCEPTION 'Bạn không có quyền lập phiếu thu chi';
    END IF;

    IF p_voucher_type NOT IN ('receipt', 'payment') THEN
        RAISE EXCEPTION 'Loại phiếu thu/chi không hợp lệ';
    END IF;

    IF v_role = 'staff' AND p_category NOT IN ('customer_debt', 'sales_income', 'customer_refund') THEN
        RAISE EXCEPTION 'Nhân viên chỉ được phép lập phiếu liên quan thu tiền/hoàn tiền khách hàng';
    END IF;

    IF COALESCE(p_amount, 0) <= 0 THEN
        RAISE EXCEPTION 'Số tiền phiếu thu/chi phải lớn hơn 0';
    END IF;

    IF COALESCE(TRIM(p_voucher_code), '') = '' THEN
        RAISE EXCEPTION 'Thiếu mã phiếu thu/chi';
    END IF;

    v_email := COALESCE(NULLIF(TRIM(public.current_app_user_email()), ''), '');

    IF p_order_id IS NOT NULL THEN
        SELECT id, order_code, customer_id, customer_name, status, is_confirmed, is_delivered, is_paid, created_at
        INTO v_ord
        FROM public.orders
        WHERE id = p_order_id;
        IF FOUND THEN
            IF v_role = 'staff' AND p_category = 'customer_refund' THEN
                IF COALESCE(v_ord.status, 'pending') = 'cancelled' THEN
                    RAISE EXCEPTION 'Nhân viên không có quyền lập phiếu hoàn tiền cho đơn đã hủy';
                END IF;
                IF (
                    (COALESCE(v_ord.is_confirmed, false)
                     AND COALESCE(v_ord.is_delivered, false)
                     AND COALESCE(v_ord.is_paid, false))
                    OR COALESCE(v_ord.status, 'pending') = 'completed'
                ) THEN
                    RAISE EXCEPTION 'Nhân viên không có quyền lập phiếu hoàn tiền cho đơn đã hoàn tất';
                END IF;
                IF v_ord.created_at < NOW() - INTERVAL '24 hours' THEN
                    RAISE EXCEPTION 'Nhân viên không có quyền lập phiếu hoàn tiền cho đơn đã quá 24 giờ';
                END IF;
            END IF;
            v_resolved_related_code := COALESCE(NULLIF(v_resolved_related_code, ''), v_ord.order_code);
            v_resolved_customer_id := COALESCE(v_resolved_customer_id, v_ord.customer_id);
            v_resolved_counterparty := COALESCE(NULLIF(v_resolved_counterparty, ''), NULLIF(v_ord.customer_name, ''));
        END IF;
    END IF;

    IF p_purchase_order_id IS NOT NULL THEN
        SELECT id, po_code, supplier_id, supplier_name
        INTO v_po
        FROM public.purchase_orders
        WHERE id = p_purchase_order_id;
        IF FOUND THEN
            v_resolved_related_code := COALESCE(NULLIF(v_resolved_related_code, ''), v_po.po_code);
            v_resolved_supplier_id := COALESCE(v_resolved_supplier_id, v_po.supplier_id);
            v_resolved_counterparty := COALESCE(NULLIF(v_resolved_counterparty, ''), NULLIF(v_po.supplier_name, ''));
        END IF;
    END IF;

    IF v_resolved_customer_id IS NOT NULL AND v_resolved_counterparty = '' THEN
        SELECT COALESCE(NULLIF(full_name, ''), phone)
        INTO v_resolved_counterparty
        FROM public.customers
        WHERE id = v_resolved_customer_id;
    END IF;

    IF v_resolved_supplier_id IS NOT NULL AND v_resolved_counterparty = '' THEN
        SELECT name INTO v_resolved_counterparty
        FROM public.suppliers
        WHERE id = v_resolved_supplier_id;
    END IF;

    INSERT INTO public.cash_vouchers (
        voucher_code, voucher_type, category, amount, payment_method,
        customer_id, supplier_id, order_id, purchase_order_id,
        related_code, counterparty_name, note, voucher_date, created_by_email, is_auto_generated
    )
    VALUES (
        TRIM(p_voucher_code),
        p_voucher_type,
        p_category,
        p_amount,
        COALESCE(NULLIF(TRIM(p_payment_method), ''), 'cash'),
        v_resolved_customer_id,
        v_resolved_supplier_id,
        p_order_id,
        p_purchase_order_id,
        COALESCE(v_resolved_related_code, ''),
        COALESCE(v_resolved_counterparty, ''),
        COALESCE(TRIM(p_note), ''),
        COALESCE(p_voucher_date, NOW()),
        COALESCE(v_email, ''),
        false
    )
    RETURNING id INTO v_voucher_id;

    IF p_voucher_type = 'receipt' AND p_category IN ('customer_debt', 'sales_income') THEN
        v_remaining := p_amount;
        PERFORM set_config('app.skip_order_voucher_sync', '1', true);
        PERFORM set_config('app.staff_receipt_payment_update', '1', true);

        IF p_order_id IS NOT NULL THEN
            SELECT id, total_amount, paid_amount, is_paid
            INTO v_ord
            FROM public.orders
            WHERE id = p_order_id
              AND COALESCE(status, 'pending') <> 'cancelled';
            IF FOUND THEN
                v_due := GREATEST(v_ord.total_amount - COALESCE(v_ord.paid_amount, 0), 0);
                v_apply := LEAST(v_remaining, v_due);
                IF v_apply > 0 THEN
                    UPDATE public.orders
                    SET
                        is_confirmed = true,
                        confirmed_at = COALESCE(confirmed_at, NOW()),
                        paid_amount = LEAST(total_amount, COALESCE(paid_amount, 0) + v_apply),
                        is_paid = (LEAST(total_amount, COALESCE(paid_amount, 0) + v_apply) >= total_amount),
                        paid_at = CASE
                            WHEN LEAST(total_amount, COALESCE(paid_amount, 0) + v_apply) >= total_amount
                            THEN COALESCE(paid_at, NOW())
                            ELSE paid_at
                        END
                    WHERE id = v_ord.id;
                    v_remaining := v_remaining - v_apply;
                END IF;
            END IF;
        END IF;

        IF v_remaining > 0 AND v_resolved_customer_id IS NOT NULL AND p_category = 'customer_debt' THEN
            FOR v_ord IN
                SELECT id, total_amount, paid_amount
                FROM public.orders
                WHERE customer_id = v_resolved_customer_id
                  AND COALESCE(status, 'pending') <> 'cancelled'
                  AND (p_order_id IS NULL OR id <> p_order_id)
                  AND COALESCE(is_paid, false) = false
                  AND total_amount > COALESCE(paid_amount, 0)
                  AND (
                      COALESCE(is_confirmed, false) = true
                      OR COALESCE(is_delivered, false) = true
                      OR COALESCE(paid_amount, 0) > 0
                      OR COALESCE(status, 'pending') <> 'pending'
                  )
                ORDER BY created_at ASC
            LOOP
                EXIT WHEN v_remaining <= 0;
                v_due := GREATEST(v_ord.total_amount - COALESCE(v_ord.paid_amount, 0), 0);
                v_apply := LEAST(v_remaining, v_due);
                IF v_apply > 0 THEN
                    UPDATE public.orders
                    SET
                        paid_amount = LEAST(total_amount, COALESCE(paid_amount, 0) + v_apply),
                        is_paid = (LEAST(total_amount, COALESCE(paid_amount, 0) + v_apply) >= total_amount),
                        paid_at = CASE
                            WHEN LEAST(total_amount, COALESCE(paid_amount, 0) + v_apply) >= total_amount
                            THEN COALESCE(paid_at, NOW())
                            ELSE paid_at
                        END
                    WHERE id = v_ord.id;
                    v_remaining := v_remaining - v_apply;
                END IF;
            END LOOP;
        END IF;

        PERFORM set_config('app.staff_receipt_payment_update', '0', true);
        PERFORM set_config('app.skip_order_voucher_sync', '0', true);
    END IF;

    IF p_voucher_type = 'payment' AND p_category = 'customer_refund' AND p_order_id IS NOT NULL THEN
        SELECT id, total_amount, paid_amount, status
        INTO v_ord
        FROM public.orders
        WHERE id = p_order_id
          AND COALESCE(status, 'pending') <> 'cancelled';
        IF FOUND AND COALESCE(v_ord.paid_amount, 0) > 0 THEN
            v_apply := LEAST(p_amount, COALESCE(v_ord.paid_amount, 0));
            v_next_paid := GREATEST(COALESCE(v_ord.paid_amount, 0) - v_apply, 0);
            PERFORM set_config('app.skip_order_voucher_sync', '1', true);
            UPDATE public.orders
            SET
                paid_amount = v_next_paid,
                is_paid = (v_ord.total_amount > 0 AND v_next_paid >= v_ord.total_amount),
                paid_at = CASE
                    WHEN v_next_paid > 0 THEN paid_at
                    ELSE NULL
                END
            WHERE id = v_ord.id;
            PERFORM set_config('app.skip_order_voucher_sync', '0', true);
        END IF;
    END IF;

    IF p_voucher_type = 'payment' AND p_category IN ('supplier_debt', 'purchase_expense') THEN
        v_remaining := p_amount;
        PERFORM set_config('app.skip_po_voucher_sync', '1', true);

        IF p_purchase_order_id IS NOT NULL THEN
            SELECT id, total_amount, paid_amount, is_paid
            INTO v_po
            FROM public.purchase_orders
            WHERE id = p_purchase_order_id
              AND COALESCE(status, 'completed') <> 'cancelled';
            IF FOUND THEN
                v_due := GREATEST(v_po.total_amount - COALESCE(v_po.paid_amount, 0), 0);
                v_apply := LEAST(v_remaining, v_due);
                IF v_apply > 0 THEN
                    UPDATE public.purchase_orders
                    SET
                        is_confirmed = true,
                        paid_amount = LEAST(total_amount, COALESCE(paid_amount, 0) + v_apply),
                        is_paid = (LEAST(total_amount, COALESCE(paid_amount, 0) + v_apply) >= total_amount)
                    WHERE id = v_po.id;
                    v_remaining := v_remaining - v_apply;
                END IF;
            END IF;
        END IF;

        IF v_remaining > 0 AND v_resolved_supplier_id IS NOT NULL AND p_category = 'supplier_debt' THEN
            FOR v_po IN
                SELECT id, total_amount, paid_amount
                FROM public.purchase_orders
                WHERE supplier_id = v_resolved_supplier_id
                  AND COALESCE(status, 'completed') <> 'cancelled'
                  AND (p_purchase_order_id IS NULL OR id <> p_purchase_order_id)
                  AND total_amount > COALESCE(paid_amount, 0)
                  AND (
                      COALESCE(is_confirmed, false) = true
                      OR COALESCE(is_delivered, false) = true
                      OR COALESCE(is_paid, false) = true
                      OR COALESCE(paid_amount, 0) > 0
                      OR COALESCE(status, 'completed') IN ('confirmed', 'completed')
                  )
                ORDER BY imported_at ASC
            LOOP
                EXIT WHEN v_remaining <= 0;
                v_due := GREATEST(v_po.total_amount - COALESCE(v_po.paid_amount, 0), 0);
                v_apply := LEAST(v_remaining, v_due);
                IF v_apply > 0 THEN
                    UPDATE public.purchase_orders
                    SET
                        paid_amount = LEAST(total_amount, COALESCE(paid_amount, 0) + v_apply),
                        is_paid = (LEAST(total_amount, COALESCE(paid_amount, 0) + v_apply) >= total_amount)
                    WHERE id = v_po.id;
                    v_remaining := v_remaining - v_apply;
                END IF;
            END LOOP;
        END IF;

        PERFORM set_config('app.skip_po_voucher_sync', '0', true);
    END IF;

    IF p_voucher_type = 'receipt' AND p_category = 'supplier_refund' AND p_purchase_order_id IS NOT NULL THEN
        SELECT id, total_amount, paid_amount
        INTO v_po
        FROM public.purchase_orders
        WHERE id = p_purchase_order_id
          AND COALESCE(status, 'completed') <> 'cancelled';
        IF FOUND AND COALESCE(v_po.paid_amount, 0) > 0 THEN
            v_apply := LEAST(p_amount, COALESCE(v_po.paid_amount, 0));
            v_next_paid := GREATEST(COALESCE(v_po.paid_amount, 0) - v_apply, 0);
            PERFORM set_config('app.skip_po_voucher_sync', '1', true);
            UPDATE public.purchase_orders
            SET
                paid_amount = v_next_paid,
                is_paid = (v_po.total_amount > 0 AND v_next_paid >= v_po.total_amount)
            WHERE id = v_po.id;
            PERFORM set_config('app.skip_po_voucher_sync', '0', true);
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'id', v_voucher_id,
        'voucher_code', TRIM(p_voucher_code)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_cash_voucher(TEXT, TEXT, TEXT, NUMERIC, TEXT, UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_cash_voucher(TEXT, TEXT, TEXT, NUMERIC, TEXT, UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_cash_voucher(
    p_voucher_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_voucher public.cash_vouchers%ROWTYPE;
    v_remaining NUMERIC(12, 2);
    v_due NUMERIC(12, 2);
    v_revert NUMERIC(12, 2);
    v_ord RECORD;
    v_po RECORD;
BEGIN
    v_role := public.current_app_role();
    IF v_role IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ quản lý (manager/admin) mới được phép xóa phiếu thu chi';
    END IF;

    SELECT * INTO v_voucher FROM public.cash_vouchers WHERE id = p_voucher_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Không tìm thấy phiếu thu/chi cần xóa';
    END IF;

    IF v_voucher.voucher_type = 'receipt' AND v_voucher.category IN ('customer_debt', 'sales_income') THEN
        v_remaining := v_voucher.amount;
        PERFORM set_config('app.skip_order_voucher_sync', '1', true);
        IF v_voucher.order_id IS NOT NULL THEN
            SELECT id, total_amount, paid_amount
            INTO v_ord
            FROM public.orders
            WHERE id = v_voucher.order_id;
            IF FOUND AND COALESCE(v_ord.paid_amount, 0) > 0 THEN
                v_revert := LEAST(v_remaining, v_ord.paid_amount);
                UPDATE public.orders
                SET
                    paid_amount = GREATEST(COALESCE(paid_amount, 0) - v_revert, 0),
                    is_paid = (GREATEST(COALESCE(paid_amount, 0) - v_revert, 0) >= total_amount AND total_amount > 0),
                    paid_at = CASE
                        WHEN GREATEST(COALESCE(paid_amount, 0) - v_revert, 0) >= total_amount THEN paid_at
                        ELSE NULL
                    END
                WHERE id = v_ord.id;
                v_remaining := v_remaining - v_revert;
            END IF;
        END IF;

        IF v_remaining > 0 AND v_voucher.customer_id IS NOT NULL AND v_voucher.category = 'customer_debt' THEN
            FOR v_ord IN
                SELECT id, total_amount, paid_amount
                FROM public.orders
                WHERE customer_id = v_voucher.customer_id
                  AND COALESCE(paid_amount, 0) > 0
                  AND (v_voucher.order_id IS NULL OR id <> v_voucher.order_id)
                ORDER BY created_at DESC
            LOOP
                EXIT WHEN v_remaining <= 0;
                v_revert := LEAST(v_remaining, v_ord.paid_amount);
                IF v_revert > 0 THEN
                    UPDATE public.orders
                    SET
                        paid_amount = GREATEST(COALESCE(paid_amount, 0) - v_revert, 0),
                        is_paid = (GREATEST(COALESCE(paid_amount, 0) - v_revert, 0) >= total_amount AND total_amount > 0),
                        paid_at = CASE
                            WHEN GREATEST(COALESCE(paid_amount, 0) - v_revert, 0) >= total_amount THEN paid_at
                            ELSE NULL
                        END
                    WHERE id = v_ord.id;
                    v_remaining := v_remaining - v_revert;
                END IF;
            END LOOP;
        END IF;
        PERFORM set_config('app.skip_order_voucher_sync', '0', true);
    END IF;

    IF v_voucher.voucher_type = 'payment' AND v_voucher.category = 'customer_refund' AND v_voucher.order_id IS NOT NULL THEN
        DELETE FROM public.cash_vouchers WHERE id = p_voucher_id;

        SELECT id, total_amount, paid_amount, status
        INTO v_ord
        FROM public.orders
        WHERE id = v_voucher.order_id;
        IF FOUND THEN
            IF COALESCE(v_ord.status, 'pending') <> 'cancelled' THEN
                v_due := GREATEST(v_ord.total_amount - COALESCE(v_ord.paid_amount, 0), 0);
                v_revert := LEAST(v_voucher.amount, v_due);
                UPDATE public.orders
                SET
                    paid_amount = LEAST(total_amount, COALESCE(paid_amount, 0) + v_revert),
                    is_paid = (LEAST(total_amount, COALESCE(paid_amount, 0) + v_revert) >= total_amount),
                    paid_at = CASE
                        WHEN LEAST(total_amount, COALESCE(paid_amount, 0) + v_revert) >= total_amount
                        THEN COALESCE(paid_at, NOW())
                        ELSE paid_at
                    END
                WHERE id = v_ord.id;
            ELSE
                UPDATE public.orders
                SET updated_at = NOW()
                WHERE id = v_ord.id;
            END IF;
        END IF;

        RETURN jsonb_build_object('deleted_id', p_voucher_id);
    END IF;

    IF v_voucher.voucher_type = 'payment' AND v_voucher.category IN ('supplier_debt', 'purchase_expense') THEN
        v_remaining := v_voucher.amount;
        PERFORM set_config('app.skip_po_voucher_sync', '1', true);
        IF v_voucher.purchase_order_id IS NOT NULL THEN
            SELECT id, total_amount, paid_amount
            INTO v_po
            FROM public.purchase_orders
            WHERE id = v_voucher.purchase_order_id;
            IF FOUND AND COALESCE(v_po.paid_amount, 0) > 0 THEN
                v_revert := LEAST(v_remaining, v_po.paid_amount);
                UPDATE public.purchase_orders
                SET
                    paid_amount = GREATEST(COALESCE(paid_amount, 0) - v_revert, 0),
                    is_paid = (GREATEST(COALESCE(paid_amount, 0) - v_revert, 0) >= total_amount AND total_amount > 0)
                WHERE id = v_po.id;
                v_remaining := v_remaining - v_revert;
            END IF;
        END IF;

        IF v_remaining > 0 AND v_voucher.supplier_id IS NOT NULL AND v_voucher.category = 'supplier_debt' THEN
            FOR v_po IN
                SELECT id, total_amount, paid_amount
                FROM public.purchase_orders
                WHERE supplier_id = v_voucher.supplier_id
                  AND COALESCE(paid_amount, 0) > 0
                  AND (v_voucher.purchase_order_id IS NULL OR id <> v_voucher.purchase_order_id)
                ORDER BY imported_at DESC
            LOOP
                EXIT WHEN v_remaining <= 0;
                v_revert := LEAST(v_remaining, v_po.paid_amount);
                IF v_revert > 0 THEN
                    UPDATE public.purchase_orders
                    SET
                        paid_amount = GREATEST(COALESCE(paid_amount, 0) - v_revert, 0),
                        is_paid = (GREATEST(COALESCE(paid_amount, 0) - v_revert, 0) >= total_amount AND total_amount > 0)
                    WHERE id = v_po.id;
                    v_remaining := v_remaining - v_revert;
                END IF;
            END LOOP;
        END IF;
        PERFORM set_config('app.skip_po_voucher_sync', '0', true);
    END IF;

    IF v_voucher.voucher_type = 'receipt' AND v_voucher.category = 'supplier_refund' AND v_voucher.purchase_order_id IS NOT NULL THEN
        SELECT id, total_amount, paid_amount
        INTO v_po
        FROM public.purchase_orders
        WHERE id = v_voucher.purchase_order_id;
        IF FOUND THEN
            v_due := GREATEST(v_po.total_amount - COALESCE(v_po.paid_amount, 0), 0);
            v_revert := LEAST(v_voucher.amount, v_due);
            IF v_revert > 0 THEN
                PERFORM set_config('app.skip_po_voucher_sync', '1', true);
                UPDATE public.purchase_orders
                SET
                    paid_amount = LEAST(total_amount, COALESCE(paid_amount, 0) + v_revert),
                    is_paid = (LEAST(total_amount, COALESCE(paid_amount, 0) + v_revert) >= total_amount)
                WHERE id = v_po.id;
                PERFORM set_config('app.skip_po_voucher_sync', '0', true);
            END IF;
        END IF;
    END IF;

    DELETE FROM public.cash_vouchers WHERE id = p_voucher_id;

    RETURN jsonb_build_object('deleted_id', p_voucher_id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_cash_voucher(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_cash_voucher(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.bulk_update_orders_status(
    p_order_ids UUID[],
    p_action TEXT,
    p_note TEXT DEFAULT NULL,
    p_delivery_method TEXT DEFAULT NULL,
    p_payment_method TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_order_ids UUID[];
    v_action TEXT := LOWER(TRIM(COALESCE(p_action, '')));
    v_updated_count INTEGER := 0;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ nhân viên, quản lý hoặc quản trị viên mới được phép cập nhật hàng loạt đơn hàng';
    END IF;

    IF v_action NOT IN (
        'confirm',
        'unconfirm',
        'deliver',
        'undeliver',
        'pay',
        'pay_cash',
        'pay_transfer',
        'unpay',
        'cancel',
        'reopen',
        'edit_meta'
    ) THEN
        RAISE EXCEPTION 'Thao tác cập nhật hàng loạt không hợp lệ: %', p_action;
    END IF;

    IF v_role = 'staff' AND v_action NOT IN ('confirm', 'deliver', 'pay', 'pay_cash', 'pay_transfer') THEN
        RAISE EXCEPTION 'Nhân viên không có quyền thực hiện thao tác hàng loạt này: %', p_action;
    END IF;

    SELECT ARRAY_AGG(DISTINCT x)
    INTO v_order_ids
    FROM UNNEST(COALESCE(p_order_ids, ARRAY[]::UUID[])) AS x
    WHERE x IS NOT NULL;

    IF v_order_ids IS NULL OR COALESCE(array_length(v_order_ids, 1), 0) = 0 THEN
        RETURN jsonb_build_object('updated_count', 0);
    END IF;

    IF v_role = 'staff' AND EXISTS (
        SELECT 1
        FROM public.orders o
        WHERE o.id = ANY(v_order_ids)
          AND (
              COALESCE(o.status, 'pending') = 'cancelled'
              OR (
                  COALESCE(o.is_confirmed, false) = true
                  AND COALESCE(o.is_delivered, false) = true
                  AND COALESCE(o.is_paid, false) = true
              )
              OR COALESCE(o.status, 'pending') = 'completed'
              OR o.created_at < NOW() - INTERVAL '24 hours'
          )
    ) THEN
        RAISE EXCEPTION 'Có đơn hàng đã hoàn tất, đã hủy hoặc quá 24 giờ nên nhân viên không thể cập nhật hàng loạt';
    END IF;

    IF v_action = 'confirm' THEN
        UPDATE public.orders
        SET
            is_confirmed = true,
            confirmed_at = COALESCE(confirmed_at, NOW()),
            status = CASE
                WHEN status = 'cancelled' THEN 'cancelled'
                WHEN COALESCE(is_delivered, false) AND COALESCE(is_paid, false) THEN 'completed'
                WHEN status = 'shipping' THEN 'shipping'
                ELSE 'confirmed'
            END
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'unconfirm' THEN
        UPDATE public.orders
        SET
            is_confirmed = false,
            confirmed_at = NULL,
            status = CASE
                WHEN status = 'cancelled' THEN 'cancelled'
                ELSE 'pending'
            END
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'deliver' THEN
        UPDATE public.orders
        SET
            is_delivered = true,
            delivered_at = COALESCE(delivered_at, NOW()),
            is_confirmed = true,
            confirmed_at = COALESCE(confirmed_at, NOW()),
            status = CASE
                WHEN status = 'cancelled' THEN 'cancelled'
                WHEN COALESCE(is_paid, false) THEN 'completed'
                ELSE 'confirmed'
            END
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'undeliver' THEN
        UPDATE public.orders
        SET
            is_delivered = false,
            delivered_at = NULL,
            status = CASE
                WHEN status = 'cancelled' THEN 'cancelled'
                WHEN status = 'completed' THEN (CASE WHEN is_confirmed THEN 'confirmed' ELSE 'pending' END)
                ELSE status
            END
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'pay' THEN
        UPDATE public.orders
        SET
            is_paid = true,
            paid_amount = total_amount,
            paid_at = COALESCE(paid_at, NOW()),
            status = CASE
                WHEN status = 'cancelled' THEN 'cancelled'
                WHEN COALESCE(is_confirmed, false) AND COALESCE(is_delivered, false) THEN 'completed'
                ELSE status
            END
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'pay_cash' THEN
        UPDATE public.orders
        SET
            is_paid = true,
            payment_method = 'cash',
            paid_amount = total_amount,
            paid_at = COALESCE(paid_at, NOW()),
            status = CASE
                WHEN status = 'cancelled' THEN 'cancelled'
                WHEN COALESCE(is_confirmed, false) AND COALESCE(is_delivered, false) THEN 'completed'
                ELSE status
            END
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'pay_transfer' THEN
        UPDATE public.orders
        SET
            is_paid = true,
            payment_method = 'transfer',
            paid_amount = total_amount,
            paid_at = COALESCE(paid_at, NOW()),
            status = CASE
                WHEN status = 'cancelled' THEN 'cancelled'
                WHEN COALESCE(is_confirmed, false) AND COALESCE(is_delivered, false) THEN 'completed'
                ELSE status
            END
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'unpay' THEN
        UPDATE public.orders
        SET
            is_paid = false,
            paid_amount = 0,
            paid_at = NULL,
            status = CASE
                WHEN status = 'cancelled' THEN 'cancelled'
                WHEN status = 'completed' THEN (CASE WHEN is_confirmed THEN 'confirmed' ELSE 'pending' END)
                ELSE status
            END
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'cancel' THEN
        UPDATE public.orders
        SET status = 'cancelled'
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'reopen' THEN
        UPDATE public.orders
        SET status = CASE
            WHEN COALESCE(is_confirmed, false)
                 AND COALESCE(is_delivered, false)
                 AND COALESCE(is_paid, false) THEN 'completed'
            WHEN COALESCE(is_confirmed, false) THEN 'confirmed'
            ELSE 'pending'
        END
        WHERE id = ANY(v_order_ids)
          AND COALESCE(status, 'pending') = 'cancelled';
    ELSIF v_action = 'edit_meta' THEN
        UPDATE public.orders
        SET
            note = CASE
                WHEN p_note IS NOT NULL THEN TRIM(p_note)
                ELSE note
            END,
            delivery_method = CASE
                WHEN p_delivery_method IN ('delivery', 'pickup') THEN p_delivery_method
                ELSE delivery_method
            END,
            payment_method = CASE
                WHEN LOWER(TRIM(COALESCE(p_payment_method, ''))) IN ('transfer', 'cash', 'cod')
                    THEN LOWER(TRIM(p_payment_method))
                ELSE payment_method
            END
        WHERE id = ANY(v_order_ids);
    END IF;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    RETURN jsonb_build_object('updated_count', v_updated_count);
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_update_orders_status(UUID[], TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_update_orders_status(UUID[], TEXT, TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.bulk_delete_orders_auto_stock(
    p_order_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_order_ids UUID[];
    v_affected_product_ids UUID[];
    v_deleted_count INTEGER := 0;
    v_adjusted_products INTEGER := 0;
    v_deleted_vouchers INTEGER := 0;
    v_ord public.orders%ROWTYPE;
    v_items_snapshot JSONB;
    v_vouchers_snapshot JSONB;
    v_order_voucher_count INTEGER;
    v_order_stock_restored BOOLEAN;
    v_prod RECORD;
    v_cv RECORD;
    v_prod_id UUID;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản lý hoặc quản trị mới được phép xóa đơn hàng';
    END IF;

    SELECT ARRAY_AGG(DISTINCT x)
    INTO v_order_ids
    FROM UNNEST(COALESCE(p_order_ids, ARRAY[]::UUID[])) AS x
    WHERE x IS NOT NULL;

    IF v_order_ids IS NULL OR COALESCE(array_length(v_order_ids, 1), 0) = 0 THEN
        RETURN jsonb_build_object(
            'deleted_count', 0,
            'adjusted_products', 0,
            'deleted_vouchers', 0
        );
    END IF;

    FOR v_ord IN
        SELECT *
        FROM public.orders
        WHERE id = ANY(v_order_ids)
    LOOP
        SELECT COALESCE(jsonb_agg(to_jsonb(oi.*) ORDER BY oi.created_at ASC, oi.id ASC), '[]'::jsonb)
        INTO v_items_snapshot
        FROM public.order_items oi
        WHERE oi.order_id = v_ord.id;

        SELECT
            COALESCE(jsonb_agg(to_jsonb(cv.*) ORDER BY cv.created_at ASC, cv.id ASC), '[]'::jsonb),
            COUNT(*)::INTEGER
        INTO v_vouchers_snapshot, v_order_voucher_count
        FROM public.cash_vouchers cv
        WHERE cv.order_id = v_ord.id;

        v_order_stock_restored := (
            COALESCE(v_ord.status, 'pending') <> 'cancelled'
            AND COALESCE(v_ord.stock_deducted, false) = true
        );

        PERFORM public.archive_order_to_deleted_orders(
            v_ord,
            v_items_snapshot,
            v_vouchers_snapshot,
            v_order_stock_restored,
            v_order_voucher_count,
            'bulk_delete'
        );
    END LOOP;

    SELECT ARRAY_AGG(DISTINCT COALESCE(oi.product_id, p.id))
    INTO v_affected_product_ids
    FROM public.order_items oi
    LEFT JOIN public.products p
        ON oi.product_id IS NULL
       AND NULLIF(TRIM(oi.sku), '') IS NOT NULL
       AND UPPER(p.sku) = UPPER(TRIM(oi.sku))
    WHERE oi.order_id = ANY(v_order_ids)
      AND COALESCE(oi.product_id, p.id) IS NOT NULL;

    FOR v_prod IN
        SELECT
            o.id AS order_id,
            o.order_code,
            COALESCE(oi.product_id, p.id) AS resolved_product_id,
            SUM(
                GREATEST(COALESCE(oi.quantity, 0), 0)
                * GREATEST(COALESCE(oi.conversion_factor, 1), 0.01)
            ) AS restore_qty
        FROM public.order_items oi
        JOIN public.orders o ON o.id = oi.order_id
        LEFT JOIN public.products p
            ON oi.product_id IS NULL
           AND NULLIF(TRIM(oi.sku), '') IS NOT NULL
           AND UPPER(p.sku) = UPPER(TRIM(oi.sku))
        WHERE oi.order_id = ANY(v_order_ids)
          AND COALESCE(o.status, 'pending') <> 'cancelled'
          AND COALESCE(o.stock_deducted, false) = true
          AND COALESCE(oi.product_id, p.id) IS NOT NULL
        GROUP BY o.id, o.order_code, COALESCE(oi.product_id, p.id)
    LOOP
        IF COALESCE(v_prod.restore_qty, 0) > 0 THEN
            PERFORM set_config('app.stock_movement_type', 'sale_cancel_in', true);
            PERFORM set_config('app.stock_ref_type', 'order', true);
            PERFORM set_config('app.stock_ref_id', v_prod.order_id::text, true);
            PERFORM set_config('app.stock_ref_code', COALESCE(v_prod.order_code, ''), true);
            PERFORM set_config('app.stock_note', 'Hoàn kho do xóa đơn ' || COALESCE(v_prod.order_code, ''), true);

            UPDATE public.products
            SET stock_quantity = stock_quantity + v_prod.restore_qty
            WHERE id = v_prod.resolved_product_id;
            v_adjusted_products := v_adjusted_products + 1;
        END IF;
    END LOOP;

    FOR v_cv IN
        SELECT id
        FROM public.cash_vouchers
        WHERE order_id = ANY(v_order_ids)
        ORDER BY CASE WHEN voucher_type = 'payment' THEN 0 ELSE 1 END, created_at DESC
    LOOP
        PERFORM public.delete_cash_voucher(v_cv.id);
        v_deleted_vouchers := v_deleted_vouchers + 1;
    END LOOP;

    PERFORM set_config('app.skip_deleted_order_archive', '1', true);
    PERFORM set_config('app.skip_order_delete_stock', '1', true);
    PERFORM set_config('app.skip_order_delete_vouchers', '1', true);
    DELETE FROM public.orders
    WHERE id = ANY(v_order_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
    PERFORM set_config('app.skip_deleted_order_archive', '0', true);
    PERFORM set_config('app.skip_order_delete_stock', '0', true);
    PERFORM set_config('app.skip_order_delete_vouchers', '0', true);

    IF v_affected_product_ids IS NOT NULL THEN
        FOREACH v_prod_id IN ARRAY v_affected_product_ids
        LOOP
            PERFORM public.refresh_product_ordered_quantity(v_prod_id);
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'deleted_count', v_deleted_count,
        'adjusted_products', v_adjusted_products,
        'deleted_vouchers', v_deleted_vouchers
    );
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_delete_orders_auto_stock(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_delete_orders_auto_stock(UUID[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.bulk_delete_purchase_orders_auto_stock(
    p_po_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_po_ids UUID[];
    v_deleted_count INTEGER := 0;
    v_adjusted_products INTEGER := 0;
    v_deleted_vouchers INTEGER := 0;
    v_prod RECORD;
    v_cv RECORD;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản lý hoặc quản trị mới được phép xóa phiếu nhập hàng';
    END IF;

    SELECT ARRAY_AGG(DISTINCT x)
    INTO v_po_ids
    FROM UNNEST(COALESCE(p_po_ids, ARRAY[]::UUID[])) AS x
    WHERE x IS NOT NULL;

    IF v_po_ids IS NULL OR COALESCE(array_length(v_po_ids, 1), 0) = 0 THEN
        RETURN jsonb_build_object(
            'deleted_count', 0,
            'adjusted_products', 0,
            'deleted_vouchers', 0
        );
    END IF;

    FOR v_prod IN
        SELECT
            po.id AS po_id,
            po.po_code,
            COALESCE(poi.product_id, p.id) AS resolved_product_id,
            SUM(
                GREATEST(COALESCE(poi.quantity, 0), 0)
                * GREATEST(COALESCE(poi.conversion_factor, 1), 0.01)
            ) AS revert_qty
        FROM public.purchase_order_items poi
        JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
        LEFT JOIN public.products p
            ON poi.product_id IS NULL
           AND NULLIF(TRIM(poi.sku), '') IS NOT NULL
           AND UPPER(p.sku) = UPPER(TRIM(poi.sku))
        WHERE poi.purchase_order_id = ANY(v_po_ids)
          AND COALESCE(po.stock_added, true) = true
          AND COALESCE(po.status, 'completed') <> 'cancelled'
          AND COALESCE(poi.product_id, p.id) IS NOT NULL
        GROUP BY po.id, po.po_code, COALESCE(poi.product_id, p.id)
    LOOP
        IF COALESCE(v_prod.revert_qty, 0) > 0 THEN
            PERFORM set_config('app.stock_movement_type', 'order_edit_adjust', true);
            PERFORM set_config('app.stock_ref_type', 'purchase_order', true);
            PERFORM set_config('app.stock_ref_id', v_prod.po_id::text, true);
            PERFORM set_config('app.stock_ref_code', COALESCE(v_prod.po_code, ''), true);
            PERFORM set_config('app.stock_note', 'Hoàn tác tồn kho do xóa phiếu nhập ' || COALESCE(v_prod.po_code, ''), true);

            UPDATE public.products
            SET stock_quantity = stock_quantity - v_prod.revert_qty
            WHERE id = v_prod.resolved_product_id;
            v_adjusted_products := v_adjusted_products + 1;
        END IF;
    END LOOP;

    FOR v_cv IN
        SELECT id
        FROM public.cash_vouchers
        WHERE purchase_order_id = ANY(v_po_ids)
        ORDER BY CASE WHEN voucher_type = 'receipt' THEN 0 ELSE 1 END, created_at DESC
    LOOP
        PERFORM public.delete_cash_voucher(v_cv.id);
        v_deleted_vouchers := v_deleted_vouchers + 1;
    END LOOP;

    PERFORM set_config('app.skip_po_delete_stock', '1', true);
    PERFORM set_config('app.skip_po_delete_vouchers', '1', true);
    DELETE FROM public.purchase_orders
    WHERE id = ANY(v_po_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
    PERFORM set_config('app.skip_po_delete_stock', '0', true);
    PERFORM set_config('app.skip_po_delete_vouchers', '0', true);

    RETURN jsonb_build_object(
        'deleted_count', v_deleted_count,
        'adjusted_products', v_adjusted_products,
        'deleted_vouchers', v_deleted_vouchers
    );
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_delete_purchase_orders_auto_stock(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_delete_purchase_orders_auto_stock(UUID[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_bulk_delete_orders(
    p_order_ids UUID[],
    p_adjust_stock BOOLEAN DEFAULT false,
    p_delete_linked_vouchers BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_order_ids UUID[];
    v_affected_product_ids UUID[];
    v_deleted_count INTEGER := 0;
    v_adjusted_products INTEGER := 0;
    v_deleted_vouchers INTEGER := 0;
    v_ord public.orders%ROWTYPE;
    v_items_snapshot JSONB;
    v_vouchers_snapshot JSONB;
    v_order_voucher_count INTEGER;
    v_order_stock_restored BOOLEAN;
    v_prod RECORD;
    v_cv RECORD;
    v_prod_id UUID;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản trị (admin) mới được phép xóa hàng loạt đơn hàng';
    END IF;

    SELECT ARRAY_AGG(DISTINCT x)
    INTO v_order_ids
    FROM UNNEST(COALESCE(p_order_ids, ARRAY[]::UUID[])) AS x
    WHERE x IS NOT NULL;

    IF v_order_ids IS NULL OR COALESCE(array_length(v_order_ids, 1), 0) = 0 THEN
        RETURN jsonb_build_object(
            'deleted_count', 0,
            'adjusted_products', 0,
            'deleted_vouchers', 0
        );
    END IF;

    FOR v_ord IN
        SELECT *
        FROM public.orders
        WHERE id = ANY(v_order_ids)
    LOOP
        SELECT COALESCE(jsonb_agg(to_jsonb(oi.*) ORDER BY oi.created_at ASC, oi.id ASC), '[]'::jsonb)
        INTO v_items_snapshot
        FROM public.order_items oi
        WHERE oi.order_id = v_ord.id;

        SELECT
            COALESCE(jsonb_agg(to_jsonb(cv.*) ORDER BY cv.created_at ASC, cv.id ASC), '[]'::jsonb),
            COUNT(*)::INTEGER
        INTO v_vouchers_snapshot, v_order_voucher_count
        FROM public.cash_vouchers cv
        WHERE cv.order_id = v_ord.id;

        v_order_stock_restored := (
            COALESCE(p_adjust_stock, false)
            AND COALESCE(v_ord.status, 'pending') <> 'cancelled'
            AND COALESCE(v_ord.stock_deducted, false) = true
        );

        PERFORM public.archive_order_to_deleted_orders(
            v_ord,
            v_items_snapshot,
            v_vouchers_snapshot,
            v_order_stock_restored,
            CASE WHEN COALESCE(p_delete_linked_vouchers, true) THEN v_order_voucher_count ELSE 0 END,
            'admin_bulk_delete'
        );
    END LOOP;

    SELECT ARRAY_AGG(DISTINCT COALESCE(oi.product_id, p.id))
    INTO v_affected_product_ids
    FROM public.order_items oi
    LEFT JOIN public.products p
        ON oi.product_id IS NULL
       AND NULLIF(TRIM(oi.sku), '') IS NOT NULL
       AND UPPER(p.sku) = UPPER(TRIM(oi.sku))
    WHERE oi.order_id = ANY(v_order_ids)
      AND COALESCE(oi.product_id, p.id) IS NOT NULL;

    IF COALESCE(p_adjust_stock, false) THEN
        FOR v_prod IN
            SELECT
                o.id AS order_id,
                o.order_code,
                COALESCE(oi.product_id, p.id) AS resolved_product_id,
                SUM(
                    GREATEST(COALESCE(oi.quantity, 0), 0)
                    * GREATEST(COALESCE(oi.conversion_factor, 1), 0.01)
                ) AS restore_qty
            FROM public.order_items oi
            JOIN public.orders o ON o.id = oi.order_id
            LEFT JOIN public.products p
                ON oi.product_id IS NULL
               AND NULLIF(TRIM(oi.sku), '') IS NOT NULL
               AND UPPER(p.sku) = UPPER(TRIM(oi.sku))
            WHERE oi.order_id = ANY(v_order_ids)
              AND COALESCE(o.status, 'pending') <> 'cancelled'
              AND COALESCE(o.stock_deducted, false) = true
              AND COALESCE(oi.product_id, p.id) IS NOT NULL
            GROUP BY o.id, o.order_code, COALESCE(oi.product_id, p.id)
        LOOP
            IF COALESCE(v_prod.restore_qty, 0) > 0 THEN
                PERFORM set_config('app.stock_movement_type', 'sale_cancel_in', true);
                PERFORM set_config('app.stock_ref_type', 'order', true);
                PERFORM set_config('app.stock_ref_id', v_prod.order_id::text, true);
                PERFORM set_config('app.stock_ref_code', COALESCE(v_prod.order_code, ''), true);
                PERFORM set_config('app.stock_note', 'Hoàn kho do xóa đơn hàng loạt ' || COALESCE(v_prod.order_code, ''), true);

                UPDATE public.products
                SET stock_quantity = stock_quantity + v_prod.restore_qty
                WHERE id = v_prod.resolved_product_id;
                v_adjusted_products := v_adjusted_products + 1;
            END IF;
        END LOOP;
    END IF;

    IF COALESCE(p_delete_linked_vouchers, true) THEN
        FOR v_cv IN
            SELECT id
            FROM public.cash_vouchers
            WHERE order_id = ANY(v_order_ids)
            ORDER BY CASE WHEN voucher_type = 'payment' THEN 0 ELSE 1 END, created_at DESC
        LOOP
            PERFORM public.delete_cash_voucher(v_cv.id);
            v_deleted_vouchers := v_deleted_vouchers + 1;
        END LOOP;
    END IF;

    PERFORM set_config('app.skip_deleted_order_archive', '1', true);
    PERFORM set_config('app.skip_order_delete_stock', '1', true);
    PERFORM set_config('app.skip_order_delete_vouchers', '1', true);
    DELETE FROM public.orders
    WHERE id = ANY(v_order_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
    PERFORM set_config('app.skip_deleted_order_archive', '0', true);
    PERFORM set_config('app.skip_order_delete_stock', '0', true);
    PERFORM set_config('app.skip_order_delete_vouchers', '0', true);

    IF v_affected_product_ids IS NOT NULL THEN
        FOREACH v_prod_id IN ARRAY v_affected_product_ids
        LOOP
            PERFORM public.refresh_product_ordered_quantity(v_prod_id);
        END LOOP;
    END IF;

    RETURN jsonb_build_object(
        'deleted_count', v_deleted_count,
        'adjusted_products', v_adjusted_products,
        'deleted_vouchers', v_deleted_vouchers
    );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_bulk_delete_orders(UUID[], BOOLEAN, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_bulk_delete_orders(UUID[], BOOLEAN, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.restore_deleted_order(
    p_deleted_order_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_del public.deleted_orders%ROWTYPE;
    v_customer_id UUID := NULL;
    v_price_tier_id UUID := NULL;
    v_restored_order_id UUID;
    v_base_code TEXT;
    v_candidate_code TEXT;
    v_suffix_idx INTEGER := 0;
    v_should_deduct_stock BOOLEAN := false;
    v_item JSONB;
    v_raw_product_id TEXT;
    v_resolved_product_id UUID;
    v_qty NUMERIC(12, 2);
    v_conv NUMERIC(10, 2);
    v_sku TEXT;
    v_prod_rec RECORD;
    v_affected_product_ids UUID[] := ARRAY[]::UUID[];
    v_prod_id UUID;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản lý hoặc quản trị mới được phép khôi phục đơn hàng đã xóa';
    END IF;

    SELECT *
    INTO v_del
    FROM public.deleted_orders
    WHERE id = p_deleted_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Không tìm thấy đơn hàng đã xóa để khôi phục';
    END IF;

    IF v_del.customer_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.customers WHERE id = v_del.customer_id) THEN
        v_customer_id := v_del.customer_id;
    END IF;

    IF v_del.price_tier_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.price_tiers WHERE id = v_del.price_tier_id) THEN
        v_price_tier_id := v_del.price_tier_id;
    END IF;

    v_base_code := COALESCE(
        NULLIF(TRIM(v_del.order_code), ''),
        'KP-' || UPPER(LEFT(v_del.original_order_id::text, 8))
    );
    v_candidate_code := v_base_code;
    WHILE EXISTS (SELECT 1 FROM public.orders WHERE order_code = v_candidate_code) LOOP
        v_suffix_idx := v_suffix_idx + 1;
        v_candidate_code := CASE
            WHEN v_suffix_idx = 1 THEN v_base_code || '-KP'
            ELSE v_base_code || '-KP' || v_suffix_idx::text
        END;
    END LOOP;

    IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = v_del.original_order_id) THEN
        v_restored_order_id := v_del.original_order_id;
    ELSE
        v_restored_order_id := gen_random_uuid();
    END IF;

    v_should_deduct_stock := (
        COALESCE(v_del.stock_restored, false) = true
        OR COALESCE(v_del.order_snapshot->>'status', '') = 'cancelled'
        OR NOT COALESCE((v_del.order_snapshot->>'stock_deducted')::boolean, false)
    );

    INSERT INTO public.orders (
        id,
        order_code,
        customer_id,
        customer_name,
        phone,
        delivery_method,
        address,
        note,
        payment_method,
        subtotal,
        discount_amount,
        shipping_fee,
        extra_fees,
        extra_fee_total,
        total_amount,
        paid_amount,
        status,
        is_confirmed,
        is_delivered,
        is_paid,
        order_type,
        order_source,
        price_tier_id,
        price_tier_name,
        stock_deducted,
        confirmed_at,
        delivered_at,
        paid_at,
        confirmed_by_email,
        delivered_by_email,
        paid_by_email,
        created_at
    )
    VALUES (
        v_restored_order_id,
        v_candidate_code,
        v_customer_id,
        COALESCE(v_del.customer_name, ''),
        COALESCE(v_del.phone, ''),
        CASE WHEN v_del.delivery_method = 'pickup' THEN 'pickup' ELSE 'delivery' END,
        COALESCE(v_del.address, ''),
        COALESCE(v_del.note, ''),
        CASE
            WHEN LOWER(TRIM(COALESCE(v_del.payment_method, ''))) IN ('cash', 'cod') THEN LOWER(TRIM(v_del.payment_method))
            ELSE 'transfer'
        END,
        GREATEST(COALESCE(v_del.subtotal, 0), 0),
        GREATEST(COALESCE(v_del.discount_amount, 0), 0),
        GREATEST(COALESCE(v_del.shipping_fee, 0), 0),
        COALESCE(v_del.extra_fees, '[]'::jsonb),
        GREATEST(COALESCE(v_del.extra_fee_total, 0), 0),
        GREATEST(COALESCE(v_del.total_amount, 0), 0),
        0,
        'pending',
        false,
        false,
        false,
        CASE WHEN v_del.order_type = 'wholesale' THEN 'wholesale' ELSE 'retail' END,
        CASE
            WHEN v_del.order_source IN ('storefront', 'pos', 'wholesale') THEN v_del.order_source
            ELSE 'pos'
        END,
        v_price_tier_id,
        v_del.price_tier_name,
        true,
        NULL,
        NULL,
        NULL,
        '',
        '',
        '',
        COALESCE(v_del.original_created_at, NOW())
    );

    FOR v_item IN
        SELECT value
        FROM jsonb_array_elements(COALESCE(v_del.items_snapshot, '[]'::jsonb))
    LOOP
        v_resolved_product_id := NULL;
        v_raw_product_id := NULLIF(TRIM(COALESCE(v_item->>'product_id', '')), '');
        v_sku := TRIM(COALESCE(v_item->>'sku', ''));
        v_qty := GREATEST(COALESCE((v_item->>'quantity')::numeric, 1), 0.01);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::numeric, 1), 0.01);

        IF v_raw_product_id IS NOT NULL
           AND v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
           AND EXISTS (SELECT 1 FROM public.products WHERE id = v_raw_product_id::uuid) THEN
            v_resolved_product_id := v_raw_product_id::uuid;
        ELSIF v_sku <> '' THEN
            SELECT p.id
            INTO v_resolved_product_id
            FROM public.products p
            WHERE UPPER(p.sku) = UPPER(v_sku)
            LIMIT 1;
        END IF;

        INSERT INTO public.order_items (
            order_id,
            product_id,
            sku,
            product_name,
            variant,
            unit,
            unit_price,
            cost_price,
            quantity,
            conversion_factor,
            discount_percent,
            discount_amount,
            line_total,
            image_url
        )
        VALUES (
            v_restored_order_id,
            v_resolved_product_id,
            v_sku,
            COALESCE(NULLIF(TRIM(v_item->>'product_name'), ''), 'Sản phẩm'),
            COALESCE(NULLIF(TRIM(v_item->>'variant'), ''), 'Tiêu chuẩn'),
            COALESCE(NULLIF(TRIM(v_item->>'unit'), ''), 'Cái'),
            GREATEST(COALESCE((v_item->>'unit_price')::numeric, 0), 0),
            CASE
                WHEN v_item ? 'cost_price' AND v_item->>'cost_price' IS NOT NULL AND TRIM(v_item->>'cost_price') <> ''
                    THEN GREATEST((v_item->>'cost_price')::numeric, 0)
                ELSE NULL
            END,
            v_qty,
            v_conv,
            GREATEST(LEAST(COALESCE((v_item->>'discount_percent')::numeric, 0), 100), 0),
            GREATEST(COALESCE((v_item->>'discount_amount')::numeric, 0), 0),
            GREATEST(COALESCE((v_item->>'line_total')::numeric, 0), 0),
            NULLIF(TRIM(COALESCE(v_item->>'image_url', '')), '')
        );

        IF v_resolved_product_id IS NOT NULL THEN
            v_affected_product_ids := array_append(v_affected_product_ids, v_resolved_product_id);
        END IF;
    END LOOP;

    IF v_should_deduct_stock THEN
        FOR v_prod_rec IN
            SELECT
                COALESCE(oi.product_id, p.id) AS resolved_product_id,
                SUM(
                    GREATEST(COALESCE(oi.quantity, 0), 0)
                    * GREATEST(COALESCE(oi.conversion_factor, 1), 0.01)
                ) AS deduct_qty
            FROM public.order_items oi
            LEFT JOIN public.products p
                ON oi.product_id IS NULL
               AND NULLIF(TRIM(oi.sku), '') IS NOT NULL
               AND UPPER(p.sku) = UPPER(TRIM(oi.sku))
            WHERE oi.order_id = v_restored_order_id
              AND COALESCE(oi.product_id, p.id) IS NOT NULL
            GROUP BY COALESCE(oi.product_id, p.id)
        LOOP
            IF COALESCE(v_prod_rec.deduct_qty, 0) > 0 THEN
                PERFORM set_config('app.stock_movement_type', 'sale_out', true);
                PERFORM set_config('app.stock_ref_type', 'order', true);
                PERFORM set_config('app.stock_ref_id', v_restored_order_id::text, true);
                PERFORM set_config('app.stock_ref_code', v_candidate_code, true);
                PERFORM set_config('app.stock_note', 'Trừ kho do khôi phục đơn ' || v_candidate_code, true);

                UPDATE public.products
                SET stock_quantity = stock_quantity - v_prod_rec.deduct_qty
                WHERE id = v_prod_rec.resolved_product_id;
            END IF;
        END LOOP;
    END IF;

    IF array_length(v_affected_product_ids, 1) IS NOT NULL THEN
        FOR v_prod_id IN
            SELECT DISTINCT x
            FROM UNNEST(v_affected_product_ids) AS x
        LOOP
            PERFORM public.refresh_product_ordered_quantity(v_prod_id);
        END LOOP;
    END IF;

    PERFORM public.refresh_customer_order_stats(v_customer_id);

    DELETE FROM public.deleted_orders
    WHERE id = p_deleted_order_id;

    RETURN jsonb_build_object(
        'ok', true,
        'order_id', v_restored_order_id,
        'order_code', v_candidate_code,
        'stock_deducted', v_should_deduct_stock
    );
END;
$$;

REVOKE ALL ON FUNCTION public.restore_deleted_order(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.restore_deleted_order(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_bulk_delete_purchase_orders(
    p_po_ids UUID[],
    p_adjust_stock BOOLEAN DEFAULT false,
    p_delete_linked_vouchers BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_po_ids UUID[];
    v_deleted_count INTEGER := 0;
    v_adjusted_products INTEGER := 0;
    v_deleted_vouchers INTEGER := 0;
    v_prod RECORD;
    v_cv RECORD;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản trị (admin) mới được phép xóa hàng loạt phiếu nhập hàng';
    END IF;

    SELECT ARRAY_AGG(DISTINCT x)
    INTO v_po_ids
    FROM UNNEST(COALESCE(p_po_ids, ARRAY[]::UUID[])) AS x
    WHERE x IS NOT NULL;

    IF v_po_ids IS NULL OR COALESCE(array_length(v_po_ids, 1), 0) = 0 THEN
        RETURN jsonb_build_object(
            'deleted_count', 0,
            'adjusted_products', 0,
            'deleted_vouchers', 0
        );
    END IF;

    IF COALESCE(p_adjust_stock, false) THEN
        FOR v_prod IN
            SELECT
                po.id AS po_id,
                po.po_code,
                COALESCE(poi.product_id, p.id) AS resolved_product_id,
                SUM(
                    GREATEST(COALESCE(poi.quantity, 0), 0)
                    * GREATEST(COALESCE(poi.conversion_factor, 1), 0.01)
                ) AS revert_qty
            FROM public.purchase_order_items poi
            JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
            LEFT JOIN public.products p
                ON poi.product_id IS NULL
               AND NULLIF(TRIM(poi.sku), '') IS NOT NULL
               AND UPPER(p.sku) = UPPER(TRIM(poi.sku))
            WHERE poi.purchase_order_id = ANY(v_po_ids)
              AND COALESCE(po.stock_added, true) = true
              AND COALESCE(po.status, 'completed') <> 'cancelled'
              AND COALESCE(poi.product_id, p.id) IS NOT NULL
            GROUP BY po.id, po.po_code, COALESCE(poi.product_id, p.id)
        LOOP
            IF COALESCE(v_prod.revert_qty, 0) > 0 THEN
                PERFORM set_config('app.stock_movement_type', 'order_edit_adjust', true);
                PERFORM set_config('app.stock_ref_type', 'purchase_order', true);
                PERFORM set_config('app.stock_ref_id', v_prod.po_id::text, true);
                PERFORM set_config('app.stock_ref_code', COALESCE(v_prod.po_code, ''), true);
                PERFORM set_config('app.stock_note', 'Hoàn tác tồn kho do xóa phiếu nhập hàng loạt ' || COALESCE(v_prod.po_code, ''), true);

                UPDATE public.products
                SET stock_quantity = stock_quantity - v_prod.revert_qty
                WHERE id = v_prod.resolved_product_id;
                v_adjusted_products := v_adjusted_products + 1;
            END IF;
        END LOOP;
    END IF;

    IF COALESCE(p_delete_linked_vouchers, true) THEN
        FOR v_cv IN
            SELECT id
            FROM public.cash_vouchers
            WHERE purchase_order_id = ANY(v_po_ids)
            ORDER BY CASE WHEN voucher_type = 'receipt' THEN 0 ELSE 1 END, created_at DESC
        LOOP
            PERFORM public.delete_cash_voucher(v_cv.id);
            v_deleted_vouchers := v_deleted_vouchers + 1;
        END LOOP;
    END IF;

    PERFORM set_config('app.skip_po_delete_stock', '1', true);
    PERFORM set_config('app.skip_po_delete_vouchers', '1', true);
    DELETE FROM public.purchase_orders
    WHERE id = ANY(v_po_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
    PERFORM set_config('app.skip_po_delete_stock', '0', true);
    PERFORM set_config('app.skip_po_delete_vouchers', '0', true);

    RETURN jsonb_build_object(
        'deleted_count', v_deleted_count,
        'adjusted_products', v_adjusted_products,
        'deleted_vouchers', v_deleted_vouchers
    );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_bulk_delete_purchase_orders(UUID[], BOOLEAN, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_bulk_delete_purchase_orders(UUID[], BOOLEAN, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.recalculate_shop_metrics(
    p_sync_auto_vouchers BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_orders_updated INTEGER := 0;
    v_po_updated INTEGER := 0;
    v_customers_updated INTEGER := 0;
    v_products_updated INTEGER := 0;
    v_vouchers_synced INTEGER := 0;
    v_ord RECORD;
    v_po RECORD;
    v_net_paid NUMERIC(12, 2);
    v_has_vouchers BOOLEAN;
    v_next_paid NUMERIC(12, 2);
    v_next_is_paid BOOLEAN;
    v_next_status TEXT;
    v_base_code TEXT;
    v_voucher_code TEXT;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NOT NULL AND (v_role IS NULL OR v_role NOT IN ('manager', 'admin')) THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản lý (manager/admin) mới được phép chạy đối soát toàn hệ thống';
    END IF;

    PERFORM set_config('app.skip_order_voucher_sync', '1', true);
    PERFORM set_config('app.skip_po_voucher_sync', '1', true);

    WITH item_totals AS (
        SELECT
            oi.order_id,
            COALESCE(SUM(ROUND(oi.line_total, 0)), 0) AS calc_subtotal
        FROM public.order_items oi
        GROUP BY oi.order_id
    ),
    fee_totals AS (
        SELECT
            o.id AS order_id,
            COALESCE((
                SELECT SUM(GREATEST(COALESCE((f->>'amount')::NUMERIC(12, 2), 0), 0))
                FROM jsonb_array_elements(
                    CASE WHEN jsonb_typeof(o.extra_fees) = 'array' THEN o.extra_fees ELSE '[]'::jsonb END
                ) AS f
            ), 0) AS calc_extra_fee_total
        FROM public.orders o
    )
    UPDATE public.orders o
    SET
        subtotal = it.calc_subtotal,
        extra_fee_total = ft.calc_extra_fee_total,
        discount_amount = LEAST(GREATEST(COALESCE(o.discount_amount, 0), 0), it.calc_subtotal),
        total_amount = GREATEST(
            it.calc_subtotal - LEAST(GREATEST(COALESCE(o.discount_amount, 0), 0), it.calc_subtotal),
            0
        ) + COALESCE(o.shipping_fee, 0) + ft.calc_extra_fee_total
    FROM item_totals it
    JOIN fee_totals ft ON ft.order_id = it.order_id
    WHERE o.id = it.order_id;
    GET DIAGNOSTICS v_orders_updated = ROW_COUNT;

    DELETE FROM public.cash_vouchers cv
    USING public.orders o
    WHERE cv.order_id = o.id
      AND COALESCE(o.status, 'pending') = 'cancelled'
      AND cv.voucher_type = 'receipt'
      AND COALESCE(cv.is_auto_generated, false) = true
      AND NOT EXISTS (
          SELECT 1
          FROM public.cash_vouchers r
          WHERE r.order_id = o.id
            AND r.voucher_type = 'payment'
            AND r.category = 'customer_refund'
      );

    UPDATE public.orders
    SET paid_amount = 0, is_paid = false, paid_at = NULL, paid_by_email = ''
    WHERE COALESCE(status, 'pending') = 'cancelled'
      AND (COALESCE(paid_amount, 0) <> 0 OR COALESCE(is_paid, false) = true);

    FOR v_ord IN
        SELECT *
        FROM public.orders
        WHERE COALESCE(status, 'pending') <> 'cancelled'
    LOOP
        SELECT
            COALESCE(SUM(CASE
                WHEN voucher_type = 'receipt' AND category IN ('customer_debt', 'sales_income') THEN amount
                WHEN voucher_type = 'payment' AND category = 'customer_refund' THEN -amount
                ELSE 0
            END), 0),
            COUNT(*) > 0
        INTO v_net_paid, v_has_vouchers
        FROM public.cash_vouchers
        WHERE order_id = v_ord.id;

        IF v_has_vouchers THEN
            v_next_paid := LEAST(GREATEST(v_ord.total_amount, 0), GREATEST(ROUND(v_net_paid, 0), 0));
            v_next_is_paid := (v_ord.total_amount = 0 AND v_ord.is_paid) OR (v_ord.total_amount > 0 AND v_next_paid >= v_ord.total_amount);
            v_next_status := CASE
                WHEN COALESCE(v_ord.is_confirmed, false) AND COALESCE(v_ord.is_delivered, false) AND v_next_is_paid THEN 'completed'
                WHEN v_ord.status = 'shipping' AND COALESCE(v_ord.is_confirmed, false) THEN 'shipping'
                WHEN COALESCE(v_ord.is_confirmed, false) THEN 'confirmed'
                ELSE 'pending'
            END;

            UPDATE public.orders
            SET
                paid_amount = v_next_paid,
                is_paid = v_next_is_paid,
                paid_at = CASE WHEN v_next_paid > 0 THEN COALESCE(paid_at, NOW()) ELSE NULL END,
                status = v_next_status
            WHERE id = v_ord.id
              AND (
                  paid_amount IS DISTINCT FROM v_next_paid
                  OR is_paid IS DISTINCT FROM v_next_is_paid
                  OR status IS DISTINCT FROM v_next_status
              );
        ELSIF COALESCE(v_ord.is_paid, false) = true THEN
            UPDATE public.orders
            SET paid_amount = GREATEST(total_amount, 0)
            WHERE id = v_ord.id
              AND paid_amount IS DISTINCT FROM GREATEST(total_amount, 0);

            IF COALESCE(p_sync_auto_vouchers, true) = true AND COALESCE(v_ord.total_amount, 0) > 0 THEN
                v_base_code := 'PT-AUTO-' || COALESCE(NULLIF(UPPER(TRIM(v_ord.order_code)), ''), UPPER(LEFT(v_ord.id::text, 8)));
                v_voucher_code := v_base_code;
                IF EXISTS (SELECT 1 FROM public.cash_vouchers WHERE voucher_code = v_voucher_code) THEN
                    v_voucher_code := v_base_code || '-' || UPPER(LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 4));
                END IF;
                INSERT INTO public.cash_vouchers (
                    voucher_code, voucher_type, category, amount, payment_method,
                    customer_id, order_id, related_code, counterparty_name,
                    note, voucher_date, created_by_email, is_auto_generated
                )
                VALUES (
                    v_voucher_code,
                    'receipt',
                    'sales_income',
                    v_ord.total_amount,
                    CASE WHEN LOWER(TRIM(COALESCE(v_ord.payment_method, ''))) IN ('cash', 'cod') THEN 'cash' ELSE 'transfer' END,
                    v_ord.customer_id,
                    v_ord.id,
                    COALESCE(TRIM(v_ord.order_code), ''),
                    COALESCE(NULLIF(TRIM(v_ord.customer_name), ''), NULLIF(TRIM(v_ord.phone), ''), 'Khách lẻ'),
                    'Thu tiền bán hàng đơn ' || COALESCE(NULLIF(TRIM(v_ord.order_code), ''), v_ord.id::text),
                    COALESCE(v_ord.paid_at, v_ord.created_at, NOW()),
                    COALESCE(NULLIF(TRIM(v_ord.paid_by_email), ''), NULLIF(TRIM(v_ord.confirmed_by_email), ''), ''),
                    true
                );
                v_vouchers_synced := v_vouchers_synced + 1;
            END IF;
        END IF;
    END LOOP;

    WITH po_item_totals AS (
        SELECT
            poi.purchase_order_id,
            COUNT(*)::INTEGER AS calc_item_count,
            COALESCE(SUM(poi.line_total), 0) AS calc_items_total
        FROM public.purchase_order_items poi
        GROUP BY poi.purchase_order_id
    ),
    po_fee_totals AS (
        SELECT
            po.id AS po_id,
            COALESCE((
                SELECT SUM(GREATEST(COALESCE((f->>'amount')::NUMERIC(12, 2), 0), 0))
                FROM jsonb_array_elements(
                    CASE WHEN jsonb_typeof(po.extra_fees) = 'array' THEN po.extra_fees ELSE '[]'::jsonb END
                ) AS f
            ), 0) AS calc_extra_fee_total
        FROM public.purchase_orders po
    )
    UPDATE public.purchase_orders po
    SET
        item_count = pit.calc_item_count,
        extra_fee_total = pft.calc_extra_fee_total,
        total_amount = pit.calc_items_total + pft.calc_extra_fee_total
    FROM po_item_totals pit
    JOIN po_fee_totals pft ON pft.po_id = pit.purchase_order_id
    WHERE po.id = pit.purchase_order_id;
    GET DIAGNOSTICS v_po_updated = ROW_COUNT;

    DELETE FROM public.cash_vouchers cv
    USING public.purchase_orders po
    WHERE cv.purchase_order_id = po.id
      AND COALESCE(po.status, 'completed') = 'cancelled'
      AND cv.voucher_type = 'payment'
      AND COALESCE(cv.is_auto_generated, false) = true
      AND NOT EXISTS (
          SELECT 1
          FROM public.cash_vouchers r
          WHERE r.purchase_order_id = po.id
            AND r.voucher_type = 'receipt'
            AND r.category = 'supplier_refund'
      );

    UPDATE public.purchase_orders
    SET paid_amount = 0, is_paid = false
    WHERE COALESCE(status, 'completed') = 'cancelled'
      AND (COALESCE(paid_amount, 0) <> 0 OR COALESCE(is_paid, false) = true);

    FOR v_po IN
        SELECT *
        FROM public.purchase_orders
        WHERE COALESCE(status, 'completed') <> 'cancelled'
    LOOP
        SELECT
            COALESCE(SUM(CASE
                WHEN voucher_type = 'payment' AND category IN ('purchase_expense', 'supplier_debt') THEN amount
                WHEN voucher_type = 'receipt' AND category = 'supplier_refund' THEN -amount
                ELSE 0
            END), 0),
            COUNT(*) > 0
        INTO v_net_paid, v_has_vouchers
        FROM public.cash_vouchers
        WHERE purchase_order_id = v_po.id;

        IF v_has_vouchers THEN
            v_next_paid := LEAST(GREATEST(v_po.total_amount, 0), GREATEST(ROUND(v_net_paid, 0), 0));
            v_next_is_paid := (v_po.total_amount = 0 AND v_po.is_paid) OR (v_po.total_amount > 0 AND v_next_paid >= v_po.total_amount);
            v_next_status := CASE
                WHEN COALESCE(v_po.is_confirmed, false) AND COALESCE(v_po.is_delivered, false) AND v_next_is_paid THEN 'completed'
                WHEN COALESCE(v_po.is_confirmed, false) OR COALESCE(v_po.is_delivered, false) OR v_next_is_paid OR v_next_paid > 0 THEN 'confirmed'
                ELSE 'pending'
            END;

            UPDATE public.purchase_orders
            SET
                paid_amount = v_next_paid,
                is_paid = v_next_is_paid,
                is_confirmed = CASE WHEN v_next_paid > 0 OR v_next_is_paid THEN true ELSE is_confirmed END,
                status = v_next_status
            WHERE id = v_po.id
              AND (
                  paid_amount IS DISTINCT FROM v_next_paid
                  OR is_paid IS DISTINCT FROM v_next_is_paid
                  OR status IS DISTINCT FROM v_next_status
              );
        ELSIF COALESCE(v_po.is_paid, false) = true THEN
            UPDATE public.purchase_orders
            SET paid_amount = GREATEST(total_amount, 0)
            WHERE id = v_po.id
              AND paid_amount IS DISTINCT FROM GREATEST(total_amount, 0);

            IF COALESCE(p_sync_auto_vouchers, true) = true AND COALESCE(v_po.total_amount, 0) > 0 THEN
                v_base_code := 'PC-NH-' || COALESCE(NULLIF(UPPER(TRIM(v_po.po_code)), ''), UPPER(LEFT(v_po.id::text, 8)));
                v_voucher_code := v_base_code;
                IF EXISTS (SELECT 1 FROM public.cash_vouchers WHERE voucher_code = v_voucher_code) THEN
                    v_voucher_code := v_base_code || '-' || UPPER(LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 4));
                END IF;
                INSERT INTO public.cash_vouchers (
                    voucher_code, voucher_type, category, amount, payment_method,
                    supplier_id, purchase_order_id, related_code, counterparty_name,
                    note, voucher_date, created_by_email, is_auto_generated
                )
                VALUES (
                    v_voucher_code,
                    'payment',
                    'purchase_expense',
                    v_po.total_amount,
                    CASE WHEN LOWER(TRIM(COALESCE(v_po.payment_method, ''))) = 'transfer' THEN 'transfer' ELSE 'cash' END,
                    v_po.supplier_id,
                    v_po.id,
                    COALESCE(TRIM(v_po.po_code), ''),
                    COALESCE(NULLIF(TRIM(v_po.supplier_name), ''), 'Nhà cung cấp'),
                    'Thanh toán khi nhập phiếu ' || COALESCE(NULLIF(TRIM(v_po.po_code), ''), v_po.id::text),
                    COALESCE(v_po.imported_at, NOW()),
                    COALESCE(TRIM(v_po.created_by_email), ''),
                    true
                );
                v_vouchers_synced := v_vouchers_synced + 1;
            END IF;
        END IF;
    END LOOP;

    WITH cust_stats AS (
        SELECT
            o.customer_id,
            COUNT(*)::INTEGER AS total_orders,
            COALESCE(SUM(o.total_amount), 0) AS total_spent,
            MAX(o.created_at) AS last_order_at
        FROM public.orders o
        WHERE o.customer_id IS NOT NULL
          AND COALESCE(o.status, 'pending') <> 'cancelled'
        GROUP BY o.customer_id
    )
    UPDATE public.customers c
    SET
        total_orders = COALESCE(cs.total_orders, 0),
        total_spent = COALESCE(cs.total_spent, 0),
        last_order_at = cs.last_order_at
    FROM (
        SELECT
            c2.id AS customer_id,
            COALESCE(s.total_orders, 0) AS total_orders,
            COALESCE(s.total_spent, 0) AS total_spent,
            s.last_order_at
        FROM public.customers c2
        LEFT JOIN cust_stats s ON s.customer_id = c2.id
    ) cs
    WHERE c.id = cs.customer_id
      AND (
          c.total_orders IS DISTINCT FROM cs.total_orders
          OR c.total_spent IS DISTINCT FROM cs.total_spent
          OR c.last_order_at IS DISTINCT FROM cs.last_order_at
      );
    GET DIAGNOSTICS v_customers_updated = ROW_COUNT;

    WITH ordered_stats AS (
        SELECT
            oi.product_id,
            COALESCE(SUM(oi.quantity * GREATEST(COALESCE(oi.conversion_factor, 1), 0.01)), 0) AS qty_ordered
        FROM public.order_items oi
        JOIN public.orders o ON o.id = oi.order_id
        WHERE oi.product_id IS NOT NULL
          AND COALESCE(o.is_delivered, false) = false
          AND COALESCE(o.status, 'pending') NOT IN ('completed', 'cancelled')
        GROUP BY oi.product_id
    )
    UPDATE public.products p
    SET ordered_quantity = GREATEST(COALESCE(os.qty_ordered, 0), 0)
    FROM (
        SELECT p2.id AS product_id, COALESCE(s.qty_ordered, 0) AS qty_ordered
        FROM public.products p2
        LEFT JOIN ordered_stats s ON s.product_id = p2.id
    ) os
    WHERE p.id = os.product_id
      AND p.ordered_quantity IS DISTINCT FROM GREATEST(COALESCE(os.qty_ordered, 0), 0);
    GET DIAGNOSTICS v_products_updated = ROW_COUNT;

    PERFORM set_config('app.skip_order_voucher_sync', '0', true);
    PERFORM set_config('app.skip_po_voucher_sync', '0', true);

    RETURN jsonb_build_object(
        'orders_recalculated', v_orders_updated,
        'purchase_orders_recalculated', v_po_updated,
        'customers_recalculated', v_customers_updated,
        'products_ordered_recalculated', v_products_updated,
        'vouchers_synced', v_vouchers_synced
    );
END;
$$;

REVOKE ALL ON FUNCTION public.recalculate_shop_metrics(BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recalculate_shop_metrics(BOOLEAN) TO authenticated;

-- ============================================================================
-- 08A. RPC đối soát số liệu toàn hệ thống (recalculate_shop_metrics)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.recalculate_shop_metrics()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_products_updated INTEGER := 0;
    v_orders_updated INTEGER := 0;
    v_customers_updated INTEGER := 0;
    v_purchase_orders_updated INTEGER := 0;
BEGIN
    v_role := public.current_app_role();
    IF auth.uid() IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản lý (manager/admin) mới được phép đối soát số liệu toàn hệ thống';
    END IF;

    WITH normalized_orders AS (
        SELECT
            id,
            CASE
                WHEN COALESCE(status, 'pending') = 'cancelled' THEN 0::NUMERIC(12, 2)
                WHEN COALESCE(is_paid, false) = true THEN GREATEST(COALESCE(total_amount, 0), 0)
                ELSE LEAST(GREATEST(COALESCE(paid_amount, 0), 0), GREATEST(COALESCE(total_amount, 0), 0))
            END AS next_paid_amount,
            CASE
                WHEN COALESCE(status, 'pending') = 'cancelled' THEN false
                WHEN COALESCE(is_paid, false) = true THEN true
                WHEN COALESCE(total_amount, 0) > 0 AND LEAST(GREATEST(COALESCE(paid_amount, 0), 0), GREATEST(COALESCE(total_amount, 0), 0)) >= COALESCE(total_amount, 0) THEN true
                ELSE false
            END AS next_is_paid
        FROM public.orders
    )
    UPDATE public.orders o
    SET
        paid_amount = n.next_paid_amount,
        is_paid = n.next_is_paid,
        status = CASE
            WHEN COALESCE(o.status, 'pending') = 'cancelled' THEN 'cancelled'
            WHEN COALESCE(o.is_confirmed, false) AND COALESCE(o.is_delivered, false) AND n.next_is_paid THEN 'completed'
            WHEN COALESCE(o.status, 'pending') = 'completed' AND (NOT COALESCE(o.is_delivered, false) OR NOT n.next_is_paid) THEN
                CASE WHEN COALESCE(o.is_confirmed, false) THEN 'confirmed' ELSE 'pending' END
            ELSE o.status
        END
    FROM normalized_orders n
    WHERE o.id = n.id
      AND (
          o.paid_amount IS DISTINCT FROM n.next_paid_amount
          OR o.is_paid IS DISTINCT FROM n.next_is_paid
          OR (
              COALESCE(o.status, 'pending') <> 'cancelled'
              AND (
                  (COALESCE(o.is_confirmed, false) AND COALESCE(o.is_delivered, false) AND n.next_is_paid AND o.status <> 'completed')
                  OR (o.status = 'completed' AND (NOT COALESCE(o.is_delivered, false) OR NOT n.next_is_paid))
              )
          )
      );
    GET DIAGNOSTICS v_orders_updated = ROW_COUNT;

    WITH ordered_agg AS (
        SELECT
            COALESCE(oi.product_id, p.id) AS resolved_product_id,
            GREATEST(
                COALESCE(SUM(oi.quantity * GREATEST(COALESCE(oi.conversion_factor, 1), 0.01)), 0),
                0
            )::NUMERIC(12, 2) AS qty_ordered
        FROM public.order_items oi
        JOIN public.orders o ON o.id = oi.order_id
        LEFT JOIN public.products p
            ON oi.product_id IS NULL
           AND NULLIF(TRIM(oi.sku), '') IS NOT NULL
           AND UPPER(p.sku) = UPPER(TRIM(oi.sku))
        WHERE COALESCE(o.is_delivered, false) = false
          AND COALESCE(o.status, 'pending') NOT IN ('completed', 'cancelled')
          AND COALESCE(oi.product_id, p.id) IS NOT NULL
        GROUP BY COALESCE(oi.product_id, p.id)
    )
    UPDATE public.products pr
    SET ordered_quantity = COALESCE(agg.qty_ordered, 0)
    FROM (
        SELECT p2.id, COALESCE(oa.qty_ordered, 0) AS qty_ordered
        FROM public.products p2
        LEFT JOIN ordered_agg oa ON oa.resolved_product_id = p2.id
    ) agg
    WHERE pr.id = agg.id
      AND pr.ordered_quantity IS DISTINCT FROM agg.qty_ordered;
    GET DIAGNOSTICS v_products_updated = ROW_COUNT;

    WITH cust_agg AS (
        SELECT
            customer_id,
            COUNT(*)::INTEGER AS cnt,
            COALESCE(SUM(total_amount), 0)::NUMERIC(12, 2) AS spent,
            MAX(created_at) AS last_at
        FROM public.orders
        WHERE customer_id IS NOT NULL
          AND COALESCE(status, 'pending') <> 'cancelled'
        GROUP BY customer_id
    )
    UPDATE public.customers c
    SET
        total_orders = COALESCE(ca.cnt, 0),
        total_spent = COALESCE(ca.spent, 0),
        last_order_at = ca.last_at
    FROM (
        SELECT c2.id, ca2.cnt, ca2.spent, ca2.last_at
        FROM public.customers c2
        LEFT JOIN cust_agg ca2 ON ca2.customer_id = c2.id
    ) ca
    WHERE c.id = ca.id
      AND (
          c.total_orders IS DISTINCT FROM COALESCE(ca.cnt, 0)
          OR c.total_spent IS DISTINCT FROM COALESCE(ca.spent, 0)
          OR c.last_order_at IS DISTINCT FROM ca.last_at
      );
    GET DIAGNOSTICS v_customers_updated = ROW_COUNT;

    UPDATE public.purchase_orders
    SET
        paid_amount = LEAST(GREATEST(COALESCE(paid_amount, 0), 0), GREATEST(COALESCE(total_amount, 0), 0)),
        is_paid = CASE
            WHEN COALESCE(total_amount, 0) <= 0 THEN true
            ELSE LEAST(GREATEST(COALESCE(paid_amount, 0), 0), GREATEST(COALESCE(total_amount, 0), 0)) >= COALESCE(total_amount, 0)
        END
    WHERE paid_amount IS DISTINCT FROM LEAST(GREATEST(COALESCE(paid_amount, 0), 0), GREATEST(COALESCE(total_amount, 0), 0))
       OR is_paid IS DISTINCT FROM CASE
            WHEN COALESCE(total_amount, 0) <= 0 THEN true
            ELSE LEAST(GREATEST(COALESCE(paid_amount, 0), 0), GREATEST(COALESCE(total_amount, 0), 0)) >= COALESCE(total_amount, 0)
        END;
    GET DIAGNOSTICS v_purchase_orders_updated = ROW_COUNT;

    RETURN jsonb_build_object(
        'products_updated', v_products_updated,
        'orders_updated', v_orders_updated,
        'customers_updated', v_customers_updated,
        'purchase_orders_updated', v_purchase_orders_updated,
        'recalculated_at', NOW()
    );
END;
$$;

REVOKE ALL ON FUNCTION public.recalculate_shop_metrics() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recalculate_shop_metrics() TO authenticated;

-- ============================================================================
-- 08B. Cài đặt thông tin cửa hàng & mẫu in (shop_settings)
-- ============================================================================
CREATE TABLE public.shop_settings (
    id TEXT PRIMARY KEY DEFAULT 'default',
    settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_shop_settings_updated_at
    BEFORE UPDATE ON public.shop_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.shop_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read shop settings"
    ON public.shop_settings
    FOR SELECT
    TO anon, authenticated
    USING (true);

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

-- ============================================================================
-- 09. Kho lưu trữ ảnh sản phẩm Supabase Storage (bucket: product-images)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'product-images',
    'product-images',
    true,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public read product images" ON storage.objects;
DROP POLICY IF EXISTS "Admin upload product images" ON storage.objects;
DROP POLICY IF EXISTS "Admin update product images" ON storage.objects;
DROP POLICY IF EXISTS "Admin delete product images" ON storage.objects;

CREATE POLICY "Public read product images"
    ON storage.objects FOR SELECT
    TO anon, authenticated
    USING (bucket_id = 'product-images');

CREATE POLICY "Admin upload product images"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'product-images'
        AND public.current_app_role() IN ('manager', 'admin')
    );

CREATE POLICY "Admin update product images"
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'product-images'
        AND public.current_app_role() IN ('manager', 'admin')
    )
    WITH CHECK (
        bucket_id = 'product-images'
        AND public.current_app_role() IN ('manager', 'admin')
    );

CREATE POLICY "Admin delete product images"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'product-images'
        AND public.current_app_role() IN ('manager', 'admin')
    );

-- ============================================================================
-- 10. Bật Supabase Realtime cho 6 bảng đồng bộ tức thì
-- ============================================================================
DO $$
DECLARE
    v_tbl TEXT;
    v_tables TEXT[] := ARRAY[
        'orders',
        'order_items',
        'deleted_orders',
        'products',
        'cash_vouchers',
        'customers'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_tables
    LOOP
        IF EXISTS (
            SELECT 1
            FROM pg_tables
            WHERE schemaname = 'public'
              AND tablename = v_tbl
        ) AND NOT EXISTS (
            SELECT 1
            FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = v_tbl
        ) THEN
            EXECUTE format(
                'ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',
                v_tbl
            );
        END IF;
    END LOOP;
END
$$;

