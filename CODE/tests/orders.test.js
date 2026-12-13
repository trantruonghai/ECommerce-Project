// Hải: quote, checkout (guest + member), coupons, simulated payment, my-orders, track
process.env.JWT_SECRET = 'test-secret';
jest.mock('../src/config/db', () => ({ query: jest.fn(), pool: { connect: jest.fn() } }));

const request = require('supertest');
const db = require('../src/config/db');
const app = require('../src/app');
const { signToken } = require('../src/middleware/auth');
const { DELIVERY_FEE: FEE } = require('../src/controllers/orderController');

const body = (extra = {}) => ({
  customer_name: 'Guest A',
  customer_phone: '0901234567',
  shipping_address: '1 Le Loi, HCMC',
  items: [{ variant_id: 2, quantity: 2 }],
  ...extra,
});

const variant = (extra = {}) => ({
  id: 2, size: 'M', color: 'White', price: 150000, stock_quantity: 50,
  product_name: 'Basic Cotton T-Shirt', is_active: true, ...extra,
});

const coupon = (extra = {}) => ({
  id: 1, code: 'WELCOME10', discount_type: 'percent', discount_value: 10, min_order_value: 300000,
  max_uses: 100, used_count: 0, is_active: true, not_started: false, expired: false, ...extra,
});

const memberRow = { id: 2, role: 'customer', status: 'active' };
const memberToken = () => signToken({ id: 2, role: 'customer' });
const adminToken = () => signToken({ id: 1, role: 'admin' });

// One fake database for plain queries (quote, my-orders...) and for the transaction client (checkout).
// `fail` makes a statement whose SQL contains that text throw, to test the rollback.
let client;
function mockDb({ userRow = null, variants = [variant()], coupons = [], fail = null } = {}) {
  const run = jest.fn(async (sql, params) => {
    if (fail && sql.includes(fail)) throw new Error('forced failure');
    if (sql.includes('FROM users')) return { rows: userRow ? [userRow] : [] };
    if (sql.includes('FROM product_variants')) return { rows: variants };
    if (sql.includes('FROM coupons')) return { rows: coupons };
    if (sql.includes('INSERT INTO orders')) {
      return { rows: [{ id: 10, status: 'pending', subtotal: params[5], member_discount: params[6], coupon_discount: params[7],
                        delivery_fee: params[8], total_amount: params[9], payment_method: params[10], payment_status: params[11],
                        created_at: 'now' }] };
    }
    return { rows: [] };
  });
  client = { query: run, release: jest.fn() };
  db.query.mockImplementation(run);
  db.pool.connect.mockResolvedValue(client);
  return run;
}
const sqlOf = (run) => run.mock.calls.map(([sql]) => sql.trim().split(/\s+/).slice(0, 3).join(' '));

beforeEach(() => {
  db.query.mockReset();
  db.pool.connect.mockReset();
});

describe('POST /api/orders/checkout', () => {
  test('guest pays the full database price plus delivery, as one transaction', async () => {
    const run = mockDb();
    const res = await request(app).post('/api/orders/checkout').send(body());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      order_id: 10, status: 'pending', subtotal: 300000, member_discount: 0, coupon_discount: 0,
      delivery_fee: FEE, total_amount: 300000 + FEE, payment_method: 'cod', payment_status: 'unpaid',
    });
    const orderInsert = run.mock.calls.find(([sql]) => sql.includes('INSERT INTO orders'));
    expect(orderInsert[1][0]).toBeNull(); // user_id NULL = guest
    expect(orderInsert[1][1]).toBeNull(); // no coupon
    const steps = sqlOf(run);
    expect(steps[0]).toBe('BEGIN');
    expect(steps[steps.length - 1]).toBe('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('the stock is reduced and the order lines are saved', async () => {
    const run = mockDb();
    await request(app).post('/api/orders/checkout').send(body());
    const stock = run.mock.calls.find(([sql]) => sql.includes('UPDATE product_variants'));
    expect(stock[1]).toEqual([2, 2]); // quantity 2 of variant 2
    const line = run.mock.calls.find(([sql]) => sql.includes('INSERT INTO order_items'));
    expect(line[1]).toEqual([10, 2, 'Basic Cotton T-Shirt', 'M', 'White', 150000, 2, 300000]);
  });

  test('variant rows are locked while stock is checked', async () => {
    const run = mockDb();
    await request(app).post('/api/orders/checkout').send(body());
    expect(run.mock.calls.find(([sql]) => sql.includes('FROM product_variants'))[0]).toContain('FOR UPDATE');
  });

  test('member gets 5% off', async () => {
    mockDb({ userRow: memberRow });
    const res = await request(app).post('/api/orders/checkout').set('Authorization', `Bearer ${memberToken()}`).send(body());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ subtotal: 300000, member_discount: 15000, total_amount: 285000 + FEE });
  });

  test('administrator accounts get no member discount', async () => {
    mockDb({ userRow: { id: 1, role: 'admin', status: 'active' } });
    const res = await request(app).post('/api/orders/checkout').set('Authorization', `Bearer ${adminToken()}`).send(body());
    expect(res.body.data.member_discount).toBe(0);
  });

  test('prices sent by the browser are ignored', async () => {
    mockDb();
    const res = await request(app).post('/api/orders/checkout')
      .send(body({ items: [{ variant_id: 2, quantity: 1, unit_price: 1, price: 1 }], total: 1, total_amount: 1 }));
    expect(res.body.data.total_amount).toBe(150000 + FEE);
  });

  test('duplicate lines for one variant are merged before the stock check', async () => {
    mockDb({ variants: [variant({ stock_quantity: 3 })] });
    const res = await request(app).post('/api/orders/checkout')
      .send(body({ items: [{ variant_id: 2, quantity: 2 }, { variant_id: 2, quantity: 2 }] }));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Not enough stock/);
  });

  test('not enough stock -> 400, rolled back, nothing written', async () => {
    const run = mockDb({ variants: [variant({ stock_quantity: 1 })] });
    const res = await request(app).post('/api/orders/checkout').send(body());
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(run.mock.calls.some(([sql]) => sql.includes('INSERT INTO orders'))).toBe(false);
    expect(sqlOf(run)).toContain('ROLLBACK');
    expect(sqlOf(run)).not.toContain('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('a failure in the middle of the order rolls everything back', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const run = mockDb({ fail: 'UPDATE product_variants' }); // after the order rows were inserted
    const res = await request(app).post('/api/orders/checkout').send(body());
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, message: 'Server error', data: null });
    expect(sqlOf(run)).toContain('ROLLBACK');
    expect(sqlOf(run)).not.toContain('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('unknown or hidden variant -> 404', async () => {
    mockDb({ variants: [] });
    expect((await request(app).post('/api/orders/checkout').send(body())).status).toBe(404);
    mockDb({ variants: [variant({ is_active: false })] });
    expect((await request(app).post('/api/orders/checkout').send(body())).status).toBe(404);
  });

  test('token for a deleted or blocked account -> 401', async () => {
    mockDb({ userRow: null });
    expect((await request(app).post('/api/orders/checkout').set('Authorization', `Bearer ${memberToken()}`).send(body())).status).toBe(401);
    mockDb({ userRow: { ...memberRow, status: 'blocked' } });
    expect((await request(app).post('/api/orders/checkout').set('Authorization', `Bearer ${memberToken()}`).send(body())).status).toBe(401);
  });

  test('bad token -> 401 (a member is never silently charged the guest price)', async () => {
    mockDb();
    const res = await request(app).post('/api/orders/checkout').set('Authorization', 'Bearer nope').send(body());
    expect(res.status).toBe(401);
    expect(db.pool.connect).not.toHaveBeenCalled();
  });

  test.each([
    ['missing name', { customer_name: ' ' }, 'Customer name is required'],
    ['invalid phone', { customer_phone: '123' }, 'A valid phone number is required'],
    ['missing address', { shipping_address: '' }, 'Shipping address is required'],
    ['invalid payment method', { payment_method: 'bitcoin' }, 'Invalid payment method'],
    ['empty cart', { items: [] }, 'Cart is empty'],
    ['missing items', { items: undefined }, 'Cart is empty'],
    ['bad variant id', { items: [{ variant_id: 'x', quantity: 1 }] }, 'Invalid variant_id'],
    ['zero quantity', { items: [{ variant_id: 2, quantity: 0 }] }, 'Invalid quantity'],
    ['negative quantity', { items: [{ variant_id: 2, quantity: -1 }] }, 'Invalid quantity'],
    ['fractional quantity', { items: [{ variant_id: 2, quantity: 1.5 }] }, 'Invalid quantity'],
    ['huge quantity', { items: [{ variant_id: 2, quantity: 1000 }] }, 'Invalid quantity'],
  ])('rejects %s with 400 before touching the database', async (_n, change, message) => {
    mockDb();
    const res = await request(app).post('/api/orders/checkout').send(body(change));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, message, data: null });
    expect(db.pool.connect).not.toHaveBeenCalled();
  });

  test('an empty body is rejected, not a crash', async () => {
    const res = await request(app).post('/api/orders/checkout').send();
    expect(res.status).toBe(400);
  });
});

describe('simulated payment', () => {
  test('cash on delivery is the default and stays unpaid', async () => {
    mockDb();
    const res = await request(app).post('/api/orders/checkout').send(body());
    expect(res.body.data).toMatchObject({ payment_method: 'cod', payment_status: 'unpaid' });
  });

  test('card_simulated is accepted and marked paid at once (no real payment)', async () => {
    mockDb();
    const res = await request(app).post('/api/orders/checkout').send(body({ payment_method: 'card_simulated' }));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ payment_method: 'card_simulated', payment_status: 'paid' });
  });
});

describe('coupons at checkout', () => {
  test('percent coupon is taken after the member discount and counted as used', async () => {
    const run = mockDb({ userRow: memberRow, coupons: [coupon()] });
    const res = await request(app).post('/api/orders/checkout').set('Authorization', `Bearer ${memberToken()}`)
      .send(body({ coupon_code: ' welcome10 ' }));
    expect(res.status).toBe(201);
    // 300000 - 15000 (member) = 285000; 10% of that = 28500
    expect(res.body.data).toMatchObject({ member_discount: 15000, coupon_discount: 28500, total_amount: 300000 - 15000 - 28500 + FEE });
    const orderInsert = run.mock.calls.find(([sql]) => sql.includes('INSERT INTO orders'));
    expect(orderInsert[1][1]).toBe(1); // coupon_id saved on the order
    expect(run.mock.calls.some(([sql, p]) => sql.includes('used_count = used_count + 1') && p[0] === 1)).toBe(true);
  });

  test('the coupon row is locked so two orders cannot use the last use', async () => {
    const run = mockDb({ coupons: [coupon()] });
    await request(app).post('/api/orders/checkout').send(body({ coupon_code: 'WELCOME10' }));
    expect(run.mock.calls.find(([sql]) => sql.includes('FROM coupons'))[0]).toContain('FOR UPDATE');
  });

  test('fixed coupon works for guests', async () => {
    mockDb({ coupons: [coupon({ code: 'FREESHIP30', discount_type: 'fixed', discount_value: 30000, min_order_value: 0 })] });
    const res = await request(app).post('/api/orders/checkout').send(body({ coupon_code: 'FREESHIP30' }));
    expect(res.body.data).toMatchObject({ coupon_discount: 30000, total_amount: 300000 - 30000 + FEE });
  });

  test.each([
    ['unknown code', [], 'Coupon code is not valid'],
    ['inactive coupon', [coupon({ is_active: false })], 'Coupon code is not valid'],
    ['coupon not started', [coupon({ not_started: true })], 'Coupon is not active yet'],
    ['expired coupon', [coupon({ expired: true })], 'Coupon has expired'],
    ['fully used coupon', [coupon({ max_uses: 5, used_count: 5 })], 'Coupon has been fully used'],
    ['order below the minimum', [coupon({ min_order_value: 500000 })], /minimum order/],
  ])('%s -> 400, rolled back, no order written', async (_n, coupons, message) => {
    const run = mockDb({ coupons });
    const res = await request(app).post('/api/orders/checkout').send(body({ coupon_code: 'WELCOME10' }));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(message);
    expect(run.mock.calls.some(([sql]) => sql.includes('INSERT INTO orders'))).toBe(false);
    expect(sqlOf(run)).toContain('ROLLBACK');
  });
});

describe('POST /api/orders/quote', () => {
  test('guest quote: full price + delivery fee, writes nothing', async () => {
    const run = mockDb();
    const res = await request(app).post('/api/orders/quote').send({ items: [{ variant_id: 2, quantity: 2 }] });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      subtotal: 300000, member_discount: 0, coupon_discount: 0, coupon_code: null, coupon_error: null,
      delivery_fee: FEE, total_amount: 300000 + FEE,
    });
    expect(run.mock.calls.every(([sql]) => !/INSERT|UPDATE|BEGIN/.test(sql))).toBe(true);
    expect(run.mock.calls.every(([sql]) => !sql.includes('FOR UPDATE'))).toBe(true);
    expect(db.pool.connect).not.toHaveBeenCalled();
  });

  test('member quote with a valid coupon', async () => {
    mockDb({ userRow: memberRow, coupons: [coupon()] });
    const res = await request(app).post('/api/orders/quote').set('Authorization', `Bearer ${memberToken()}`)
      .send({ items: [{ variant_id: 2, quantity: 2 }], coupon_code: 'welcome10' });
    expect(res.body.data).toMatchObject({ member_discount: 15000, coupon_discount: 28500, coupon_code: 'WELCOME10', coupon_error: null });
  });

  test('a bad coupon does not fail the quote: it is reported and not applied', async () => {
    mockDb({ coupons: [coupon({ expired: true })] });
    const res = await request(app).post('/api/orders/quote').send({ items: [{ variant_id: 2, quantity: 2 }], coupon_code: 'WELCOME10' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ coupon_discount: 0, coupon_code: null, coupon_error: 'Coupon has expired', total_amount: 300000 + FEE });
  });

  test('quote and checkout give the same total for the same cart', async () => {
    mockDb({ userRow: memberRow, coupons: [coupon()] });
    const payload = { items: [{ variant_id: 2, quantity: 2 }], coupon_code: 'WELCOME10' };
    const auth = { Authorization: `Bearer ${memberToken()}` };
    const q = await request(app).post('/api/orders/quote').set(auth).send(payload);
    const c = await request(app).post('/api/orders/checkout').set(auth).send(body(payload));
    expect(c.body.data.total_amount).toBe(q.body.data.total_amount);
  });

  test('empty cart -> 400, not enough stock -> 400', async () => {
    mockDb({ variants: [variant({ stock_quantity: 1 })] });
    expect((await request(app).post('/api/orders/quote').send({ items: [] })).status).toBe(400);
    expect((await request(app).post('/api/orders/quote').send({ items: [{ variant_id: 2, quantity: 2 }] })).status).toBe(400);
  });
});

describe('GET /api/orders/my-orders', () => {
  test('requires a token', async () => {
    expect((await request(app).get('/api/orders/my-orders')).status).toBe(401);
    expect((await request(app).get('/api/orders/my-orders/5')).status).toBe(401);
  });

  test("returns only the logged-in customer's orders", async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 5, total_amount: 285000, status: 'pending', items: [] }] });
    const res = await request(app).get('/api/orders/my-orders').set('Authorization', `Bearer ${memberToken()}`);
    expect(res.status).toBe(200);
    expect(db.query.mock.calls[0][1]).toEqual([2]);
    expect(res.body.data[0]).toMatchObject({ id: 5, status: 'pending' });
  });

  test('order details are limited to my own orders', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 5, status: 'shipping', items: [] }] });
    const ok = await request(app).get('/api/orders/my-orders/5').set('Authorization', `Bearer ${memberToken()}`);
    expect(ok.status).toBe(200);
    expect(db.query.mock.calls[0][1]).toEqual([5, 2]); // order id + the logged-in user
    db.query.mockResolvedValueOnce({ rows: [] });
    const other = await request(app).get('/api/orders/my-orders/6').set('Authorization', `Bearer ${memberToken()}`);
    expect(other.status).toBe(404); // someone else's order looks like "not found"
    expect((await request(app).get('/api/orders/my-orders/abc').set('Authorization', `Bearer ${memberToken()}`)).status).toBe(404);
  });
});

describe('POST /api/orders/track (guest order lookup)', () => {
  test('returns the order status for the right order number + phone', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 7, status: 'shipping', total_amount: 330000, items: [] }] });
    const res = await request(app).post('/api/orders/track').send({ order_id: 7, phone: '+84 901 234 567' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('shipping');
    expect(db.query.mock.calls[0][1]).toEqual([7, '901234567']); // compares the last 9 digits
  });

  test('wrong order/phone -> 404 (same answer, so order numbers cannot be probed)', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).post('/api/orders/track').send({ order_id: 7, phone: '0999999999' });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, message: 'Order not found', data: null });
  });

  test.each([
    ['missing phone', { order_id: 7 }],
    ['short phone', { order_id: 7, phone: '123' }],
    ['missing order number', { phone: '0901234567' }],
    ['bad order number', { order_id: 'abc', phone: '0901234567' }],
  ])('rejects %s with 400', async (_n, payload) => {
    const res = await request(app).post('/api/orders/track').send(payload);
    expect(res.status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });
});
