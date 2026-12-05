-- ============================================================================
-- NÂNG CẤP CƠ SỞ DỮ LIỆU PHIÊN BẢN 18 (Chạy sau upgrade_schema_17.sql)
-- Mục tiêu:
--   1. Gỡ bỏ mọi ràng buộc CHECK (nếu từng tạo thủ công) chặn định dạng SĐT trên
--      customers, orders, suppliers, user_profiles để cho phép SĐT 10 chữ số
--      (kể cả không bắt đầu bằng 0) hoặc 2 SĐT cách nhau bởi dấu `,` `;` `/`.
--   2. Bổ sung hàm IMMUTABLE normalize_customer_phone & customer_phone_tokens
--      cùng GIN index idx_customers_phone_tokens để khớp khách hàng theo từng SĐT
--      thành phần khi khách có 2 SĐT (VD: 0912345678/0987654321).
--   3. Cập nhật create_public_order, update_public_order, create_wholesale_order,
--      merge_customers để tự động nhận diện khách theo bất kỳ SĐT nào trong 2 số.
-- ============================================================================

-- 1. Gỡ bỏ CHECK constraint liên quan tới cột phone (nếu có)
DO $$
DECLARE
    v_con RECORD;
BEGIN
    FOR v_con IN
        SELECT conrelid::regclass AS tbl_name, conname
        FROM pg_constraint
        WHERE contype = 'c'
          AND conrelid IN (
              'public.customers'::regclass,
              'public.orders'::regclass,
              'public.suppliers'::regclass,
              'public.user_profiles'::regclass
          )
          AND pg_get_constraintdef(oid) ~* '\yphone\y'
    LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', v_con.tbl_name, v_con.conname);
    END LOOP;
END
$$;

-- 2. Hàm chuẩn hóa & tách token SĐT + index tìm kiếm theo từng số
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

DROP INDEX IF EXISTS public.idx_customers_phone_tokens;
CREATE INDEX idx_customers_phone_tokens
    ON public.customers USING GIN (public.customer_phone_tokens(phone))
    WHERE phone <> '';

-- 3. Cập nhật create_public_order nhận diện khách theo từng SĐT thành phần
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
        (v_status <> 'cancelled' AND v_is_paid),
        CASE WHEN v_is_confirmed THEN NOW() ELSE NULL END,
        CASE WHEN v_is_delivered THEN NOW() ELSE NULL END,
        CASE WHEN v_status <> 'cancelled' AND v_is_paid THEN NOW() ELSE NULL END,
        CASE WHEN v_is_confirmed THEN v_actor_email ELSE '' END,
        CASE WHEN v_is_delivered THEN v_actor_email ELSE '' END,
        CASE WHEN v_status <> 'cancelled' AND v_is_paid THEN v_actor_email ELSE '' END,
        'retail',
        v_stock_deducted
    )
    RETURNING id, created_at INTO v_order_id, v_created_at;

    PERFORM set_config('app.stock_movement_type', 'sale_out', true);
    PERFORM set_config('app.stock_ref_type', 'order', true);
    PERFORM set_config('app.stock_ref_id', v_order_id::text, true);
    PERFORM set_config('app.stock_ref_code', TRIM(p_order_code), true);
    PERFORM set_config('app.stock_note', 'Xuất bán đơn hàng ' || TRIM(p_order_code), true);

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_product_id := NULL;
        v_raw_product_id := NULLIF(TRIM(COALESCE(v_item->>'product_id', '')), '');
        v_item_sku := COALESCE(TRIM(v_item->>'sku'), '');
        IF v_raw_product_id IS NOT NULL AND v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            SELECT id INTO v_product_id FROM public.products WHERE id = v_raw_product_id::UUID;
        END IF;
        IF v_product_id IS NULL AND v_item_sku <> '' THEN
            SELECT id INTO v_product_id FROM public.products WHERE UPPER(sku) = UPPER(v_item_sku) LIMIT 1;
        END IF;

        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 0);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::NUMERIC(10, 2), 1), 0.01);
        v_disc_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_disc_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        v_line_total := ROUND(v_unit_price * v_quantity);

        INSERT INTO public.order_items (
            order_id, product_id, sku, product_name, category_label, unit, variant,
            unit_price, quantity, line_total, conversion_factor, discount_percent, discount_amount
        )
        VALUES (
            v_order_id,
            v_product_id,
            v_item_sku,
            COALESCE(TRIM(v_item->>'product_name'), 'Sản phẩm'),
            COALESCE(TRIM(v_item->>'category_label'), ''),
            COALESCE(TRIM(v_item->>'unit'), ''),
            COALESCE(TRIM(v_item->>'variant'), ''),
            v_unit_price,
            v_quantity,
            v_line_total,
            v_conv,
            v_disc_pct,
            v_disc_amt
        );

        IF v_stock_deducted AND v_product_id IS NOT NULL THEN
            UPDATE public.products
            SET stock_quantity = stock_quantity - (v_quantity * v_conv)
            WHERE id = v_product_id;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'id', v_order_id,
        'order_code', TRIM(p_order_code),
        'customer_id', v_customer_id,
        'subtotal', v_subtotal,
        'discount_amount', v_discount,
        'extra_fee_total', v_extra_fee_total,
        'total_amount', v_total_amount,
        'paid_amount', v_paid_amount,
        'status', v_status,
        'is_confirmed', v_is_confirmed,
        'is_delivered', v_is_delivered,
        'is_paid', (v_status <> 'cancelled' AND v_is_paid),
        'created_at', v_created_at
    );
END;
$$;

-- 4. Cập nhật update_public_order nhận diện khách theo từng SĐT thành phần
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
    IF v_role IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ nhân viên, quản lý hoặc quản trị viên mới được phép cập nhật đơn hàng';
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
        WHERE order_code = TRIM(p_order_code)
        LIMIT 1;
    END IF;

    IF v_target_order_id IS NULL THEN
        RAISE EXCEPTION 'Không tìm thấy đơn hàng để cập nhật';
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

    v_total_amount := GREATEST(v_subtotal - v_discount, 0) + v_extra_fee_total;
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
        v_product_id := NULL;
        v_raw_product_id := NULLIF(TRIM(COALESCE(v_item->>'product_id', '')), '');
        v_item_sku := COALESCE(TRIM(v_item->>'sku'), '');
        IF v_raw_product_id IS NOT NULL AND v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            SELECT id INTO v_product_id FROM public.products WHERE id = v_raw_product_id::UUID;
        END IF;
        IF v_product_id IS NULL AND v_item_sku <> '' THEN
            SELECT id INTO v_product_id FROM public.products WHERE UPPER(sku) = UPPER(v_item_sku) LIMIT 1;
        END IF;

        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 0);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::NUMERIC(10, 2), 1), 0.01);
        v_disc_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_disc_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        v_line_total := ROUND(v_unit_price * v_quantity);

        INSERT INTO public.order_items (
            order_id, product_id, sku, product_name, category_label, unit, variant,
            unit_price, quantity, line_total, conversion_factor, discount_percent, discount_amount
        )
        VALUES (
            v_target_order_id,
            v_product_id,
            v_item_sku,
            COALESCE(TRIM(v_item->>'product_name'), 'Sản phẩm'),
            COALESCE(TRIM(v_item->>'category_label'), ''),
            COALESCE(TRIM(v_item->>'unit'), ''),
            COALESCE(TRIM(v_item->>'variant'), ''),
            v_unit_price,
            v_quantity,
            v_line_total,
            v_conv,
            v_disc_pct,
            v_disc_amt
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
        'customer_id', v_customer_id,
        'subtotal', v_subtotal,
        'discount_amount', v_discount,
        'extra_fee_total', v_extra_fee_total,
        'total_amount', v_total_amount,
        'paid_amount', v_paid_amount,
        'status', v_status,
        'is_confirmed', v_is_confirmed,
        'is_delivered', v_is_delivered,
        'is_paid', v_is_paid
    );
END;
$$;

-- 5. Cập nhật create_wholesale_order nhận diện khách theo từng SĐT thành phần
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
    v_is_paid BOOLEAN := false;
    v_is_delivered BOOLEAN := false;
    v_status TEXT := 'confirmed';
BEGIN
    v_role := public.current_app_role();
    IF v_role IS NULL OR v_role NOT IN ('manager', 'admin') THEN
        RAISE EXCEPTION 'Chỉ Quản lý hoặc Admin mới được xuất bán buôn';
    END IF;
    v_actor_email := public.current_app_user_email();

    IF COALESCE(TRIM(p_order_code), '') = '' THEN
        RAISE EXCEPTION 'Thiếu mã đơn bán buôn';
    END IF;

    IF p_delivery_method NOT IN ('delivery', 'pickup') THEN
        RAISE EXCEPTION 'Hình thức giao hàng không hợp lệ';
    END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Đơn bán buôn phải có ít nhất 1 mặt hàng';
    END IF;

    IF p_price_tier_id IS NOT NULL THEN
        SELECT id, name INTO v_tier_id, v_tier_name
        FROM public.price_tiers
        WHERE id = p_price_tier_id;
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 0);
        IF v_quantity <= 0 THEN
            RAISE EXCEPTION 'Số lượng mặt hàng phải lớn hơn 0';
        END IF;
        v_subtotal := v_subtotal + ROUND(v_unit_price * v_quantity);
    END LOOP;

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

    v_total_amount := GREATEST(v_subtotal - v_discount, 0) + v_extra_fee_total;
    IF p_paid_amount IS NULL THEN
        v_paid_amount := CASE WHEN COALESCE(p_mark_completed, true) THEN v_total_amount ELSE 0 END;
    ELSE
        v_paid_amount := LEAST(v_total_amount, GREATEST(p_paid_amount, 0));
    END IF;

    v_is_paid := (v_paid_amount >= v_total_amount AND v_total_amount > 0)
        OR (v_total_amount = 0 AND COALESCE(p_mark_completed, true));
    v_is_delivered := COALESCE(p_mark_completed, true);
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

    PERFORM set_config('app.stock_movement_type', 'wholesale_out', true);
    PERFORM set_config('app.stock_ref_type', 'order', true);
    PERFORM set_config('app.stock_ref_id', v_order_id::text, true);
    PERFORM set_config('app.stock_ref_code', TRIM(p_order_code), true);
    PERFORM set_config('app.stock_note', 'Xuất bán buôn đơn ' || TRIM(p_order_code), true);

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_product_id := NULL;
        v_raw_product_id := NULLIF(TRIM(COALESCE(v_item->>'product_id', '')), '');
        v_item_sku := COALESCE(TRIM(v_item->>'sku'), '');
        IF v_raw_product_id IS NOT NULL AND v_raw_product_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            SELECT id INTO v_product_id FROM public.products WHERE id = v_raw_product_id::UUID;
        END IF;
        IF v_product_id IS NULL AND v_item_sku <> '' THEN
            SELECT id INTO v_product_id FROM public.products WHERE UPPER(sku) = UPPER(v_item_sku) LIMIT 1;
        END IF;

        v_unit_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC(12, 2), 0), 0);
        v_quantity := COALESCE((v_item->>'quantity')::NUMERIC(12, 2), 0);
        v_conv := GREATEST(COALESCE((v_item->>'conversion_factor')::NUMERIC(10, 2), 1), 0.01);
        v_disc_pct := LEAST(GREATEST(COALESCE((v_item->>'discount_percent')::NUMERIC(5, 2), 0), 0), 100);
        v_disc_amt := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC(12, 2), 0), 0);
        v_line_total := ROUND(v_unit_price * v_quantity);

        INSERT INTO public.order_items (
            order_id, product_id, sku, product_name, category_label, unit, variant,
            unit_price, quantity, line_total, conversion_factor, discount_percent, discount_amount
        )
        VALUES (
            v_order_id,
            v_product_id,
            v_item_sku,
            COALESCE(TRIM(v_item->>'product_name'), 'Sản phẩm'),
            COALESCE(TRIM(v_item->>'category_label'), ''),
            COALESCE(TRIM(v_item->>'unit'), ''),
            COALESCE(TRIM(v_item->>'variant'), ''),
            v_unit_price,
            v_quantity,
            v_line_total,
            v_conv,
            v_disc_pct,
            v_disc_amt
        );

        IF v_product_id IS NOT NULL THEN
            UPDATE public.products
            SET stock_quantity = stock_quantity - (v_quantity * v_conv)
            WHERE id = v_product_id;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'id', v_order_id,
        'order_code', TRIM(p_order_code),
        'customer_id', v_customer_id,
        'subtotal', v_subtotal,
        'discount_amount', v_discount,
        'extra_fee_total', v_extra_fee_total,
        'total_amount', v_total_amount,
        'paid_amount', v_paid_amount,
        'status', v_status,
        'is_paid', v_is_paid,
        'order_type', 'wholesale',
        'price_tier_name', v_tier_name,
        'created_at', v_created_at
    );
END;
$$;

-- 6. Cập nhật merge_customers sử dụng normalize_customer_phone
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
    v_primary public.customers%ROWTYPE;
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
        total_orders = v_total_orders,
        total_spent = v_total_spent,
        last_order_at = COALESCE(v_last_order_at, last_order_at)
    WHERE id = p_primary_id;

    RETURN jsonb_build_object(
        'primary_id', p_primary_id,
        'deleted_count', COALESCE(array_length(v_dup_ids, 1), 0),
        'moved_orders', v_moved_orders,
        'moved_vouchers', v_moved_vouchers,
        'total_orders', v_total_orders,
        'total_spent', v_total_spent
    );
END;
$$;
