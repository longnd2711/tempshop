-- ============================================================================
-- NÂNG CẤP DATABASE SUPABASE - PHIÊN BẢN 10 (KHÔNG MẤT DỮ LIỆU)
-- Nội dung:
--   1. Thêm cột updated_at vào view public_products để trang chủ & POS sắp xếp
--      mặc định theo hàng hóa mới nhất / cập nhật gần nhất.
--   2. Bổ sung RPC cập nhật & xóa hàng loạt tự động cộng/trừ tồn kho và công nợ:
--      - bulk_update_orders_status(p_order_ids, p_action, p_note, p_delivery_method, p_payment_method)
--      - bulk_delete_orders_auto_stock(p_order_ids)
--      - bulk_delete_purchase_orders_auto_stock(p_po_ids)
--   3. Cập nhật admin_bulk_delete_orders để làm mới ordered_quantity cho sản phẩm liên quan.
-- ============================================================================

-- 1. Cập nhật view public_products (thêm p.updated_at ở cuối để CREATE OR REPLACE VIEW tương thích ngay)
CREATE OR REPLACE VIEW public.public_products AS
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
    p.updated_at
FROM public.products p
LEFT JOIN public.categories c ON p.category_id = c.id
WHERE p.is_active = true
  AND (c.is_active IS NULL OR c.is_active = true);

GRANT SELECT ON public.public_products TO anon, authenticated;

-- 2. RPC cập nhật hàng loạt trạng thái & thông tin đơn hàng (Staff, Manager, Admin)
-- Trigger trg_orders_stock_on_status_change và trg_refresh_product_ordered_on_order_change
-- tự động cộng/trừ tồn kho và số lượng khách đặt khi hủy / mở lại / giao đơn.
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
                WHEN NULLIF(TRIM(COALESCE(p_payment_method, '')), '') IS NOT NULL
                    THEN TRIM(p_payment_method)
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

-- 3. RPC xóa hàng loạt đơn hàng tự động hoàn tồn kho & cập nhật công nợ (Manager, Admin)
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
        GROUP BY COALESCE(oi.product_id, p.id)
    LOOP
        IF COALESCE(v_prod.restore_qty, 0) > 0 THEN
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

-- 4. RPC xóa hàng loạt phiếu nhập hàng tự động hoàn tác tồn kho & phiếu chi liên quan (Manager, Admin)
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
        WHERE poi.purchase_order_id = ANY(v_po_ids)
          AND COALESCE(poi.product_id, p.id) IS NOT NULL
        GROUP BY COALESCE(poi.product_id, p.id)
    LOOP
        IF COALESCE(v_prod.revert_qty, 0) > 0 THEN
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

-- 5. Cập nhật admin_bulk_delete_orders làm mới ordered_quantity cho sản phẩm liên quan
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

REVOKE ALL ON FUNCTION public.admin_bulk_delete_orders(UUID[], BOOLEAN, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_bulk_delete_orders(UUID[], BOOLEAN, BOOLEAN) TO authenticated;
