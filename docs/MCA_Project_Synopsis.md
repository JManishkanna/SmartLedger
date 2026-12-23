# MCA Project Synopsis: SmartLedger AI

> **Project Title:** SmartLedger AI — Intelligent Shop Billing, Monthly Maintenance & Income Management System  
> **Domain:** Full-Stack Web Engineering, Applied Generative AI (Multimodal OCR & Grounded Analytics), Time-Series Forecasting  
> **Target Stack:** React (Vite), Python FastAPI, PostgreSQL / SQLite (SQLAlchemy), Google GenAI SDK (`gemini-3.8-flash`), Scikit-Learn  

---

## 1. Abstract

Small and medium retail businesses frequently operate with fragmented financial tools: Point-of-Sale (POS) registers or spreadsheets handle daily customer billing, while monthly shop maintenance expenses—such as rent, electricity, internet, equipment repairs, and staff salaries—are stored as paper receipts or informal notes. As a result, shop owners lack real-time visibility into true **net profit** (Gross Sales − Cost of Goods Sold − Monthly Maintenance) and struggle to anticipate recurring cash-flow crunches.

**SmartLedger AI** is a unified, full-stack shop management platform that combines **GST-compliant POS billing**, **recurring monthly maintenance tracking**, and **real-time income/P&L analytics** with **integrated Artificial Intelligence**. Using multimodal generative AI (`gemini-3.8-flash`), the system scans uploaded supplier invoices and utility bills directly into structured expense records, provides a read-only natural-language financial assistant grounded in live SQL metrics, and applies lightweight machine learning regression forecasting to project upcoming maintenance costs and net monthly income alongside anomaly alerts.

---

## 2. Problem Statement

1. **Disconnected Financial Tracking:** Customer billing and overhead maintenance expenses are tracked separately, delaying accurate profit-and-loss calculation until month-end or tax filing.
2. **Manual Data-Entry Overhead:** Entering line items, GST amounts, and due dates from paper electricity, repair, and supplier bills is slow and error-prone.
3. **Lack of Predictive Visibility:** Standard billing tools only report past sales; they do not warn shopkeepers when utility costs spike abnormally or forecast whether projected sales will cover upcoming fixed monthly obligations.
4. **Query Barrier for Non-Technical Owners:** Extracting insights typically requires complex spreadsheet formulas or accountant intervention.

---

## 3. Objectives

- **Unified Billing Engine:** Implement a fast POS billing module supporting SKU search, GST calculation, inventory deduction, and itemized invoice generation.
- **Monthly Maintenance Lifecycle:** Track fixed and variable recurring shop bills (rent, electricity, water, internet, salaries, repairs) with due-date tracking and paid/pending statuses.
- **Automated Income & P&L Ledger:** Compute real-time gross revenue, COGS, total maintenance expenditure, and net operating profit across daily and monthly windows.
- **AI Bill & Receipt Scanner:** Automate expense entry by extracting vendor name, category, bill date, tax, and total amount from receipt images into validated JSON schemas.
- **AI Business Assistant & Forecaster:** Enable natural-language queries over verified shop metrics and forecast next-month income and maintenance expenses with anomaly detection.

---

## 4. Proposed System & Functional Modules

### Module 1: Authentication & Role-Based Access
- Supports **Owner** (full access to P&L, maintenance, AI insights) and **Cashier** (POS billing and product lookup) roles.

### Module 2: POS Billing & Inventory Management
- Product catalog with cost price, selling price, GST percentage, stock count, and low-stock reorder thresholds.
- Atomic invoice creation inside database transactions that simultaneously records `sales_invoices`, `invoice_items`, and decrements product stock.

### Module 3: Monthly Maintenance & Recurring Expense Manager
- Categorized overhead tracker (`Rent`, `Electricity`, `Internet`, `Salaries`, `Repairs`, `Inventory Restock`, `Misc`).
- Supports recurring monthly schedules, due dates, payment status (`PENDING`, `PAID`, `OVERDUE`), and attached receipt metadata.

### Module 4: Income, Cash-Flow & P&L Analytics
- Aggregates daily and monthly cash inflows vs. maintenance outflows.
- Calculates Gross Margin, Maintenance Ratio, and Net Operating Income.

### Module 5: Integrated AI Suite
1. **Multimodal Receipt Extractor:** Uses `google-genai` (`gemini-3.8-flash`) with strict Pydantic `response_format` JSON schema enforcement to parse receipt photos into pre-filled maintenance entries for human confirmation.
2. **Conversational Shop Analyst:** Answers owner questions by inspecting verified SQL-computed financial summaries and inventory snapshots (preventing LLM arithmetic hallucinations).
3. **ML Cash-Flow Forecaster & Anomaly Detector:** Uses historical monthly income/expense trends (`scikit-learn` linear regression + z-score anomaly detection) to project next month's expected income, maintenance cost, and flag unusual bill spikes.

---

## 5. Evaluation Metrics (For MCA Project Report & Viva)

1. **Receipt OCR Extraction Accuracy:** Precision/recall of extracted vendor, date, tax, and total fields across a test set of 20–30 sample utility and retail bills.
2. **Forecasting Error:** Mean Absolute Error (MAE) and Root Mean Squared Error (RMSE) of monthly income/expense predictions on 12 months of historical/synthetic shop records.
3. **Transactional Integrity:** Verification that concurrent POS checkouts accurately update inventory stock without negative quantities or partial invoice writes.
