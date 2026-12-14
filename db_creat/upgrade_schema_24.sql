-- ============================================================================
-- Script nâng cấp CSDL (Bản 24)
-- Bổ sung chức năng Sửa đơn nhập hàng (update_purchase_order):
--   1. Cập nhật nhẹ trigger trg_fn_purchase_orders_audit để giữ nguyên paid_amount
--      khi sửa phiếu đã trả đủ sang tổng tiền cao hơn (tránh bị reset về 0).
--   2. Tạo hàm RPC public.update_purchase_order(...) cho phép Manager/Admin sửa
--      mã phiếu, nhà cung cấp, ghi chú, phụ phí, thanh toán, và danh sách mặt hàng;
--      tự động đối soát chênh lệch tồn kho (stock_movements), giá vốn/giá bán và
--      phiếu chi tự động (cash_vouchers) tương ứng.
-- ============================================================================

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

DROP FUNCTION IF EXISTS public.update_purchase_order(UUID, TEXT, TEXT, TEXT, BOOLEAN, JSONB, UUID, JSONB, NUMERIC, BOOLEAN, TEXT);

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
