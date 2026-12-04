const verifySession = (req, res, next) => {
  if (!req.isAuthenticated?.() || !req.user) {
    if (req.app.locals.allowGuestAccess && req.session) {
      // Reuse the original development account so pre-auth projects remain accessible.
      req.user = {
        _id: '6ac9ce390ab3d9be664c012f',
        displayName: 'Guest',
        email: '',
        role: 'user'
      };
      req.userId = req.user._id;
      req.isGuest = true;
      return next();
    }
    return res.status(401).json({ error: 'Sign in with Google to continue.' });
  }
  req.userId = req.user._id;
  next(); 
};

module.exports = verifySession;
