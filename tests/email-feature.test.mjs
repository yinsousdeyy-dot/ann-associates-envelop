import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { handleVercelRequest } from "../api/router.js";
import { autoDetectColumns, buildEnvelopeDraftFromRow, generateEnvelopesCsvExport, parseDelimitedText } from "../public/csv-utils.js";
import { buildEmlFile, buildEnvelopeEmail, buildGmailComposeUrl, buildOutlookWebComposeUrl } from "../public/email-template.js";
import { getEmailProviderStatus, sendEmailViaProvider } from "../src/email-provider.js";
import {
  isValidEmail,
  sanitizeEmail,
  validateBulkSendEmailInput,
  validateCreateEnvelopeInput,
  validateSendEmailInput,
} from "../src/validation.js";

test("theme-matched email envelope graphics exist under public/images/", () => {
  for (const theme of ["coltd", "lawfirm", "academy"]) {
    const filePath = path.join(process.cwd(), "public", "images", `email-envelope-${theme}.jpg`);
    assert.equal(fs.existsSync(filePath), true, `Missing ${filePath}`);
    const stat = fs.statSync(filePath);
    assert.ok(stat.size > 10_000 && stat.size < 250_000, `Unexpected size for ${theme}: ${stat.size}`);
  }
});

test("sanitizeEmail & email validators accept valid emails and reject header injection / malformed inputs", () => {
  assert.equal(sanitizeEmail(""), "");
  assert.equal(sanitizeEmail("  Sok.Chantrea@ABCBank.com  "), "sok.chantrea@abcbank.com");
  assert.equal(isValidEmail("vip+2027@ann-associates.com"), true);

  assert.equal(sanitizeEmail("not-an-email"), null);
  assert.equal(sanitizeEmail("bad..dots@example.com"), null);
  assert.equal(sanitizeEmail("attacker@example.com\r\nBcc: victim@example.com"), null);
  assert.equal(isValidEmail(""), false);

  const validEnv = validateCreateEnvelopeInput({
    pageType: "founder",
    en: "Mr. Sok Chantrea",
    email: "Sok@ABCBank.com",
  });
  assert.equal(validEnv.ok, true);
  assert.equal(validEnv.value.email, "sok@abcbank.com");

  const badEnv = validateCreateEnvelopeInput({
    pageType: "founder",
    en: "Mr. Sok Chantrea",
    email: "invalid-email",
  });
  assert.equal(badEnv.ok, false);
  assert.equal(badEnv.field, "email");

  const validSend = validateSendEmailInput(
    { layout: "combined", language: "bilingual", subject: "Hello\r\n2027" },
    { fallbackEmail: "client@bank.com" }
  );
  assert.equal(validSend.ok, true);
  assert.equal(validSend.value.to, "client@bank.com");
  assert.equal(validSend.value.customSubject, "Hello 2027");

  const validBulk = validateBulkSendEmailInput({
    tokens: ["a7Kx9mQ2vR4n", "a7Kx9mQ2vR4n", "b8Ly0nR3wS5p"],
    layout: "button",
    language: "en",
  });
  assert.equal(validBulk.ok, true);
  assert.deepEqual(validBulk.value.tokens, ["a7Kx9mQ2vR4n", "b8Ly0nR3wS5p"]);
});

test("CSV parser auto-detects Email column, extracts email drafts, and exports Email + Email Status", () => {
  const csv = [
    "\uFEFFName,Position,Company,Email",
    'Mr. Sok Chantrea,Managing Director,"ABC Bank Plc.",Sok.Chantrea@ABCBank.com',
    'លោកស្រី ចាន់ ដារ៉ា,ប្រធាននាយកដ្ឋាន,"ក្រុមហ៊ុន អាន",dara@ann-associates.com',
  ].join("\r\n");

  const parsed = parseDelimitedText(csv);
  const mapping = autoDetectColumns(parsed.headers);
  assert.equal(mapping.email, 3);

  const draft = buildEnvelopeDraftFromRow(parsed.rows[0], mapping);
  assert.equal(draft.email, "sok.chantrea@abcbank.com");

  const exported = generateEnvelopesCsvExport(
    [
      {
        isGeneral: false,
        en: "Mr. Sok Chantrea",
        email: "sok.chantrea@abcbank.com",
        emailSendCount: 1,
        theme: "coltd",
        tone: "collaborator",
        shortUrl: "https://greetings.ann-associates.com/to/mr-sok-chantrea-a7Kx9mQ2vR4n",
        openCount: 2,
      },
    ],
    "https://greetings.ann-associates.com"
  );
  assert.match(exported, /Email,Email Status/);
  assert.match(exported, /sok\.chantrea@abcbank\.com,Sent \(1\)/);
});

test("buildEnvelopeEmail renders clickable envelope image + bulletproof HTML button with XSS escaping and no auto-open override", () => {
  const shortUrl = "https://greetings.ann-associates.com/to/mr-sok-chantrea-a7Kx9mQ2vR4n";
  const combined = buildEnvelopeEmail(
    {
      km: "លោក សុខ ចន្ទ្រា",
      en: 'Mr. Sok <script>alert(1)</script>',
      roleEn: "Managing Director of ABC Bank",
      theme: "lawfirm",
      tone: "collaborator",
      shortUrl,
    },
    { origin: "https://greetings.ann-associates.com", layout: "combined", language: "bilingual" }
  );

  assert.equal(combined.envelopeUrl, shortUrl);
  assert.equal(combined.imageUrl, "https://greetings.ann-associates.com/images/email-envelope-lawfirm.jpg");
  assert.match(combined.html, /email-envelope-lawfirm\.jpg/);
  assert.match(combined.html, /v:roundrect/);
  assert.match(combined.html, /Open Your Wishing Card/);
  assert.match(combined.html, /href="https:\/\/greetings\.ann-associates\.com\/to\/mr-sok-chantrea-a7Kx9mQ2vR4n"[^>]*>wishing card<\/a>/);
  assert.doesNotMatch(combined.html, /\[wishing card\]/i);
  assert.doesNotMatch(combined.html, /autoopen=/i);
  assert.doesNotMatch(combined.html, /<script>alert\(1\)<\/script>/);
  assert.match(combined.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(combined.clipboardHtml, /email-envelope-lawfirm\.jpg/);
  assert.match(combined.clipboardHtml, /width="420" height="236"/);
  assert.match(combined.clipboardHtml, /background-color:#34b50b/);
  assert.doesNotMatch(combined.clipboardHtml, /\[if mso\]/i);
  assert.match(combined.cardAndButtonHtml, /email-envelope-lawfirm\.jpg/);
  assert.match(combined.cardAndButtonHtml, /Open Your Wishing Card/);
  assert.match(combined.text, /wishing card: https:\/\/greetings\.ann-associates\.com\/to\/mr-sok-chantrea-a7Kx9mQ2vR4n/);

  // Default layout ("image"): Card Image Only (NO HTML button & NO raw URL text!) + official brand colors per entity
  const defaultLawFirm = buildEnvelopeEmail(
    { en: "Bong Philen", roleEn: "Admin", theme: "lawfirm", shortUrl },
    { origin: "https://greetings.ann-associates.com", language: "en" }
  );
  assert.equal(defaultLawFirm.layout, "image");
  assert.match(defaultLawFirm.html, /email-envelope-lawfirm\.jpg/);
  assert.match(defaultLawFirm.html, /#3cc60e/i);
  assert.doesNotMatch(defaultLawFirm.html, /Direct link:/i);
  assert.doesNotMatch(defaultLawFirm.html, /v:roundrect/);
  assert.match(defaultLawFirm.gmailHtml, /email-envelope-lawfirm\.jpg/);
  assert.match(defaultLawFirm.gmailHtml, /#3cc60e/i);
  assert.match(defaultLawFirm.gmailHtml, /Dear <strong style="color:#1b6b06;[^>]*>Bong Philen<\/strong>,/);
  assert.match(defaultLawFirm.gmailHtml, /<strong style="color:#248709;[^>]*>Happy New Year<\/strong> from all of us at <strong style="color:#1b6b06;[^>]*>ANN &amp; ASSOCIATES LAW FIRM!<\/strong>/);
  assert.match(defaultLawFirm.gmailHtml, /<strong style="color:#248709;[^>]*>2027<\/strong>/);
  assert.match(defaultLawFirm.gmailHtml, /border-left:3px solid #3cc60e/);
  assert.doesNotMatch(defaultLawFirm.gmailHtml, /Direct link:/i);
  assert.doesNotMatch(defaultLawFirm.gmailHtml, /Open Your Wishing Card/);
  assert.doesNotMatch(defaultLawFirm.clipboardHtml, /Open Your Wishing Card/);
  assert.match(defaultLawFirm.cardAndButtonHtml, /email-envelope-lawfirm\.jpg/);
  assert.doesNotMatch(defaultLawFirm.cardAndButtonHtml, /Open Your Wishing Card/);

  const defaultAcademy = buildEnvelopeEmail(
    { en: "Guest", theme: "academy", shortUrl },
    { origin: "https://greetings.ann-associates.com", language: "en" }
  );
  assert.match(defaultAcademy.html, /email-envelope-academy\.jpg/);
  assert.match(defaultAcademy.html, /#fc1e26/i);
  assert.match(defaultAcademy.gmailHtml, /Dear <strong style="color:#b81118;[^>]*>Guest<\/strong>,/);
  assert.match(defaultAcademy.gmailHtml, /<strong style="color:#dc161d;[^>]*>Happy New Year<\/strong> from all of us at <strong style="color:#b81118;[^>]*>ANN &amp; ASSOCIATES ACADEMY!<\/strong>/);

  const defaultColtd = buildEnvelopeEmail(
    { en: "Guest", theme: "coltd", shortUrl },
    { origin: "https://greetings.ann-associates.com", language: "en" }
  );
  assert.match(defaultColtd.html, /email-envelope-coltd\.jpg/);
  assert.match(defaultColtd.html, /#e2725b/i);
  assert.match(defaultColtd.gmailHtml, /Dear <strong style="color:#b94a33;[^>]*>Guest<\/strong>,/);
  assert.match(defaultColtd.gmailHtml, /<strong style="color:#d45a40;[^>]*>Happy New Year<\/strong> from all of us at <strong style="color:#b94a33;[^>]*>ANN &amp; ASSOCIATES CO\., LTD\.!<\/strong>/);

  // Full Card in Email (inline-card) renders full greeting card directly inside email with zero browser popup needed
  const inlineCardCustom = buildEnvelopeEmail(
    {
      en: "Bong Philen",
      theme: "lawfirm",
      tone: "collaborator",
      hasCustomSender: true,
      senderEn: "YIN SOUSDEY",
      shortUrl,
    },
    { origin: "https://greetings.ann-associates.com", layout: "inline-card", language: "en" }
  );
  assert.match(inlineCardCustom.html, /HAPPY NEW YEAR 2027/);
  assert.match(inlineCardCustom.html, /សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧/);
  assert.match(inlineCardCustom.html, /Bong Philen/);
  assert.match(inlineCardCustom.html, /Wishing you abundant blessings, prosperity, and happiness\./);
  assert.match(inlineCardCustom.clipboardHtml, /HAPPY NEW YEAR 2027/);
  assert.doesNotMatch(inlineCardCustom.html, /founder-portrait\.jpg/i);
  assert.doesNotMatch(inlineCardCustom.html, /Ann Sovathana/i);
  assert.doesNotMatch(inlineCardCustom.html, /YIN SOUSDEY/i);

  const inlineCardFounder = buildEnvelopeEmail(
    {
      en: "Bong Philen",
      theme: "lawfirm",
      tone: "collaborator",
      hasCustomSender: false,
      shortUrl,
    },
    { origin: "https://greetings.ann-associates.com", layout: "inline-card", language: "en" }
  );
  assert.match(inlineCardFounder.html, /founder-portrait\.jpg/);
  assert.match(inlineCardFounder.html, /ANN SOVATHANA/);

  const enLawFirm = buildEnvelopeEmail(
    { isGeneral: true, theme: "lawfirm", shortUrl },
    { origin: "https://greetings.ann-associates.com", layout: "combined", language: "en" }
  );
  assert.equal(enLawFirm.subject, "Happy New Year & Warmest Thanks from ANN & Associates Law Firm");
  assert.match(enLawFirm.html, /Dear <strong[^>]*>Valued Partners, Clients, and Friends<\/strong>,/);
  assert.match(enLawFirm.html, /<strong[^>]*>Happy New Year<\/strong> from all of us at <strong[^>]*>ANN &amp; ASSOCIATES LAW FIRM!<\/strong>/);
  assert.match(enLawFirm.html, /please click the envelope image below or open the link here:/);
  assert.match(enLawFirm.html, /href="https:\/\/greetings\.ann-associates\.com\/to\/mr-sok-chantrea-a7Kx9mQ2vR4n"[^>]*>wishing card<\/a>/);
  assert.match(enLawFirm.html, /Wishing you and your team a <strong[^>]*>joyful, healthy, and prosperous New Year!<\/strong>/);
  assert.match(enLawFirm.html, /Warmest regards,/);
  assert.match(enLawFirm.html, /ANN &amp; ASSOCIATES LAW FIRM/);
  assert.doesNotMatch(enLawFirm.html, /\[wishing card\]/i);

  // Custom multi-line intro with [wishing card] placeholder + XSS defense
  const customWithPlaceholder = buildEnvelopeEmail(
    { isGeneral: true, theme: "academy", shortUrl },
    {
      origin: "https://greetings.ann-associates.com",
      layout: "button",
      language: "en",
      customIntro: 'Open your card <img src=x> here:\n[wishing card]\nThank you!',
    }
  );
  assert.doesNotMatch(customWithPlaceholder.html, /<img /);
  assert.match(customWithPlaceholder.html, /&lt;img src=x&gt;/);
  assert.match(customWithPlaceholder.html, /href="https:\/\/greetings\.ann-associates\.com\/to\/mr-sok-chantrea-a7Kx9mQ2vR4n"[^>]*>wishing card<\/a>/);
  assert.match(customWithPlaceholder.html, /ANN &amp; Associates Academy/i);

  const eml = buildEmlFile({
    to: "client@abcbank.com",
    from: "greetings@ann-associates.com",
    subject: combined.subject,
    html: combined.html,
    text: combined.text,
  });
  assert.match(eml, /^X-Unsent: 1\r\n/);
  assert.match(eml, /Subject: =\?UTF-8\?B\?/);
  assert.match(eml, /Content-Type: multipart\/alternative;/);
  assert.match(eml, /Content-Type: text\/html; charset="utf-8"/);

  const gmailUrl = buildGmailComposeUrl({
    to: "client@abcbank.com",
    subject: "Happy New Year 2027",
    body: combined.text,
  });
  assert.match(gmailUrl, /^https:\/\/mail\.google\.com\/mail\/\?view=cm&fs=1&to=client%40abcbank\.com/);
  assert.match(gmailUrl, /&body=/);
  assert.match(decodeURIComponent(gmailUrl.replace(/\+/g, " ")), /Happy New Year from all of us/);
  assert.ok(gmailUrl.length <= 7200);

  const outlookUrl = buildOutlookWebComposeUrl({
    to: "client@abcbank.com",
    subject: "Happy New Year 2027",
    body: combined.text,
  });
  assert.match(outlookUrl, /^https:\/\/outlook\.office\.com\/mail\/deeplink\/compose\?to=client%40abcbank\.com&subject=Happy\+New\+Year\+2027&body=/);
  assert.ok(outlookUrl.length <= 7200);
});

test("email-provider detects configured providers and formats Resend, Brevo, SendGrid, Postmark, MS Graph, and Webhook calls accurately", async () => {
  const none = getEmailProviderStatus({});
  assert.equal(none.configured, false);
  const unconfiguredResp = await sendEmailViaProvider({}, { to: "a@b.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi" });
  assert.equal(unconfiguredResp.ok, false);
  assert.equal(unconfiguredResp.status, 503);

  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("oauth2/v2.0/token")) {
      return new Response(JSON.stringify({ access_token: "ms-token-123" }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: "msg_123", messageId: "b_456", MessageID: "pm_789" }), {
      status: 200,
      headers: { "x-message-id": "sg_321", "request-id": "ms_999" },
    });
  };

  const sampleMsg = { to: "vip@bank.com", subject: "New Year 2027", html: "<p>Open</p>", text: "Open" };

  // Resend
  const r1 = await sendEmailViaProvider(
    { RESEND_API_KEY: "re_test", EMAIL_FROM: "greetings@ann-associates.com" },
    sampleMsg,
    { fetchImpl: mockFetch }
  );
  assert.equal(r1.ok, true);
  assert.equal(r1.provider, "resend");
  assert.equal(r1.messageId, "msg_123");

  // Brevo
  const r2 = await sendEmailViaProvider(
    { BREVO_API_KEY: "xkeysib-test", EMAIL_FROM: "greetings@ann-associates.com" },
    sampleMsg,
    { fetchImpl: mockFetch }
  );
  assert.equal(r2.ok, true);
  assert.equal(r2.provider, "brevo");

  // Postmark
  const r3 = await sendEmailViaProvider(
    { POSTMARK_SERVER_TOKEN: "pm-test", EMAIL_FROM: "greetings@ann-associates.com" },
    sampleMsg,
    { fetchImpl: mockFetch }
  );
  assert.equal(r3.ok, true);
  assert.equal(r3.provider, "postmark");

  // SendGrid
  const r4 = await sendEmailViaProvider(
    { SENDGRID_API_KEY: "SG.test", EMAIL_FROM: "greetings@ann-associates.com" },
    sampleMsg,
    { fetchImpl: mockFetch }
  );
  assert.equal(r4.ok, true);
  assert.equal(r4.provider, "sendgrid");
  assert.equal(r4.messageId, "sg_321");

  // Microsoft Graph
  const r5 = await sendEmailViaProvider(
    {
      MS_GRAPH_TENANT_ID: "tenant-1",
      MS_GRAPH_CLIENT_ID: "client-1",
      MS_GRAPH_CLIENT_SECRET: "secret-1",
      MS_GRAPH_SENDER_EMAIL: "greetings@ann-associates.com",
    },
    sampleMsg,
    { fetchImpl: mockFetch }
  );
  assert.equal(r5.ok, true);
  assert.equal(r5.provider, "msgraph");

  // Custom Webhook (Google Apps Script send + draft + HTTP 200 ok:false error detection)
  const r6 = await sendEmailViaProvider(
    { EMAIL_WEBHOOK_URL: "https://script.google.com/macros/s/test/exec", EMAIL_WEBHOOK_SECRET: "sec" },
    { ...sampleMsg, mode: "draft" },
    {
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        const parsed = JSON.parse(init.body);
        assert.equal(parsed.secret, "sec");
        assert.equal(parsed.mode, "draft");
        return new Response(
          JSON.stringify({ ok: true, mode: "draft", id: "draft_77", draftUrl: "https://mail.google.com/mail/u/0/#drafts" }),
          { status: 200 }
        );
      },
    }
  );
  assert.equal(r6.ok, true);
  assert.equal(r6.provider, "webhook");
  assert.equal(r6.mode, "draft");
  assert.equal(r6.draftUrl, "https://mail.google.com/mail/u/0/#drafts");

  const r6Err = await sendEmailViaProvider(
    { EMAIL_WEBHOOK_URL: "https://script.google.com/macros/s/test/exec" },
    sampleMsg,
    {
      fetchImpl: async () => new Response(JSON.stringify({ ok: false, error: "Unauthorized webhook secret." }), { status: 200 }),
    }
  );
  assert.equal(r6Err.ok, false);
  assert.match(r6Err.error, /Unauthorized/);

  const gsPath = path.join(process.cwd(), "scripts", "google-apps-script-gmail.gs");
  assert.equal(fs.existsSync(gsPath), true, "Missing scripts/google-apps-script-gmail.gs");
  const gsCode = fs.readFileSync(gsPath, "utf8");
  assert.match(gsCode, /GmailApp\.createDraft/);
  assert.match(gsCode, /GmailApp\.sendEmail/);

  const extDir = path.join(process.cwd(), "gmail-helper-extension");
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.service_worker, "background.js");
  assert.equal(fs.existsSync(path.join(extDir, "background.js")), true);
  assert.equal(fs.existsSync(path.join(extDir, "admin-bridge.js")), true);
  assert.equal(fs.existsSync(path.join(extDir, "mail-autofill.js")), true);
  assert.equal(calls.length, 7); // 5 single-call providers + 2 calls for MS Graph OAuth + sendMail
});

test("End-to-end API flow: admin auth, create with email, single send, bulk send, and delivery tracking in local dev store", async () => {
  const localEnv = {
    LOCAL_DEV_STORE: "true",
    EMAIL_WEBHOOK_URL: "https://mock-email-relay.test/send",
    EMAIL_FROM: "greetings@ann-associates.com",
  };

  // Unauthenticated send-email must be rejected with 401
  const unauthSend = await handleVercelRequest(
    new Request("https://greetings.ann-associates.com/api/router?__route=envelope-send-email&id=a7Kx9mQ2vR4n", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: "vip@bank.com" }),
    }),
    localEnv
  );
  assert.equal(unauthSend.status, 401);

  // Sign in as admin
  const loginResp = await handleVercelRequest(
    new Request("https://greetings.ann-associates.com/api/router?__route=admin-login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-proto": "https",
        "x-forwarded-host": "greetings.ann-associates.com",
      },
      body: JSON.stringify({ password: "firmAdmin@123", remember: true }),
    }),
    localEnv
  );
  assert.equal(loginResp.status, 200);
  const cookie = (loginResp.headers.get("Set-Cookie") || "").split(";")[0];

  // Create two envelopes (one with email, one without)
  const c1 = await handleVercelRequest(
    new Request("https://greetings.ann-associates.com/api/router?__route=envelopes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        "x-forwarded-proto": "https",
        "x-forwarded-host": "greetings.ann-associates.com",
      },
      body: JSON.stringify({
        pageType: "founder",
        en: "Mr. Sok Chantrea",
        roleEn: "Managing Director of ABC Bank",
        companyName: "ABC Bank",
        email: "sok@abcbank.com",
        theme: "coltd",
      }),
    }),
    localEnv
  );
  assert.equal(c1.status, 201);
  const env1 = await c1.json();
  assert.equal(env1.envelope.email, "sok@abcbank.com");

  const c2 = await handleVercelRequest(
    new Request("https://greetings.ann-associates.com/api/router?__route=envelopes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        "x-forwarded-proto": "https",
        "x-forwarded-host": "greetings.ann-associates.com",
      },
      body: JSON.stringify({
        pageType: "founder",
        en: "Ms. No Email",
        theme: "lawfirm",
      }),
    }),
    localEnv
  );
  assert.equal(c2.status, 201);
    const env2 = await c2.json();

    // 0. Tag receiver email via partial PATCH (used by Admin Email Studio Tag flow)
    const tagResp = await handleVercelRequest(
      new Request(
        `https://greetings.ann-associates.com/api/router?__route=envelope-get&id=${encodeURIComponent(env2.token)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Cookie: cookie,
            "x-forwarded-proto": "https",
            "x-forwarded-host": "greetings.ann-associates.com",
          },
          body: JSON.stringify({ email: "tagged.client@ann-associates.com" }),
        }
      ),
      localEnv
    );
    assert.equal(tagResp.status, 200);
    const taggedJson = await tagResp.json();
    assert.equal(taggedJson.envelope.email, "tagged.client@ann-associates.com");
    assert.equal(taggedJson.envelope.en, "Ms. No Email");
    assert.equal(taggedJson.envelope.theme, "lawfirm");

    // Clear env2 email back so bulk-send skip check below remains intact
    await handleVercelRequest(
      new Request(
        `https://greetings.ann-associates.com/api/router?__route=envelope-get&id=${encodeURIComponent(env2.token)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Cookie: cookie,
            "x-forwarded-proto": "https",
            "x-forwarded-host": "greetings.ann-associates.com",
          },
          body: JSON.stringify({ email: "" }),
        }
      ),
      localEnv
    );

    // Check /api/config reflects emailConfigured: true
  const cfgResp = await handleVercelRequest(
    new Request("https://greetings.ann-associates.com/api/router?__route=config", {
      method: "GET",
      headers: { Cookie: cookie },
    }),
    localEnv
  );
    const cfgJson = await cfgResp.json();
    assert.equal(cfgJson.emailConfigured, true);
    assert.equal(cfgJson.emailProvider, "webhook");
    assert.equal(cfgJson.emailSupportsDraft, true);

    // Intercept global fetch cleanly to verify exact outgoing email payload
    const originalFetch = globalThis.fetch;
    const sentPayloads = [];
    globalThis.fetch = async (url, init) => {
      if (String(url) === "https://mock-email-relay.test/send") {
        const parsed = JSON.parse(init.body);
        sentPayloads.push(parsed);
        return new Response(
          JSON.stringify({
            ok: true,
            mode: parsed.mode || "send",
            id: `relay-${sentPayloads.length}`,
            draftUrl: parsed.mode === "draft" ? "https://mail.google.com/mail/u/0/#drafts" : "",
          }),
          { status: 200 }
        );
      }
      return originalFetch(url, init);
    };

    try {
      // 0.5. Create Gmail Draft via webhook (mode: "draft" puts clickable card image inside Gmail Draft without incrementing sent count)
      const draft1 = await handleVercelRequest(
        new Request(
          `https://greetings.ann-associates.com/api/router?__route=envelope-send-email&id=${encodeURIComponent(env1.token)}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: cookie,
              "x-forwarded-proto": "https",
              "x-forwarded-host": "greetings.ann-associates.com",
            },
            body: JSON.stringify({ mode: "draft", layout: "image", language: "en" }),
          }
        ),
        localEnv
      );
      assert.equal(draft1.status, 200);
      const draft1Json = await draft1.json();
      assert.equal(draft1Json.ok, true);
      assert.equal(draft1Json.mode, "draft");
      assert.equal(draft1Json.draftUrl, "https://mail.google.com/mail/u/0/#drafts");
      assert.equal(draft1Json.envelope.emailSendCount, 0);
      assert.equal(draft1Json.envelope.emailLastStatus, "draft");
      assert.equal(sentPayloads[0].mode, "draft");
      assert.match(sentPayloads[0].html, /email-envelope-coltd\.jpg/);
      assert.doesNotMatch(sentPayloads[0].html, /Direct link:/i);

      // 1. Single send email
      const send1 = await handleVercelRequest(
        new Request(
          `https://greetings.ann-associates.com/api/router?__route=envelope-send-email&id=${encodeURIComponent(env1.token)}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: cookie,
              "x-forwarded-proto": "https",
              "x-forwarded-host": "greetings.ann-associates.com",
            },
            body: JSON.stringify({ layout: "combined", language: "bilingual" }),
          }
        ),
        localEnv
      );
      assert.equal(send1.status, 200);
      const send1Json = await send1.json();
      assert.equal(send1Json.ok, true);
      assert.equal(send1Json.to, "sok@abcbank.com");
      assert.equal(send1Json.envelope.emailSendCount, 1);
      assert.equal(send1Json.envelope.emailLastStatus, "sent");
      assert.equal(sentPayloads.length, 2);
      assert.match(sentPayloads[1].html, new RegExp(env1.shortPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(sentPayloads[1].html, /email-envelope-coltd\.jpg/);

      // 2. Bulk send email (1 sent, 1 skipped due to no email)
      const bulkResp = await handleVercelRequest(
        new Request("https://greetings.ann-associates.com/api/router?__route=envelopes-send-email-bulk", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: cookie,
            "x-forwarded-proto": "https",
            "x-forwarded-host": "greetings.ann-associates.com",
          },
          body: JSON.stringify({
            tokens: [env1.token, env2.token],
            layout: "button",
            language: "en",
          }),
        }),
        localEnv
      );
      assert.equal(bulkResp.status, 200);
      const bulkJson = await bulkResp.json();
      assert.equal(bulkJson.sentCount, 1);
      assert.equal(bulkJson.skippedCount, 1);
      assert.equal(bulkJson.failedCount, 0);
      assert.equal(sentPayloads.length, 3);

    // 3. Custom sender (non-default Ann Sovathana) hides default founder portrait & name across receiver page & email
    const cCustom = await handleVercelRequest(
      new Request("https://greetings.ann-associates.com/api/router?__route=envelopes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "x-forwarded-proto": "https",
          "x-forwarded-host": "greetings.ann-associates.com",
        },
        body: JSON.stringify({
          pageType: "founder",
          en: "Bong Philen",
          email: "nheik.philen@ann-associates.com",
          theme: "lawfirm",
          hasCustomSender: true,
          senderKm: "",
          senderEn: "YIN SOUSDEY",
          showSenderPhoto: true,
          senderPhoto: "",
        }),
      }),
      localEnv
    );
    assert.equal(cCustom.status, 201);
    const customCreated = await cCustom.json();
    assert.equal(customCreated.envelope.senderKm, "");
    assert.equal(customCreated.envelope.senderEn, "YIN SOUSDEY");
    assert.equal(customCreated.envelope.showSenderPhoto, false);
    assert.equal(customCreated.envelope.senderPhoto, "");

    const receiverPageResp = await handleVercelRequest(
      new Request(
        `https://greetings.ann-associates.com/api/router?__route=to&param=${encodeURIComponent(
          customCreated.shortPath.replace(/^\/to\//, "")
        )}`,
        {
          method: "GET",
          headers: {
            "x-forwarded-proto": "https",
            "x-forwarded-host": "greetings.ann-associates.com",
          },
        }
      ),
      localEnv
    );
    assert.equal(receiverPageResp.status, 200);
    const receiverPageHtml = await receiverPageResp.text();
    // Gmail Smart Link & <title> / og:title must show ONLY the receiver name (never custom sender name or Ann Sovathana)
    assert.match(receiverPageHtml, /<title>សួស្តីឆ្នាំថ្មី ២០២៧ • Bong Philen<\/title>/);
    assert.doesNotMatch(receiverPageHtml, /<title>[^<]*(?:YIN SOUSDEY|លោក អាន សុវឌ្ឍនា|Ann Sovathana)[^<]*<\/title>/i);
    assert.match(receiverPageHtml, /<meta property="og:title" content="សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ • Bong Philen">/);
    assert.doesNotMatch(receiverPageHtml, /<meta property="og:title" content="[^"]*YIN SOUSDEY[^"]*">/i);
    assert.match(receiverPageHtml, /<meta name="description" content="[^"]*Bong Philen[^"]*">/);
    assert.doesNotMatch(receiverPageHtml, /<meta name="description" content="[^"]*លោក អាន សុវឌ្ឍនា[^"]*">/);
    assert.match(receiverPageHtml, /<meta property="og:image" content="https:\/\/greetings\.ann-associates\.com\/images\/email-envelope-lawfirm\.jpg">/);
    assert.match(receiverPageHtml, /id="custom-sender-guard-style">\[data-sender-photo-wrap\]/);
    assert.doesNotMatch(receiverPageHtml, /rel="preload"[^>]*founder-portrait\.webp/);

    const customEmail = buildEnvelopeEmail(
      { ...customCreated.envelope, shortUrl: customCreated.shortUrl },
      { origin: "https://greetings.ann-associates.com", layout: "combined", language: "en" }
    );
    assert.match(customEmail.html, /Dear <strong[^>]*>Bong Philen<\/strong>,/);
    assert.doesNotMatch(customEmail.html, /YIN SOUSDEY/i);
    assert.doesNotMatch(customEmail.html, /លោក អាន សុវឌ្ឍនា/);
    assert.doesNotMatch(customEmail.html, /Ann Sovathana/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
