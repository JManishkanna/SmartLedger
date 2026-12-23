import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db/database.js';
import { seedDatabase } from './db/seed.js';
import { createBillingRouter } from './routes/billing.js';
import { createFinanceRouter } from './routes/finance.js';
import { createEmployeesRouter } from './routes/employees.js';
import { createAiRouter } from './routes/ai.js';
import { createAuthRouter } from './routes/auth.js';
import { requireAuth, requireOwner } from './middleware/auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Load .env if present (Node 20.12+ built-in)
const envPath = path.join(ROOT_DIR, '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

/**
 * Creates the configured Express application for SmartLedger AI.
 * @param {{ db?: import('node:sqlite').DatabaseSync, autoSeed?: boolean }} [options]
 */
export function createApp(options = {}) {
  const db = options.db || createDatabase();
  if (options.autoSeed !== false) {
    seedDatabase(db, false);
  }

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.static(path.join(ROOT_DIR, 'public')));

  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      app: 'SmartLedger AI',
      gemini_configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/billing', requireAuth(db), createBillingRouter(db));
  app.use('/api/finance', requireAuth(db), requireOwner, createFinanceRouter(db));
  app.use('/api/employees', requireAuth(db), requireOwner, createEmployeesRouter(db));
  app.use('/api/ai', requireAuth(db), requireOwner, createAiRouter(db));

  // SPA fallback
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(ROOT_DIR, 'public', 'index.html'));
  });

  return { app, db };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const { app } = createApp();
  app.listen(port, () => {
    console.log(`SmartLedger AI running at http://localhost:${port}`);
  });
}
