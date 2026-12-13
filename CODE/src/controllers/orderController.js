// Orders: price quote, checkout (guest or member), customer order history, guest order lookup.
const db = require('../config/db');
const { calculateTotals } = require('../services/pricing'); // member discount rule (Huy)
const { checkCoupon, couponDiscount } = require('../services/coupon');
const { sendSuccess, sendError } = require('../utils/response');

const DELIVERY_FEE = 30000; // fixed delivery fee (VND) added to every order
const PAYMENT_METHODS = ['cod', 'card_simulated']; // simulated payment: no real money is moved
const PHONE_RE = /^(\+84|0)\d{9,10}$/;
const MAX_LINES = 50;
const MAX_QTY = 99;

// Thrown inside the transaction to roll it back and answer with a 4xx message.
class CheckoutError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Runs fn(client) in one PostgreSQL transaction: COMMIT on success, ROLLBACK on any error.
async function withTransaction(fn) {
  const client = await db.pool.connect();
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

// Cart lines -> Map(variantId -> quantity). Duplicate variants are merged so stock is checked once.
function parseLines(items) {
  if (!Array.isArray(items) || items.length === 0) return { error: 'Cart is empty' };
  if (items.length > MAX_LINES) return { error: 'Too many items in one order' };

  const lines = new Map();
  for (const item of items) {
    const variantId = Number(item && item.variant_id);
    const quantity = Number(item && item.quantity);
    if (!Number.isInteger(variantId) || variantId <= 0) return { error: 'Invalid variant_id' };
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_QTY) return { error: 'Invalid quantity' };
    lines.set(variantId, (lines.get(variantId) || 0) + quantity);
  }
  return { lines };
}

function parseCheckoutBody(body) {
  const customerName = String(body.customer_name || '').trim();
  const customerPhone = String(body.customer_phone || '').replace(/\s/g, '');
  const shippingAddress = String(body.shipping_address || '').trim();
  const paymentMethod = body.payment_method === undefined || body.payment_method === '' ? 'cod' : body.payment_method;

  if (!customerName) return { error: 'Customer name is required' };
  if (!PHONE_RE.test(customerPhone)) return { error: 'A valid phone number is required' };
  if (!shippingAddress) return { error: 'Shipping address is required' };
  if (!PAYMENT_METHODS.includes(paymentMethod)) return { error: 'Invalid payment method' };

  const { lines, error } = parseLines(body.items);
  if (error) return { error };
  return { customerName, customerPhone, shippingAddress, paymentMethod, lines };
}

const parseCouponCode = (value) => String(value || '').trim().toUpperCase().slice(0, 30);

const COUPON_SQL = `
  SELECT id, code, discount_type, discount_value::float AS discount_value,
         min_order_value::int AS min_order_value, max_uses, used_count, is_active,
         (starts_at IS NOT NULL AND starts_at > NOW()) AS not_started,
         (expires_at IS NOT NULL AND expires_at <= NOW()) AS expired
  FROM coupons WHERE UPPER(code) = $1`;

// The one place where an order is priced, used by both quote and checkout so they always agree.
// Prices and stock come from the database. lock = true locks the rows (checkout only).
async function priceOrder(client, { authUser, lines, couponCode, lock }) {
  // Who is buying? A valid token must belong to an active account.
  let userId = null;
  let isMember = false;
  if (authUser) {
    const { rows: [u] } = await client.query('SELECT id, role, status FROM users WHERE id = $1', [authUser.id]);
    if (!u || u.status !== 'active') throw new CheckoutError(401, 'Invalid or expired token');
    userId = u.id;
    isMember = u.role === 'customer'; // administrators do not get the member discount
  }

  const ids = [...lines.keys()].sort((a, b) => a - b);
  const { rows: variants } = await client.query(
    `SELECT v.id, v.size, v.color, v.price::int AS price, v.stock_quantity,
            p.name AS product_name, p.is_active
     FROM product_variants v JOIN products p ON p.id = v.product_id
     WHERE v.id = ANY($1::int[]) ORDER BY v.id${lock ? ' FOR UPDATE OF v' : ''}`,
    [ids]
  );
  const byId = new Map(variants.map((v) => [v.id, v]));

  const items = [];
  for (const id of ids) {
    const v = byId.get(id);
    if (!v || !v.is_active) throw new CheckoutError(404, `Product variant ${id} not found`);
    const quantity = lines.get(id);
    if (v.stock_quantity < quantity) {
      throw new CheckoutError(400, `Not enough stock for ${v.product_name} (${v.size}/${v.color}). Only ${v.stock_quantity} left`);
    }
    items.push({ ...v, quantity, unit_price: v.price });
  }

  // Member discount first, then the coupon on what is left, then the delivery fee.
  const base = calculateTotals({ items, isMember, deliveryFee: DELIVERY_FEE });
  let coupon = null;
  let couponError = null;
  let discount = 0;
  if (couponCode) {
    const { rows: [c] } = await client.query(COUPON_SQL + (lock ? ' FOR UPDATE' : ''), [couponCode]);
    couponError = checkCoupon(c, base.subtotal);
    if (!couponError) {
      coupon = c;
      discount = couponDiscount(c, base.subtotal - base.memberDiscount);
    }
  }
  const totals = calculateTotals({ items, isMember, couponDiscount: discount, deliveryFee: DELIVERY_FEE });
  return { userId, items, totals, coupon, couponError };
}

// POST /api/orders/quote  (optionalAuth) – price preview for the cart page. Writes nothing.
// A bad coupon does not fail the quote: it is reported in coupon_error and the price excludes it.
async function quote(req, res) {
  const body = req.body || {};
  const { lines, error } = parseLines(body.items);
  if (error) return sendError(res, 400, error);

  try {
    const { totals, coupon, couponError } = await priceOrder(db, {
      authUser: req.user, lines, couponCode: parseCouponCode(body.coupon_code), lock: false,
    });
    return sendSuccess(res, 200, 'Quote calculated successfully', {
      subtotal: totals.subtotal,
      member_discount: totals.memberDiscount,
      coupon_discount: totals.couponDiscount,
      coupon_code: coupon ? coupon.code : null,
      coupon_error: couponError,
      delivery_fee: totals.deliveryFee,
      total_amount: totals.total,
    });
  } catch (err) {
    if (err instanceof CheckoutError) return sendError(res, err.status, err.message);
    console.error('quote error:', err.message);
    return sendError(res, 500, 'Server error');
  }
}

// POST /api/orders/checkout  (optionalAuth: no token = guest)
async function checkout(req, res) {
  const body = req.body || {};
  const parsed = parseCheckoutBody(body);
  if (parsed.error) return sendError(res, 400, parsed.error);
  const { customerName, customerPhone, shippingAddress, paymentMethod, lines } = parsed;
  const paymentStatus = paymentMethod === 'card_simulated' ? 'paid' : 'unpaid'; // simulated payment succeeds at once
  const couponCode = parseCouponCode(body.coupon_code);

  try {
    const order = await withTransaction(async (client) => {
      const { userId, items, totals, coupon, couponError } = await priceOrder(client, {
        authUser: req.user, lines, couponCode, lock: true,
      });
      if (couponError) throw new CheckoutError(400, couponError);

      const { rows: [o] } = await client.query(
        `INSERT INTO orders (user_id, coupon_id, customer_name, customer_phone, shipping_address,
                             subtotal, member_discount, coupon_discount, delivery_fee, total_amount,
                             payment_method, payment_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id, status, subtotal::int, member_discount::int, coupon_discount::int,
                   delivery_fee::int, total_amount::int, payment_method, payment_status, created_at`,
        [userId, coupon ? coupon.id : null, customerName, customerPhone, shippingAddress,
         totals.subtotal, totals.memberDiscount, totals.couponDiscount, totals.deliveryFee, totals.total,
         paymentMethod, paymentStatus]
      );

      for (const it of items) {
        await client.query(
          `INSERT INTO order_items (order_id, variant_id, product_name, size, color, unit_price, quantity, line_total)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [o.id, it.id, it.product_name, it.size, it.color, it.unit_price, it.quantity, it.unit_price * it.quantity]
        );
        await client.query(
          'UPDATE product_variants SET stock_quantity = stock_quantity - $1 WHERE id = $2',
          [it.quantity, it.id]
        );
      }
      if (coupon) await client.query('UPDATE coupons SET used_count = used_count + 1 WHERE id = $1', [coupon.id]);

      const { id, ...rest } = o;
      return { order_id: id, ...rest };
    });

    return sendSuccess(res, 201, 'Order created successfully', order);
  } catch (err) {
    if (err instanceof CheckoutError) return sendError(res, err.status, err.message);
    console.error('checkout error:', err.message);
    return sendError(res, 500, 'Server error');
  }
}

// Order columns + items as a JSON array, shared by my-orders, my-orders/:id and track.
const ORDER_SELECT = `
  SELECT o.id, o.status, o.customer_name, o.customer_phone, o.shipping_address,
         o.subtotal::int, o.member_discount::int, o.coupon_discount::int, o.delivery_fee::int,
         o.total_amount::int, o.payment_method, o.payment_status, o.created_at,
         COALESCE(json_agg(json_build_object(
           'product_name', oi.product_name, 'size', oi.size, 'color', oi.color,
           'unit_price', oi.unit_price::int, 'quantity', oi.quantity, 'line_total', oi.line_total::int
         ) ORDER BY oi.id) FILTER (WHERE oi.id IS NOT NULL), '[]') AS items
  FROM orders o
  LEFT JOIN order_items oi ON oi.order_id = o.id`;

// GET /api/orders/my-orders  (authenticate) – the logged-in customer's order history
async function getMyOrders(req, res) {
  try {
    const { rows } = await db.query(
      `${ORDER_SELECT} WHERE o.user_id = $1 GROUP BY o.id ORDER BY o.created_at DESC, o.id DESC`,
      [req.user.id]
    );
    return sendSuccess(res, 200, 'Orders retrieved successfully', rows);
  } catch (err) {
    console.error('getMyOrders error:', err.message);
    return sendError(res, 500, 'Server error');
  }
}

// GET /api/orders/my-orders/:id  (authenticate) – details and status of one of my orders
async function getMyOrderById(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return sendError(res, 404, 'Order not found');
  try {
    const { rows } = await db.query(`${ORDER_SELECT} WHERE o.id = $1 AND o.user_id = $2 GROUP BY o.id`, [id, req.user.id]);
    if (rows.length === 0) return sendError(res, 404, 'Order not found'); // also for someone else's order
    return sendSuccess(res, 200, 'Order retrieved successfully', rows[0]);
  } catch (err) {
    console.error('getMyOrderById error:', err.message);
    return sendError(res, 500, 'Server error');
  }
}

// POST /api/orders/track  – guests check an order's status with the order number + phone number.
// The last 9 digits of the phone are compared, so 0901234567 and +84901234567 both match.
async function trackOrder(req, res) {
  const body = req.body || {};
  const orderId = Number(body.order_id);
  const phone = String(body.phone || '').replace(/\D/g, '');
  if (!Number.isInteger(orderId) || orderId <= 0 || phone.length < 9) {
    return sendError(res, 400, 'Order number and phone number are required');
  }

  try {
    const { rows } = await db.query(
      `${ORDER_SELECT}
       WHERE o.id = $1 AND RIGHT(regexp_replace(o.customer_phone, '\\D', '', 'g'), 9) = $2
       GROUP BY o.id`,
      [orderId, phone.slice(-9)]
    );
    // Same answer for "no such order" and "wrong phone", so order numbers cannot be probed.
    if (rows.length === 0) return sendError(res, 404, 'Order not found');
    return sendSuccess(res, 200, 'Order retrieved successfully', rows[0]);
  } catch (err) {
    console.error('trackOrder error:', err.message);
    return sendError(res, 500, 'Server error');
  }
}

module.exports = { quote, checkout, getMyOrders, getMyOrderById, trackOrder, DELIVERY_FEE };
