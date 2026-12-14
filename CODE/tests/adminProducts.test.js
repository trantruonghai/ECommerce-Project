// Admin: product image upload and deleting a size/color (variant)
process.env.JWT_SECRET = 'test-secret';

jest.mock('../src/config/db', () => ({
  query: jest.fn(),
  pool: { query: jest.fn(), connect: jest.fn() },
}));

const fs = require('fs');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('../src/config/db');
const app = require('../src/app');

const sign = (payload) => jwt.sign(payload, 'test-secret', { expiresIn: '1h' });
const adminAuth = { Authorization: `Bearer ${sign({ id: 1, role: 'admin' })}` };
const customerAuth = { Authorization: `Bearer ${sign({ id: 5, role: 'customer' })}` };

// Smallest possible "files": only the first bytes matter for the type check
const FILES = {
  png: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]),
  jpg: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]),
  gif: Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(16)]),
  webp: Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)]),
};
const MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

let writeSpy;
beforeEach(() => {
  db.pool.query.mockReset();
  writeSpy = jest.spyOn(fs.promises, 'writeFile').mockResolvedValue();
  jest.spyOn(fs.promises, 'mkdir').mockResolvedValue();
});
afterEach(() => jest.restoreAllMocks());

describe('POST /api/admin/upload', () => {
  test('no token -> 401', async () => {
    const res = await request(app).post('/api/admin/upload').set('Content-Type', 'image/png').send(FILES.png);
    expect(res.status).toBe(401);
    expect(writeSpy).not.toHaveBeenCalled();
  });

  test('customer token -> 403', async () => {
    const res = await request(app).post('/api/admin/upload').set(customerAuth)
      .set('Content-Type', 'image/png').send(FILES.png);
    expect(res.status).toBe(403);
    expect(writeSpy).not.toHaveBeenCalled();
  });

  test.each(['png', 'jpg', 'gif', 'webp'])('a real %s image is saved and its URL returned (201)', async (ext) => {
    const res = await request(app).post('/api/admin/upload').set(adminAuth)
      .set('Content-Type', MIME[ext]).send(FILES[ext]);
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.url).toMatch(new RegExp(`^/images/upload-\\d+-[0-9a-f]{8}\\.${ext}$`));
    expect(writeSpy).toHaveBeenCalledTimes(1);
    expect(writeSpy.mock.calls[0][1]).toEqual(FILES[ext]);
  });

  test('the extension comes from the file content, not from the Content-Type header', async () => {
    const res = await request(app).post('/api/admin/upload').set(adminAuth)
      .set('Content-Type', 'image/png').send(FILES.jpg);
    expect(res.status).toBe(201);
    expect(res.body.data.url).toMatch(/\.jpg$/);
  });

  test('a file that only claims to be an image is rejected (400)', async () => {
    const res = await request(app).post('/api/admin/upload').set(adminAuth)
      .set('Content-Type', 'image/png').send(Buffer.from('<script>alert(1)</script> not an image'));
    expect(res.status).toBe(400);
    expect(writeSpy).not.toHaveBeenCalled();
  });

  test('a non-image content type or an empty body is rejected (400)', async () => {
    const text = await request(app).post('/api/admin/upload').set(adminAuth)
      .set('Content-Type', 'text/plain').send('hello');
    expect(text.status).toBe(400);
    const empty = await request(app).post('/api/admin/upload').set(adminAuth).set('Content-Type', 'image/png');
    expect(empty.status).toBe(400);
    expect(writeSpy).not.toHaveBeenCalled();
  });

  test('a file larger than 5 MB -> 413 with a JSON message', async () => {
    const big = Buffer.concat([FILES.png, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await request(app).post('/api/admin/upload').set(adminAuth)
      .set('Content-Type', 'image/png').send(big);
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ success: false, message: 'File is too large (max 5 MB)', data: null });
    expect(writeSpy).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/admin/products/:id/variants/:variantId', () => {
  const url = '/api/admin/products/3/variants/9';

  test('no token -> 401, customer token -> 403', async () => {
    expect((await request(app).delete(url)).status).toBe(401);
    expect((await request(app).delete(url).set(customerAuth)).status).toBe(403);
    expect(db.pool.query).not.toHaveBeenCalled();
  });

  test('a size/color that already has orders cannot be deleted (400)', async () => {
    db.pool.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    const res = await request(app).delete(url).set(adminAuth);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('already has orders');
    expect(db.pool.query).toHaveBeenCalledTimes(1); // the DELETE was never sent
  });

  test('unknown variant (or it belongs to another product) -> 404', async () => {
    db.pool.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rowCount: 0 });
    const res = await request(app).delete(url).set(adminAuth);
    expect(res.status).toBe(404);
    expect(db.pool.query.mock.calls[1][1]).toEqual(['9', '3']); // variant id AND product id
  });

  test('an unused variant is deleted (200)', async () => {
    db.pool.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rowCount: 1 });
    const res = await request(app).delete(url).set(adminAuth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, message: 'Variant deleted successfully', data: null });
  });
});
