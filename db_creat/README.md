# Quản lý Script Cơ sở dữ liệu Supabase (`db_creat/`)

## 1. Khởi tạo cơ sở dữ liệu mới từ đầu (cho shop mới)
- Chạy **duy nhất 1 file**: `db_creat/schema.sql` trong **Supabase SQL Editor**.
- File `schema.sql` luôn được tổng hợp đầy đủ toàn bộ bảng, cột, chỉ mục, trigger đồng bộ liên bảng, thẻ kho, sổ quỹ, view `public_products`, hàm RPC, RLS policies và Storage bucket `product-images` mới nhất.
- **Lưu ý**: `schema.sql` có lệnh `DROP` ở đầu file nên **chỉ dùng khi tạo mới từ đầu**, không chạy đè lên database đang có dữ liệu thật.

## 2. Nâng cấp cơ sở dữ liệu đang chạy (không mất dữ liệu)
Folder này luôn giữ lại tối đa **3 file `upgrade_schema_XX.sql` mới nhất** (các bản nâng cấp cũ hơn đã được gộp đầy đủ vào `schema.sql`):
- `db_creat/upgrade_schema_18.sql`: Gỡ bỏ ràng buộc chặn SĐT (nếu có), bổ sung `normalize_customer_phone` / `customer_phone_tokens` và chỉ mục GIN nhận diện khách theo từng SĐT thành phần (hỗ trợ SĐT 10 chữ số, 2 SĐT cách nhau bởi `,` `;` `/`, hoặc trường SĐT/Tên tự điền giống nhau khi nhập thiếu 1 trong 2).
- `db_creat/upgrade_schema_19.sql`: Bổ sung `order_items.cost_price` snapshot giá vốn lúc bán, cập nhật RPC tạo/sửa đơn bán lẻ & bán buôn tự động lưu giá vốn, và thêm RPC `recalculate_shop_metrics()` đối soát số liệu toàn hệ thống.
- `db_creat/upgrade_schema_20.sql`: Bổ sung cột `orders.order_source` (`storefront` | `pos` | `wholesale`), chỉ mục `idx_orders_order_source` và cập nhật RPC `create_public_order` / `create_wholesale_order` để đánh dấu vĩnh viễn các đơn hàng khách tự đặt từ trang chủ.
