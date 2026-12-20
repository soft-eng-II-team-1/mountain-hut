
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import morgan from 'morgan';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import passport from 'passport';
import LocalStrategy from 'passport-local';
import session from 'express-session';
import tableRoutes from './routes/tables.js';
import reservationRoutes from './routes/reservations.js';
import hikerSearchRoutes from './routes/hikerSearch.js';

import { sendEmail } from './config/mailer.js';

import wardenRoutes from './routes/warden.js';
import slotRoutes from './routes/slots.js';
import hikerRoutes from './routes/hikers.js';
import hikeRoutes from './routes/hikes.js';

import UserDao from './dao/UserDAO.js';
const userDao = new UserDao();

import authRoutes from './routes/auth.js';
import { requirePasswordChange } from './middlewares/auth.js';

dotenv.config();

const app = express();
app.disable('x-powered-by');

if (process.env.SERVE_FRONTEND === 'true') {
  const frontendDirectory = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../public',
  );
  app.use(express.static(frontendDirectory));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) {
      return next();
    }

    res.sendFile(path.join(frontendDirectory, 'index.html'));
  });
}

app.use(cors({
  origin: 'http://localhost:5173',
  credentials: true
}));

app.use(express.json());

app.use(morgan('dev'));

passport.use(new LocalStrategy({ usernameField: 'email' }, async function verify(email, password, callback) {
  try {
    const user = await userDao.getUser(email, password);

    if (!user) {
      return callback(null, false, { message: "Email or password incorrect" });
    }
    else {
      return callback(null, user);
    }
  } catch (error) {
    return callback(error);
  }
}));

passport.serializeUser(function (user, callback) {
  callback(null, user);
});

passport.deserializeUser(function (user, callback) {
  callback(null, user);
});

app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: false,
    httpOnly: true,
    maxAge: 1000 * 60 * 60 * 24 // = 86.400.000 millisecondi (esattamente 1 giorno)
  }
}));

app.use(passport.authenticate('session'));

app.use(requirePasswordChange);

app.use('/api/auth', authRoutes);

// Mounts router.post('/'), put('/:tableId'), delete('/:tableId') at /api/tables
app.use('/api/tables', tableRoutes);

// MH-07: GET /api/hikers (search). POST /api/hikers (creation) has its own router on the same path
app.use('/api/hikers', hikerSearchRoutes);

// Mounts router.get('/slots/:slotId/availability') and post('/slots/:slotId/reservations') at /api/slots/...
app.use('/api', reservationRoutes);

// Test email endpoint (useful to verify your email task works!)
app.post('/api/test/email', async (req, res) => {
  try {
    const { to = 'hiker@example.com' } = req.body;
    await sendEmail(
      to,
      'Mountain Hut - Configuration Test',
      'Your emailing system configuration is working properly!'
    );
    res.status(200).json({ message: 'Test email sent! Check backend terminal for the preview link.' });
  } catch (error) {
    console.error('Email error:', error);
    res.status(500).json({ error: 'Failed to send test email' });
  }
});

app.use('/api/warden', wardenRoutes);

// MH-12: GET /api/slots/occupancy, GET /api/slots/:slotId/occupancy
app.use('/api/slots', slotRoutes);

app.use('/api/hikers', hikerRoutes);

// MH-21: GET /api/hikes/active
// MH-22: GET /api/hikes/current, PATCH /api/hikes/:hikeId/complete
app.use('/api/hikes', hikeRoutes);

//error handler 
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});



export default app;