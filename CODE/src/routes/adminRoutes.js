const express = require('express');
const admin = require('../controllers/adminController');
const adminOnly = require('../middleware/adminOnly');

const authModule = require('../middleware/auth');
const authenticate =
  typeof authModule === 'function'
    ? authModule
    : authModule.authenticate || authModule.verifyToken || authModule.authMiddleware ||
      authModule.requireAuth || authModule.protect;

if (typeof authenticate !== 'function') {
  throw new Error('adminRoutes: không tìm thấy middleware xác thực trong middleware/auth.js');
}

const router = express.Router();
router.use(authenticate, adminOnly);

// Products
router.get('/products', admin.getProducts);
router.post('/products', admin.createProduct);
router.put('/products/:id', admin.updateProduct);
router.delete('/products/:id', admin.deleteProduct);
router.delete('/products/:id/variants/:variantId', admin.deleteVariant);

// Image upload: the browser sends the raw image file as the request body (max 5 MB)
router.post('/upload',
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], limit: '5mb' }),
  admin.uploadImage);

// Categories
router.post('/categories', admin.createCategory);
router.put('/categories/:id', admin.updateCategory);
router.delete('/categories/:id', admin.deleteCategory);

// Orders
router.get('/orders', admin.getOrders);
router.put('/orders/:id/status', admin.updateOrderStatus);

// Dashboard
router.get('/dashboard', admin.getDashboard);

// Coupons
router.get('/coupons', admin.getCoupons);
router.post('/coupons', admin.createCoupon);
router.put('/coupons/:id', admin.updateCoupon);
router.patch('/coupons/:id/toggle', admin.toggleCoupon);

// Reports
router.get('/reports/sales', admin.getSalesReport);

module.exports = router;