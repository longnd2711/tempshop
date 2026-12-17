-- ============================================================================
-- Script nâng cấp CSDL (Bản 25)
-- Công khai cấu hình nhiều quy cách bán & giá bán riêng theo quy cách (purchase_pack_options)
-- ra view public.public_products để Trang bán hàng công khai (Storefront) đọc được:
--   1. Đảm bảo cột public.products.purchase_pack_options tồn tại (JSONB).
--   2. Cập nhật view public.public_products (thêm p.purchase_pack_options ở cuối danh sách cột
--      để tương thích CREATE OR REPLACE VIEW không làm lệch vị trí cột cũ).
--   3. Giữ nguyên quyền SELECT cho anon, authenticated.
-- ============================================================================

ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS purchase_pack_options JSONB NOT NULL DEFAULT '[]'::jsonb;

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
    p.updated_at,
    p.vat_percent,
    c.vat_percent AS category_vat_percent,
    p.is_featured,
    COALESCE(c.is_featured, false) AS category_is_featured,
    COALESCE(s90.sales_count_90d, 0) AS sales_count_90d,
    p.purchase_pack_options
FROM public.products p
LEFT JOIN public.categories c ON p.category_id = c.id
LEFT JOIN public.get_product_sales_90d() s90 ON s90.product_id = p.id
WHERE p.is_active = true
  AND (c.is_active IS NULL OR c.is_active = true);

GRANT SELECT ON public.public_products TO anon, authenticated;
