-- Product photos. The files live in /images and are served by CODE/server.js.
-- Only needed for a database whose products have no image_url. Safe to run more than once.
--   psql -U postgres -d stylishfashion -f DATABASE/product_images.sql

UPDATE products SET image_url = '/images/tshirt-basic.jpg'     WHERE name = 'Basic Cotton T-Shirt';
UPDATE products SET image_url = '/images/tshirt-graphic.jpg'   WHERE name = 'Oversize Graphic Tee';
UPDATE products SET image_url = '/images/polo-classic.jpg'     WHERE name = 'Classic Pique Polo';
UPDATE products SET image_url = '/images/polo-slim.jpg'        WHERE name = 'Slim Fit Polo';
UPDATE products SET image_url = '/images/hoodie-essential.jpg' WHERE name = 'Essential Pullover Hoodie';
UPDATE products SET image_url = '/images/hoodie-zip.jpg'       WHERE name = 'Zip-Up Hoodie';