
const express = require("express");
const router = express.Router();
const pool = require("../config/db");

// =====================================
// GET /api/products
// Lấy danh sách, tìm kiếm và lọc sản phẩm
// =====================================
router.get("/", async (req, res) => {
    try {
        const { search, category_id } = req.query;

        let query = `
            SELECT
                p.id,
                p.name,
                p.description,
                p.image_url,
                p.category_id,
                c.name AS category_name,
                p.created_at,
                p.updated_at,
                COALESCE(
                    json_agg(
                        json_build_object(
                            'id', pv.id,
                            'size', pv.size,
                            'color', pv.color,
                            'price', pv.price,
                            'stock_quantity', pv.stock_quantity
                        )
                    ) FILTER (WHERE pv.id IS NOT NULL),
                    '[]'
                ) AS variants
            FROM products p
            LEFT JOIN categories c ON p.category_id = c.id
            LEFT JOIN product_variants pv ON p.id = pv.product_id
            WHERE p.is_active = TRUE
        `;

        const conditions = [];
        const values = [];

        if (search && search.trim() !== "") {
            values.push(`%${search.trim()}%`);
            conditions.push(`p.name ILIKE $${values.length}`);
        }

        if (category_id !== undefined) {
            if (!/^\d+$/.test(category_id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid category ID"
                });
            }

            values.push(Number(category_id));
            conditions.push(`p.category_id = $${values.length}`);
        }

        if (conditions.length > 0) {
            query += " AND " + conditions.join(" AND ");
        }

        query += `
            GROUP BY p.id, c.name
            ORDER BY p.id;
        `;

        const result = await pool.query(query, values);

        res.status(200).json({
            success: true,
            count: result.rows.length,
            data: result.rows
        });

    } catch (error) {
        console.error("Get products error:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to retrieve products"
        });
    }
});

// =====================================
// GET /api/products/:id
// Lấy chi tiết sản phẩm theo ID
// =====================================
router.get("/:id", async (req, res) => {
    try {
        const { id } = req.params;

        if (!/^\d+$/.test(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid product ID"
            });
        }

        const query = `
            SELECT
                p.id,
                p.name,
                p.description,
                p.image_url,
                p.category_id,
                c.name AS category_name,
                p.created_at,
                p.updated_at,
                COALESCE(
                    json_agg(
                        json_build_object(
                            'id', pv.id,
                            'size', pv.size,
                            'color', pv.color,
                            'price', pv.price,
                            'stock_quantity', pv.stock_quantity
                        )
                    ) FILTER (WHERE pv.id IS NOT NULL),
                    '[]'
                ) AS variants
            FROM products p
            LEFT JOIN categories c ON p.category_id = c.id
            LEFT JOIN product_variants pv ON p.id = pv.product_id
            WHERE p.id = $1 AND p.is_active = TRUE
            GROUP BY p.id, c.name;
        `;

        const result = await pool.query(query, [Number(id)]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Product not found"
            });
        }

        res.status(200).json({
            success: true,
            data: result.rows[0]
        });

    } catch (error) {
        console.error("Get product detail error:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to retrieve product"
        });
    }
});

module.exports = router;
