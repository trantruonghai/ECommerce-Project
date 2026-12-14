// Express app shared by server.js and the tests. It mounts EVERY router of the project.
// When someone adds a new router, mount it here (and add it to tests/app.test.js).
const express = require('express');

const authRoutes = require('./routes/authRoutes');
const adminCustomerRoutes = require('./routes/adminCustomerRoutes');
const adminRoutes = require('./routes/adminRoutes');
const orderRoutes = require('./routes/orderRoutes');
const productRoutes = require('./routes/productRoutes');

const app = express();
app.use(express.json());

app.use('/api/auth', authRoutes);                     // register, login, me
app.use('/api/orders', orderRoutes);                  // quote, checkout, track, my-orders
app.use('/api/admin/customers', adminCustomerRoutes); // must come BEFORE '/api/admin'
app.use('/api/admin', adminRoutes);                   // products, categories, orders (admin)
app.use('/api', productRoutes);                       // categories, products (public)

// Unknown API paths answer with JSON (not an HTML page)
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, message: 'API endpoint not found', data: null });
});

// Errors such as an invalid JSON body also answer with JSON
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Invalid JSON body', data: null });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: 'File is too large (max 5 MB)', data: null });
  }
  console.error('Unhandled error:', err.message);
  return res.status(500).json({ success: false, message: 'Server error', data: null });
});

module.exports = app;
