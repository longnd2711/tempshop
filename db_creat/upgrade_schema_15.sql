-- ============================================================================
-- NÂNG CẤP DATABASE SUPABASE - PHIÊN BẢN 15 (KHÔNG MẤT DỮ LIỆU)
-- Nội dung:
--   1. Chuẩn hóa quy tắc hoàn tất đơn hàng trên public.orders:
--      Đơn hàng CHỈ chuyển sang trạng thái 'completed' khi ĐỒNG THỜI thỏa 3 điều kiện:
--      is_confirmed = true (đã xác nhận) AND is_delivered = true (đã giao)
--      AND is_paid = true (đã thanh toán), trừ đơn đã hủy ('cancelled').
--   2. Cập nhật trigger trg_fn_orders_audit_actors + các RPC create_public_order,
--      update_public_order, create_wholesale_order, bulk_update_orders_status.
--   3. Đồng bộ lại trạng thái các đơn hàng hiện có (không hủy) theo đúng quy tắc 3 điều kiện.
-- ============================================================================

-- 1. Cập nhật trigger trg_fn_orders_audit_actors để luôn bảo đảm quy tắc 3 điều kiện hoàn tất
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

    IF COALESCE(NEW.status, 'pending') <> 'cancelled' THEN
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

-- 2. Đồng bộ trạng thái các đơn hiện có theo đúng quy tắc 3 điều kiện
UPDATE public.orders
SET status = CASE
    WHEN COALESCE(is_confirmed, false)
         AND COALESCE(is_delivered, false)
         AND COALESCE(is_paid, false) THEN 'completed'
    WHEN status = 'shipping' AND COALESCE(is_confirmed, false) THEN 'shipping'
    WHEN COALESCE(is_confirmed, false) THEN 'confirmed'
    ELSE 'pending'
END
WHERE COALESCE(status, 'pending') <> 'cancelled'
  AND status IS DISTINCT FROM CASE
    WHEN COALESCE(is_confirmed, false)
         AND COALESCE(is_delivered, false)
         AND COALESCE(is_paid, false) THEN 'completed'
    WHEN status = 'shipping' AND COALESCE(is_confirmed, false) THEN 'shipping'
    WHEN COALESCE(is_confirmed, false) THEN 'confirmed'
    ELSE 'pending'
END;

-- 3. Cập nhật create_public_order (áp dụng quy tắc 3 điều kiện cho status)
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

-- 4. Cập nhật update_public_order (áp dụng quy tắc 3 điều kiện cho status)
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
    IF v_status <> 'cancelled' THEN
        v_status := CASE
            WHEN v_is_confirmed AND v_is_delivered AND v_is_paid THEN 'completed'
            WHEN v_status = 'shipping' AND v_is_confirmed THEN 'shipping'
            WHEN v_is_confirmed THEN 'confirmed'
            ELSE 'pending'
        END;
    END IF;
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

-- 5. Cập nhật create_wholesale_order (chỉ completed khi is_delivered AND is_paid)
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
    v_status TEXT := 'confirmed';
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
        'status', v_status,
        'order_type', 'wholesale',
        'price_tier_id', v_tier_id,
        'price_tier_name', v_tier_name,
        'stock_deducted', true
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_wholesale_order(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, NUMERIC, JSONB, NUMERIC, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_wholesale_order(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB, NUMERIC, JSONB, NUMERIC, BOOLEAN) TO authenticated;

-- 6. Cập nhật bulk_update_orders_status để tính status theo đủ 3 điều kiện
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
