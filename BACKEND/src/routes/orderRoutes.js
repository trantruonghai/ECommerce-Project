
const express = require("express");
const router = express.Router();
const pool = require("../config/db");

// =====================================
// POST /api/orders/checkout
// Guest Checkout
// =====================================
router.post("/checkout", async (req, res) => {
    const {
        customer_name,
        customer_phone,
        shipping_address,
        items
    } = req.body;

    // 1. Validate customer information
    if (
        typeof customer_name !== "string" ||
        !customer_name.trim() ||
        typeof customer_phone !== "string" ||
        !customer_phone.trim() ||
        typeof shipping_address !== "string" ||
        !shipping_address.trim() ||
        !Array.isArray(items) ||
        items.length === 0
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid customer information or order items"
        });
    }

    // 2. Validate and combine duplicate variants
    const normalizedItems = [];
    const itemMap = new Map();

    for (const item of items) {
        const variantId = Number(item.variant_id);
        const quantity = Number(item.quantity);

        if (
            !Number.isSafeInteger(variantId) ||
            variantId <= 0 ||
            !Number.isSafeInteger(quantity) ||
            quantity <= 0
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid variant ID or quantity"
            });
        }

        if (itemMap.has(variantId)) {
            const existing = itemMap.get(variantId);
            existing.quantity += quantity;

            if (!Number.isSafeInteger(existing.quantity)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid total quantity"
                });
            }
        } else {
            const newItem = {
                variant_id: variantId,
                quantity: quantity
            };

            itemMap.set(variantId, newItem);
            normalizedItems.push(newItem);
        }
    }

    let client;
    let transactionStarted = false;

    try {
        client = await pool.connect();

        // 3. Start transaction
        await client.query("BEGIN");
        transactionStarted = true;

        const variantIds = normalizedItems.map(
            item => item.variant_id
        );

        // 4. Get product information and lock stock rows
        const stockResult = await client.query(
            `
            SELECT
                pv.id AS variant_id,
                pv.price,
                pv.size,
                pv.color,
                pv.stock_quantity,
                p.name AS product_name
            FROM product_variants pv
            JOIN products p
                ON p.id = pv.product_id
            WHERE pv.id = ANY($1::integer[])
              AND p.is_active = TRUE
            ORDER BY pv.id
            FOR UPDATE OF pv;
            `,
            [variantIds]
        );

        if (stockResult.rows.length !== normalizedItems.length) {
            throw new Error("One or more products are unavailable");
        }

        const variantMap = new Map();

        for (const row of stockResult.rows) {
            variantMap.set(Number(row.variant_id), row);
        }

        // 5. Check stock quantity
        for (const item of normalizedItems) {
            const variant = variantMap.get(item.variant_id);

            if (!variant) {
                throw new Error("Product variant not found");
            }

            if (Number(variant.stock_quantity) < item.quantity) {
                throw new Error(
                    `Not enough stock for ${variant.product_name}`
                );
            }
        }

        // 6. Calculate subtotal using database prices
        const subtotalResult = await client.query(
            `
            SELECT COALESCE(
                SUM(pv.price * input.quantity),
                0
            ) AS subtotal
            FROM jsonb_to_recordset($1::jsonb)
                AS input(variant_id integer, quantity integer)
            JOIN product_variants pv
                ON pv.id = input.variant_id;
            `,
            [JSON.stringify(normalizedItems)]
        );

        const subtotal = subtotalResult.rows[0].subtotal;

        // 7. Create order
        // Guest checkout: user_id = NULL
        // No coupon or member discount in this version
        const orderResult = await client.query(
            `
            INSERT INTO orders (
                user_id,
                coupon_id,
                customer_name,
                customer_phone,
                shipping_address,
                subtotal,
                member_discount,
                coupon_discount,
                total_amount,
                status,
                created_at,
                updated_at
            )
            VALUES (
                NULL,
                NULL,
                $1,
                $2,
                $3,
                $4::numeric,
                0,
                0,
                $4::numeric,
                'pending',
                NOW(),
                NOW()
            )
            RETURNING
                id,
                subtotal,
                total_amount,
                status,
                created_at;
            `,
            [
                customer_name.trim(),
                customer_phone.trim(),
                shipping_address.trim(),
                subtotal
            ]
        );

        const order = orderResult.rows[0];

        // 8. Insert order items and update stock
        for (const item of normalizedItems) {
            const variant = variantMap.get(item.variant_id);

            await client.query(
                `
                INSERT INTO order_items (
                    order_id,
                    variant_id,
                    product_name,
                    size,
                    color,
                    unit_price,
                    quantity,
                    line_total
                )
                VALUES (
                    $1,
                    $2,
                    $3,
                    $4,
                    $5,
                    $6::numeric,
                    $7::integer,
                    $6::numeric * $7::numeric
                );
                `,
                [
                    order.id,
                    item.variant_id,
                    variant.product_name,
                    variant.size,
                    variant.color,
                    variant.price,
                    item.quantity
                ]
            );

            await client.query(
                `
                UPDATE product_variants
                SET stock_quantity = stock_quantity - $1
                WHERE id = $2;
                `,
                [
                    item.quantity,
                    item.variant_id
                ]
            );
        }

        // 9. Commit transaction
        await client.query("COMMIT");
        transactionStarted = false;

        // 10. Return result
        res.status(201).json({
            success: true,
            message: "Order created successfully",
            data: {
                order_id: order.id,
                customer_name: customer_name.trim(),
                subtotal: order.subtotal,
                member_discount: "0",
                coupon_discount: "0",
                total_amount: order.total_amount,
                status: order.status,
                items: normalizedItems
            }
        });

    } catch (error) {
        if (client && transactionStarted) {
            try {
                await client.query("ROLLBACK");
            } catch (rollbackError) {
                console.error("Rollback error:", rollbackError.message);
            }
        }

        console.error("Checkout error:", error.message);

        res.status(500).json({
            success: false,
            message: error.message || "Checkout failed"
        });

    } finally {
        if (client) {
            client.release();
        }
    }
});

module.exports = router;
