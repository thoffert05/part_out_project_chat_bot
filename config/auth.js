const session = require('express-session');
const { randomBytes } = require('node:crypto');
const { MongoStore } = require('connect-mongo');
const { Passport } = require('passport');
const GoogleStrategy = require('passport-google-oidc');
const User = require('../models/User');
const createAuthRouter = require('../routes/auth');

// Dependencies can be supplied by tests without connecting to Google or MongoDB.
function configureAuth(app, { env = process.env, store, userModel = User } = {}) {
  console.log('=== Entering Auth Function ===');
  const production = env.NODE_ENV === 'production';
  // Teammates can run locally without setting up Google; production stays protected.
  app.locals.allowGuestAccess = env.ALLOW_GUEST_ACCESS !== 'false' && !production;
  const googleKeys = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_CALLBACK_URL'];
  const googleSignInAvailable = googleKeys.every(key => env[key]?.trim());
  if (!app.locals.allowGuestAccess) {
    for (const key of [...googleKeys, 'SESSION_SECRET']) {
      if (!env[key]?.trim()) throw new Error(`${key} must be set in .env.`);
    }
  }
  // A temporary development secret avoids requiring extra teammate configuration.
  // Set SESSION_SECRET to keep login sessions valid across server restarts.
  const sessionSecret = env.SESSION_SECRET?.trim() || randomBytes(32).toString('hex');
  if (sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 characters.');
  }
  const callbackURL = googleSignInAvailable ? new URL(env.GOOGLE_CALLBACK_URL) : null;
  if (production && callbackURL.protocol !== 'https:') {
    throw new Error('GOOGLE_CALLBACK_URL must use HTTPS in production.');
  }

  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: production, path: '/' };
  const cookieName = 'partout.sid';
  if (env.TRUST_PROXY === '1') app.set('trust proxy', 1);

  // Initialize and bind sessionMiddlware for use in Express and Socket.IO
  const sessionMiddleware = session({
    name: cookieName,
    secret: sessionSecret,
    store: store || MongoStore.create({
      mongoUrl: env.MONGODB_URI || 'mongodb://localhost:27017/partOutDB',
      collectionName: 'sessions'
    }),
    resave: false,
    saveUninitialized: false,
    cookie: { ...cookieOptions, maxAge: 24 * 60 * 60 * 1000 }
  });

  app.locals.sessionMiddleware = sessionMiddleware;
  app.use(sessionMiddleware);

  const passport = new Passport();
  if (googleSignInAvailable) passport.use(new GoogleStrategy({
    clientID: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    callbackURL: env.GOOGLE_CALLBACK_URL,
    scope: ['email', 'profile'], // The strategy adds openid automatically.
    nonce: true
  }, async (issuer, profile, done) => {
    console.log('=== Entering Function ===');
    try {
      console.log('=== GOOGLE LOGIN START ===');
    console.log('Issuer:', issuer);
    console.log('Profile ID:', profile?.id);
    console.log('Email:', profile?.emails?.[0]?.value);
    console.log('Display Name:', profile?.displayName);
      if (issuer !== 'https://accounts.google.com' || !profile.id) 
      {
        console.log('Issuer:', issuer);
console.log('Profile ID:', profile.id);
         console.log('FAILED ISSUER OR PROFILE CHECK');
        return done(null, false);
      }
     
      // Match Google's stable subject ID, never link accounts by email alone.
      const user = await userModel.findOneAndUpdate(
        { googleId: profile.id },
        {
          $set: {
            displayName: profile.displayName || 'Google user',
            email: profile.emails?.[0]?.value || ''
          },
          $setOnInsert: { username: `google_${profile.id}`, role: 'user' }
        },
        { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }
      );
      console.log('DATABASE UPSERT SUCCESS');
    console.log('USER ID:', user?._id);
    console.log('USERNAME:', user?.username);
      done(null, user);
    } catch (error) {
      console.error('GOOGLE AUTH ERROR');
    console.error(error);
      done(error);
    }
  }));

  passport.serializeUser((user, done) => done(null, { id: user._id.toString(), role: user.role }));
  passport.deserializeUser(async (user, done) => {
    try {
      done(null, await userModel.findById(user.id) || false);
    } catch (error) {
      done(error);
    }
  });

  app.use(passport.initialize());
  app.use(passport.session());
  app.use('/auth', createAuthRouter(passport, { cookieName, cookieOptions, googleSignInAvailable }));
  console.log('=== Returning Passport ===');
  return passport;
}

module.exports = configureAuth;
