// Checks that every router is mounted in src/app.js (a missing router would return 404).
process.env.JWT_SECRET = 'test-secret';

jest.mock('../src/config/db', () => ({
  query: jest.fn().mockResolvedValue({ rows: [] }),
  pool: { connect: jest.fn() },
}));

const request = require('supertest');
const app = require('../src/app');

describe('all routers are mounted', () => {
  test.each([
    ['get', '/api/auth/me'],
    ['get', '/api/orders/my-orders'],
    ['get', '/api/admin/products'],
    ['get', '/api/admin/orders'],
    ['get', '/api/admin/customers'],
  ])('%s %s needs a token (401), not 404', async (method, url) => {
    const res = await request(app)[method](url);
    expect(res.status).toBe(401);
  });

  test.each([
    ['get', '/api/categories'],
    ['get', '/api/products'],
    ['post', '/api/orders/quote'],
    ['post', '/api/orders/checkout'],
    ['post', '/api/orders/track'],
    ['post', '/api/auth/login'],
  ])('%s %s exists (not 404)', async (method, url) => {
    const res = await request(app)[method](url).send({});
    expect(res.status).not.toBe(404);
  });

  test('an unknown API path is still 404', async () => {
    const res = await request(app).get('/api/nothing');
    expect(res.status).toBe(404);
  });

  test('admin customers are handled by the customer router, not swallowed by /api/admin', async () => {
    const jwt = require('jsonwebtoken');
    const customerToken = jwt.sign({ id: 5, role: 'customer' }, 'test-secret', { expiresIn: '1h' });
    const res = await request(app).get('/api/admin/customers').set('Authorization', `Bearer ${customerToken}`);
    expect(res.status).toBe(403);
  });
});
