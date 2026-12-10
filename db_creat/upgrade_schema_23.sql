-- ============================================================================
-- Script nâng cấp CSDL (Bản 23)
-- Bật Supabase Realtime cho 6 bảng cốt lõi để đồng bộ tức thì cho người dùng
-- đã đăng nhập:
--   - public.orders
--   - public.order_items
--   - public.deleted_orders
--   - public.products
--   - public.cash_vouchers
--   - public.customers
-- Chạy an toàn nhiều lần (idempotent): tự bỏ qua bảng đã có trong publication.
-- ============================================================================

DO $$
DECLARE
    v_tbl TEXT;
    v_tables TEXT[] := ARRAY[
        'orders',
        'order_items',
        'deleted_orders',
        'products',
        'cash_vouchers',
        'customers'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_tables
    LOOP
        IF EXISTS (
            SELECT 1
            FROM pg_tables
            WHERE schemaname = 'public'
              AND tablename = v_tbl
        ) AND NOT EXISTS (
            SELECT 1
            FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = v_tbl
        ) THEN
            EXECUTE format(
                'ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',
                v_tbl
            );
        END IF;
    END LOOP;
END
$$;
