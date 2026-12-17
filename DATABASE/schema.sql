-- =====================================================================
-- StylishFashion | Checkpoint 02 | PostgreSQL Schema (Merged)
-- Merged from: stylishfashion.sql + hai_checkout_additions.sql + migration_add_user_address_status.sql
-- Run:   $env:PGCLIENTENCODING = "UTF8"
--        psql -U postgres -c "CREATE DATABASE stylishfashion ENCODING 'UTF8';"
--        psql -U postgres -d stylishfashion -f DATABASE/schema.sql
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;  -- bcrypt-compatible hashing for sample users

DROP TABLE IF EXISTS order_items, orders, coupons, product_variants, products, categories, users CASCADE;

-- 1. users ------------------------------------------------------------
CREATE TABLE users (
    id            SERIAL PRIMARY KEY,
    full_name     VARCHAR(100) NOT NULL,
    email         VARCHAR(150) NOT NULL UNIQUE,
    phone         VARCHAR(20),
    address       TEXT,                                   -- shipping/home address (used by authController)
    password_hash VARCHAR(255) NOT NULL,
    role          VARCHAR(10)  NOT NULL DEFAULT 'customer'
                  CHECK (role IN ('customer', 'admin')),
    status        VARCHAR(20)  NOT NULL DEFAULT 'active', -- account status (active / inactive / blocked)
    created_at    TIMESTAMP    NOT NULL DEFAULT NOW()
);

-- 2. categories -------------------------------------------------------
CREATE TABLE categories (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(100) NOT NULL UNIQUE,
    description TEXT,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 3. products ---------------------------------------------------------
CREATE TABLE products (
    id          SERIAL PRIMARY KEY,
    category_id INT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    name        VARCHAR(200) NOT NULL,
    description TEXT,
    image_url   VARCHAR(500),
    is_featured BOOLEAN NOT NULL DEFAULT FALSE,  -- "Featured products" on the home page
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,   -- soft delete when product already has orders
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_products_category ON products(category_id);

-- 4. product_variants -------------------------------------------------
CREATE TABLE product_variants (
    id             SERIAL PRIMARY KEY,
    product_id     INT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    size           VARCHAR(10) NOT NULL,
    color          VARCHAR(30) NOT NULL,
    price          NUMERIC(12,0) NOT NULL CHECK (price >= 0),          -- VND
    stock_quantity INT NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
    UNIQUE (product_id, size, color)
);
CREATE INDEX idx_variants_product ON product_variants(product_id);

-- 5. coupons ----------------------------------------------------------
CREATE TABLE coupons (
    id              SERIAL PRIMARY KEY,
    code            VARCHAR(30) NOT NULL UNIQUE,
    description     TEXT,
    discount_type   VARCHAR(10) NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
    discount_value  NUMERIC(12,2) NOT NULL CHECK (discount_value > 0),
    min_order_value NUMERIC(12,0) NOT NULL DEFAULT 0,
    max_uses        INT,
    used_count      INT NOT NULL DEFAULT 0,
    starts_at       TIMESTAMP,
    expires_at      TIMESTAMP,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE
);

-- 6. orders -----------------------------------------------------------
CREATE TABLE orders (
    id               SERIAL PRIMARY KEY,
    user_id          INT REFERENCES users(id) ON DELETE SET NULL,   -- NULL = guest checkout
    coupon_id        INT REFERENCES coupons(id) ON DELETE SET NULL,
    customer_name    VARCHAR(100) NOT NULL,
    customer_phone   VARCHAR(20)  NOT NULL,
    shipping_address TEXT         NOT NULL,
    subtotal         NUMERIC(12,0) NOT NULL CHECK (subtotal >= 0),
    delivery_fee     NUMERIC(12,0) NOT NULL DEFAULT 0,              -- Fixed delivery fee stored on each order
    member_discount  NUMERIC(12,0) NOT NULL DEFAULT 0,              -- 5% for members, 0 for guests
    coupon_discount  NUMERIC(12,0) NOT NULL DEFAULT 0,
    total_amount     NUMERIC(12,0) NOT NULL CHECK (total_amount >= 0),
    payment_method   VARCHAR(15) NOT NULL DEFAULT 'cod'
                     CHECK (payment_method IN ('cod', 'card_simulated')),
    payment_status   VARCHAR(10) NOT NULL DEFAULT 'unpaid'
                     CHECK (payment_status IN ('unpaid', 'paid', 'refunded')),
    status           VARCHAR(15) NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','confirmed','shipping','completed','cancelled')),
    created_at       TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_orders_user   ON orders(user_id);
CREATE INDEX idx_orders_status ON orders(status);

-- 7. order_items ------------------------------------------------------
CREATE TABLE order_items (
    id           SERIAL PRIMARY KEY,
    order_id     INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    variant_id   INT NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
    product_name VARCHAR(200) NOT NULL,      -- snapshot at purchase time
    size         VARCHAR(10)  NOT NULL,
    color        VARCHAR(30)  NOT NULL,
    unit_price   NUMERIC(12,0) NOT NULL,
    quantity     INT NOT NULL CHECK (quantity > 0),
    line_total   NUMERIC(12,0) NOT NULL
);
CREATE INDEX idx_order_items_order ON order_items(order_id);