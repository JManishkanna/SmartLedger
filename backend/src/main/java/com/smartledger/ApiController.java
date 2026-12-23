package com.smartledger;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.*;

@RestController
@CrossOrigin(origins = {"http://localhost:5173", "http://127.0.0.1:5173"})
public class ApiController {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    @Value("${gemini.api.key:}")
    private String geminiApiKey;

    @Value("${gemini.api.model:gemini-2.0-flash}")
    private String geminiModel;

    public ApiController(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    @GetMapping("/api/health")
    public Map<String, Object> health() {
        return Map.of(
                "status", "ok",
                "shop_name", "SmartLedger General Store",
                "gemini_configured", !geminiApiKey.isBlank(),
                "model", geminiModel
        );
    }

    @GetMapping("/api/products")
    public List<Map<String, Object>> products() {
        return jdbc.queryForList("""
                SELECT id, sku, name, category, cost_price, selling_price, gst_rate,
                       stock_qty, reorder_level
                FROM products ORDER BY name ASC
                """);
    }

    @PostMapping("/api/products")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createProduct(@RequestBody Map<String, Object> body) {
        String sku = requiredString(body, "sku");
        Integer existing = jdbc.queryForObject("SELECT COUNT(*) FROM products WHERE sku = ?", Integer.class, sku);
        if (existing != null && existing > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "SKU '" + sku + "' already exists.");
        }
        KeyHolder keys = new GeneratedKeyHolder();
        jdbc.update(con -> {
            PreparedStatement ps = con.prepareStatement("""
                    INSERT INTO products (sku, name, category, cost_price, selling_price, gst_rate, stock_qty, reorder_level)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """, Statement.RETURN_GENERATED_KEYS);
            ps.setString(1, sku);
            ps.setString(2, requiredString(body, "name"));
            ps.setString(3, string(body, "category", "General"));
            ps.setDouble(4, number(body, "cost_price"));
            ps.setDouble(5, number(body, "selling_price"));
            ps.setDouble(6, number(body, "gst_rate", 5.0));
            ps.setInt(7, integer(body, "stock_qty", 0));
            ps.setInt(8, integer(body, "reorder_level", 10));
            return ps;
        }, keys);
        Number id = keys.getKey();
        return jdbc.queryForMap("SELECT * FROM products WHERE id = ?", id);
    }

    @GetMapping("/api/invoices")
    public List<Map<String, Object>> invoices(@RequestParam(defaultValue = "25") int limit) {
        List<Map<String, Object>> invoices = jdbc.queryForList("""
                SELECT id, bill_number AS invoice_number, subtotal, tax_amount, discount AS discount_amount,
                       total_amount, total_cost AS total_cogs, payment_mode,
                       CASE WHEN payment_mode = 'Credit' THEN 'CREDIT' ELSE 'PAID' END AS status, created_at
                FROM sales_invoices ORDER BY created_at DESC LIMIT ?
                """, limit);
        for (Map<String, Object> invoice : invoices) {
            invoice.put("items", jdbc.queryForList("""
                    SELECT id, product_id, product_name AS product_name_snapshot, qty AS quantity,
                           unit_price, gst_rate, line_total
                    FROM invoice_items WHERE invoice_id = ?
                    """, invoice.get("id")));
        }
        return invoices;
    }

    @PostMapping("/api/invoices")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public Map<String, Object> createInvoice(@RequestBody Map<String, Object> body) {
        Object itemsObj = body.get("items");
        if (!(itemsObj instanceof List<?> items) || items.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "At least one invoice item is required.");
        }

        Integer customerId = resolveCustomer(body);
        double subtotal = 0;
        double taxTotal = 0;
        double cogsTotal = 0;
        List<Map<String, Object>> lines = new ArrayList<>();

        for (Object raw : items) {
            if (!(raw instanceof Map<?, ?> item)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid invoice item.");
            }
            int productId = ((Number) item.get("product_id")).intValue();
            int quantity = ((Number) item.get("quantity")).intValue();
            if (quantity <= 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Item quantity must be greater than zero.");
            }
            Map<String, Object> product;
            try {
                product = jdbc.queryForMap("SELECT * FROM products WHERE id = ?", productId);
            } catch (org.springframework.dao.EmptyResultDataAccessException ex) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Product " + productId + " not found.");
            }
            int stock = ((Number) product.get("stock_qty")).intValue();
            if (stock < quantity) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "Insufficient stock for '" + product.get("name") + "' (available: " + stock + ").");
            }
            double sell = ((Number) product.get("selling_price")).doubleValue();
            double cost = ((Number) product.get("cost_price")).doubleValue();
            double gst = ((Number) product.get("gst_rate")).doubleValue();
            double lineSub = sell * quantity;
            double lineTax = lineSub * gst / 100.0;
            subtotal += lineSub;
            taxTotal += lineTax;
            cogsTotal += cost * quantity;
            jdbc.update("UPDATE products SET stock_qty = stock_qty - ?, updated_at = datetime('now') WHERE id = ?", quantity, productId);
            Map<String, Object> line = new LinkedHashMap<>();
            line.put("product_id", productId);
            line.put("product_name_snapshot", product.get("name"));
            line.put("quantity", quantity);
            line.put("unit_price", sell);
            line.put("unit_cost", cost);
            line.put("gst_rate", gst);
            line.put("line_total", round(lineSub + lineTax));
            lines.add(line);
        }

        double discount = number(body, "discount_amount", 0.0);
        String paymentMode = string(body, "payment_mode", "UPI");
        double total = Math.max(0, round(subtotal + taxTotal - discount));
        double subtotalRounded = round(subtotal);
        double taxRounded = round(taxTotal);
        double discountRounded = round(discount);
        double cogsRounded = round(cogsTotal);
        int count = jdbc.queryForObject("SELECT COUNT(*) FROM sales_invoices", Integer.class) + 1;
        String invoiceNumber = "INV-" + LocalDate.now().format(DateTimeFormatter.BASIC_ISO_DATE) + "-"
                + String.format(Locale.ROOT, "%04d", count);

        KeyHolder keys = new GeneratedKeyHolder();
        jdbc.update(con -> {
            PreparedStatement ps = con.prepareStatement("""
                    INSERT INTO sales_invoices (bill_number, customer_id, customer_name, subtotal, discount,
                    tax_amount, total_amount, total_cost, payment_mode, notes, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', datetime('now'))
                    """, Statement.RETURN_GENERATED_KEYS);
            ps.setString(1, invoiceNumber);
            if (customerId == null) ps.setNull(2, java.sql.Types.INTEGER); else ps.setInt(2, customerId);
            ps.setString(3, string(body, "customer_name", "Walk-in Customer"));
            ps.setDouble(4, subtotalRounded);
            ps.setDouble(5, discountRounded);
            ps.setDouble(6, taxRounded);
            ps.setDouble(7, total);
            ps.setDouble(8, cogsRounded);
            ps.setString(9, paymentMode);
            return ps;
        }, keys);
        Number invoiceId = keys.getKey();
        for (Map<String, Object> line : lines) {
            jdbc.update("""
                    INSERT INTO invoice_items (invoice_id, product_id, product_name, qty,
                    unit_price, cost_price, gst_rate, tax_amount, line_total)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
                    """, invoiceId, line.get("product_id"), line.get("product_name_snapshot"), line.get("quantity"),
                    line.get("unit_price"), line.get("unit_cost"), line.get("gst_rate"), line.get("line_total"));
        }
        Map<String, Object> invoice = jdbc.queryForMap("""
                SELECT id, bill_number AS invoice_number, subtotal, tax_amount, discount AS discount_amount,
                       total_amount, total_cost AS total_cogs, payment_mode, created_at
                FROM sales_invoices WHERE id = ?
                """, invoiceId);
        invoice.put("status", "CREDIT".equalsIgnoreCase(paymentMode) ? "CREDIT" : "PAID");
        invoice.put("items", jdbc.queryForList("""
                SELECT id, product_id, product_name AS product_name_snapshot, qty AS quantity,
                       unit_price, gst_rate, line_total
                FROM invoice_items WHERE invoice_id = ?
                """, invoiceId));
        return invoice;
    }

    private Integer resolveCustomer(Map<String, Object> body) {
        String phone = string(body, "customer_phone", "").trim();
        if (phone.isEmpty()) return null;
        List<Map<String, Object>> found = jdbc.queryForList("SELECT id FROM customers WHERE phone = ?", phone);
        if (!found.isEmpty()) return ((Number) found.get(0).get("id")).intValue();
        String name = string(body, "customer_name", "Walk-in Customer").trim();
        KeyHolder keys = new GeneratedKeyHolder();
        jdbc.update(con -> {
            PreparedStatement ps = con.prepareStatement(
                    "INSERT INTO customers (name, phone, credit_balance, created_at) VALUES (?, ?, 0, datetime('now'))",
                    Statement.RETURN_GENERATED_KEYS);
            ps.setString(1, name);
            ps.setString(2, phone);
            return ps;
        }, keys);
        return keys.getKey().intValue();
    }

    @GetMapping("/api/maintenance/categories")
    public List<Map<String, Object>> categories() {
        return jdbc.queryForList("SELECT id, name, is_fixed_monthly, description FROM maintenance_categories ORDER BY id");
    }

    @GetMapping("/api/maintenance/bills")
    public List<Map<String, Object>> bills() {
        List<Map<String, Object>> bills = jdbc.queryForList("""
                SELECT b.id, b.category AS category_name,
                       b.title, b.vendor AS vendor_name, b.amount, 0 AS tax_amount,
                       b.billing_month, b.due_date, b.paid_date, b.status,
                       b.is_recurring, CASE WHEN b.ai_extracted = 1 THEN 'AI_SCAN' ELSE 'MANUAL' END AS receipt_source,
                       b.created_at
                FROM maintenance_bills b
                ORDER BY b.billing_month DESC, b.due_date DESC
                """);
        return bills;
    }

    @PostMapping("/api/maintenance/bills")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createBill(@RequestBody Map<String, Object> body) {
        int categoryId = integer(body, "category_id", 0);
        Map<String, Object> category;
        try {
            category = jdbc.queryForMap("SELECT name FROM maintenance_categories WHERE id = ?", categoryId);
        } catch (org.springframework.dao.EmptyResultDataAccessException ex) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Maintenance category not found.");
        }

        String status = string(body, "status", "PENDING");
        String paidDate = body.get("paid_date") == null
                ? ("PAID".equals(status) ? LocalDate.now().toString() : null)
                : body.get("paid_date").toString();
        String billingMonth = body.get("billing_month").toString();
        YearMonth month = YearMonth.parse(billingMonth.length() > 7 ? billingMonth.substring(0, 7) : billingMonth);

        KeyHolder keys = new GeneratedKeyHolder();
        jdbc.update(con -> {
            PreparedStatement ps = con.prepareStatement("""
                    INSERT INTO maintenance_bills (title, category, vendor, amount,
                    billing_month, due_date, paid_date, status, is_recurring, notes, ai_extracted, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, datetime('now'))
                    """, Statement.RETURN_GENERATED_KEYS);
            ps.setString(1, requiredString(body, "title"));
            ps.setString(2, category.get("name").toString());
            ps.setString(3, string(body, "vendor_name", ""));
            ps.setDouble(4, number(body, "amount"));
            ps.setString(5, month.atDay(1).toString());
            ps.setString(6, body.get("due_date").toString());
            if (paidDate == null) ps.setNull(7, java.sql.Types.VARCHAR); else ps.setString(7, paidDate);
            ps.setString(8, status);
            ps.setBoolean(9, Boolean.parseBoolean(body.getOrDefault("is_recurring", true).toString()));
            ps.setInt(10, "AI_SCAN".equals(string(body, "receipt_source", "MANUAL")) ? 1 : 0);
            return ps;
        }, keys);
        Number id = keys.getKey();
        return jdbc.queryForMap("""
                SELECT b.id, b.category AS category_name, b.title,
                       b.vendor AS vendor_name, b.amount, 0 AS tax_amount,
                       b.billing_month, b.due_date, b.paid_date, b.status,
                       b.is_recurring, CASE WHEN b.ai_extracted = 1 THEN 'AI_SCAN' ELSE 'MANUAL' END AS receipt_source,
                       b.created_at
                FROM maintenance_bills b WHERE b.id = ?
                """, id);
    }

    @PatchMapping("/api/maintenance/bills/{billId}/status")
    public Map<String, Object> updateBillStatus(@PathVariable int billId, @RequestBody Map<String, Object> body) {
        String status = requiredString(body, "status");
        String paidDate = body.get("paid_date") == null
                ? ("PAID".equals(status) ? LocalDate.now().toString() : null)
                : body.get("paid_date").toString();
        int updated = jdbc.update("UPDATE maintenance_bills SET status = ?, paid_date = ? WHERE id = ?", status, paidDate, billId);
        if (updated == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Maintenance bill not found.");
        return jdbc.queryForMap("""
                SELECT b.id, b.category AS category_name, b.title,
                       b.vendor AS vendor_name, b.amount, 0 AS tax_amount,
                       b.billing_month, b.due_date, b.paid_date, b.status,
                       b.is_recurring, CASE WHEN b.ai_extracted = 1 THEN 'AI_SCAN' ELSE 'MANUAL' END AS receipt_source,
                       b.created_at
                FROM maintenance_bills b WHERE b.id = ?
                """, billId);
    }

    @GetMapping("/api/analytics/overview")
    public Map<String, Object> overview() {
        return buildAnalytics();
    }

    @PostMapping("/api/ai/scan-receipt")
    public Map<String, Object> scanReceipt(@RequestParam("file") MultipartFile file) {
        String contentType = file.getContentType();
        if (contentType == null || (!contentType.startsWith("image/")
                && !"application/pdf".equals(contentType))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Upload a valid image (PNG/JPG/WEBP) or PDF receipt.");
        }
        if (file.getSize() > 8 * 1024 * 1024) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "File exceeds 8 MB limit.");
        }
        Map<String, Object> extracted = offlineReceiptFallback(file.getOriginalFilename());
        String categoryName = extracted.get("suggested_category").toString();
        List<Map<String, Object>> categories = jdbc.queryForList(
                "SELECT id FROM maintenance_categories WHERE name = ?", categoryName);
        int categoryId = categories.isEmpty()
                ? ((Number) jdbc.queryForMap("SELECT id FROM maintenance_categories ORDER BY id LIMIT 1").get("id")).intValue()
                : ((Number) categories.get(0).get("id")).intValue();
        jdbc.update("""
                INSERT INTO ai_insights_log (user_id, insight_type, query_text, response_summary, created_at)
                VALUES (NULL, 'RECEIPT_SCAN', ?, ?, datetime('now'))
                """, file.getOriginalFilename(), extracted.get("title") + " | " + extracted.get("amount"));
        return Map.of("mode", "offline-fallback", "extracted", extracted, "suggested_category_id", categoryId);
    }

    @PostMapping("/api/ai/ask")
    public Map<String, Object> askAi(@RequestBody Map<String, Object> body) {
        String question = requiredString(body, "question");
        Map<String, Object> metrics = groundedMetrics();
        String answer;
        String mode = "offline-fallback";
        if (!geminiApiKey.isBlank()) {
            try {
                answer = askGemini(question, metrics);
                mode = "gemini-live";
            } catch (Exception ex) {
                answer = offlineQaFallback(question, metrics);
            }
        } else {
            answer = offlineQaFallback(question, metrics);
        }
        jdbc.update("""
                INSERT INTO ai_insights_log (user_id, insight_type, query_text, response_summary, created_at)
                VALUES (NULL, 'SHOP_QA', ?, ?, datetime('now'))
                """, question, answer.substring(0, Math.min(answer.length(), 500)));
        return Map.of("mode", mode, "answer", answer, "grounded_metrics", metrics);
    }

    private Map<String, Object> buildAnalytics() {
        Map<String, Map<String, Object>> buckets = new LinkedHashMap<>();
        for (Map<String, Object> inv : jdbc.queryForList("SELECT subtotal, tax_amount, total_cost AS total_cogs, created_at FROM sales_invoices")) {
            String month = monthKey(inv.get("created_at").toString());
            Map<String, Object> b = bucket(buckets, month);
            b.put("gross_revenue", ((Number) b.get("gross_revenue")).doubleValue() + ((Number) inv.get("subtotal")).doubleValue());
            b.put("tax_collected", ((Number) b.get("tax_collected")).doubleValue() + ((Number) inv.get("tax_amount")).doubleValue());
            b.put("total_cogs", ((Number) b.get("total_cogs")).doubleValue() + ((Number) inv.get("total_cogs")).doubleValue());
            b.put("invoice_count", ((Number) b.get("invoice_count")).intValue() + 1);
        }
        for (Map<String, Object> bill : jdbc.queryForList("SELECT amount, billing_month FROM maintenance_bills")) {
            String month = monthKey(bill.get("billing_month").toString());
            Map<String, Object> b = bucket(buckets, month);
            b.put("maintenance_expense", ((Number) b.get("maintenance_expense")).doubleValue() + ((Number) bill.get("amount")).doubleValue());
        }
        List<Map<String, Object>> history = new ArrayList<>();
        List<String> months = new ArrayList<>(buckets.keySet());
        Collections.sort(months);
        for (String month : months) {
            Map<String, Object> b = buckets.get(month);
            double revenue = ((Number) b.get("gross_revenue")).doubleValue();
            double cogs = ((Number) b.get("total_cogs")).doubleValue();
            double maintenance = ((Number) b.get("maintenance_expense")).doubleValue();
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("month", month);
            row.put("gross_revenue", round(revenue));
            row.put("tax_collected", round(((Number) b.get("tax_collected")).doubleValue()));
            row.put("total_cogs", round(cogs));
            row.put("gross_profit", round(revenue - cogs));
            row.put("maintenance_expense", round(maintenance));
            row.put("net_income", round(revenue - cogs - maintenance));
            row.put("invoice_count", b.get("invoice_count"));
            history.add(row);
        }
        List<Map<String, Object>> anomalies = anomalies();
        String nextMonth = history.isEmpty()
                ? YearMonth.now().plusMonths(1).format(DateTimeFormatter.ofPattern("yyyy-MM"))
                : YearMonth.parse(history.get(history.size() - 1).get("month").toString()).plusMonths(1).format(DateTimeFormatter.ofPattern("yyyy-MM"));
        double predictedRevenue;
        double predictedMaintenance;
        double predictedNet;
        String notes;
        if (history.isEmpty()) {
            predictedRevenue = predictedMaintenance = predictedNet = 0;
            notes = "Insufficient history; add sales and bills to generate forecasts.";
        } else if (history.size() == 1) {
            predictedRevenue = ((Number) history.get(0).get("gross_revenue")).doubleValue();
            predictedMaintenance = ((Number) history.get(0).get("maintenance_expense")).doubleValue();
            predictedNet = ((Number) history.get(0).get("net_income")).doubleValue();
            notes = "Single-month baseline used; linear trend activates at 2+ months.";
        } else {
            predictedRevenue = Math.max(0, linearForecast(history.stream().map(h -> ((Number) h.get("gross_revenue")).doubleValue()).toList()));
            predictedMaintenance = Math.max(0, linearForecast(history.stream().map(h -> ((Number) h.get("maintenance_expense")).doubleValue()).toList()));
            double revenueSum = history.stream().mapToDouble(h -> ((Number) h.get("gross_revenue")).doubleValue()).sum();
            double cogsSum = history.stream().mapToDouble(h -> ((Number) h.get("total_cogs")).doubleValue()).sum();
            double cogsRatio = cogsSum / Math.max(revenueSum, 1);
            predictedNet = predictedRevenue * (1 - cogsRatio) - predictedMaintenance;
            notes = "Java OLS linear trend trained on " + history.size() + " monthly periods.";
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("next_month", nextMonth);
        result.put("predicted_revenue", round(predictedRevenue));
        result.put("predicted_maintenance", round(predictedMaintenance));
        result.put("predicted_net_income", round(predictedNet));
        result.put("model_notes", notes);
        result.put("monthly_history", history);
        result.put("anomalies", anomalies);
        return result;
    }

    private Map<String, Object> bucket(Map<String, Map<String, Object>> buckets, String month) {
        return buckets.computeIfAbsent(month, m -> {
            Map<String, Object> b = new LinkedHashMap<>();
            b.put("gross_revenue", 0.0);
            b.put("tax_collected", 0.0);
            b.put("total_cogs", 0.0);
            b.put("maintenance_expense", 0.0);
            b.put("invoice_count", 0);
            return b;
        });
    }

    private List<Map<String, Object>> anomalies() {
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT b.id AS bill_id, b.title, b.amount, b.category AS category_name, b.billing_month
                FROM maintenance_bills b
                ORDER BY b.billing_month ASC
                """);
        Map<String, List<Map<String, Object>>> byCategory = new LinkedHashMap<>();
        for (Map<String, Object> row : rows) {
            String category = row.get("category_name").toString();
            byCategory.computeIfAbsent(category, k -> new ArrayList<>()).add(row);
        }
        List<Map<String, Object>> alerts = new ArrayList<>();
        for (List<Map<String, Object>> bills : byCategory.values()) {
            if (bills.size() < 3) continue;
            Map<String, Object> latest = bills.get(bills.size() - 1);
            double average = bills.subList(0, bills.size() - 1).stream()
                    .mapToDouble(b -> ((Number) b.get("amount")).doubleValue()).average().orElse(0);
            if (average <= 0) continue;
            double amount = ((Number) latest.get("amount")).doubleValue();
            double deviation = (amount - average) / average * 100.0;
            if (deviation < 25) continue;
            String category = latest.get("category_name").toString();
            Map<String, Object> alert = new LinkedHashMap<>();
            alert.put("bill_id", latest.get("bill_id"));
            alert.put("title", latest.get("title"));
            alert.put("category_name", category);
            alert.put("amount", round(amount));
            alert.put("historical_average", round(average));
            alert.put("deviation_percent", round(deviation, 1));
            alert.put("severity", deviation >= 45 ? "HIGH" : "MEDIUM");
            alert.put("message", category + " bill (" + String.format("%.0f", amount) + ") is "
                    + String.format("%.1f", deviation) + "% above the prior average ("
                    + String.format("%.0f", average) + ").");
            alerts.add(alert);
        }
        return alerts;
    }

    private Map<String, Object> groundedMetrics() {
        Map<String, Object> forecast = buildAnalytics();
        List<Map<String, Object>> lowStock = jdbc.queryForList("""
                SELECT sku, name, stock_qty, reorder_level FROM products
                WHERE stock_qty <= reorder_level ORDER BY name
                """);
        List<Map<String, Object>> unpaid = jdbc.queryForList("""
                SELECT title, amount, due_date, status FROM maintenance_bills
                WHERE status != 'PAID' ORDER BY due_date
                """);
        List<Map<String, Object>> history = (List<Map<String, Object>>) forecast.get("monthly_history");
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("latest_month_summary", history.isEmpty() ? null : history.get(history.size() - 1));
        result.put("next_month_forecast", Map.of(
                "month", forecast.get("next_month"),
                "predicted_revenue", forecast.get("predicted_revenue"),
                "predicted_maintenance", forecast.get("predicted_maintenance"),
                "predicted_net_income", forecast.get("predicted_net_income")));
        result.put("anomalies", forecast.get("anomalies"));
        result.put("low_stock_products", lowStock);
        result.put("unpaid_maintenance_bills", unpaid);
        return result;
    }

    private String askGemini(String question, Map<String, Object> metrics) throws Exception {
        Map<String, Object> body = Map.of(
                "contents", List.of(Map.of("parts", List.of(Map.of("text",
                        "Answer concisely using ONLY these verified metrics:\n"
                                + mapper.writeValueAsString(metrics)
                                + "\nOWNER QUESTION: " + question)))));
        URI uri = URI.create("https://generativelanguage.googleapis.com/v1beta/models/"
                + geminiModel + ":generateContent?key=" + geminiApiKey);
        HttpRequest request = HttpRequest.newBuilder(uri)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body)))
                .build();
        HttpResponse<String> response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() >= 400) throw new RuntimeException("Gemini request failed");
        JsonNode json = mapper.readTree(response.body());
        JsonNode text = json.at("/candidates/0/content/parts/0/text");
        return text.isMissingNode() ? "No response generated." : text.asText();
    }

    private Map<String, Object> offlineReceiptFallback(String filename) {
        String lower = filename == null ? "" : filename.toLowerCase(Locale.ROOT);
        String category;
        String title;
        String vendor;
        double amount;
        double tax;
        if (lower.matches(".*(elec|power|bescom|eb).*")) {
            category = "Electricity"; title = "Commercial Electricity Bill"; vendor = "State Electricity Board"; amount = 3480; tax = 174;
        } else if (lower.matches(".*(rent|lease).*")) {
            category = "Rent"; title = "Monthly Shop Lease"; vendor = "Commercial Property Owner"; amount = 12000; tax = 0;
        } else if (lower.matches(".*(wifi|internet|broadband|net).*")) {
            category = "Internet & Phone"; title = "Shop Broadband Invoice"; vendor = "Fiber ISP"; amount = 1199; tax = 182.9;
        } else if (lower.matches(".*(repair|ac|service|maint).*")) {
            category = "Repairs & Maintenance"; title = "Equipment Service Receipt"; vendor = "Local Technician"; amount = 1850; tax = 282;
        } else {
            category = "Miscellaneous"; title = "Scanned Shop Expense Receipt"; vendor = "Vendor Receipt"; amount = 1450; tax = 72.5;
        }
        Map<String, Object> extracted = new LinkedHashMap<>();
        String today = LocalDate.now().toString();
        extracted.put("title", title);
        extracted.put("vendor_name", vendor);
        extracted.put("suggested_category", category);
        extracted.put("amount", amount);
        extracted.put("tax_amount", tax);
        extracted.put("bill_date", today);
        extracted.put("due_date", today);
        extracted.put("confidence_notes", "Offline demo extraction (set GEMINI_API_KEY for live Gemini OCR).");
        return extracted;
    }

    private String offlineQaFallback(String question, Map<String, Object> metrics) {
        String q = question.toLowerCase(Locale.ROOT);
        Map<String, Object> latest = (Map<String, Object>) metrics.get("latest_month_summary");
        Map<String, Object> forecast = (Map<String, Object>) metrics.get("next_month_forecast");
        List<?> anomalies = (List<?>) metrics.get("anomalies");
        List<?> lowStock = (List<?>) metrics.get("low_stock_products");
        List<?> unpaid = (List<?>) metrics.get("unpaid_maintenance_bills");
        List<String> parts = new ArrayList<>();
        if (q.matches(".*(profit|income|earn|revenue|month|summary).*")) {
            parts.add("Latest month (" + value(latest, "month") + "): Gross Revenue is "
                    + value(latest, "gross_revenue") + ", COGS is " + value(latest, "total_cogs")
                    + ", Maintenance Expense is " + value(latest, "maintenance_expense")
                    + ", leaving Net Operating Income of " + value(latest, "net_income") + ".");
        }
        if (q.matches(".*(forecast|next|predict|future).*")) {
            parts.add("Forecast for " + value(forecast, "month") + ": Expected Revenue "
                    + value(forecast, "predicted_revenue") + ", Expected Maintenance "
                    + value(forecast, "predicted_maintenance") + ", Projected Net Income "
                    + value(forecast, "predicted_net_income") + ".");
        }
        if (q.matches(".*(stock|reorder|inventory|low).*")) {
            parts.add(lowStock.isEmpty() ? "All products are currently above their reorder threshold."
                    : "Low-stock items need attention: " + lowStock.size() + " product(s).");
        }
        if (q.matches(".*(anomal|spike|high|electricity|bill|unpaid|due|maint).*")) {
            if (!anomalies.isEmpty()) parts.add("Detected expense anomalies: " + anomalies.size() + " alert(s).");
            if (!unpaid.isEmpty()) parts.add("There are " + unpaid.size() + " unpaid maintenance bill(s).");
        }
        if (parts.isEmpty()) {
            parts.add("Latest month net income is " + value(latest, "net_income")
                    + " on " + value(latest, "gross_revenue") + " revenue.");
        }
        return "[Offline Summary Mode — set GEMINI_API_KEY for full Gemini reasoning]\n" + String.join(" ", parts);
    }

    private Object value(Map<String, Object> map, String key) {
        return map == null || map.get(key) == null ? "N/A" : map.get(key);
    }

    private double linearForecast(List<Double> values) {
        int n = values.size();
        double sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
        for (int i = 0; i < n; i++) {
            sumX += i; sumY += values.get(i); sumXY += i * values.get(i); sumXX += i * i;
        }
        double denominator = n * sumXX - sumX * sumX;
        if (denominator == 0) return values.get(n - 1);
        double slope = (n * sumXY - sumX * sumY) / denominator;
        double intercept = (sumY - slope * sumX) / n;
        return slope * n + intercept;
    }

    private String monthKey(String dateValue) {
        return dateValue.length() >= 7 ? dateValue.substring(0, 7) : dateValue;
    }

    private String requiredString(Map<String, Object> body, String key) {
        Object value = body.get(key);
        if (value == null || value.toString().trim().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, key + " is required.");
        }
        return value.toString().trim();
    }

    private String string(Map<String, Object> body, String key, String defaultValue) {
        Object value = body.get(key);
        return value == null ? defaultValue : value.toString();
    }

    private double number(Map<String, Object> body, String key) {
        return number(body, key, 0.0);
    }

    private double number(Map<String, Object> body, String key, double defaultValue) {
        Object value = body.get(key);
        if (value == null) return defaultValue;
        if (value instanceof Number number) return number.doubleValue();
        return Double.parseDouble(value.toString());
    }

    private int integer(Map<String, Object> body, String key, int defaultValue) {
        Object value = body.get(key);
        if (value == null) return defaultValue;
        if (value instanceof Number number) return number.intValue();
        return Integer.parseInt(value.toString());
    }

    private double round(double value) {
        return round(value, 2);
    }

    private double round(double value, int places) {
        double factor = Math.pow(10, places);
        return Math.round(value * factor) / factor;
    }
}
