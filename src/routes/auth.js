import crypto from 'node:crypto';
import { Router } from 'express';
import { extractToken, requireAuth } from '../middleware/auth.js';

export function createAuthRouter(db) {
  const router = Router();

  router.post('/login', (req, res) => {
    const { mode = 'employee', pin = '' } = req.body || {};
    const cleanPin = String(pin).trim();
    if (!cleanPin) {
      return res.status(400).json({ error: 'PIN is required.' });
    }

    const ownerPin = String(process.env.OWNER_PIN || '0000').trim();
    let role = 'employee';
    let employeeId = null;
    let displayName = 'Shop Owner';
    let roleTitle = 'Owner';

    if (mode === 'owner') {
      if (cleanPin !== ownerPin) {
        return res.status(401).json({ error: 'Invalid Owner PIN.' });
      }
      role = 'owner';
    } else if (mode === 'employee') {
      const emp = db
        .prepare('SELECT * FROM employees WHERE pin_code = ? AND is_active = 1')
        .get(cleanPin);
      if (!emp) {
        return res.status(401).json({ error: 'Invalid Employee PIN.' });
      }
      role = 'employee';
      employeeId = emp.id;
      displayName = emp.name;
      roleTitle = emp.role;
    } else {
      return res.status(400).json({ error: 'Invalid login mode.' });
    }

    const token = crypto.randomBytes(24).toString('hex');
    db.prepare(
      'INSERT INTO sessions (token, role, employee_id, display_name, role_title) VALUES (?, ?, ?, ?, ?)'
    ).run(token, role, employeeId, displayName, roleTitle);

    res.json({
      token,
      user: {
        role,
        employee_id: employeeId,
        display_name: displayName,
        role_title: roleTitle,
      },
    });
  });

  router.get('/me', requireAuth(db), (req, res) => {
    res.json({ user: req.user });
  });

  router.post('/logout', (req, res) => {
    const token = extractToken(req);
    if (token) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    }
    res.json({ logged_out: true });
  });

  return router;
}
