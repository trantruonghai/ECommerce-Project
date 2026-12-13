const db = require('../config/db');
const { sendSuccess, sendError } = require('../utils/response');

const STATUSES = ['active', 'blocked'];
// password_hash is never selected, so it can never be sent to the browser.
const COLUMNS = 'id, full_name, email, phone, address, status, created_at';

function parseId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// Escape % and _ so a search like "100%" is matched as plain text.
function escapeLike(text) {
  return text.replace(/[\\%_]/g, (ch) => '\\' + ch);
}

// GET /api/admin/customers?search=&status=&page=&limit=
async function listCustomers(req, res) {
  try {
    const { search, status } = req.query;
    let page = parseInt(req.query.page, 10);
    if (!(page >= 1)) page = 1;
    let limit = parseInt(req.query.limit, 10);
    if (!(limit >= 1)) limit = 20;
    if (limit > 100) limit = 100;

    if (status !== undefined && !STATUSES.includes(status)) {
      return sendError(res, 400, "Status must be 'active' or 'blocked'");
    }

    const where = ["role = 'customer'"]; // administrators are never listed
    const params = [];
    if (search && String(search).trim()) {
      params.push(`%${escapeLike(String(search).trim())}%`);
      where.push(`(full_name ILIKE $${params.length} OR email ILIKE $${params.length})`);
    }
    if (status) {
      params.push(status);
      where.push(`status = $${params.length}`);
    }
    const whereSql = where.join(' AND ');

    const count = await db.query(`SELECT COUNT(*)::int AS total FROM users WHERE ${whereSql}`, params);
    const total = count.rows[0].total;

    const result = await db.query(
      `SELECT ${COLUMNS} FROM users WHERE ${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]
    );

    return sendSuccess(res, 200, 'Customers retrieved successfully', {
      customers: result.rows,
      pagination: { page, limit, total, total_pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error('listCustomers error:', err.message);
    return sendError(res, 500, 'Server error');
  }
}

// GET /api/admin/customers/:id
async function getCustomer(req, res) {
  try {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, 'Invalid customer id');

    const result = await db.query(`SELECT ${COLUMNS} FROM users WHERE id = $1 AND role = 'customer'`, [id]);
    if (result.rows.length === 0) return sendError(res, 404, 'Customer not found');
    return sendSuccess(res, 200, 'Customer retrieved successfully', result.rows[0]);
  } catch (err) {
    console.error('getCustomer error:', err.message);
    return sendError(res, 500, 'Server error');
  }
}

// PATCH /api/admin/customers/:id/status   body: { "status": "active" | "blocked" }
async function updateCustomerStatus(req, res) {
  try {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, 'Invalid customer id');

    const status = (req.body || {}).status;
    if (!STATUSES.includes(status)) return sendError(res, 400, "Status must be 'active' or 'blocked'");

    const found = await db.query('SELECT id, role FROM users WHERE id = $1', [id]);
    if (found.rows.length === 0) return sendError(res, 404, 'Customer not found');
    // Administrators (including the one who is logged in) cannot be blocked from this screen.
    if (found.rows[0].role !== 'customer') {
      return sendError(res, 403, 'Only customer accounts can be changed');
    }

    const updated = await db.query(
      `UPDATE users SET status = $1 WHERE id = $2 RETURNING ${COLUMNS}`,
      [status, id]
    );
    return sendSuccess(res, 200, 'Customer status updated', updated.rows[0]);
  } catch (err) {
    console.error('updateCustomerStatus error:', err.message);
    return sendError(res, 500, 'Server error');
  }
}

module.exports = { listCustomers, getCustomer, updateCustomerStatus };
