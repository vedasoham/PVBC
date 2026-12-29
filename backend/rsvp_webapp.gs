// Master sheet for all RSVP responses. Deploy this from the Google Sheet:
// 1. Extensions > Apps Script, paste this file.
// 2. Project Settings > Script Properties: add API_KEY = the APPS_SCRIPT_KEY value in .dev.vars.
// 3. Deploy > New deployment > Web app; Execute as: Me; Who has access: Anyone.
const SHEET_NAME = 'Master_Sheet';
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
  ['emailSent', 'Response Email']];
const REGISTRATION_KEYS = REGISTRATIONS.map(function (column) { return column[0]; });
const BATCH_SIZE = 40;

// Automatic reply to everyone who submits the form. Edit the wording here, then deploy a new version.
// {name} and {organisation} are replaced. A blank line (\n\n) starts a new paragraph.
const EMAILS = {
  Accepted: {
    subject: 'RSVP Confirmed: Pre-Vibrant BioVenture Connect (9–10 January 2027)',
    status: 'RSVP Confirmed',
    colour: '#047857',
    tint: '#ECFDF5',
    before: 'Dear {name},\n\nThank you for confirming your presence. We look forward to welcoming you at the Gujarat Biotechnology University campus for Pre-Vibrant BioVenture Connect, jointly organised by Gujarat Biotechnology University (GBU) and the University of Edinburgh (UoE).',
    after: 'The detailed programme schedule and arrival instructions will be shared with you closer to the event. For any queries or assistance, please contact Mr. Chirag Rathod, Placement Officer and Industry-Academia Connector, Gujarat Biotechnology University, at placementcell@gbu.edu.in.'
  },
  SelfArranged: {
    subject: 'RSVP Confirmed: Pre-Vibrant BioVenture Connect (9–10 January 2027)',
    status: 'RSVP Confirmed',
    colour: '#047857',
    tint: '#ECFDF5',
    before: 'Dear {name},\n\nThank you for confirming your presence. We look forward to welcoming you at the Gujarat Biotechnology University campus for Pre-Vibrant BioVenture Connect, jointly organised by Gujarat Biotechnology University (GBU) and the University of Edinburgh (UoE).\n\nWe have noted that you will be making your own travel and accommodation arrangements.',
    after: 'The detailed programme schedule and venue arrival instructions will be shared with you closer to the event. If your travel or accommodation plans change, or for any queries, please contact Mr. Chirag Rathod, Placement Officer and Industry-Academia Connector, Gujarat Biotechnology University, at placementcell@gbu.edu.in.'
  },
  Registered: {
    subject: 'Registration Received: Pre-Vibrant BioVenture Connect (9–10 January 2027)',
    status: 'Registration Received',
    colour: '#047857',
    tint: '#ECFDF5',
    before: 'Dear {name},\n\nThank you for registering for Pre-Vibrant BioVenture Connect, jointly organised by Gujarat Biotechnology University (GBU) and the University of Edinburgh (UoE). We have received your details.',
    after: 'Your registration is awaiting approval. You will receive an email from us soon.\n\nFor any queries or assistance, please contact Mr. Chirag Rathod, Placement Officer and Industry-Academia Connector, Gujarat Biotechnology University, at placementcell@gbu.edu.in.'
  },
  Declined: {
    subject: 'Response Recorded: Pre-Vibrant BioVenture Connect (9–10 January 2027)',
    status: 'Response Recorded',
    colour: '#334155',
    tint: '#F1F5F9',
    before: 'Dear {name},\n\nThank you for letting us know. While we regret that you are unable to join us on this occasion for Pre-Vibrant BioVenture Connect, we value your association and look forward to welcoming you at future events. Should your schedule change, or if you would like to nominate a representative from {organisation}, please feel free to reach out to Mr. Chirag Rathod, Placement Officer and Industry-Academia Connector, Gujarat Biotechnology University, at placementcell@gbu.edu.in.',
    after: ''
  }
};
const EVENT_DETAILS = [['Dates', '9–10 January 2027'],
  ['Venue', 'GBU Campus, GIFT City Road, Gandhinagar, Gujarat, India']];
const SIGN_OFF = 'Warm regards,\nOrganising Committee\nPre-Vibrant BioVenture Connect 2027\n' +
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

  // Email runs outside the lock below, so RSVP submissions are not held up while sending.
  if (payload.action === 'registrations') {
    return reply({ status: 'ok', rows: listRegistrations() });
  }
  if (payload.action === 'register') {
    return reply(saveRegistration(payload.record));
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
      sheet.appendRow(KEYS.map(function (key) {
        return key === 'timestamp' ? new Date() : "'" + (payload.record[key] || '');
      }));
      SpreadsheetApp.flush();
      lock.releaseLock();
      sendConfirmation(payload.record);
      return reply({ status: 'ok' });
    }

    if (payload.action === 'list') {
      const rows = sheet.getDataRange().getValues().slice(1).map(function (values) {
        const row = {};
        KEYS.forEach(function (key, index) { row[key] = values[index]; });
        return row;
      });
      return reply({ status: 'ok', rows: rows });
    }

    return reply({ status: 'error', message: 'Unknown action' });
  } finally {
    lock.releaseLock();
  }
}

// Run this once from the editor to grant the email permission, before deploying.
function authorizeMail() {
  Logger.log('This account: ' + Session.getEffectiveUser().getEmail());
  Logger.log('Send-as addresses: ' + GmailApp.getAliases().join(', '));
  try {
    senderOptions();
    Logger.log('Ready: emails will be sent from ' + SENDER);
  } catch (error) {
    Logger.log('NOT ready: ' + error.message);
  }
  Logger.log('Emails left today: ' + MailApp.getRemainingDailyQuota());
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
      markEmail('Registrations', REGISTRATION_KEYS, record.id, 'No: already emailed in the last 6 hours');
      return;
    }
    deliverRegistrationEmail(record);
    cache.put('registered:' + email, '1', 21600);
  } catch (error) {
    console.error('Registration email failed: ' + error);
    markEmail('Registrations', REGISTRATION_KEYS, record.id, 'No: ' + (error.message || error));
  }
}

function deliverRegistrationEmail(record) {
  const email = String(record.email).trim().toLowerCase();
  const template = EMAILS.Registered;
  const before = template.before.split('{name}').join(safe(record.fullName, 'Participant'));
  const rows = EVENT_DETAILS.concat([['Category', record.category], ['Registration ID', record.id]]);
  const options = senderOptions();
  options.htmlBody = emailHtml('Registered', before, template.after, '', rows);
  GmailApp.sendEmail(email, template.subject, [before,
    rows.map(function (row) { return row.join(': '); }).join('\n'),
    template.after, SIGN_OFF, REPLY_FOOTER].join('\n\n'), options);
  markEmail('Registrations', REGISTRATION_KEYS, record.id, sentNow());
  return email;
}

// The button on the dashboard's Register view: sends that participant's email again.
function resendRegistrationEmail(id) {
  const record = listRegistrations().filter(function (row) { return String(row.id) === String(id); })[0];
  if (!record) return { status: 'error', message: 'That registration was not found.' };
  try {
    return { status: 'ok', sentTo: deliverRegistrationEmail(record) };
  } catch (error) {
    markEmail('Registrations', REGISTRATION_KEYS, id, 'No: ' + (error.message || error));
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

  const options = senderOptions();
  options.htmlBody = emailHtml(group, before, after, record.id);
  GmailApp.sendEmail(email, template.subject, body, options);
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
    'Pre-Vibrant BioVenture Connect | 2027 | Gujarat Biotechnology University</td></tr>' +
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

// Fails unless this account is SENDER, or has it under Gmail "Send mail as".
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
  let options;
  try {
    options = senderOptions();
  } catch (error) {
    return { status: 'error', message: error.message };
  }
  const send = function (to, fullName, id) {
    const text = payload.message.split('{name}').join(fullName);
    GmailApp.sendEmail(to, payload.subject, text + (id ? '\n\nConfirmation ID: ' + id : '') + '\n\n' + SIGN_OFF,
      Object.assign({ htmlBody: emailHtml(payload.group, text, '', id) }, options));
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

    const batch = pending.slice(0, Math.min(BATCH_SIZE, MailApp.getRemainingDailyQuota()));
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

function listRegistrations() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Registrations');
  return (sheet ? sheet.getDataRange().getValues().slice(1) : []).map(function (values) {
    const row = {};
    REGISTRATIONS.forEach(function (column, index) { row[column[0]] = values[index]; });
    return row;
  });
}

function saveRegistration(record) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName('Registrations') || spreadsheet.insertSheet('Registrations');
    if (sheet.getLastColumn() < REGISTRATIONS.length) {
      sheet.getRange(1, 1, 1, REGISTRATIONS.length)
        .setValues([REGISTRATIONS.map(function (column) { return column[1]; })]);
      sheet.setFrozenRows(1);
    }
    // The leading apostrophe stores input as plain text, never as a formula.
    sheet.appendRow(REGISTRATIONS.map(function (column) {
      return column[0] === 'timestamp' ? new Date() : "'" + (record[column[0]] || '');
    }));
    SpreadsheetApp.flush();
    lock.releaseLock();
    sendRegistrationEmail(record);
    return { status: 'ok' };
  } finally {
    lock.releaseLock();
  }
}

function sentNow() {
  return 'Yes: ' + Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd MMM yyyy, HH:mm');
}

// Writes the result in the "Response Email" column of the person's row. A later failure never
// replaces an earlier "Yes", and a problem here never stops a submission or an email.
function markEmail(sheetName, keys, id, result) {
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
