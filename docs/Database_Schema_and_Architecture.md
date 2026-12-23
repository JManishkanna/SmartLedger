# SmartLedger AI — System Architecture & Database Schema

---

## 1. High-Level System Architecture

SmartLedger AI follows a decoupled **3-tier architecture** with a dedicated **AI & ML Service Layer** inside the FastAPI backend so that all financial totals are computed deterministically by SQL/Python while generative AI handles unstructured receipt parsing and natural-language explanations.

```mermaid
flowchart TB
    subgraph Client["Presentation Layer (React + Vite SPA)"]
        UI_POS["POS Billing Terminal"]
        UI_MAINT["Monthly Maintenance Tracker"]
        UI_DASH["Income & P&L Dashboard"]
        UI_SCAN["AI Receipt Scanner"]
        UI_CHAT["AI Business Assistant"]
    end

    subgraph API["Application Layer (FastAPI REST API)"]
        R_INV["Invoices Router (/api/invoices)"]
        R_PROD["Products Router (/api/products)"]
        R_MAINT["Maintenance Router (/api/maintenance)"]
        R_ANA["Analytics Router (/api/analytics)"]
        R_AI["AI Router (/api/ai)"]
    end

    subgraph Services["Domain & AI/ML Services"]
        SVC_ML["Forecasting & Anomaly Service (Scikit-Learn)"]
        SVC_LLM["Gemini AI Service (google-genai SDK)"]
    end

    subgraph Data["Data & External Services"]
        DB["PostgreSQL / SQLite (SQLAlchemy ORM)"]
        GEMINI["Google Gemini API (gemini-3.8-flash)"]
    end

    UI_POS --> R_INV
    UI_POS --> R_PROD
    UI_MAINT --> R_MAINT
    UI_DASH --> R_ANA
    UI_SCAN --> R_AI
    UI_CHAT --> R_AI

    R_INV --> DB
    R_PROD --> DB
    R_MAINT --> DB
    R_ANA --> SVC_ML
    R_ANA --> DB
    SVC_ML --> DB

    R_AI --> SVC_LLM
    R_AI --> DB
    SVC_LLM --> GEMINI
```

---

## 2. Entity-Relationship (ER) Diagram

```mermaid
erDiagram
    USERS ||--o{ SALES_INVOICES : creates
    CUSTOMERS ||--o{ SALES_INVOICES : places
    SALES_INVOICES ||--|{ INVOICE_ITEMS : contains
    PRODUCTS ||--o{ INVOICE_ITEMS : billed_in
    MAINTENANCE_CATEGORIES ||--o{ MAINTENANCE_BILLS : classifies
    USERS ||--o{ AI_INSIGHTS_LOG : triggers

    USERS {
        int id PK
        string full_name
        string email UK
        string role
        datetime created_at
    }

    CUSTOMERS {
        int id PK
        string name
        string phone UK
        decimal credit_balance
        datetime created_at
    }

    PRODUCTS {
        int id PK
        string sku UK
        string name
        string category
        decimal cost_price
        decimal selling_price
        decimal gst_rate
        int stock_qty
        int reorder_level
        datetime updated_at
    }

    SALES_INVOICES {
        int id PK
        string invoice_number UK
        int customer_id FK
        int created_by FK
        decimal subtotal
        decimal tax_amount
        decimal discount_amount
        decimal total_amount
        decimal total_cogs
        string payment_mode
        string status
        datetime created_at
    }

    INVOICE_ITEMS {
        int id PK
        int invoice_id FK
        int product_id FK
        string product_name_snapshot
        int quantity
        decimal unit_price
        decimal unit_cost
        decimal gst_rate
        decimal line_total
    }

    MAINTENANCE_CATEGORIES {
        int id PK
        string name UK
        boolean is_fixed_monthly
        string description
    }

    MAINTENANCE_BILLS {
        int id PK
        int category_id FK
        string title
        string vendor_name
        decimal amount
        decimal tax_amount
        date billing_month
        date due_date
        date paid_date
        string status
        boolean is_recurring
        string receipt_source
        json ai_extracted_payload
        datetime created_at
    }

    AI_INSIGHTS_LOG {
        int id PK
        int user_id FK
        string insight_type
        string query_text
        string response_summary
        datetime created_at
    }
```
