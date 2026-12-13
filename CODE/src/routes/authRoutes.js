const express = require('express');
const { register, login, me, updateMe } = require('../controllers/authController');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

router.post('/register', register);
router.post('/login', login);
router.get('/me', authenticate, me);
router.put('/me', authenticate, updateMe);   // edit own profile (name, email, phone, address)

module.exports = router;