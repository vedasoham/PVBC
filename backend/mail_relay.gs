// Mail relay: set up once, signed in as pa2director@gbu.edu.in. It only sends email, so wording and
// design changes are made in rsvp_webapp.gs and this file never needs to change.
// 1. script.google.com > New project, paste this file.
// 2. Project Settings > Script Properties: add RELAY_KEY = a long random text.
// 3. Run authorizeRelay and approve.
// 4. Deploy > New deployment > Web app; Execute as: Me; Who has access: Anyone.
// To stop it at any time: Deploy > Manage deployments > Archive.
const SENDER = 'pa2director@gbu.edu.in';

function authorizeRelay() {
  Logger.log('This account: ' + Session.getEffectiveUser().getEmail());
  Logger.log('Emails left today: ' + MailApp.getRemainingDailyQuota());
  GmailApp.getAliases(); // Asks for the Gmail permission without sending anything.
}

function doPost(e) {
  try {
    const mail = JSON.parse(e.postData.contents);
    const key = PropertiesService.getScriptProperties().getProperty('RELAY_KEY');
    if (!key || mail.key !== key) return reply({ status: 'error', message: 'Wrong relay key.' });

    const account = Session.getEffectiveUser().getEmail().toLowerCase();
    if (account !== SENDER) return reply({ status: 'error', message: 'The relay must be deployed by ' + SENDER + '.' });
    if (mail.action === 'check') {
      return reply({ status: 'ok', sender: account, left: MailApp.getRemainingDailyQuota() });
    }

    // One address per message.
    if (!/^[^\s,;<>]+@[^\s,;<>]+$/.test(String(mail.to))) return reply({ status: 'error', message: 'Bad address.' });
    GmailApp.sendEmail(mail.to, mail.subject, mail.text, { htmlBody: mail.html, name: mail.name });
    return reply({ status: 'ok' });
  } catch (error) {
    return reply({ status: 'error', message: String(error.message || error) });
  }
}

function reply(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
