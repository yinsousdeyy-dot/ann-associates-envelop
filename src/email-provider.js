/**
 * Zero-dependency Edge & Node.js multi-provider HTTP email sender.
 * Works identically on Cloudflare Workers, Vercel Functions, and Node.js 20+.
 *
 * Supported providers (auto-detected from environment variables or EMAIL_PROVIDER):
 *   1. Resend           (RESEND_API_KEY + EMAIL_FROM)
 *   2. Brevo            (BREVO_API_KEY + EMAIL_FROM)
 *   3. Postmark         (POSTMARK_SERVER_TOKEN + EMAIL_FROM)
 *   4. SendGrid         (SENDGRID_API_KEY + EMAIL_FROM)
 *   5. Microsoft 365    (MS_GRAPH_TENANT_ID + MS_GRAPH_CLIENT_ID + MS_GRAPH_CLIENT_SECRET + MS_GRAPH_SENDER_EMAIL/EMAIL_FROM)
 *   6. Custom Webhook   (EMAIL_WEBHOOK_URL, optional EMAIL_WEBHOOK_SECRET — ideal for Google Apps Script / Make / n8n)
 */

const PROVIDER_LABELS = {
  resend: "Resend",
  brevo: "Brevo",
  postmark: "Postmark",
  sendgrid: "SendGrid",
  msgraph: "Microsoft 365 (Graph API)",
  webhook: "Gmail (Google Apps Script)",
};

function cleanHeaderValue(raw, maxLen = 160) {
  return String(raw ?? "")
    .replace(/[\r\n\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen);
}

function parseFromField(rawFrom, fallbackName = "Ann & Associates") {
  const clean = cleanHeaderValue(rawFrom, 254);
  if (!clean) {
    return { email: "", name: cleanHeaderValue(fallbackName, 100), formatted: "" };
  }
  const angleMatch = clean.match(/^(.*)<([^<>\s]+@[^<>\s]+)>$/);
  if (angleMatch) {
    const name = cleanHeaderValue(angleMatch[1].replace(/^["']|["']$/g, ""), 100) || cleanHeaderValue(fallbackName, 100);
    const email = angleMatch[2].trim().toLowerCase();
    return { email, name, formatted: `${name} <${email}>` };
  }
  const email = clean.toLowerCase();
  const name = cleanHeaderValue(fallbackName, 100);
  return { email, name, formatted: name ? `${name} <${email}>` : email };
}

/**
 * Inspects environment variables and returns non-secret provider configuration status.
 */
export function getEmailProviderStatus(env = {}) {
  const explicit = String(env.EMAIL_PROVIDER || "").trim().toLowerCase();
  const fromNameOverride = cleanHeaderValue(env.EMAIL_FROM_NAME || "Ann & Associates", 100);
  const rawFrom = env.EMAIL_FROM || env.MS_GRAPH_SENDER_EMAIL || "";
  const parsedFrom = parseFromField(rawFrom, fromNameOverride);
  const replyTo = cleanHeaderValue(env.EMAIL_REPLY_TO || "", 254).toLowerCase();

  const hasResend = Boolean(String(env.RESEND_API_KEY || "").trim());
  const hasBrevo = Boolean(String(env.BREVO_API_KEY || "").trim());
  const hasPostmark = Boolean(String(env.POSTMARK_SERVER_TOKEN || "").trim());
  const hasSendgrid = Boolean(String(env.SENDGRID_API_KEY || "").trim());
  const hasMsGraph =
    Boolean(String(env.MS_GRAPH_TENANT_ID || "").trim()) &&
    Boolean(String(env.MS_GRAPH_CLIENT_ID || "").trim()) &&
    Boolean(String(env.MS_GRAPH_CLIENT_SECRET || "").trim()) &&
    Boolean(String(env.MS_GRAPH_SENDER_EMAIL || parsedFrom.email).trim());
  const hasWebhook = /^https?:\/\//i.test(String(env.EMAIL_WEBHOOK_URL || "").trim());

  const providerChecks = {
    resend: () => (hasResend && parsedFrom.email ? "resend" : null),
    brevo: () => (hasBrevo && parsedFrom.email ? "brevo" : null),
    postmark: () => (hasPostmark && parsedFrom.email ? "postmark" : null),
    sendgrid: () => (hasSendgrid && parsedFrom.email ? "sendgrid" : null),
    msgraph: () => (hasMsGraph ? "msgraph" : null),
    webhook: () => (hasWebhook ? "webhook" : null),
  };

  let detected = null;
  if (explicit && providerChecks[explicit]) {
    detected = providerChecks[explicit]();
  } else {
    for (const key of ["resend", "brevo", "postmark", "sendgrid", "msgraph", "webhook"]) {
      const candidate = providerChecks[key]();
      if (candidate) {
        detected = candidate;
        break;
      }
    }
  }

  let missingReason = "";
  if (!detected) {
    if ((hasResend || hasBrevo || hasPostmark || hasSendgrid) && !parsedFrom.email) {
      missingReason = "EMAIL_FROM is required alongside your email API key (e.g. greetings@ann-associates.com).";
    } else {
      missingReason =
        "No automated email provider is configured yet. Set RESEND_API_KEY (or BREVO_API_KEY / SENDGRID_API_KEY / POSTMARK_SERVER_TOKEN / MS_GRAPH_* / EMAIL_WEBHOOK_URL) and EMAIL_FROM, or use Copy for Gmail / Download .eml right away.";
    }
  }

  return {
    configured: Boolean(detected),
    provider: detected,
    providerLabel: detected ? PROVIDER_LABELS[detected] : "",
    fromEmail: parsedFrom.email,
    fromName: parsedFrom.name,
    fromFormatted: parsedFrom.formatted,
    replyTo,
    missingReason,
  };
}

async function readErrorSummary(resp) {
  try {
    const text = await resp.text();
    if (!text) return `Provider returned HTTP ${resp.status}`;
    try {
      const json = JSON.parse(text);
      const msg =
        json?.message ||
        json?.error?.message ||
        json?.error ||
        (Array.isArray(json?.errors) ? json.errors[0]?.message : "") ||
        text;
      return String(msg).slice(0, 220);
    } catch {
      return text.slice(0, 220);
    }
  } catch {
    return `Provider returned HTTP ${resp.status}`;
  }
}

async function sendViaResend(env, status, message, fetchImpl) {
  const payload = {
    from: status.fromFormatted,
    to: [message.to],
    subject: message.subject,
    html: message.html,
    text: message.text,
  };
  if (status.replyTo) payload.reply_to = status.replyTo;

  const resp = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${String(env.RESEND_API_KEY).trim()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    return { ok: false, provider: "resend", status: resp.status, error: await readErrorSummary(resp) };
  }
  const data = await resp.json().catch(() => ({}));
  return { ok: true, provider: "resend", messageId: String(data?.id || "") };
}

async function sendViaBrevo(env, status, message, fetchImpl) {
  const payload = {
    sender: { name: status.fromName, email: status.fromEmail },
    to: [{ email: message.to }],
    subject: message.subject,
    htmlContent: message.html,
    textContent: message.text,
  };
  if (status.replyTo) payload.replyTo = { email: status.replyTo };

  const resp = await fetchImpl("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": String(env.BREVO_API_KEY).trim(),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    return { ok: false, provider: "brevo", status: resp.status, error: await readErrorSummary(resp) };
  }
  const data = await resp.json().catch(() => ({}));
  return { ok: true, provider: "brevo", messageId: String(data?.messageId || "") };
}

async function sendViaPostmark(env, status, message, fetchImpl) {
  const payload = {
    From: status.fromFormatted,
    To: message.to,
    Subject: message.subject,
    HtmlBody: message.html,
    TextBody: message.text,
    MessageStream: cleanHeaderValue(env.POSTMARK_MESSAGE_STREAM || "outbound", 64) || "outbound",
  };
  if (status.replyTo) payload.ReplyTo = status.replyTo;

  const resp = await fetchImpl("https://api.postmarkapp.com/email", {
    method: "POST",
    headers: {
      "X-Postmark-Server-Token": String(env.POSTMARK_SERVER_TOKEN).trim(),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    return { ok: false, provider: "postmark", status: resp.status, error: await readErrorSummary(resp) };
  }
  const data = await resp.json().catch(() => ({}));
  return { ok: true, provider: "postmark", messageId: String(data?.MessageID || "") };
}

async function sendViaSendGrid(env, status, message, fetchImpl) {
  const payload = {
    personalizations: [{ to: [{ email: message.to }] }],
    from: { email: status.fromEmail, name: status.fromName },
    subject: message.subject,
    content: [
      { type: "text/plain", value: message.text },
      { type: "text/html", value: message.html },
    ],
  };
  if (status.replyTo) payload.reply_to = { email: status.replyTo };

  const resp = await fetchImpl("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${String(env.SENDGRID_API_KEY).trim()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    return { ok: false, provider: "sendgrid", status: resp.status, error: await readErrorSummary(resp) };
  }
  return {
    ok: true,
    provider: "sendgrid",
    messageId: String(resp.headers?.get?.("x-message-id") || ""),
  };
}

async function sendViaMsGraph(env, status, message, fetchImpl) {
  const tenantId = encodeURIComponent(String(env.MS_GRAPH_TENANT_ID).trim());
  const senderEmail = String(env.MS_GRAPH_SENDER_EMAIL || status.fromEmail).trim().toLowerCase();

  const tokenParams = new URLSearchParams();
  tokenParams.set("client_id", String(env.MS_GRAPH_CLIENT_ID).trim());
  tokenParams.set("client_secret", String(env.MS_GRAPH_CLIENT_SECRET).trim());
  tokenParams.set("scope", "https://graph.microsoft.com/.default");
  tokenParams.set("grant_type", "client_credentials");

  const tokenResp = await fetchImpl(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenParams.toString(),
  });
  if (!tokenResp.ok) {
    return {
      ok: false,
      provider: "msgraph",
      status: tokenResp.status,
      error: `Microsoft 365 OAuth error: ${await readErrorSummary(tokenResp)}`,
    };
  }
  const tokenJson = await tokenResp.json().catch(() => ({}));
  const accessToken = tokenJson?.access_token;
  if (!accessToken) {
    return { ok: false, provider: "msgraph", status: 502, error: "Microsoft 365 token response missing access_token." };
  }

  const mailPayload = {
    message: {
      subject: message.subject,
      body: { contentType: "HTML", content: message.html },
      toRecipients: [{ emailAddress: { address: message.to } }],
      ...(status.replyTo ? { replyTo: [{ emailAddress: { address: status.replyTo } }] } : {}),
    },
    saveToSentItems: true,
  };

  const sendResp = await fetchImpl(
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(senderEmail)}/sendMail`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(mailPayload),
    }
  );
  if (!sendResp.ok) {
    return { ok: false, provider: "msgraph", status: sendResp.status, error: await readErrorSummary(sendResp) };
  }
  return {
    ok: true,
    provider: "msgraph",
    messageId: String(sendResp.headers?.get?.("request-id") || ""),
  };
}

async function sendViaWebhook(env, status, message, fetchImpl) {
  const url = String(env.EMAIL_WEBHOOK_URL).trim();
  const headers = { "Content-Type": "application/json" };
  const secret = String(env.EMAIL_WEBHOOK_SECRET || "").trim();
  const explicitFromName = cleanHeaderValue(env.EMAIL_FROM_NAME || "", 100);
  const mode = message.mode === "draft" ? "draft" : "send";
  if (secret) {
    headers["X-Webhook-Secret"] = secret;
    headers["Authorization"] = `Bearer ${secret}`;
  }

  const resp = await fetchImpl(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      ...(secret ? { secret } : {}),
      mode,
      to: message.to,
      from: status.fromFormatted || status.fromEmail,
      fromEmail: status.fromEmail,
      fromName: explicitFromName,
      replyTo: status.replyTo,
      subject: message.subject,
      html: message.html,
      text: message.text,
    }),
  });

  if (!resp.ok) {
    return { ok: false, provider: "webhook", status: resp.status, error: await readErrorSummary(resp) };
  }
  const data = await resp.json().catch(() => ({}));
  // Google Apps Script always returns HTTP 200 even on application-level errors
  if (data && data.ok === false) {
    return {
      ok: false,
      provider: "webhook",
      status: 502,
      error: String(data.error || "Gmail Apps Script returned an error.").slice(0, 220),
    };
  }
  return {
    ok: true,
    provider: "webhook",
    mode: data?.mode === "draft" ? "draft" : mode,
    messageId: String(data?.id || data?.messageId || data?.draftId || ""),
    draftUrl: typeof data?.draftUrl === "string" ? data.draftUrl : "",
  };
}

/**
 * Dispatches one HTML + plain-text email through the configured provider.
 */
export async function sendEmailViaProvider(env, message, { fetchImpl = fetch } = {}) {
  const status = getEmailProviderStatus(env);
  if (!status.configured) {
    return {
      ok: false,
      provider: null,
      status: 503,
      providerConfigured: false,
      error: status.missingReason,
    };
  }

  try {
    if (status.provider === "resend") return await sendViaResend(env, status, message, fetchImpl);
    if (status.provider === "brevo") return await sendViaBrevo(env, status, message, fetchImpl);
    if (status.provider === "postmark") return await sendViaPostmark(env, status, message, fetchImpl);
    if (status.provider === "sendgrid") return await sendViaSendGrid(env, status, message, fetchImpl);
    if (status.provider === "msgraph") return await sendViaMsGraph(env, status, message, fetchImpl);
    if (status.provider === "webhook") return await sendViaWebhook(env, status, message, fetchImpl);
    return { ok: false, provider: status.provider, status: 500, error: "Unsupported email provider." };
  } catch (err) {
    return {
      ok: false,
      provider: status.provider,
      status: 502,
      error: err instanceof Error ? err.message : "Network error while contacting email provider.",
    };
  }
}
