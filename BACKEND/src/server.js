
const express = require("express");
require("dotenv").config();

const pool = require("./config/db");

// Import routes
const productRoutes = require("./routes/productRoutes");
const categoryRoutes = require("./routes/categoryRoutes");
const orderRoutes = require("./routes/orderRoutes");

const app = express();

// Middleware
app.use(express.json());

// =====================================
// API ROUTES
// =====================================

// Product APIs
app.use("/api/products", productRoutes);

// Category APIs
app.use("/api/categories", categoryRoutes);

// Order APIs - Guest Checkout
app.use("/api/orders", orderRoutes);

// =====================================
// HEALTH CHECK
// =====================================

app.get("/api/health", async (req, res) => {
    try {
        const result = await pool.query(
            "SELECT current_database() AS database"
        );

        res.status(200).json({
            success: true,
            message: "Backend connected to PostgreSQL",
            database: result.rows[0].database
        });

    } catch (error) {
        console.error("Database connection error:", error.message);

        res.status(500).json({
            success: false,
            message: "Database connection failed"
        });
    }
});

// =====================================
// START SERVER
// =====================================

const PORT = process.env.PORT || 4000;

app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});
