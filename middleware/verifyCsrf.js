const { randomBytes, timingSafeEqual } = require('node:crypto');

function getCsrfToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = randomBytes(32).toString('hex');
  return req.session.csrfToken;
}

function verifyCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const expected = req.session?.csrfToken;
  const supplied = req.get('X-CSRF-Token');
  if (typeof expected !== 'string' || typeof supplied !== 'string') {
    return res.status(403).json({ error: 'Missing or invalid CSRF token. Reload the page and try again.' });
  }
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return res.status(403).json({ error: 'Missing or invalid CSRF token. Reload the page and try again.' });
  }
  next();
}

module.exports = { getCsrfToken, verifyCsrf };
