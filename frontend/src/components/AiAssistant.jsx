import { useState } from "react";
import { Send } from "lucide-react";
import { api } from "../api";

const SAMPLE_QUESTIONS = [
  "What is my net income this month after maintenance?",
  "Are there any abnormal utility or maintenance bill spikes?",
  "Which products are low on stock and need reordering?",
  "Forecast next month's expected revenue and net profit.",
];

export default function AiAssistant() {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([
    {
      role: "bot",
      text: "Ask me anything about your shop's revenue, net profit, unpaid maintenance bills, low stock, or next month's forecast.",
    },
  ]);
  const [loading, setLoading] = useState(false);

  const sendQuestion = async (qText) => {
    const clean = (qText ?? question).trim();
    if (!clean || loading) return;
    setMessages((prev) => [...prev, { role: "user", text: clean }]);
    if (!qText) setQuestion("");
    setLoading(true);
    try {
      const res = await api.askAI(clean);
      setMessages((prev) => [...prev, { role: "bot", text: res.answer }]);
    } catch (err) {
      setMessages((prev) => [...prev, { role: "bot", text: `Error: ${err.message}` }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <h2>AI Shop Financial Assistant</h2>
        <span className="badge ok">Grounded in Live SQL Metrics</span>
      </div>

      <div className="card">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          {SAMPLE_QUESTIONS.map((q) => (
            <button key={q} className="btn" onClick={() => sendQuestion(q)}>
              {q}
            </button>
          ))}
        </div>

        <div className="chat-box">
          {messages.map((m, idx) => (
            <div key={idx} className={`msg ${m.role}`}>
              {m.text}
            </div>
          ))}
        </div>

        <form
          style={{ display: "flex", gap: 10 }}
          onSubmit={(e) => {
            e.preventDefault();
            sendQuestion();
          }}
        >
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about monthly profits, pending rent, or stock levels..."
          />
          <button className="btn primary" type="submit" disabled={loading}>
            <Send size={15} /> {loading ? "Thinking..." : "Ask"}
          </button>
        </form>
      </div>
    </div>
  );
}
