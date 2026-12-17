// Admin Backend – Lăng Minh Đức
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pool } = require('../config/db');

const VALID_STATUS = ['pending', 'confirmed', 'shipping', 'completed', 'cancelled'];

const { sendSuccess, sendError } = require('../utils/response');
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
// GET /api/admin/dashboard?days=7 (hoặc 30)
exports.getDashboard = async (req, res) => {
  try {
    const days = Number(req.query.days) === 30 ? 30 : 7;

    const [ordersRes, revenueRes, customersRes, productsRes, dailyRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS total_orders FROM orders`),
      pool.query(
        `SELECT COALESCE(SUM(total_amount), 0)::numeric AS total_revenue
         FROM orders
         WHERE status <> 'cancelled'`
      ),
      pool.query(`SELECT COUNT(*)::int AS total_customers FROM users WHERE role = 'customer'`),
      pool.query(`SELECT COUNT(*)::int AS total_products FROM products`),
      pool.query(
        `SELECT TO_CHAR(DATE(created_at), 'YYYY-MM-DD') AS date,
                COUNT(*)::int AS order_count,
                COALESCE(SUM(total_amount), 0)::numeric AS revenue
         FROM orders
         WHERE status <> 'cancelled'
           AND created_at >= CURRENT_DATE - ($1::int - 1) * INTERVAL '1 day'
         GROUP BY DATE(created_at)
         ORDER BY DATE(created_at) ASC`,
        [days]
      ),
    ]);

    return res.status(200).json({
      success: true,
      message: 'Lấy dữ liệu dashboard thành công',
      data: {
        total_orders: ordersRes.rows[0].total_orders,
        total_revenue: Number(revenueRes.rows[0].total_revenue),
        total_customers: customersRes.rows[0].total_customers,
        total_products: productsRes.rows[0].total_products,
        days,
        daily_revenue: dailyRes.rows.map((r) => ({
          date: r.date,
          order_count: r.order_count,
          revenue: Number(r.revenue),
        })),
      },
    });
  } catch (err) {
    console.error('getDashboard error:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server', data: null });
  }
};

// GET /api/admin/coupons
exports.getCoupons = async (req, res) => {
  try {
    const result = await pool.query(`SELECT * FROM coupons ORDER BY id DESC`);
    return res.status(200).json({
      success: true,
      message: 'Lấy danh sách coupon thành công',
      data: result.rows,
    });
  } catch (err) {
    console.error('getCoupons error:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server', data: null });
  }
};

// POST /api/admin/coupons
exports.createCoupon = async (req, res) => {
  try {
    const {
      code,
      discount_type,
      discount_value,
      min_order_value = 0,
      max_uses = null,
      starts_at = null,
      expires_at = null,
      is_active = true,
    } = req.body;

    if (!code || !['percent', 'fixed'].includes(discount_type) || Number(discount_value) <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Dữ liệu coupon không hợp lệ (code, discount_type: percent|fixed, discount_value > 0)',
        data: null,
      });
    }

    const result = await pool.query(
      `INSERT INTO coupons (code, discount_type, discount_value, min_order_value, max_uses, starts_at, expires_at, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        code.trim().toUpperCase(),
        discount_type,
        discount_value,
        min_order_value,
        max_uses,
        starts_at,
        expires_at,
        is_active,
      ]
    );

    return res.status(201).json({
      success: true,
      message: 'Tạo coupon thành công',
      data: result.rows[0],
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ success: false, message: 'Mã coupon đã tồn tại', data: null });
    }
    console.error('createCoupon error:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server', data: null });
  }
};

// PUT /api/admin/coupons/:id
exports.updateCoupon = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      code,
      discount_type,
      discount_value,
      min_order_value,
      max_uses,
      starts_at,
      expires_at,
      is_active,
    } = req.body;

    if (discount_type && !['percent', 'fixed'].includes(discount_type)) {
      return res.status(400).json({
        success: false,
        message: 'discount_type phải là percent hoặc fixed',
        data: null,
      });
    }

    const result = await pool.query(
      `UPDATE coupons
       SET code = COALESCE($1, code),
           discount_type = COALESCE($2, discount_type),
           discount_value = COALESCE($3, discount_value),
           min_order_value = COALESCE($4, min_order_value),
           max_uses = COALESCE($5, max_uses),
           starts_at = COALESCE($6, starts_at),
           expires_at = COALESCE($7, expires_at),
           is_active = COALESCE($8, is_active)
       WHERE id = $9
       RETURNING *`,
      [
        code ? code.trim().toUpperCase() : null,
        discount_type ?? null,
        discount_value ?? null,
        min_order_value ?? null,
        max_uses ?? null,
        starts_at ?? null,
        expires_at ?? null,
        typeof is_active === 'boolean' ? is_active : null,
        id,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy coupon', data: null });
    }

    return res.status(200).json({
      success: true,
      message: 'Cập nhật coupon thành công',
      data: result.rows[0],
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ success: false, message: 'Mã coupon đã tồn tại', data: null });
    }
    console.error('updateCoupon error:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server', data: null });
  }
};

// PATCH /api/admin/coupons/:id/toggle
exports.toggleCoupon = async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      `UPDATE coupons
       SET is_active = NOT is_active
       WHERE id = $1
       RETURNING *`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy coupon', data: null });
    }

    return res.status(200).json({
      success: true,
      message: 'Cập nhật trạng thái coupon thành công',
      data: result.rows[0],
    });
  } catch (err) {
    console.error('toggleCoupon error:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server', data: null });
  }
};

// GET /api/admin/reports/sales?from=YYYY-MM-DD&to=YYYY-MM-DD
exports.getSalesReport = async (req, res) => {
  try {
    const { from, to } = req.query;
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

    if (!dateRegex.test(from || '') || !dateRegex.test(to || '')) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng truyền from và to theo định dạng YYYY-MM-DD',
        data: null,
      });
    }

    const [dailyRes, statusRes] = await Promise.all([
      pool.query(
        `SELECT TO_CHAR(DATE(created_at), 'YYYY-MM-DD') AS date,
                COUNT(*)::int AS order_count,
                COALESCE(SUM(total_amount), 0)::numeric AS revenue
         FROM orders
         WHERE status <> 'cancelled'
           AND DATE(created_at) BETWEEN $1::date AND $2::date
         GROUP BY DATE(created_at)
         ORDER BY DATE(created_at) ASC`,
        [from, to]
      ),
      pool.query(
        `SELECT status, COUNT(*)::int AS count
         FROM orders
         WHERE DATE(created_at) BETWEEN $1::date AND $2::date
         GROUP BY status`,
        [from, to]
      ),
    ]);

    const orders_by_status = {};
    for (const row of statusRes.rows) {
      orders_by_status[row.status] = row.count;
    }

    return res.status(200).json({
      success: true,
      message: 'Lấy báo cáo doanh thu thành công',
      data: {
        from,
        to,
        daily_sales: dailyRes.rows.map((r) => ({
          date: r.date,
          order_count: r.order_count,
          revenue: Number(r.revenue),
        })),
        orders_by_status,
      },
    });
  } catch (err) {
    console.error('getSalesReport error:', err);
    return res.status(500).json({ success: false, message: 'Lỗi server', data: null });
  }
};