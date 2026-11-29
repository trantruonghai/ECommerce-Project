
const express = require("express");
const router = express.Router();
const pool = require("../config/db");

// GET /api/categories
router.get("/", async (req, res) => {
    try {
        const query = `
            SELECT id, name, description, created_at
            FROM categories
            ORDER BY id;
        `;

        const result = await pool.query(query);

        res.status(200).json({
            success: true,
            count: result.rows.length,
            data: result.rows
        });
    } catch (error) {
        console.error("Get categories error:", error.message);

        res.status(500).json({
            success: false,
            message: "Failed to retrieve categories"
        });
    }
});

module.exports = router;
