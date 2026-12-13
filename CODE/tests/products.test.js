// Hải: GET /api/products, /api/products/:id, /api/categories
process.env.JWT_SECRET = 'test-secret';
jest.mock('../src/config/db', () => ({ query: jest.fn(), pool: { connect: jest.fn() } }));

const request = require('supertest');
const db = require('../src/config/db');
const app = require('../src/app');

beforeEach(() => db.query.mockReset());

describe('GET /api/products', () => {
  test('lists products in the standard response format', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 1, name: 'Tee', variants: [] }] });
    const res = await request(app).get('/api/products');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, message: 'Products retrieved successfully', data: [{ id: 1, name: 'Tee', variants: [] }] });
    expect(db.query.mock.calls[0][0]).toContain('p.is_active = TRUE'); // hidden products are never listed
  });

  test('empty result is still a 200 with an empty list', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).get('/api/products');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  test('category, search and featured filters become query parameters', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await request(app).get('/api/products?category_id=2&q=%20Polo%20&featured=true');
    const [sql, params] = db.query.mock.calls[0];
    expect(params).toEqual([2, 'Polo']);
    expect(sql).toContain('p.category_id = $1');
    expect(sql).toContain('p.is_featured = TRUE');
  });

  test.each([
    ['price_asc', 'MIN(v.price) ASC'],
    ['price_desc', 'MIN(v.price) DESC'],
    ['name', 'p.name ASC'],
    ['newest', 'p.id DESC'],
  ])('sort=%s', async (sort, fragment) => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await request(app).get(`/api/products?sort=${sort}`);
    expect(db.query.mock.calls[0][0]).toContain(fragment);
  });

  test('bad category_id or sort -> 400 without touching the database', async () => {
    expect((await request(app).get('/api/products?category_id=abc')).status).toBe(400);
    expect((await request(app).get('/api/products?sort=price;DROP TABLE products')).status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('a search text is passed as a parameter, never put into the SQL text', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await request(app).get("/api/products?q=x'%3B DROP TABLE products;--");
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).not.toContain('DROP');
    expect(params[0]).toContain('DROP TABLE');
  });

  test('database failure -> 500 in the standard format', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    db.query.mockRejectedValueOnce(new Error('db down'));
    const res = await request(app).get('/api/products');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, message: 'Server error', data: null });
  });
});

describe('GET /api/products/:id', () => {
  test('returns one product', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 1, name: 'Tee' }] });
    const res = await request(app).get('/api/products/1');
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(1);
  });

  test('unknown product -> 404', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).get('/api/products/999');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, message: 'Product not found', data: null });
  });

  test('non-numeric id -> 404 without touching the database', async () => {
    expect((await request(app).get('/api/products/abc')).status).toBe(404);
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('GET /api/categories', () => {
  test('lists categories', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 1, name: 'T-Shirts' }] });
    const res = await request(app).get('/api/categories');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });
});

describe('integration (app.js)', () => {
  test('unknown API path -> JSON 404', async () => {
    const res = await request(app).get('/api/nothing');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, message: 'API endpoint not found', data: null });
  });

  test('malformed JSON body -> 400', async () => {
    const res = await request(app).post('/api/orders/checkout').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Invalid JSON body');
  });

  test('the routers of all team members are mounted', async () => {
    // auth (Huy) and admin (Đức) answer, instead of the JSON 404 for unknown paths
    expect((await request(app).get('/api/admin/products')).status).toBe(401);
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/orders/my-orders')).status).toBe(401);
  });
});
