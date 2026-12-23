/**
 * Renders a crisp, zero-dependency SVG grouped bar chart comparing
 * Gross Revenue, Operating Expenses (Maintenance + Payroll), and Net Profit.
 * @param {Array<object>} trend
 * @returns {string}
 */
export function renderTrendChartSVG(trend = []) {
  if (!trend.length) {
    return '<div class="empty-state">No multi-month trend data recorded yet.</div>';
  }

  const width = 640;
  const height = 228;
  const padLeft = 56;
  const padRight = 14;
  const padTop = 16;
  const padBottom = 36;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const maxVal = Math.max(
    1000,
    ...trend.flatMap((t) => [t.gross_revenue, t.total_operating_expenses, Math.max(0, t.net_profit)])
  );

  const groupW = chartW / trend.length;
  const barW = Math.min(20, (groupW - 22) / 3);
  const yPos = (val) => padTop + chartH - (Math.max(0, val) / maxVal) * chartH;

  let gridLines = '';
  for (let i = 0; i <= 4; i++) {
    const val = Math.round((maxVal / 4) * i);
    const y = yPos(val);
    gridLines += `
      <line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}" stroke="#e2dfd6" stroke-width="1" />
      <text x="${padLeft - 8}" y="${y + 3.5}" text-anchor="end" font-family="IBM Plex Mono, monospace" font-size="10" fill="#6e6b63">₹${val >= 1000 ? `${(val / 1000).toFixed(0)}k` : val}</text>
    `;
  }

  let bars = '';
  trend.forEach((m, idx) => {
    const gx = padLeft + idx * groupW + groupW / 2;
    const revH = (m.gross_revenue / maxVal) * chartH;
    const expH = (m.total_operating_expenses / maxVal) * chartH;
    const netVal = Math.max(0, m.net_profit);
    const netH = (netVal / maxVal) * chartH;

    bars += `
      <g>
        <rect x="${gx - barW * 1.65}" y="${yPos(m.gross_revenue)}" width="${barW}" height="${revH}" rx="2" fill="#18181b">
          <title>${m.month_year} Revenue: ₹${m.gross_revenue.toLocaleString('en-IN')}</title>
        </rect>
        <rect x="${gx - barW * 0.5}" y="${yPos(m.total_operating_expenses)}" width="${barW}" height="${expH}" rx="2" fill="#b45309">
          <title>${m.month_year} Expenses &amp; Payroll: ₹${m.total_operating_expenses.toLocaleString('en-IN')}</title>
        </rect>
        <rect x="${gx + barW * 0.65}" y="${yPos(netVal)}" width="${barW}" height="${netH}" rx="2" fill="#14532d">
          <title>${m.month_year} Net Profit: ₹${m.net_profit.toLocaleString('en-IN')}</title>
        </rect>
        <text x="${gx}" y="${height - 12}" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="10.5" fill="#4a4843" font-weight="500">${m.month_year}</text>
      </g>
    `;
  });

  return `
    <svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;display:block;">
      ${gridLines}
      ${bars}
    </svg>
    <div style="display:flex;gap:18px;justify-content:flex-end;font-size:11.5px;color:#4a4843;margin-top:8px;flex-wrap:wrap;">
      <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:10px;height:10px;background:#18181b;border-radius:2px;"></span> Gross Revenue</span>
      <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:10px;height:10px;background:#b45309;border-radius:2px;"></span> Maintenance &amp; Payroll</span>
      <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:10px;height:10px;background:#14532d;border-radius:2px;"></span> Net Profit</span>
    </div>
  `;
}
