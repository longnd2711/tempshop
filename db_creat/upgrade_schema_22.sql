-- ============================================================================
-- Script nâng cấp CSDL (Bản 22)
-- Siết phân quyền cho tài khoản Nhân viên (role = 'staff') ở tầng DB / RLS / RPC:
--   1. public.orders:
--      - Staff chỉ xem được đơn hàng phát sinh trong 7 ngày gần nhất.
--      - Khóa chỉnh sửa đơn đã hoàn tất / đã hủy / quá 24h đối với staff;
--        chặn staff hủy đơn hoặc bỏ trạng thái đã thanh toán (unpay).
--   2. public.order_items & VIEW public.staff_order_items:
--      - Chỉ manager / admin được đọc trực tiếp public.order_items (có cost_price).
--      - Tạo VIEW public.staff_order_items (ẩn cost_price, giới hạn 7 ngày) cho staff.
--   3. public.deleted_orders & restore_deleted_order(UUID):
--      - Chỉ manager / admin được xem đơn đã xóa và khôi phục đơn đã xóa.
--   4. public.cash_vouchers & create_cash_voucher(...):
--      - Staff chỉ xem được phiếu thu/chi khách hàng (customer_debt, sales_income,
--        customer_refund) do chính email mình lập trong 7 ngày gần nhất.
--      - Chặn staff lập phiếu hoàn tiền (customer_refund) gắn vào đơn đã hoàn tất,
--        đã hủy hoặc quá 24 giờ.
--   5. create_public_order / update_public_order / bulk_update_orders_status:
--      - Tự động tính cost_price phía server từ bảng products khi caller là staff
--        hoặc khách vãng lai (không nhận cost_price từ client).
--      - Chặn staff sửa/hủy/unpay đơn đã khóa trong update_public_order & bulk_update.
-- Chạy script này trong Supabase SQL Editor -> Run.
-- ============================================================================

-- 1. RLS đọc public.orders: tách staff (7 ngày) và manager/admin (toàn bộ)
DROP POLICY IF EXISTS "Staff, Manager and Admin read orders" ON public.orders;
DROP POLICY IF EXISTS "Manager and Admin read all orders" ON public.orders;
DROP POLICY IF EXISTS "Staff read orders last 7 days" ON public.orders;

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

-- 2. Bảo vệ cost_price trên order_items + tạo view public.staff_order_items
DROP POLICY IF EXISTS "Staff, Manager and Admin read order_items" ON public.order_items;
DROP POLICY IF EXISTS "Manager and Admin read order_items" ON public.order_items;

CREATE POLICY "Manager and Admin read order_items"
    ON public.order_items FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'));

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

-- 3. Giới hạn deleted_orders & restore_deleted_order chỉ cho manager / admin
DROP POLICY IF EXISTS "Staff, Manager and Admin read deleted_orders" ON public.deleted_orders;
DROP POLICY IF EXISTS "Manager and Admin read deleted_orders" ON public.deleted_orders;

CREATE POLICY "Manager and Admin read deleted_orders"
    ON public.deleted_orders FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'));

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

-- 4. Trigger kiểm tra khóa sửa đơn cho staff ở mọi luồng UPDATE public.orders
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

-- 5. RPC create_public_order & update_public_order: tính cost_price server-side cho staff/anon + khóa sửa cho staff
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
        ORDER BY updated_at DESC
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
                v_clean_name,
                v_clean_name,
                public.merge_customer_addresses('', v_clean_address),
                0,
                0
            )
            ON CONFLICT (phone) WHERE phone <> '' DO UPDATE SET
                default_address = public.merge_customer_addresses(
                    public.customers.default_address,
                    EXCLUDED.default_address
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
        ORDER BY updated_at DESC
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
                v_clean_name,
                v_clean_name,
                public.merge_customer_addresses('', v_clean_address),
                0,
                0
            )
            ON CONFLICT (phone) WHERE phone <> '' DO UPDATE SET
                default_address = public.merge_customer_addresses(
                    public.customers.default_address,
                    EXCLUDED.default_address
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

-- 6. RPC bulk_update_orders_status: giới hạn thao tác và khóa đơn cho staff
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

-- 7. Sổ quỹ (cash_vouchers RLS & create_cash_voucher):
--    Staff chỉ xem được phiếu thu/chi khách hàng do chính email mình lập trong 7 ngày gần nhất
DROP POLICY IF EXISTS "Staff, Manager and Admin read cash_vouchers" ON public.cash_vouchers;
DROP POLICY IF EXISTS "Manager and Admin read all cash_vouchers" ON public.cash_vouchers;
DROP POLICY IF EXISTS "Staff read own recent customer cash_vouchers" ON public.cash_vouchers;
DROP POLICY IF EXISTS "Staff insert customer cash_vouchers" ON public.cash_vouchers;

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
