-- ============================================================================
-- Văn Phòng Phẩm Hương Long - Nâng cấp Cơ sở dữ liệu (Upgrade Schema 09)
-- Chức năng:
--   1. Cập nhật view public.public_products để luôn trả về stock_quantity
--      (số lượng tồn kho) và ordered_quantity (số lượng khách đã đặt) cho
--      tất cả mọi người (kể cả khách vãng lai chưa đăng nhập), đồng bộ với
--      chế độ hiển thị trên trang chủ.
-- LƯU Ý: An toàn khi chạy trên DB đang có dữ liệu thật (không DROP bảng).
-- ============================================================================

DROP VIEW IF EXISTS public.public_products;

CREATE VIEW public.public_products AS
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
    p.created_at
FROM public.products p
LEFT JOIN public.categories c ON p.category_id = c.id
WHERE p.is_active = true
  AND (c.is_active IS NULL OR c.is_active = true);

GRANT SELECT ON public.public_products TO anon, authenticated;
