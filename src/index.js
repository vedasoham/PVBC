// Routes: /rsvp and POST /api/rsvp are public; everything else needs an admin login.
// Secrets: ADMIN_USERS ("id:password,id2:password2"), SESSION_SECRET, APPS_SCRIPT_URL, APPS_SCRIPT_KEY,
// MAIL_USERS ("id,id2": the admin IDs allowed to send email).
const SESSION_HOURS = 8;
const COOKIE = 'pvbc_session';
const FIELDS = ['attendance', 'fullName', 'title', 'org', 'email', 'phone'];
const COLUMNS = [
  ['id', 'ID'], ['timestamp', 'Timestamp'], ['attendance', 'Attendance'], ['fullName', 'Full Name'],
  ['title', 'Title / Designation'], ['org', 'Organisation / Institution'], ['email', 'Email'],
  ['phone', 'Phone'], ['source', 'Source'], ['travel', 'Travel'], ['accommodation', 'Accommodation']
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '').toLowerCase() || '/';
    const post = request.method === 'POST';

    if (path === '/rsvp' || path === '/rsvp.html') {
      return env.ASSETS.fetch(new Request(new URL('/rsvp', url), request));
    }
    if (path === '/register' || path === '/register.html') {
      return env.ASSETS.fetch(new Request(new URL('/register', url), request));
    }
    if (path === '/logos/gbu-weblogo.png' || path === '/logos/uoe.png' || path === '/logos/gbu-building.jpg') {
      return env.ASSETS.fetch(request);
    }
    if (path === '/api/rsvp') {
      return post ? submitRsvp(request, env) : json({ error: 'Method not allowed.' }, 405);
    }
    if (!env.SESSION_SECRET || !env.ADMIN_USERS) {
      return new Response('Admin access is not configured.', { status: 503 });
    }
    if (path === '/login') {
      return post ? login(request, env) : loginPage();
    }
    if (path === '/logout') {
      return redirect('/login', sessionCookie('', 0));
    }

    const user = await sessionUser(request, env);
    if (!user) {
      return path.startsWith('/api/') ? json({ error: 'Please sign in again.' }, 401) : redirect('/login');
    }
    if (path === '/api/email') {
      return post ? sendEmails(request, env, user) : json({ error: 'Method not allowed.' }, 405);
    }
    if (path === '/api/responses' || path === '/api/export') {
      let rows;
      try {
        rows = (await callSheet(env, { action: 'list' })).rows;
      } catch (error) {
        console.error(error);
        return json({ error: 'Could not read the master sheet.' }, 502);
      }
      return path === '/api/export' ? csv(filterRows(rows, url.searchParams)) : json({ user, rows, canEmail: canEmail(env, user) });
    }

    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }
};

async function submitRsvp(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request.' }, 400);
  }
  const record = {};
  for (const field of FIELDS) {
    const value = typeof body?.[field] === 'string' ? body[field].trim() : '';
    if ((!value && field !== 'title') || value.length > 200) {
      return json({ error: 'Please fill in all required fields (200 characters maximum).' }, 400);
    }
    record[field] = value;
  }
  const attending = record.attendance.startsWith('Yes');
  for (const field of ['travel', 'accommodation']) {
    if (attending && !['Yes, I need', 'No, I will arrange myself'].includes(body[field])) {
      return json({ error: 'Please answer the travel and accommodation questions.' }, 400);
    }
    record[field] = attending ? body[field] : '';
  }
  record.id = 'PVBC-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  record.source = 'PVBC Official RSVP Form';
  try {
    await callSheet(env, { action: 'add', record });
  } catch (error) {
    console.error(error);
    return json({ error: 'Your response could not be saved. Please try again or contact the organisers.' }, 502);
  }
  return json({ id: record.id });
}

function filterRows(rows, params) {
  const attendance = { Accepted: 'Yes', Declined: 'No' }[params.get('attendance')];
  const starts = (value, prefix) => !prefix || String(value ?? '').startsWith(prefix);
  return rows.filter((row) => starts(row.attendance, attendance)
    && starts(row.travel, params.get('travel')) && starts(row.accommodation, params.get('accommodation')));
}

function canEmail(env, user) {
  return (env.MAIL_USERS ?? '').split(',').map((id) => id.trim()).includes(user);
}

async function sendEmails(request, env, user) {
  if (!canEmail(env, user)) {
    return json({ error: 'Your ID is not allowed to send email.' }, 403);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request.' }, 400);
  }
  // One response's confirmation email, from its button on the dashboard.
  if (typeof body?.id === 'string') {
    try {
      return json(await callSheet(env, { action: 'confirm', id: body.id }));
    } catch (error) {
      console.error(error);
      return json({ error: 'Email was not sent. ' + error.message }, 502);
    }
  }
  const subject = String(body?.subject ?? '').trim();
  const message = String(body?.message ?? '').trim();
  if (!['Accepted', 'Declined'].includes(body?.group) || !subject || !message
    || subject.length > 200 || message.length > 10000) {
    return json({ error: 'Choose a group and enter a subject (200 characters) and a message (10,000 characters).' }, 400);
  }
  try {
    return json(await callSheet(env, { action: 'email', group: body.group, subject, message, test: body.test === true }));
  } catch (error) {
    console.error(error);
    return json({ error: 'Email was not sent. ' + error.message }, 502);
  }
}

async function callSheet(env, data) {
  const response = await fetch(env.APPS_SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ ...data, key: env.APPS_SCRIPT_KEY })
  });
  const result = await response.json();
  if (result.status !== 'ok') {
    throw new Error('Apps Script: ' + result.message);
  }
  return result;
}

function csv(rows) {
  const cell = (value) => {
    let text = String(value ?? '');
    // Stop spreadsheet apps from running a submitted value as a formula.
    if (/^[=@\t\r]/.test(text) || /^[+-](?![\d\s().-]*$)/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const lines = [COLUMNS.map(([, label]) => cell(label)).join(',')];
  for (const row of rows) lines.push(COLUMNS.map(([key]) => cell(row[key])).join(','));
  return new Response('\uFEFF' + lines.join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="pvbc-rsvp-responses.csv"',
      'Cache-Control': 'no-store'
    }
  });
}

function findPassword(env, id) {
  for (const entry of env.ADMIN_USERS.split(',')) {
    const split = entry.indexOf(':');
    if (split > 0 && entry.slice(0, split).trim() === id) return entry.slice(split + 1).trim();
  }
  return '';
}

async function sign(env, text) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = await crypto.subtle.sign('HMAC', key, encoder.encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function login(request, env) {
  const form = await request.formData();
  const id = String(form.get('id') ?? '').trim();
  const password = String(form.get('password') ?? '');
  const expected = findPassword(env, id);
  if (!expected || (await sign(env, password)) !== (await sign(env, expected))) {
    return loginPage('The ID or password is incorrect.', 401);
  }
  const expires = Date.now() + SESSION_HOURS * 3600000;
  // The password is part of the signature, so changing or removing it ends that user's sessions.
  const signature = await sign(env, `${id}\n${expires}\n${expected}`);
  return redirect('/', sessionCookie(`${encodeURIComponent(id)}|${expires}|${signature}`, SESSION_HOURS * 3600));
}

async function sessionUser(request, env) {
  const match = (request.headers.get('Cookie') ?? '').match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`));
  if (!match) return null;
  const [encodedId, expires, signature] = match[1].split('|');
  if (!(Number(expires) > Date.now())) return null;
  let id;
  try {
    id = decodeURIComponent(encodedId);
  } catch {
    return null;
  }
  const password = findPassword(env, id);
  return password && signature === (await sign(env, `${id}\n${expires}\n${password}`)) ? id : null;
}

function sessionCookie(value, maxAge) {
  return `${COOKIE}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Strict`;
}

function redirect(location, cookie) {
  const headers = { Location: location, 'Cache-Control': 'no-store' };
  if (cookie) headers['Set-Cookie'] = cookie;
  return new Response(null, { status: 303, headers });
}

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function loginPage(error = '', status = 200) {
  return new Response(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Admin Login | PVBC</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;box-sizing:border-box;font-family:system-ui,sans-serif;color:#0f172a;background:#fff}
form{width:100%;max-width:360px;padding:28px;border:1px solid #e2e8f0;border-radius:18px;box-shadow:0 8px 30px rgb(15 23 42/8%)}
h1{margin:0 0 4px;color:#1e3a8a;font-size:1.4rem}label{display:block;margin-top:16px;font-weight:700;font-size:.9rem}
input,button{width:100%;box-sizing:border-box;margin-top:6px;padding:12px;border-radius:10px;font:inherit}
input{border:1px solid #cbd5e1}button{margin-top:20px;border:0;background:#1e3a8a;color:#fff;font-weight:700;cursor:pointer}
p[role=alert]{color:#b91c1c}
</style></head><body>
<form method="post" action="/login">
<h1>PVBC Admin Login</h1>
<label for="id">Admin ID</label><input id="id" name="id" autocomplete="username" required autofocus>
<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>
<p role="alert">${error}</p>
<button type="submit">Sign In</button>
</form></body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
