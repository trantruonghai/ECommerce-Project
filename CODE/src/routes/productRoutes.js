const express = require('express');
const { getCategories, getProducts, getProductById } = require('../controllers/productController');

const router = express.Router();

router.get('/categories', getCategories);
router.get('/products', getProducts);
router.get('/products/:id', getProductById);

module.exports = router;
