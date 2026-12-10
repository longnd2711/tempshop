-- ============================================================================
-- Script nâng cấp CSDL (Bản 21)
-- Bổ sung bảng lưu trữ đơn hàng đã xóa (deleted_orders) & khôi phục nhanh:
--   1. Tạo bảng public.deleted_orders lưu snapshot đơn hàng, chi tiết mặt hàng
--      (items_snapshot JSONB) và phiếu thu/chi liên quan (vouchers_snapshot JSONB)
--   2. Cập nhật trg_fn_orders_before_delete, bulk_delete_orders_auto_stock,
--      admin_bulk_delete_orders để tự động lưu bản sao đơn trước khi xóa
--   3. Thêm RPC restore_deleted_order(UUID) để khôi phục nhanh đơn về trạng thái
--      chờ xử lý (chưa xác nhận, chưa giao hàng, chưa thanh toán) + trừ lại tồn kho
-- Chạy script này trong Supabase SQL Editor -> Run.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.deleted_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    original_order_id UUID NOT NULL,
    order_code TEXT NOT NULL DEFAULT '',
    customer_id UUID,
    customer_name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    delivery_method TEXT NOT NULL DEFAULT 'delivery',
    address TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT 'transfer',
    subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
    discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    shipping_fee NUMERIC(12, 2) NOT NULL DEFAULT 0,
    extra_fees JSONB NOT NULL DEFAULT '[]'::jsonb,
    extra_fee_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
    total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    order_type TEXT NOT NULL DEFAULT 'retail',
    order_source TEXT NOT NULL DEFAULT 'pos',
    price_tier_id UUID,
    price_tier_name TEXT,
    original_created_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_by_email TEXT NOT NULL DEFAULT '',
    delete_source TEXT NOT NULL DEFAULT 'manual',
    stock_restored BOOLEAN NOT NULL DEFAULT true,
    deleted_vouchers_count INTEGER NOT NULL DEFAULT 0,
    order_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    items_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
    vouchers_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_deleted_orders_deleted_at
    ON public.deleted_orders(deleted_at DESC);
CREATE INDEX IF NOT EXISTS idx_deleted_orders_original_order_id
    ON public.deleted_orders(original_order_id);
CREATE INDEX IF NOT EXISTS idx_deleted_orders_order_code
    ON public.deleted_orders(order_code);

ALTER TABLE public.deleted_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff, Manager and Admin read deleted_orders" ON public.deleted_orders;
DROP POLICY IF EXISTS "Manager and Admin insert deleted_orders" ON public.deleted_orders;
DROP POLICY IF EXISTS "Manager and Admin delete deleted_orders" ON public.deleted_orders;

CREATE POLICY "Staff, Manager and Admin read deleted_orders"
    ON public.deleted_orders FOR SELECT
    TO authenticated
    USING (public.current_app_role() IN ('staff', 'manager', 'admin'));

CREATE POLICY "Manager and Admin insert deleted_orders"
    ON public.deleted_orders FOR INSERT
    TO authenticated
    WITH CHECK (public.current_app_role() IN ('manager', 'admin'));

CREATE POLICY "Manager and Admin delete deleted_orders"
    ON public.deleted_orders FOR DELETE
    TO authenticated
    USING (public.current_app_role() IN ('manager', 'admin'));

GRANT SELECT, INSERT, DELETE ON public.deleted_orders TO authenticated;

CREATE OR REPLACE FUNCTION public.archive_order_to_deleted_orders(
    p_order public.orders,
    p_items_snapshot JSONB,
    p_vouchers_snapshot JSONB,
    p_stock_restored BOOLEAN,
    p_deleted_vouchers_count INTEGER,
    p_delete_source TEXT DEFAULT 'manual'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor TEXT := '';
    v_archive_id UUID;
BEGIN
    IF auth.uid() IS NOT NULL THEN
        v_actor := COALESCE(public.current_app_user_email(), '');
    END IF;

    INSERT INTO public.deleted_orders (
        original_order_id,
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
        order_type,
        order_source,
        price_tier_id,
        price_tier_name,
        original_created_at,
        deleted_at,
        deleted_by_email,
        delete_source,
        stock_restored,
        deleted_vouchers_count,
        order_snapshot,
        items_snapshot,
        vouchers_snapshot
    )
    VALUES (
        p_order.id,
        COALESCE(p_order.order_code, ''),
        p_order.customer_id,
        COALESCE(p_order.customer_name, ''),
        COALESCE(p_order.phone, ''),
        COALESCE(p_order.delivery_method, 'delivery'),
        COALESCE(p_order.address, ''),
        COALESCE(p_order.note, ''),
        COALESCE(p_order.payment_method, 'transfer'),
        COALESCE(p_order.subtotal, 0),
        COALESCE(p_order.discount_amount, 0),
        COALESCE(p_order.shipping_fee, 0),
        COALESCE(p_order.extra_fees, '[]'::jsonb),
        COALESCE(p_order.extra_fee_total, 0),
        COALESCE(p_order.total_amount, 0),
        COALESCE(p_order.paid_amount, 0),
        COALESCE(p_order.order_type, 'retail'),
        COALESCE(p_order.order_source, 'pos'),
        p_order.price_tier_id,
        p_order.price_tier_name,
        p_order.created_at,
        NOW(),
        v_actor,
        COALESCE(NULLIF(TRIM(p_delete_source), ''), 'manual'),
        COALESCE(p_stock_restored, false),
        GREATEST(COALESCE(p_deleted_vouchers_count, 0), 0),
        to_jsonb(p_order),
        COALESCE(p_items_snapshot, '[]'::jsonb),
        COALESCE(p_vouchers_snapshot, '[]'::jsonb)
    )
    RETURNING id INTO v_archive_id;

    RETURN v_archive_id;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_order_to_deleted_orders(public.orders, JSONB, JSONB, BOOLEAN, INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.archive_order_to_deleted_orders(public.orders, JSONB, JSONB, BOOLEAN, INTEGER, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.trg_fn_orders_before_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_prod RECORD;
    v_items_snapshot JSONB := '[]'::jsonb;
    v_vouchers_snapshot JSONB := '[]'::jsonb;
    v_voucher_count INTEGER := 0;
    v_stock_restored BOOLEAN := false;
BEGIN
    IF current_setting('app.skip_deleted_order_archive', true) IS DISTINCT FROM '1' THEN
        SELECT COALESCE(jsonb_agg(to_jsonb(oi.*) ORDER BY oi.created_at ASC, oi.id ASC), '[]'::jsonb)
        INTO v_items_snapshot
        FROM public.order_items oi
        WHERE oi.order_id = OLD.id;

        SELECT
            COALESCE(jsonb_agg(to_jsonb(cv.*) ORDER BY cv.created_at ASC, cv.id ASC), '[]'::jsonb),
            COUNT(*)::INTEGER
        INTO v_vouchers_snapshot, v_voucher_count
        FROM public.cash_vouchers cv
        WHERE cv.order_id = OLD.id;

        v_stock_restored := (
            current_setting('app.skip_order_delete_stock', true) IS DISTINCT FROM '1'
            AND COALESCE(OLD.status, 'pending') <> 'cancelled'
            AND COALESCE(OLD.stock_deducted, false) = true
        );

        PERFORM public.archive_order_to_deleted_orders(
            OLD,
            v_items_snapshot,
            v_vouchers_snapshot,
            v_stock_restored,
            CASE WHEN current_setting('app.skip_order_delete_vouchers', true) IS DISTINCT FROM '1' THEN v_voucher_count ELSE 0 END,
            'direct_delete'
        );
    END IF;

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
    v_ord public.orders%ROWTYPE;
    v_items_snapshot JSONB;
    v_vouchers_snapshot JSONB;
    v_order_voucher_count INTEGER;
    v_order_stock_restored BOOLEAN;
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

    FOR v_ord IN
        SELECT *
        FROM public.orders
        WHERE id = ANY(v_order_ids)
    LOOP
        SELECT COALESCE(jsonb_agg(to_jsonb(oi.*) ORDER BY oi.created_at ASC, oi.id ASC), '[]'::jsonb)
        INTO v_items_snapshot
        FROM public.order_items oi
        WHERE oi.order_id = v_ord.id;

        SELECT
            COALESCE(jsonb_agg(to_jsonb(cv.*) ORDER BY cv.created_at ASC, cv.id ASC), '[]'::jsonb),
            COUNT(*)::INTEGER
        INTO v_vouchers_snapshot, v_order_voucher_count
        FROM public.cash_vouchers cv
        WHERE cv.order_id = v_ord.id;

        v_order_stock_restored := (
            COALESCE(v_ord.status, 'pending') <> 'cancelled'
            AND COALESCE(v_ord.stock_deducted, false) = true
        );

        PERFORM public.archive_order_to_deleted_orders(
            v_ord,
            v_items_snapshot,
            v_vouchers_snapshot,
            v_order_stock_restored,
            v_order_voucher_count,
            'bulk_delete'
        );
    END LOOP;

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

    PERFORM set_config('app.skip_deleted_order_archive', '1', true);
    PERFORM set_config('app.skip_order_delete_stock', '1', true);
    PERFORM set_config('app.skip_order_delete_vouchers', '1', true);
    DELETE FROM public.orders
    WHERE id = ANY(v_order_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
    PERFORM set_config('app.skip_deleted_order_archive', '0', true);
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

REVOKE ALL ON FUNCTION public.bulk_delete_orders_auto_stock(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_delete_orders_auto_stock(UUID[]) TO authenticated;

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
    v_ord public.orders%ROWTYPE;
    v_items_snapshot JSONB;
    v_vouchers_snapshot JSONB;
    v_order_voucher_count INTEGER;
    v_order_stock_restored BOOLEAN;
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

    FOR v_ord IN
        SELECT *
        FROM public.orders
        WHERE id = ANY(v_order_ids)
    LOOP
        SELECT COALESCE(jsonb_agg(to_jsonb(oi.*) ORDER BY oi.created_at ASC, oi.id ASC), '[]'::jsonb)
        INTO v_items_snapshot
        FROM public.order_items oi
        WHERE oi.order_id = v_ord.id;

        SELECT
            COALESCE(jsonb_agg(to_jsonb(cv.*) ORDER BY cv.created_at ASC, cv.id ASC), '[]'::jsonb),
            COUNT(*)::INTEGER
        INTO v_vouchers_snapshot, v_order_voucher_count
        FROM public.cash_vouchers cv
        WHERE cv.order_id = v_ord.id;

        v_order_stock_restored := (
            COALESCE(p_adjust_stock, false)
            AND COALESCE(v_ord.status, 'pending') <> 'cancelled'
            AND COALESCE(v_ord.stock_deducted, false) = true
        );

        PERFORM public.archive_order_to_deleted_orders(
            v_ord,
            v_items_snapshot,
            v_vouchers_snapshot,
            v_order_stock_restored,
            CASE WHEN COALESCE(p_delete_linked_vouchers, true) THEN v_order_voucher_count ELSE 0 END,
            'admin_bulk_delete'
        );
    END LOOP;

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

    PERFORM set_config('app.skip_deleted_order_archive', '1', true);
    PERFORM set_config('app.skip_order_delete_stock', '1', true);
    PERFORM set_config('app.skip_order_delete_vouchers', '1', true);
    DELETE FROM public.orders
    WHERE id = ANY(v_order_ids);
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
    PERFORM set_config('app.skip_deleted_order_archive', '0', true);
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

REVOKE ALL ON FUNCTION public.admin_bulk_delete_orders(UUID[], BOOLEAN, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_bulk_delete_orders(UUID[], BOOLEAN, BOOLEAN) TO authenticated;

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
    IF auth.uid() IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
        RAISE EXCEPTION 'Bạn không có quyền khôi phục đơn hàng đã xóa';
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
