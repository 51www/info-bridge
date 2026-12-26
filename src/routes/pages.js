import express from 'express';
import db from '../db.js';
import { verifyPassword, createSessionToken, verifySessionToken } from '../auth.js';
import { SESSION_COOKIE } from './api.js';

const router = express.Router();

function currentUser(req) {
  const session = verifySessionToken(req.cookies?.[SESSION_COOKIE]);
  if (!session) return null;
  return db.prepare('SELECT id, username FROM users WHERE id = ?').get(session.uid) || null;
}

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 7 * 24 * 3600 * 1000,
    path: '/',
  });
}

function requirePage(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.redirect('/login');
  req.user = user;
  next();
}

router.get('/login', (req, res) => {
  if (currentUser(req)) return res.redirect('/messages');
  res.render('login', { error: null, username: '' });
});

router.post('/login', express.urlencoded({ extended: false }), (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const user = db.prepare('SELECT * FROM users WHERE id = 1').get();
  if (!user || username !== user.username || !verifyPassword(password, user.password_hash)) {
    return res.status(401).render('login', { error: '用户名或密码不正确', username });
  }
  setSessionCookie(res, createSessionToken(1));
  res.redirect('/messages');
});

router.post('/logout', (_req, res) => {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.redirect('/login');
});

router.get('/', (_req, res) => res.redirect('/messages'));

const PAGES = [
  { path: '/messages', view: 'messages', title: '消息管理', active: 'messages' },
  { path: '/files', view: 'files', title: '文件管理', active: 'files' },
  { path: '/apikeys', view: 'apikeys', title: 'API Key 管理', active: 'apikeys' },
  { path: '/account', view: 'account', title: '账号管理', active: 'account' },
];

for (const p of PAGES) {
  router.get(p.path, requirePage, (req, res) => {
    res.render(p.view, { title: p.title, active: p.active, username: req.user.username });
  });
}

export default router;