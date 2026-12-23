const API_BASE = "";

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, options);
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      detail = data.detail || detail;
    } catch {
      // keep default detail
    }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  getHealth: () => request("/api/health"),
  getOverview: () => request("/api/analytics/overview"),
  getProducts: () => request("/api/products"),
  createProduct: (payload) =>
    request("/api/products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  getInvoices: () => request("/api/invoices"),
  createInvoice: (payload) =>
    request("/api/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  getCategories: () => request("/api/maintenance/categories"),
  getBills: () => request("/api/maintenance/bills"),
  createBill: (payload) =>
    request("/api/maintenance/bills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  updateBillStatus: (id, status) =>
    request(`/api/maintenance/bills/${id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    }),
  scanReceipt: (file) => {
    const form = new FormData();
    form.append("file", file);
    return request("/api/ai/scan-receipt", {
      method: "POST",
      body: form,
    });
  },
  askAI: (question) =>
    request("/api/ai/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    }),
};

export const formatINR = (val) =>
  `₹${Number(val || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
