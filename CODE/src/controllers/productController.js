// Public catalogue: GET /api/categories, GET /api/products, GET /api/products/:id
const db = require('../config/db');
const { sendSuccess, sendError } = require('../utils/response');

// Each active product comes with its variants (size, color, price, stock) as a JSON array.
const PRODUCT_SELECT = `
  SELECT p.id, p.name, p.description, p.image_url, p.category_id, p.is_featured,
         c.name AS category_name,
         MIN(v.price)::int AS min_price,
         COALESCE(SUM(v.stock_quantity), 0)::int AS total_stock,
         COALESCE(json_agg(json_build_object(
           'id', v.id, 'size', v.size, 'color', v.color,
           'price', v.price::int, 'stock_quantity', v.stock_quantity
         ) ORDER BY v.id) FILTER (WHERE v.id IS NOT NULL), '[]') AS variants
  FROM products p
  JOIN categories c ON c.id = p.category_id
  LEFT JOIN product_variants v ON v.product_id = p.id
  WHERE p.is_active = TRUE`;

// ORDER BY choices (a fixed list, so nothing from the URL is ever put into the SQL text).
const SORTS = {
  newest: 'p.id DESC',
  name: 'p.name ASC',
  price_asc: 'MIN(v.price) ASC NULLS LAST, p.id',
  price_desc: 'MIN(v.price) DESC NULLS LAST, p.id',
};

async function getCategories(req, res) {
  try {
    const { rows } = await db.query('SELECT id, name, description FROM categories ORDER BY id');
    return sendSuccess(res, 200, 'Categories retrieved successfully', rows);
  } catch (err) {
    console.error('getCategories error:', err.message);
    return sendError(res, 500, 'Server error');
  }
}

// GET /api/products?category_id=&q=&featured=true&sort=newest|name|price_asc|price_desc
async function getProducts(req, res) {
  const { category_id: categoryId, q, featured, sort } = req.query;
  const params = [];
  let filters = '';

  if (categoryId !== undefined) {
    const id = Number(categoryId);
    if (!Number.isInteger(id) || id <= 0) return sendError(res, 400, 'Invalid category_id');
    params.push(id);
    filters += ` AND p.category_id = $${params.length}`;
  }
  if (typeof q === 'string' && q.trim()) {
    params.push(q.trim().slice(0, 100));
    filters += ` AND strpos(lower(p.name), lower($${params.length})) > 0`;
  }
  if (featured === 'true') filters += ' AND p.is_featured = TRUE';
  if (sort !== undefined && !SORTS[sort]) return sendError(res, 400, 'Invalid sort option');

  try {
    const { rows } = await db.query(
      `${PRODUCT_SELECT}${filters} GROUP BY p.id, c.name ORDER BY ${SORTS[sort] || 'p.id'}`,
      params
    );
    return sendSuccess(res, 200, 'Products retrieved successfully', rows);
  } catch (err) {
    console.error('getProducts error:', err.message);
    return sendError(res, 500, 'Server error');
  }
}

async function getProductById(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return sendError(res, 404, 'Product not found');
  try {
    const { rows } = await db.query(`${PRODUCT_SELECT} AND p.id = $1 GROUP BY p.id, c.name`, [id]);
    if (rows.length === 0) return sendError(res, 404, 'Product not found');
    return sendSuccess(res, 200, 'Product retrieved successfully', rows[0]);
  } catch (err) {
    console.error('getProductById error:', err.message);
    return sendError(res, 500, 'Server error');
  }
}

module.exports = { getCategories, getProducts, getProductById };
