function doPost(e) {
  const payload = JSON.parse(e.postData.contents);
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName('RSVP_Responses');

  if (!sheet) {
    sheet = spreadsheet.insertSheet('RSVP_Responses');
  }

  if (sheet.getLastRow() === 0) {
    sheet.appendRow([
      'Timestamp',
      'Attendance',
      'Full Name',
      'Title / Designation',
      'Organisation / Institution',
      'Email',
      'Phone',
      'Source'
    ]);
  }

  sheet.appendRow([
    new Date(),
    payload.attendance,
    payload.fullName,
    payload.title,
    payload.org,
    payload.email,
    payload.phone,
    payload.source
  ]);

  return ContentService.createTextOutput(JSON.stringify({
    status: 'ok',
    message: 'RSVP recorded'
  })).setMimeType(ContentService.MimeType.JSON);
}
