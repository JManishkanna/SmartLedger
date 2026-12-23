import { withTransaction } from '../db/database.js';

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * Computes live attendance & salary preview for an employee in a given YYYY-MM month.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} employee
 * @param {string} monthYear - Format YYYY-MM
 */
export function calculateEmployeePayrollPreview(db, employee, monthYear) {
  const logs = db
    .prepare(
      `SELECT status, overtime_hours
       FROM attendance_logs
       WHERE employee_id = ? AND substr(date, 1, 7) = ?`
    )
    .all(employee.id, monthYear);

  let presentDays = 0;
  let halfDays = 0;
  let absentDays = 0;
  let paidLeaves = 0;
  let overtimeHours = 0;

  for (const log of logs) {
    if (log.status === 'present') presentDays += 1;
    else if (log.status === 'half_day') halfDays += 1;
    else if (log.status === 'absent') absentDays += 1;
    else if (log.status === 'paid_leave') paidLeaves += 1;
    overtimeHours += Number(log.overtime_hours || 0);
  }

  const eligiblePaidLeaves = Math.min(paidLeaves, Number(employee.allowed_paid_leaves ?? 2));
  const effectiveDays = round2(presentDays + 0.5 * halfDays + eligiblePaidLeaves);
  const workingDays = Number(employee.working_days_per_month || 26);

  const grossSalary =
    employee.pay_type === 'monthly'
      ? round2((Number(employee.base_pay) / workingDays) * effectiveDays)
      : round2(Number(employee.base_pay) * effectiveDays);

  const overtimePay = round2(overtimeHours * Number(employee.overtime_rate || 0));

  const pendingAdvanceRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM salary_advances
       WHERE employee_id = ? AND is_deducted = 0 AND substr(date, 1, 7) <= ?`
    )
    .get(employee.id, monthYear);

  const advancesDeducted = round2(pendingAdvanceRow?.total || 0);
  const netSalary = round2(Math.max(0, grossSalary + overtimePay - advancesDeducted));

  return {
    employee_id: employee.id,
    employee_name: employee.name,
    role: employee.role,
    pay_type: employee.pay_type,
    base_pay: employee.base_pay,
    month_year: monthYear,
    present_days: presentDays,
    half_days: halfDays,
    absent_days: absentDays,
    paid_leaves: paidLeaves,
    eligible_paid_leaves: eligiblePaidLeaves,
    effective_days: effectiveDays,
    overtime_hours: round2(overtimeHours),
    gross_salary: grossSalary,
    overtime_pay: overtimePay,
    advances_deducted: advancesDeducted,
    net_salary: netSalary,
  };
}

/**
 * Generates or refreshes pending payroll records for all active employees in a month.
 * Paid records are preserved untouched.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} monthYear
 */
export function generateMonthlyPayroll(db, monthYear) {
  const employees = db
    .prepare('SELECT * FROM employees WHERE is_active = 1 ORDER BY id ASC')
    .all();

  return withTransaction(db, () => {
    const results = [];
    for (const emp of employees) {
      const existing = db
        .prepare('SELECT * FROM payroll_records WHERE employee_id = ? AND month_year = ?')
        .get(emp.id, monthYear);

      if (existing && existing.status === 'paid') {
        results.push({ ...existing, employee_name: emp.name, role: emp.role, pay_type: emp.pay_type, base_pay: emp.base_pay });
        continue;
      }

      const calc = calculateEmployeePayrollPreview(db, emp, monthYear);

      if (existing) {
        db.prepare(
          `UPDATE payroll_records
           SET present_days = ?, half_days = ?, absent_days = ?, paid_leaves = ?,
               effective_days = ?, overtime_hours = ?, gross_salary = ?,
               overtime_pay = ?, advances_deducted = ?, net_salary = ?
           WHERE id = ?`
        ).run(
          calc.present_days,
          calc.half_days,
          calc.absent_days,
          calc.paid_leaves,
          calc.effective_days,
          calc.overtime_hours,
          calc.gross_salary,
          calc.overtime_pay,
          calc.advances_deducted,
          calc.net_salary,
          existing.id
        );
        const updated = db.prepare('SELECT * FROM payroll_records WHERE id = ?').get(existing.id);
        results.push({ ...updated, employee_name: emp.name, role: emp.role, pay_type: emp.pay_type, base_pay: emp.base_pay });
      } else {
        const info = db
          .prepare(
            `INSERT INTO payroll_records (
              employee_id, month_year, present_days, half_days, absent_days, paid_leaves,
              effective_days, overtime_hours, gross_salary, overtime_pay, advances_deducted, net_salary, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
          )
          .run(
            emp.id,
            monthYear,
            calc.present_days,
            calc.half_days,
            calc.absent_days,
            calc.paid_leaves,
            calc.effective_days,
            calc.overtime_hours,
            calc.gross_salary,
            calc.overtime_pay,
            calc.advances_deducted,
            calc.net_salary
          );
        const inserted = db.prepare('SELECT * FROM payroll_records WHERE id = ?').get(info.lastInsertRowid);
        results.push({ ...inserted, employee_name: emp.name, role: emp.role, pay_type: emp.pay_type, base_pay: emp.base_pay });
      }
    }
    return results;
  });
}

/**
 * Marks a payroll record as paid, settles deducted advances, and posts an expense
 * entry into maintenance_bills under 'Staff Payroll' so P&L and maintenance stay synced.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} payrollId
 * @param {string} [paidDate]
 */
export function markPayrollPaid(db, payrollId, paidDate = new Date().toISOString().slice(0, 10)) {
  return withTransaction(db, () => {
    const payroll = db.prepare('SELECT * FROM payroll_records WHERE id = ?').get(payrollId);
    if (!payroll) {
      throw new Error('Payroll record not found');
    }
    if (payroll.status === 'paid') {
      return payroll;
    }

    const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(payroll.employee_id);
    if (!employee) {
      throw new Error('Employee not found');
    }

    // Re-sync latest attendance right before payout
    const fresh = calculateEmployeePayrollPreview(db, employee, payroll.month_year);

    const billInfo = db
      .prepare(
        `INSERT INTO maintenance_bills (
          title, category, vendor, amount, due_date, paid_date, status, is_recurring, billing_month, notes
        ) VALUES (?, 'Staff Payroll', ?, ?, ?, ?, 'paid', 1, ?, ?)`
      )
      .run(
        `Staff Salary - ${employee.name} (${payroll.month_year})`,
        employee.name,
        fresh.net_salary,
        paidDate,
        paidDate,
        payroll.month_year,
        `Auto-posted from Attendance Payroll (${fresh.effective_days} effective days, OT ₹${fresh.overtime_pay}, Advances -₹${fresh.advances_deducted})`
      );

    db.prepare(
      `UPDATE salary_advances
       SET is_deducted = 1, payroll_id = ?
       WHERE employee_id = ? AND is_deducted = 0 AND substr(date, 1, 7) <= ?`
    ).run(payrollId, employee.id, payroll.month_year);

    db.prepare(
      `UPDATE payroll_records
       SET present_days = ?, half_days = ?, absent_days = ?, paid_leaves = ?,
           effective_days = ?, overtime_hours = ?, gross_salary = ?,
           overtime_pay = ?, advances_deducted = ?, net_salary = ?,
           status = 'paid', paid_date = ?, maintenance_bill_id = ?
       WHERE id = ?`
    ).run(
      fresh.present_days,
      fresh.half_days,
      fresh.absent_days,
      fresh.paid_leaves,
      fresh.effective_days,
      fresh.overtime_hours,
      fresh.gross_salary,
      fresh.overtime_pay,
      fresh.advances_deducted,
      fresh.net_salary,
      paidDate,
      billInfo.lastInsertRowid,
      payrollId
    );

    return db.prepare('SELECT * FROM payroll_records WHERE id = ?').get(payrollId);
  });
}
