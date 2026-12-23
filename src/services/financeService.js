import { round2 } from './payrollService.js';

/**
 * Computes complete income, COGS, maintenance, payroll, and net profit metrics for a YYYY-MM month.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} monthYear
 */
export function getMonthlyFinancialSummary(db, monthYear) {
  const salesRow = db
    .prepare(
      `SELECT
         COUNT(*) AS invoice_count,
         COALESCE(SUM(subtotal), 0) AS subtotal,
         COALESCE(SUM(discount), 0) AS total_discount,
         COALESCE(SUM(tax_amount), 0) AS total_gst,
         COALESCE(SUM(total_amount), 0) AS gross_revenue,
         COALESCE(SUM(total_cost), 0) AS total_cogs
       FROM sales_invoices
       WHERE substr(created_at, 1, 7) = ?`
    )
    .get(monthYear);

  const maintRows = db
    .prepare(
      `SELECT category, status, COALESCE(SUM(amount), 0) AS total
       FROM maintenance_bills
       WHERE billing_month = ?
       GROUP BY category, status`
    )
    .all(monthYear);

  let paidMaintenance = 0;
  let pendingMaintenance = 0;
  let paidPayrollFromBills = 0;
  const byCategory = {};

  for (const row of maintRows) {
    const amt = Number(row.total || 0);
    byCategory[row.category] = round2((byCategory[row.category] || 0) + amt);
    if (row.status === 'paid') {
      paidMaintenance += amt;
      if (row.category === 'Staff Payroll') {
        paidPayrollFromBills += amt;
      }
    } else {
      pendingMaintenance += amt;
    }
  }

  // Also check pending payroll records not yet converted to maintenance bills
  const pendingPayrollRow = db
    .prepare(
      `SELECT COALESCE(SUM(net_salary), 0) AS total
       FROM payroll_records
       WHERE month_year = ? AND status = 'pending'`
    )
    .get(monthYear);

  const pendingPayroll = round2(pendingPayrollRow?.total || 0);
  const grossRevenue = round2(salesRow?.gross_revenue || 0);
  const totalCogs = round2(salesRow?.total_cogs || 0);
  const totalGst = round2(salesRow?.total_gst || 0);
  const grossProfit = round2(grossRevenue - totalGst - totalCogs);
  const totalExpensesCommitted = round2(paidMaintenance + pendingMaintenance + pendingPayroll);
  const netProfit = round2(grossProfit - totalExpensesCommitted);
  const profitMarginPct = grossRevenue > 0 ? round2((netProfit / grossRevenue) * 100) : 0;

  return {
    month_year: monthYear,
    invoice_count: Number(salesRow?.invoice_count || 0),
    gross_revenue: grossRevenue,
    total_gst: totalGst,
    total_discount: round2(salesRow?.total_discount || 0),
    total_cogs: totalCogs,
    gross_profit: grossProfit,
    paid_maintenance: round2(paidMaintenance),
    pending_maintenance: round2(pendingMaintenance),
    paid_payroll: round2(paidPayrollFromBills),
    pending_payroll: pendingPayroll,
    total_operating_expenses: totalExpensesCommitted,
    net_profit: netProfit,
    profit_margin_pct: profitMarginPct,
    expenses_by_category: byCategory,
  };
}

/**
 * Returns chronological monthly financial summaries across all recorded months (plus current month).
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {number} [limit=6]
 */
export function getMonthlyTrend(db, limit = 6) {
  const monthsSet = new Set();
  const currentMonth = new Date().toISOString().slice(0, 7);
  monthsSet.add(currentMonth);

  const salesMonths = db
    .prepare(`SELECT DISTINCT substr(created_at, 1, 7) AS m FROM sales_invoices ORDER BY m DESC LIMIT ?`)
    .all(limit);
  const maintMonths = db
    .prepare(`SELECT DISTINCT billing_month AS m FROM maintenance_bills ORDER BY m DESC LIMIT ?`)
    .all(limit);

  for (const r of [...salesMonths, ...maintMonths]) {
    if (r.m) monthsSet.add(r.m);
  }

  const sortedMonths = Array.from(monthsSet).sort().slice(-limit);
  return sortedMonths.map((m) => getMonthlyFinancialSummary(db, m));
}
