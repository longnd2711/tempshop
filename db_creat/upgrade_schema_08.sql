-- ============================================================================
-- Văn Phòng Phẩm Hương Long - Nâng cấp Cơ sở dữ liệu (Upgrade Schema 08)
-- Chức năng:
--   1. Hệ thống nhiều bảng giá bán buôn (price_tiers, product_tier_prices)
--      và gán bảng giá mặc định theo khách hàng (customers.default_price_tier_id).
--   2. Phân loại đơn bán lẻ / bán buôn (orders.order_type, price_tier_id, price_tier_name)
--      và hệ số quy đổi + chiết khấu dòng trên order_items.
--   3. Tự động trừ tồn kho (products.stock_quantity) khi tạo/cập nhật đơn hàng
--      và tự động hoàn trả tồn kho khi hủy đơn (tránh trừ/hoàn trùng qua stock_deducted).
--   4. RPC create_wholesale_order dành riêng cho Manager & Admin.
--   5. Cập nhật admin_bulk_delete_orders nhân hệ số quy đổi khi hoàn kho.
-- LƯU Ý: An toàn khi chạy trên DB đang có dữ liệu thật (không DROP bảng).
-- ============================================================================

-- 1. Bảng Danh mục Bảng giá (price_tiers)
CREATE TABLE IF NOT EXISTS public.price_tiers (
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

DROP TRIGGER IF EXISTS trg_price_tiers_updated_at ON public.price_tiers;
CREATE TRIGGER trg_price_tiers_updated_at
    BEFORE UPDATE ON public.price_tiers
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.price_tiers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff, Manager and Admin read price_tiers" ON public.price_tiers;
CREATE POLICY "Staff, Manager and Admin read price_tiers"
    ON public.price_tiers FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('staff', 'manager', 'admin'));

DROP POLICY IF EXISTS "Manager and Admin full access on price_tiers" ON public.price_tiers;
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

-- 2. Bảng Giá riêng theo từng Sản phẩm & Bảng giá (product_tier_prices)
CREATE TABLE IF NOT EXISTS public.product_tier_prices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    price_tier_id UUID NOT NULL REFERENCES public.price_tiers(id) ON DELETE CASCADE,
    price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (price >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (product_id, price_tier_id)
);

CREATE INDEX IF NOT EXISTS idx_product_tier_prices_product ON public.product_tier_prices(product_id);
CREATE INDEX IF NOT EXISTS idx_product_tier_prices_tier ON public.product_tier_prices(price_tier_id);

DROP TRIGGER IF EXISTS trg_product_tier_prices_updated_at ON public.product_tier_prices;
CREATE TRIGGER trg_product_tier_prices_updated_at
    BEFORE UPDATE ON public.product_tier_prices
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.product_tier_prices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff, Manager and Admin read product_tier_prices" ON public.product_tier_prices;
CREATE POLICY "Staff, Manager and Admin read product_tier_prices"
    ON public.product_tier_prices FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('staff', 'manager', 'admin'));

DROP POLICY IF EXISTS "Manager and Admin full access on product_tier_prices" ON public.product_tier_prices;
CREATE POLICY "Manager and Admin full access on product_tier_prices"
    ON public.product_tier_prices FOR ALL
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'))
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

-- 3. Bổ sung cột mở rộng cho customers, orders, order_items
ALTER TABLE public.customers
    ADD COLUMN IF NOT EXISTS default_price_tier_id UUID REFERENCES public.price_tiers(id) ON DELETE SET NULL;

ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS order_type TEXT NOT NULL DEFAULT 'retail',
    ADD COLUMN IF NOT EXISTS price_tier_id UUID REFERENCES public.price_tiers(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS price_tier_name TEXT,
    ADD COLUMN IF NOT EXISTS stock_deducted BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'orders_order_type_check'
          AND conrelid = 'public.orders'::regclass
    ) THEN
        ALTER TABLE public.orders
            ADD CONSTRAINT orders_order_type_check CHECK (order_type IN ('retail', 'wholesale'));
    END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_orders_order_type ON public.orders(order_type);

ALTER TABLE public.order_items
    ADD COLUMN IF NOT EXISTS conversion_factor NUMERIC(10, 2) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;

-- 4. Cập nhật hàm tính ordered_quantity có xét đến conversion_factor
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

-- 5. Trigger tự động hoàn kho khi hủy đơn (hoặc trừ lại nếu mở lại đơn đã hủy)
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

DROP TRIGGER IF EXISTS trg_orders_stock_on_status_change ON public.orders;
CREATE TRIGGER trg_orders_stock_on_status_change
    BEFORE UPDATE OF status ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_orders_stock_on_status_change();

-- 6. Cập nhật create_public_order: tự động trừ stock_quantity khi tạo đơn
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
    p_extra_fees JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_order_id UUID;
    v_customer_id UUID;
    v_created_at TIMESTAMPTZ;
    v_item JSONB;
    v_fee JSONB;
    v_fee_label TEXT;
    v_fee_amount NUMERIC(12, 2);
    v_clean_extra_fees JSONB := '[]'::jsonb;
    v_extra_fee_total NUMERIC(12, 2) := 0;
    v_product_id UUID;
    v_raw_product_id TEXT;
    v_item_sku TEXT;
    v_unit_price NUMERIC(12, 2);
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
    v_role TEXT;
    v_is_staff BOOLEAN := false;
    v_is_confirmed BOOLEAN := false;
    v_is_delivered BOOLEAN := false;
    v_is_paid BOOLEAN := false;
    v_paid_amount NUMERIC(12, 2) := 0;
    v_status TEXT := 'pending';
    v_stock_deducted BOOLEAN := false;
BEGIN
    IF COALESCE(TRIM(p_order_code), '') = '' THEN
        RAISE EXCEPTION 'Thiếu mã đơn hàng';
    END IF;

    v_clean_phone := REGEXP_REPLACE(COALESCE(TRIM(p_phone), ''), '[\s.-]', '', 'g');
    v_clean_name := COALESCE(TRIM(p_customer_name), '');
    v_clean_address := COALESCE(TRIM(p_address), '');
    v_role := public.current_app_role();
    v_is_staff := auth.uid() IS NOT NULL AND v_role IN ('staff', 'manager', 'admin');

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
    END IF;

    v_total_amount := GREATEST(v_subtotal - v_discount, 0) + v_extra_fee_total;
    v_paid_amount := CASE WHEN v_is_paid THEN v_total_amount ELSE 0 END;
    v_stock_deducted := (v_status <> 'cancelled');

    IF v_clean_phone <> '' THEN
        INSERT INTO public.customers (
            phone, full_name, default_address, total_orders, total_spent, last_order_at
        )
        VALUES (
            v_clean_phone,
            CASE WHEN v_clean_name = 'Khách lẻ' THEN '' ELSE v_clean_name END,
            CASE WHEN v_clean_address IN ('Tại quầy', 'Nhận tại CT2.1111') THEN '' ELSE v_clean_address END,
            1,
            v_total_amount,
            NOW()
        )
        ON CONFLICT (phone) DO UPDATE SET
            full_name = COALESCE(
                NULLIF(CASE WHEN EXCLUDED.full_name = 'Khách lẻ' THEN '' ELSE EXCLUDED.full_name END, ''),
                public.customers.full_name
            ),
            default_address = COALESCE(
                NULLIF(EXCLUDED.default_address, ''),
                public.customers.default_address
            ),
            total_orders = public.customers.total_orders + 1,
            total_spent = public.customers.total_spent + v_total_amount,
            last_order_at = NOW()
        RETURNING id INTO v_customer_id;
    END IF;

    INSERT INTO public.orders (
        order_code, customer_id, customer_name, phone, delivery_method, address, note,
        payment_method, subtotal, discount_amount, shipping_fee, extra_fees, extra_fee_total,
        total_amount, paid_amount, status, is_confirmed, is_delivered, is_paid,
        confirmed_at, delivered_at, paid_at, order_type, stock_deducted
    )
    VALUES (
        TRIM(p_order_code),
        v_customer_id,
        v_clean_name,
        v_clean_phone,
        p_delivery_method,
        v_clean_address,
        COALESCE(TRIM(p_note), ''),
        COALESCE(NULLIF(TRIM(p_payment_method), ''), 'transfer'),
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
        v_is_paid,
        CASE WHEN v_is_confirmed THEN NOW() ELSE NULL END,
        CASE WHEN v_is_delivered THEN NOW() ELSE NULL END,
        CASE WHEN v_is_paid THEN NOW() ELSE NULL END,
        'retail',
        v_stock_deducted
    )
    RETURNING id, created_at INTO v_order_id, v_created_at;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_raw_product_id := NULLIF(TRIM(COALESCE(v_item->>'product_id', '')), '');
        v_item_sku := COALESCE(TRIM(v_item->>'sku'), '');
        v_product_id := NULL;
        IF v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
            SELECT id INTO v_product_id FROM public.products WHERE id = v_raw_product_id::UUID;
        END IF;
        IF v_product_id IS NULL AND v_item_sku <> '' THEN
            SELECT id INTO v_product_id FROM public.products WHERE UPPER(sku) = UPPER(v_item_sku) LIMIT 1;
        END IF;

        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 1);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::NUMERIC(10, 2), 1), 0.01);
        v_disc_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_disc_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        v_line_total := v_unit_price * v_quantity;

        INSERT INTO public.order_items (
            order_id, product_id, sku, product_name, variant, unit,
            unit_price, quantity, conversion_factor, discount_percent, discount_amount,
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
        'stock_deducted', v_stock_deducted
    );
END;
$$;

-- 7. Cập nhật update_public_order: hoàn kho dòng cũ (nếu đã trừ) và trừ kho dòng mới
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
    p_extra_fees JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_role TEXT;
    v_target_order_id UUID;
    v_prev_is_paid BOOLEAN := false;
    v_prev_paid_amount NUMERIC(12, 2) := 0;
    v_prev_stock_deducted BOOLEAN := false;
    v_prev_prod RECORD;
    v_item JSONB;
    v_fee JSONB;
    v_fee_label TEXT;
    v_fee_amount NUMERIC(12, 2);
    v_clean_extra_fees JSONB := '[]'::jsonb;
    v_extra_fee_total NUMERIC(12, 2) := 0;
    v_product_id UUID;
    v_raw_product_id TEXT;
    v_item_sku TEXT;
    v_unit_price NUMERIC(12, 2);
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
        SELECT id, is_paid, paid_amount, COALESCE(stock_deducted, false)
        INTO v_target_order_id, v_prev_is_paid, v_prev_paid_amount, v_prev_stock_deducted
        FROM public.orders
        WHERE id = p_order_id;
    END IF;

    IF v_target_order_id IS NULL AND COALESCE(TRIM(p_order_code), '') <> '' THEN
        SELECT id, is_paid, paid_amount, COALESCE(stock_deducted, false)
        INTO v_target_order_id, v_prev_is_paid, v_prev_paid_amount, v_prev_stock_deducted
        FROM public.orders
        WHERE order_code = TRIM(p_order_code);
    END IF;

    IF v_target_order_id IS NULL THEN
        RAISE EXCEPTION 'Không tìm thấy đơn hàng cần cập nhật';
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
    v_paid_amount := CASE
        WHEN v_is_paid THEN v_total_amount
        WHEN v_prev_is_paid AND NOT v_is_paid THEN 0
        ELSE LEAST(v_total_amount, GREATEST(COALESCE(v_prev_paid_amount, 0), 0))
    END;
    v_next_stock_deducted := (v_status <> 'cancelled');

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
        customer_name = COALESCE(TRIM(p_customer_name), ''),
        phone = REGEXP_REPLACE(COALESCE(TRIM(p_phone), ''), '[\s.-]', '', 'g'),
        delivery_method = p_delivery_method,
        address = COALESCE(TRIM(p_address), ''),
        note = COALESCE(TRIM(p_note), ''),
        payment_method = COALESCE(NULLIF(TRIM(p_payment_method), ''), 'transfer'),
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
        IF v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
            SELECT id INTO v_product_id FROM public.products WHERE id = v_raw_product_id::UUID;
        END IF;
        IF v_product_id IS NULL AND v_item_sku <> '' THEN
            SELECT id INTO v_product_id FROM public.products WHERE UPPER(sku) = UPPER(v_item_sku) LIMIT 1;
        END IF;

        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 1);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::NUMERIC(10, 2), 1), 0.01);
        v_disc_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_disc_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        v_line_total := v_unit_price * v_quantity;

        INSERT INTO public.order_items (
            order_id, product_id, sku, product_name, variant, unit,
            unit_price, quantity, conversion_factor, discount_percent, discount_amount,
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

-- 8. RPC Xuất bán buôn dành riêng cho Manager & Admin (create_wholesale_order)
DROP FUNCTION IF EXISTS public.create_wholesale_order(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, NUMERIC, JSONB, NUMERIC, BOOLEAN);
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
    v_order_id UUID;
    v_created_at TIMESTAMPTZ;
    v_customer_id UUID := NULL;
    v_tier_id UUID := NULL;
    v_tier_name TEXT := COALESCE(TRIM(p_price_tier_name), '');
    v_clean_phone TEXT;
    v_clean_name TEXT;
    v_clean_address TEXT;
    v_item JSONB;
    v_fee JSONB;
    v_fee_label TEXT;
    v_fee_amount NUMERIC(12, 2);
    v_clean_extra_fees JSONB := '[]'::jsonb;
    v_extra_fee_total NUMERIC(12, 2) := 0;
    v_product_id UUID;
    v_raw_product_id TEXT;
    v_item_sku TEXT;
    v_unit_price NUMERIC(12, 2);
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
    v_status := CASE WHEN v_is_delivered THEN 'completed' ELSE 'confirmed' END;

    v_paid_amount := CASE
        WHEN p_paid_amount IS NULL THEN CASE WHEN v_is_delivered THEN v_total_amount ELSE 0 END
        ELSE LEAST(v_total_amount, GREATEST(p_paid_amount, 0))
    END;
    v_is_paid := CASE
        WHEN v_total_amount = 0 THEN v_is_delivered
        ELSE v_paid_amount >= v_total_amount
    END;

    v_clean_phone := REGEXP_REPLACE(COALESCE(TRIM(p_phone), ''), '[\s.-]', '', 'g');
    v_clean_name := COALESCE(NULLIF(TRIM(p_customer_name), ''), 'Khách sỉ');
    v_clean_address := COALESCE(TRIM(p_address), '');

    IF p_customer_id IS NOT NULL THEN
        SELECT id INTO v_customer_id FROM public.customers WHERE id = p_customer_id;
        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET
                total_orders = total_orders + 1,
                total_spent = total_spent + v_total_amount,
                last_order_at = NOW()
            WHERE id = v_customer_id;
        END IF;
    END IF;

    IF v_customer_id IS NULL AND v_clean_phone <> '' THEN
        INSERT INTO public.customers (
            phone, full_name, default_address, customer_group, default_price_tier_id,
            total_orders, total_spent, last_order_at
        )
        VALUES (
            v_clean_phone,
            CASE WHEN v_clean_name = 'Khách sỉ' THEN '' ELSE v_clean_name END,
            CASE WHEN v_clean_address IN ('Tại quầy', 'Nhận tại kho / quầy') THEN '' ELSE v_clean_address END,
            'Khách sỉ',
            v_tier_id,
            1,
            v_total_amount,
            NOW()
        )
        ON CONFLICT (phone) DO UPDATE SET
            full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.customers.full_name),
            default_address = COALESCE(NULLIF(EXCLUDED.default_address, ''), public.customers.default_address),
            default_price_tier_id = COALESCE(public.customers.default_price_tier_id, v_tier_id),
            total_orders = public.customers.total_orders + 1,
            total_spent = public.customers.total_spent + v_total_amount,
            last_order_at = NOW()
        RETURNING id INTO v_customer_id;
    END IF;

    INSERT INTO public.orders (
        order_code, customer_id, customer_name, phone, delivery_method, address, note,
        payment_method, subtotal, discount_amount, shipping_fee, extra_fees, extra_fee_total,
        total_amount, paid_amount, status, is_confirmed, is_delivered, is_paid,
        confirmed_at, delivered_at, paid_at,
        order_type, price_tier_id, price_tier_name, stock_deducted
    )
    VALUES (
        TRIM(p_order_code),
        v_customer_id,
        v_clean_name,
        v_clean_phone,
        p_delivery_method,
        v_clean_address,
        COALESCE(TRIM(p_note), ''),
        COALESCE(NULLIF(TRIM(p_payment_method), ''), 'transfer'),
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
        'wholesale',
        v_tier_id,
        v_tier_name,
        true
    )
    RETURNING id, created_at INTO v_order_id, v_created_at;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_raw_product_id := NULLIF(TRIM(COALESCE(v_item->>'product_id', '')), '');
        v_item_sku := COALESCE(TRIM(v_item->>'sku'), '');
        v_product_id := NULL;
        IF v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
            SELECT id INTO v_product_id FROM public.products WHERE id = v_raw_product_id::UUID;
        END IF;
        IF v_product_id IS NULL AND v_item_sku <> '' THEN
            SELECT id INTO v_product_id FROM public.products WHERE UPPER(sku) = UPPER(v_item_sku) LIMIT 1;
        END IF;

        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 1);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::NUMERIC(10, 2), 1), 0.01);
        v_disc_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_disc_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        v_line_total := ROUND(v_unit_price * v_quantity, 0);

        INSERT INTO public.order_items (
            order_id, product_id, sku, product_name, variant, unit,
            unit_price, quantity, conversion_factor, discount_percent, discount_amount,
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

-- 9. Cập nhật admin_bulk_delete_orders để nhân hệ số conversion_factor khi hoàn kho
DROP FUNCTION IF EXISTS public.admin_bulk_delete_orders(UUID[], BOOLEAN, BOOLEAN);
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
    v_affected_customer_ids UUID[];
    v_deleted_count INTEGER := 0;
    v_adjusted_products INTEGER := 0;
    v_deleted_vouchers INTEGER := 0;
    v_prod RECORD;
    v_cust_id UUID;
    v_total_orders INTEGER;
    v_total_spent NUMERIC(12, 2);
    v_last_order_at TIMESTAMPTZ;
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

    SELECT ARRAY_AGG(DISTINCT o.customer_id)
    INTO v_affected_customer_ids
    FROM public.orders o
    WHERE o.id = ANY(v_order_ids)
      AND o.customer_id IS NOT NULL;

    IF COALESCE(p_adjust_stock, false) THEN
        FOR v_prod IN
            SELECT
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
              AND COALESCE(oi.product_id, p.id) IS NOT NULL
            GROUP BY COALESCE(oi.product_id, p.id)
        LOOP
            IF COALESCE(v_prod.restore_qty, 0) > 0 THEN
                UPDATE public.products
                SET stock_quantity = stock_quantity + v_prod.restore_qty
                WHERE id = v_prod.resolved_product_id;
                v_adjusted_products := v_adjusted_products + 1;
            END IF;
        END LOOP;
    END IF;

    IF COALESCE(p_delete_linked_vouchers, true) THEN
        DELETE FROM public.cash_vouchers
        WHERE order_id = ANY(v_order_ids);
        GET DIAGNOSTICS v_deleted_vouchers = ROW_COUNT;
    END IF;

    DELETE FROM public.orders
    WHERE id = ANY(v_order_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    IF v_affected_customer_ids IS NOT NULL THEN
        FOREACH v_cust_id IN ARRAY v_affected_customer_ids
        LOOP
            SELECT
                COUNT(*)::INTEGER,
                COALESCE(SUM(total_amount), 0),
                MAX(created_at)
            INTO v_total_orders, v_total_spent, v_last_order_at
            FROM public.orders
            WHERE customer_id = v_cust_id
              AND COALESCE(status, 'pending') <> 'cancelled';

            UPDATE public.customers
            SET
                total_orders = COALESCE(v_total_orders, 0),
                total_spent = COALESCE(v_total_spent, 0),
                last_order_at = COALESCE(v_last_order_at, last_order_at)
            WHERE id = v_cust_id;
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
