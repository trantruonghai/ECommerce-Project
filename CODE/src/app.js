// Minimal app used by the tests. Hải's main server file should mount the same router:
//   app.use('/api/auth', require('./routes/authRoutes'));
//   app.use('/api/admin/customers', require('./routes/adminCustomerRoutes'));
const express = require('express');
const authRoutes = require('./routes/authRoutes');
const adminCustomerRoutes = require('./routes/adminCustomerRoutes');

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/admin/customers', adminCustomerRoutes);

module.exports = app;
