import { useEffect, useState } from "react";
import { ScanLine, Save } from "lucide-react";
import { api } from "../api";

export default function ReceiptScanner({ onSaved }) {
  const [file, setFile] = useState(null);
  const [categories, setCategories] = useState([]);
  const [draft, setDraft] = useState(null);
  const [mode, setMode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.getCategories().then(setCategories).catch(() => {});
  }, []);

  const handleScan = async () => {
    if (!file) return;
    setLoading(true);
    setError("");
    try {
      const res = await api.scanReceipt(file);
      setMode(res.mode);
      setDraft({
        category_id: res.suggested_category_id,
        title: res.extracted.title,
        vendor_name: res.extracted.vendor_name,
        amount: res.extracted.amount,
        tax_amount: res.extracted.tax_amount,
        billing_month: res.extracted.bill_date,
        due_date: res.extracted.due_date,
        confidence_notes: res.extracted.confidence_notes,
        raw_payload: res.extracted,
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmSave = async (e) => {
    e.preventDefault();
    if (!draft) return;
    await api.createBill({
      category_id: Number(draft.category_id),
      title: draft.title,
      vendor_name: draft.vendor_name,
      amount: Number(draft.amount),
      tax_amount: Number(draft.tax_amount || 0),
      billing_month: draft.billing_month,
      due_date: draft.due_date,
      status: "PAID",
      is_recurring: true,
      receipt_source: "AI_SCAN",
      ai_extracted_payload: draft.raw_payload,
    });
    onSaved();
  };

  return (
    <div>
      <div className="page-header">
        <h2>AI Receipt & Utility Bill Scanner</h2>
        {mode && <span className="badge ok">Extraction Mode: {mode}</span>}
      </div>

      <div className="card" style={{ marginBottom: 18 }}>
        <h3>Upload Shop Expense / Utility Receipt (PNG, JPG, PDF)</h3>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <input
            type="file"
            accept="image/*,application/pdf"
            style={{ maxWidth: 360 }}
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
          <button className="btn primary" disabled={!file || loading} onClick={handleScan}>
            <ScanLine size={15} /> {loading ? "Scanning with AI..." : "Extract Bill Fields"}
          </button>
        </div>
        {error && <p style={{ color: "var(--rose)", marginTop: 10 }}>{error}</p>}
      </div>

      {draft && (
        <form className="card" onSubmit={handleConfirmSave}>
          <h3>Review AI-Extracted Draft Before Saving</h3>
          <p className="kpi-sub" style={{ marginBottom: 12 }}>
            {draft.confidence_notes}
          </p>
          <div className="form-grid">
            <div>
              <label>Category</label>
              <select
                value={draft.category_id}
                onChange={(e) => setDraft({ ...draft, category_id: e.target.value })}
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
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </div>
            <div>
              <label>Vendor Name</label>
              <input
                value={draft.vendor_name}
                onChange={(e) => setDraft({ ...draft, vendor_name: e.target.value })}
              />
            </div>
            <div>
              <label>Amount (₹)</label>
              <input
                required
                type="number"
                step="0.01"
                value={draft.amount}
                onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
              />
            </div>
            <div>
              <label>Tax / GST (₹)</label>
              <input
                type="number"
                step="0.01"
                value={draft.tax_amount}
                onChange={(e) => setDraft({ ...draft, tax_amount: e.target.value })}
              />
            </div>
            <div>
              <label>Due Date</label>
              <input
                type="date"
                value={draft.due_date}
                onChange={(e) => setDraft({ ...draft, due_date: e.target.value })}
              />
            </div>
          </div>
          <div style={{ marginTop: 14 }}>
            <button className="btn primary" type="submit">
              <Save size={15} /> Confirm & Save to Maintenance Ledger
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
