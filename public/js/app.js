import { api, getToken, setToken, setUnauthorizedHandler } from './api.js';
import { renderTrendChartSVG } from './charts.js';
import { icons } from './icons.js';

const state = {
  user: null,
  loginMode: window.location.pathname.includes('employee') ? 'employee' : 'employee',
  activeTab: 'dashboard',
  month: new Date().toISOString().slice(0, 7),
  attendanceDate: new Date().toISOString().slice(0, 10),
  posCategory: 'All',
  posSearch: '',
  billHistorySearch: '',
  billHistoryMine: false,
  maintFilter: 'all',
  products: [],
  customers: [],
  cart: [],
  chatLoading: false,
  chatHistory: [
    {
      role: 'bot',
      meta: 'SmartLedger Analyst',
      text: 'Ask any question about monthly revenue, net profit, pending maintenance bills, low stock, or staff attendance and salary calculations.',
    },
  ],
};

const esc = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function toast(msg, type = 'info') {
  const wrap = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function openModal(title, htmlContent) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = htmlContent;
  document.getElementById('modal-backdrop').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.add('hidden');
}

function setMobileMenu(open) {
  document.getElementById('sidebar').classList.toggle('open', open);
  document.getElementById('sidebar-overlay').classList.toggle('hidden', !open);
}

function hydrateStaticIcons() {
  document.querySelectorAll('[data-icon]').forEach((el) => {
    const fn = icons[el.dataset.icon];
    if (fn) el.innerHTML = fn();
  });
  document.getElementById('btn-mobile-menu').innerHTML = icons.menu();
  document.getElementById('modal-close').innerHTML = icons.close();
}

const TAB_META = {
  dashboard: ['Income & Ledger', 'Monthly P&L statement, operating expenses, and cash-flow outlook'],
  billing: ['Counter Billing', 'GST invoicing, automatic stock deduction, and receipt printing'],
  'bill-history': ['Bill History', 'Search past shop invoices and reprint customer receipts'],
  maintenance: ['Bills & Maintenance', 'Recurring shop utilities, repairs, and receipt extraction'],
  payroll: ['Staff & Payroll', 'Daily attendance register, salary advances, and payroll settlement'],
  ai: ['Financial Assistant', 'Grounded shop Q&A, OLS forecasts, and operating alerts'],
};

async function switchTab(tab) {
  if (state.user?.role === 'employee' && !['billing', 'bill-history'].includes(tab)) {
    tab = 'billing';
  }
  state.activeTab = tab;
  setMobileMenu(false);
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tab}`);
  });
  const [title, sub] = TAB_META[tab] || TAB_META.dashboard;
  document.getElementById('page-title').textContent = title;
  document.getElementById('page-subtitle').textContent = sub;
  await renderActiveTab();
}

async function renderActiveTab() {
  if (!state.user) return;
  try {
    if (state.activeTab === 'dashboard') await renderDashboard();
    else if (state.activeTab === 'billing') await renderBilling();
    else if (state.activeTab === 'bill-history') await renderBillHistory();
    else if (state.activeTab === 'maintenance') await renderMaintenance();
    else if (state.activeTab === 'payroll') await renderPayroll();
    else if (state.activeTab === 'ai') await renderAiAssistant();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ==================== 1. INCOME & LEDGER DASHBOARD ==================== */
async function renderDashboard() {
  const panel = document.getElementById('tab-dashboard');
  const [{ current, trend }, insights] = await Promise.all([
    api.getFinancialSummary(state.month),
    api.getAiInsights(state.month),
  ]);

  const catEntries = Object.entries(current.expenses_by_category || {});
  const maxCat = Math.max(1, ...catEntries.map(([, v]) => v));
  const pendingTotal = current.pending_maintenance + current.pending_payroll;

  panel.innerHTML = `
    <div class="dash-hero-grid">
      <div class="panel">
        <div class="profit-headline-row">
          <div>
            <div class="eyebrow">Net Operating Profit — ${esc(state.month)}</div>
            <div class="hero-figure mono ${current.net_profit >= 0 ? 'text-positive' : 'text-danger'}">
              ${inr(current.net_profit)}
            </div>
          </div>
          <div style="text-align:right;">
            <span class="tag ${current.net_profit >= 0 ? 'tag-success' : 'tag-danger'}">
              ${current.profit_margin_pct}% Net Margin
            </span>
            <div class="muted" style="margin-top:4px;font-size:12px;">
              ${current.invoice_count} invoice(s) recorded
            </div>
          </div>
        </div>

        <div class="equation-strip">
          <div class="eq-cell">
            <span class="eq-label">Gross Sales</span>
            <span class="eq-val mono">${inr(current.gross_revenue)}</span>
          </div>
          <div class="eq-cell">
            <span class="eq-label">Cost of Goods (COGS)</span>
            <span class="eq-val mono">${inr(current.total_cogs)}</span>
          </div>
          <div class="eq-cell">
            <span class="eq-label">GST Collected</span>
            <span class="eq-val mono">${inr(current.total_gst)}</span>
          </div>
          <div class="eq-cell">
            <span class="eq-label">Maintenance &amp; Payroll</span>
            <span class="eq-val mono">${inr(current.total_operating_expenses)}</span>
          </div>
        </div>

        <div class="section-head" style="margin-bottom:8px;">
          <div>
            <div class="section-title">Multi-Month Performance</div>
            <div class="section-sub">Comparing revenue against maintenance, payroll, and net profit</div>
          </div>
        </div>
        ${renderTrendChartSVG(trend)}
      </div>

      <div class="panel" style="display:flex;flex-direction:column;">
        <div class="section-head">
          <div>
            <div class="section-title">Attention Queue</div>
            <div class="section-sub">Cost anomalies, stock levels &amp; staffing</div>
          </div>
          <span class="tag ${insights.alerts.length ? 'tag-warning' : 'tag-success'}">${insights.alerts.length} Active</span>
        </div>

        <div class="feed-list" style="flex:1;">
          ${
            insights.alerts.length
              ? insights.alerts
                  .map(
                    (a) => `
                <div class="feed-item ${esc(a.severity)}">
                  <span class="feed-marker" aria-hidden="true"></span>
                  <div>
                    <strong>${esc(a.title)}</strong>
                    <p>${esc(a.message)}</p>
                  </div>
                </div>`
                  )
                  .join('')
              : '<div class="empty-state">No anomalies, overdue bills, or low-stock warnings for this period.</div>'
          }
        </div>

        <div class="forecast-callout">
          <div class="eyebrow" style="margin-bottom:6px;">Next Month Projection (${esc(insights.forecast.target_month)})</div>
          <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;">
            <span style="font-size:13px;color:var(--ink-secondary);">Estimated Net Profit</span>
            <strong class="mono text-positive" style="font-size:16px;">${inr(insights.forecast.predicted_net_profit)}</strong>
          </div>
          <div class="muted" style="font-size:11.5px;margin-top:4px;">
            Expected Sales ${inr(insights.forecast.predicted_revenue)} (${esc(insights.forecast.revenue_trend)}) · Expenses ${inr(insights.forecast.predicted_operating_expenses)}
          </div>
        </div>
      </div>
    </div>

    <div class="dash-bottom-grid">
      <div class="panel">
        <div class="section-head">
          <div>
            <div class="section-title">Profit &amp; Loss Statement</div>
            <div class="section-sub">Accounting summary for ${esc(state.month)}</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <tbody>
              <tr>
                <td>Gross Sales Revenue (${current.invoice_count} bills)</td>
                <td class="td-num"><strong>${inr(current.gross_revenue)}</strong></td>
              </tr>
              <tr>
                <td>Less: GST Output Tax</td>
                <td class="td-num">-${inr(current.total_gst)}</td>
              </tr>
              <tr>
                <td>Less: Cost of Goods Sold (COGS)</td>
                <td class="td-num">-${inr(current.total_cogs)}</td>
              </tr>
              <tr style="background:var(--surface-subtle);">
                <td><strong>Gross Trading Profit</strong></td>
                <td class="td-num"><strong>${inr(current.gross_profit)}</strong></td>
              </tr>
              <tr>
                <td>Paid Utilities &amp; Maintenance (incl. Paid Payroll)</td>
                <td class="td-num">-${inr(current.paid_maintenance)}</td>
              </tr>
              <tr>
                <td>Pending Maintenance &amp; Unsettled Payroll</td>
                <td class="td-num text-amber">-${inr(pendingTotal)}</td>
              </tr>
              <tr>
                <td><strong>Net Operating Profit</strong></td>
                <td class="td-num ${current.net_profit >= 0 ? 'text-positive' : 'text-danger'}"><strong>${inr(current.net_profit)}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="section-head">
          <div>
            <div class="section-title">Operating Cost Distribution</div>
            <div class="section-sub">Rent, utilities, repairs, and attendance-synced payroll</div>
          </div>
        </div>
        ${
          catEntries.length
            ? catEntries
                .sort((a, b) => b[1] - a[1])
                .map(
                  ([cat, amt]) => `
              <div class="cat-bar-row">
                <div class="cat-bar-meta">
                  <span style="font-weight:600;">${esc(cat)}</span>
                  <span class="mono">${inr(amt)}</span>
                </div>
                <div class="cat-bar-track">
                  <div class="cat-bar-fill" style="width:${Math.round((amt / maxCat) * 100)}%"></div>
                </div>
              </div>`
                )
                .join('')
            : '<div class="empty-state">No maintenance or payroll expenses recorded for this period.</div>'
        }
      </div>
    </div>
  `;
}

/* ==================== 2. COUNTER POS & STOCK ==================== */
async function renderBilling() {
  const panel = document.getElementById('tab-billing');
  const isOwner = state.user?.role === 'owner';
  const [products, customers, invoices] = await Promise.all([
    api.getProducts(),
    api.getCustomers(),
    isOwner ? api.getInvoices(15) : Promise.resolve([]),
  ]);
  state.products = products;
  state.customers = customers;

  const categories = ['All', ...new Set(products.map((p) => p.category))];
  if (!categories.includes(state.posCategory)) state.posCategory = 'All';

  panel.innerHTML = `
    <div class="pos-layout">
      <div class="panel">
        <div class="section-head">
          <div>
            <div class="section-title">Product Catalog</div>
            <div class="section-sub">Select items to add to the bill · Press <span class="mono">/</span> to search</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <input type="search" id="pos-search" value="${esc(state.posSearch)}" placeholder="Search SKU or item..." style="width:200px;" />
            ${isOwner ? `<button class="btn btn-outline btn-sm" id="btn-add-product">${icons.plus()} Add Item</button>` : ''}
          </div>
        </div>

        <div style="margin-bottom:12px;">
          <div class="seg-tabs" id="pos-cat-tabs">
            ${categories
              .map(
                (cat) =>
                  `<button type="button" class="seg-tab ${state.posCategory === cat ? 'active' : ''}" data-cat="${esc(cat)}">${esc(cat)}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="product-grid" id="pos-product-grid"></div>
      </div>

      <div class="docket-panel">
        <div class="section-head" style="margin-bottom:12px;">
          <div>
            <div class="section-title">Counter Register</div>
            <div class="section-sub">Tax invoice &amp; automatic stock deduction</div>
          </div>
          <button class="btn btn-ghost btn-sm" id="btn-clear-cart">Clear Bill</button>
        </div>

        <div class="form-grid" style="margin-bottom:12px;">
          <div class="form-group">
            <label for="pos-customer">Customer</label>
            <select id="pos-customer">
              <option value="">Walk-in Customer</option>
              ${customers.map((c) => `<option value="${c.id}">${esc(c.name)} (${esc(c.phone || '')})</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="pos-payment">Payment Mode</label>
            <select id="pos-payment">
              <option value="UPI">UPI</option>
              <option value="Cash">Cash</option>
              <option value="Card">Card</option>
              <option value="Credit">Credit (Khata)</option>
            </select>
          </div>
        </div>

        <div class="cart-list" id="pos-cart-list"></div>

        <div class="form-group" style="margin-bottom:12px;">
          <label for="pos-discount">Bill Discount (₹)</label>
          <input type="number" id="pos-discount" min="0" value="0" class="mono" />
        </div>

        <div class="totals-ledger" id="pos-totals"></div>

        <button class="btn btn-primary" style="width:100%;padding:10px 14px;" id="btn-checkout">
          ${icons.check()} Complete Bill &amp; Update Stock
        </button>
      </div>
    </div>

    ${
      isOwner
        ? `
    <div class="panel" style="margin-top:20px;">
      <div class="section-head">
        <div>
          <div class="section-title">Recent Sales Register</div>
          <div class="section-sub">Latest 15 completed bills</div>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Bill No.</th>
              <th>Timestamp</th>
              <th>Customer</th>
              <th>Billed By</th>
              <th>Items</th>
              <th>Mode</th>
              <th class="th-num">GST</th>
              <th class="th-num">Total</th>
              <th>Receipt</th>
            </tr>
          </thead>
          <tbody>
            ${invoices
              .map(
                (inv) => `
              <tr>
                <td class="mono"><strong>${esc(inv.bill_number)}</strong></td>
                <td class="mono" style="font-size:12px;color:var(--muted);">${esc(inv.created_at.slice(0, 16))}</td>
                <td>${esc(inv.customer_name)}</td>
                <td><span class="muted">${esc(inv.created_by_name || 'Shop Owner')}</span></td>
                <td>${inv.items?.length || 0}</td>
                <td><span class="tag tag-neutral">${esc(inv.payment_mode)}</span></td>
                <td class="td-num">${inr(inv.tax_amount)}</td>
                <td class="td-num"><strong>${inr(inv.total_amount)}</strong></td>
                <td><button class="btn btn-outline btn-sm btn-view-receipt" data-id="${inv.id}">View</button></td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>`
        : ''
    }
  `;

  const renderProductTiles = () => {
    const q = state.posSearch.trim().toLowerCase();
    const list = state.products.filter((p) => {
      const catMatch = state.posCategory === 'All' || p.category === state.posCategory;
      const textMatch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);
      return catMatch && textMatch;
    });

    const grid = document.getElementById('pos-product-grid');
    if (!list.length) {
      grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;">No matching products in catalog.</div>';
      return;
    }

    grid.innerHTML = list
      .map((p) => {
        const low = p.stock_qty <= p.reorder_level;
        const stockTag = p.stock_qty <= 0 ? 'tag-danger' : low ? 'tag-warning' : 'tag-success';
        return `
          <div class="product-tile ${p.stock_qty <= 0 ? 'out' : ''}" data-pid="${p.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <span class="mono muted" style="font-size:11px;">${esc(p.sku)}</span>
              <span class="tag ${stockTag}">${p.stock_qty} in stock</span>
            </div>
            <strong style="font-size:13px;line-height:1.35;">${esc(p.name)}</strong>
            <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:auto;padding-top:4px;">
              <span class="mono" style="font-weight:700;color:var(--accent);">${inr(p.selling_price)}</span>
              <span class="muted" style="font-size:11px;">GST ${p.gst_rate}%</span>
            </div>
          </div>`;
      })
      .join('');

    grid.querySelectorAll('.product-tile:not(.out)').forEach((tile) => {
      tile.addEventListener('click', () => addToCart(Number(tile.dataset.pid)));
    });
  };

  renderProductTiles();
  renderCart();

  document.getElementById('pos-search').addEventListener('input', (e) => {
    state.posSearch = e.target.value;
    renderProductTiles();
  });

  document.getElementById('pos-cat-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-tab');
    if (!btn) return;
    state.posCategory = btn.dataset.cat;
    document.querySelectorAll('#pos-cat-tabs .seg-tab').forEach((b) => b.classList.toggle('active', b === btn));
    renderProductTiles();
  });

  document.getElementById('pos-discount').addEventListener('input', renderCart);
  document.getElementById('btn-clear-cart').addEventListener('click', () => {
    state.cart = [];
    renderCart();
  });

  const addProdBtn = document.getElementById('btn-add-product');
  if (addProdBtn) addProdBtn.addEventListener('click', openAddProductModal);

  document.getElementById('btn-checkout').addEventListener('click', async () => {
    if (!state.cart.length) return toast('Add items to the bill first.', 'error');
    const customer_id = document.getElementById('pos-customer').value || null;
    const payment_mode = document.getElementById('pos-payment').value;
    const discount = Number(document.getElementById('pos-discount').value || 0);
    try {
      const invoice = await api.createInvoice({
        customer_id,
        payment_mode,
        discount,
        items: state.cart.map((c) => ({ product_id: c.id, qty: c.qty })),
      });
      state.cart = [];
      toast(`Bill ${invoice.bill_number} issued (${inr(invoice.total_amount)})`, 'success');
      showReceiptModal(invoice);
      await renderBilling();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  panel.querySelectorAll('.btn-view-receipt').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inv = invoices.find((i) => i.id === Number(btn.dataset.id));
      if (inv) showReceiptModal(inv);
    });
  });
}

function addToCart(productId) {
  const p = state.products.find((x) => x.id === productId);
  if (!p || p.stock_qty <= 0) return;
  const existing = state.cart.find((c) => c.id === productId);
  if (existing) {
    if (existing.qty >= p.stock_qty) return toast(`Max available stock (${p.stock_qty}) reached.`, 'error');
    existing.qty += 1;
  } else {
    state.cart.push({ ...p, qty: 1 });
  }
  renderCart();
}

function renderCart() {
  const listEl = document.getElementById('pos-cart-list');
  const totalsEl = document.getElementById('pos-totals');
  if (!listEl || !totalsEl) return;

  if (!state.cart.length) {
    listEl.innerHTML = '<div class="empty-state">Select products from the catalog to start a bill.</div>';
    totalsEl.innerHTML = `
      <div class="totals-line"><span>Subtotal</span><span class="mono">₹0</span></div>
      <div class="totals-line"><span>GST</span><span class="mono">₹0</span></div>
      <div class="totals-grand"><span>Total Payable</span><span class="mono">₹0</span></div>`;
    return;
  }

  let sub = 0;
  let gst = 0;
  listEl.innerHTML = state.cart
    .map((c) => {
      const lineSub = c.selling_price * c.qty;
      const lineGst = lineSub * (c.gst_rate / 100);
      sub += lineSub;
      gst += lineGst;
      return `
        <div class="cart-row">
          <div>
            <strong>${esc(c.name)}</strong>
            <div class="muted mono" style="font-size:11px;">${inr(c.selling_price)} + ${c.gst_rate}% GST</div>
          </div>
          <div class="qty-controls">
            <button class="qty-btn" data-act="dec" data-id="${c.id}">-</button>
            <span class="mono">${c.qty}</span>
            <button class="qty-btn" data-act="inc" data-id="${c.id}">+</button>
          </div>
          <strong class="mono">${inr(lineSub + lineGst)}</strong>
          <button class="btn-icon" data-act="rem" data-id="${c.id}" aria-label="Remove item">${icons.close()}</button>
        </div>`;
    })
    .join('');

  const discount = Number(document.getElementById('pos-discount')?.value || 0);
  const grand = Math.max(0, sub + gst - discount);
  totalsEl.innerHTML = `
    <div class="totals-line"><span>Subtotal</span><span class="mono">${inr(sub)}</span></div>
    <div class="totals-line"><span>GST Tax</span><span class="mono">${inr(gst)}</span></div>
    ${discount > 0 ? `<div class="totals-line"><span>Discount</span><span class="mono">-${inr(discount)}</span></div>` : ''}
    <div class="totals-grand"><span>Total Payable</span><span class="mono">${inr(grand)}</span></div>`;

  listEl.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      const item = state.cart.find((c) => c.id === id);
      if (!item) return;
      if (btn.dataset.act === 'inc') {
        if (item.qty < item.stock_qty) item.qty += 1;
        else toast('Reached available stock limit', 'error');
      } else if (btn.dataset.act === 'dec') {
        item.qty -= 1;
        if (item.qty <= 0) state.cart = state.cart.filter((c) => c.id !== id);
      } else if (btn.dataset.act === 'rem') {
        state.cart = state.cart.filter((c) => c.id !== id);
      }
      renderCart();
    });
  });
}

function showReceiptModal(inv) {
  openModal(
    `Tax Invoice ${inv.bill_number}`,
    `
    <div class="receipt-box">
      <div style="text-align:center;margin-bottom:10px;">
        <strong>SMARTLEDGER RETAIL STORE</strong><br/>
        Bill No: ${esc(inv.bill_number)} · ${esc(inv.created_at)}<br/>
        Customer: ${esc(inv.customer_name)} · Mode: ${esc(inv.payment_mode)}
      </div>
      <hr style="border:none;border-top:1px dashed var(--border-strong);margin:8px 0;"/>
      ${(inv.items || [])
        .map(
          (it) =>
            `<div style="display:flex;justify-content:space-between;"><span>${esc(it.product_name)} × ${it.qty}</span><span>${inr(it.line_total)}</span></div>`
        )
        .join('')}
      <hr style="border:none;border-top:1px dashed var(--border-strong);margin:8px 0;"/>
      <div style="display:flex;justify-content:space-between;"><span>Subtotal</span><span>${inr(inv.subtotal)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>GST Tax</span><span>${inr(inv.tax_amount)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Discount</span><span>-${inr(inv.discount)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:700;font-size:14px;margin-top:6px;">
        <span>GRAND TOTAL</span><span>${inr(inv.total_amount)}</span>
      </div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px;">
      <button class="btn btn-primary" onclick="window.print()">${icons.print()} Print Receipt</button>
    </div>`
  );
}

function openAddProductModal() {
  openModal(
    'Add Inventory Item',
    `
    <form id="form-new-product" class="form-grid">
      <div class="form-group"><label>SKU Code</label><input name="sku" required placeholder="SKU-111" class="mono" /></div>
      <div class="form-group"><label>Category</label><input name="category" value="Groceries" /></div>
      <div class="form-group form-full"><label>Product Name</label><input name="name" required placeholder="e.g. Organic Sugar 1 kg" /></div>
      <div class="form-group"><label>Cost Price (₹)</label><input type="number" step="0.01" name="cost_price" required class="mono" /></div>
      <div class="form-group"><label>Selling Price (₹)</label><input type="number" step="0.01" name="selling_price" required class="mono" /></div>
      <div class="form-group"><label>GST %</label><input type="number" step="0.5" name="gst_rate" value="5" class="mono" /></div>
      <div class="form-group"><label>Opening Stock</label><input type="number" name="stock_qty" value="25" class="mono" /></div>
      <div class="form-full"><button class="btn btn-primary" type="submit" style="width:100%;">Save Inventory Item</button></div>
    </form>`
  );

  document.getElementById('form-new-product').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api.createProduct(Object.fromEntries(fd.entries()));
      closeModal();
      toast('Product added to inventory', 'success');
      await renderBilling();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

/* ==================== 2B. EMPLOYEE BILL HISTORY ==================== */
async function renderBillHistory() {
  const panel = document.getElementById('tab-bill-history');
  const invoices = await api.getInvoices(100, {
    q: state.billHistorySearch,
    mine: state.billHistoryMine,
  });

  const totalValue = invoices.reduce((s, inv) => s + Number(inv.total_amount || 0), 0);

  panel.innerHTML = `
    <div class="metric-strip" style="grid-template-columns:repeat(2,minmax(0,1fr));">
      <div class="metric-cell">
        <span class="eyebrow">${state.billHistoryMine ? 'Bills Issued by You' : 'Shop Bills Shown'}</span>
        <span class="metric-val mono">${invoices.length}</span>
        <span class="muted" style="font-size:12px;">Matching current filter</span>
      </div>
      <div class="metric-cell">
        <span class="eyebrow">Total Billed Amount</span>
        <span class="metric-val mono text-positive">${inr(totalValue)}</span>
        <span class="muted" style="font-size:12px;">Includes GST tax</span>
      </div>
    </div>

    <div class="panel">
      <div class="section-head">
        <div>
          <div class="section-title">Completed Bills &amp; Receipts</div>
          <div class="section-sub">Search by bill number, customer name, or staff name</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <input type="search" id="hist-search" value="${esc(state.billHistorySearch)}" placeholder="Search INV-1009, customer..." style="width:220px;" />
          <div class="seg-tabs" id="hist-scope-tabs">
            <button type="button" class="seg-tab ${!state.billHistoryMine ? 'active' : ''}" data-mine="false">All Bills</button>
            <button type="button" class="seg-tab ${state.billHistoryMine ? 'active' : ''}" data-mine="true">My Bills</button>
          </div>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Bill No.</th>
              <th>Timestamp</th>
              <th>Customer</th>
              <th>Billed By</th>
              <th>Items</th>
              <th>Mode</th>
              <th class="th-num">GST</th>
              <th class="th-num">Total</th>
              <th>Receipt</th>
            </tr>
          </thead>
          <tbody>
            ${
              invoices.length
                ? invoices
                    .map(
                      (inv) => `
                  <tr>
                    <td class="mono"><strong>${esc(inv.bill_number)}</strong></td>
                    <td class="mono" style="font-size:12px;color:var(--muted);">${esc(inv.created_at.slice(0, 16))}</td>
                    <td>${esc(inv.customer_name)}</td>
                    <td><span class="muted">${esc(inv.created_by_name || 'Shop Owner')}</span></td>
                    <td>${inv.items?.length || 0}</td>
                    <td><span class="tag tag-neutral">${esc(inv.payment_mode)}</span></td>
                    <td class="td-num">${inr(inv.tax_amount)}</td>
                    <td class="td-num"><strong>${inr(inv.total_amount)}</strong></td>
                    <td><button class="btn btn-outline btn-sm btn-hist-receipt" data-id="${inv.id}">View / Print</button></td>
                  </tr>`
                    )
                    .join('')
                : '<tr><td colspan="9"><div class="empty-state">No bills match your search filter.</div></td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  let searchTimer = null;
  document.getElementById('hist-search').addEventListener('input', (e) => {
    state.billHistorySearch = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderBillHistory(), 180);
  });

  document.getElementById('hist-scope-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-tab');
    if (!btn) return;
    state.billHistoryMine = btn.dataset.mine === 'true';
    renderBillHistory();
  });

  panel.querySelectorAll('.btn-hist-receipt').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inv = invoices.find((i) => i.id === Number(btn.dataset.id));
      if (inv) showReceiptModal(inv);
    });
  });
}

/* ==================== 3. BILLS & MAINTENANCE ==================== */
async function renderMaintenance() {
  const panel = document.getElementById('tab-maintenance');
  const bills = await api.getMaintenanceBills(state.month);

  const paidTotal = bills.filter((b) => b.status === 'paid').reduce((s, b) => s + b.amount, 0);
  const pendingTotal = bills.filter((b) => b.status === 'pending').reduce((s, b) => s + b.amount, 0);

  const filteredBills =
    state.maintFilter === 'all' ? bills : bills.filter((b) => b.status === state.maintFilter);

  panel.innerHTML = `
    <div class="metric-strip">
      <div class="metric-cell">
        <span class="eyebrow">Total Maintenance (${esc(state.month)})</span>
        <span class="metric-val mono">${inr(paidTotal + pendingTotal)}</span>
        <span class="muted" style="font-size:12px;">${bills.length} bill(s) recorded</span>
      </div>
      <div class="metric-cell">
        <span class="eyebrow">Cleared &amp; Paid</span>
        <span class="metric-val mono text-positive">${inr(paidTotal)}</span>
        <span class="muted" style="font-size:12px;">Posted to P&amp;L expenses</span>
      </div>
      <div class="metric-cell">
        <span class="eyebrow">Pending Dues</span>
        <span class="metric-val mono text-danger">${inr(pendingTotal)}</span>
        <span class="muted" style="font-size:12px;">Awaiting payment</span>
      </div>
    </div>

    <div class="split-workbench">
      <div class="panel">
        <div class="section-head">
          <div>
            <div class="section-title">Record Bill or Expense</div>
            <div class="section-sub">Manual entry or extract directly from receipt</div>
          </div>
          <button class="btn btn-dark btn-sm" id="btn-ai-scan-bill">${icons.scan()} Scan Receipt</button>
        </div>

        <form id="form-maint" class="form-grid">
          <div class="form-group form-full"><label>Bill Title</label><input id="m-title" name="title" required placeholder="e.g. BESCOM Electricity Bill" /></div>
          <div class="form-group">
            <label>Category</label>
            <select id="m-category" name="category">
              <option>Rent</option><option>Electricity</option><option>Water</option>
              <option>Internet</option><option>Repairs</option><option>Supplies</option><option>Other</option>
            </select>
          </div>
          <div class="form-group"><label>Vendor</label><input id="m-vendor" name="vendor" placeholder="Vendor / Provider" /></div>
          <div class="form-group"><label>Amount (₹)</label><input id="m-amount" type="number" step="0.01" name="amount" required class="mono" /></div>
          <div class="form-group"><label>Due Date</label><input id="m-due" type="date" name="due_date" value="${esc(state.month)}-15" class="mono" /></div>
          <div class="form-group">
            <label>Status</label>
            <select id="m-status" name="status"><option value="pending">Pending</option><option value="paid">Paid</option></select>
          </div>
          <div class="form-group">
            <label>Recurring Monthly</label>
            <select id="m-recurring" name="is_recurring"><option value="true">Yes (Monthly)</option><option value="false">No (One-time)</option></select>
          </div>
          <div class="form-group form-full"><label>Notes</label><input id="m-notes" name="notes" placeholder="Optional meter reading or bill reference" /></div>
          <input type="hidden" id="m-ai-flag" name="ai_extracted" value="false" />
          <div class="form-full"><button class="btn btn-primary" type="submit" style="width:100%;">Save Maintenance Bill</button></div>
        </form>
      </div>

      <div class="panel">
        <div class="section-head">
          <div>
            <div class="section-title">Maintenance Ledger — ${esc(state.month)}</div>
            <div class="section-sub">Utilities, shop rent, repairs, and synced payroll</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <div class="seg-tabs" id="maint-filter-tabs">
              ${['all', 'pending', 'paid']
                .map(
                  (f) =>
                    `<button type="button" class="seg-tab ${state.maintFilter === f ? 'active' : ''}" data-filter="${f}">${f.charAt(0).toUpperCase() + f.slice(1)}</button>`
                )
                .join('')}
            </div>
            <button class="btn btn-outline btn-sm" id="btn-clone-recurring">${icons.refresh()} Clone Recurring</button>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Bill &amp; Vendor</th><th>Category</th><th class="th-num">Amount</th><th>Due Date</th><th>Status</th><th>Action</th></tr>
            </thead>
            <tbody>
              ${
                filteredBills.length
                  ? filteredBills
                      .map(
                        (b) => `
                  <tr>
                    <td>
                      <strong>${esc(b.title)}</strong>
                      ${b.ai_extracted ? '<span class="tag tag-neutral" style="margin-left:4px;">Scanned</span>' : ''}
                      <div class="muted" style="font-size:11.5px;">${esc(b.vendor)}</div>
                    </td>
                    <td>${esc(b.category)}</td>
                    <td class="td-num"><strong>${inr(b.amount)}</strong></td>
                    <td class="mono" style="font-size:12px;">${esc(b.due_date)}</td>
                    <td><span class="tag ${b.status === 'paid' ? 'tag-success' : 'tag-warning'}">${esc(b.status)}</span></td>
                    <td>
                      <div style="display:flex;gap:6px;align-items:center;">
                        ${
                          b.status === 'pending'
                            ? `<button class="btn btn-primary btn-sm btn-pay-maint" data-id="${b.id}">Mark Paid</button>`
                            : `<span class="muted mono" style="font-size:11px;">${esc(b.paid_date || '')}</span>`
                        }
                        <button class="btn-icon btn-del-maint" data-id="${b.id}" title="Delete bill" aria-label="Delete bill">${icons.trash()}</button>
                      </div>
                    </td>
                  </tr>`
                      )
                      .join('')
                  : '<tr><td colspan="6"><div class="empty-state">No maintenance bills match this filter.</div></td></tr>'
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('maint-filter-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-tab');
    if (!btn) return;
    state.maintFilter = btn.dataset.filter;
    renderMaintenance();
  });

  document.getElementById('form-maint').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());
    payload.is_recurring = payload.is_recurring === 'true';
    payload.ai_extracted = payload.ai_extracted === 'true';
    payload.billing_month = state.month;
    try {
      await api.createMaintenanceBill(payload);
      toast('Maintenance bill saved', 'success');
      await renderMaintenance();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('btn-clone-recurring').addEventListener('click', async () => {
    try {
      const res = await api.cloneRecurringBills(state.month);
      toast(`Cloned ${res.created_count} recurring bill(s) for ${state.month}`, 'success');
      await renderMaintenance();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  panel.querySelectorAll('.btn-pay-maint').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.payMaintenanceBill(Number(btn.dataset.id));
        toast('Bill marked as paid', 'success');
        await renderMaintenance();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  panel.querySelectorAll('.btn-del-maint').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.deleteMaintenanceBill(Number(btn.dataset.id));
        toast('Bill removed', 'info');
        await renderMaintenance();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  document.getElementById('btn-ai-scan-bill').addEventListener('click', openAiReceiptScannerModal);
}

function openAiReceiptScannerModal() {
  openModal(
    'Scan Receipt or Utility Bill',
    `
    <p class="muted" style="margin-bottom:12px;">
      Paste bill/SMS text or upload a bill image. Extracted details will populate the bill form for your review.
    </p>
    <div class="form-group" style="margin-bottom:12px;">
      <label for="scan-file">Bill Image (Optional — uses Gemini Vision when API key is configured)</label>
      <input type="file" id="scan-file" accept="image/*" />
    </div>
    <div class="form-group" style="margin-bottom:14px;">
      <label for="scan-text">Receipt or SMS Text</label>
      <textarea id="scan-text" rows="5" placeholder="Example:
BESCOM Electricity Bill
Bill Date: 2026-12-11
Units Consumed: 412 kWh
Total Payable Amount: Rs. 3,450.00"></textarea>
    </div>
    <div style="display:flex;gap:8px;justify-content:space-between;">
      <button class="btn btn-outline" type="button" id="btn-fill-sample">Insert Sample Text</button>
      <button class="btn btn-primary" type="button" id="btn-run-scan">${icons.scan()} Extract Bill Fields</button>
    </div>`
  );

  document.getElementById('btn-fill-sample').addEventListener('click', () => {
    document.getElementById('scan-text').value =
      'ACT Fibernet Broadband Invoice\nDate: 2026-12-12\nPlan: Shop Business 200Mbps\nTotal Amount Payable: ₹1,199.00';
  });

  document.getElementById('btn-run-scan').addEventListener('click', async () => {
    const text = document.getElementById('scan-text').value;
    const fileInput = document.getElementById('scan-file');
    let imageBase64 = '';
    let mimeType = 'image/jpeg';

    if (fileInput.files?.[0]) {
      const file = fileInput.files[0];
      mimeType = file.type || 'image/jpeg';
      imageBase64 = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(file);
      });
    }

    try {
      const { extracted, source } = await api.parseReceipt({ text, imageBase64, mimeType });
      closeModal();
      document.getElementById('m-title').value = extracted.title || '';
      document.getElementById('m-vendor').value = extracted.vendor || '';
      document.getElementById('m-category').value = extracted.category || 'Other';
      document.getElementById('m-amount').value = extracted.amount || 0;
      document.getElementById('m-due').value = extracted.due_date || '';
      document.getElementById('m-notes').value = extracted.notes || '';
      document.getElementById('m-ai-flag').value = 'true';
      toast(`Extracted fields via ${source}. Review and save.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

/* ==================== 4. STAFF & ATTENDANCE PAYROLL ==================== */
async function renderPayroll() {
  const panel = document.getElementById('tab-payroll');
  const [employees, attendanceRows, payrollRows, advances] = await Promise.all([
    api.getEmployees(state.month),
    api.getAttendanceByDate(state.attendanceDate),
    api.getPayroll(state.month),
    api.getAdvances(),
  ]);

  const totalNetPayroll = payrollRows.reduce((s, r) => s + Number(r.net_salary || 0), 0);
  const unsettledAdvances = advances.filter((a) => !a.is_deducted).reduce((s, a) => s + a.amount, 0);

  panel.innerHTML = `
    <div class="metric-strip">
      <div class="metric-cell">
        <span class="eyebrow">Active Shop Staff</span>
        <span class="metric-val mono">${employees.length}</span>
        <span class="muted" style="font-size:12px;">Monthly &amp; daily wage staff</span>
      </div>
      <div class="metric-cell">
        <span class="eyebrow">Attendance Payroll (${esc(state.month)})</span>
        <span class="metric-val mono text-positive">${inr(totalNetPayroll)}</span>
        <span class="muted" style="font-size:12px;">Includes overtime minus advances</span>
      </div>
      <div class="metric-cell">
        <span class="eyebrow">Unsettled Advances</span>
        <span class="metric-val mono text-danger">${inr(unsettledAdvances)}</span>
        <span class="muted" style="font-size:12px;">Auto-deducted upon payout</span>
      </div>
    </div>

    <div class="panel" style="margin-bottom:20px;">
      <div class="section-head">
        <div>
          <div class="section-title">Daily Attendance Register</div>
          <div class="section-sub">Log Present, Half-Day, Absent, Paid Leave, and Overtime hours</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <input type="date" id="att-date" value="${esc(state.attendanceDate)}" class="mono" style="width:155px;" />
          <button class="btn btn-outline btn-sm" id="btn-mark-all-present">${icons.check()} Mark All Present</button>
          <button class="btn btn-primary btn-sm" id="btn-add-emp">${icons.plus()} Add Staff</button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Employee</th>
              <th>Role &amp; Pay Type</th>
              <th>Status</th>
              <th>Overtime (hrs)</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${attendanceRows
              .map((row) => {
                const st = row.log?.status || '';
                const ot = row.log?.overtime_hours ?? 0;
                return `
                  <tr data-emp-row="${row.employee_id}">
                    <td><strong>${esc(row.name)}</strong></td>
                    <td><span class="muted">${esc(row.role)} · ${esc(row.pay_type)}</span></td>
                    <td>
                      <div class="att-group" data-emp="${row.employee_id}">
                        ${[
                          ['present', 'Present'],
                          ['half_day', 'Half-Day'],
                          ['absent', 'Absent'],
                          ['paid_leave', 'Paid Leave'],
                        ]
                          .map(
                            ([code, label]) =>
                              `<button type="button" class="att-btn ${st === code ? `active-${code}` : ''}" data-status="${code}">${label}</button>`
                          )
                          .join('')}
                      </div>
                    </td>
                    <td style="width:105px;">
                      <input type="number" step="0.5" min="0" class="att-ot mono" data-emp="${row.employee_id}" value="${ot}" />
                    </td>
                    <td>
                      <button class="btn btn-outline btn-sm btn-save-att" data-emp="${row.employee_id}" data-selected="${esc(st || 'present')}">Save</button>
                    </td>
                  </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel" style="margin-bottom:20px;">
      <div class="section-head">
        <div>
          <div class="section-title">Monthly Salary Sheet — ${esc(state.month)}</div>
          <div class="section-sub">Settlement automatically posts a Staff Payroll entry into Monthly Maintenance</div>
        </div>
        <button class="btn btn-dark btn-sm" id="btn-gen-payroll">${icons.refresh()} Recalculate Monthly Sheet</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Staff Member</th>
              <th>Attendance (P/H/A/L)</th>
              <th class="th-num">Eff. Days</th>
              <th class="th-num">Base Earned</th>
              <th class="th-num">Overtime</th>
              <th class="th-num">Advances</th>
              <th class="th-num">Net Salary</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${payrollRows
              .map(
                (r) => `
              <tr>
                <td>
                  <strong>${esc(r.employee_name)}</strong>
                  <div class="muted" style="font-size:11.5px;">${esc(r.role)} · ${esc(r.pay_type)}</div>
                </td>
                <td class="mono" style="font-size:12px;">${r.present_days}P · ${r.half_days}H · ${r.absent_days}A · ${r.paid_leaves}L</td>
                <td class="td-num"><strong>${r.effective_days}</strong></td>
                <td class="td-num">${inr(r.gross_salary)}</td>
                <td class="td-num">${inr(r.overtime_pay)} <span class="muted">(${r.overtime_hours}h)</span></td>
                <td class="td-num text-danger">-${inr(r.advances_deducted)}</td>
                <td class="td-num"><strong class="text-positive">${inr(r.net_salary)}</strong></td>
                <td><span class="tag ${r.status === 'paid' ? 'tag-success' : r.status === 'pending' ? 'tag-warning' : 'tag-neutral'}">${esc(r.status)}</span></td>
                <td>
                  <div style="display:flex;gap:6px;">
                    ${
                      r.status === 'pending' && r.id
                        ? `<button class="btn btn-primary btn-sm btn-pay-payroll" data-id="${r.id}">Pay &amp; Sync</button>`
                        : ''
                    }
                    <button class="btn btn-outline btn-sm btn-payslip" data-emp="${r.employee_id}">Payslip</button>
                  </div>
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="section-head">
          <div>
            <div class="section-title">Issue Salary Advance</div>
            <div class="section-sub">Mid-month cash advances auto-deduct at payout</div>
          </div>
        </div>
        <form id="form-advance" class="form-grid">
          <div class="form-group">
            <label>Employee</label>
            <select name="employee_id" required>
              ${employees.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group"><label>Amount (₹)</label><input type="number" name="amount" min="1" required class="mono" /></div>
          <div class="form-group"><label>Date</label><input type="date" name="date" value="${esc(state.attendanceDate)}" class="mono" /></div>
          <div class="form-group"><label>Reason / Note</label><input name="note" placeholder="e.g. Medical / Personal" /></div>
          <div class="form-full"><button class="btn btn-primary" type="submit" style="width:100%;">Record Salary Advance</button></div>
        </form>
      </div>

      <div class="panel">
        <div class="section-head">
          <div>
            <div class="section-title">Advance Ledger</div>
            <div class="section-sub">Recent advances and settlement status</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Employee</th><th>Date</th><th class="th-num">Amount</th><th>Status</th></tr></thead>
            <tbody>
              ${
                advances.length
                  ? advances
                      .slice(0, 8)
                      .map(
                        (a) => `
                    <tr>
                      <td><strong>${esc(a.employee_name)}</strong><div class="muted" style="font-size:11.5px;">${esc(a.note)}</div></td>
                      <td class="mono" style="font-size:12px;">${esc(a.date)}</td>
                      <td class="td-num">${inr(a.amount)}</td>
                      <td><span class="tag ${a.is_deducted ? 'tag-success' : 'tag-warning'}">${a.is_deducted ? 'Deducted' : 'Pending'}</span></td>
                    </tr>`
                      )
                      .join('')
                  : '<tr><td colspan="4"><div class="empty-state">No salary advances recorded.</div></td></tr>'
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('att-date').addEventListener('change', async (e) => {
    state.attendanceDate = e.target.value;
    await renderPayroll();
  });

  document.getElementById('btn-mark-all-present').addEventListener('click', async () => {
    await api.bulkAttendance(state.attendanceDate, 'present');
    toast(`All staff marked Present for ${state.attendanceDate}`, 'success');
    await renderPayroll();
  });

  panel.querySelectorAll('.att-group .att-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const empId = btn.parentElement.dataset.emp;
      const status = btn.dataset.status;
      btn.parentElement.querySelectorAll('.att-btn').forEach((b) => {
        b.className = 'att-btn';
      });
      btn.classList.add(`active-${status}`);
      const saveBtn = panel.querySelector(`.btn-save-att[data-emp="${empId}"]`);
      if (saveBtn) saveBtn.dataset.selected = status;
    });
  });

  panel.querySelectorAll('.btn-save-att').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const empId = Number(btn.dataset.emp);
      const status = btn.dataset.selected || 'present';
      const ot = Number(panel.querySelector(`.att-ot[data-emp="${empId}"]`)?.value || 0);
      try {
        await api.saveAttendance({
          employee_id: empId,
          date: state.attendanceDate,
          status,
          overtime_hours: ot,
        });
        toast('Attendance saved & salary recalculated', 'success');
        await renderPayroll();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  document.getElementById('btn-gen-payroll').addEventListener('click', async () => {
    await api.generatePayroll(state.month);
    toast(`Monthly payroll sheet updated for ${state.month}`, 'success');
    await renderPayroll();
  });

  panel.querySelectorAll('.btn-pay-payroll').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.payPayroll(Number(btn.dataset.id));
        toast('Salary paid & synced to Monthly Maintenance', 'success');
        await renderPayroll();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  panel.querySelectorAll('.btn-payslip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rec = payrollRows.find((r) => r.employee_id === Number(btn.dataset.emp));
      if (rec) showPayslipModal(rec);
    });
  });

  document.getElementById('form-advance').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api.createAdvance(Object.fromEntries(fd.entries()));
      toast('Salary advance recorded', 'success');
      await renderPayroll();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  document.getElementById('btn-add-emp').addEventListener('click', openAddEmployeeModal);
}

function showPayslipModal(rec) {
  openModal(
    `Payslip — ${rec.employee_name} (${rec.month_year})`,
    `
    <div class="receipt-box">
      <div style="text-align:center;margin-bottom:10px;">
        <strong>SMARTLEDGER PAYSLIP</strong><br/>
        Period: ${esc(rec.month_year)} · Status: ${esc(rec.status).toUpperCase()}
      </div>
      <hr style="border:none;border-top:1px dashed var(--border-strong);margin:8px 0;"/>
      <div>Employee: <strong>${esc(rec.employee_name)}</strong> (${esc(rec.role)})</div>
      <div>Pay Structure: ${esc(rec.pay_type)} (Base: ${inr(rec.base_pay)})</div>
      <div>Attendance: ${rec.present_days} Present · ${rec.half_days} Half-Day · ${rec.absent_days} Absent · ${rec.paid_leaves} Paid Leave</div>
      <div>Effective Payable Days: <strong>${rec.effective_days}</strong></div>
      <hr style="border:none;border-top:1px dashed var(--border-strong);margin:8px 0;"/>
      <div style="display:flex;justify-content:space-between;"><span>Attendance Earned Salary</span><span>${inr(rec.gross_salary)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Overtime Pay (${rec.overtime_hours} hrs)</span><span>+${inr(rec.overtime_pay)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>Advances Deducted</span><span>-${inr(rec.advances_deducted)}</span></div>
      <hr style="border:none;border-top:1px dashed var(--border-strong);margin:8px 0;"/>
      <div style="display:flex;justify-content:space-between;font-weight:700;font-size:14px;">
        <span>NET PAYABLE SALARY</span><span>${inr(rec.net_salary)}</span>
      </div>
    </div>
    <div style="display:flex;justify-content:flex-end;margin-top:14px;">
      <button class="btn btn-primary" onclick="window.print()">${icons.print()} Print Payslip</button>
    </div>`
  );
}

function openAddEmployeeModal() {
  openModal(
    'Add Staff Member',
    `
    <form id="form-new-emp" class="form-grid">
      <div class="form-group"><label>Full Name</label><input name="name" required placeholder="e.g. Karthik R" /></div>
      <div class="form-group"><label>Phone</label><input name="phone" placeholder="9876543210" class="mono" /></div>
      <div class="form-group"><label>Role</label><input name="role" value="Sales Associate" /></div>
      <div class="form-group">
        <label>Pay Structure</label>
        <select name="pay_type"><option value="monthly">Monthly Salary</option><option value="daily">Daily Wage</option></select>
      </div>
      <div class="form-group"><label>Base Pay (₹)</label><input type="number" name="base_pay" required placeholder="12000 or 500" class="mono" /></div>
      <div class="form-group"><label>Overtime Rate (₹/hr)</label><input type="number" name="overtime_rate" value="90" class="mono" /></div>
      <div class="form-group"><label>Paid Leaves / Month</label><input type="number" name="allowed_paid_leaves" value="2" class="mono" /></div>
      <div class="form-group"><label>4-Digit Check-In PIN</label><input name="pin_code" maxlength="4" value="4444" class="mono" /></div>
      <div class="form-full"><button class="btn btn-primary" type="submit" style="width:100%;">Save Staff Member</button></div>
    </form>`
  );

  document.getElementById('form-new-emp').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api.createEmployee(Object.fromEntries(fd.entries()));
      closeModal();
      toast('Staff member added', 'success');
      await renderPayroll();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

/* ==================== 5. FINANCIAL ASSISTANT ==================== */
async function renderAiAssistant() {
  const panel = document.getElementById('tab-ai');
  const insights = await api.getAiInsights(state.month);

  const quickPrompts = [
    'What is my net profit this month?',
    'How much total staff salary do I owe this month?',
    'Show Ramesh attendance and salary details',
    'Which items are low on stock?',
    'What are my pending maintenance bills?',
    'Forecast next month revenue and profit',
  ];

  panel.innerHTML = `
    <div class="assistant-layout">
      <div class="panel">
        <div class="section-head">
          <div>
            <div class="section-title">Shop Data Q&amp;A</div>
            <div class="section-sub">Answers are computed directly from your SQLite shop ledger</div>
          </div>
          <span class="tag tag-neutral">${insights.gemini_configured ? 'Gemini 2.5 Flash' : 'Local SQL Analyst'}</span>
        </div>

        <div class="chat-box" id="ai-chat-box">
          ${state.chatHistory
            .map(
              (m) => `
            <div class="chat-entry ${esc(m.role)}">
              <span class="chat-meta">${esc(m.meta || (m.role === 'user' ? 'Shop Owner' : 'SmartLedger Analyst'))}</span>
              <div class="chat-bubble">${esc(m.text)}</div>
            </div>`
            )
            .join('')}
          ${
            state.chatLoading
              ? '<div class="chat-entry bot"><span class="chat-meta">SmartLedger Analyst</span><div class="chat-bubble muted">Querying shop ledger...</div></div>'
              : ''
          }
        </div>

        <form id="form-ai-ask" style="display:flex;gap:8px;">
          <input id="ai-input" placeholder="Ask about profit, staff salaries, attendance, bills, or inventory..." required ${state.chatLoading ? 'disabled' : ''} />
          <button class="btn btn-primary" type="submit" ${state.chatLoading ? 'disabled' : ''}>Ask</button>
        </form>
      </div>

      <div>
        <div class="panel" style="margin-bottom:20px;">
          <div class="section-head" style="margin-bottom:10px;">
            <div>
              <div class="section-title">Common Ledger Queries</div>
              <div class="section-sub">Click any question to run it</div>
            </div>
          </div>
          <div class="prompt-list">
            ${quickPrompts
              .map(
                (p) => `
              <button type="button" class="prompt-item" data-q="${esc(p)}">
                <span>${esc(p)}</span>
                <span class="muted">${icons.arrowRight()}</span>
              </button>`
              )
              .join('')}
          </div>
        </div>

        <div class="panel">
          <div class="section-head" style="margin-bottom:10px;">
            <div>
              <div class="section-title">OLS Forecast (${esc(insights.forecast.target_month)})</div>
              <div class="section-sub">${esc(insights.forecast.model)}</div>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;font-size:13px;">
            <div style="display:flex;justify-content:space-between;">
              <span class="muted">Projected Revenue</span>
              <strong class="mono">${inr(insights.forecast.predicted_revenue)}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;">
              <span class="muted">Projected Maintenance &amp; Payroll</span>
              <strong class="mono">${inr(insights.forecast.predicted_operating_expenses)}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;padding-top:8px;border-top:1px solid var(--border);">
              <span>Expected Net Profit</span>
              <strong class="mono text-positive">${inr(insights.forecast.predicted_net_profit)}</strong>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const chatBox = document.getElementById('ai-chat-box');
  chatBox.scrollTop = chatBox.scrollHeight;

  const submitQuestion = async (question) => {
    if (state.chatLoading) return;
    state.chatHistory.push({ role: 'user', meta: 'Shop Owner', text: question });
    state.chatLoading = true;
    await renderAiAssistant();
    try {
      const res = await api.askAi(question, state.month);
      const engineLabel = res.engine === 'gemini-2.5-flash' ? 'Gemini 2.5 Flash' : 'Local SQL Analyst';
      state.chatHistory.push({ role: 'bot', meta: engineLabel, text: res.answer });
    } catch (err) {
      state.chatHistory.push({ role: 'bot', meta: 'System', text: `Error: ${err.message}` });
    } finally {
      state.chatLoading = false;
    }
    await renderAiAssistant();
  };

  panel.querySelectorAll('.prompt-item').forEach((item) => {
    item.addEventListener('click', () => submitQuestion(item.dataset.q));
  });

  document.getElementById('form-ai-ask').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = document.getElementById('ai-input').value.trim();
    if (q) submitQuestion(q);
  });
}

/* ==================== AUTH & SESSION UI ==================== */
function updateLoginModeUI() {
  const isOwnerMode = state.loginMode === 'owner';
  document.querySelectorAll('#auth-mode-tabs .seg-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === state.loginMode);
  });
  document.getElementById('login-pin-label').textContent = isOwnerMode
    ? 'Owner Security PIN'
    : '4-Digit Employee PIN';
  document.getElementById('auth-mode-desc').innerHTML = isOwnerMode
    ? 'Owner access unlocks <strong>Income &amp; Ledger</strong>, <strong>Monthly Maintenance</strong>, <strong>Staff &amp; Payroll</strong>, and the <strong>Financial Assistant</strong>.'
    : 'Employee access is restricted strictly to <strong>Counter Billing</strong> and <strong>Bill History</strong>. Cost prices, maintenance bills, payroll, and P&amp;L reports remain hidden.';
  document.getElementById('login-hint').innerHTML = isOwnerMode
    ? 'Default Demo Owner PIN: <span class="mono">0000</span>'
    : 'Demo Employee PINs: <span class="mono">1111</span> (Ramesh), <span class="mono">2222</span> (Priya), <span class="mono">3333</span> (Suresh)';
  document.getElementById('login-error').classList.add('hidden');
}

function showAuthGate() {
  state.user = null;
  state.cart = [];
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('auth-gate').classList.remove('hidden');
  updateLoginModeUI();
  const pinInput = document.getElementById('login-pin');
  if (pinInput) {
    pinInput.value = '';
    pinInput.focus();
  }
}

async function applyAuthenticatedUser(user) {
  state.user = user;
  const isEmployee = user.role === 'employee';

  document.getElementById('auth-gate').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');

  document.querySelectorAll('[data-owner-only="true"]').forEach((el) => {
    el.classList.toggle('hidden', isEmployee);
  });
  document.querySelectorAll('[data-employee-nav="true"]').forEach((el) => {
    el.classList.toggle('hidden', !isEmployee);
  });

  document.getElementById('month-picker-wrap').classList.toggle('hidden', isEmployee);
  document.getElementById('engine-status-wrap').classList.toggle('hidden', isEmployee);
  document.getElementById('btn-emp-switch').classList.toggle('hidden', !isEmployee);

  document.getElementById('nav-billing-label').textContent = isEmployee ? 'Counter Billing' : 'Counter POS & Stock';
  document.getElementById('sidebar-role-sub').textContent = isEmployee ? 'Counter Billing Terminal' : 'Retail Accounts & POS';
  document.getElementById('nav-section-label').textContent = isEmployee ? 'Counter Access' : 'Workspace';
  document.getElementById('user-display-name').textContent = user.display_name;
  document.getElementById('user-role-label').textContent = isEmployee
    ? `${user.role_title} · Billing Only`
    : 'Shop Owner · Full Access';

  if (!isEmployee) {
    try {
      const health = await api.health();
      document.getElementById('ai-engine-badge').textContent = health.gemini_configured
        ? 'Gemini 2.5 + Local ML'
        : 'Local JS Ledger Engine';
    } catch {
      document.getElementById('ai-engine-badge').textContent = 'Engine Offline';
      document.getElementById('ai-status-dot').style.background = '#b91c1c';
    }
  }

  await switchTab(isEmployee ? 'billing' : 'dashboard');
}

async function handleLogout() {
  try {
    await api.logout();
  } catch {
    // ignore
  }
  setToken('');
  showAuthGate();
}

/* ==================== BOOTSTRAP ==================== */
async function init() {
  hydrateStaticIcons();
  setUnauthorizedHandler(() => {
    showAuthGate();
  });

  const monthInput = document.getElementById('global-month');
  monthInput.value = state.month;
  monthInput.addEventListener('change', async (e) => {
    state.month = e.target.value || state.month;
    await renderActiveTab();
  });

  document.getElementById('auth-mode-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-tab');
    if (!btn) return;
    state.loginMode = btn.dataset.mode;
    updateLoginModeUI();
  });

  document.getElementById('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    errEl.classList.add('hidden');
    const pin = document.getElementById('login-pin').value.trim();
    try {
      const res = await api.login({ mode: state.loginMode, pin });
      setToken(res.token);
      await applyAuthenticatedUser(res.user);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  document.getElementById('btn-logout').addEventListener('click', handleLogout);
  document.getElementById('btn-emp-switch').addEventListener('click', handleLogout);

  document.getElementById('nav-menu').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (btn) switchTab(btn.dataset.tab);
  });

  document.getElementById('btn-mobile-menu').addEventListener('click', () => setMobileMenu(true));
  document.getElementById('sidebar-overlay').addEventListener('click', () => setMobileMenu(false));
  document.getElementById('btn-quick-ai').addEventListener('click', () => switchTab('ai'));
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  // Keyboard ergonomics: Escape closes modals, '/' focuses POS search
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal();
      setMobileMenu(false);
    }
    if (e.key === '/' && state.activeTab === 'billing' && document.activeElement.tagName !== 'INPUT') {
      const search = document.getElementById('pos-search');
      if (search) {
        e.preventDefault();
        search.focus();
      }
    }
  });

  document.getElementById('btn-open-pin').addEventListener('click', () => {
    openModal(
      'Counter Staff PIN Check-In',
      `
      <p class="muted" style="margin-bottom:12px;">Sample Staff PINs: Ramesh (<span class="mono">1111</span>), Priya (<span class="mono">2222</span>), Suresh (<span class="mono">3333</span>)</p>
      <form id="form-pin-checkin" style="display:flex;gap:8px;">
        <input id="pin-input" maxlength="4" placeholder="Enter 4-digit PIN" class="mono" required />
        <button class="btn btn-primary" type="submit">Check In</button>
      </form>`
    );
    document.getElementById('pin-input').focus();
    document.getElementById('form-pin-checkin').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api.pinCheckin(document.getElementById('pin-input').value);
        closeModal();
        toast(`${res.employee} checked in at ${res.time}`, 'success');
        if (state.activeTab === 'payroll') await renderPayroll();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  if (getToken()) {
    try {
      const { user } = await api.me();
      await applyAuthenticatedUser(user);
      return;
    } catch {
      setToken('');
    }
  }
  showAuthGate();
}

init();
