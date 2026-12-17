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
- `db_creat/upgrade_schema_21.sql`: Bổ sung bảng `deleted_orders` lưu snapshot đơn hàng đã xóa kèm RPC `restore_deleted_order(UUID)` khôi phục đơn về trạng thái chờ xử lý và trừ lại tồn kho.
- `db_creat/upgrade_schema_22.sql`: Siết phân quyền cho role `staff` ở tầng RLS & RPC (chỉ xem đơn/phiếu thu chi của mình trong 7 ngày, khóa sửa/hủy/unpay đơn đã hoàn tất hoặc quá 24h, ẩn `cost_price` qua view `staff_order_items`, và chặn xem/khôi phục `deleted_orders`).
- `db_creat/upgrade_schema_23.sql`: Bật Supabase Realtime cho 6 bảng (`orders`, `order_items`, `deleted_orders`, `products`, `cash_vouchers`, `customers`) để đồng bộ trạng thái liên tục cho người dùng đã đăng nhập.
- `db_creat/upgrade_schema_24.sql`: Bổ sung RPC `update_purchase_order(...)` cho phép Manager/Admin sửa đơn nhập hàng và tự động đối soát tồn kho (`stock_movements`), giá vốn/giá bán và phiếu chi tự động (`cash_vouchers`).
- `db_creat/upgrade_schema_25.sql`: Công khai cột `purchase_pack_options` qua view `public.public_products` để trang bán hàng công khai (Storefront) hiển thị đầy đủ nhiều quy cách và giá bán riêng theo quy cách.

