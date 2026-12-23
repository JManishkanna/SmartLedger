import { useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { api, formatINR } from "../api";

export default function MaintenanceTracker({ refreshTick, onChanged }) {
  const [bills, setBills] = useState([]);
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState({
    category_id: 1,
    title: "",
    vendor_name: "",
    amount: "",
    tax_amount: "0",
    billing_month: new Date().toISOString().slice(0, 10),
    due_date: new Date().toISOString().slice(0, 10),
    status: "PENDING",
  });

  const load = () => {
    api.getBills().then(setBills).catch(() => {});
    api.getCategories().then((cats) => {
      setCategories(cats);
      if (cats.length > 0) {
        setForm((f) => ({ ...f, category_id: f.category_id || cats[0].id }));
      }
    });
  };

  useEffect(load, [refreshTick]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.title || !form.amount) return;
    await api.createBill({
      ...form,
      category_id: Number(form.category_id),
      amount: Number(form.amount),
      tax_amount: Number(form.tax_amount || 0),
    });
    setForm((f) => ({ ...f, title: "", vendor_name: "", amount: "", tax_amount: "0" }));
    load();
    onChanged();
  };

  const markPaid = async (id) => {
    await api.updateBillStatus(id, "PAID");
    load();
    onChanged();
  };

  return (
    <div>
      <div className="page-header">
        <h2>Monthly Shop Maintenance & Overhead Bills</h2>
      </div>

      <form className="card" style={{ marginBottom: 18 }} onSubmit={handleSubmit}>
        <h3>Add Monthly Maintenance / Utility Bill</h3>
        <div className="form-grid">
          <div>
            <label>Category</label>
            <select
              value={form.category_id}
              onChange={(e) => setForm({ ...form, category_id: e.target.value })}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label>Bill Title</label>
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. December Electricity Bill"
            />
          </div>
          <div>
            <label>Vendor / Landlord</label>
            <input
              value={form.vendor_name}
              onChange={(e) => setForm({ ...form, vendor_name: e.target.value })}
              placeholder="e.g. BESCOM"
            />
          </div>
          <div>
            <label>Total Amount (₹)</label>
            <input
              required
              type="number"
              min="1"
              step="0.01"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
            />
          </div>
          <div>
            <label>Due Date</label>
            <input
              type="date"
              value={form.due_date}
              onChange={(e) => setForm({ ...form, due_date: e.target.value, billing_month: e.target.value })}
            />
          </div>
          <div>
            <label>Status</label>
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
            >
              <option value="PENDING">PENDING</option>
              <option value="PAID">PAID</option>
            </select>
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <button className="btn primary" type="submit">
            Save Maintenance Bill
          </button>
        </div>
      </form>

      <div className="card">
        <h3>Maintenance Ledger</h3>
        <table>
          <thead>
            <tr>
              <th>Bill Title</th>
              <th>Category</th>
              <th>Vendor</th>
              <th>Due Date</th>
              <th>Amount</th>
              <th>Source</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {bills.map((b) => (
              <tr key={b.id}>
                <td>{b.title}</td>
                <td>{b.category_name}</td>
                <td>{b.vendor_name || "-"}</td>
                <td>{b.due_date}</td>
                <td>
                  <strong>{formatINR(b.amount)}</strong>
                </td>
                <td>
                  <span className="badge">{b.receipt_source}</span>
                </td>
                <td>
                  <span className={`badge ${b.status === "PAID" ? "ok" : "warn"}`}>
                    {b.status}
                  </span>
                </td>
                <td>
                  {b.status !== "PAID" && (
                    <button className="btn" onClick={() => markPaid(b.id)}>
                      <CheckCircle2 size={14} /> Mark Paid
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
