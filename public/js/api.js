const TOKEN_KEY = 'smartledger_token';

let onUnauthorized = null;

export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request(url, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/api/auth/login')) {
    setToken('');
    if (onUnauthorized) onUnauthorized();
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  health: () => request('/api/health'),

  // Auth
  login: (payload) => request('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) }),
  me: () => request('/api/auth/me'),
  logout: () => request('/api/auth/logout', { method: 'POST', body: JSON.stringify({}) }),

  // Finance & Maintenance (Owner)
  getFinancialSummary: (month) => request(`/api/finance/summary?month=${encodeURIComponent(month)}`),
  getMaintenanceBills: (month) => request(`/api/finance/maintenance${month ? `?month=${encodeURIComponent(month)}` : ''}`),
  createMaintenanceBill: (payload) => request('/api/finance/maintenance', { method: 'POST', body: JSON.stringify(payload) }),
  payMaintenanceBill: (id) => request(`/api/finance/maintenance/${id}/pay`, { method: 'PATCH', body: JSON.stringify({}) }),
  deleteMaintenanceBill: (id) => request(`/api/finance/maintenance/${id}`, { method: 'DELETE' }),
  cloneRecurringBills: (targetMonth) =>
    request('/api/finance/maintenance/clone-recurring', { method: 'POST', body: JSON.stringify({ target_month: targetMonth }) }),

  // POS Billing & Bill History
  getProducts: (q = '') => request(`/api/billing/products${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  createProduct: (payload) => request('/api/billing/products', { method: 'POST', body: JSON.stringify(payload) }),
  updateProduct: (id, payload) => request(`/api/billing/products/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  getCustomers: () => request('/api/billing/customers'),
  getInvoices: (limit = 25, { q = '', mine = false } = {}) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (q) params.set('q', q);
    if (mine) params.set('mine', '1');
    return request(`/api/billing/invoices?${params.toString()}`);
  },
  createInvoice: (payload) => request('/api/billing/invoices', { method: 'POST', body: JSON.stringify(payload) }),

  // Employees, Attendance & Payroll (Owner)
  getEmployees: (month) => request(`/api/employees?month=${encodeURIComponent(month)}`),
  createEmployee: (payload) => request('/api/employees', { method: 'POST', body: JSON.stringify(payload) }),
  getAttendanceByDate: (date) => request(`/api/employees/attendance?date=${encodeURIComponent(date)}`),
  saveAttendance: (payload) => request('/api/employees/attendance', { method: 'POST', body: JSON.stringify(payload) }),
  bulkAttendance: (date, status) => request('/api/employees/attendance/bulk', { method: 'POST', body: JSON.stringify({ date, status }) }),
  pinCheckin: (pin_code) => request('/api/employees/attendance/pin-checkin', { method: 'POST', body: JSON.stringify({ pin_code }) }),
  getAdvances: () => request('/api/employees/advances'),
  createAdvance: (payload) => request('/api/employees/advances', { method: 'POST', body: JSON.stringify(payload) }),
  getPayroll: (month) => request(`/api/employees/payroll?month=${encodeURIComponent(month)}`),
  generatePayroll: (month) => request('/api/employees/payroll/generate', { method: 'POST', body: JSON.stringify({ month }) }),
  payPayroll: (id) => request(`/api/employees/payroll/${id}/pay`, { method: 'POST', body: JSON.stringify({}) }),

  // AI (Owner)
  getAiInsights: (month) => request(`/api/ai/insights?month=${encodeURIComponent(month)}`),
  askAi: (question, month) => request('/api/ai/ask', { method: 'POST', body: JSON.stringify({ question, month }) }),
  parseReceipt: (payload) => request('/api/ai/parse-receipt', { method: 'POST', body: JSON.stringify(payload) }),
};
