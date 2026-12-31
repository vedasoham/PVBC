// Google Sheet backend: RSVP and Registrations tabs, plus Master_Sheet with every entry. Deploy this from the Google Sheet:
// 1. Extensions > Apps Script, paste this file.
// 2. Project Settings > Script Properties: add API_KEY = the APPS_SCRIPT_KEY value in .dev.vars.
// 3. Deploy > New deployment > Web app; Execute as: Me; Who has access: Anyone.
// 4. Set up mail_relay.gs as pa2director, then add Script Properties MAIL_RELAY_URL (its web app URL)
//    and MAIL_RELAY_KEY (its RELAY_KEY). Without them, mail is sent from this account.
const SHEET_NAME = 'RSVP';
const REGISTRATION_SHEET = 'Registrations';
const MASTER_NAME = 'Master_Sheet';
const KEYS = ['id', 'timestamp', 'attendance', 'fullName', 'title', 'org', 'email', 'phone', 'source',
  'travel', 'accommodation', 'emailSent'];
const HEADERS = ['ID', 'Timestamp', 'Attendance', 'Full Name', 'Title / Designation',
  'Organisation / Institution', 'Email', 'Phone', 'Source',
  'Travel', 'Accommodation', 'Response Email'];
const LOG_NAME = 'Mail_Log';
// Participant registrations are kept on their own tab: [field, column heading].
const REGISTRATIONS = [['id', 'ID'], ['timestamp', 'Timestamp'], ['fullName', 'Full Name'], ['email', 'Email'],
  ['phone', 'Phone'], ['location', 'City, State, Country'], ['org', 'Organisation'], ['category', 'Category'],
  ['role', 'Role'], ['designation', 'Designation / Programme'], ['department', 'Department / Discipline'],
  ['overview', 'Overview'], ['stage', 'Startup Stage'], ['website', 'Website'],
  ['investorType', 'Investor Type'],
  ['government', 'Government Representative'], ['expectations', 'Expectations'], ['consent', 'Consent'],
  ['emailSent', 'Response Email'],
  ['approval', 'Approval'], ['decisionEmail', 'Decision Email']];
const REGISTRATION_KEYS = REGISTRATIONS.map(function (column) { return column[0]; });
// Master_Sheet holds every entry from both forms: [field, column heading].
const MASTER = [['id', 'ID'], ['timestamp', 'Timestamp'], ['form', 'Form'], ['fullName', 'Full Name'], ['email', 'Email'],
  ['phone', 'Phone'], ['org', 'Organisation'], ['attendance', 'Attendance'], ['title', 'Title / Designation'],
  ['travel', 'Travel'], ['accommodation', 'Accommodation']]
  .concat(REGISTRATIONS.filter(function (column) {
    return ['id', 'timestamp', 'fullName', 'email', 'phone', 'org', 'emailSent', 'approval', 'decisionEmail'].indexOf(column[0]) === -1;
  }), [['source', 'Source'], ['emailSent', 'Response Email'], ['approval', 'Approval'], ['decisionEmail', 'Decision Email']]);
const MASTER_KEYS = MASTER.map(function (column) { return column[0]; });
const BATCH_SIZE = 40;

// Automatic reply to everyone who submits the form. Edit the wording here, then deploy a new version.
// {name} and {organisation} are replaced. A blank line (\n\n) starts a new paragraph.
const EMAILS = {
  Accepted: {
    subject: 'RSVP Confirmed: Pre-Vibrant Gujarat Summit 2027 BioVenture Connect (9–10 January 2027)',
    status: 'RSVP Confirmed',
    colour: '#047857',
    tint: '#ECFDF5',
    before: 'Dear {name},\n\nThank you for confirming your presence. We look forward to welcoming you at the Gujarat Biotechnology University campus for Pre-Vibrant Gujarat Summit 2027 BioVenture Connect, jointly organised by Gujarat Biotechnology University (GBU) and the University of Edinburgh (UoE).',
    after: 'The detailed programme schedule and arrival instructions will be shared with you closer to the event. For any queries or assistance, please contact Mr. Chirag Rathod, Placement Officer and Industry-Academia Connector, Gujarat Biotechnology University, at placementcell@gbu.edu.in.'
  },
  SelfArranged: {
    subject: 'RSVP Confirmed: Pre-Vibrant Gujarat Summit 2027 BioVenture Connect (9–10 January 2027)',
    status: 'RSVP Confirmed',
    colour: '#047857',
    tint: '#ECFDF5',
    before: 'Dear {name},\n\nThank you for confirming your presence. We look forward to welcoming you at the Gujarat Biotechnology University campus for Pre-Vibrant Gujarat Summit 2027 BioVenture Connect, jointly organised by Gujarat Biotechnology University (GBU) and the University of Edinburgh (UoE).\n\nWe have noted that you will be making your own travel and accommodation arrangements.',
    after: 'The detailed programme schedule and venue arrival instructions will be shared with you closer to the event. If your travel or accommodation plans change, or for any queries, please contact Mr. Chirag Rathod, Placement Officer and Industry-Academia Connector, Gujarat Biotechnology University, at placementcell@gbu.edu.in.'
  },
  Registered: {
    subject: 'Registration Received: Pre-Vibrant Gujarat Summit 2027 BioVenture Connect (9–10 January 2027)',
    status: 'Registration Received',
    colour: '#047857',
    tint: '#ECFDF5',
    before: 'Dear {name},\n\nThank you for registering for Pre-Vibrant Gujarat Summit 2027 BioVenture Connect, jointly organised by Gujarat Biotechnology University (GBU) and the University of Edinburgh (UoE). We have received your details.',
    after: 'Your registration is awaiting approval. You will receive an email from us soon.\n\nFor any queries or assistance, please contact Mr. Chirag Rathod, Placement Officer and Industry-Academia Connector, Gujarat Biotechnology University, at placementcell@gbu.edu.in.'
  },
  // Sent when the organisers approve or reject a registration on the dashboard.
  Approved: {
    subject: 'Registration Approved: Pre-Vibrant Gujarat Summit 2027 BioVenture Connect (9–10 January 2027)',
    status: 'Registration Approved',
    colour: '#047857',
    tint: '#ECFDF5',
    before: 'Dear {name},\n\nWe are pleased to inform you that your registration for Pre-Vibrant Gujarat Summit 2027 BioVenture Connect, jointly organised by Gujarat Biotechnology University (GBU) and the University of Edinburgh (UoE), has been approved. We look forward to welcoming you at the Gujarat Biotechnology University campus.',
    after: 'Please keep your Registration ID for reference. The detailed programme schedule and arrival instructions will be shared with you closer to the event.\n\nFor any queries or assistance, please contact Mr. Chirag Rathod, Placement Officer and Industry-Academia Connector, Gujarat Biotechnology University, at placementcell@gbu.edu.in.'
  },
  Rejected: {
    subject: 'Registration Update: Pre-Vibrant Gujarat Summit 2027 BioVenture Connect (9–10 January 2027)',
    status: 'Registration Update',
    colour: '#334155',
    tint: '#F1F5F9',
    before: 'Dear {name},\n\nThank you for your interest in Pre-Vibrant Gujarat Summit 2027 BioVenture Connect. After review, we regret to inform you that we are unable to approve your registration for this event.',
    after: 'We appreciate the time you took to apply and hope to welcome you at a future event.\n\nFor any queries or assistance, please contact Mr. Chirag Rathod, Placement Officer and Industry-Academia Connector, Gujarat Biotechnology University, at placementcell@gbu.edu.in.'
  },
  Declined: {
    subject: 'Response Recorded: Pre-Vibrant Gujarat Summit 2027 BioVenture Connect (9–10 January 2027)',
    status: 'Response Recorded',
    colour: '#334155',
    tint: '#F1F5F9',
    before: 'Dear {name},\n\nThank you for letting us know. While we regret that you are unable to join us on this occasion for Pre-Vibrant Gujarat Summit 2027 BioVenture Connect, we value your association and look forward to welcoming you at future events. Should your schedule change, or if you would like to nominate a representative from {organisation}, please feel free to reach out to Mr. Chirag Rathod, Placement Officer and Industry-Academia Connector, Gujarat Biotechnology University, at placementcell@gbu.edu.in.',
    after: ''
  }
};
const EVENT_DETAILS = [['Dates', '9–10 January 2027'],
  ['Venue', 'GBU Campus, GIFT City Road, Gandhinagar, Gujarat, India']];
const SIGN_OFF = 'Warm regards,\nOrganising Committee\nPre-Vibrant Gujarat Summit 2027 BioVenture Connect\n' +
  'Gujarat Biotechnology University & University of Edinburgh';
// Every email goes from this address, or not at all.
const SENDER = 'pa2director@gbu.edu.in';
const CONTACT = 'placementcell@gbu.edu.in';
const REPLY_FOOTER = 'This is a computer-generated email. Please do not reply to it.';
// Logos in the email are loaded from the website.
const SITE = 'https://pvbc.bioventure.workers.dev';

function doPost(e) {
  const payload = JSON.parse(e.postData.contents);
  const apiKey = PropertiesService.getScriptProperties().getProperty('API_KEY');
  if (!apiKey || payload.key !== apiKey) {
    return reply({ status: 'error', message: 'Unauthorized' });
  }

  setUpSheets(false);

  // Email runs outside the lock below, so RSVP submissions are not held up while sending.
  if (payload.action === 'registrations') {
    return reply({ status: 'ok', rows: listRegistrations() });
  }
  if (payload.action === 'list') {
    return reply({ status: 'ok', rows: listResponses() });
  }
  if (payload.action === 'people') {
    return reply({ status: 'ok', rows: listPeople() });
  }
  if (payload.action === 'savePeople' || payload.action === 'removePerson') {
    return reply(changePeople(payload));
  }
  if (payload.action === 'register') {
    return reply(saveRegistration(payload.record));
  }
  if (payload.action === 'users') {
    return reply({ status: 'ok', users: listUsers() });
  }
  if (['saveUser', 'removeUser', 'setAccess'].indexOf(payload.action) !== -1) {
    return reply(changeUser(payload));
  }
  if (payload.action === 'approve') {
    return reply(setApproval(payload.id, payload.decision));
  }
  if (payload.action === 'confirmRegistration') {
    return reply(resendRegistrationEmail(payload.id));
  }
  if (payload.action === 'confirm') {
    return reply(resendConfirmation(payload.id));
  }
  if (payload.action === 'email') {
    return reply(sendEmails(payload));
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(SHEET_NAME) || spreadsheet.insertSheet(SHEET_NAME);
    // Also adds new column headings to a sheet that already has responses.
    if (sheet.getLastColumn() < HEADERS.length) {
      sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
      sheet.setFrozenRows(1);
    }

    if (payload.action === 'add') {
      // The leading apostrophe stores input as plain text, never as a formula.
      const entry = Object.assign({}, payload.record, { timestamp: new Date(), form: 'RSVP' });
      sheet.appendRow(rowFor(KEYS, entry));
      addToMaster(spreadsheet, entry);
      SpreadsheetApp.flush();
      lock.releaseLock();
      sendConfirmation(payload.record);
      return reply({ status: 'ok' });
    }

    return reply({ status: 'error', message: 'Unknown action' });
  } finally {
    lock.releaseLock();
  }
}

// Run this from the editor to grant the permissions and check the mail setup, before deploying.
function authorizeMail() {
  // Shows Google's permission screen if any permission is still missing.
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  Logger.log('This account: ' + Session.getEffectiveUser().getEmail());
  try {
    if (relay()) {
      const check = callRelay({ action: 'check' });
      Logger.log('Ready: emails go through the relay, from ' + check.sender + '. Left today: ' + check.left);
    } else {
      senderOptions();
      Logger.log('Ready: emails will be sent from this account as ' + SENDER);
    }
  } catch (error) {
    Logger.log('NOT ready: ' + error.message);
  }
}

// The relay's address and key, or null if it has not been set up.
function relay() {
  const properties = PropertiesService.getScriptProperties();
  const url = properties.getProperty('MAIL_RELAY_URL');
  return url ? { url: url.trim(), key: String(properties.getProperty('MAIL_RELAY_KEY')).trim() } : null;
}

function callRelay(data) {
  const target = relay();
  const response = UrlFetchApp.fetch(target.url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(Object.assign({ key: target.key }, data)),
    muteHttpExceptions: true
  });
  let result;
  try {
    result = JSON.parse(response.getContentText());
  } catch (error) {
    throw new Error('Mail relay did not answer. Check MAIL_RELAY_URL and that its access is "Anyone".');
  }
  if (result.status !== 'ok') throw new Error('Mail relay: ' + result.message);
  return result;
}

// Every email goes through here.
function sendMail(to, subject, text, html) {
  const name = PropertiesService.getScriptProperties().getProperty('SENDER_NAME') || 'BioVenture Connect';
  if (relay()) {
    callRelay({ to: to, subject: subject, text: text, html: html, name: name });
    return;
  }
  const options = senderOptions();
  options.htmlBody = html;
  GmailApp.sendEmail(to, subject, text, options);
}

// The response is already saved, so a mail problem must never make the submission fail.
function sendConfirmation(record) {
  try {
    // The form is public: send one address at most one reply per attendance answer in 6 hours.
    const cache = CacheService.getScriptCache();
    const key = 'reply:' + String(record.email).trim().toLowerCase() + ':' + record.attendance;
    if (cache.get(key)) {
      markEmail(SHEET_NAME, KEYS, record.id, 'No: already emailed in the last 6 hours');
      return;
    }
    deliverConfirmation(record);
    cache.put(key, '1', 21600);
  } catch (error) {
    console.error('Confirmation email failed: ' + error);
    markEmail(SHEET_NAME, KEYS, record.id, 'No: ' + (error.message || error));
  }
}

// Do not let a link typed into a public form go out in an official email.
function safe(value, fallback) {
  const text = String(value || '');
  return !text || text.length > 120 || /:\/\/|www\.|@|\.(com|net|org|in)\b/i.test(text) ? fallback : text;
}

// The registration is already saved, so a mail problem must never make the submission fail.
function sendRegistrationEmail(record) {
  try {
    const email = String(record.email).trim().toLowerCase();
    // The form is public: at most one of these per address in 6 hours.
    const cache = CacheService.getScriptCache();
    if (cache.get('registered:' + email)) {
      markEmail(REGISTRATION_SHEET, REGISTRATION_KEYS, record.id, 'No: already emailed in the last 6 hours');
      return;
    }
    deliverRegistrationEmail(record);
    cache.put('registered:' + email, '1', 21600);
  } catch (error) {
    console.error('Registration email failed: ' + error);
    markEmail(REGISTRATION_SHEET, REGISTRATION_KEYS, record.id, 'No: ' + (error.message || error));
  }
}

function deliverRegistrationEmail(record, group) {
  group = group || 'Registered';
  const email = String(record.email).trim().toLowerCase();
  const template = EMAILS[group];
  const before = template.before.split('{name}').join(safe(record.fullName, 'Participant'));
  const rows = EVENT_DETAILS.concat([['Category', record.category], ['Registration ID', record.id]]);
  sendMail(email, template.subject, [before,
    rows.map(function (row) { return row.join(': '); }).join('\n'),
    template.after, SIGN_OFF, REPLY_FOOTER].join('\n\n'),
    emailHtml(group, before, template.after, '', rows));
  if (group === 'Registered') markEmail(REGISTRATION_SHEET, REGISTRATION_KEYS, record.id, sentNow());
  return email;
}

// The button on the dashboard's Register view: sends the email that matches the current status again.
function resendRegistrationEmail(id) {
  const record = findRegistration(id);
  if (!record) return { status: 'error', message: 'That registration was not found.' };
  const group = decisionOf(record);
  try {
    if (group) {
      const result = sendDecision(record, group);
      return result.indexOf('Yes') === 0 ? { status: 'ok', sentTo: record.email } : { status: 'error', message: result };
    }
    return { status: 'ok', sentTo: deliverRegistrationEmail(record) };
  } catch (error) {
    markEmail(REGISTRATION_SHEET, REGISTRATION_KEYS, id, 'No: ' + (error.message || error));
    return { status: 'error', message: String(error.message || error) };
  }
}

function deliverConfirmation(record) {
  const email = String(record.email).trim().toLowerCase();
  const own = function (value) { return String(value || '').indexOf('No') === 0; };
  const group = String(record.attendance).indexOf('Yes') !== 0 ? 'Declined'
    : own(record.travel) && own(record.accommodation) ? 'SelfArranged' : 'Accepted';
  const template = EMAILS[group];
  const fill = function (text) {
    return text.split('{name}').join(safe(record.fullName, 'Participant'))
      .split('{organisation}').join(safe(record.org, 'your organisation'));
  };
  const before = fill(template.before);
  const after = fill(template.after);
  const body = [before, eventRows(record.id).map(function (row) { return row.join(': '); }).join('\n'),
    after, SIGN_OFF, REPLY_FOOTER].filter(String).join('\n\n');

  sendMail(email, template.subject, body, emailHtml(group, before, after, record.id));
  markEmail(SHEET_NAME, KEYS, record.id, sentNow());
  return email;
}

// The dashboard's per-response button: sends that person's email again.
function resendConfirmation(id) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  const values = (sheet ? sheet.getDataRange().getValues().slice(1) : []).filter(function (row) {
    return String(row[0]) === String(id);
  })[0];
  if (!values) return { status: 'error', message: 'That response was not found.' };
  const record = {};
  KEYS.forEach(function (key, index) { record[key] = values[index]; });
  try {
    return { status: 'ok', sentTo: deliverConfirmation(record) };
  } catch (error) {
    markEmail(SHEET_NAME, KEYS, id, 'No: ' + (error.message || error));
    return { status: 'error', message: String(error.message || error) };
  }
}

function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function eventRows(id) {
  return id ? EVENT_DETAILS.concat([['Confirmation ID', String(id)]]) : EVENT_DETAILS;
}

// Tables and inline styles, because email apps ignore most other page styling.
function emailHtml(group, before, after, id, details) {
  const template = EMAILS[group];
  const paragraphs = function (text, style) {
    return text.split('\n\n').filter(String).map(function (part) {
      return '<p style="' + style + '">' + escapeHtml(part).replace(/\n/g, '<br>')
        .split(CONTACT).join('<a href="mailto:' + CONTACT + '" style="color:#1E3A8A;text-decoration:underline">' + CONTACT + '</a>') + '</p>';
    }).join('');
  };
  const text = 'margin:0 0 16px;color:#1F2937;font-size:15px;line-height:1.65;text-align:justify';
  const rows = (details || eventRows(id)).map(function (row) {
    return '<tr><td style="padding:3px 16px;color:#64748B;font-size:13px;vertical-align:top;white-space:nowrap;width:1%">' + row[0] +
      '</td><td style="padding:3px 16px 3px 0;color:#1F2937;font-size:13px">' + escapeHtml(row[1]) + '</td></tr>';
  }).join('');
  const logo = function (file, alt, align, width) {
    return '<td width="50%" align="' + align + '"><img src="' + SITE + '/logos/' + file + '" alt="' + alt +
      '" width="' + width + '" style="max-width:100%;height:auto;border:0"></td>';
  };

  return '<div style="margin:0;padding:24px 8px;background:#F8FAFC;font-family:Arial,Helvetica,sans-serif">' +
    '<table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0">' +
    '<tr><td align="center" style="padding:16px 24px 12px;color:#1E3A8A;font-size:13px;font-weight:bold">' +
    'Pre-Vibrant Gujarat Summit 2027<br>BioVenture Connect | Gujarat Biotechnology University</td></tr>' +
    '<tr><td align="center" style="padding:11px 24px;background:' + template.tint + ';color:' + template.colour + ';font-size:16px;font-weight:bold">' +
    template.status + '</td></tr>' +
    '<tr><td style="padding:24px 28px 0">' + paragraphs(before, text) +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;background:#F8FAFC;border:1px solid #E2E8F0">' +
    '<tr><td colspan="2" style="padding:12px 16px 5px;color:#1E3A8A;font-size:13px;font-weight:bold">Event Details</td></tr>' +
    rows + '<tr><td colspan="2" style="height:9px"></td></tr></table>' +
    paragraphs(after, text) + paragraphs(SIGN_OFF, text) + '</td></tr>' +
    '<tr><td align="center" style="padding:14px 24px;background:#F8FAFC;border-top:1px solid #E2E8F0">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:12px"><tr>' +
    logo('gbu-webLogo.png', 'Gujarat Biotechnology University', 'left', 138) + logo('uoe.png', 'University of Edinburgh', 'right', 175) +
    '</tr></table>' +
    paragraphs(REPLY_FOOTER + '\nGujarat Biotechnology University, GIFT City Road, Gandhinagar', 'margin:0;color:#64748B;font-size:12px;line-height:1.7') +
    '</td></tr></table></div>';
}

// Used without the relay. Fails unless this account is SENDER, or has it under Gmail "Send mail as".
function senderOptions() {
  const account = Session.getEffectiveUser().getEmail().toLowerCase();
  const options = { name: PropertiesService.getScriptProperties().getProperty('SENDER_NAME') || 'BioVenture Connect' };
  if (account !== SENDER) {
    const added = GmailApp.getAliases().some(function (alias) { return alias.toLowerCase() === SENDER; });
    if (!added) throw new Error(SENDER + ' is not a send-as address of ' + account + '.');
    options.from = SENDER;
  }
  return options;
}

function sendEmails(payload) {
  let left;
  try {
    if (relay()) {
      left = callRelay({ action: 'check' }).left;
    } else {
      senderOptions();
      left = MailApp.getRemainingDailyQuota();
    }
  } catch (error) {
    return { status: 'error', message: error.message };
  }
  const send = function (to, fullName, id) {
    const text = payload.message.split('{name}').join(fullName);
    sendMail(to, payload.subject, text + (id ? '\n\nConfirmation ID: ' + id : '') + '\n\n' + SIGN_OFF,
      emailHtml(payload.group, text, '', id));
  };

  if (payload.test) {
    send(SENDER, 'Test Recipient');
    return { status: 'ok', testSentTo: SENDER };
  }

  // One send at a time, so a double click cannot email anyone twice.
  const cache = CacheService.getScriptCache();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  const busy = cache.get('mailing');
  if (!busy) cache.put('mailing', '1', 360);
  lock.releaseLock();
  if (busy) return { status: 'error', message: 'Another send is in progress. Try again in a few minutes.' };

  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    let log = spreadsheet.getSheetByName(LOG_NAME);
    if (!log) {
      log = spreadsheet.insertSheet(LOG_NAME);
      log.appendRow(['Sent at', 'Email', 'Group', 'Subject']);
    }
    const done = {};
    log.getDataRange().getValues().slice(1).forEach(function (row) {
      if (row[2] === payload.group && String(row[3]) === payload.subject) done[row[1]] = true;
    });

    // The latest response from each address decides which group it is in.
    const latest = {};
    const master = spreadsheet.getSheetByName(SHEET_NAME);
    (master ? master.getDataRange().getValues().slice(1) : []).forEach(function (values) {
      const email = String(values[KEYS.indexOf('email')]).trim().toLowerCase();
      if (email) latest[email] = values;
    });
    const prefix = payload.group === 'Accepted' ? 'Yes' : 'No';
    const pending = Object.keys(latest).filter(function (email) {
      return String(latest[email][KEYS.indexOf('attendance')]).indexOf(prefix) === 0 && !done[email];
    });

    const batch = pending.slice(0, Math.min(BATCH_SIZE, left));
    const failed = [];
    let sent = 0;
    batch.forEach(function (email) {
      try {
        send(email, latest[email][KEYS.indexOf('fullName')], latest[email][KEYS.indexOf('id')]);
        log.appendRow([new Date(), "'" + email, payload.group, "'" + payload.subject]);
        sent++;
      } catch (error) {
        failed.push(email);
      }
    });
    return { status: 'ok', sent: sent, failed: failed, remaining: pending.length - sent - failed.length };
  } finally {
    cache.remove('mailing');
  }
}

// Dashboard logins that the super admin creates on the Users page. Only a scrambled form of each
// password is stored: [ID, password hash, created, access]. "access" lists what that login may see or do.
function listUsers() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Users');
  return (sheet ? sheet.getDataRange().getValues().slice(1) : []).map(function (row) {
    return { id: String(row[0]), hash: String(row[1]), created: row[2], permissions: String(row[3] || '') };
  });
}

// Creates a login, replaces its password, changes its access, or removes it.
function changeUser(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = headed(SpreadsheetApp.getActiveSpreadsheet(), 'Users', ['ID', 'Password hash', 'Created', 'Access']);
    sheet.getRange(1, 4).setValue('Access');
    const rows = sheet.getDataRange().getValues();
    if (payload.action === 'setAccess') {
      for (let index = 1; index < rows.length; index++) {
        if (String(rows[index][0]) === String(payload.id)) {
          sheet.getRange(index + 1, 4).setValue("'" + payload.permissions);
          return { status: 'ok' };
        }
      }
      return { status: 'error', message: 'That user was not found.' };
    }
    for (let index = rows.length - 1; index > 0; index--) {
      if (String(rows[index][0]) === String(payload.id)) sheet.deleteRow(index + 1);
    }
    if (payload.action === 'saveUser') sheet.appendRow(["'" + payload.id, "'" + payload.hash, new Date(), "'" + (payload.permissions || '')]);
    return { status: 'ok' };
  } finally {
    lock.releaseLock();
  }
}

// The ID card list made on the dashboard.
const ID_SHEET = 'ID_Cards';
const ID_KEYS = ['id', 'fullName', 'designation', 'org', 'category'];

function listPeople() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ID_SHEET);
  return (sheet ? sheet.getDataRange().getValues().slice(1) : []).map(function (values) {
    const row = {};
    ID_KEYS.forEach(function (key, index) { row[key] = String(values[index]); });
    return row;
  });
}

// Adds people, or overwrites the row with the same ID; or removes one person.
function changePeople(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = headed(SpreadsheetApp.getActiveSpreadsheet(), ID_SHEET,
      ['ID', 'Full Name', 'Designation', 'Organisation', 'Category']);
    const ids = sheet.getDataRange().getValues().map(function (row) { return String(row[0]); });
    if (payload.action === 'removePerson') {
      for (let index = ids.length - 1; index > 0; index--) {
        if (ids[index] === String(payload.id)) sheet.deleteRow(index + 1);
      }
      return { status: 'ok' };
    }
    const added = [];
    payload.people.forEach(function (person) {
      const row = rowFor(ID_KEYS, person);
      const index = ids.indexOf(String(person.id));
      if (index > 0) sheet.getRange(index + 1, 1, 1, ID_KEYS.length).setValues([row]);
      else added.push(row);
    });
    if (added.length) sheet.getRange(sheet.getLastRow() + 1, 1, added.length, ID_KEYS.length).setValues(added);
    SpreadsheetApp.flush();
    return { status: 'ok' };
  } finally {
    lock.releaseLock();
  }
}

function listResponses() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  return (sheet ? sheet.getDataRange().getValues().slice(1) : []).map(function (values) {
    const row = {};
    KEYS.forEach(function (key, index) { row[key] = values[index]; });
    return row;
  });
}

function listRegistrations() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(REGISTRATION_SHEET);
  return (sheet ? sheet.getDataRange().getValues().slice(1) : []).map(function (values) {
    const row = {};
    REGISTRATIONS.forEach(function (column, index) { row[column[0]] = values[index]; });
    return row;
  });
}

// The dashboard's decision dropdown: saves Approved, Rejected or pending, and emails the applicant
// when the decision changes to Approved or Rejected.
function setApproval(id, decision) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let record, value, changed;
  try {
    record = findRegistration(id);
    if (!record) return { status: 'error', message: 'That registration was not found.' };
    changed = decisionOf(record) !== decision;
    value = !changed ? record.approval : decision
      ? decision + ': ' + Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd MMM yyyy, HH:mm') : '';
    setRegistrationCell(id, 'approval', value);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  // Repeating a decision, for example from an old page, does not email twice.
  const sent = String(record.decisionEmail || '');
  const alreadySent = !changed && sent.indexOf('Yes (' + decision) === 0;
  return { status: 'ok', approval: value, decisionEmail: decision && !alreadySent ? sendDecision(record, decision) : sent };
}

function findRegistration(id) {
  return listRegistrations().filter(function (row) { return String(row.id) === String(id); })[0];
}

function decisionOf(record) {
  const value = String(record.approval || '');
  return value.indexOf('Approved') === 0 ? 'Approved' : value.indexOf('Rejected') === 0 ? 'Rejected' : '';
}

// Returns what is written in the "Decision Email" column. The decision stays saved if mail fails.
function sendDecision(record, decision) {
  let result;
  try {
    deliverRegistrationEmail(record, decision);
    result = 'Yes (' + decision + '): ' + Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd MMM yyyy, HH:mm');
  } catch (error) {
    result = 'No (' + decision + '): ' + (error.message || error);
  }
  setRegistrationCell(record.id, 'decisionEmail', result);
  return result;
}

// Writes one field of a registration, on the Registrations tab and on Master_Sheet.
function setRegistrationCell(id, key, value) {
  [[REGISTRATION_SHEET, REGISTRATIONS], [MASTER_NAME, MASTER]].forEach(function (tab) {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(tab[0]);
    const rows = sheet ? sheet.getDataRange().getValues() : [];
    const column = tab[1].map(function (item) { return item[0]; }).indexOf(key);
    for (let index = 1; index < rows.length; index++) {
      if (String(rows[index][0]) === String(id)) {
        sheet.getRange(1, column + 1).setValue(tab[1][column][1]);
        sheet.getRange(index + 1, column + 1).setValue(value);
      }
    }
  });
}

function saveRegistration(record) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(REGISTRATION_SHEET) || spreadsheet.insertSheet(REGISTRATION_SHEET);
    if (sheet.getLastColumn() < REGISTRATIONS.length) {
      sheet.getRange(1, 1, 1, REGISTRATIONS.length)
        .setValues([REGISTRATIONS.map(function (column) { return column[1]; })]);
      sheet.setFrozenRows(1);
    }
    const entry = Object.assign({}, record, { timestamp: new Date(), form: 'Registration' });
    sheet.appendRow(rowFor(REGISTRATION_KEYS, entry));
    addToMaster(spreadsheet, entry);
    SpreadsheetApp.flush();
    lock.releaseLock();
    sendRegistrationEmail(record);
    return { status: 'ok' };
  } finally {
    lock.releaseLock();
  }
}

// The leading apostrophe stores input as plain text, never as a formula.
function rowFor(keys, record) {
  return keys.map(function (key) {
    const value = record[key];
    if (key === 'timestamp') return value || new Date();
    return "'" + (value || '');
  });
}

function headed(spreadsheet, name, headings) {
  const sheet = spreadsheet.getSheetByName(name) || spreadsheet.insertSheet(name);
  if (sheet.getLastColumn() < headings.length) {
    sheet.getRange(1, 1, 1, headings.length).setValues([headings]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function addToMaster(spreadsheet, entry) {
  headed(spreadsheet, MASTER_NAME, MASTER.map(function (column) { return column[1]; }))
    .appendRow(rowFor(MASTER_KEYS, entry));
}

// Run from the editor to rewrite Master_Sheet, for example after deleting test rows from the tabs.
function rebuildMaster() {
  setUpSheets(true);
}

// Master_Sheet used to hold only RSVPs. That tab is renamed to RSVP, so no response is lost,
// and a new Master_Sheet is filled from the RSVP and Registrations tabs.
function setUpSheets(rebuild) {
  // Nothing to set up on an ordinary request, so it does not have to wait for the lock.
  const current = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MASTER_NAME);
  if (!rebuild && current && current.getRange(1, 3).getValue() !== 'Attendance') return;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    let master = spreadsheet.getSheetByName(MASTER_NAME);
    if (master && master.getLastColumn() >= 3 && master.getRange(1, 3).getValue() === 'Attendance') {
      const existing = spreadsheet.getSheetByName(SHEET_NAME);
      if (existing && existing.getLastRow() < 2) spreadsheet.deleteSheet(existing);
      master.setName(spreadsheet.getSheetByName(SHEET_NAME) ? 'Master_Sheet_backup' : SHEET_NAME);
      master = null;
    }
    if (master && !rebuild) return;

    const entries = [];
    [[SHEET_NAME, KEYS, 'RSVP'], [REGISTRATION_SHEET, REGISTRATION_KEYS, 'Registration']].forEach(function (tab) {
      const sheet = spreadsheet.getSheetByName(tab[0]);
      (sheet ? sheet.getDataRange().getValues().slice(1) : []).forEach(function (values) {
        const entry = { form: tab[2] };
        tab[1].forEach(function (key, index) { entry[key] = values[index]; });
        if (entry.id) entries.push(entry);
      });
    });
    entries.sort(function (x, y) { return new Date(x.timestamp) - new Date(y.timestamp); });

    if (master) master.clearContents();
    master = headed(spreadsheet, MASTER_NAME, MASTER.map(function (column) { return column[1]; }));
    if (entries.length) {
      master.getRange(2, 1, entries.length, MASTER_KEYS.length)
        .setValues(entries.map(function (entry) { return rowFor(MASTER_KEYS, entry); }));
    }
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function sentNow() {
  return 'Yes: ' + Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd MMM yyyy, HH:mm');
}

// Writes the result in the "Response Email" column of the person's row, on the form's own tab and
// on Master_Sheet.
function markEmail(sheetName, keys, id, result) {
  markRow(sheetName, keys, id, result);
  markRow(MASTER_NAME, MASTER_KEYS, id, result);
}

// A later failure never replaces an earlier "Yes", and a problem here never stops a submission or an email.
function markRow(sheetName, keys, id, result) {
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
    const rows = sheet.getDataRange().getValues();
    const column = keys.indexOf('emailSent') + 1;
    for (let index = rows.length - 1; index > 0; index--) {
      if (String(rows[index][0]) === String(id)) {
        if (result.indexOf('No') === 0 && String(rows[index][column - 1]).indexOf('Yes') === 0) return;
        sheet.getRange(1, column).setValue('Response Email');
        sheet.getRange(index + 1, column).setValue(result);
        return;
      }
    }
  } catch (error) {
    console.error('Could not record the email result: ' + error);
  }
}

function reply(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
