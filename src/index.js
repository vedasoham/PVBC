// Routes: /rsvp, /register, /schedule and the two form POSTs are public; everything else needs an admin login.
// Secrets: ADMIN_USERS ("id:password,id2:password2"), SESSION_SECRET, APPS_SCRIPT_URL, APPS_SCRIPT_KEY.
// The super admin (ID "admin", or SUPERADMIN_ID) can do everything, including creating other logins.
// Every other login sees and does only what the super admin ticks on the Users page.
const SESSION_HOURS = 8;
const COOKIE = 'pvbc_session';
const FIELDS = ['attendance', 'fullName', 'title', 'org', 'email', 'phone'];
const COLUMNS = [
  ['id', 'ID'], ['timestamp', 'Timestamp'], ['attendance', 'Attendance'], ['fullName', 'Full Name'],
  ['title', 'Title / Designation'], ['org', 'Organisation / Institution'], ['email', 'Email'],
  ['phone', 'Phone'], ['source', 'Source'], ['travel', 'Travel'], ['accommodation', 'Accommodation'],
  ['emailSent', 'Response Email']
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
    if (path === '/schedule' || path === '/schedule.html') {
      return env.ASSETS.fetch(new Request(new URL('/schedule', url), request));
    }
    if (path === '/logos/gbu-weblogo.png' || path === '/logos/uoe.png' || path === '/logos/gbu-building.jpg'
      || path === '/logos/govt-gujarat-web.png' || path === '/logos/dst-web.png') {
      return env.ASSETS.fetch(request);
    }
    if (path === '/api/register') {
      return post ? submitRegistration(request, env) : json({ error: 'Method not allowed.' }, 405);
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

    const user = await sessionUser(request, env, post);
    if (!user) {
      return path.startsWith('/api/') ? json({ error: 'Please sign in again.' }, 401) : redirect('/login');
    }
    let access;
    if (path.startsWith('/api/')) {
      try {
        access = await rights(env, user, post);
      } catch (error) {
        console.error(error);
        return json({ error: 'Could not check your access. Please try again.' }, 502);
      }
      const needed = NEEDS[path];
      if (needed && !needed.every((permission) => access.can.includes(permission))) {
        return json({ error: 'Your login does not have access to this. Ask the super admin.' }, 403);
      }
    }
    if (path === '/api/me') {
      return json({ user, ...access });
    }
    if (path === '/api/people') {
      return managePeople(request, env);
    }
    if (path === '/api/users') {
      return manageUsers(request, env, user);
    }
    if (path === '/api/email') {
      return post ? sendEmails(request, env, user) : json({ error: 'Method not allowed.' }, 405);
    }
    if (path === '/api/approve') {
      return post ? approveRegistration(request, env) : json({ error: 'Method not allowed.' }, 405);
    }
    if (path === '/api/registrations' || path === '/api/export-registrations') {
      let rows;
      try {
        rows = (await callSheet(env, { action: 'registrations' })).rows;
      } catch (error) {
        console.error(error);
        return json({ error: 'Could not read the registrations.' }, 502);
      }
      if (path === '/api/registrations') return json({ user, rows, ...access });
      const category = url.searchParams.get('category');
      return csv(rows.filter((row) => !category || row.category === category), REGISTRATION_COLUMNS, 'pvbc-registrations.csv');
    }
    if (path === '/api/responses' || path === '/api/export') {
      let rows;
      try {
        rows = (await callSheet(env, { action: 'list' })).rows;
      } catch (error) {
        console.error(error);
        return json({ error: 'Could not read the master sheet.' }, 502);
      }
      return path === '/api/export' ? csv(filterRows(rows, url.searchParams)) : json({ user, rows, ...access });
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

// The questions each participant category answers: [name, required, allowed values or 'url' or 'words'].
const CATEGORIES = {
  'Academic': [['role', true, ['Student / Research Scholar', 'Faculty / Professor / Scientist']],
    ['designation', true], ['department', true], ['overview', true, 'words']],
  'Startup': [['role', true, ['Founder / Co-Founder', 'Leadership / Core Team', 'Employee']],
    ['stage', true, ['Ideation / Pre-Seed', 'Prototype / MVP', 'Seed / Early Revenue', 'Growth / Scaling']],
    ['overview', true, 'words'], ['website', false, 'url']],
  'Incubation Centre': [['designation', true], ['website', true, 'url']],
  'Investor': [['investorType', true, ['Venture Capital (VC)', 'Angel Investor', 'Corporate VC', 'Family Office', 'Grant / Impact Fund']], ['website', true, 'url']],
  'Government Stakeholder / Other': [['government', true, ['Yes — Government Stakeholder', 'No — Industry / Corporate / Other']],
    ['designation', true], ['website', false, 'url']]
};

async function submitRegistration(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request.' }, 400);
  }
  const category = typeof body?.category === 'string' && Object.hasOwn(CATEGORIES, body.category) ? body.category : '';
  if (!category || body.consent !== 'Yes') {
    return json({ error: 'Choose a participant category and accept the declaration.' }, 400);
  }
  const record = { category, consent: 'Yes' };
  const questions = [['fullName', true], ['email', true], ['phone', true], ['location', true], ['org', true],
    ...CATEGORIES[category], ['expectations', true, 'words']];
  for (const [name, required, rule] of questions) {
    const value = typeof body[name] === 'string' ? body[name].trim() : '';
    let ok = value.length <= (rule === 'words' ? 1500 : 200);
    if (!value) {
      ok = !required;
    } else if (rule === 'words') {
      ok = ok && value.split(/\s+/).length <= 150;
    } else if (rule === 'url') {
      ok = ok && /^https?:\/\/[^\s]+\.[^\s]+$/i.test(value);
    } else if (rule) {
      ok = rule.includes(value);
    }
    if (!ok) {
      return json({ error: 'Please check your answer for: ' + name + '.' }, 400);
    }
    record[name] = value;
  }
  record.id = 'PVBC-R-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  try {
    await callSheet(env, { action: 'register', record });
  } catch (error) {
    console.error(error);
    return json({ error: 'Your registration could not be saved. Please try again or contact the organisers.' }, 502);
  }
  return json({ id: record.id });
}

function filterRows(rows, params) {
  const attendance = { Accepted: 'Yes', Declined: 'No' }[params.get('attendance')];
  const starts = (value, prefix) => !prefix || String(value ?? '').startsWith(prefix);
  return rows.filter((row) => starts(row.attendance, attendance)
    && starts(row.travel, params.get('travel')) && starts(row.accommodation, params.get('accommodation')));
}

// Needs the "approve" permission.
async function approveRegistration(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request.' }, 400);
  }
  if (typeof body?.id !== 'string' || !['Approved', 'Rejected', ''].includes(body.decision)) {
    return json({ error: 'Invalid request.' }, 400);
  }
  try {
    return json(await callSheet(env, { action: 'approve', id: body.id, decision: body.decision }));
  } catch (error) {
    console.error(error);
    return json({ error: 'The decision was not saved. ' + error.message }, 502);
  }
}

function isSuperAdmin(env, user) {
  return user === (env.SUPERADMIN_ID || 'admin') && Boolean(findPassword(env, user));
}

// What the super admin can allow each user. The super admin has all of them.
const PERMISSIONS = ['rsvp', 'registrations', 'approve', 'download', 'idcards'];
const NEEDS = {
  '/api/responses': ['rsvp'],
  '/api/export': ['rsvp', 'download'],
  '/api/registrations': ['registrations'],
  '/api/export-registrations': ['registrations', 'download'],
  '/api/approve': ['registrations', 'approve'],
  '/api/people': ['idcards']
};

// A login with nothing ticked, including any other Cloudflare login, can see no data.
async function rights(env, user, fresh) {
  if (isSuperAdmin(env, user)) {
    return { isSuper: true, canEmail: true, can: PERMISSIONS };
  }
  const entry = findPassword(env, user) ? null : (await sheetUsers(env, fresh)).find((item) => item.id === user);
  return { isSuper: false, canEmail: false, can: cleanPermissions(String(entry?.permissions ?? '').split(',')) };
}

function cleanPermissions(list) {
  const chosen = Array.isArray(list) ? list : [];
  // Deciding on a registration means seeing it.
  return PERMISSIONS.filter((item) => chosen.includes(item) || (item === 'registrations' && chosen.includes('approve')));
}

async function manageUsers(request, env, user) {
  if (!isSuperAdmin(env, user)) {
    return json({ error: 'Only the super admin can manage users.' }, 403);
  }
  try {
    if (request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const id = String(body?.id ?? '').trim();
      if (!/^[A-Za-z0-9._@-]{3,60}$/.test(id)) {
        return json({ error: 'The ID needs 3 to 60 letters, numbers, dots, dashes, underscores or @.' }, 400);
      }
      if (findPassword(env, id)) {
        return json({ error: 'That ID is set up in Cloudflare and cannot be changed here.' }, 400);
      }
      if (body.remove === true) {
        await callSheet(env, { action: 'removeUser', id });
      } else if (body.password === undefined) {
        await callSheet(env, { action: 'setAccess', id, permissions: cleanPermissions(body.permissions).join(',') });
      } else {
        const password = String(body.password ?? '');
        if (password.length < 8 || password.length > 100) {
          return json({ error: 'The password needs at least 8 characters.' }, 400);
        }
        await callSheet(env, {
          action: 'saveUser', id, hash: await userHash(env, id, password),
          permissions: cleanPermissions(body.permissions).join(',')
        });
      }
    }
    const users = await sheetUsers(env, true);
    if (users.some((item) => item.permissions === undefined)) {
      return json({ error: 'Publish the latest Apps Script (New version) before setting access.' }, 502);
    }
    return json({ users: users.map(({ id, created, permissions }) => ({ id, created, permissions: permissions.split(',').filter(Boolean) })) });
  } catch (error) {
    console.error(error);
    return json({ error: 'Could not reach the user list. ' + error.message }, 502);
  }
}

const userHash = (env, id, password) => sign(env, `user\n${id}\n${password}`);

// Kept for a minute so that each click does not wait for the sheet. Changes are checked afresh.
let userCache = { at: 0, users: [] };

async function sheetUsers(env, fresh) {
  if (fresh || Date.now() - userCache.at > 60000) {
    userCache = { at: Date.now(), users: (await callSheet(env, { action: 'users' })).users };
  }
  return userCache.users;
}

const CARD_CATEGORIES = ['Speaker', 'Invitee', 'Delegate', 'Committee Member', 'Volunteer', 'GBU Member'];

// The ID card list: GET returns it; POST adds or changes people, or removes one.
async function managePeople(request, env) {
  try {
    if (request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (typeof body?.remove === 'string') {
        await callSheet(env, { action: 'removePerson', id: body.remove });
      } else {
        const list = Array.isArray(body?.people) ? body.people : [];
        const people = list.map(cardPerson);
        if (!people.length || people.length > 500 || people.includes(null)) {
          return json({ error: 'Each person needs a name (100 characters), a category, and details of at most 150 characters.' }, 400);
        }
        await callSheet(env, { action: 'savePeople', people });
      }
    }
    return json({ rows: (await callSheet(env, { action: 'people' })).rows });
  } catch (error) {
    console.error(error);
    return json({ error: 'Could not reach the ID card list. Publish the latest Apps Script if you have not. ' + error.message }, 502);
  }
}

// A checked copy of one person, with a new ID number if they have none; null if something is wrong.
function cardPerson(input) {
  const text = (name) => (typeof input?.[name] === 'string' ? input[name].trim() : '');
  const person = { id: text('id'), fullName: text('fullName'), designation: text('designation'), org: text('org'), category: text('category') };
  if (!person.fullName || person.fullName.length > 100 || person.designation.length > 150 || person.org.length > 150
    || !CARD_CATEGORIES.includes(person.category) || (person.id && !/^[A-Za-z0-9-]{3,40}$/.test(person.id))) {
    return null;
  }
  person.id ||= 'PVBC-' + person.category.slice(0, 3).toUpperCase() + '-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  return person;
}

async function sendEmails(request, env, user) {
  if (!isSuperAdmin(env, user)) {
    return json({ error: 'Only the super admin can send email.' }, 403);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request.' }, 400);
  }
  // One person's email, from the button beside their RSVP or registration.
  if (typeof body?.id === 'string') {
    const action = body.type === 'registration' ? 'confirmRegistration' : 'confirm';
    try {
      return json(await callSheet(env, { action, id: body.id }));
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

const REGISTRATION_COLUMNS = [
  ['id', 'ID'], ['timestamp', 'Timestamp'], ['fullName', 'Full Name'], ['email', 'Email'], ['phone', 'Phone'],
  ['location', 'City, State, Country'], ['org', 'Organisation'], ['category', 'Category'], ['role', 'Role'],
  ['designation', 'Designation / Programme'], ['department', 'Department / Discipline'], ['overview', 'Overview'],
  ['stage', 'Startup Stage'], ['website', 'Website'],
  ['investorType', 'Investor Type'],
  ['government', 'Government Representative'], ['expectations', 'Expectations'], ['consent', 'Consent'],
  ['approval', 'Approval'], ['emailSent', 'Response Email'],
  ['decisionEmail', 'Decision Email']
];

function csv(rows, columns = COLUMNS, filename = 'pvbc-rsvp-responses.csv') {
  const cell = (value) => {
    let text = String(value ?? '');
    // Stop spreadsheet apps from running a submitted value as a formula.
    if (/^[=@\t\r]/.test(text) || /^[+-](?![\d\s().-]*$)/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const lines = [columns.map(([, label]) => cell(label)).join(',')];
  for (const row of rows) lines.push(columns.map(([key]) => cell(row[key])).join(','));
  return new Response('\uFEFF' + lines.join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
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
  // Cloudflare logins are checked against the secret, others against the stored hash.
  let stamp = findPassword(env, id);
  let ok = Boolean(stamp) && (await sign(env, password)) === (await sign(env, stamp));
  if (!stamp) {
    try {
      stamp = (await sheetUsers(env, true)).find((user) => user.id === id)?.hash ?? '';
    } catch (error) {
      console.error(error);
      return loginPage('Sign-in is unavailable just now. Please try again.', 502);
    }
    ok = Boolean(stamp) && (await userHash(env, id, password)) === stamp;
  }
  if (!ok) {
    return loginPage('The ID or password is incorrect.', 401);
  }
  const expires = Date.now() + SESSION_HOURS * 3600000;
  // The password (or its hash) is part of the signature, so changing or removing it ends that user's sessions.
  const signature = await sign(env, `${id}\n${expires}\n${stamp}`);
  return redirect('/', sessionCookie(`${encodeURIComponent(id)}|${expires}|${signature}`, SESSION_HOURS * 3600));
}

async function sessionUser(request, env, fresh) {
  const match = (request.headers.get('Cookie') ?? '').match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`));
  if (!match) return null;
  const [encodedId, expires, signature] = match[1].split('|');
  if (!(Number(expires) > Date.now())) return null;
  let id;
  let stamp;
  try {
    id = decodeURIComponent(encodedId);
    stamp = findPassword(env, id) || (await sheetUsers(env, fresh)).find((user) => user.id === id)?.hash;
  } catch {
    return null;
  }
  return stamp && signature === (await sign(env, `${id}\n${expires}\n${stamp}`)) ? id : null;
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
