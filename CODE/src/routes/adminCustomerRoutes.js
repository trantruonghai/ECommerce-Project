const express = require('express');
const { listCustomers, getCustomer, updateCustomerStatus } = require('../controllers/adminCustomerController');
const { authenticate, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// Every route below needs a valid token AND the administrator role.
router.use(authenticate, requireAdmin);

router.get('/', listCustomers);
router.get('/:id', getCustomer);
router.patch('/:id/status', updateCustomerStatus);

module.exports = router;
