/**
 * Extracts bearer token from Authorization header or x-auth-token.
 * @param {import('express').Request} req
 */
export function extractToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const alt = req.headers['x-auth-token'];
  return typeof alt === 'string' ? alt.trim() : '';
}

/**
 * Requires a valid authenticated session (owner or employee).
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function requireAuth(db) {
  return (req, res, next) => {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const session = db
      .prepare('SELECT token, role, employee_id, display_name, role_title FROM sessions WHERE token = ?')
      .get(token);

    if (!session) {
      return res.status(401).json({ error: 'Invalid or expired session.' });
    }

    req.user = session;
    next();
  };
}

/**
 * Restricts an endpoint strictly to the Shop Owner role.
 */
export function requireOwner(req, res, next) {
  if (!req.user || req.user.role !== 'owner') {
    return res.status(403).json({ error: 'Owner access required for this module.' });
  }
  next();
}
