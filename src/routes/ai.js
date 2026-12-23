import { Router } from 'express';
import {
  answerShopQuestion,
  detectAnomaliesAndInsights,
  forecastNextMonth,
  parseReceiptWithAI,
} from '../services/aiService.js';

export function createAiRouter(db) {
  const router = Router();

  router.get('/insights', (req, res) => {
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));
    const alerts = detectAnomaliesAndInsights(db, month);
    const forecast = forecastNextMonth(db);
    const recentLogs = db
      .prepare('SELECT * FROM ai_insights_log ORDER BY id DESC LIMIT 10')
      .all();

    res.json({
      month_year: month,
      gemini_configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      alerts,
      forecast,
      recent_queries: recentLogs,
    });
  });

  router.post('/ask', async (req, res) => {
    const { question, month } = req.body || {};
    if (!question || !String(question).trim()) {
      return res.status(400).json({ error: 'question is required.' });
    }
    try {
      const result = await answerShopQuestion(db, String(question), month);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/parse-receipt', async (req, res) => {
    const { text = '', imageBase64 = '', mimeType = 'image/jpeg' } = req.body || {};
    if (!text && !imageBase64) {
      return res.status(400).json({ error: 'Provide receipt text or imageBase64 to scan.' });
    }
    try {
      const result = await parseReceiptWithAI({ text, imageBase64, mimeType });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
