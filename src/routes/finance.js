import { Router } from 'express';
import { getMonthlyFinancialSummary, getMonthlyTrend } from '../services/financeService.js';

export function createFinanceRouter(db) {
  const router = Router();

  router.get('/summary', (req, res) => {
    const month = req.query.month || new Date().toISOString().slice(0, 7);
    const summary = getMonthlyFinancialSummary(db, String(month));
    const trend = getMonthlyTrend(db, 6);
    res.json({ current: summary, trend });
  });

  router.get('/maintenance', (req, res) => {
    const month = req.query.month ? String(req.query.month) : null;
    const rows = month
      ? db.prepare('SELECT * FROM maintenance_bills WHERE billing_month = ? ORDER BY due_date ASC, id DESC').all(month)
      : db.prepare('SELECT * FROM maintenance_bills ORDER BY billing_month DESC, due_date ASC, id DESC').all();
    res.json(rows);
  });

  router.post('/maintenance', (req, res) => {
    const {
      title,
      category = 'Other',
      vendor = 'General Vendor',
      amount,
      due_date = new Date().toISOString().slice(0, 10),
      status = 'pending',
      is_recurring = false,
      billing_month,
      notes = '',
      ai_extracted = false,
    } = req.body;

    if (!title || amount == null) {
      return res.status(400).json({ error: 'title and amount are required.' });
    }

    const month = billing_month || String(due_date).slice(0, 7);
    const paidDate = status === 'paid' ? new Date().toISOString().slice(0, 10) : null;

    const info = db
      .prepare(
        `INSERT INTO maintenance_bills (title, category, vendor, amount, due_date, paid_date, status, is_recurring, billing_month, notes, ai_extracted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(title).trim(),
        category,
        vendor,
        Number(amount),
        due_date,
        paidDate,
        status === 'paid' ? 'paid' : 'pending',
        is_recurring ? 1 : 0,
        month,
        notes,
        ai_extracted ? 1 : 0
      );

    res.status(201).json(db.prepare('SELECT * FROM maintenance_bills WHERE id = ?').get(info.lastInsertRowid));
  });

  router.patch('/maintenance/:id/pay', (req, res) => {
    const id = Number(req.params.id);
    const bill = db.prepare('SELECT * FROM maintenance_bills WHERE id = ?').get(id);
    if (!bill) return res.status(404).json({ error: 'Maintenance bill not found' });

    const paidDate = req.body?.paid_date || new Date().toISOString().slice(0, 10);
    db.prepare("UPDATE maintenance_bills SET status = 'paid', paid_date = ? WHERE id = ?").run(paidDate, id);
    res.json(db.prepare('SELECT * FROM maintenance_bills WHERE id = ?').get(id));
  });

  router.delete('/maintenance/:id', (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare('DELETE FROM maintenance_bills WHERE id = ?').run(id);
    if (info.changes === 0) return res.status(404).json({ error: 'Maintenance bill not found' });
    res.json({ deleted: true, id });
  });

  // Clone recurring maintenance bills from previous month into target month if not yet present
  router.post('/maintenance/clone-recurring', (req, res) => {
    const targetMonth = String(req.body?.target_month || new Date().toISOString().slice(0, 7));
    const [y, m] = targetMonth.split('-').map(Number);
    const prevDate = new Date(y, m - 2, 1);
    const prevMonth = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;

    const recurring = db
      .prepare("SELECT * FROM maintenance_bills WHERE billing_month = ? AND is_recurring = 1 AND category != 'Staff Payroll'")
      .all(prevMonth);

    const inserted = [];
    for (const bill of recurring) {
      const exists = db
        .prepare('SELECT id FROM maintenance_bills WHERE billing_month = ? AND title = ?')
        .get(targetMonth, bill.title);
      if (!exists) {
        const dayPart = bill.due_date?.slice(8, 10) || '05';
        const info = db
          .prepare(
            `INSERT INTO maintenance_bills (title, category, vendor, amount, due_date, status, is_recurring, billing_month, notes)
             VALUES (?, ?, ?, ?, ?, 'pending', 1, ?, ?)`
          )
          .run(bill.title, bill.category, bill.vendor, bill.amount, `${targetMonth}-${dayPart}`, targetMonth, bill.notes);
        inserted.push(db.prepare('SELECT * FROM maintenance_bills WHERE id = ?').get(info.lastInsertRowid));
      }
    }
    res.json({ target_month: targetMonth, created_count: inserted.length, bills: inserted });
  });

  return router;
}
