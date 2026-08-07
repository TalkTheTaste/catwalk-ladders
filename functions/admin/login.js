import { createAdminToken } from '../_lib.js';

function loginPage(error = '') {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin Login</title>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600&display=swap" rel="stylesheet">
<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Geist',sans-serif;background:#0c0c0b;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}
.card{background:#f7f5f0;border-radius:20px;padding:40px;width:100%;max-width:400px;box-shadow:0 32px 80px rgba(0,0,0,.4)}
.logo{font-size:22px;font-weight:500;margin-bottom:4px;color:#0c0c0b}.logo em{color:#c8960c;font-style:normal}
.by{font-size:12px;color:#9ca3af;margin-bottom:32px}
.field{margin-bottom:14px}.field label{display:block;font-size:12px;font-weight:500;color:#6b7280;margin-bottom:6px}
.field input{width:100%;padding:11px 14px;border:1.5px solid #e5e1d8;border-radius:10px;font-size:14px;outline:none}
.btn{width:100%;padding:13px;background:#0c0c0b;color:#f7f5f0;border:none;border-radius:10px;font-size:15px;font-weight:500;cursor:pointer;margin-top:8px}
.err{background:#fef2f2;border:1px solid rgba(220,38,38,.2);border-radius:8px;padding:10px 14px;font-size:13px;color:#dc2626;margin-bottom:16px}</style>
</head><body><div class="card">
<div class="logo">Catwalks <em>&amp; Ladders</em></div><div class="by">Admin &middot; ABT Steel Contracting</div>
${error ? `<div class="err">${error}</div>` : ''}
<form method="POST" action="/admin/login">
<div class="field"><label>Username</label><input type="text" name="username" required></div>
<div class="field"><label>Password</label><input type="password" name="password" required></div>
<button type="submit" class="btn">Sign in →</button></form></div></body></html>`;
}

export async function onRequestGet() {
  return new Response(loginPage(), { headers: { 'Content-Type': 'text/html' } });
}

export async function onRequestPost({ request, env }) {
  const form = await request.formData();
  const username = form.get('username');
  const password = form.get('password');

  if (username === env.ADMIN_USERNAME && password === env.ADMIN_PASSWORD) {
    const token = await createAdminToken(env.SESSION_SECRET || 'dev-secret-change-me');
    return new Response(null, {
      status: 302,
      headers: {
        'Location': '/admin',
        'Set-Cookie': `admin_session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800`,
      },
    });
  }
  return new Response(loginPage('Invalid credentials.'), {
    status: 401,
    headers: { 'Content-Type': 'text/html' },
  });
}
