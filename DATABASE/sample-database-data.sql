-- =====================================================================
-- StylishFashion | Checkpoint 02 | PostgreSQL Sample Data
-- Run AFTER schema.sql:
--   $env:PGCLIENTENCODING = "UTF8"
--   psql -U postgres -d stylishfashion -f DATABASE/sample-database-data.sql
-- =====================================================================

-- Users (admin: admin@stylishfashion.vn / Admin@123 ; customer: Customer@123)
INSERT INTO users (full_name, email, phone, address, password_hash, role, status) VALUES
 ('Administrator',  'admin@stylishfashion.vn', '0900000001', '1 Võ Văn Ngân, Thủ Đức, TP.HCM', crypt('Admin@123',    gen_salt('bf', 10)), 'admin',    'active'),
 ('Nguyễn Văn An',  'an.nguyen@example.com',   '0900000002', '45 Lê Lợi, Q1, TP.HCM',          crypt('Customer@123', gen_salt('bf', 10)), 'customer', 'active'),
 ('Trần Thị Bình',  'binh.tran@example.com',   '0900000003', '88 Nguyễn Trãi, Q5, TP.HCM',     crypt('Customer@123', gen_salt('bf', 10)), 'customer', 'active');

-- Categories
INSERT INTO categories (name, description) VALUES
 ('T-Shirts',    'Áo thun cổ tròn thoải mái hằng ngày'),
 ('Polo Shirts', 'Áo polo lịch sự, phù hợp đi làm và đi chơi'),
 ('Hoodies',     'Áo hoodie giữ ấm, phong cách streetwear');

-- Products (includes image_url and is_featured)
INSERT INTO products (category_id, name, description, image_url, is_featured) VALUES
 (1, 'Basic Cotton T-Shirt',   'Áo thun cotton 100%, form regular.',        '/images/tshirt-basic.jpg',     TRUE),
 (1, 'Oversize Graphic Tee',   'Áo thun oversize in hình graphic.',         '/images/tshirt-graphic.jpg',   FALSE),
 (2, 'Classic Pique Polo',     'Áo polo vải pique thoáng mát.',             '/images/polo-classic.jpg',     TRUE),
 (2, 'Slim Fit Polo',          'Áo polo slim fit trẻ trung.',               '/images/polo-slim.jpg',        FALSE),
 (3, 'Essential Pullover Hoodie','Hoodie nỉ bông dày dặn, có mũ.',          '/images/hoodie-essential.jpg', TRUE),
 (3, 'Zip-Up Hoodie',          'Hoodie khoá kéo, 2 túi hông.',              '/images/hoodie-zip.jpg',       FALSE);

-- Variants: sizes x colors with different price / stock
INSERT INTO product_variants (product_id, size, color, price, stock_quantity) VALUES
 (1,'S','White',150000,40),(1,'M','White',150000,50),(1,'L','White',150000,35),
 (1,'M','Black',150000,45),(1,'L','Black',150000,30),(1,'XL','Black',160000,20),
 (2,'M','Black',220000,25),(2,'L','Black',220000,25),(2,'L','Beige',220000,15),(2,'XL','Beige',230000,10),
 (3,'S','Navy',280000,20),(3,'M','Navy',280000,30),(3,'L','Navy',280000,25),
 (3,'M','White',280000,22),(3,'L','White',280000,18),
 (4,'M','Black',300000,20),(4,'L','Black',300000,20),(4,'M','Green',300000,12),(4,'L','Green',300000,0),
 (5,'M','Gray',450000,30),(5,'L','Gray',450000,28),(5,'XL','Gray',470000,15),
 (5,'M','Black',450000,25),(5,'L','Black',450000,25),
 (6,'M','Black',520000,15),(6,'L','Black',520000,15),(6,'L','Navy',520000,10),(6,'XL','Navy',540000,8);

-- Coupons
INSERT INTO coupons (code, description, discount_type, discount_value, min_order_value, max_uses, expires_at) VALUES
 ('WELCOME10', 'Giảm 10% cho đơn từ 300.000đ',  'percent', 10,     300000, 100, NOW() + INTERVAL '90 days'),
 ('FREESHIP30','Giảm 30.000đ cho đơn từ 500.000đ','fixed',  30000,  500000, 200, NOW() + INTERVAL '60 days');

-- Sample orders: one guest, one member (5% discount)
INSERT INTO orders (user_id, customer_name, customer_phone, shipping_address, subtotal, delivery_fee, member_discount, total_amount, payment_method, payment_status, status)
VALUES (NULL, 'Khách vãng lai', '0911111111', '12 Nguyễn Huệ, Q1, TP.HCM', 370000, 0, 0, 370000, 'cod', 'unpaid', 'pending');
INSERT INTO order_items (order_id, variant_id, product_name, size, color, unit_price, quantity, line_total) VALUES
 (1, 2,  'Basic Cotton T-Shirt', 'M', 'White', 150000, 1, 150000),
 (1, 7,  'Oversize Graphic Tee', 'M', 'Black', 220000, 1, 220000);

INSERT INTO orders (user_id, customer_name, customer_phone, shipping_address, subtotal, delivery_fee, member_discount, total_amount, payment_method, payment_status, status)
VALUES (2, 'Nguyễn Văn An', '0900000002', '45 Lê Lợi, Q1, TP.HCM', 450000, 0, 22500, 427500, 'cod', 'unpaid', 'confirmed');
INSERT INTO order_items (order_id, variant_id, product_name, size, color, unit_price, quantity, line_total) VALUES
 (2, 20, 'Essential Pullover Hoodie', 'M', 'Gray', 450000, 1, 450000);