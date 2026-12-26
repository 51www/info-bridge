import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { marked } from 'marked';
import { ROOT_DIR, get } from '../db.js';
import { verifyPassword, createSessionToken, verifySessionToken } from '../auth.js';
import { SESSION_COOKIE } from './api.js';

const router = express.Router();

async function currentUser(req) {
  const session = verifySessionToken(req.cookies?.[SESSION_COOKIE]);
  if (!session) return null;
  return (await get('SELECT id, username FROM users WHERE id = ?', [session.uid])) || null;
}

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 7 * 24 * 3600 * 1000,
    path: '/',
  });
}

async function requirePage(req, res, next) {
  try {
    const user = await currentUser(req);
    if (!user) return res.redirect('/login');
    req.user = user;
    next();
  } catch (e) {
    next(e);
  }
}

router.get('/login', async (req, res) => {
  if (await currentUser(req)) return res.redirect('/messages');
  res.render('login', { error: null, username: '' });
});

router.post('/login', express.urlencoded({ extended: false }), async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const user = await get('SELECT * FROM users WHERE id = 1');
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
    res.render(p.view, { title: p.title, active: p.active, username: req.user.username, loggedIn: true });
  });
}

/* 接口文档页面：把 docs/API.md 渲染成页面，挂在 /docs（无需登录也能看） */
router.get('/docs', async (req, res, next) => {
  try {
    const user = await currentUser(req);
    let md = fs.readFileSync(path.join(ROOT_DIR, 'docs', 'API.md'), 'utf8');
    // 去掉 markdown 的一级标题（页面头部单独渲染）与「目录」块（页面左侧自动生成目录）
    md = md.replace(/^# .*\r?\n+/, '');
    md = md.replace(/^## 目录[\s\S]*?\r?\n---\r?\n/m, '');
    const docsHtml = await marked.parse(md, { gfm: true });
    res.render('docs', {
      title: '接口文档',
      active: 'docs',
      username: user ? user.username : '',
      loggedIn: !!user,
      docsHtml,
    });
  } catch (e) {
    next(e);
  }
});

export default router;