// Master sheet for all RSVP responses. Deploy this from the Google Sheet:
// 1. Extensions > Apps Script, paste this file.
// 2. Project Settings > Script Properties: add API_KEY = the APPS_SCRIPT_KEY value in .dev.vars.
// 3. Deploy > New deployment > Web app; Execute as: Me; Who has access: Anyone.
const SHEET_NAME = 'Master_Sheet';
const KEYS = ['id', 'timestamp', 'attendance', 'fullName', 'title', 'org', 'email', 'phone', 'source',
  'travel', 'accommodation'];
const HEADERS = ['ID', 'Timestamp', 'Attendance', 'Full Name', 'Title / Designation',
  'Organisation / Institution', 'Email', 'Phone', 'Source',
  'Travel', 'Accommodation'];

function doPost(e) {
  const payload = JSON.parse(e.postData.contents);
  const apiKey = PropertiesService.getScriptProperties().getProperty('API_KEY');
  if (!apiKey || payload.key !== apiKey) {
    return reply({ status: 'error', message: 'Unauthorized' });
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

function reply(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
