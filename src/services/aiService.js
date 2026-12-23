import { getMonthlyFinancialSummary, getMonthlyTrend } from './financeService.js';
import { calculateEmployeePayrollPreview, round2 } from './payrollService.js';

const CATEGORY_KEYWORDS = [
  { category: 'Electricity', keywords: ['electricity', 'eb bill', 'tneb', 'bescom', 'power', 'kwh', 'units', 'meter', 'electric'] },
  { category: 'Water', keywords: ['water', 'metro water', 'bwssb', 'tanker'] },
  { category: 'Internet', keywords: ['internet', 'broadband', 'wifi', 'fiber', 'airtel', 'jio', 'act fibernet'] },
  { category: 'Rent', keywords: ['rent', 'lease', 'landlord', 'shop rent', 'premises'] },
  { category: 'Repairs', keywords: ['repair', 'service', 'ac service', 'plumbing', 'electrical work', 'maintenance', 'technician'] },
  { category: 'Supplies', keywords: ['packing', 'bags', 'stationery', 'thermal roll', 'cleaning', 'detergent', 'wholesale'] },
];

/**
 * Pure JavaScript Ordinary Least Squares Linear Regression for forecasting next period.
 * @param {number[]} values
 */
function linearForecast(values) {
  const n = values.length;
  if (n === 0) return { predicted: 0, slope: 0, trend: 'stable' };
  if (n === 1) return { predicted: round2(values[0]), slope: 0, trend: 'stable' };

  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;

  for (let i = 0; i < n; i++) {
    const x = i;
    const y = Number(values[i] || 0);
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
  }

  const denom = n * sumXX - sumX * sumX;
  const slope = denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  const predicted = Math.max(0, round2(intercept + slope * n));

  const avg = sumY / n || 1;
  const relSlope = slope / avg;
  const trend = relSlope > 0.03 ? 'up' : relSlope < -0.03 ? 'down' : 'stable';

  return { predicted, slope: round2(slope), trend };
}

function getNextMonthString(monthYear) {
  const [y, m] = monthYear.split('-').map(Number);
  const d = new Date(y, m, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Computes ML-based next-month revenue, expense, and net profit forecasts.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function forecastNextMonth(db) {
  const history = getMonthlyTrend(db, 6);
  const lastMonth = history[history.length - 1]?.month_year || new Date().toISOString().slice(0, 7);
  const targetMonth = getNextMonthString(lastMonth);

  const revSeries = history.map((h) => h.gross_revenue);
  const expSeries = history.map((h) => h.total_operating_expenses);
  const cogsSeries = history.map((h) => h.total_cogs + h.total_gst);

  const revForecast = linearForecast(revSeries);
  const expForecast = linearForecast(expSeries);
  const cogsForecast = linearForecast(cogsSeries);

  const predictedGrossProfit = round2(revForecast.predicted - cogsForecast.predicted);
  const predictedNetProfit = round2(predictedGrossProfit - expForecast.predicted);

  return {
    target_month: targetMonth,
    based_on_months: history.map((h) => h.month_year),
    predicted_revenue: revForecast.predicted,
    revenue_trend: revForecast.trend,
    predicted_operating_expenses: expForecast.predicted,
    expense_trend: expForecast.trend,
    predicted_net_profit: predictedNetProfit,
    model: 'Ordinary Least Squares (OLS) Time-Series Regression',
  };
}

/**
 * Scans database for financial anomalies, cost spikes, low inventory,
 * pending payroll/maintenance dues, and POS peak-hour vs staffing insights.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} [monthYear]
 */
export function detectAnomaliesAndInsights(db, monthYear = new Date().toISOString().slice(0, 7)) {
  const alerts = [];
  const summary = getMonthlyFinancialSummary(db, monthYear);

  // 1. Category expense spike detection (>20% above historical average)
  const currentCats = db
    .prepare(
      `SELECT category, SUM(amount) AS total
       FROM maintenance_bills
       WHERE billing_month = ? AND category != 'Staff Payroll'
       GROUP BY category`
    )
    .all(monthYear);

  for (const cat of currentCats) {
    const hist = db
      .prepare(
        `SELECT AVG(monthly_total) AS avg_amt, COUNT(*) AS cnt FROM (
           SELECT billing_month, SUM(amount) AS monthly_total
           FROM maintenance_bills
           WHERE category = ? AND billing_month < ?
           GROUP BY billing_month
         )`
      )
      .get(cat.category, monthYear);

    if (hist && hist.cnt >= 1 && hist.avg_amt > 0) {
      const pctDiff = ((cat.total - hist.avg_amt) / hist.avg_amt) * 100;
      if (pctDiff >= 20) {
        alerts.push({
          severity: 'warning',
          type: 'expense_spike',
          title: `${cat.category} cost spike (+${Math.round(pctDiff)}%)`,
          message: `${cat.category} bills in ${monthYear} total ₹${round2(cat.total).toLocaleString('en-IN')}, which is ${Math.round(pctDiff)}% higher than your prior monthly average of ₹${round2(hist.avg_amt).toLocaleString('en-IN')}.`,
        });
      }
    }
  }

  // 2. Pending maintenance & upcoming cash requirement
  const pendingTotal = round2(summary.pending_maintenance + summary.pending_payroll);
  if (pendingTotal > 0) {
    alerts.push({
      severity: 'info',
      type: 'cash_reserve',
      title: `Month-end cash reserve needed: ₹${pendingTotal.toLocaleString('en-IN')}`,
      message: `You have ₹${summary.pending_maintenance.toLocaleString('en-IN')} in unpaid maintenance bills and ₹${summary.pending_payroll.toLocaleString('en-IN')} in pending staff payroll for ${monthYear}.`,
    });
  }

  // 3. Low stock inventory alerts
  const lowStock = db
    .prepare(
      `SELECT name, stock_qty, reorder_level
       FROM products
       WHERE stock_qty <= reorder_level
       ORDER BY stock_qty ASC
       LIMIT 5`
    )
    .all();

  if (lowStock.length > 0) {
    alerts.push({
      severity: 'warning',
      type: 'low_stock',
      title: `${lowStock.length} product(s) need restocking`,
      message: `Low stock alert: ${lowStock.map((p) => `${p.name} (${p.stock_qty} left)`).join(', ')}.`,
    });
  }

  // 4. Attendance / Overtime & POS Peak Hour Correlation
  const otStaff = db
    .prepare(
      `SELECT e.name, COALESCE(SUM(a.overtime_hours), 0) AS ot_hours
       FROM employees e
       JOIN attendance_logs a ON a.employee_id = e.id
       WHERE substr(a.date, 1, 7) = ?
       GROUP BY e.id
       HAVING ot_hours >= 8`
    )
    .all(monthYear);

  const peakHourRow = db
    .prepare(
      `SELECT strftime('%H', created_at) AS hr, COUNT(*) AS bills
       FROM sales_invoices
       WHERE substr(created_at, 1, 7) = ?
       GROUP BY hr
       ORDER BY bills DESC
       LIMIT 1`
    )
    .get(monthYear);

  if (otStaff.length > 0) {
    const peakNote = peakHourRow
      ? ` Peak billing occurs around ${peakHourRow.hr}:00 hrs (${peakHourRow.bills} bills).`
      : '';
    alerts.push({
      severity: 'info',
      type: 'staffing_insight',
      title: 'Staff overtime optimization insight',
      message: `${otStaff.map((s) => `${s.name} (${round2(s.ot_hours)}h OT)`).join(', ')} logged notable overtime in ${monthYear}.${peakNote} Consider aligning shift start times with peak hours.`,
    });
  }

  // 5. High advance vs earned salary risk
  const employees = db.prepare('SELECT * FROM employees WHERE is_active = 1').all();
  for (const emp of employees) {
    const preview = calculateEmployeePayrollPreview(db, emp, monthYear);
    if (preview.advances_deducted > 0 && preview.advances_deducted > preview.gross_salary * 0.6) {
      alerts.push({
        severity: 'warning',
        type: 'advance_risk',
        title: `High salary advance for ${emp.name}`,
        message: `${emp.name} has ₹${preview.advances_deducted.toLocaleString('en-IN')} in pending advances against ₹${preview.gross_salary.toLocaleString('en-IN')} earned so far in ${monthYear}.`,
      });
    }
  }

  return alerts;
}

/**
 * Smart offline JavaScript parser for pasted bill/receipt text, with optional Gemini Vision
 * support when GEMINI_API_KEY + base64 image are provided.
 * @param {{ text?: string, imageBase64?: string, mimeType?: string }} input
 */
export async function parseReceiptWithAI({ text = '', imageBase64 = '', mimeType = 'image/jpeg' }) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (apiKey && (imageBase64 || text)) {
    try {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const parts = [
        {
          text: `Extract structured shop expense/maintenance bill fields from this receipt. Return ONLY valid JSON with keys:
title (string), vendor (string), category (one of: Rent, Electricity, Water, Internet, Repairs, Supplies, Other), amount (number), due_date (YYYY-MM-DD), billing_month (YYYY-MM), notes (string).
${text ? `Receipt text:\n${text}` : ''}`,
        },
      ];

      if (imageBase64) {
        const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
        parts.push({
          inline_data: {
            mime_type: mimeType,
            data: cleanBase64,
          },
        });
      }

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { responseMimeType: 'application/json' },
          }),
        }
      );

      if (resp.ok) {
        const data = await resp.json();
        const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (rawJson) {
          const parsed = JSON.parse(rawJson);
          return {
            source: 'gemini-vision',
            extracted: {
              title: parsed.title || 'Scanned Bill',
              vendor: parsed.vendor || 'Unknown Vendor',
              category: parsed.category || 'Other',
              amount: Number(parsed.amount || 0),
              due_date: parsed.due_date || new Date().toISOString().slice(0, 10),
              billing_month: parsed.billing_month || new Date().toISOString().slice(0, 7),
              notes: parsed.notes || 'Extracted via Gemini AI',
            },
          };
        }
      }
    } catch {
      // Fall through to local JS parser seamlessly
    }
  }

  // Local offline JavaScript NLP/Regex Receipt Parser
  const cleanText = String(text || '').trim();
  const lower = cleanText.toLowerCase();

  let detectedCategory = 'Other';
  for (const item of CATEGORY_KEYWORDS) {
    if (item.keywords.some((kw) => lower.includes(kw))) {
      detectedCategory = item.category;
      break;
    }
  }

  // Extract amount: look for Total / Amount / Rs / ₹ patterns, pick largest plausible total
  const amountMatches = [
    ...cleanText.matchAll(/(?:total|amount|payable|net|bill\s*amt|rs\.?|inr|₹)\s*[:=\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/gi),
  ];
  let amount = 0;
  if (amountMatches.length > 0) {
    const nums = amountMatches
      .map((m) => Number(m[1].replace(/,/g, '')))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (nums.length > 0) {
      amount = nums[nums.length - 1];
    }
  }

  // Extract date (YYYY-MM-DD or DD/MM/YYYY or DD-MM-YYYY)
  let dueDate = new Date().toISOString().slice(0, 10);
  const isoMatch = cleanText.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  const dmyMatch = cleanText.match(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/);
  if (isoMatch) {
    dueDate = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  } else if (dmyMatch) {
    dueDate = `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }

  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const vendor = lines[0]?.slice(0, 60) || `${detectedCategory} Provider`;
  const title = `${detectedCategory} Bill - ${vendor}`.slice(0, 80);

  return {
    source: 'local-js-nlp',
    extracted: {
      title,
      vendor,
      category: detectedCategory,
      amount: round2(amount),
      due_date: dueDate,
      billing_month: dueDate.slice(0, 7),
      notes: cleanText ? `Parsed from receipt text (${cleanText.slice(0, 80)}...)` : 'Manual entry required for image without GEMINI_API_KEY',
    },
  };
}

/**
 * Builds grounded shop context and answers natural language questions using
 * either Gemini API (when GEMINI_API_KEY is set) or the built-in JS intent engine.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} question
 * @param {string} [monthYear]
 */
export async function answerShopQuestion(db, question, monthYear = new Date().toISOString().slice(0, 7)) {
  const q = String(question || '').trim();
  const lower = q.toLowerCase();

  // Determine requested month if "last month" is mentioned
  let targetMonth = monthYear;
  if (lower.includes('last month') || lower.includes('previous month')) {
    const [y, m] = monthYear.split('-').map(Number);
    const prev = new Date(y, m - 2, 1);
    targetMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
  }

  const summary = getMonthlyFinancialSummary(db, targetMonth);
  const forecast = forecastNextMonth(db);
  const alerts = detectAnomaliesAndInsights(db, targetMonth);

  const employees = db.prepare('SELECT * FROM employees WHERE is_active = 1').all();
  const payrollPreviews = employees.map((emp) => calculateEmployeePayrollPreview(db, emp, targetMonth));

  const topProducts = db
    .prepare(
      `SELECT ii.product_name, SUM(ii.qty) AS units_sold, ROUND(SUM(ii.line_total), 2) AS revenue
       FROM invoice_items ii
       JOIN sales_invoices si ON si.id = ii.invoice_id
       WHERE substr(si.created_at, 1, 7) = ?
       GROUP BY ii.product_id
       ORDER BY revenue DESC
       LIMIT 5`
    )
    .all(targetMonth);

  const lowStock = db
    .prepare('SELECT name, stock_qty, reorder_level FROM products WHERE stock_qty <= reorder_level ORDER BY stock_qty ASC')
    .all();

  const pendingBills = db
    .prepare("SELECT title, category, amount, due_date FROM maintenance_bills WHERE status = 'pending' ORDER BY due_date ASC")
    .all();

  const contextSnapshot = {
    month: targetMonth,
    financial_summary: summary,
    forecast_next_month: forecast,
    staff_payroll_summary: payrollPreviews,
    top_products: topProducts,
    low_stock_products: lowStock,
    pending_maintenance_bills: pendingBills,
    alerts,
  };

  let answer = '';
  let intent = 'overview';
  let engine = 'local-js-ai';

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (apiKey) {
    try {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: `You are SmartLedger AI, an accurate retail shop financial & payroll assistant.
Answer the shop owner's question concisely in Indian Rupees (₹) using ONLY the verified database JSON below. Never invent numbers.

Verified Shop Data:
${JSON.stringify(contextSnapshot, null, 2)}

Question: ${q}`,
                  },
                ],
              },
            ],
          }),
        }
      );

      if (resp.ok) {
        const data = await resp.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          answer = text.trim();
          engine = 'gemini-2.5-flash';
          intent = 'gemini-qa';
        }
      }
    } catch {
      // Fallback to local JS AI engine
    }
  }

  if (!answer) {
    const matchedEmp = payrollPreviews.find((p) => lower.includes(p.employee_name.toLowerCase().split(' ')[0]));

    if (matchedEmp || /salary|payroll|staff|employee|attendance|leave|overtime|advance/.test(lower)) {
      intent = 'payroll_attendance';
      if (matchedEmp) {
        answer = `${matchedEmp.employee_name} (${matchedEmp.role}) for ${targetMonth}: Present ${matchedEmp.present_days}d, Half-day ${matchedEmp.half_days}d, Absent ${matchedEmp.absent_days}d, Overtime ${matchedEmp.overtime_hours}h. Gross ₹${matchedEmp.gross_salary.toLocaleString('en-IN')} + OT ₹${matchedEmp.overtime_pay.toLocaleString('en-IN')} - Advances ₹${matchedEmp.advances_deducted.toLocaleString('en-IN')} = Net Payable ₹${matchedEmp.net_salary.toLocaleString('en-IN')}.`;
      } else {
        const totalPayroll = round2(payrollPreviews.reduce((s, p) => s + p.net_salary, 0));
        const totalAdvances = round2(payrollPreviews.reduce((s, p) => s + p.advances_deducted, 0));
        const topOt = [...payrollPreviews].sort((a, b) => b.overtime_hours - a.overtime_hours)[0];
        answer = `For ${targetMonth}, total attendance-calculated payroll across ${payrollPreviews.length} staff is ₹${totalPayroll.toLocaleString('en-IN')} (Paid: ₹${summary.paid_payroll.toLocaleString('en-IN')}, Pending: ₹${summary.pending_payroll.toLocaleString('en-IN')}). Total advances to deduct: ₹${totalAdvances.toLocaleString('en-IN')}.${topOt && topOt.overtime_hours > 0 ? ` Highest overtime: ${topOt.employee_name} (${topOt.overtime_hours} hrs).` : ''}`;
      }
    } else if (/forecast|predict|next month|projection|future/.test(lower)) {
      intent = 'forecast';
      answer = `ML Forecast for ${forecast.target_month} (via ${forecast.model}): Projected Revenue is ₹${forecast.predicted_revenue.toLocaleString('en-IN')} (trend: ${forecast.revenue_trend}), Projected Operating Expenses (Maintenance + Payroll) ₹${forecast.predicted_operating_expenses.toLocaleString('en-IN')}, and Expected Net Profit ₹${forecast.predicted_net_profit.toLocaleString('en-IN')}.`;
    } else if (/stock|inventory|product|item|top|best|selling|sell/.test(lower)) {
      intent = 'inventory_sales';
      const topStr =
        topProducts.length > 0
          ? topProducts.map((p) => `${p.product_name} (${p.units_sold} units, ₹${p.revenue.toLocaleString('en-IN')})`).join('; ')
          : 'No product sales recorded yet';
      const lowStr =
        lowStock.length > 0
          ? lowStock.map((p) => `${p.name} (${p.stock_qty} left)`).join(', ')
          : 'All stock levels are healthy';
      answer = `Top products in ${targetMonth}: ${topStr}. Low-stock items needing reorder: ${lowStr}.`;
    } else if (/maintenance|bill|electricity|rent|expense|utility|pending|due/.test(lower)) {
      intent = 'maintenance';
      const cats = Object.entries(summary.expenses_by_category)
        .map(([k, v]) => `${k}: ₹${v.toLocaleString('en-IN')}`)
        .join(', ');
      answer = `Expenses & Maintenance for ${targetMonth}: Paid ₹${summary.paid_maintenance.toLocaleString('en-IN')}, Pending ₹${summary.pending_maintenance.toLocaleString('en-IN')}. Breakdown: ${cats || 'None'}. Currently ${pendingBills.length} bill(s) are pending overall.`;
    } else if (/profit|income|revenue|sale|margin|gst|earn/.test(lower)) {
      intent = 'income_pnl';
      answer = `Financial Summary for ${targetMonth}: Gross Sales ₹${summary.gross_revenue.toLocaleString('en-IN')} (${summary.invoice_count} bills, GST ₹${summary.total_gst.toLocaleString('en-IN')}), COGS ₹${summary.total_cogs.toLocaleString('en-IN')}, Gross Profit ₹${summary.gross_profit.toLocaleString('en-IN')}, Total Expenses & Payroll ₹${summary.total_operating_expenses.toLocaleString('en-IN')}. Net Profit is ₹${summary.net_profit.toLocaleString('en-IN')} (${summary.profit_margin_pct}% margin).`;
    } else {
      intent = 'overview';
      answer = `Shop Snapshot (${targetMonth}): Revenue ₹${summary.gross_revenue.toLocaleString('en-IN')} | Expenses & Payroll ₹${summary.total_operating_expenses.toLocaleString('en-IN')} | Net Profit ₹${summary.net_profit.toLocaleString('en-IN')}. Active alerts: ${alerts.length}. Next month projected profit: ₹${forecast.predicted_net_profit.toLocaleString('en-IN')}.`;
    }
  }

  db.prepare('INSERT INTO ai_insights_log (query, response, intent) VALUES (?, ?, ?)').run(q, answer, intent);

  return {
    question: q,
    month_year: targetMonth,
    intent,
    engine,
    answer,
    data: contextSnapshot,
  };
}
