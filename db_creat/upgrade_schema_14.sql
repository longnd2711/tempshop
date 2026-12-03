-- ============================================================================
-- NÂNG CẤP DATABASE SUPABASE - PHIÊN BẢN 14 (KHÔNG MẤT DỮ LIỆU)
-- Nội dung:
--   1. (1A) Bổ sung cột người xác nhận/giao hàng/thu tiền trên bảng public.orders:
--      confirmed_by_email, delivered_by_email, paid_by_email + trigger tự động ghi
--      email nhân viên/quản lý thao tác + chuẩn hóa payment_method ('transfer', 'cash', 'cod').
--   2. Cập nhật RPC bulk_update_orders_status hỗ trợ thêm 'pay_cash' và 'pay_transfer'.
--   3. Bỏ cột hạn mức công nợ (customers.credit_limit) và cập nhật RPC merge_customers.
--   4. (4A) Tạo bảng thẻ kho public.stock_movements + trigger tự động ghi mọi
--      biến động nhập / bán / hủy đơn / sửa đơn / sửa tồn kho thủ công.
--   5. Cập nhật các RPC xuất/nhập/xóa đơn để gắn mã chứng từ chính xác vào thẻ kho.
-- ============================================================================

-- 1. Hàm lấy email người dùng hiện tại đang thao tác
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

-- 2. Chuẩn hóa payment_method & bổ sung cột theo dõi người xác nhận/giao/thu tiền trên orders
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS confirmed_by_email TEXT NOT NULL DEFAULT '';
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS delivered_by_email TEXT NOT NULL DEFAULT '';
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS paid_by_email TEXT NOT NULL DEFAULT '';

UPDATE public.orders
SET payment_method = 'transfer'
WHERE payment_method IS NULL
   OR TRIM(payment_method) NOT IN ('transfer', 'cash', 'cod');

ALTER TABLE public.orders
    DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE public.orders
    ADD CONSTRAINT orders_payment_method_check
    CHECK (payment_method IN ('transfer', 'cash', 'cod'));

CREATE OR REPLACE FUNCTION public.trg_fn_orders_audit_actors()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor TEXT := '';
BEGIN
    IF auth.uid() IS NOT NULL THEN
        v_actor := public.current_app_user_email();
    END IF;

    NEW.payment_method := CASE
        WHEN LOWER(TRIM(COALESCE(NEW.payment_method, ''))) IN ('cash', 'cod')
            THEN LOWER(TRIM(NEW.payment_method))
        ELSE 'transfer'
    END;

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
            NEW.paid_at := NULL;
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
            NEW.paid_at := NULL;
            NEW.paid_by_email := '';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_audit_actors ON public.orders;
CREATE TRIGGER trg_orders_audit_actors
    BEFORE INSERT OR UPDATE ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_orders_audit_actors();

-- 3. Bỏ cột hạn mức công nợ (credit_limit) và cập nhật RPC merge_customers
ALTER TABLE public.customers
    DROP COLUMN IF EXISTS credit_limit;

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
    v_primary RECORD;
    v_dup_ids UUID[];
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

    v_next_phone := REGEXP_REPLACE(
        COALESCE(NULLIF(TRIM(COALESCE(p_merged->>'phone', '')), ''), v_primary.phone),
        '[\s.-]',
        '',
        'g'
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

-- 4. Bảng thẻ kho public.stock_movements & trigger tự động ghi biến động tồn kho
CREATE TABLE IF NOT EXISTS public.stock_movements (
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

CREATE INDEX IF NOT EXISTS idx_stock_movements_product_date
    ON public.stock_movements(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_created_at
    ON public.stock_movements(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_ref_code
    ON public.stock_movements(reference_code);

ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Manager and Admin manage stock_movements" ON public.stock_movements;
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

DROP TRIGGER IF EXISTS trg_products_stock_movement ON public.products;
CREATE TRIGGER trg_products_stock_movement
    AFTER INSERT OR UPDATE OF stock_quantity ON public.products
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_products_stock_movement();

-- 5. Cập nhật trigger hủy/mở lại đơn hàng để gắn thông tin chứng từ vào thẻ kho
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

-- 6. Cập nhật create_public_order (ghi context thẻ kho + payment_method cash/cod/transfer)
DROP FUNCTION IF EXISTS public.create_public_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, TEXT, BOOLEAN, JSONB, UUID);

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
    p_customer_id UUID DEFAULT NULL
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
BEGIN
    IF COALESCE(TRIM(p_order_code), '') = '' THEN
        RAISE EXCEPTION 'Thiếu mã đơn hàng';
    END IF;

    v_clean_phone := REGEXP_REPLACE(COALESCE(TRIM(p_phone), ''), '[\s.-]', '', 'g');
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
    END IF;

    v_total_amount := GREATEST(v_subtotal - v_discount, 0) + v_extra_fee_total;
    v_paid_amount := CASE WHEN v_is_paid THEN v_total_amount ELSE 0 END;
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
                default_address = public.merge_customer_addresses(default_address, v_clean_address),
                total_orders = total_orders + 1,
                total_spent = total_spent + v_total_amount,
                last_order_at = NOW()
            WHERE id = v_customer_id;
        END IF;
    END IF;

    IF v_customer_id IS NULL AND v_clean_phone <> '' THEN
        v_merged_address := public.merge_customer_addresses('', v_clean_address);
        INSERT INTO public.customers (
            phone, full_name, default_address, total_orders, total_spent, last_order_at
        )
        VALUES (
            v_clean_phone,
            CASE WHEN LOWER(v_clean_name) = 'khách lẻ' THEN '' ELSE v_clean_name END,
            v_merged_address,
            1,
            v_total_amount,
            NOW()
        )
        ON CONFLICT (phone) WHERE phone <> '' DO UPDATE SET
            full_name = COALESCE(
                NULLIF(CASE WHEN LOWER(EXCLUDED.full_name) = 'khách lẻ' THEN '' ELSE EXCLUDED.full_name END, ''),
                public.customers.full_name
            ),
            default_address = public.merge_customer_addresses(
                public.customers.default_address,
                EXCLUDED.default_address
            ),
            total_orders = public.customers.total_orders + 1,
            total_spent = public.customers.total_spent + v_total_amount,
            last_order_at = NOW()
        RETURNING id INTO v_customer_id;
    ELSIF v_customer_id IS NULL AND v_is_staff AND v_clean_name <> '' AND LOWER(v_clean_name) <> 'khách lẻ' THEN
        SELECT id INTO v_customer_id
        FROM public.customers
        WHERE phone = ''
          AND LOWER(TRIM(full_name)) = LOWER(v_clean_name)
        ORDER BY updated_at DESC
        LIMIT 1;

        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET
                default_address = public.merge_customer_addresses(default_address, v_clean_address),
                total_orders = total_orders + 1,
                total_spent = total_spent + v_total_amount,
                last_order_at = NOW()
            WHERE id = v_customer_id;
        ELSE
            INSERT INTO public.customers (
                phone, full_name, default_address, total_orders, total_spent, last_order_at
            )
            VALUES (
                '',
                v_clean_name,
                public.merge_customer_addresses('', v_clean_address),
                1,
                v_total_amount,
                NOW()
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
        order_type, stock_deducted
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
        v_is_paid,
        CASE WHEN v_is_confirmed THEN NOW() ELSE NULL END,
        CASE WHEN v_is_delivered THEN NOW() ELSE NULL END,
        CASE WHEN v_is_paid THEN NOW() ELSE NULL END,
        CASE WHEN v_is_confirmed THEN v_actor_email ELSE '' END,
        CASE WHEN v_is_delivered THEN v_actor_email ELSE '' END,
        CASE WHEN v_is_paid THEN v_actor_email ELSE '' END,
        'retail',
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

REVOKE ALL ON FUNCTION public.create_public_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, TEXT, BOOLEAN, JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, TEXT, BOOLEAN, JSONB, UUID) TO anon, authenticated;

-- 7. Cập nhật update_public_order (thêm context thẻ kho + payment_method cash/cod/transfer)
DROP FUNCTION IF EXISTS public.update_public_order(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, NUMERIC, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, JSONB, UUID);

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
    v_prev_is_paid BOOLEAN := false;
    v_prev_paid_amount NUMERIC(12, 2) := 0;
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
        SELECT id, customer_id, is_paid, paid_amount, COALESCE(stock_deducted, false)
        INTO v_target_order_id, v_prev_customer_id, v_prev_is_paid, v_prev_paid_amount, v_prev_stock_deducted
        FROM public.orders
        WHERE id = p_order_id;
    END IF;

    IF v_target_order_id IS NULL AND COALESCE(TRIM(p_order_code), '') <> '' THEN
        SELECT id, customer_id, is_paid, paid_amount, COALESCE(stock_deducted, false)
        INTO v_target_order_id, v_prev_customer_id, v_prev_is_paid, v_prev_paid_amount, v_prev_stock_deducted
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

    v_clean_phone := REGEXP_REPLACE(COALESCE(TRIM(p_phone), ''), '[\s.-]', '', 'g');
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
                default_address = public.merge_customer_addresses(default_address, v_clean_address),
                last_order_at = NOW()
            WHERE id = v_customer_id;
        END IF;
    ELSIF v_clean_phone <> '' THEN
        INSERT INTO public.customers (
            phone, full_name, default_address, total_orders, total_spent, last_order_at
        )
        VALUES (
            v_clean_phone,
            CASE WHEN LOWER(v_clean_name) = 'khách lẻ' THEN '' ELSE v_clean_name END,
            public.merge_customer_addresses('', v_clean_address),
            1,
            v_total_amount,
            NOW()
        )
        ON CONFLICT (phone) WHERE phone <> '' DO UPDATE SET
            full_name = COALESCE(
                NULLIF(CASE WHEN LOWER(EXCLUDED.full_name) = 'khách lẻ' THEN '' ELSE EXCLUDED.full_name END, ''),
                public.customers.full_name
            ),
            default_address = public.merge_customer_addresses(
                public.customers.default_address,
                EXCLUDED.default_address
            ),
            last_order_at = NOW()
        RETURNING id INTO v_customer_id;
    ELSIF v_clean_name <> '' AND LOWER(v_clean_name) <> 'khách lẻ' THEN
        SELECT id INTO v_customer_id
        FROM public.customers
        WHERE phone = ''
          AND LOWER(TRIM(full_name)) = LOWER(v_clean_name)
        ORDER BY updated_at DESC
        LIMIT 1;

        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET
                default_address = public.merge_customer_addresses(default_address, v_clean_address),
                last_order_at = NOW()
            WHERE id = v_customer_id;
        ELSE
            INSERT INTO public.customers (
                phone, full_name, default_address, total_orders, total_spent, last_order_at
            )
            VALUES (
                '',
                v_clean_name,
                public.merge_customer_addresses('', v_clean_address),
                1,
                v_total_amount,
                NOW()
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

-- 8. Cập nhật create_wholesale_order (gắn context thẻ kho)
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
    v_clean_payment := CASE
        WHEN LOWER(TRIM(COALESCE(p_payment_method, ''))) IN ('cash', 'cod')
            THEN LOWER(TRIM(p_payment_method))
        ELSE 'transfer'
    END;

    IF p_customer_id IS NOT NULL THEN
        SELECT id INTO v_customer_id FROM public.customers WHERE id = p_customer_id;
        IF v_customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET
                default_address = public.merge_customer_addresses(default_address, v_clean_address),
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
            public.merge_customer_addresses('', v_clean_address),
            'Khách sỉ',
            v_tier_id,
            1,
            v_total_amount,
            NOW()
        )
        ON CONFLICT (phone) WHERE phone <> '' DO UPDATE SET
            full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.customers.full_name),
            default_address = public.merge_customer_addresses(public.customers.default_address, EXCLUDED.default_address),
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
        confirmed_by_email, delivered_by_email, paid_by_email,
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

-- 9. Cập nhật create_purchase_order (gắn context thẻ kho)
CREATE OR REPLACE FUNCTION public.create_purchase_order(
    p_po_code TEXT,
    p_supplier_name TEXT DEFAULT '',
    p_note TEXT DEFAULT '',
    p_update_cost_price BOOLEAN DEFAULT true,
    p_items JSONB DEFAULT '[]'::jsonb,
    p_supplier_id UUID DEFAULT NULL,
    p_extra_fees JSONB DEFAULT '[]'::jsonb,
    p_paid_amount NUMERIC(12, 2) DEFAULT NULL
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
    v_item_count INTEGER := 0;
BEGIN
    v_role := public.current_app_role();
    IF v_role IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ tài khoản quản lý (manager/admin) mới được phép tạo đơn nhập hàng';
    END IF;

    IF COALESCE(TRIM(p_po_code), '') = '' THEN
        RAISE EXCEPTION 'Thiếu mã đơn nhập hàng';
    END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Đơn nhập hàng phải có ít nhất 1 mặt hàng';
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
    v_paid_amount := CASE
        WHEN p_paid_amount IS NULL THEN v_total_amount
        ELSE LEAST(v_total_amount, GREATEST(p_paid_amount, 0))
    END;
    v_is_paid := (v_total_amount = 0) OR (v_paid_amount >= v_total_amount);

    INSERT INTO public.purchase_orders (
        po_code, supplier_id, supplier_name, note,
        extra_fees, extra_fee_total, total_amount, paid_amount, is_paid,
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
        v_item_count,
        COALESCE(v_email, '')
    )
    RETURNING id, imported_at INTO v_po_id, v_imported_at;

    PERFORM set_config('app.stock_movement_type', 'purchase_in', true);
    PERFORM set_config('app.stock_ref_type', 'purchase_order', true);
    PERFORM set_config('app.stock_ref_id', v_po_id::text, true);
    PERFORM set_config('app.stock_ref_code', TRIM(p_po_code), true);
    PERFORM set_config('app.stock_note', 'Nhập kho phiếu ' || TRIM(p_po_code), true);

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

        IF v_product_id IS NOT NULL THEN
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

    RETURN jsonb_build_object(
        'id', v_po_id,
        'po_code', TRIM(p_po_code),
        'supplier_id', v_supplier_id,
        'imported_at', v_imported_at,
        'extra_fee_total', v_extra_fee_total,
        'total_amount', v_total_amount,
        'paid_amount', v_paid_amount,
        'is_paid', v_is_paid,
        'item_count', v_item_count
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC) TO authenticated;

-- 10. Cập nhật bulk_update_orders_status hỗ trợ pay_cash & pay_transfer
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
    v_affected_customer_ids UUID[];
    v_updated_count INTEGER := 0;
    v_cust_id UUID;
    v_total_orders INTEGER;
    v_total_spent NUMERIC(12, 2);
    v_last_order_at TIMESTAMPTZ;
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

    SELECT ARRAY_AGG(DISTINCT x)
    INTO v_order_ids
    FROM UNNEST(COALESCE(p_order_ids, ARRAY[]::UUID[])) AS x
    WHERE x IS NOT NULL;

    IF v_order_ids IS NULL OR COALESCE(array_length(v_order_ids, 1), 0) = 0 THEN
        RETURN jsonb_build_object('updated_count', 0);
    END IF;

    SELECT ARRAY_AGG(DISTINCT o.customer_id)
    INTO v_affected_customer_ids
    FROM public.orders o
    WHERE o.id = ANY(v_order_ids)
      AND o.customer_id IS NOT NULL;

    IF v_action = 'confirm' THEN
        UPDATE public.orders
        SET
            is_confirmed = true,
            confirmed_at = COALESCE(confirmed_at, NOW()),
            status = CASE
                WHEN status IN ('shipping', 'completed') THEN status
                ELSE 'confirmed'
            END
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'unconfirm' THEN
        UPDATE public.orders
        SET
            is_confirmed = false,
            confirmed_at = NULL,
            status = CASE
                WHEN status = 'confirmed' THEN 'pending'
                ELSE status
            END
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'deliver' THEN
        UPDATE public.orders
        SET
            is_delivered = true,
            delivered_at = COALESCE(delivered_at, NOW()),
            is_confirmed = true,
            confirmed_at = COALESCE(confirmed_at, NOW()),
            status = 'completed'
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'undeliver' THEN
        UPDATE public.orders
        SET
            is_delivered = false,
            delivered_at = NULL,
            status = CASE
                WHEN status = 'completed' THEN (CASE WHEN is_confirmed THEN 'confirmed' ELSE 'pending' END)
                ELSE status
            END
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'pay' THEN
        UPDATE public.orders
        SET
            is_paid = true,
            paid_amount = total_amount,
            paid_at = COALESCE(paid_at, NOW())
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'pay_cash' THEN
        UPDATE public.orders
        SET
            is_paid = true,
            payment_method = 'cash',
            paid_amount = total_amount,
            paid_at = COALESCE(paid_at, NOW())
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'pay_transfer' THEN
        UPDATE public.orders
        SET
            is_paid = true,
            payment_method = 'transfer',
            paid_amount = total_amount,
            paid_at = COALESCE(paid_at, NOW())
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'unpay' THEN
        UPDATE public.orders
        SET
            is_paid = false,
            paid_amount = 0,
            paid_at = NULL
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'cancel' THEN
        UPDATE public.orders
        SET status = 'cancelled'
        WHERE id = ANY(v_order_ids);
    ELSIF v_action = 'reopen' THEN
        UPDATE public.orders
        SET status = CASE
            WHEN COALESCE(is_delivered, false) = true THEN 'completed'
            WHEN COALESCE(is_confirmed, false) = true THEN 'confirmed'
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

    IF v_affected_customer_ids IS NOT NULL AND v_action IN ('cancel', 'reopen', 'deliver', 'confirm') THEN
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

    RETURN jsonb_build_object('updated_count', v_updated_count);
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_update_orders_status(UUID[], TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_update_orders_status(UUID[], TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 11. Cập nhật bulk_delete_orders_auto_stock & bulk_delete_purchase_orders_auto_stock để gắn mã chứng từ vào thẻ kho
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
    v_affected_customer_ids UUID[];
    v_affected_product_ids UUID[];
    v_deleted_count INTEGER := 0;
    v_adjusted_products INTEGER := 0;
    v_deleted_vouchers INTEGER := 0;
    v_prod RECORD;
    v_prod_id UUID;
    v_cust_id UUID;
    v_total_orders INTEGER;
    v_total_spent NUMERIC(12, 2);
    v_last_order_at TIMESTAMPTZ;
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

    SELECT ARRAY_AGG(DISTINCT o.customer_id)
    INTO v_affected_customer_ids
    FROM public.orders o
    WHERE o.id = ANY(v_order_ids)
      AND o.customer_id IS NOT NULL;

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

    DELETE FROM public.cash_vouchers
    WHERE order_id = ANY(v_order_ids);
    GET DIAGNOSTICS v_deleted_vouchers = ROW_COUNT;

    DELETE FROM public.orders
    WHERE id = ANY(v_order_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    IF v_affected_product_ids IS NOT NULL THEN
        FOREACH v_prod_id IN ARRAY v_affected_product_ids
        LOOP
            PERFORM public.refresh_product_ordered_quantity(v_prod_id);
        END LOOP;
    END IF;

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

    DELETE FROM public.cash_vouchers
    WHERE purchase_order_id = ANY(v_po_ids);
    GET DIAGNOSTICS v_deleted_vouchers = ROW_COUNT;

    DELETE FROM public.purchase_orders
    WHERE id = ANY(v_po_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN jsonb_build_object(
        'deleted_count', v_deleted_count,
        'adjusted_products', v_adjusted_products,
        'deleted_vouchers', v_deleted_vouchers
    );
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_delete_purchase_orders_auto_stock(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_delete_purchase_orders_auto_stock(UUID[]) TO authenticated;
