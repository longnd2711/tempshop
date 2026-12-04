-- ============================================================================
-- NÂNG CẤP DATABASE BƯỚC 16 (CHẠY TRÊN DB ĐANG VẬN HÀNH - AN TOÀN DỮ LIỆU CŨ)
-- Mục tiêu:
--   1. Thêm cột is_auto_generated và partial unique index cho cash_vouchers
--      để chống trùng lặp phiếu thu/chi tự động theo từng đơn hàng / phiếu nhập.
--   2. Tự động tạo / cập nhật / thu hồi Phiếu thu (sales_income) khi đơn hàng
--      chuyển sang đã thanh toán, thay đổi số tiền/hình thức thanh toán, hoặc
--      bị hoàn tác chưa thanh toán / hủy đơn (trg_orders_sync_cash_voucher).
--   3. Gộp lập Phiếu chi (purchase_expense) nguyên tử trực tiếp vào RPC
--      public.create_purchase_order(..., p_auto_create_voucher, p_payment_method).
-- ============================================================================

ALTER TABLE public.cash_vouchers
    ADD COLUMN IF NOT EXISTS is_auto_generated BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_vouchers_auto_order
    ON public.cash_vouchers(order_id)
    WHERE is_auto_generated = true AND order_id IS NOT NULL AND voucher_type = 'receipt';

CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_vouchers_auto_purchase
    ON public.cash_vouchers(purchase_order_id)
    WHERE is_auto_generated = true AND purchase_order_id IS NOT NULL AND voucher_type = 'payment';

-- 1. Trigger đồng bộ Phiếu thu tự động theo trạng thái thanh toán của Đơn hàng
CREATE OR REPLACE FUNCTION public.trg_fn_orders_sync_cash_voucher()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_manual_paid NUMERIC(12, 2) := 0;
    v_target_paid NUMERIC(12, 2) := 0;
    v_auto_amount NUMERIC(12, 2) := 0;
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

    IF COALESCE(NEW.status, 'pending') = 'cancelled' THEN
        v_target_paid := 0;
    ELSIF COALESCE(NEW.is_paid, false) = true THEN
        v_target_paid := GREATEST(COALESCE(NEW.total_amount, 0), COALESCE(NEW.paid_amount, 0), 0);
    ELSE
        v_target_paid := GREATEST(COALESCE(NEW.paid_amount, 0), 0);
    END IF;

    v_auto_amount := GREATEST(ROUND(v_target_paid - v_manual_paid, 2), 0);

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

DROP TRIGGER IF EXISTS trg_orders_sync_cash_voucher ON public.orders;
CREATE TRIGGER trg_orders_sync_cash_voucher
    AFTER INSERT OR UPDATE ON public.orders
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_fn_orders_sync_cash_voucher();

-- 2. Đảm bảo create_cash_voucher & delete_cash_voucher không xung đột vòng lặp trigger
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

    DELETE FROM public.cash_vouchers WHERE id = p_voucher_id;

    RETURN jsonb_build_object('deleted_id', p_voucher_id);
END;
$$;

-- 3. Gộp tạo Phiếu chi nguyên tử trực tiếp trong create_purchase_order
DROP FUNCTION IF EXISTS public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC);
DROP FUNCTION IF EXISTS public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID);
DROP FUNCTION IF EXISTS public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB);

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
    p_payment_method TEXT DEFAULT 'cash'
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

    IF COALESCE(p_auto_create_voucher, true) = true AND v_paid_amount > 0 THEN
        v_voucher_code := 'PC-NH-' || UPPER(TRIM(p_po_code));
        IF EXISTS (SELECT 1 FROM public.cash_vouchers WHERE voucher_code = v_voucher_code) THEN
            v_voucher_code := v_voucher_code || '-' || UPPER(LEFT(REPLACE(gen_random_uuid()::text, '-', ''), 4));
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
            v_paid_amount,
            v_payment_method,
            v_supplier_id,
            v_po_id,
            TRIM(p_po_code),
            COALESCE(NULLIF(v_supplier_name, ''), 'Nhà cung cấp'),
            'Thanh toán khi nhập phiếu ' || TRIM(p_po_code),
            COALESCE(v_imported_at, NOW()),
            COALESCE(v_email, ''),
            true
        )
        RETURNING id INTO v_voucher_id;
    END IF;

    RETURN jsonb_build_object(
        'id', v_po_id,
        'po_code', TRIM(p_po_code),
        'supplier_id', v_supplier_id,
        'imported_at', v_imported_at,
        'extra_fee_total', v_extra_fee_total,
        'total_amount', v_total_amount,
        'paid_amount', v_paid_amount,
        'is_paid', v_is_paid,
        'item_count', v_item_count,
        'voucher_id', v_voucher_id,
        'voucher_code', v_voucher_code
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_purchase_order(TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC, BOOLEAN, TEXT) TO authenticated;
