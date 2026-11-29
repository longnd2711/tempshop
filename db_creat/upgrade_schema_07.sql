-- ============================================================================
-- Văn Phòng Phẩm Hương Long - Nâng cấp Cơ sở dữ liệu (Upgrade Schema 07)
-- Chức năng: Quản lý hàng loạt dành riêng cho Quản trị (admin)
--   1. RPC admin_bulk_delete_orders: xóa hàng loạt đơn hàng, tùy chọn cộng lại
--      tồn kho, xóa phiếu thu/chi liên kết, tự động tính lại thống kê khách hàng.
--   2. RPC admin_bulk_delete_purchase_orders: xóa hàng loạt phiếu nhập hàng,
--      tùy chọn trừ lại tồn kho đã nhập và xóa phiếu chi liên kết.
-- LƯU Ý: An toàn khi chạy trên DB đang có dữ liệu thật (không DROP bảng).
-- ============================================================================

-- 1. RPC xóa hàng loạt đơn hàng (chỉ Admin)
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
                SUM(GREATEST(COALESCE(oi.quantity, 0), 0)) AS restore_qty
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

-- 2. RPC xóa hàng loạt phiếu nhập hàng (chỉ Admin)
DROP FUNCTION IF EXISTS public.admin_bulk_delete_purchase_orders(UUID[], BOOLEAN, BOOLEAN);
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
                SET stock_quantity = GREATEST(stock_quantity - v_prod.revert_qty, 0)
                WHERE id = v_prod.resolved_product_id;
                v_adjusted_products := v_adjusted_products + 1;
            END IF;
        END LOOP;
    END IF;

    IF COALESCE(p_delete_linked_vouchers, true) THEN
        DELETE FROM public.cash_vouchers
        WHERE purchase_order_id = ANY(v_po_ids);
        GET DIAGNOSTICS v_deleted_vouchers = ROW_COUNT;
    END IF;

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

REVOKE ALL ON FUNCTION public.admin_bulk_delete_purchase_orders(UUID[], BOOLEAN, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_bulk_delete_purchase_orders(UUID[], BOOLEAN, BOOLEAN) TO authenticated;
