import { Router } from 'express';
import {
  calculateEmployeePayrollPreview,
  generateMonthlyPayroll,
  markPayrollPaid,
} from '../services/payrollService.js';

export function createEmployeesRouter(db) {
  const router = Router();

  // Employees CRUD
  router.get('/', (req, res) => {
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));
    const employees = db.prepare('SELECT * FROM employees WHERE is_active = 1 ORDER BY id ASC').all();
    const enriched = employees.map((emp) => ({
      ...emp,
      month_preview: calculateEmployeePayrollPreview(db, emp, month),
    }));
    res.json(enriched);
  });

  router.post('/', (req, res) => {
    const {
      name,
      phone = '',
      role = 'Sales Associate',
      pay_type = 'monthly',
      base_pay,
      overtime_rate = 100,
      allowed_paid_leaves = 2,
      working_days_per_month = 26,
      pin_code = '1234',
    } = req.body;

    if (!name || base_pay == null) {
      return res.status(400).json({ error: 'Employee name and base_pay are required.' });
    }

    const info = db
      .prepare(
        `INSERT INTO employees (name, phone, role, pay_type, base_pay, overtime_rate, allowed_paid_leaves, working_days_per_month, pin_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(name).trim(),
        phone,
        role,
        pay_type === 'daily' ? 'daily' : 'monthly',
        Number(base_pay),
        Number(overtime_rate),
        Number(allowed_paid_leaves),
        Number(working_days_per_month),
        String(pin_code)
      );

    res.status(201).json(db.prepare('SELECT * FROM employees WHERE id = ?').get(info.lastInsertRowid));
  });

  // Daily Attendance
  router.get('/attendance', (req, res) => {
    const date = req.query.date ? String(req.query.date) : null;
    const month = req.query.month ? String(req.query.month) : null;

    if (date) {
      const employees = db.prepare('SELECT * FROM employees WHERE is_active = 1 ORDER BY id ASC').all();
      const logs = db.prepare('SELECT * FROM attendance_logs WHERE date = ?').all(date);
      const map = new Map(logs.map((l) => [l.employee_id, l]));
      return res.json(
        employees.map((e) => ({
          employee_id: e.id,
          name: e.name,
          role: e.role,
          pay_type: e.pay_type,
          date,
          log: map.get(e.id) || null,
        }))
      );
    }

    if (month) {
      const rows = db
        .prepare(
          `SELECT a.*, e.name AS employee_name, e.role
           FROM attendance_logs a
           JOIN employees e ON e.id = a.employee_id
           WHERE substr(a.date, 1, 7) = ?
           ORDER BY a.date DESC, e.id ASC`
        )
        .all(month);
      return res.json(rows);
    }

    res.json(db.prepare('SELECT * FROM attendance_logs ORDER BY date DESC LIMIT 100').all());
  });

  router.post('/attendance', (req, res) => {
    const {
      employee_id,
      date = new Date().toISOString().slice(0, 10),
      status = 'present',
      check_in = '09:30',
      check_out = '20:30',
      overtime_hours = 0,
      notes = '',
    } = req.body;

    if (!employee_id) return res.status(400).json({ error: 'employee_id is required.' });

    const validStatuses = ['present', 'half_day', 'absent', 'paid_leave'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${validStatuses.join(', ')}` });
    }

    db.prepare(
      `INSERT INTO attendance_logs (employee_id, date, status, check_in, check_out, overtime_hours, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(employee_id, date) DO UPDATE SET
         status = excluded.status,
         check_in = excluded.check_in,
         check_out = excluded.check_out,
         overtime_hours = excluded.overtime_hours,
         notes = excluded.notes`
    ).run(Number(employee_id), date, status, check_in, check_out, Number(overtime_hours), notes);

    const saved = db
      .prepare('SELECT * FROM attendance_logs WHERE employee_id = ? AND date = ?')
      .get(Number(employee_id), date);
    res.status(201).json(saved);
  });

  // Bulk mark all active employees for a date
  router.post('/attendance/bulk', (req, res) => {
    const { date = new Date().toISOString().slice(0, 10), status = 'present' } = req.body;
    const employees = db.prepare('SELECT id FROM employees WHERE is_active = 1').all();
    const stmt = db.prepare(
      `INSERT INTO attendance_logs (employee_id, date, status, check_in, check_out, overtime_hours)
       VALUES (?, ?, ?, '09:30', '20:30', 0)
       ON CONFLICT(employee_id, date) DO UPDATE SET status = excluded.status`
    );
    for (const e of employees) {
      stmt.run(e.id, date, status);
    }
    res.json({ date, status, updated_count: employees.length });
  });

  // PIN quick check-in at POS counter
  router.post('/attendance/pin-checkin', (req, res) => {
    const { pin_code, date = new Date().toISOString().slice(0, 10) } = req.body;
    const emp = db
      .prepare('SELECT * FROM employees WHERE pin_code = ? AND is_active = 1')
      .get(String(pin_code || ''));
    if (!emp) return res.status(404).json({ error: 'Invalid employee PIN.' });

    const nowTime = new Date().toTimeString().slice(0, 5);
    db.prepare(
      `INSERT INTO attendance_logs (employee_id, date, status, check_in, notes)
       VALUES (?, ?, 'present', ?, 'Counter PIN check-in')
       ON CONFLICT(employee_id, date) DO UPDATE SET
         status = 'present',
         check_out = ?`
    ).run(emp.id, date, nowTime, nowTime);

    res.json({ employee: emp.name, role: emp.role, date, time: nowTime });
  });

  // Salary Advances
  router.get('/advances', (req, res) => {
    const rows = db
      .prepare(
        `SELECT sa.*, e.name AS employee_name, e.role
         FROM salary_advances sa
         JOIN employees e ON e.id = sa.employee_id
         ORDER BY sa.date DESC, sa.id DESC`
      )
      .all();
    res.json(rows);
  });

  router.post('/advances', (req, res) => {
    const { employee_id, amount, date = new Date().toISOString().slice(0, 10), note = '' } = req.body;
    if (!employee_id || !amount || Number(amount) <= 0) {
      return res.status(400).json({ error: 'employee_id and positive amount are required.' });
    }
    const info = db
      .prepare('INSERT INTO salary_advances (employee_id, amount, date, note) VALUES (?, ?, ?, ?)')
      .run(Number(employee_id), Number(amount), date, note);
    res.status(201).json(db.prepare('SELECT * FROM salary_advances WHERE id = ?').get(info.lastInsertRowid));
  });

  // Payroll Generation & Payment
  router.get('/payroll', (req, res) => {
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));
    const records = db
      .prepare(
        `SELECT pr.*, e.name AS employee_name, e.role, e.pay_type, e.base_pay
         FROM payroll_records pr
         JOIN employees e ON e.id = pr.employee_id
         WHERE pr.month_year = ?
         ORDER BY e.id ASC`
      )
      .all(month);

    if (records.length === 0) {
      // Return live preview automatically if not yet generated
      const employees = db.prepare('SELECT * FROM employees WHERE is_active = 1 ORDER BY id ASC').all();
      return res.json(employees.map((e) => ({ ...calculateEmployeePayrollPreview(db, e, month), status: 'preview' })));
    }
    res.json(records);
  });

  router.post('/payroll/generate', (req, res) => {
    const month = String(req.body?.month || new Date().toISOString().slice(0, 7));
    const records = generateMonthlyPayroll(db, month);
    res.json({ month_year: month, records });
  });

  router.post('/payroll/:id/pay', (req, res) => {
    try {
      const updated = markPayrollPaid(db, Number(req.params.id), req.body?.paid_date);
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  return router;
}
