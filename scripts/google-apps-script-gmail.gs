/**
 * ANN & Associates Digital Envelope — Free 1-Click Gmail Sender & Draft Creator
 *
 * 2-Minute Setup (100% Free — Uses your own Gmail account, e.g. yinsousdeyy@gmail.com):
 *   1. Open https://script.google.com while signed into your Gmail account.
 *   2. Click "New project", delete the sample code, and paste this entire file.
 *   3. Replace WEBHOOK_SECRET below with any secret password you choose (e.g. "ann2027secret").
 *   4. Click "Deploy" -> "New deployment" -> gear icon -> "Web app":
 *        - Execute as: Me (your Gmail)
 *        - Who has access: Anyone
 *      Click "Deploy", authorize Gmail permission once, and copy the Web App URL (ends with /exec).
 *   5. In Vercel -> Project Settings -> Environment Variables, add:
 *        - EMAIL_WEBHOOK_URL    = <paste your Web App URL ending in /exec>
 *        - EMAIL_WEBHOOK_SECRET = <paste the same WEBHOOK_SECRET you chose>
 *      Then click Redeploy in Vercel.
 *
 * Done! Now in /admin, clicking the button automatically puts the greeting text + clickable
 * envelope card image directly into your Gmail Draft (or sends from your Gmail) with ZERO Ctrl+V!
 */

var WEBHOOK_SECRET = "CHANGE_ME_TO_YOUR_SECRET";

function doGet() {
  return jsonOut({ ok: true, service: "ann-associates-gmail-bridge" });
}

function doPost(e) {
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : "{}";
    var payload = JSON.parse(raw);

    if (WEBHOOK_SECRET && WEBHOOK_SECRET !== "CHANGE_ME_TO_YOUR_SECRET") {
      if (String(payload.secret || "") !== WEBHOOK_SECRET) {
        return jsonOut({ ok: false, error: "Unauthorized webhook secret." });
      }
    }

    var to = String(payload.to || "").trim();
    var subject = String(payload.subject || "Happy New Year 2027").trim();
    var html = String(payload.html || "");
    var text = String(payload.text || "");
    var mode = payload.mode === "draft" ? "draft" : "send";

    if (!to || to.indexOf("@") === -1) {
      return jsonOut({ ok: false, error: "Valid recipient email (to) is required." });
    }
    if (!html) {
      return jsonOut({ ok: false, error: "Email HTML content is required." });
    }

    var options = { htmlBody: html };
    if (payload.fromName) {
      options.name = String(payload.fromName).trim();
    }
    if (payload.replyTo) {
      options.replyTo = String(payload.replyTo).trim();
    }

    if (mode === "draft") {
      var draft = GmailApp.createDraft(to, subject, text || "Happy New Year 2027", options);
      return jsonOut({
        ok: true,
        mode: "draft",
        id: draft.getId(),
        draftId: draft.getId(),
        draftUrl: "https://mail.google.com/mail/u/0/#drafts",
      });
    }

    GmailApp.sendEmail(to, subject, text || "Happy New Year 2027", options);
    return jsonOut({
      ok: true,
      mode: "send",
      id: "gmail-" + Date.now(),
    });
  } catch (err) {
    return jsonOut({
      ok: false,
      error: String(err && err.message ? err.message : err),
    });
  }
}

function jsonOut(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(
    ContentService.MimeType.JSON
  );
}
