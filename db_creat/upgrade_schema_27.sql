-- ============================================================================
-- Script nâng cấp CSDL (Bản 27)
-- 1. Tạo hàm chuẩn hóa tên khách hàng public.normalize_customer_full_name
--    (bỏ dấu cách đầu/cuối, gộp nhiều dấu cách liên tiếp thành 1, chữ thường).
-- 2. Tự động gộp TẤT CẢ các khách hàng bị trùng tên (sau khi chuẩn hóa) trước
--    khi tạo ràng buộc duy nhất:
--      - Bỏ qua tên trống (''), 'Khách lẻ', 'Khách sỉ'.
--      - Ưu tiên giữ bản ghi chính có SĐT thật (dạng số), rồi đến tổng số đơn
--        nhiều hơn, rồi đến updated_at mới nhất.
--      - Chuyển toàn bộ orders.customer_id và cash_vouchers.customer_id về bản
--        ghi chính; gộp SĐT thật không trùng (ngăn bởi dấu phẩy), gộp địa chỉ
--        bằng merge_customer_addresses, gộp ghi chú khác nhau, giữ lại thông tin
--        bổ sung đầu tiên không rỗng (area, tax_code, bank_*, email, bảng giá).
--      - Tính lại chính xác total_orders, total_spent, last_order_at.
--      - Xóa các bản ghi trùng đã gộp.
-- 3. Tạo partial unique index uq_customers_nonempty_full_name để đảm bảo tên
--    khách hàng luôn duy nhất về sau.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.normalize_customer_full_name(p_name TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT LOWER(REGEXP_REPLACE(TRIM(COALESCE(p_name, '')), '\s+', ' ', 'g'));
$$;

DO $$
DECLARE
    v_group RECORD;
    v_row RECORD;
    v_primary public.customers%ROWTYPE;
    v_dup_ids UUID[];
    v_merged_phone TEXT;
    v_phone_token TEXT;
    v_phone_parts TEXT[];
    v_seen_phones TEXT[];
    v_merged_address TEXT;
    v_merged_notes TEXT;
    v_seen_notes TEXT[];
    v_note_trim TEXT;
    v_merged_area TEXT;
    v_merged_group TEXT;
    v_merged_tax_code TEXT;
    v_merged_bank_account TEXT;
    v_merged_bank_name TEXT;
    v_merged_email TEXT;
    v_merged_price_tier_id UUID;
    v_merged_full_name TEXT;
    v_moved_orders INTEGER;
    v_moved_vouchers INTEGER;
    v_total_orders INTEGER;
    v_total_spent NUMERIC(12, 2);
    v_last_order_at TIMESTAMPTZ;
    v_group_count INTEGER := 0;
BEGIN
    FOR v_group IN
        SELECT
            public.normalize_customer_full_name(full_name) AS norm_name,
            COUNT(*) AS cnt
        FROM public.customers
        WHERE public.normalize_customer_full_name(full_name) NOT IN ('', 'khách lẻ', 'khách sỉ')
        GROUP BY 1
        HAVING COUNT(*) > 1
        ORDER BY 1
    LOOP
        v_group_count := v_group_count + 1;

        -- Chọn bản ghi chính: ưu tiên có SĐT thật -> nhiều đơn -> mới cập nhật nhất
        SELECT c.*
        INTO v_primary
        FROM public.customers c
        WHERE public.normalize_customer_full_name(c.full_name) = v_group.norm_name
        ORDER BY
            CASE
                WHEN COALESCE(TRIM(c.phone), '') <> ''
                     AND TRIM(c.phone) ~ '^[\d\s.\-,;/]+$'
                THEN 0
                ELSE 1
            END,
            COALESCE(c.total_orders, 0) DESC,
            c.updated_at DESC,
            c.created_at DESC,
            c.id ASC
        LIMIT 1;

        SELECT ARRAY_AGG(c.id)
        INTO v_dup_ids
        FROM public.customers c
        WHERE public.normalize_customer_full_name(c.full_name) = v_group.norm_name
          AND c.id <> v_primary.id;

        IF v_dup_ids IS NULL OR COALESCE(array_length(v_dup_ids, 1), 0) = 0 THEN
            CONTINUE;
        END IF;

        -- Khởi tạo giá trị gộp từ các bản ghi (bản ghi chính đứng đầu)
        v_seen_phones := ARRAY[]::TEXT[];
        v_merged_address := '';
        v_merged_notes := NULL;
        v_seen_notes := ARRAY[]::TEXT[];
        v_merged_area := NULL;
        v_merged_group := NULL;
        v_merged_tax_code := NULL;
        v_merged_bank_account := NULL;
        v_merged_bank_name := NULL;
        v_merged_email := NULL;
        v_merged_price_tier_id := NULL;
        v_merged_full_name := REGEXP_REPLACE(TRIM(v_primary.full_name), '\s+', ' ', 'g');

        FOR v_row IN
            SELECT c.*
            FROM public.customers c
            WHERE public.normalize_customer_full_name(c.full_name) = v_group.norm_name
            ORDER BY
                CASE WHEN c.id = v_primary.id THEN 0 ELSE 1 END,
                CASE
                    WHEN COALESCE(TRIM(c.phone), '') <> ''
                         AND TRIM(c.phone) ~ '^[\d\s.\-,;/]+$'
                    THEN 0
                    ELSE 1
                END,
                COALESCE(c.total_orders, 0) DESC,
                c.updated_at DESC,
                c.created_at DESC,
                c.id ASC
        LOOP
            -- Chỉ gộp các SĐT thật dạng số (bỏ qua dữ liệu cũ từng chép tên vào cột phone)
            IF COALESCE(TRIM(v_row.phone), '') <> ''
               AND TRIM(v_row.phone) ~ '^[\d\s.\-,;/]+$'
            THEN
                v_phone_parts := STRING_TO_ARRAY(
                    REGEXP_REPLACE(
                        REGEXP_REPLACE(TRIM(v_row.phone), '[\s.-]', '', 'g'),
                        '[;/]+',
                        ',',
                        'g'
                    ),
                    ','
                );
                FOREACH v_phone_token IN ARRAY v_phone_parts
                LOOP
                    v_phone_token := TRIM(COALESCE(v_phone_token, ''));
                    IF v_phone_token <> '' AND NOT (v_phone_token = ANY(v_seen_phones)) THEN
                        v_seen_phones := ARRAY_APPEND(v_seen_phones, v_phone_token);
                    END IF;
                END LOOP;
            END IF;

            IF COALESCE(TRIM(v_row.default_address), '') <> '' THEN
                v_merged_address := public.merge_customer_addresses(v_merged_address, v_row.default_address);
            END IF;

            v_note_trim := COALESCE(TRIM(v_row.notes), '');
            IF v_note_trim <> '' AND NOT (LOWER(v_note_trim) = ANY(v_seen_notes)) THEN
                v_seen_notes := ARRAY_APPEND(v_seen_notes, LOWER(v_note_trim));
                IF COALESCE(v_merged_notes, '') = '' THEN
                    v_merged_notes := v_note_trim;
                ELSE
                    v_merged_notes := v_merged_notes || E'\n' || v_note_trim;
                END IF;
            END IF;

            IF v_merged_area IS NULL AND NULLIF(TRIM(COALESCE(v_row.area, '')), '') IS NOT NULL THEN
                v_merged_area := TRIM(v_row.area);
            END IF;
            IF TRIM(COALESCE(v_row.customer_group, '')) = 'Khách sỉ' THEN
                v_merged_group := 'Khách sỉ';
            ELSIF v_merged_group IS NULL AND NULLIF(TRIM(COALESCE(v_row.customer_group, '')), '') IS NOT NULL THEN
                v_merged_group := TRIM(v_row.customer_group);
            END IF;
            IF v_merged_tax_code IS NULL AND NULLIF(TRIM(COALESCE(v_row.tax_code, '')), '') IS NOT NULL THEN
                v_merged_tax_code := TRIM(v_row.tax_code);
            END IF;
            IF v_merged_bank_account IS NULL AND NULLIF(TRIM(COALESCE(v_row.bank_account, '')), '') IS NOT NULL THEN
                v_merged_bank_account := TRIM(v_row.bank_account);
            END IF;
            IF v_merged_bank_name IS NULL AND NULLIF(TRIM(COALESCE(v_row.bank_name, '')), '') IS NOT NULL THEN
                v_merged_bank_name := TRIM(v_row.bank_name);
            END IF;
            IF v_merged_email IS NULL AND NULLIF(TRIM(COALESCE(v_row.email, '')), '') IS NOT NULL THEN
                v_merged_email := TRIM(v_row.email);
            END IF;
            IF v_merged_price_tier_id IS NULL AND v_row.default_price_tier_id IS NOT NULL THEN
                v_merged_price_tier_id := v_row.default_price_tier_id;
            END IF;
        END LOOP;

        v_merged_phone := CASE
            WHEN COALESCE(array_length(v_seen_phones, 1), 0) > 0
                THEN public.normalize_customer_phone(ARRAY_TO_STRING(v_seen_phones, ','))
            ELSE ''
        END;

        -- Tránh va chạm nếu chuỗi SĐT ghép trùng với một khách khác ngoài nhóm
        IF v_merged_phone <> '' AND EXISTS (
            SELECT 1 FROM public.customers
            WHERE phone = v_merged_phone
              AND id <> v_primary.id
              AND NOT (id = ANY(v_dup_ids))
        ) THEN
            v_merged_phone := CASE
                WHEN COALESCE(TRIM(v_primary.phone), '') <> ''
                     AND TRIM(v_primary.phone) ~ '^[\d\s.\-,;/]+$'
                THEN public.normalize_customer_phone(v_primary.phone)
                ELSE ''
            END;
        END IF;

        -- Chuyển toàn bộ khóa ngoại về bản ghi chính
        UPDATE public.orders
        SET customer_id = v_primary.id
        WHERE customer_id = ANY(v_dup_ids);
        GET DIAGNOSTICS v_moved_orders = ROW_COUNT;

        UPDATE public.cash_vouchers
        SET customer_id = v_primary.id
        WHERE customer_id = ANY(v_dup_ids);
        GET DIAGNOSTICS v_moved_vouchers = ROW_COUNT;

        -- Xóa bản ghi trùng trước khi cập nhật SĐT chính (tránh đụng uq_customers_nonempty_phone)
        DELETE FROM public.customers
        WHERE id = ANY(v_dup_ids);

        -- Tính lại thống kê từ đơn hàng chưa hủy
        SELECT
            COUNT(*)::INTEGER,
            COALESCE(SUM(total_amount), 0),
            MAX(created_at)
        INTO v_total_orders, v_total_spent, v_last_order_at
        FROM public.orders
        WHERE customer_id = v_primary.id
          AND COALESCE(status, 'pending') <> 'cancelled';

        UPDATE public.customers
        SET
            full_name = v_merged_full_name,
            phone = v_merged_phone,
            default_address = COALESCE(v_merged_address, ''),
            notes = COALESCE(v_merged_notes, ''),
            area = v_merged_area,
            customer_group = COALESCE(v_merged_group, 'Khách lẻ'),
            tax_code = v_merged_tax_code,
            bank_account = v_merged_bank_account,
            bank_name = v_merged_bank_name,
            email = v_merged_email,
            default_price_tier_id = v_merged_price_tier_id,
            total_orders = COALESCE(v_total_orders, 0),
            total_spent = COALESCE(v_total_spent, 0),
            last_order_at = COALESCE(v_last_order_at, v_primary.last_order_at)
        WHERE id = v_primary.id;

        v_merged_notes := NULL;

        RAISE NOTICE 'Đã gộp nhóm "%" -> giữ ID %, gộp % bản ghi trùng (chuyển % đơn, % phiếu thu/chi, SĐT: "%").',
            v_merged_full_name,
            v_primary.id,
            COALESCE(array_length(v_dup_ids, 1), 0),
            v_moved_orders,
            v_moved_vouchers,
            v_merged_phone;
    END LOOP;

    RAISE NOTICE 'Hoàn tất kiểm tra/gộp % nhóm khách hàng trùng tên.', v_group_count;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_nonempty_full_name
    ON public.customers (public.normalize_customer_full_name(full_name))
    WHERE public.normalize_customer_full_name(full_name) NOT IN ('', 'khách lẻ', 'khách sỉ');
