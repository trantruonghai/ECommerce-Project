-- =====================================================================
-- Columns that Hải's checkout / product API needs on top of stylishfashion.sql.
-- Safe to run more than once. Ask Lăng Minh Đức to merge these into the team schema.
--   psql -U postgres -d stylishfashion -f DATABASE/hai_checkout_additions.sql
-- =====================================================================

-- Fixed delivery fee stored on each order
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_fee NUMERIC(12,0) NOT NULL DEFAULT 0;

-- Simulated payment (no real payment is made)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method VARCHAR(15) NOT NULL DEFAULT 'cod'
    CHECK (payment_method IN ('cod', 'card_simulated'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status VARCHAR(10) NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'paid', 'refunded'));

-- "Featured products" on the home page
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE products SET is_featured = TRUE WHERE name IN ('Basic Cotton T-Shirt', 'Classic Pique Polo', 'Essential Pullover Hoodie');
