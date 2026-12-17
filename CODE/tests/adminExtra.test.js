jest.mock('../src/config/db', () => {
  const mockQuery = jest.fn();
  return {
    pool: {
      query: mockQuery,
      connect: jest.fn(),
    },
    query: mockQuery,
  };
});

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { pool } = require('../src/config/db');
const app = require('../src/app');
const JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
process.env.JWT_SECRET = JWT_SECRET;

const adminToken = jwt.sign({ id: 1, email: 'admin@stylishfashion.vn', role: 'admin' }, JWT_SECRET);
const customerToken = jwt.sign({ id: 2, email: 'an.nguyen@example.com', role: 'customer' }, JWT_SECRET);

describe('Admin Extra APIs (Dashboard, Coupons, Sales Report)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  // --- DASHBOARD ---
  test('GET /api/admin/dashboard -> 401 when no token', async () => {
    const res = await request(app).get('/api/admin/dashboard');
    expect(res.statusCode).toBe(401);
  });

  test('GET /api/admin/dashboard -> 403 when customer role', async () => {
    const res = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(res.statusCode).toBe(403);
  });

  test('GET /api/admin/dashboard?days=7 -> 200 with summary & daily revenue', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ total_orders: 12 }] })
      .mockResolvedValueOnce({ rows: [{ total_revenue: '5400000' }] })
      .mockResolvedValueOnce({ rows: [{ total_customers: 8 }] })
      .mockResolvedValueOnce({ rows: [{ total_products: 6 }] })
      .mockResolvedValueOnce({
        rows: [{ date: '2026-12-17', order_count: 2, revenue: '850000' }],
      });

    const res = await request(app)
      .get('/api/admin/dashboard?days=7')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.total_orders).toBe(12);
    expect(res.body.data.total_revenue).toBe(5400000);
    expect(res.body.data.days).toBe(7);
    expect(res.body.data.daily_revenue).toHaveLength(1);
  });

  // --- COUPONS ---
  test('GET /api/admin/coupons -> 200 returns list', async () => {
    pool.query.mockResolvedValueOnce({
      rows: [{ id: 1, code: 'WELCOME10', discount_type: 'percent', discount_value: 10, is_active: true }],
    });

    const res = await request(app)
      .get('/api/admin/coupons')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
  });

  test('POST /api/admin/coupons -> 400 when invalid discount_type', async () => {
    const res = await request(app)
      .post('/api/admin/coupons')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'BAD', discount_type: 'invalid', discount_value: 10 });

    expect(res.statusCode).toBe(400);
  });

  test('POST /api/admin/coupons -> 201 creates coupon', async () => {
    const created = { id: 3, code: 'SALE10', discount_type: 'percent', discount_value: 10, is_active: true };
    pool.query.mockResolvedValueOnce({ rows: [created] });

    const res = await request(app)
      .post('/api/admin/coupons')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'sale10', discount_type: 'percent', discount_value: 10 });

    expect(res.statusCode).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.code).toBe('SALE10');
  });

  test('POST /api/admin/coupons -> 409 when duplicate code', async () => {
    pool.query.mockRejectedValueOnce({ code: '23505' });

    const res = await request(app)
      .post('/api/admin/coupons')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'WELCOME10', discount_type: 'percent', discount_value: 10 });

    expect(res.statusCode).toBe(409);
  });

  test('PUT /api/admin/coupons/:id -> 404 when not found', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .put('/api/admin/coupons/999')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ discount_value: 20 });

    expect(res.statusCode).toBe(404);
  });

  test('PATCH /api/admin/coupons/:id/toggle -> 200 toggles is_active', async () => {
    pool.query.mockResolvedValueOnce({ rows: [{ id: 1, code: 'WELCOME10', is_active: false }] });

    const res = await request(app)
      .patch('/api/admin/coupons/1/toggle')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.statusCode).toBe(200);
    expect(res.body.data.is_active).toBe(false);
  });

  // --- SALES REPORT ---
  test('GET /api/admin/reports/sales -> 400 when missing from/to', async () => {
    const res = await request(app)
      .get('/api/admin/reports/sales')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.statusCode).toBe(400);
  });

  test('GET /api/admin/reports/sales -> 200 returns daily sales & status breakdown', async () => {
    pool.query
      .mockResolvedValueOnce({
        rows: [{ date: '2026-12-16', order_count: 3, revenue: '1200000' }],
      })
      .mockResolvedValueOnce({
        rows: [
          { status: 'pending', count: 2 },
          { status: 'confirmed', count: 3 },
        ],
      });

    const res = await request(app)
      .get('/api/admin/reports/sales?from=2026-12-01&to=2026-12-17')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.daily_sales).toHaveLength(1);
    expect(res.body.data.orders_by_status).toEqual({ pending: 2, confirmed: 3 });
  });
});