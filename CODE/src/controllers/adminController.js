// Admin Backend – Lăng Minh Đức
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pool } = require('../config/db');

const VALID_STATUS = ['pending', 'confirmed', 'shipping', 'completed', 'cancelled'];

// Dùng chung helper response của nhóm (utils/response.js):
//   sendSuccess(res, status, message, data)   sendError(res, status, message)
const { sendSuccess, sendError } = require('../utils/response');

// Wrapper giữ nguyên cách gọi ok(res, message, data, status) trong file này.
const ok = (res, message, data = null, status = 200) =>
  sendSuccess(res, status, message, data);
const fail = (res, status, message) => sendError(res, status, message);

function handleError(res, err) {
  console.error(err);
  if (err.code === '23505') return fail(res, 400, 'Duplicate value');
  if (err.code === '23503') return fail(res, 400, 'Invalid reference (foreign key)');
  if (err.code === '23514') return fail(res, 400, 'Value violates a constraint');
  if (err.code === '22P02') return fail(res, 400, 'Invalid input format');
  return fail(res, 500, 'Internal server error');
}

// Chạy fn(client) trong 1 transaction; rollback nếu có lỗi.
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ============================== IMAGE UPLOAD ==========================
// Ảnh được lưu vào thư mục /images ở gốc dự án (server.js đã phục vụ thư mục này).
const IMAGES_DIR = path.join(__dirname, '..', '..', '..', 'images');

// Kiểm tra loại ảnh bằng "magic bytes", không tin vào tên file hay Content-Type.
function detectImageExt(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

// Body là file ảnh thô (express.raw), trả về { url: '/images/<tên-file>' }.
exports.uploadImage = async (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return fail(res, 400, 'Image file is required (JPG, PNG, WEBP or GIF, max 5 MB)');
  }
  const ext = detectImageExt(buf);
  if (!ext) return fail(res, 400, 'Only JPG, PNG, WEBP or GIF images are allowed');
  try {
    await fs.promises.mkdir(IMAGES_DIR, { recursive: true });
    const name = `upload-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
    await fs.promises.writeFile(path.join(IMAGES_DIR, name), buf);
    return ok(res, 'Image uploaded successfully', { url: `/images/${name}` }, 201);
  } catch (err) { return handleError(res, err); }
};

// ============================== PRODUCTS ==============================
exports.getProducts = async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT p.id, p.name, p.description, p.image_url, p.is_active, p.category_id,
             c.name AS category_name, p.created_at,
             COALESCE(json_agg(json_build_object(
               'id', v.id, 'size', v.size, 'color', v.color,
               'price', v.price, 'stock_quantity', v.stock_quantity
             ) ORDER BY v.id) FILTER (WHERE v.id IS NOT NULL), '[]') AS variants
      FROM products p
      JOIN categories c ON c.id = p.category_id
      LEFT JOIN product_variants v ON v.product_id = p.id
      GROUP BY p.id, c.name
      ORDER BY p.id`);
    return ok(res, 'Products retrieved successfully', rows);
  } catch (err) { return handleError(res, err); }
};

exports.createProduct = async (req, res) => {
  const { name, description, image_url, category_id, variants = [] } = req.body;
  if (!name || !category_id) return fail(res, 400, 'name and category_id are required');
  try {
    const product = await withTransaction(async (client) => {
      const { rows: [p] } = await client.query(
        `INSERT INTO products (name, description, image_url, category_id)
         VALUES ($1,$2,$3,$4) RETURNING *`,
        [name, description || null, image_url || null, category_id]);
      for (const v of variants) {
        await client.query(
          `INSERT INTO product_variants (product_id, size, color, price, stock_quantity)
           VALUES ($1,$2,$3,$4,$5)`,
          [p.id, v.size, v.color, v.price, v.stock_quantity ?? 0]);
      }
      return p;
    });
    return ok(res, 'Product created successfully', product, 201);
  } catch (err) { return handleError(res, err); }
};

// Biến thể có "id" -> cập nhật, không có "id" -> thêm mới.
exports.updateProduct = async (req, res) => {
  const { name, description, image_url, category_id, is_active, variants } = req.body;
  try {
    const product = await withTransaction(async (client) => {
      const { rows: [p] } = await client.query(
        `UPDATE products SET
           name = COALESCE($1,name), description = COALESCE($2,description),
           image_url = COALESCE($3,image_url), category_id = COALESCE($4,category_id),
           is_active = COALESCE($5,is_active), updated_at = NOW()
         WHERE id = $6 RETURNING *`,
        [name, description, image_url, category_id, is_active, req.params.id]);
      if (!p) return null;
      if (Array.isArray(variants)) {
        for (const v of variants) {
          if (v.id) {
            await client.query(
              `UPDATE product_variants SET
                 size = COALESCE($1,size), color = COALESCE($2,color),
                 price = COALESCE($3,price), stock_quantity = COALESCE($4,stock_quantity)
               WHERE id = $5 AND product_id = $6`,
              [v.size, v.color, v.price, v.stock_quantity, v.id, p.id]);
          } else {
            await client.query(
              `INSERT INTO product_variants (product_id, size, color, price, stock_quantity)
               VALUES ($1,$2,$3,$4,$5)`,
              [p.id, v.size, v.color, v.price, v.stock_quantity ?? 0]);
          }
        }
      }
      return p;
    });
    if (!product) return fail(res, 404, 'Product not found');
    return ok(res, 'Product updated successfully', product);
  } catch (err) { return handleError(res, err); }
};

// Xóa 1 biến thể (size/màu). Biến thể đã có trong đơn hàng thì không xóa được.
exports.deleteVariant = async (req, res) => {
  try {
    const { id, variantId } = req.params;
    const { rows: [used] } = await pool.query(
      'SELECT 1 FROM order_items WHERE variant_id=$1 LIMIT 1', [variantId]);
    if (used) return fail(res, 400, 'This size/color already has orders. Set its stock to 0 instead of deleting it');
    const { rowCount } = await pool.query(
      'DELETE FROM product_variants WHERE id=$1 AND product_id=$2', [variantId, id]);
    if (!rowCount) return fail(res, 404, 'Variant not found');
    return ok(res, 'Variant deleted successfully');
  } catch (err) { return handleError(res, err); }
};

// Chưa có đơn -> xóa hẳn; đã có đơn -> ẩn (is_active=false) để giữ lịch sử.
exports.deleteProduct = async (req, res) => {
  try {
    const id = req.params.id;
    const { rows: [exists] } = await pool.query('SELECT id FROM products WHERE id=$1', [id]);
    if (!exists) return fail(res, 404, 'Product not found');

    const { rows: [used] } = await pool.query(
      `SELECT 1 FROM order_items oi JOIN product_variants v ON v.id = oi.variant_id
       WHERE v.product_id = $1 LIMIT 1`, [id]);
    if (used) {
      await pool.query('UPDATE products SET is_active=FALSE, updated_at=NOW() WHERE id=$1', [id]);
      return ok(res, 'Product has existing orders and was hidden (soft deleted)');
    }
    await pool.query('DELETE FROM products WHERE id=$1', [id]);
    return ok(res, 'Product deleted successfully');
  } catch (err) { return handleError(res, err); }
};

// ============================= CATEGORIES =============================
exports.createCategory = async (req, res) => {
  const { name, description } = req.body;
  if (!name) return fail(res, 400, 'name is required');
  try {
    const { rows: [c] } = await pool.query(
      'INSERT INTO categories (name, description) VALUES ($1,$2) RETURNING *',
      [name, description || null]);
    return ok(res, 'Category created successfully', c, 201);
  } catch (err) { return handleError(res, err); }
};

exports.updateCategory = async (req, res) => {
  const { name, description } = req.body;
  try {
    const { rows: [c] } = await pool.query(
      `UPDATE categories SET name = COALESCE($1,name), description = COALESCE($2,description)
       WHERE id=$3 RETURNING *`, [name, description, req.params.id]);
    if (!c) return fail(res, 404, 'Category not found');
    return ok(res, 'Category updated successfully', c);
  } catch (err) { return handleError(res, err); }
};

exports.deleteCategory = async (req, res) => {
  try {
    const { rows: [c] } = await pool.query('SELECT id FROM categories WHERE id=$1', [req.params.id]);
    if (!c) return fail(res, 404, 'Category not found');
    const { rows: [used] } = await pool.query(
      'SELECT 1 FROM products WHERE category_id=$1 LIMIT 1', [req.params.id]);
    if (used) return fail(res, 400, 'Cannot delete a category that still has products');
    await pool.query('DELETE FROM categories WHERE id=$1', [req.params.id]);
    return ok(res, 'Category deleted successfully');
  } catch (err) { return handleError(res, err); }
};

// ============================== ORDERS ================================
exports.getOrders = async (req, res) => {
  try {
    const params = [];
    let where = '';
    if (req.query.status) { params.push(req.query.status); where = 'WHERE o.status = $1'; }
    const { rows } = await pool.query(`
      SELECT o.*, u.email AS user_email,
             COALESCE(json_agg(json_build_object(
               'variant_id', oi.variant_id, 'product_name', oi.product_name,
               'size', oi.size, 'color', oi.color, 'unit_price', oi.unit_price,
               'quantity', oi.quantity, 'line_total', oi.line_total
             ) ORDER BY oi.id) FILTER (WHERE oi.id IS NOT NULL), '[]') AS items
      FROM orders o
      LEFT JOIN users u ON u.id = o.user_id
      LEFT JOIN order_items oi ON oi.order_id = o.id
      ${where}
      GROUP BY o.id, u.email
      ORDER BY o.created_at DESC`, params);
    return ok(res, 'Orders retrieved successfully', rows);
  } catch (err) { return handleError(res, err); }
};

// Hủy đơn -> hoàn lại tồn kho, trong cùng 1 transaction.
exports.updateOrderStatus = async (req, res) => {
  const { status } = req.body;
  if (!VALID_STATUS.includes(status))
    return fail(res, 400, `status must be one of: ${VALID_STATUS.join(', ')}`);
  try {
    const result = await withTransaction(async (client) => {
      const { rows: [order] } = await client.query(
        'SELECT id, status FROM orders WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!order) return { error: [404, 'Order not found'] };
      if (['cancelled', 'completed'].includes(order.status))
        return { error: [400, `Order is already ${order.status} and cannot be changed`] };

      if (status === 'cancelled') {
        await client.query(
          `UPDATE product_variants v SET stock_quantity = v.stock_quantity + oi.quantity
           FROM order_items oi WHERE oi.order_id = $1 AND oi.variant_id = v.id`, [order.id]);
      }
      const { rows: [updated] } = await client.query(
        'UPDATE orders SET status=$1, updated_at=NOW() WHERE id=$2 RETURNING *',
        [status, order.id]);
      return { updated };
    });
    if (result.error) return fail(res, result.error[0], result.error[1]);
    return ok(res, 'Order status updated successfully', result.updated);
  } catch (err) { return handleError(res, err); }
};