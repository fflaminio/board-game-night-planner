// Game Grid: spedisce le mail del sito dal Gmail in cui è installato (Google Apps Script).

// Da eseguire una volta: chiede l'autorizzazione e mostra la chiave da salvare su Cloudflare come MAIL_KEY.
function configura() {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('KEY')) p.setProperty('KEY', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  console.log('Mail disponibili oggi: ' + MailApp.getRemainingDailyQuota());
  console.log('MAIL_KEY: ' + p.getProperty('KEY'));
}

function doPost(e) {
  let ok = false;
  try {
    const m = JSON.parse(e.postData.contents);
    const key = PropertiesService.getScriptProperties().getProperty('KEY');
    if (key && m.key === key) {
      MailApp.sendEmail({ to: m.to, subject: m.subject, body: m.text, htmlBody: m.html, name: 'Game Grid' });
      ok = true;
    }
  } catch (err) { console.error(err); }
  return ContentService.createTextOutput(JSON.stringify({ ok })).setMimeType(ContentService.MimeType.JSON);
}
