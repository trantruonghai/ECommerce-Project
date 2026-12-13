const express = require('express');
const { quote, checkout, getMyOrders, getMyOrderById, trackOrder } = require('../controllers/orderController');
const { authenticate, optionalAuth } = require('../middleware/auth');

const router = express.Router();

router.post('/quote', optionalAuth, quote);       // price preview for the cart page
router.post('/checkout', optionalAuth, checkout); // guests and members
router.post('/track', trackOrder);                // guest order status: order number + phone
router.get('/my-orders', authenticate, getMyOrders);
router.get('/my-orders/:id', authenticate, getMyOrderById);

module.exports = router;
