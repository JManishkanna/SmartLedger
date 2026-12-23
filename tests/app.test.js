import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import { createDatabase } from '../src/db/database.js';
import { seedDatabase } from '../src/db/seed.js';
import { createApp } from '../src/server.js';
import {
  calculateEmployeePayrollPreview,
  generateMonthlyPayroll,
  markPayrollPaid,
} from '../src/services/payrollService.js';
import { getMonthlyFinancialSummary } from '../src/services/financeService.js';
import {
  answerShopQuestion,
  detectAnomaliesAndInsights,
  forecastNextMonth,
  parseReceiptWithAI,
} from '../src/services/aiService.js';

test('Attendance-based payroll calculates monthly, daily, overtime, advances, and syncs to maintenance', () => {
  const db = createDatabase(':memory:');

  // Create 1 monthly employee (26000 / 26 = 1000/day, OT 150/hr) and 1 daily employee (500/day)
  const e1 = Number(
    db
      .prepare(
        `INSERT INTO employees (name, role, pay_type, base_pay, overtime_rate, allowed_paid_leaves, working_days_per_month)
         VALUES ('Anil', 'Cashier', 'monthly', 26000, 150, 2, 26)`
      )
      .run().lastInsertRowid
  );
  const e2 = Number(
    db
      .prepare(
        `INSERT INTO employees (name, role, pay_type, base_pay, overtime_rate, allowed_paid_leaves, working_days_per_month)
         VALUES ('Bala', 'Helper', 'daily', 500, 80, 1, 26)`
      )
      .run().lastInsertRowid
  );

  // Anil: 2 present (2000) + 1 half_day (500) + 1 paid_leave (1000) + 2h OT (300) = 3800 gross+OT
  db.prepare(`INSERT INTO attendance_logs (employee_id, date, status, overtime_hours) VALUES (?, '2026-12-01', 'present', 2)`).run(e1);
  db.prepare(`INSERT INTO attendance_logs (employee_id, date, status, overtime_hours) VALUES (?, '2026-12-02', 'present', 0)`).run(e1);
  db.prepare(`INSERT INTO attendance_logs (employee_id, date, status, overtime_hours) VALUES (?, '2026-12-03', 'half_day', 0)`).run(e1);
  db.prepare(`INSERT INTO attendance_logs (employee_id, date, status, overtime_hours) VALUES (?, '2026-12-04', 'paid_leave', 0)`).run(e1);
  db.prepare(`INSERT INTO salary_advances (employee_id, amount, date, note) VALUES (?, 800, '2026-12-02', 'Advance')`).run(e1);

  // Bala: 3 present (1500) + 1 absent (0)
  db.prepare(`INSERT INTO attendance_logs (employee_id, date, status, overtime_hours) VALUES (?, '2026-12-01', 'present', 0)`).run(e2);
  db.prepare(`INSERT INTO attendance_logs (employee_id, date, status, overtime_hours) VALUES (?, '2026-12-02', 'present', 0)`).run(e2);
  db.prepare(`INSERT INTO attendance_logs (employee_id, date, status, overtime_hours) VALUES (?, '2026-12-03', 'present', 0)`).run(e2);
  db.prepare(`INSERT INTO attendance_logs (employee_id, date, status, overtime_hours) VALUES (?, '2026-12-04', 'absent', 0)`).run(e2);

  const emp1 = db.prepare('SELECT * FROM employees WHERE id = ?').get(e1);
  const preview1 = calculateEmployeePayrollPreview(db, emp1, '2026-12');
  assert.equal(preview1.effective_days, 3.5);
  assert.equal(preview1.gross_salary, 3500);
  assert.equal(preview1.overtime_pay, 300);
  assert.equal(preview1.advances_deducted, 800);
  assert.equal(preview1.net_salary, 3000);

  const generated = generateMonthlyPayroll(db, '2026-12');
  assert.equal(generated.length, 2);

  const paidAnil = markPayrollPaid(db, generated[0].id, '2026-12-30');
  assert.equal(paidAnil.status, 'paid');
  assert.ok(paidAnil.maintenance_bill_id > 0);

  // Verify advance marked deducted and maintenance bill created under Staff Payroll
  const advRow = db.prepare('SELECT is_deducted FROM salary_advances WHERE employee_id = ?').get(e1);
  assert.equal(advRow.is_deducted, 1);

  const summary = getMonthlyFinancialSummary(db, '2026-12');
  assert.equal(summary.paid_payroll, 3000);
  assert.equal(summary.pending_payroll, 1500);

  db.close();
});

test('AI receipt parser, OLS forecasting, anomaly detection, and Q&A work end-to-end', async () => {
  const db = createDatabase(':memory:');
  seedDatabase(db, true);

  const currentMonth = new Date().toISOString().slice(0, 7);

  // Receipt parser test
  const parsed = await parseReceiptWithAI({
    text: 'BESCOM Electricity Board\nDate: 2026-12-10\nUnits: 420 kWh\nTotal Payable Amount: ₹3,650.50',
  });
  assert.equal(parsed.extracted.category, 'Electricity');
  assert.equal(parsed.extracted.amount, 3650.5);
  assert.equal(parsed.extracted.due_date, '2026-12-10');

  // Forecast & anomaly detection
  const forecast = forecastNextMonth(db);
  assert.ok(forecast.predicted_revenue > 0);

  const alerts = detectAnomaliesAndInsights(db, currentMonth);
  assert.ok(alerts.some((a) => a.type === 'expense_spike'));
  assert.ok(alerts.some((a) => a.type === 'low_stock'));

  // Natural language Q&A
  const qaProfit = await answerShopQuestion(db, 'What is my net profit this month?', currentMonth);
  assert.equal(qaProfit.intent, 'income_pnl');
  assert.ok(qaProfit.answer.includes('Net Profit'));

  const qaStaff = await answerShopQuestion(db, 'Show Ramesh attendance and salary', currentMonth);
  assert.equal(qaStaff.intent, 'payroll_attendance');
  assert.ok(qaStaff.answer.includes('Ramesh Kumar'));

  db.close();
});

function invokeApp(app, { method = 'GET', url, body = null, token = '' }) {
  return new Promise((resolve, reject) => {
    const socket = new PassThrough();
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = {};
    if (token) {
      req.headers.authorization = `Bearer ${token}`;
    }

    let payload = '';
    if (body !== null) {
      payload = JSON.stringify(body);
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(Buffer.byteLength(payload));
    }

    const res = new http.ServerResponse(req);
    const chunks = [];
    res.assignSocket(socket);
    res.write = (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const raw = Buffer.concat(chunks).toString('utf8');
      const bodyIndex = raw.indexOf('\r\n\r\n');
      const text = bodyIndex >= 0 ? raw.slice(bodyIndex + 4) : raw;
      try {
        resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null });
      } catch {
        resolve({ status: res.statusCode, body: text });
      }
    };

    app(req, res, (err) => {
      if (err) reject(err);
    });

    process.nextTick(() => {
      if (payload) req.push(payload);
      req.push(null);
    });
  });
}

test('Express API routes enforce Owner vs Employee billing-only permissions', async () => {
  const db = createDatabase(':memory:');
  const { app } = createApp({ db, autoSeed: true });

  try {
    // Unauthenticated request rejected
    const unauthRes = await invokeApp(app, { url: '/api/billing/products' });
    assert.equal(unauthRes.status, 401);

    // Owner login
    const ownerLogin = await invokeApp(app, {
      method: 'POST',
      url: '/api/auth/login',
      body: { mode: 'owner', pin: '0000' },
    });
    assert.equal(ownerLogin.status, 200);
    const ownerToken = ownerLogin.body.token;
    assert.equal(ownerLogin.body.user.role, 'owner');

    const prodRes = await invokeApp(app, { url: '/api/billing/products', token: ownerToken });
    assert.equal(prodRes.status, 200);
    const products = prodRes.body;
    assert.ok(products.length >= 10);
    assert.ok('cost_price' in products[0]);

    const firstProd = products[0];
    const invRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/billing/invoices',
      token: ownerToken,
      body: {
        payment_mode: 'UPI',
        items: [{ product_id: firstProd.id, qty: 2 }],
      },
    });
    assert.equal(invRes.status, 201);
    assert.ok(invRes.body.bill_number.startsWith('INV-'));

    // Check stock deducted
    const afterProds = await invokeApp(app, { url: '/api/billing/products', token: ownerToken });
    const updatedProd = afterProds.body.find((p) => p.id === firstProd.id);
    assert.equal(updatedProd.stock_qty, firstProd.stock_qty - 2);

    // Check AI endpoint works for owner
    const aiRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/ai/ask',
      token: ownerToken,
      body: { question: 'How much staff salary do I owe?' },
    });
    assert.equal(aiRes.status, 200);
    assert.ok(aiRes.body.answer.length > 10);

    // Employee login with PIN 1111 (Ramesh Kumar)
    const empLogin = await invokeApp(app, {
      method: 'POST',
      url: '/api/auth/login',
      body: { mode: 'employee', pin: '1111' },
    });
    assert.equal(empLogin.status, 200);
    assert.equal(empLogin.body.user.role, 'employee');
    assert.equal(empLogin.body.user.display_name, 'Ramesh Kumar');
    const empToken = empLogin.body.token;

    // Employee can view catalog (without cost_price), create bills, and read bill history (without total_cost)
    const empProds = await invokeApp(app, { url: '/api/billing/products', token: empToken });
    assert.equal(empProds.status, 200);
    assert.equal('cost_price' in empProds.body[0], false);

    const empBill = await invokeApp(app, {
      method: 'POST',
      url: '/api/billing/invoices',
      token: empToken,
      body: {
        payment_mode: 'Cash',
        items: [{ product_id: firstProd.id, qty: 1 }],
      },
    });
    assert.equal(empBill.status, 201);
    assert.equal(empBill.body.created_by_name, 'Ramesh Kumar');
    assert.equal('total_cost' in empBill.body, false);

    const empHistory = await invokeApp(app, { url: '/api/billing/invoices?mine=1', token: empToken });
    assert.equal(empHistory.status, 200);
    assert.equal(empHistory.body.length, 1);
    assert.equal(empHistory.body[0].bill_number, empBill.body.bill_number);

    // Employee is blocked from Owner-only endpoints
    const blockedMaint = await invokeApp(app, { url: '/api/finance/summary', token: empToken });
    assert.equal(blockedMaint.status, 403);

    const blockedPayroll = await invokeApp(app, { url: '/api/employees', token: empToken });
    assert.equal(blockedPayroll.status, 403);

    const blockedAi = await invokeApp(app, {
      method: 'POST',
      url: '/api/ai/ask',
      token: empToken,
      body: { question: 'Profit?' },
    });
    assert.equal(blockedAi.status, 403);

    const blockedAddProd = await invokeApp(app, {
      method: 'POST',
      url: '/api/billing/products',
      token: empToken,
      body: { sku: 'X', name: 'Test', cost_price: 10, selling_price: 20 },
    });
    assert.equal(blockedAddProd.status, 403);
  } finally {
    db.close();
  }
});
