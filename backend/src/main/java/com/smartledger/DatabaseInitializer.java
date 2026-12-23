package com.smartledger;

import jakarta.annotation.PostConstruct;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
public class DatabaseInitializer {
    private final JdbcTemplate jdbc;

    public DatabaseInitializer(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @PostConstruct
    public void initialize() {
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    full_name TEXT NOT NULL,
                    email TEXT UNIQUE NOT NULL,
                    role TEXT NOT NULL DEFAULT 'OWNER',
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS customers (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    phone TEXT UNIQUE NOT NULL,
                    credit_balance REAL NOT NULL DEFAULT 0,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS products (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    sku TEXT UNIQUE NOT NULL,
                    name TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT 'General',
                    cost_price REAL NOT NULL,
                    selling_price REAL NOT NULL,
                    gst_rate REAL NOT NULL DEFAULT 5,
                    stock_qty INTEGER NOT NULL DEFAULT 0,
                    reorder_level INTEGER NOT NULL DEFAULT 10,
                    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS sales_invoices (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    invoice_number TEXT UNIQUE NOT NULL,
                    customer_id INTEGER,
                    created_by INTEGER,
                    subtotal REAL NOT NULL,
                    tax_amount REAL NOT NULL DEFAULT 0,
                    discount_amount REAL NOT NULL DEFAULT 0,
                    total_amount REAL NOT NULL,
                    total_cogs REAL NOT NULL DEFAULT 0,
                    payment_mode TEXT NOT NULL DEFAULT 'UPI',
                    status TEXT NOT NULL DEFAULT 'PAID',
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS invoice_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    invoice_id INTEGER NOT NULL,
                    product_id INTEGER NOT NULL,
                    product_name_snapshot TEXT NOT NULL,
                    quantity INTEGER NOT NULL,
                    unit_price REAL NOT NULL,
                    unit_cost REAL NOT NULL,
                    gst_rate REAL NOT NULL,
                    line_total REAL NOT NULL
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS maintenance_categories (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT UNIQUE NOT NULL,
                    is_fixed_monthly INTEGER NOT NULL DEFAULT 0,
                    description TEXT NOT NULL DEFAULT ''
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS maintenance_bills (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    category_id INTEGER NOT NULL,
                    title TEXT NOT NULL,
                    vendor_name TEXT NOT NULL DEFAULT '',
                    amount REAL NOT NULL,
                    tax_amount REAL NOT NULL DEFAULT 0,
                    billing_month TEXT NOT NULL,
                    due_date TEXT NOT NULL,
                    paid_date TEXT,
                    status TEXT NOT NULL DEFAULT 'PENDING',
                    is_recurring INTEGER NOT NULL DEFAULT 1,
                    receipt_source TEXT NOT NULL DEFAULT 'MANUAL',
                    ai_extracted_payload TEXT,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS ai_insights_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER,
                    insight_type TEXT NOT NULL,
                    query_text TEXT NOT NULL,
                    response_summary TEXT NOT NULL,
                    created_at TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """);

        Integer userCount = jdbc.queryForObject("SELECT COUNT(*) FROM users", Integer.class);
        if (userCount == null || userCount == 0) {
            jdbc.update("INSERT INTO users (full_name, email, role) VALUES (?, ?, ?)",
                    "Aarav Sharma", "owner@smartledger.local", "OWNER");
            seedProductsAndCategories();
        }
    }

    private void seedProductsAndCategories() {
        String[][] categories = {
                {"Rent", "1", "Monthly shop lease"},
                {"Electricity", "1", "Commercial power & AC"},
                {"Internet & Phone", "1", "Fiber broadband & POS SIM"},
                {"Staff Salaries", "1", "Cashier & helper wages"},
                {"Repairs & Maintenance", "0", "AC, POS, shelf upkeep"},
                {"Inventory Restock", "0", "Wholesale supplier purchases"},
                {"Miscellaneous", "0", "Packaging & cleaning supplies"}
        };
        for (String[] category : categories) {
            jdbc.update("INSERT OR IGNORE INTO maintenance_categories (name, is_fixed_monthly, description) VALUES (?, ?, ?)",
                    category[0], Integer.parseInt(category[1]), category[2]);
        }
        Object[][] products = {
                {"SKU-101", "Organic Basmati Rice (5kg)", "Groceries", 420.0, 540.0, 5.0, 42, 12},
                {"SKU-102", "Cold Pressed Groundnut Oil (1L)", "Groceries", 210.0, 275.0, 5.0, 28, 10},
                {"SKU-103", "Arabica Filter Coffee (250g)", "Beverages", 165.0, 240.0, 12.0, 19, 8},
                {"SKU-104", "Whole Wheat Flour (10kg)", "Groceries", 340.0, 430.0, 0.0, 35, 10},
                {"SKU-105", "Stainless Steel Water Bottle", "Home", 260.0, 399.0, 18.0, 7, 10},
                {"SKU-106", "Artisanal Honey Jar (500g)", "Groceries", 230.0, 330.0, 5.0, 15, 6}
        };
        for (Object[] product : products) {
            jdbc.update("""
                    INSERT OR IGNORE INTO products
                    (sku, name, category, cost_price, selling_price, gst_rate, stock_qty, reorder_level)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """, product);
        }
    }
}
