-- ============================================================================
-- UPGRADE SCHEMA 17: Đồng bộ dữ liệu tự động cấp cơ sở dữ liệu
-- Chạy file này trong Supabase SQL Editor (Dashboard -> SQL Editor -> New query)
--
-- Nội dung:
-- 1. Trigger tự động tính lại total_orders, total_spent, last_order_at trên bảng
--    customers khi thêm / sửa / hủy / mở lại / đổi khách / xóa đơn hàng.
-- 2. Chuẩn hóa orders.paid_amount khi cập nhật trực tiếp is_paid hoặc hủy đơn
--    trong trg_fn_orders_audit_actors.
-- 3. Hoàn thiện trg_fn_orders_sync_cash_voucher:
--    - Tự động xóa phiếu thu tự động (PT-AUTO-...) VÀ phiếu thu 1-1 thủ công
--      (sales_income hoặc customer_debt không phân bổ sang đơn khác) khi đơn bị
--      hủy hoặc chuyển về chưa thanh toán (Phương án 1B).
--    - Tính đến phiếu hoàn tiền cho khách (customer_refund) gắn với đơn để không
--      tạo sai lệch thu ròng khi cập nhật đơn còn hoạt động.
-- 4. Hỗ trợ giảm trừ/hoàn tác paid_amount & is_paid cho phiếu hoàn tiền khách
--    (customer_refund) và phiếu NCC hoàn tiền (supplier_refund) trong
--    create_cash_voucher và delete_cash_voucher (Phương án 2).
-- 5. Sửa admin_bulk_delete_orders & admin_bulk_delete_purchase_orders khi bật
--    p_adjust_stock = true để ghi đúng stock_movements và trừ/cộng chính xác.
--    (Khi p_adjust_stock = false vẫn giữ nguyên hành vi không điều chỉnh tồn kho).
-- 6. Thêm trigger BEFORE DELETE trên orders & purchase_orders bảo vệ tính toàn vẹn
--    tồn kho & phiếu thu/chi khi xóa trực tiếp ngoài RPC (có cờ bỏ qua cho RPC).
-- 7. Đồng bộ lại thống kê đơn hàng của khách hàng hiện có.
-- ============================================================================

-- 1. Hàm & Trigger tự động đồng bộ thống kê đơn hàng sang bảng customers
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

DROP TRIGGER IF EXISTS trg_orders_sync_customer_stats ON public.orders;
CREATE TRIGGER trg_orders_sync_customer_stats
    AFTER INSERT OR UPDATE OF customer_id, total_amount, status OR DELETE ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_orders_sync_customer_stats();

-- 2. Chuẩn hóa paid_amount & trạng thái hủy trong trg_fn_orders_audit_actors
CREATE OR REPLACE FUNCTION public.trg_fn_orders_audit_actors()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor TEXT := '';
    v_skip_voucher_sync BOOLEAN := (current_setting('app.skip_order_voucher_sync', true) = '1');
BEGIN
    IF auth.uid() IS NOT NULL THEN
        v_actor := public.current_app_user_email();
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

-- 3. Hoàn thiện trigger đồng bộ phiếu thu từ đơn hàng (Phương án 1B + Hoàn tiền)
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
            -- Xóa phiếu thu tự động
            DELETE FROM public.cash_vouchers
            WHERE order_id = NEW.id
              AND voucher_type = 'receipt'
              AND COALESCE(is_auto_generated, false) = true;

            -- Phương án 1B: Tự động hoàn tác phiếu thu thủ công gắn 1-1 với đơn này
            -- (Giữ nguyên phiếu thu công nợ gộp nhiều đơn để không làm sai lệch đơn khác)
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
            -- Nếu đơn đã có phiếu hoàn tiền gắn kèm, giữ phần phiếu thu đối ứng với phiếu hoàn tiền để ròng bằng 0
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

-- 4. Cập nhật create_public_order, update_public_order, create_wholesale_order
--    (Loại bỏ cộng/cập nhật thủ công total_orders/total_spent vì đã có trigger)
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
    ELSIF v_customer_id IS NULL AND v_is_staff AND v_clean_name <> '' AND LOWER(v_clean_name) <> 'khách lẻ' THEN
        SELECT id INTO v_customer_id
        FROM public.customers
        WHERE phone = ''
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
                default_address = public.merge_customer_addresses(default_address, v_clean_address)
            WHERE id = v_customer_id;
        END IF;
    ELSIF v_clean_phone <> '' THEN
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
    ELSIF v_clean_name <> '' AND LOWER(v_clean_name) <> 'khách lẻ' THEN
        SELECT id INTO v_customer_id
        FROM public.customers
        WHERE phone = ''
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
            SET default_address = public.merge_customer_addresses(default_address, v_clean_address)
            WHERE id = v_customer_id;
        END IF;
    END IF;

    IF v_customer_id IS NULL AND v_clean_phone <> '' THEN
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

-- 5. Cập nhật create_cash_voucher & delete_cash_voucher hỗ trợ giảm trừ hoàn tiền (Phương án 2)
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

    SELECT COALESCE(email, '') INTO v_email FROM public.user_profiles WHERE user_id = auth.uid();

    IF p_order_id IS NOT NULL THEN
        SELECT id, order_code, customer_id, customer_name
        INTO v_ord
        FROM public.orders
        WHERE id = p_order_id;
        IF FOUND THEN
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

        PERFORM set_config('app.skip_order_voucher_sync', '0', true);
    END IF;

    -- Phương án 2: Hoàn tiền cho khách hàng -> giảm trừ paid_amount & is_paid của đơn hàng gắn kèm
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

        IF p_purchase_order_id IS NOT NULL THEN
            SELECT id, total_amount, paid_amount, is_paid
            INTO v_po
            FROM public.purchase_orders
            WHERE id = p_purchase_order_id;
            IF FOUND THEN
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
            END IF;
        END IF;

        IF v_remaining > 0 AND v_resolved_supplier_id IS NOT NULL AND p_category = 'supplier_debt' THEN
            FOR v_po IN
                SELECT id, total_amount, paid_amount
                FROM public.purchase_orders
                WHERE supplier_id = v_resolved_supplier_id
                  AND (p_purchase_order_id IS NULL OR id <> p_purchase_order_id)
                  AND total_amount > COALESCE(paid_amount, 0)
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
    END IF;

    -- Phương án 2: NCC hoàn tiền / chiết khấu -> giảm trừ paid_amount & is_paid của phiếu nhập gắn kèm
    IF p_voucher_type = 'receipt' AND p_category = 'supplier_refund' AND p_purchase_order_id IS NOT NULL THEN
        SELECT id, total_amount, paid_amount
        INTO v_po
        FROM public.purchase_orders
        WHERE id = p_purchase_order_id;
        IF FOUND AND COALESCE(v_po.paid_amount, 0) > 0 THEN
            v_apply := LEAST(p_amount, COALESCE(v_po.paid_amount, 0));
            v_next_paid := GREATEST(COALESCE(v_po.paid_amount, 0) - v_apply, 0);
            UPDATE public.purchase_orders
            SET
                paid_amount = v_next_paid,
                is_paid = (v_po.total_amount > 0 AND v_next_paid >= v_po.total_amount)
            WHERE id = v_po.id;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'id', v_voucher_id,
        'voucher_code', TRIM(p_voucher_code)
    );
END;
$$;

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

    -- Hoàn tác khi xóa phiếu hoàn tiền khách hàng -> xóa phiếu trước rồi đồng bộ lại đơn hàng & phiếu thu tự động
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
    END IF;

    -- Hoàn tác khi xóa phiếu NCC hoàn tiền -> cộng lại paid_amount cho phiếu nhập
    IF v_voucher.voucher_type = 'receipt' AND v_voucher.category = 'supplier_refund' AND v_voucher.purchase_order_id IS NOT NULL THEN
        SELECT id, total_amount, paid_amount
        INTO v_po
        FROM public.purchase_orders
        WHERE id = v_voucher.purchase_order_id;
        IF FOUND THEN
            v_due := GREATEST(v_po.total_amount - COALESCE(v_po.paid_amount, 0), 0);
            v_revert := LEAST(v_voucher.amount, v_due);
            IF v_revert > 0 THEN
                UPDATE public.purchase_orders
                SET
                    paid_amount = LEAST(total_amount, COALESCE(paid_amount, 0) + v_revert),
                    is_paid = (LEAST(total_amount, COALESCE(paid_amount, 0) + v_revert) >= total_amount)
                WHERE id = v_po.id;
            END IF;
        END IF;
    END IF;

    DELETE FROM public.cash_vouchers WHERE id = p_voucher_id;

    RETURN jsonb_build_object('deleted_id', p_voucher_id);
END;
$$;

-- 6. Trigger BEFORE DELETE cho orders & purchase_orders (khi xóa trực tiếp ngoài RPC)
CREATE OR REPLACE FUNCTION public.trg_fn_orders_before_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prod RECORD;
BEGIN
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

DROP TRIGGER IF EXISTS trg_orders_before_delete ON public.orders;
CREATE TRIGGER trg_orders_before_delete
    BEFORE DELETE ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_orders_before_delete();

CREATE OR REPLACE FUNCTION public.trg_fn_purchase_orders_before_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prod RECORD;
BEGIN
    IF current_setting('app.skip_po_delete_stock', true) IS DISTINCT FROM '1' THEN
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

DROP TRIGGER IF EXISTS trg_purchase_orders_before_delete ON public.purchase_orders;
CREATE TRIGGER trg_purchase_orders_before_delete
    BEFORE DELETE ON public.purchase_orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_purchase_orders_before_delete();

-- 7. Cập nhật bulk_update_orders_status & 4 RPC xóa hàng loạt (ghi stock_movements & dùng cờ bỏ qua)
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

    SELECT ARRAY_AGG(DISTINCT x)
    INTO v_order_ids
    FROM UNNEST(COALESCE(p_order_ids, ARRAY[]::UUID[])) AS x
    WHERE x IS NOT NULL;

    IF v_order_ids IS NULL OR COALESCE(array_length(v_order_ids, 1), 0) = 0 THEN
        RETURN jsonb_build_object('updated_count', 0);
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

    PERFORM set_config('app.skip_order_delete_stock', '1', true);
    PERFORM set_config('app.skip_order_delete_vouchers', '1', true);
    DELETE FROM public.orders
    WHERE id = ANY(v_order_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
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

    -- Bỏ qua trigger BEFORE DELETE vì hàm này đã xử lý tồn kho & phiếu theo tùy chọn admin
    PERFORM set_config('app.skip_order_delete_stock', '1', true);
    PERFORM set_config('app.skip_order_delete_vouchers', '1', true);
    DELETE FROM public.orders
    WHERE id = ANY(v_order_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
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

    -- Bỏ qua trigger BEFORE DELETE vì hàm này đã xử lý tồn kho & phiếu theo tùy chọn admin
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

-- 8. Đồng bộ lại một lần cho thống kê đơn hàng trên toàn bộ khách hàng hiện có
UPDATE public.customers c
SET
    total_orders = COALESCE(s.cnt, 0),
    total_spent = COALESCE(s.spent, 0),
    last_order_at = s.last_at
FROM (
    SELECT
        c2.id,
        COUNT(o.id)::INTEGER AS cnt,
        COALESCE(SUM(o.total_amount), 0) AS spent,
        MAX(o.created_at) AS last_at
    FROM public.customers c2
    LEFT JOIN public.orders o
        ON o.customer_id = c2.id
       AND COALESCE(o.status, 'pending') <> 'cancelled'
    GROUP BY c2.id
) s
WHERE c.id = s.id;
