# Quản lý Script Cơ sở dữ liệu Supabase (`db_creat/`)

## 1. Khởi tạo cơ sở dữ liệu mới từ đầu (cho shop mới)
- Chạy **duy nhất 1 file**: `db_creat/schema.sql` trong **Supabase SQL Editor**.
- File `schema.sql` đã bao gồm toàn bộ cấu trúc bảng, phân quyền 3 vai trò (`staff` / `manager` / `admin`), view `public_products`, hàm RPC (`create_public_order`, `create_purchase_order`), RLS policies và Storage bucket `product-images` mới nhất.
- **Lưu ý**: `schema.sql` có lệnh `DROP` ở đầu file nên **chỉ dùng khi tạo mới từ đầu**, không chạy đè lên database đang có dữ liệu thật.

## 2. Nâng cấp cơ sở dữ liệu đang chạy (không mất dữ liệu)
Mỗi lần nâng cấp cấu trúc database, hệ thống sẽ thêm 1 file đánh số tăng dần:
- `db_creat/upgrade_schema_01.sql`: Nâng cấp nền tảng (3 vai trò `staff`/`manager`/`admin`, `user_profiles`, `discount_amount` cho đơn hàng, module nhập hàng `purchase_orders`, Storage `product-images`).
- `db_creat/upgrade_schema_02.sql`: Thêm cột `variants` cho `products` và cập nhật view `public_products` (thêm `variants`, ẩn `stock_quantity` với khách chưa đăng nhập).
- `db_creat/upgrade_schema_03.sql` – `upgrade_schema_06.sql`: Mở rộng POS nhiều đơn, trạng thái giao hàng/thanh toán, phụ phí, Sổ quỹ Thu/Chi & Công nợ, xóa/gộp khách hàng.
- `db_creat/upgrade_schema_07.sql`: Bổ sung RPC quản lý hàng loạt dành riêng cho `admin` (`admin_bulk_delete_orders`, `admin_bulk_delete_purchase_orders`) hỗ trợ tùy chọn điều chỉnh tồn kho.
- `db_creat/upgrade_schema_08.sql`: Bổ sung hệ thống nhiều bảng giá bán buôn (`price_tiers`, `product_tier_prices`, `customers.default_price_tier_id`), RPC `create_wholesale_order` dành cho `manager`/`admin`, và tự động trừ/hoàn tồn kho theo đơn hàng (`stock_deducted`, nhân hệ số `conversion_factor`).
- `db_creat/upgrade_schema_09.sql`: Cập nhật view `public_products` để công khai `stock_quantity` (tồn kho) và `ordered_quantity` (khách đã đặt) cho tất cả khách truy cập trang chủ.
- `db_creat/upgrade_schema_10.sql`: Thêm cột `updated_at` vào view `public_products` để hỗ trợ sắp xếp mặc định theo hàng hóa mới nhất / cập nhật gần nhất; bổ sung các hàm RPC thao tác hàng loạt tự động cộng trừ tồn kho và công nợ (`bulk_update_orders_status`, `bulk_delete_orders_auto_stock`, `bulk_delete_purchase_orders_auto_stock`).
- `db_creat/upgrade_schema_11.sql`: Bổ sung bảng `public.shop_settings` lưu thông tin cửa hàng, SEO tiêu đề, nội dung/bật-tắt các khối trang chủ và mẫu in đặt hàng / mẫu in hóa đơn bán hàng (chỉ `admin` được chỉnh sửa).
- `db_creat/upgrade_schema_12.sql`: Bổ sung cột `vat_percent` (`%` thuế giá trị gia tăng) cho `categories` và `products` (không cộng thêm vào giá bán), cập nhật view `public_products` và RPC `create_purchase_order` để hỗ trợ nhập VAT khi tạo sản phẩm mới trong phiếu nhập hàng.

> Nếu DB trước đó đã chạy bản gộp cũ (`supabase_schema.sql` hoặc `upgrade_schema.sql`), khi có nâng cấp mới chỉ cần chạy các file `upgrade_schema_XX.sql` từ mốc mới trở đi.
