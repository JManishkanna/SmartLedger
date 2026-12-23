import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  Receipt,
  Wrench,
  ScanLine,
  Bot,
  Sparkles,
} from "lucide-react";
import { api } from "./api";
import Dashboard from "./components/Dashboard";
import BillingPOS from "./components/BillingPOS";
import MaintenanceTracker from "./components/MaintenanceTracker";
import ReceiptScanner from "./components/ReceiptScanner";
import AiAssistant from "./components/AiAssistant";

const TABS = [
  { id: "dashboard", label: "Income & Forecast", icon: LayoutDashboard },
  { id: "pos", label: "POS Billing", icon: Receipt },
  { id: "maintenance", label: "Monthly Maintenance", icon: Wrench },
  { id: "scanner", label: "AI Receipt Scanner", icon: ScanLine },
  { id: "assistant", label: "AI Shop Assistant", icon: Bot },
];

export default function App() {
  const [activeTab, setActiveTab] = useState("dashboard");
  const [health, setHealth] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    api
      .getHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  const triggerRefresh = () => setRefreshTick((n) => n + 1);

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <h1>SmartLedger AI</h1>
          <p>{health?.shop_name || "Shop Billing & Income Suite"}</p>
        </div>

        {TABS.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              className={`nav-btn ${activeTab === tab.id ? "active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              <Icon size={17} />
              <span>{tab.label}</span>
            </button>
          );
        })}

        <div style={{ marginTop: "auto", padding: "12px 8px 0" }}>
          <span
            className={`badge ${health?.gemini_configured ? "ok" : "warn"}`}
          >
            <Sparkles size={13} />
            {health?.gemini_configured
              ? `Gemini Live (${health.model})`
              : "Offline AI Demo Mode"}
          </span>
        </div>
      </aside>

      <main className="main">
        {activeTab === "dashboard" && <Dashboard refreshTick={refreshTick} />}
        {activeTab === "pos" && <BillingPOS onCreated={triggerRefresh} />}
        {activeTab === "maintenance" && (
          <MaintenanceTracker
            refreshTick={refreshTick}
            onChanged={triggerRefresh}
          />
        )}
        {activeTab === "scanner" && (
          <ReceiptScanner
            onSaved={() => {
              triggerRefresh();
              setActiveTab("maintenance");
            }}
          />
        )}
        {activeTab === "assistant" && <AiAssistant />}
      </main>
    </div>
  );
}
