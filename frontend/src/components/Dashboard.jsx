import { useEffect, useState } from "react";
import { AlertTriangle, TrendingUp } from "lucide-react";
import { api, formatINR } from "../api";

export default function Dashboard({ refreshTick }) {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .getOverview()
      .then((data) => {
        setOverview(data);
        setError("");
      })
      .catch((err) => setError(err.message));
  }, [refreshTick]);

  if (error) return <div className="card">Error loading dashboard: {error}</div>;
  if (!overview) return <div className="card">Loading financial analytics...</div>;

  const history = overview.monthly_history || [];
  const latest = history[history.length - 1] || {
    month: "N/A",
    gross_revenue: 0,
    maintenance_expense: 0,
    net_income: 0,
    gross_profit: 0,
    invoice_count: 0,
  };
  const maxBar = Math.max(1, ...history.map((h) => h.gross_revenue));

  return (
    <div>
      <div className="page-header">
        <h2>Income, Maintenance & ML Forecast</h2>
        <span className="badge ok">
          <TrendingUp size={14} /> {overview.model_notes}
        </span>
      </div>

      <div className="grid-4">
        <div className="card">
          <div className="kpi-label">Latest Month Revenue ({latest.month})</div>
          <div className="kpi-value">{formatINR(latest.gross_revenue)}</div>
          <div className="kpi-sub">{latest.invoice_count} customer invoices</div>
        </div>
        <div className="card">
          <div className="kpi-label">Monthly Maintenance Cost</div>
          <div className="kpi-value" style={{ color: "var(--amber)" }}>
            {formatINR(latest.maintenance_expense)}
          </div>
          <div className="kpi-sub">Rent, power, internet & upkeep</div>
        </div>
        <div className="card">
          <div className="kpi-label">Net Operating Income</div>
          <div
            className="kpi-value"
            style={{ color: latest.net_income >= 0 ? "var(--accent)" : "var(--rose)" }}
          >
            {formatINR(latest.net_income)}
          </div>
          <div className="kpi-sub">Gross Profit ({formatINR(latest.gross_profit)}) − Maintenance</div>
        </div>
        <div className="card">
          <div className="kpi-label">ML Forecast ({overview.next_month})</div>
          <div className="kpi-value" style={{ color: "var(--indigo)" }}>
            {formatINR(overview.predicted_net_income)}
          </div>
          <div className="kpi-sub">
            Est. Rev {formatINR(overview.predicted_revenue)} | Maint{" "}
            {formatINR(overview.predicted_maintenance)}
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>6-Month Revenue vs. Maintenance Trend</h3>
          {history.map((m) => (
            <div key={m.month} className="bar-row">
              <span>{m.month}</span>
              <div className="bar-track" title={`Rev: ${formatINR(m.gross_revenue)} | Maint: ${formatINR(m.maintenance_expense)}`}>
                <div
                  className="bar-rev"
                  style={{ width: `${Math.min(100, (m.gross_revenue / maxBar) * 100)}%` }}
                />
              </div>
              <span style={{ textAlign: "right", color: m.net_income >= 0 ? "var(--accent)" : "var(--rose)" }}>
                {formatINR(m.net_income)}
              </span>
            </div>
          ))}
          <div className="kpi-sub">Green bar = Gross Revenue | Right column = Net Profit</div>
        </div>

        <div className="card">
          <h3>AI Maintenance Anomaly Alerts</h3>
          {overview.anomalies.length === 0 ? (
            <p className="kpi-sub">No abnormal maintenance spikes detected.</p>
          ) : (
            overview.anomalies.map((a) => (
              <div key={a.bill_id} className="alert-item">
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                  <strong>
                    <AlertTriangle size={14} style={{ verticalAlign: "middle", marginRight: 5 }} />
                    {a.title}
                  </strong>
                  <span className={`badge ${a.severity === "HIGH" ? "danger" : "warn"}`}>
                    +{a.deviation_percent}%
                  </span>
                </div>
                <div style={{ color: "var(--muted)" }}>{a.message}</div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
