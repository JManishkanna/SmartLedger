import { useEffect, useState } from "react";
import { Plus, ShoppingCart } from "lucide-react";
import { api, formatINR } from "../api";

export default function BillingPOS({ onCreated }) {
  const [products, setProducts] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [cart, setCart] = useState([]);
  const [customerName, setCustomerName] = useState("");
  const [paymentMode, setPaymentMode] = useState("UPI");
  const [discount, setDiscount] = useState(0);
  const [statusMsg, setStatusMsg] = useState("");

  const loadData = () => {
    api.getProducts().then(setProducts).catch(() => {});
    api.getInvoices().then(setInvoices).catch(() => {});
  };

  useEffect(loadData, []);

  const addToCart = (product) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        if (existing.quantity >= product.stock_qty) return prev;
        return prev.map((i) =>
          i.product.id === product.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [...prev, { product, quantity: 1 }];
    });
  };

  const subtotal = cart.reduce((sum, i) => sum + i.product.selling_price * i.quantity, 0);
  const tax = cart.reduce(
    (sum, i) => sum + i.product.selling_price * i.quantity * (i.product.gst_rate / 100),
    0
  );
  const grandTotal = Math.max(0, subtotal + tax - Number(discount || 0));

  const checkout = async () => {
    if (cart.length === 0) return;
    setStatusMsg("");
    try {
      const created = await api.createInvoice({
        customer_name: customerName || null,
        payment_mode: paymentMode,
        discount_amount: Number(discount || 0),
        items: cart.map((i) => ({ product_id: i.product.id, quantity: i.quantity })),
      });
      setCart([]);
      setCustomerName("");
      setDiscount(0);
      setStatusMsg(`Invoice ${created.invoice_number} created (${formatINR(created.total_amount)})`);
      loadData();
      onCreated();
    } catch (err) {
      setStatusMsg(`Error: ${err.message}`);
    }
  };

  return (
    <div>
      <div className="page-header">
        <h2>POS Customer Billing</h2>
        {statusMsg && <span className="badge ok">{statusMsg}</span>}
      </div>

      <div className="grid-2" style={{ marginBottom: 18 }}>
        <div className="card">
          <h3>Product Catalog</h3>
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Price</th>
                <th>GST</th>
                <th>Stock</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.id}>
                  <td>
                    <div>{p.name}</div>
                    <small style={{ color: "var(--muted)" }}>{p.sku}</small>
                  </td>
                  <td>{formatINR(p.selling_price)}</td>
                  <td>{p.gst_rate}%</td>
                  <td>
                    <span className={`badge ${p.stock_qty <= p.reorder_level ? "warn" : ""}`}>
                      {p.stock_qty}
                    </span>
                  </td>
                  <td>
                    <button
                      className="btn"
                      disabled={p.stock_qty <= 0}
                      onClick={() => addToCart(p)}
                    >
                      <Plus size={14} /> Add
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3>
            <ShoppingCart size={16} style={{ verticalAlign: "middle", marginRight: 6 }} />
            Current Bill
          </h3>
          <div className="form-grid" style={{ marginBottom: 12 }}>
            <div>
              <label>Customer Name (Optional)</label>
              <input
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Walk-in Customer"
              />
            </div>
            <div>
              <label>Payment Mode</label>
              <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)}>
                <option value="UPI">UPI</option>
                <option value="CASH">Cash</option>
                <option value="CARD">Card</option>
                <option value="CREDIT">Shop Credit</option>
              </select>
            </div>
          </div>

          {cart.length === 0 ? (
            <p className="kpi-sub">Click Add on any product to start a customer bill.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {cart.map((c) => (
                  <tr key={c.product.id}>
                    <td>{c.product.name}</td>
                    <td>{c.quantity}</td>
                    <td>{formatINR(c.product.selling_price * c.quantity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div style={{ marginTop: 14, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
            <div className="form-grid" style={{ marginBottom: 10 }}>
              <div>
                <label>Discount (₹)</label>
                <input
                  type="number"
                  min="0"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                />
              </div>
              <div>
                <label>GST + Subtotal</label>
                <div style={{ paddingTop: 8 }}>
                  {formatINR(subtotal)} + {formatINR(tax)} GST
                </div>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>Grand Total: {formatINR(grandTotal)}</strong>
              <button className="btn primary" disabled={cart.length === 0} onClick={checkout}>
                Generate Invoice
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <h3>Recent Invoices</h3>
        <table>
          <thead>
            <tr>
              <th>Invoice #</th>
              <th>Mode</th>
              <th>Subtotal</th>
              <th>Tax</th>
              <th>Total</th>
              <th>COGS</th>
            </tr>
          </thead>
          <tbody>
            {invoices.slice(0, 8).map((inv) => (
              <tr key={inv.id}>
                <td>{inv.invoice_number}</td>
                <td>{inv.payment_mode}</td>
                <td>{formatINR(inv.subtotal)}</td>
                <td>{formatINR(inv.tax_amount)}</td>
                <td>
                  <strong>{formatINR(inv.total_amount)}</strong>
                </td>
                <td>{formatINR(inv.total_cogs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
