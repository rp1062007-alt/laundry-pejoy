const express = require("express");
const cors = require("cors");

require("dotenv").config();
const { Pool } = require("pg");
const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));


// DATABASE CONNECTION - RAILWAY & LOCALHOST
const db = process.env.DATABASE_URL
    ? new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false }
    })
    : new Pool({
        user: process.env.DB_USER,
        host: process.env.DB_HOST,
        database: process.env.DB_NAME,
        password: process.env.DB_PASSWORD,
        port: process.env.DB_PORT || 5432
    });

// TEST DATABASE CONNECTION
db.connect()
    .then(client => {
        console.log("PostgreSQL berhasil terhubung!");
        client.release();
    })
    .catch(error => {
        console.error("Koneksi PostgreSQL gagal:", error.message);
    });


// CREATE TRANSACTION LOG
async function createTransactionLog(client, transid, notes) {
    const result = await client.query(`
        SELECT COALESCE(
            MAX(CAST(SUBSTRING(logid, 3, 8) AS INTEGER)), 0
        ) + 1 AS next_number
        FROM transactionslog
    `);

    const logid = "LG" +
        String(result.rows[0].next_number).padStart(8, "0");

    await client.query(
        `INSERT INTO transactionslog (logid, transid, notes)
         VALUES ($1, $2, $3)`,
        [logid, transid, notes]
    );

    return logid;
}

// TEST DATABASE
app.get("/test-db", async (req, res) => {
    try {
        const result = await db.query("SELECT NOW()");
        res.json({
            message: "PostgreSQL berhasil terhubung!",
            time: result.rows[0].now
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Koneksi database gagal." });
    }
});

// CUSTOMER COUNT
app.get("/api/customers/count", async (req, res) => {
    try {
        const result = await db.query("SELECT COUNT(*) FROM customer");
        res.json({ totalCustomers: Number(result.rows[0].count) });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Gagal mengambil jumlah customer." });
    }
});

// TOTAL REVENUE FOR DASHBOARD
app.get("/api/dashboard/revenue", async (req, res) => {
    try {
        const result = await db.query(`
            SELECT COALESCE(
                SUM(t.t_price) FILTER (
                    WHERE EXISTS (
                        SELECT 1
                        FROM payment p
                        WHERE p.transid = t.transid
                    )
                ),
                0
            ) AS totalrevenue
            FROM transactions t
        `);

        res.json({
            totalRevenue: Number(result.rows[0].totalrevenue)
        });
    } catch (error) {
        console.error("Gagal mengambil total revenue:", error);
        res.status(500).json({
            message: "Gagal mengambil total revenue."
        });
    }
});

// GET ALL CUSTOMERS
app.get("/api/customers", async (req, res) => {
    try {
        const result = await db.query(`
            SELECT
                customerid,
                customername,
                customeraddress,
                customernum,
                customeremail
            FROM customer
            ORDER BY customerid ASC
        `);

        res.json(result.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil data customer."
        });
    }
});

// CREATE NEW CUSTOMER
app.post("/api/customers", async (req, res) => {
    const {
        customername,
        customeraddress,
        customernum,
        customeremail
    } = req.body;

    if (
        !customername ||
        !customeraddress ||
        !customernum ||
        !customeremail
    ) {
        return res.status(400).json({
            message: "Semua data customer wajib diisi."
        });
    }

    const name = customername.trim();
    const address = customeraddress.trim();
    const phone = customernum.trim();
    const email = customeremail.trim();

    if (name.length > 100 || address.length > 100) {
        return res.status(400).json({
            message: "Nama dan alamat maksimal 100 karakter."
        });
    }

    if (!/^[0-9]+$/.test(phone) || phone.length > 15) {
        return res.status(400).json({
            message: "Nomor telepon hanya boleh berisi angka."
        });
    }

    if (
        email !== email.toLowerCase() ||
        email.length > 100 ||
        !/^[a-z0-9]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)
    ) {
        return res.status(400).json({
            message: "Format email tidak valid. Gunakan huruf kecil."
        });
    }

    try {
        const duplicate = await db.query(
            `SELECT customerid FROM customer
             WHERE customeremail = $1 OR customernum = $2`,
            [email, phone]
        );

        if (duplicate.rows.length > 0) {
            return res.status(409).json({
                message: "Email atau nomor telepon sudah terdaftar."
            });
        }

        const idResult = await db.query(`
            SELECT COALESCE(
                MAX(CAST(SUBSTRING(customerid, 3, 3) AS INTEGER)), 0
            ) + 1 AS next_number
            FROM customer
        `);

        const customerid = "CS" +
            String(idResult.rows[0].next_number).padStart(3, "0");

        const result = await db.query(
            `INSERT INTO customer
                (customerid, customername, customeraddress,
                 customernum, customeremail)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING customerid, customername,
                       customeraddress, customernum, customeremail`,
            [customerid, name, address, phone, email]
        );

        res.status(201).json({
            message: "Customer berhasil ditambahkan!",
            customer: result.rows[0]
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal menambahkan customer."
        });
    }
});


// UPDATE CUSTOMER
app.put("/api/customers/:customerid", async (req, res) => {
    const { customerid } = req.params;

    const {
        customername,
        customeraddress,
        customernum,
        customeremail
    } = req.body;

    const name = String(customername || "").trim();
    const address = String(customeraddress || "").trim();
    const phone = String(customernum || "").trim();
    const email = String(customeremail || "").trim();

    if (!name || !address || !phone || !email) {
        return res.status(400).json({
            message: "Semua data customer wajib diisi."
        });
    }

    if (name.length > 100 || address.length > 100) {
        return res.status(400).json({
            message: "Nama dan alamat maksimal 100 karakter."
        });
    }

    if (!/^[0-9]+$/.test(phone) || phone.length > 15) {
        return res.status(400).json({
            message: "Nomor telepon tidak valid."
        });
    }

    if (
        email !== email.toLowerCase() ||
        email.length > 100 ||
        !/^[a-z0-9]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)
    ) {
        return res.status(400).json({
            message: "Format email tidak valid."
        });
    }

    try {
        const duplicate = await db.query(
            `SELECT customerid FROM customer
             WHERE (customeremail = $1 OR customernum = $2)
             AND customerid <> $3`,
            [email, phone, customerid]
        );

        if (duplicate.rows.length > 0) {
            return res.status(409).json({
                message: "Email atau nomor telepon sudah digunakan."
            });
        }

        const result = await db.query(
            `UPDATE customer
             SET customername = $1,
                 customeraddress = $2,
                 customernum = $3,
                 customeremail = $4
             WHERE customerid = $5
             RETURNING customerid, customername,
                       customeraddress, customernum, customeremail`,
            [name, address, phone, email, customerid]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Customer tidak ditemukan."
            });
        }

        res.json({
            message: "Customer berhasil diperbarui!",
            customer: result.rows[0]
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal memperbarui customer."
        });
    }
});


// DELETE CUSTOMER
app.delete("/api/customers/:customerid", async (req, res) => {
    const { customerid } = req.params;

    try {
        // Check whether customer exists
        const customer = await db.query(
            "SELECT customerid FROM customer WHERE customerid = $1",
            [customerid]
        );

        if (customer.rows.length === 0) {
            return res.status(404).json({
                message: "Customer tidak ditemukan."
            });
        }

        // Check customer transaction history
        const transaction = await db.query(
            "SELECT transid FROM transactions WHERE customerid = $1 LIMIT 1",
            [customerid]
        );

        if (transaction.rows.length > 0) {
            return res.status(409).json({
                message: "Customer tidak dapat dihapus karena sudah memiliki riwayat transaksi."
            });
        }

        // Delete customer
        await db.query(
            "DELETE FROM customer WHERE customerid = $1",
            [customerid]
        );

        res.json({
            message: "Customer berhasil dihapus!"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Gagal menghapus customer."
        });
    }
});

// TRANSACTION COUNT
app.get("/api/transactions/count", async (req, res) => {
    try {
        const result = await db.query("SELECT COUNT(*) FROM transactions");
        res.json({ totalTransactions: Number(result.rows[0].count) });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Gagal mengambil jumlah transaksi." });
    }
});

// SERVICE COUNT
app.get("/api/services/count", async (req, res) => {
    try {
        const result = await db.query("SELECT COUNT(*) FROM services");
        res.json({ totalServices: Number(result.rows[0].count) });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Gagal mengambil jumlah layanan." });
    }
});

// OUTLET COUNT
app.get("/api/outlets/count", async (req, res) => {
    try {
        const result = await db.query("SELECT COUNT(*) FROM outlet");
        res.json({ totalOutlets: Number(result.rows[0].count) });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil jumlah outlet."
        });
    }
});

// GET ALL SERVICES
app.get("/api/services", async (req, res) => {
    try {
        const result = await db.query(`
            SELECT
                s.servicesid,
                s.servicesname,
                s.b_price,
                s.estimatedhours,
                s.categoryid,
                sc.categoryname,
                sc.c_unit
            FROM services s
            JOIN servicescategory sc
                ON s.categoryid = sc.categoryid
            ORDER BY s.servicesid ASC
        `);

        res.json(result.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil data layanan."
        });
    }
});

// GET ALL TRANSACTIONS
app.get("/api/transactions", async (req, res) => {
    try {
        const result = await db.query(`
            SELECT
                t.transid AS transactionid,
                c.customername,
                t.transdate AS transactiondate,
                STRING_AGG(s.servicesname, ', ') AS servicename,
                t.t_price AS totalprice,
                t.orderstatus,
                CASE
                    WHEN EXISTS (
                        SELECT 1
                        FROM payment p
                        WHERE p.transid = t.transid
                    ) THEN 'Paid'
                    ELSE 'Pending'
                END AS paymentstatus
            FROM transactions t
            JOIN customer c
                ON t.customerid = c.customerid
            JOIN transactionsdetail td
                ON t.transid = td.transid
            JOIN services s
                ON td.servicesid = s.servicesid
            GROUP BY
                t.transid,
                c.customername,
                t.transdate,
                t.t_price,
                t.orderstatus
            ORDER BY t.transdate DESC, t.transid DESC
        `);

        res.json(result.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil data transaksi."
        });
    }
});

// UPDATE LAUNDRY ORDER STATUS
app.patch("/api/transactions/:transid/status", async (req, res) => {
    const { transid } = req.params;
    const { orderstatus } = req.body;

    if (!["In Progress", "Completed"].includes(orderstatus)) {
        return res.status(400).json({
            message: "Status pengerjaan tidak valid."
        });
    }

    const client = await db.connect();

    try {
        await client.query("BEGIN");

        const current = await client.query(
            "SELECT orderstatus FROM transactions WHERE transid = $1 FOR UPDATE",
            [transid]
        );

        if (current.rows.length === 0) {
            throw new Error("Transaksi tidak ditemukan.");
        }

        const previousStatus = current.rows[0].orderstatus;

        await client.query(
            "UPDATE transactions SET orderstatus = $1 WHERE transid = $2",
            [orderstatus, transid]
        );

        if (previousStatus !== orderstatus) {
            await createTransactionLog(
                client,
                transid,
                `Status pengerjaan diubah dari ${previousStatus} menjadi ${orderstatus}.`
            );
        }

        await client.query("COMMIT");

        res.json({
            message: "Status pengerjaan berhasil diperbarui.",
            transid,
            orderstatus
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error(error);
        res.status(400).json({
            message: error.message || "Gagal memperbarui status pengerjaan."
        });
    } finally {
        client.release();
    }
});

// CREATE NEW TRANSACTION
app.post("/api/transactions", async (req, res) => {
    const { customerid, servicesid, quantity } = req.body;
    const discountcode = String(req.body.discountcode || "")
        .trim()
        .toUpperCase();

    if (
        !customerid ||
        !servicesid ||
        !Number.isInteger(Number(quantity)) ||
        Number(quantity) <= 0
    ) {
        return res.status(400).json({
            message: "Customer ID, layanan, dan quantity harus diisi dengan benar."
        });
    }

    const client = await db.connect();

    try {
        await client.query("BEGIN");

        const customer = await client.query(
            "SELECT customerid FROM customer WHERE customerid = $1",
            [customerid]
        );

        if (customer.rows.length === 0) {
            throw new Error("Customer ID tidak ditemukan.");
        }

        const service = await client.query(
            `SELECT servicesid, categoryid, b_price
             FROM services
             WHERE servicesid = $1`,
            [servicesid]
        );

        if (service.rows.length === 0) {
            throw new Error("Layanan tidak ditemukan.");
        }

        const selectedService = service.rows[0];
        const qty = Number(quantity);
        const subtotal = Number(selectedService.b_price) * qty;

        let discountAmount = 0;
        let appliedDiscountCode = null;

        // VALIDATE DISCOUNT CODE
        if (discountcode) {
            const discountResult = await client.query(
                `SELECT discountid, discountcode, discountamount,
                        startdate, enddate, uselimit
                 FROM discount
                 WHERE UPPER(discountcode) = $1
                 FOR UPDATE`,
                [discountcode]
            );

            if (discountResult.rows.length === 0) {
                throw new Error("Kode diskon tidak ditemukan.");
            }

            const discount = discountResult.rows[0];

            // Validate active period using PostgreSQL date comparison
            const dateCheck = await client.query(
                `SELECT CURRENT_DATE BETWEEN $1::date AND $2::date AS is_active`,
                [discount.startdate, discount.enddate]
            );

            if (!dateCheck.rows[0].is_active) {
                throw new Error("Kode diskon sudah kedaluwarsa atau belum berlaku.");
            }

            // Check maximum usage, if limited
            if (discount.uselimit !== null) {
                const usageResult = await client.query(
                    `SELECT COUNT(*)
                     FROM transactions
                     WHERE UPPER(discountcode) = $1`,
                    [discountcode]
                );

                const totalUsed = Number(usageResult.rows[0].count);

                if (totalUsed >= Number(discount.uselimit)) {
                    throw new Error("Batas penggunaan kode diskon sudah tercapai.");
                }
            }

            discountAmount = Math.min(
                Number(discount.discountamount),
                subtotal
            );

            appliedDiscountCode = discount.discountcode;
        }

        const totalPrice = subtotal - discountAmount;

        // GENERATE TRANSACTION ID
        const transactionNumber = await client.query(`
            SELECT COALESCE(
                MAX(CAST(SUBSTRING(transid, 3, 8) AS INTEGER)), 0
            ) + 1 AS next_number
            FROM transactions
        `);

        const transid = "TA" +
            String(transactionNumber.rows[0].next_number).padStart(8, "0");

        // GENERATE TRANSACTION DETAIL ID
        const detailNumber = await client.query(`
            SELECT COALESCE(
                MAX(CAST(SUBSTRING(transdetail_id, 3, 8) AS INTEGER)), 0
            ) + 1 AS next_number
            FROM transactionsdetail
        `);

        const transdetail_id = "TD" +
            String(detailNumber.rows[0].next_number).padStart(8, "0");

        // INSERT TRANSACTION
        await client.query(
            `INSERT INTO transactions
                (transid, categoryid, discountcode, transdate,
                 d_price, t_price, customerid)
             VALUES ($1, $2, $3, CURRENT_DATE, $4, $5, $6)`,
            [
                transid,
                selectedService.categoryid,
                appliedDiscountCode,
                discountAmount,
                totalPrice,
                customerid
            ]
        );

        // INSERT TRANSACTION DETAIL
        await client.query(
            `INSERT INTO transactionsdetail
                (transdetail_id, transid, categoryid,
                 servicesid, quantity, s_total)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                transdetail_id,
                transid,
                selectedService.categoryid,
                servicesid,
                qty,
                subtotal
            ]
        );

        await createTransactionLog(
            client,
            transid,
            discountAmount > 0
                ? `Transaksi baru berhasil dibuat. Diskon ${appliedDiscountCode} sebesar Rp${discountAmount.toLocaleString("id-ID")} diterapkan.`
                : "Transaksi baru berhasil dibuat."
        );

        await client.query("COMMIT");

        res.status(201).json({
            message: "Transaksi berhasil disimpan!",
            transid,
            subtotal,
            discountamount: discountAmount,
            totalprice: totalPrice,
            discountcode: appliedDiscountCode
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error(error);

        res.status(400).json({
            message: error.message || "Gagal menyimpan transaksi."
        });

    } finally {
        client.release();
    }
});

// GET ALL PAYMENTS
app.get("/api/payments", async (req, res) => {
    try {
        const result = await db.query(`
            SELECT
                t.transid,
                t.customerid,
                c.customername,
                t.t_price AS totalprice,
                p.paymentid,
                CASE
                    WHEN p.paymentid IS NULL THEN 'Pending'
                    ELSE 'Paid'
                END AS paymentstatus,
                COALESCE(p.paymethod, '-') AS paymethod
            FROM transactions t
            JOIN customer c
                ON t.customerid = c.customerid
            LEFT JOIN payment p
                ON t.transid = p.transid
            ORDER BY t.transdate DESC, t.transid DESC
        `);

        res.json(result.rows);
    } catch (error) {
        console.error(error);
                res.status(500).json({
            message: "Gagal mengambil data pembayaran."
        });
    }
});

// PAYMENT COUNT
app.get("/api/payments/count", async (req, res) => {
    try {
        const result = await db.query(`
            SELECT
                (SELECT COUNT(*) FROM payment) AS totalpayments,
                (SELECT COUNT(*)
                 FROM transactions t
                 WHERE NOT EXISTS (
                     SELECT 1
                     FROM payment p
                     WHERE p.transid = t.transid
                 )) AS pendingpayment,
                (SELECT COUNT(*)
                 FROM payment
                 WHERE paymethod = 'Cash') AS cashpayments,
                (SELECT COUNT(*)
                 FROM payment
                 WHERE paymethod IN ('Transfer', 'QRIS')) AS transferpayments
        `);

        res.json({
            totalPayments: Number(result.rows[0].totalpayments),
            pendingPayments: Number(result.rows[0].pendingpayment),
            cashPayments: Number(result.rows[0].cashpayments),
            transferPayments: Number(result.rows[0].transferpayments)
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil jumlah pembayaran."
        });
    }
});

// CREATE PAYMENT
app.post("/api/payments", async (req, res) => {
    const { transid, receiver, paymethod } = req.body;
    const discountcode = String(req.body.discountcode || "")
        .trim()
        .toUpperCase();

    if (
        !transid ||
        !receiver ||
        !["Cash", "Transfer", "QRIS"].includes(paymethod)
    ) {
        return res.status(400).json({
            message: "Data pembayaran tidak valid."
        });
    }

    const client = await db.connect();

    try {
        await client.query("BEGIN");

        // Lock transaction so its price cannot change during payment.
        const transactionResult = await client.query(
            `SELECT transid, customerid, t_price, d_price
             FROM transactions
             WHERE transid = $1
             FOR UPDATE`,
            [transid]
        );

        if (transactionResult.rows.length === 0) {
            throw new Error("Transaksi tidak ditemukan.");
        }

        const transaction = transactionResult.rows[0];

        if (transaction.customerid !== receiver) {
            throw new Error("Customer tidak sesuai dengan transaksi.");
        }

        const existingPayment = await client.query(
            "SELECT paymentid FROM payment WHERE transid = $1",
            [transid]
        );

        if (existingPayment.rows.length > 0) {
            throw new Error("Transaksi ini sudah dibayar.");
        }

        let extraDiscount = 0;
        let appliedDiscountCode = null;

        // Validate discount again on the server before applying it.
        if (discountcode) {
            const discountResult = await client.query(
                `SELECT discountid, discountcode, discountamount,
                        startdate, enddate, uselimit
                 FROM discount
                 WHERE UPPER(discountcode) = $1
                 FOR UPDATE`,
                [discountcode]
            );

            if (discountResult.rows.length === 0) {
                throw new Error("Kode diskon tidak ditemukan.");
            }

            const discount = discountResult.rows[0];

            const dateCheck = await client.query(
                `SELECT CURRENT_DATE BETWEEN $1::date AND $2::date AS is_active`,
                [discount.startdate, discount.enddate]
            );

            if (!dateCheck.rows[0].is_active) {
                throw new Error("Kode diskon sudah kedaluwarsa atau belum berlaku.");
            }

            if (discount.uselimit !== null) {
                const usageResult = await client.query(
                    `SELECT COUNT(*)
                     FROM transactions
                     WHERE UPPER(discountcode) = $1
                       AND transid <> $2`,
                    [discountcode, transid]
                );

                if (Number(usageResult.rows[0].count) >= Number(discount.uselimit)) {
                    throw new Error("Batas penggunaan kode diskon sudah tercapai.");
                }
            }

            extraDiscount = Math.min(
                Number(discount.discountamount),
                Number(transaction.t_price)
            );
            appliedDiscountCode = discount.discountcode;

            // Persist the discounted amount in the transaction record.
            await client.query(
                `UPDATE transactions
                 SET d_price = COALESCE(d_price, 0) + $1,
                     t_price = GREATEST(COALESCE(t_price, 0) - $1, 0),
                     discountcode = $2
                 WHERE transid = $3`,
                [extraDiscount, appliedDiscountCode, transid]
            );
        }

        const paymentNumber = await client.query(`
            SELECT COALESCE(
                MAX(CAST(SUBSTRING(paymentid, 3, 8) AS INTEGER)), 0
            ) + 1 AS next_number
            FROM payment
        `);

        const paymentid = "PY" +
            String(paymentNumber.rows[0].next_number).padStart(8, "0");

        await client.query(
            `INSERT INTO payment
                (paymentid, transid, receiver, paymethod, paymentdate)
             VALUES ($1, $2, $3, $4, CURRENT_DATE)`,
            [paymentid, transid, receiver, paymethod]
        );

        await createTransactionLog(
            client,
            transid,
            extraDiscount > 0
                ? `Pembayaran berhasil dicatat dengan metode ${paymethod}. Diskon ${appliedDiscountCode} sebesar Rp${extraDiscount.toLocaleString("id-ID")} diterapkan.`
                : `Pembayaran berhasil dicatat dengan metode ${paymethod}.`
        );

        await client.query("COMMIT");

        const updatedTransaction = await db.query(
            "SELECT t_price AS totalprice, d_price AS discountamount FROM transactions WHERE transid = $1",
            [transid]
        );

        res.status(201).json({
            message: "Pembayaran berhasil dicatat!",
            paymentid,
            discountamount: extraDiscount,
            totalprice: Number(updatedTransaction.rows[0].totalprice),
            discountcode: appliedDiscountCode
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error(error);
        res.status(400).json({
            message: error.message || "Gagal mencatat pembayaran."
        });
    } finally {
        client.release();
    }
});
// GET ALL TRANSACTION LOGS
app.get("/api/transaction-logs", async (req, res) => {
    try {
        const result = await db.query(`
            SELECT
                l.logid,
                l.transid,
                c.customername,
                l.notes
            FROM transactionslog l
            JOIN transactions t
                ON l.transid = t.transid
            JOIN customer c
                ON t.customerid = c.customerid
            ORDER BY l.logid DESC
        `);

        res.json(result.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil data transaction logs."
        });
    }
});


// GET ALL SERVICE CATEGORIES
app.get("/api/service-categories", async (req, res) => {
    try {
        const result = await db.query(`
            SELECT categoryid, categoryname, c_unit
            FROM servicescategory
            ORDER BY categoryid ASC
        `);

        res.json(result.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil kategori layanan."
        });
    }
});

// ADD NEW SERVICE
app.post("/api/services", async (req, res) => {
    const { categoryid, servicesname, b_price, estimatedhours } = req.body;

    if (
        !categoryid ||
        !servicesname?.trim() ||
        !Number.isFinite(Number(b_price)) ||
        Number(b_price) <= 0 ||
        !Number.isInteger(Number(estimatedhours)) ||
        Number(estimatedhours) <= 0
    ) {
        return res.status(400).json({
            message: "Data layanan tidak valid."
        });
    }

    try {
        const category = await db.query(
            "SELECT categoryid FROM servicescategory WHERE categoryid = $1",
            [categoryid]
        );

        if (category.rows.length === 0) {
            return res.status(400).json({
                message: "Kategori tidak ditemukan."
            });
        }

        const duplicate = await db.query(
            "SELECT servicesid FROM services WHERE LOWER(servicesname) = LOWER($1)",
            [servicesname.trim()]
        );

        if (duplicate.rows.length > 0) {
            return res.status(400).json({
                message: "Nama layanan sudah digunakan."
            });
        }

        const nextId = await db.query(`
            SELECT COALESCE(
                MAX(CAST(SUBSTRING(servicesid, 3, 3) AS INTEGER)), 0
            ) + 1 AS next_number
            FROM services
            WHERE servicesid ~ '^SV[0-9]{3}$'
        `);

        const servicesid = "SV" +
            String(nextId.rows[0].next_number).padStart(3, "0");

        const result = await db.query(`
            INSERT INTO services
                (servicesid, categoryid, servicesname, b_price, estimatedhours)
            VALUES ($1, $2, $3, $4, $5)
            RETURNING *
        `, [
            servicesid,
            categoryid,
            servicesname.trim(),
            Number(b_price),
            Number(estimatedhours)
        ]);

        res.status(201).json({
            message: "Layanan berhasil ditambahkan.",
            service: result.rows[0]
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal menambahkan layanan."
        });
    }
});

// UPDATE SERVICE
app.put("/api/services/:servicesid", async (req, res) => {
    const { servicesid } = req.params;
    const { categoryid, servicesname, b_price, estimatedhours } = req.body;

    if (
        !categoryid ||
        !servicesname?.trim() ||
        !Number.isFinite(Number(b_price)) ||
        Number(b_price) <= 0 ||
        !Number.isInteger(Number(estimatedhours)) ||
        Number(estimatedhours) <= 0
    ) {
        return res.status(400).json({
            message: "Data layanan tidak valid."
        });
    }

    try {
        const category = await db.query(
            "SELECT categoryid FROM servicescategory WHERE categoryid = $1",
            [categoryid]
        );

        if (category.rows.length === 0) {
            return res.status(400).json({
                message: "Kategori tidak ditemukan."
            });
        }

        const duplicate = await db.query(`
            SELECT servicesid
            FROM services
            WHERE LOWER(servicesname) = LOWER($1)
            AND servicesid <> $2
        `, [servicesname.trim(), servicesid]);

        if (duplicate.rows.length > 0) {
            return res.status(400).json({
                message: "Nama layanan sudah digunakan."
            });
        }

        const result = await db.query(`
            UPDATE services
            SET categoryid = $1,
                servicesname = $2,
                b_price = $3,
                estimatedhours = $4
            WHERE servicesid = $5
            RETURNING *
        `, [
            categoryid,
            servicesname.trim(),
            Number(b_price),
            Number(estimatedhours),
            servicesid
        ]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Layanan tidak ditemukan."
            });
        }

        res.json({
            message: "Layanan berhasil diperbarui.",
            service: result.rows[0]
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal memperbarui layanan."
        });
    }
});

// DELETE SERVICE
app.delete("/api/services/:servicesid", async (req, res) => {
    const { servicesid } = req.params;

    try {
        const existing = await db.query(
            "SELECT servicesid FROM services WHERE servicesid = $1",
            [servicesid]
        );

        if (existing.rows.length === 0) {
            return res.status(404).json({
                message: "Layanan tidak ditemukan."
            });
        }

        const used = await db.query(
            "SELECT servicesid FROM transactionsdetail WHERE servicesid = $1 LIMIT 1",
            [servicesid]
        );

        if (used.rows.length > 0) {
                        return res.status(400).json({
                message: "Layanan tidak dapat dihapus karena sudah digunakan dalam transaksi."
            });
        }

        await db.query(
            "DELETE FROM services WHERE servicesid = $1",
            [servicesid]
        );

        res.json({
            message: "Layanan berhasil dihapus."
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal menghapus layanan."
        });
    }
});


// ===============================
// OUTLETS
// ===============================

// GET ALL OUTLETS
app.get("/api/outlets", async (req, res) => {
    try {
        const result = await db.query(`
            SELECT
                outletid,
                outletname,
                outletaddress,
                outletnum
            FROM outlet
            ORDER BY outletid ASC
        `);

        res.json(result.rows);

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil data outlet."
        });
    }
});


// ADD NEW OUTLET
app.post("/api/outlets", async (req, res) => {
    const { outletname, outletaddress, outletnum } = req.body;

    if (!outletname || !outletaddress || !outletnum) {
        return res.status(400).json({
            message: "Semua data outlet harus diisi."
        });
    }

    try {
        // GENERATE AUTOMATIC OUTLET ID
        const idResult = await db.query(`
            SELECT COALESCE(
                MAX(CAST(SUBSTRING(outletid FROM 2) AS INTEGER)),
                0
            ) + 1 AS next_id
            FROM outlet
            WHERE outletid ~ '^O[0-9]+$'
        `);

        const nextNumber = Number(idResult.rows[0].next_id);

        if (nextNumber > 99) {
            return res.status(400).json({
                message: "Jumlah outlet sudah mencapai batas ID."
            });
        }

        const outletid = "O" + String(nextNumber).padStart(2, "0");

        const result = await db.query(`
            INSERT INTO outlet (
                outletid,
                outletname,
                outletaddress,
                outletnum
            )
            VALUES ($1, $2, $3, $4)
            RETURNING *
        `, [outletid, outletname, outletaddress, outletnum]);

        res.status(201).json({
            message: "Outlet berhasil ditambahkan!",
            outlet: result.rows[0]
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Gagal menambahkan outlet."
        });
    }
});


// UPDATE OUTLET
app.put("/api/outlets/:outletid", async (req, res) => {
    const id = req.params.outletid;

    const name = String(req.body.outletname || "").trim();
    const address = String(req.body.outletaddress || "").trim();
    const phone = String(req.body.outletnum || "").trim();

    if (!name || !address || !phone) {
        return res.status(400).json({
            message: "Semua data outlet wajib diisi."
        });
    }

    if (!/^[0-9]+$/.test(phone) || phone.length > 15) {
        return res.status(400).json({
            message: "Nomor telepon tidak valid."
        });
    }

    try {
        const result = await db.query(`
            UPDATE outlet
            SET outletname = $1,
                outletaddress = $2,
                outletnum = $3
            WHERE outletid = $4
            RETURNING *
        `, [name, address, phone, id]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Outlet tidak ditemukan."
            });
        }

        res.json({
            message: "Outlet berhasil diperbarui.",
            outlet: result.rows[0]
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal memperbarui outlet."
        });
    }
});


// DELETE OUTLET
app.delete("/api/outlets/:outletid", async (req, res) => {
    const id = req.params.outletid;

    try {
        const existing = await db.query(
            "SELECT outletid FROM outlet WHERE outletid = $1",
            [id]
        );

        if (existing.rows.length === 0) {
            return res.status(404).json({
                message: "Outlet tidak ditemukan."
            });
        }

        const usedByStaff = await db.query(
            "SELECT staffid FROM staff WHERE outletid = $1 LIMIT 1",
            [id]
        );

        if (usedByStaff.rows.length > 0) {
            return res.status(409).json({
                message: "Outlet tidak dapat dihapus karena masih digunakan oleh staff."
            });
        }

        await db.query(
            "DELETE FROM outlet WHERE outletid = $1",
            [id]
        );

        res.json({
            message: "Outlet berhasil dihapus."
        });

    } catch (error) {
        console.error(error);

        if (error.code === "23503") {
            return res.status(409).json({
                message: "Outlet tidak dapat dihapus karena masih digunakan oleh data lain."
            });
        }

        res.status(500).json({
            message: "Gagal menghapus outlet."
        });
    }
});


// ===============================
// STAFF
// ===============================

// GET STAFF COUNT
app.get("/api/staff/count", async (req, res) => {
    try {
        const result = await db.query(
            "SELECT COUNT(*) FROM staff"
        );

        res.json({
            totalStaff: Number(result.rows[0].count)
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil jumlah staff."
        });
    }
});


// GET ALL STAFF
app.get("/api/staff", async (req, res) => {
    try {
        const result = await db.query(`
            SELECT
                s.staffid,
                s.staffname,
                s.staffnum,
                s.staffnik,
                s.staffemail,
                s.staffrole,
                s.staffstatus,
                s.outletid,
                o.outletname
            FROM staff s
            JOIN outlet o
                ON s.outletid = o.outletid
            ORDER BY s.staffid ASC
        `);

        res.json(result.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil data staff."
        });
    }
});


// ADD NEW STAFF
app.post("/api/staff", async (req, res) => {
    const staffname = String(req.body.staffname || "").trim();
    const staffnum = String(req.body.staffnum || "").trim();
    const staffnik = String(req.body.staffnik || "").trim();
    const staffemail = String(req.body.staffemail || "").trim();
    const staffrole = String(req.body.staffrole || "").trim();
    const staffstatus = String(req.body.staffstatus || "Active").trim();
    const outletid = String(req.body.outletid || "").trim();

    if (
        !staffname ||
        !staffnum ||
        !staffnik ||
        !staffemail ||
        !staffrole ||
        !outletid
    ) {
        return res.status(400).json({
            message: "Semua data staff wajib diisi."
        });
    }

    if (staffname.length > 100) {
        return res.status(400).json({
            message: "Nama staff maksimal 100 karakter."
        });
    }

    if (!/^[0-9]{1,15}$/.test(staffnum)) {
        return res.status(400).json({
            message: "Nomor telepon hanya boleh berisi angka, maksimal 15 digit."
        });
    }

    if (!/^[0-9]{16}$/.test(staffnik)) {
        return res.status(400).json({
            message: "NIK harus terdiri dari 16 digit angka."
        });
    }

    if (
        staffemail.length > 100 ||
        !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(staffemail)
    ) {
        return res.status(400).json({
            message: "Format email tidak valid."
        });
    }

    if (!["Admin", "Cashier", "Supervisor", "Staff"].includes(staffrole)) {
        return res.status(400).json({
            message: "Role staff tidak valid."
        });
    }

    if (!["Active", "Inactive"].includes(staffstatus)) {
        return res.status(400).json({
            message: "Status staff tidak valid."
        });
    }

    try {
        const outlet = await db.query(
            "SELECT outletid FROM outlet WHERE outletid = $1",
            [outletid]
        );

        if (outlet.rows.length === 0) {
            return res.status(400).json({
                message: "Outlet tidak ditemukan."
            });
        }

        const duplicate = await db.query(
            "SELECT staffid FROM staff WHERE LOWER(staffemail) = LOWER($1)",
            [staffemail]
        );

        if (duplicate.rows.length > 0) {
            return res.status(409).json({
                message: "Email staff sudah digunakan."
            });
        }

        const idResult = await db.query(`
            SELECT COALESCE(
                            MAX(CAST(SUBSTRING(staffid, 3, 3) AS INTEGER)),
                0
            ) + 1 AS next_number
            FROM staff
            WHERE staffid ~ '^ST[0-9]{3}$'
        `);

        const nextNumber = Number(idResult.rows[0].next_number);

        if (nextNumber > 999) {
            return res.status(400).json({
                message: "Jumlah staff sudah mencapai batas ID."
            });
        }

        const staffid = "ST" + String(nextNumber).padStart(3, "0");

        const result = await db.query(`
            INSERT INTO staff (
                staffid,
                staffname,
                staffnum,
                staffnik,
                staffemail,
                staffrole,
                staffstatus,
                outletid
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            RETURNING *
        `, [
            staffid,
            staffname,
            staffnum,
            staffnik,
            staffemail,
            staffrole,
            staffstatus,
            outletid
        ]);

        res.status(201).json({
            message: "Staff berhasil ditambahkan!",
            staff: result.rows[0]
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal menambahkan staff."
        });
    }
});


// UPDATE STAFF
app.put("/api/staff/:staffid", async (req, res) => {
    const staffid = req.params.staffid;

    const staffname = String(req.body.staffname || "").trim();
    const staffnum = String(req.body.staffnum || "").trim();
    const staffnik = String(req.body.staffnik || "").trim();
    const staffemail = String(req.body.staffemail || "").trim();
    const staffrole = String(req.body.staffrole || "").trim();
    const staffstatus = String(req.body.staffstatus || "").trim();
    const outletid = String(req.body.outletid || "").trim();

    if (
        !staffname ||
        !staffnum ||
        !staffnik ||
        !staffemail ||
        !staffrole ||
        !staffstatus ||
        !outletid
    ) {
        return res.status(400).json({
            message: "Semua data staff wajib diisi."
        });
    }

    if (staffname.length > 100) {
        return res.status(400).json({
            message: "Nama staff maksimal 100 karakter."
        });
    }

    if (!/^[0-9]{1,15}$/.test(staffnum)) {
        return res.status(400).json({
            message: "Nomor telepon tidak valid."
        });
    }

    if (!/^[0-9]{16}$/.test(staffnik)) {
        return res.status(400).json({
            message: "NIK harus terdiri dari 16 digit angka."
        });
    }

    if (
        staffemail.length > 100 ||
        !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(staffemail)
    ) {
        return res.status(400).json({
            message: "Format email tidak valid."
        });
    }

    if (!["Admin", "Cashier", "Supervisor", "Staff"].includes(staffrole)) {
        return res.status(400).json({
            message: "Role staff tidak valid."
        });
    }

    if (!["Active", "Inactive"].includes(staffstatus)) {
        return res.status(400).json({
            message: "Status staff tidak valid."
        });
    }

    try {
        const outlet = await db.query(
            "SELECT outletid FROM outlet WHERE outletid = $1",
            [outletid]
        );

        if (outlet.rows.length === 0) {
            return res.status(400).json({
                message: "Outlet tidak ditemukan."
            });
        }

        const duplicate = await db.query(`
            SELECT staffid
            FROM staff
            WHERE LOWER(staffemail) = LOWER($1)
            AND staffid <> $2
        `, [staffemail, staffid]);

        if (duplicate.rows.length > 0) {
            return res.status(409).json({
                message: "Email staff sudah digunakan."
            });
        }

        const result = await db.query(`
            UPDATE staff
            SET staffname = $1,
                staffnum = $2,
                staffnik = $3,
                staffemail = $4,
                staffrole = $5,
                staffstatus = $6,
                outletid = $7
            WHERE staffid = $8
            RETURNING *
        `, [
            staffname,
            staffnum,
            staffnik,
            staffemail,
            staffrole,
            staffstatus,
            outletid,
            staffid
        ]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Staff tidak ditemukan."
            });
        }

        res.json({
            message: "Data staff berhasil diperbarui!",
            staff: result.rows[0]
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal memperbarui data staff."
        });
    }
});


// DELETE STAFF
app.delete("/api/staff/:staffid", async (req, res) => {
    const staffid = req.params.staffid;

    try {
        const result = await db.query(
            "DELETE FROM staff WHERE staffid = $1 RETURNING staffid",
            [staffid]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Staff tidak ditemukan."
            });
        }

        res.json({
            message: "Staff berhasil dihapus!"
        });

    } catch (error) {
        console.error(error);

        if (error.code === "23503") {
            return res.status(409).json({
                message: "Staff tidak dapat dihapus karena masih digunakan oleh data lain."
            });
        }

        res.status(500).json({
            message: "Gagal menghapus staff."
        });
    }
});

// ===============================
// DISCOUNTS
// ===============================

console.log("DISCOUNTS ROUTE LOADED");

// GET DISCOUNT COUNT
app.get("/api/discounts/count", async (req, res) => {
    try {
        const result = await db.query(
            "SELECT COUNT(*) FROM discount"
        );

        res.json({
            totalDiscounts: Number(result.rows[0].count)
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil jumlah diskon."
        });
    }
});

// GET ALL DISCOUNTS
app.get("/api/discounts", async (req, res) => {
    try {
        const result = await db.query(`
            SELECT
                discountid,
                discountcode,
                discountname,
                discountamount,
                startdate,
                enddate,
                uselimit,
                (
                    SELECT COUNT(*)
                    FROM transactions t
                    WHERE UPPER(t.discountcode) = UPPER(discount.discountcode)
                ) AS usedcount
            FROM discount
            ORDER BY discountid ASC
        `);

        res.json(result.rows);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Gagal mengambil data diskon."
        });
    }
});

// ADD NEW DISCOUNT
app.post("/api/discounts", async (req, res) => {
    const discountcode = String(req.body.discountcode || "").trim();
    const discountname = String(req.body.discountname || "").trim();
    const discountamount = Number(req.body.discountamount);
    const startdate = req.body.startdate;
    const enddate = req.body.enddate;

    const uselimit =
        req.body.uselimit === "" ||
        req.body.uselimit === null ||
        req.body.uselimit === undefined
            ? null
            : Number(req.body.uselimit);

    if (!discountcode || !discountname || !startdate || !enddate) {
        return res.status(400).json({
            message: "Kode, nama, tanggal mulai, dan tanggal akhir wajib diisi."
        });
    }

    if (
        !Number.isInteger(discountamount) ||
        discountamount <= 0
    ) {
        return res.status(400).json({
            message: "Nominal diskon harus berupa angka bulat lebih dari 0."
        });
    }

    if (discountcode.length > 20 || discountname.length > 100) {
        return res.status(400).json({
            message: "Kode maksimal 20 karakter dan nama maksimal 100 karakter."
        });
    }

    if (
        !Number.isFinite(Date.parse(startdate)) ||
        !Number.isFinite(Date.parse(enddate)) ||
        enddate <= startdate
    ) {
        return res.status(400).json({
            message: "Tanggal akhir harus lebih besar dari tanggal mulai."
        });
    }

    if (
        uselimit !== null &&
        (!Number.isInteger(uselimit) || uselimit <= 0)
    ) {
        return res.status(400).json({
            message: "Use limit harus berupa angka bulat lebih dari 0."
        });
    }

    try {
        const duplicate = await db.query(
            `SELECT discountid
             FROM discount
             WHERE LOWER(discountcode) = LOWER($1)`,
            [discountcode]
        );

        if (duplicate.rows.length > 0) {
            return res.status(409).json({
                message: "Kode diskon sudah digunakan."
            });
        }

        const idResult = await db.query(`
            SELECT COALESCE(
                MAX(CAST(SUBSTRING(discountid, 3, 3) AS INTEGER)),
                0
            ) + 1 AS next_number
            FROM discount
            WHERE discountid ~ '^DC[0-9]{3}$'
        `);

        const nextNumber = Number(idResult.rows[0].next_number);

        if (nextNumber > 999) {
            return res.status(400).json({
                message: "Jumlah diskon sudah mencapai batas ID."
            });
        }

        const discountid = "DC" + String(nextNumber).padStart(3, "0");

        const result = await db.query(`
            INSERT INTO discount (
                discountid,
                discountcode,
                discountname,
                discountamount,
                startdate,
                enddate,
                uselimit
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING *
        `, [
            discountid,
            discountcode,
            discountname,
            discountamount,
            startdate,
            enddate,
            uselimit
        ]);

        res.status(201).json({
            message: "Diskon berhasil ditambahkan!",
            discount: result.rows[0]
        });

    } catch (error) {
        console.error(error);

        if (error.code === "23514") {
            return res.status(400).json({
                message: "Data diskon tidak memenuhi aturan database."
            });
        }

        if (error.code === "23505") {
            return res.status(409).json({
                message: "Kode atau ID diskon sudah digunakan."
            });
        }

        res.status(500).json({
            message: "Gagal menambahkan diskon."
        });
    }
});

// UPDATE DISCOUNT
app.put("/api/discounts/:discountid", async (req, res) => {
    const discountid = req.params.discountid;

    const discountcode = String(req.body.discountcode || "").trim();
    const discountname = String(req.body.discountname || "").trim();
    const discountamount = Number(req.body.discountamount);
    const startdate = req.body.startdate;
    const enddate = req.body.enddate;

    const uselimit =
        req.body.uselimit === "" ||
        req.body.uselimit === null ||
        req.body.uselimit === undefined
            ? null
            : Number(req.body.uselimit);

    if (!discountcode || !discountname || !startdate || !enddate) {
        return res.status(400).json({
            message: "Semua data diskon wajib diisi kecuali use limit."
        });
    }

    if (
        !Number.isInteger(discountamount) ||
        discountamount <= 0
    ) {
        return res.status(400).json({
            message: "Nominal diskon harus berupa angka bulat lebih dari 0."
        });
    }

    if (discountcode.length > 20 || discountname.length > 100) {
        return res.status(400).json({
            message: "Kode maksimal 20 karakter dan nama maksimal 100 karakter."
        });
    }

    if (
        !Number.isFinite(Date.parse(startdate)) ||
        !Number.isFinite(Date.parse(enddate)) ||
        enddate <= startdate
    ) {
        return res.status(400).json({
            message: "Tanggal akhir harus lebih besar dari tanggal mulai."
        });
    }

    if (
        uselimit !== null &&
        (!Number.isInteger(uselimit) || uselimit <= 0)
    ) {
        return res.status(400).json({
            message: "Use limit harus berupa angka bulat lebih dari 0."
        });
    }

    try {
        // Lock editing when the discount has expired or reached its usage limit.
        const currentDiscount = await db.query(`
            SELECT
                d.discountid,
                d.discountcode,
                d.enddate,
                d.uselimit,
                (
                    SELECT COUNT(*)
                    FROM transactions t
                    WHERE UPPER(t.discountcode) = UPPER(d.discountcode)
                ) AS usedcount
            FROM discount d
            WHERE d.discountid = $1
        `, [discountid]);

        if (currentDiscount.rows.length === 0) {
            return res.status(404).json({
                message: "Diskon tidak ditemukan."
            });
        }

        const current = currentDiscount.rows[0];
        const usageLimitReached = current.uselimit !== null &&
            Number(current.usedcount) >= Number(current.uselimit);
        const expired = new Date().toISOString().slice(0, 10) >
            String(current.enddate).slice(0, 10);

        if (expired || usageLimitReached) {
            return res.status(403).json({
                message: expired
                    ? "Diskon sudah expired dan tidak dapat diedit."
                    : "Use limit diskon sudah habis dan tidak dapat diedit."
            });
        }

        const duplicate = await db.query(`
            SELECT discountid
            FROM discount
            WHERE LOWER(discountcode) = LOWER($1)
            AND discountid <> $2
        `, [discountcode, discountid]);

        if (duplicate.rows.length > 0) {
            return res.status(409).json({
                message: "Kode diskon sudah digunakan."
            });
        }

        const result = await db.query(`
            UPDATE discount
            SET discountcode = $1,
                discountname = $2,
                discountamount = $3,
                startdate = $4,
                enddate = $5,
                uselimit = $6
            WHERE discountid = $7
            RETURNING *
        `, [
            discountcode,
            discountname,
            discountamount,
            startdate,
            enddate,
            uselimit,
            discountid
        ]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Diskon tidak ditemukan."
            });
        }

        res.json({
            message: "Diskon berhasil diperbarui!",
            discount: result.rows[0]
        });

    } catch (error) {
        console.error(error);

        if (error.code === "23514") {
            return res.status(400).json({
                message: "Data diskon tidak memenuhi aturan database."
            });
        }

        res.status(500).json({
            message: "Gagal memperbarui diskon."
        });
    }
});

// DELETE DISCOUNT
app.delete("/api/discounts/:discountid", async (req, res) => {
    const discountid = req.params.discountid;

    try {
        const result = await db.query(
            `DELETE FROM discount
             WHERE discountid = $1
             RETURNING discountid`,
            [discountid]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Diskon tidak ditemukan."
            });
        }

        res.json({
            message: "Diskon berhasil dihapus!"
        });

    } catch (error) {
        console.error(error);

        if (error.code === "23503") {
            return res.status(409).json({
                message: "Diskon tidak dapat dihapus karena sudah digunakan dalam transaksi."
            });
        }

        res.status(500).json({
            message: "Gagal menghapus diskon."
        });
    }
});

// START SERVER
app.listen(PORT, () => {
    console.log(`Server berjalan di http://localhost:${PORT}`);
});