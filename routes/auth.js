const express = require('express');
const verifySession = require('../middleware/verifySession');
const { getCsrfToken, verifyCsrf } = require('../middleware/verifyCsrf');

function createAuthRouter(passport, { cookieName, cookieOptions, googleSignInAvailable }) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.use('/google', (req, res, next) => {
    if (!googleSignInAvailable) {
      return res.status(503).json({ error: 'Google sign-in is not configured. Use the guest workspace instead.' });
    }
    next();
  });
  router.get('/google', passport.authenticate('google'));

  router.get('/google/callback', (req, res, next) => {
    console.log('GOOGLE CALLBACK ROUTE HIT');
    
    console.log('Query:', req.query);
    try {
    if (typeof req.query.code !== 'string' || !req.query.code) {
      console.log('NO CODE RETURNED');
      return res.redirect('/?authError=google');
    }
    console.log("Passport authenticate called");
    } catch (e) {
  console.error('ERROR BEFORE PASSPORT', e);
}
    passport.authenticate('google', (error, user, info) => {
  console.log('=== PASSPORT CALLBACK ===');
  console.log('Error:', error);
  console.log('User:', user);
  console.log('Info:', info);

  if (error || !user) {
    console.log('=== AUTH FAILED ===');
    return res.redirect('/?authError=google');
  }

  console.log('=== AUTH SUCCEEDED ===');

  req.logIn(user, loginError => {
    console.log('Login Error:', loginError);

    if (loginError) return next(loginError);

    console.log('=== LOGIN SUCCEEDED ===');
    res.redirect('/');
  });
})(req, res, next);
});
  router.get('/me', verifySession, (req, res) => {
    const { _id, displayName, email, role } = req.user;
    res.json({
      user: { id: _id.toString(), displayName, email, role },
      isGuest: Boolean(req.isGuest),
      googleSignInAvailable,
      csrfToken: getCsrfToken(req)
    });
  });

  router.post('/logout', verifySession, verifyCsrf, (req, res, next) => {
    req.logout(error => {
      if (error) return next(error);
      req.session.destroy(destroyError => {
        if (destroyError) return next(destroyError);
        res.clearCookie(cookieName, cookieOptions);
        res.sendStatus(204);
      });
    });
  });

  router.use((error, req, res, next) => {
    res.status(500).json({ error: 'Authentication is unavailable. Please try again.' });
  });
  return router;
}

module.exports = createAuthRouter;
