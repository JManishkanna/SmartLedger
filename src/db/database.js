import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DB_PATH = path.resolve(__dirname, '../../data/smartledger.db');

/**
 * Opens or creates a SQLite database connection and ensures all required tables exist.
 * @param {string} [dbPath] - Optional custom database path (e.g. ':memory:' for tests).
 * @returns {DatabaseSync}
 */
export function createDatabase(dbPath = process.env.DB_PATH || DEFAULT_DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      cost_price REAL NOT NULL CHECK (cost_price >= 0),
      selling_price REAL NOT NULL CHECK (selling_price >= 0),
      gst_rate REAL NOT NULL DEFAULT 5 CHECK (gst_rate >= 0),
      stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
      reorder_level INTEGER NOT NULL DEFAULT 10,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT UNIQUE,
      credit_balance REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS sales_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL DEFAULT 'Walk-in Customer',
      subtotal REAL NOT NULL,
      discount REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL,
      total_cost REAL NOT NULL DEFAULT 0,
      payment_mode TEXT NOT NULL DEFAULT 'Cash',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS invoice_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      qty INTEGER NOT NULL CHECK (qty > 0),
      unit_price REAL NOT NULL,
      cost_price REAL NOT NULL,
      gst_rate REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS maintenance_bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      vendor TEXT NOT NULL DEFAULT 'General Vendor',
      amount REAL NOT NULL CHECK (amount >= 0),
      due_date TEXT NOT NULL,
      paid_date TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
      is_recurring INTEGER NOT NULL DEFAULT 0,
      billing_month TEXT NOT NULL,
      notes TEXT DEFAULT '',
      ai_extracted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      role TEXT NOT NULL DEFAULT 'Sales Associate',
      pay_type TEXT NOT NULL DEFAULT 'monthly' CHECK (pay_type IN ('monthly', 'daily')),
      base_pay REAL NOT NULL CHECK (base_pay >= 0),
      overtime_rate REAL NOT NULL DEFAULT 100 CHECK (overtime_rate >= 0),
      allowed_paid_leaves INTEGER NOT NULL DEFAULT 2,
      working_days_per_month INTEGER NOT NULL DEFAULT 26,
      pin_code TEXT NOT NULL DEFAULT '1234',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS attendance_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('present', 'half_day', 'absent', 'paid_leave')),
      check_in TEXT DEFAULT '09:30',
      check_out TEXT DEFAULT '20:30',
      overtime_hours REAL NOT NULL DEFAULT 0 CHECK (overtime_hours >= 0),
      notes TEXT DEFAULT '',
      UNIQUE(employee_id, date)
    );

    CREATE TABLE IF NOT EXISTS salary_advances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      amount REAL NOT NULL CHECK (amount > 0),
      date TEXT NOT NULL,
      note TEXT DEFAULT '',
      is_deducted INTEGER NOT NULL DEFAULT 0,
      payroll_id INTEGER
    );

    CREATE TABLE IF NOT EXISTS payroll_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      month_year TEXT NOT NULL,
      present_days INTEGER NOT NULL DEFAULT 0,
      half_days INTEGER NOT NULL DEFAULT 0,
      absent_days INTEGER NOT NULL DEFAULT 0,
      paid_leaves INTEGER NOT NULL DEFAULT 0,
      effective_days REAL NOT NULL DEFAULT 0,
      overtime_hours REAL NOT NULL DEFAULT 0,
      gross_salary REAL NOT NULL DEFAULT 0,
      overtime_pay REAL NOT NULL DEFAULT 0,
      advances_deducted REAL NOT NULL DEFAULT 0,
      net_salary REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
      paid_date TEXT,
      maintenance_bill_id INTEGER REFERENCES maintenance_bills(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      UNIQUE(employee_id, month_year)
    );

    CREATE TABLE IF NOT EXISTS ai_insights_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      query TEXT NOT NULL,
      response TEXT NOT NULL,
      intent TEXT DEFAULT 'general',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('owner', 'employee')),
      employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
      display_name TEXT NOT NULL,
      role_title TEXT NOT NULL DEFAULT 'Owner',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
  `);

  // Safe migration for existing databases missing created_by columns on sales_invoices
  const invoiceCols = db.prepare('PRAGMA table_info(sales_invoices)').all().map((c) => c.name);
  if (!invoiceCols.includes('created_by_employee_id')) {
    db.exec('ALTER TABLE sales_invoices ADD COLUMN created_by_employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL;');
  }
  if (!invoiceCols.includes('created_by_name')) {
    db.exec("ALTER TABLE sales_invoices ADD COLUMN created_by_name TEXT NOT NULL DEFAULT 'Owner';");
  }

  return db;
}

/**
 * Executes a callback inside an atomic SQLite transaction.
 * @template T
 * @param {DatabaseSync} db
 * @param {() => T} fn
 * @returns {T}
 */
export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
