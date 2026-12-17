-- Run this ONLY if you already created the database with the old script.
-- It adds the two columns authController.js needs, without deleting any data.
ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active';

UPDATE users SET address = '1 Võ Văn Ngân, Thủ Đức, TP.HCM' WHERE email = 'admin@stylishfashion.vn' AND address IS NULL;
UPDATE users SET address = '45 Lê Lợi, Q1, TP.HCM'          WHERE email = 'an.nguyen@example.com'   AND address IS NULL;
UPDATE users SET address = '88 Nguyễn Trãi, Q5, TP.HCM'     WHERE email = 'binh.tran@example.com'   AND address IS NULL;