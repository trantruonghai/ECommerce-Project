process.env.JWT_SECRET = 'test-secret';

jest.mock('../src/config/db', () => ({ query: jest.fn() }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('../src/config/db');
const app = require('../src/app');

const sign = (payload) => jwt.sign(payload, 'test-secret', { expiresIn: '1h' });
const adminAuth = { Authorization: `Bearer ${sign({ id: 1, role: 'admin' })}` };
const customerAuth = { Authorization: `Bearer ${sign({ id: 5, role: 'customer' })}` };

const customer = (extra = {}) => ({
  id: 5, full_name: 'Nguyen Van A', email: 'a@example.com', phone: '0912345678',
  address: 'HCMC', status: 'active', created_at: '2026-11-01T00:00:00.000Z', ...extra,
});

beforeEach(() => db.query.mockReset());

describe('access control (all /api/admin/customers routes)', () => {
  test.each([
    ['get', '/api/admin/customers'],
    ['get', '/api/admin/customers/5'],
    ['patch', '/api/admin/customers/5/status'],
  ])('%s %s without a token -> 401', async (method, url) => {
    const res = await request(app)[method](url);
    expect(res.status).toBe(401);
    expect(db.query).not.toHaveBeenCalled();
  });

  test.each([
    ['get', '/api/admin/customers'],
    ['get', '/api/admin/customers/5'],
    ['patch', '/api/admin/customers/5/status'],
  ])('%s %s with a customer token -> 403', async (method, url) => {
    const res = await request(app)[method](url).set(customerAuth).send({ status: 'blocked' });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Administrator access required');
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('GET /api/admin/customers', () => {
  test('returns customers with pagination and only lists role = customer', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ total: 45 }] })
      .mockResolvedValueOnce({ rows: [customer(), customer({ id: 6, email: 'b@example.com' })] });

    const res = await request(app).get('/api/admin/customers?page=2&limit=20').set(adminAuth);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.customers).toHaveLength(2);
    expect(res.body.data.pagination).toEqual({ page: 2, limit: 20, total: 45, total_pages: 3 });

    const [listSql, listParams] = db.query.mock.calls[1];
    expect(listSql).toContain("role = 'customer'");
    expect(listSql).not.toContain('password_hash');
    expect(listParams).toEqual([20, 20]); // limit 20, offset (2-1)*20
  });

  test('search matches name or email and escapes % and _', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ total: 0 }] }).mockResolvedValueOnce({ rows: [] });
    await request(app).get('/api/admin/customers').query({ search: '50%_off' }).set(adminAuth);

    const [countSql, countParams] = db.query.mock.calls[0];
    expect(countSql).toMatch(/full_name ILIKE \$1 OR email ILIKE \$1/);
    expect(countParams).toEqual(['%50\\%\\_off%']);
  });

  test('filters by status', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ total: 1 }] }).mockResolvedValueOnce({ rows: [customer({ status: 'blocked' })] });
    const res = await request(app).get('/api/admin/customers?status=blocked').set(adminAuth);
    expect(res.status).toBe(200);
    expect(db.query.mock.calls[0][1]).toEqual(['blocked']);
  });

  test('rejects an invalid status filter with 400', async () => {
    const res = await request(app).get('/api/admin/customers?status=banana').set(adminAuth);
    expect(res.status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('bad page/limit fall back to defaults and limit is capped at 100', async () => {
    db.query.mockResolvedValue({ rows: [{ total: 0 }] });
    const res = await request(app).get('/api/admin/customers?page=-3&limit=9999').set(adminAuth);
    expect(res.body.data.pagination).toMatchObject({ page: 1, limit: 100 });
  });

  test('returns 500 JSON when the database fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    db.query.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app).get('/api/admin/customers').set(adminAuth);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, message: 'Server error', data: null });
  });
});

describe('GET /api/admin/customers/:id', () => {
  test('returns one customer', async () => {
    db.query.mockResolvedValueOnce({ rows: [customer()] });
    const res = await request(app).get('/api/admin/customers/5').set(adminAuth);
    expect(res.status).toBe(200);
    expect(res.body.data.email).toBe('a@example.com');
    expect(res.body.data.password_hash).toBeUndefined();
    expect(db.query.mock.calls[0][0]).toContain("role = 'customer'");
  });

  test('unknown id (or an administrator id) -> 404', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).get('/api/admin/customers/999').set(adminAuth);
    expect(res.status).toBe(404);
  });

  test.each(['abc', '0', '-2', '1.5'])('invalid id "%s" -> 400', async (bad) => {
    const res = await request(app).get(`/api/admin/customers/${bad}`).set(adminAuth);
    expect(res.status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/admin/customers/:id/status', () => {
  test('blocks a customer', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 5, role: 'customer' }] })
      .mockResolvedValueOnce({ rows: [customer({ status: 'blocked' })] });
    const res = await request(app).patch('/api/admin/customers/5/status').set(adminAuth).send({ status: 'blocked' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('blocked');
    expect(db.query.mock.calls[1][1]).toEqual(['blocked', 5]);
  });

  test('unblocks a customer', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 5, role: 'customer' }] })
      .mockResolvedValueOnce({ rows: [customer({ status: 'active' })] });
    const res = await request(app).patch('/api/admin/customers/5/status').set(adminAuth).send({ status: 'active' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('active');
  });

  test.each([[{}], [{ status: 'banana' }], [{ status: 123 }]])('invalid body %j -> 400', async (body) => {
    const res = await request(app).patch('/api/admin/customers/5/status').set(adminAuth).send(body);
    expect(res.status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('invalid id -> 400', async () => {
    const res = await request(app).patch('/api/admin/customers/abc/status').set(adminAuth).send({ status: 'blocked' });
    expect(res.status).toBe(400);
  });

  test('customer not found -> 404', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).patch('/api/admin/customers/999/status').set(adminAuth).send({ status: 'blocked' });
    expect(res.status).toBe(404);
  });

  test('cannot change an administrator account (including your own) -> 403', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 1, role: 'admin' }] });
    const res = await request(app).patch('/api/admin/customers/1/status').set(adminAuth).send({ status: 'blocked' });
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Only customer accounts can be changed');
    expect(db.query).toHaveBeenCalledTimes(1); // no UPDATE was run
  });
});
