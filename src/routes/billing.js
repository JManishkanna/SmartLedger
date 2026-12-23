import { Router } from 'express';
import { withTransaction } from '../db/database.js';
import { round2 } from '../services/payrollService.js';
import { requireOwner } from '../middleware/auth.js';

function sanitizeProductForRole(product, role) {
  if (role === 'owner') return product;
  const { cost_price, ...rest } = product;
  return rest;
}

function sanitizeInvoiceForRole(invoice, role) {
  if (role === 'owner') return invoice;
  const { total_cost, items = [], ...rest } = invoice;
  return {
    ...rest,
    items: items.map(({ cost_price, ...itemRest }) => itemRest),
  };
}

export function createBillingRouter(db) {
  const router = Router();

  // Products (Employees can view selling prices & stock, only Owner sees cost_price or edits catalog)
  router.get('/products', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const rows = db.prepare('SELECT * FROM products ORDER BY name ASC').all();
    const filtered = q
      ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q) || r.category.toLowerCase().includes(q))
      : rows;
    res.json(filtered.map((p) => sanitizeProductForRole(p, req.user?.role)));
  });

  router.post('/products', requireOwner, (req, res) => {
    const { sku, name, category = 'General', cost_price, selling_price, gst_rate = 5, stock_qty = 0, reorder_level = 10 } = req.body;
    if (!sku || !name || cost_price == null || selling_price == null) {
      return res.status(400).json({ error: 'sku, name, cost_price, and selling_price are required.' });
    }
    try {
      const info = db
        .prepare(
          `INSERT INTO products (sku, name, category, cost_price, selling_price, gst_rate, stock_qty, reorder_level)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(String(sku).trim(), String(name).trim(), category, Number(cost_price), Number(selling_price), Number(gst_rate), Number(stock_qty), Number(reorder_level));
      const created = db.prepare('SELECT * FROM products WHERE id = ?').get(info.lastInsertRowid);
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.patch('/products/:id', requireOwner, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Product not found' });

    const {
      name = existing.name,
      category = existing.category,
      cost_price = existing.cost_price,
      selling_price = existing.selling_price,
      gst_rate = existing.gst_rate,
      stock_qty = existing.stock_qty,
      reorder_level = existing.reorder_level,
    } = req.body;

    db.prepare(
      `UPDATE products
       SET name = ?, category = ?, cost_price = ?, selling_price = ?, gst_rate = ?, stock_qty = ?, reorder_level = ?
       WHERE id = ?`
    ).run(name, category, Number(cost_price), Number(selling_price), Number(gst_rate), Number(stock_qty), Number(reorder_level), id);

    res.json(db.prepare('SELECT * FROM products WHERE id = ?').get(id));
  });

  // Customers
  router.get('/customers', (req, res) => {
    res.json(db.prepare('SELECT * FROM customers ORDER BY name ASC').all());
  });

  router.post('/customers', requireOwner, (req, res) => {
    const { name, phone = null, credit_balance = 0 } = req.body;
    if (!name) return res.status(400).json({ error: 'Customer name is required.' });
    try {
      const info = db
        .prepare('INSERT INTO customers (name, phone, credit_balance) VALUES (?, ?, ?)')
        .run(String(name).trim(), phone ? String(phone).trim() : null, Number(credit_balance));
      res.status(201).json(db.prepare('SELECT * FROM customers WHERE id = ?').get(info.lastInsertRowid));
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Invoices (Bill History & Creation)
  router.get('/invoices', (req, res) => {
    const limit = Math.min(Number(req.query.limit || 50), 200);
    const q = String(req.query.q || '').trim().toLowerCase();
    const mineOnly = req.query.mine === '1' && req.user?.employee_id;

    const invoices = mineOnly
      ? db
          .prepare('SELECT * FROM sales_invoices WHERE created_by_employee_id = ? ORDER BY created_at DESC, id DESC LIMIT ?')
          .all(req.user.employee_id, limit)
      : db
          .prepare('SELECT * FROM sales_invoices ORDER BY created_at DESC, id DESC LIMIT ?')
          .all(limit);

    const getItems = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?');
    const enriched = invoices
      .filter((inv) => {
        if (!q) return true;
        return (
          inv.bill_number.toLowerCase().includes(q) ||
          inv.customer_name.toLowerCase().includes(q) ||
          String(inv.created_by_name || '').toLowerCase().includes(q)
        );
      })
      .map((inv) =>
        sanitizeInvoiceForRole(
          {
            ...inv,
            items: getItems.all(inv.id),
          },
          req.user?.role
        )
      );
    res.json(enriched);
  });

  router.post('/invoices', (req, res) => {
    const { customer_id = null, customer_name = 'Walk-in Customer', discount = 0, payment_mode = 'Cash', notes = '', items = [] } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'At least one billing item is required.' });
    }

    try {
      const created = withTransaction(db, () => {
        let subtotal = 0;
        let taxAmount = 0;
        let totalCost = 0;
        const lineItems = [];

        for (const item of items) {
          const product = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(item.product_id));
          if (!product) throw new Error(`Product ID ${item.product_id} not found.`);

          const qty = Number(item.qty);
          if (!Number.isInteger(qty) || qty <= 0) throw new Error(`Invalid quantity for ${product.name}.`);
          if (product.stock_qty < qty) throw new Error(`Insufficient stock for ${product.name} (Available: ${product.stock_qty}).`);

          const unitPrice = item.unit_price != null ? Number(item.unit_price) : Number(product.selling_price);
          const lineSub = round2(unitPrice * qty);
          const lineTax = round2(lineSub * (Number(product.gst_rate) / 100));
          const lineTotal = round2(lineSub + lineTax);
          const lineCost = round2(Number(product.cost_price) * qty);

          subtotal = round2(subtotal + lineSub);
          taxAmount = round2(taxAmount + lineTax);
          totalCost = round2(totalCost + lineCost);

          lineItems.push({
            product_id: product.id,
            product_name: product.name,
            qty,
            unit_price: unitPrice,
            cost_price: Number(product.cost_price),
            gst_rate: Number(product.gst_rate),
            tax_amount: lineTax,
            line_total: lineTotal,
          });

          db.prepare('UPDATE products SET stock_qty = stock_qty - ? WHERE id = ?').run(qty, product.id);
        }

        const safeDiscount = Math.max(0, round2(Number(discount || 0)));
        const totalAmount = Math.max(0, round2(subtotal + taxAmount - safeDiscount));

        const countRow = db.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM sales_invoices').get();
        const billNumber = `INV-${1001 + Number(countRow.max_id)}`;

        let resolvedCustomerName = customer_name;
        if (customer_id) {
          const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(customer_id));
          if (cust) {
            resolvedCustomerName = cust.name;
            if (payment_mode === 'Credit') {
              db.prepare('UPDATE customers SET credit_balance = credit_balance + ? WHERE id = ?').run(totalAmount, cust.id);
            }
          }
        }

        const createdByEmpId = req.user?.employee_id || null;
        const createdByName = req.user?.display_name || 'Shop Owner';

        const invInfo = db
          .prepare(
            `INSERT INTO sales_invoices (bill_number, customer_id, customer_name, subtotal, discount, tax_amount, total_amount, total_cost, payment_mode, notes, created_by_employee_id, created_by_name)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(billNumber, customer_id ? Number(customer_id) : null, resolvedCustomerName, subtotal, safeDiscount, taxAmount, totalAmount, totalCost, payment_mode, notes, createdByEmpId, createdByName);

        const invoiceId = Number(invInfo.lastInsertRowid);
        const insertLine = db.prepare(
          `INSERT INTO invoice_items (invoice_id, product_id, product_name, qty, unit_price, cost_price, gst_rate, tax_amount, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );

        for (const li of lineItems) {
          insertLine.run(invoiceId, li.product_id, li.product_name, li.qty, li.unit_price, li.cost_price, li.gst_rate, li.tax_amount, li.line_total);
        }

        const invoice = db.prepare('SELECT * FROM sales_invoices WHERE id = ?').get(invoiceId);
        const savedItems = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(invoiceId);
        return sanitizeInvoiceForRole({ ...invoice, items: savedItems }, req.user?.role);
      });

      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  return router;
}
