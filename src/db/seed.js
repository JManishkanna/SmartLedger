import { fileURLToPath } from 'node:url';
import { createDatabase, withTransaction } from './database.js';
import { generateMonthlyPayroll, markPayrollPaid } from '../services/payrollService.js';

function monthOffset(offset) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Seeds realistic initial shop data if the database is empty.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {boolean} [force=false]
 */
export function seedDatabase(db, force = false) {
  const existing = db.prepare('SELECT COUNT(*) AS cnt FROM products').get();
  if (!force && existing.cnt > 0) {
    return { seeded: false, message: 'Database already contains data.' };
  }

  const m0 = monthOffset(0); // current month
  const m1 = monthOffset(-1); // last month
  const m2 = monthOffset(-2); // 2 months ago

  withTransaction(db, () => {
    if (force) {
      db.exec(`
        DELETE FROM ai_insights_log;
        DELETE FROM payroll_records;
        DELETE FROM salary_advances;
        DELETE FROM attendance_logs;
        DELETE FROM employees;
        DELETE FROM maintenance_bills;
        DELETE FROM invoice_items;
        DELETE FROM sales_invoices;
        DELETE FROM customers;
        DELETE FROM products;
      `);
    }

    // 1. Products
    const products = [
      ['SKU-101', 'Basmati Rice (5 kg)', 'Groceries', 410, 520, 5, 38, 10],
      ['SKU-102', 'Refined Sunflower Oil (1 L)', 'Groceries', 118, 148, 5, 45, 12],
      ['SKU-103', 'Filter Coffee Powder (500 g)', 'Beverages', 195, 260, 12, 8, 10],
      ['SKU-104', 'Organic Honey (500 g)', 'Groceries', 210, 295, 5, 19, 8],
      ['SKU-105', 'LED Bulb 12W Pack (2 pcs)', 'Electrical', 140, 220, 18, 24, 8],
      ['SKU-106', 'Detergent Liquid (2 L)', 'Household', 225, 310, 18, 6, 10],
      ['SKU-107', 'Green Tea Box (25 bags)', 'Beverages', 95, 145, 12, 30, 10],
      ['SKU-108', 'Atta Whole Wheat (10 kg)', 'Groceries', 340, 430, 5, 22, 8],
      ['SKU-109', 'Stainless Steel Flask (1 L)', 'Homeware', 460, 690, 18, 14, 5],
      ['SKU-110', 'Almonds California (500 g)', 'Dry Fruits', 360, 490, 12, 7, 10],
    ];

    const insertProd = db.prepare(
      `INSERT INTO products (sku, name, category, cost_price, selling_price, gst_rate, stock_qty, reorder_level)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const productIds = products.map((p) => Number(insertProd.run(...p).lastInsertRowid));

    // 2. Customers
    const insertCust = db.prepare('INSERT INTO customers (name, phone, credit_balance) VALUES (?, ?, ?)');
    const cust1 = Number(insertCust.run('Karthik Traders', '9876543210', 0).lastInsertRowid);
    const cust2 = Number(insertCust.run('Meena Nair', '9845011223', 450).lastInsertRowid);
    const cust3 = Number(insertCust.run('Arjun Verma', '9900112233', 0).lastInsertRowid);

    // 3. Historical + Current Month Sales Invoices
    const insertInv = db.prepare(
      `INSERT INTO sales_invoices (bill_number, customer_id, customer_name, subtotal, discount, tax_amount, total_amount, total_cost, payment_mode, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertItem = db.prepare(
      `INSERT INTO invoice_items (invoice_id, product_id, product_name, qty, unit_price, cost_price, gst_rate, tax_amount, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const sampleBills = [
      { bill: 'INV-1001', custId: cust1, custName: 'Karthik Traders', date: `${m2}-08 18:15:00`, mode: 'UPI', items: [[0, 18], [1, 25], [7, 15]] },
      { bill: 'INV-1002', custId: cust2, custName: 'Meena Nair', date: `${m2}-19 19:20:00`, mode: 'Cash', items: [[2, 16], [4, 20], [8, 12]] },
      { bill: 'INV-1003', custId: cust3, custName: 'Arjun Verma', date: `${m2}-26 17:45:00`, mode: 'Card', items: [[5, 18], [9, 14], [3, 15]] },

      { bill: 'INV-1004', custId: cust1, custName: 'Karthik Traders', date: `${m1}-06 18:40:00`, mode: 'UPI', items: [[0, 22], [1, 30], [7, 18]] },
      { bill: 'INV-1005', custId: cust2, custName: 'Meena Nair', date: `${m1}-15 19:10:00`, mode: 'Cash', items: [[2, 20], [5, 20], [8, 14]] },
      { bill: 'INV-1006', custId: null, custName: 'Walk-in Customer', date: `${m1}-24 18:05:00`, mode: 'UPI', items: [[9, 18], [3, 18], [6, 25]] },

      { bill: 'INV-1007', custId: cust1, custName: 'Karthik Traders', date: `${m0}-03 18:20:00`, mode: 'UPI', items: [[0, 20], [1, 28], [7, 20]] },
      { bill: 'INV-1008', custId: cust3, custName: 'Arjun Verma', date: `${m0}-07 19:05:00`, mode: 'Card', items: [[8, 16], [4, 24], [9, 16]] },
      { bill: 'INV-1009', custId: null, custName: 'Walk-in Customer', date: `${m0}-10 18:50:00`, mode: 'Cash', items: [[2, 18], [5, 16], [6, 22], [3, 12]] },
    ];

    for (const b of sampleBills) {
      let subtotal = 0;
      let taxTotal = 0;
      let costTotal = 0;
      const computedItems = [];

      for (const [pIdx, qty] of b.items) {
        const p = products[pIdx];
        const lineSub = p[4] * qty;
        const lineTax = +(lineSub * (p[5] / 100)).toFixed(2);
        const lineCost = p[3] * qty;
        subtotal += lineSub;
        taxTotal += lineTax;
        costTotal += lineCost;
        computedItems.push({
          productId: productIds[pIdx],
          name: p[1],
          qty,
          unitPrice: p[4],
          costPrice: p[3],
          gstRate: p[5],
          taxAmount: lineTax,
          lineTotal: +(lineSub + lineTax).toFixed(2),
        });
      }

      const totalAmount = +(subtotal + taxTotal).toFixed(2);
      const invId = Number(
        insertInv.run(b.bill, b.custId, b.custName, subtotal, 0, taxTotal, totalAmount, costTotal, b.mode, b.date).lastInsertRowid
      );

      for (const it of computedItems) {
        insertItem.run(invId, it.productId, it.name, it.qty, it.unitPrice, it.costPrice, it.gstRate, it.taxAmount, it.lineTotal);
      }
    }

    // 4. Maintenance & Utility Bills across 3 months (with a realistic Electricity spike in m0 for AI anomaly detection!)
    const insertBill = db.prepare(
      `INSERT INTO maintenance_bills (title, category, vendor, amount, due_date, paid_date, status, is_recurring, billing_month, notes, ai_extracted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const maintSeed = [
      // m2
      ['Shop Rent', 'Rent', 'Lakshmi Complex', 12000, `${m2}-05`, `${m2}-04`, 'paid', 1, m2, 'Monthly shop lease', 0],
      ['Electricity Bill', 'Electricity', 'BESCOM Power', 2300, `${m2}-12`, `${m2}-10`, 'paid', 1, m2, 'Shop lighting & fridge', 0],
      ['Fiber Internet & POS Wi-Fi', 'Internet', 'ACT Fibernet', 899, `${m2}-10`, `${m2}-09`, 'paid', 1, m2, 'Unlimited shop plan', 0],
      // m1
      ['Shop Rent', 'Rent', 'Lakshmi Complex', 12000, `${m1}-05`, `${m1}-05`, 'paid', 1, m1, 'Monthly shop lease', 0],
      ['Electricity Bill', 'Electricity', 'BESCOM Power', 2450, `${m1}-12`, `${m1}-11`, 'paid', 1, m1, 'Shop lighting & AC', 0],
      ['Fiber Internet & POS Wi-Fi', 'Internet', 'ACT Fibernet', 899, `${m1}-10`, `${m1}-10`, 'paid', 1, m1, 'Unlimited shop plan', 0],
      ['Shutter Welding Repair', 'Repairs', 'Raju Fabrication', 1100, `${m1}-18`, `${m1}-18`, 'paid', 0, m1, 'Front shutter grease & hinge', 0],
      // m0 (current month)
      ['Shop Rent', 'Rent', 'Lakshmi Complex', 12000, `${m0}-05`, `${m0}-05`, 'paid', 1, m0, 'Monthly shop lease', 0],
      ['Electricity Bill', 'Electricity', 'BESCOM Power', 3450, `${m0}-14`, null, 'pending', 1, m0, 'Higher AC usage spike', 1],
      ['Fiber Internet & POS Wi-Fi', 'Internet', 'ACT Fibernet', 899, `${m0}-12`, `${m0}-11`, 'paid', 1, m0, 'Unlimited shop plan', 0],
      ['Thermal Billing Rolls & Bags', 'Supplies', 'Metro Packaging', 750, `${m0}-15`, null, 'pending', 0, m0, 'POS paper rolls & carry bags', 0],
    ];

    for (const mb of maintSeed) {
      insertBill.run(...mb);
    }

    // 5. Employees
    const insertEmp = db.prepare(
      `INSERT INTO employees (name, phone, role, pay_type, base_pay, overtime_rate, allowed_paid_leaves, working_days_per_month, pin_code)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const emp1 = Number(insertEmp.run('Ramesh Kumar', '9811122233', 'Senior Cashier', 'monthly', 15000, 100, 2, 26, '1111').lastInsertRowid);
    const emp2 = Number(insertEmp.run('Priya Sharma', '9822233344', 'Sales & Billing', 'monthly', 12500, 85, 2, 26, '2222').lastInsertRowid);
    const emp3 = Number(insertEmp.run('Suresh Babu', '9833344455', 'Delivery & Helper', 'daily', 500, 70, 1, 26, '3333').lastInsertRowid);

    // 6. Attendance Logs for m1 (last month) and m0 (current month up to day 12)
    const insertAtt = db.prepare(
      `INSERT INTO attendance_logs (employee_id, date, status, check_in, check_out, overtime_hours, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    // Seed m1 (26 working days)
    for (let day = 1; day <= 26; day++) {
      const ds = `${m1}-${String(day).padStart(2, '0')}`;
      insertAtt.run(emp1, ds, day === 14 ? 'paid_leave' : 'present', '09:15', '20:30', day % 5 === 0 ? 2 : 0, '');
      insertAtt.run(emp2, ds, day === 9 ? 'half_day' : day === 21 ? 'absent' : 'present', '09:30', '20:30', day % 7 === 0 ? 1.5 : 0, '');
      insertAtt.run(emp3, ds, day % 10 === 0 ? 'absent' : 'present', '09:00', '20:00', day % 6 === 0 ? 1 : 0, '');
    }

    // Seed m0 (current month days 1..12)
    for (let day = 1; day <= 12; day++) {
      const ds = `${m0}-${String(day).padStart(2, '0')}`;
      insertAtt.run(emp1, ds, 'present', '09:15', '21:15', day % 2 === 0 ? 1.5 : 0, 'Evening rush coverage');
      insertAtt.run(emp2, ds, day === 5 ? 'half_day' : 'present', '09:30', '20:30', day === 6 ? 2 : 0, '');
      insertAtt.run(emp3, ds, day === 4 ? 'absent' : 'present', '09:00', '20:00', day === 8 ? 2 : 0, '');
    }

    // 7. Salary Advances
    const insertAdv = db.prepare(
      `INSERT INTO salary_advances (employee_id, amount, date, note, is_deducted)
       VALUES (?, ?, ?, ?, 0)`
    );
    insertAdv.run(emp1, 1500, `${m1}-15`, 'Family medical advance');
    insertAdv.run(emp2, 2000, `${m0}-06`, 'Festival advance');
    insertAdv.run(emp3, 1000, `${m0}-08`, 'Bike fuel & personal advance');
  });

  // Generate & settle last month's payroll so historical P&L & paid payroll records exist!
  const m1Payroll = generateMonthlyPayroll(db, m1);
  for (const pr of m1Payroll) {
    markPayrollPaid(db, pr.id, `${m1}-28`);
  }

  // Generate current month's pending payroll preview
  generateMonthlyPayroll(db, m0);

  return { seeded: true, message: 'Sample shop, billing, maintenance, and employee payroll data seeded.' };
}

// Allow running directly via `npm run seed`
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const db = createDatabase();
  const force = process.argv.includes('--force');
  const res = seedDatabase(db, force);
  console.log(res.message);
  db.close();
}
