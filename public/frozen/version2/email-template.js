/**
 * Pure ESM email template, rich-clipboard HTML fragment, Gmail compose link,
 * and RFC-5322 .eml draft generator shared across the Admin UI (/admin),
 * Cloudflare Worker / Vercel API, and automated tests.
 */

export const EMAIL_THEME_CONFIG = {
  coltd: {
    firmName: "ANN & Associates Co., Ltd.",
    firmSignoff: "ANN & ASSOCIATES CO., LTD.",
    firmNameKm: "ក្រុមហ៊ុន អាន & អាសូស៊ីអេត ឯ.ក.",
    defaultTitleKm: "ប្រធានក្រុមប្រឹក្សាភិបាលក្រុមហ៊ុន អាន & អាសូស៊ីអេត ឯ.ក.",
    defaultTitleEn: "CEO of Ann & Associates Co., Ltd.",
    logoPath: "/frozen/version2/images/logo-coltd-web.png",
    // Official Co., Ltd. Carrot Terracotta (#E2725B)
    brandColor: "#e2725b",
    textAccent: "#d45a40",
    textStrong: "#d45a40",
    linkColor: "#d45a40",
    headerBg: "#b94a33",
    headerAccent: "#e2725b",
    btnBg: "#e2725b",
    btnHoverBg: "#c95840",
    btnBorder: "#f8efc4",
    pillAccent: "#fdf3ee",
    borderGold: "#e2725b",
    goldText: "#fff7e8",
    cardInk: "#b8442c",
    imagePath: "/frozen/version2/images/email-envelope-coltd.jpg",
  },
  lawfirm: {
    firmName: "ANN & Associates Law Firm",
    firmSignoff: "ANN & ASSOCIATES LAW FIRM",
    firmNameKm: "ការិយាល័យមេធាវី អាន & អាសូស៊ីអេត",
    defaultTitleKm: "ស្ថាបនិកក្រុមហ៊ុនមេធាវី អាន & អាសូស៊ីអេត",
    defaultTitleEn: "Founding Partner, Attorney-at-Law",
    logoPath: "/frozen/version2/images/logo-law-firm.png",
    // Official Law Firm Leaf Green (#3CC60E)
    brandColor: "#3cc60e",
    textAccent: "#248709",
    textStrong: "#248709",
    linkColor: "#2ba308",
    headerBg: "#248709",
    headerAccent: "#3cc60e",
    btnBg: "#34b50b",
    btnHoverBg: "#289108",
    btnBorder: "#f8efc4",
    pillAccent: "#eefbe9",
    borderGold: "#3cc60e",
    goldText: "#f6ffef",
    cardInk: "#217a09",
    imagePath: "/frozen/version2/images/email-envelope-lawfirm.jpg",
  },
  academy: {
    firmName: "ANN & Associates Academy",
    firmSignoff: "ANN & ASSOCIATES ACADEMY",
    firmNameKm: "វិទ្យាស្ថាន អាន & អាសូស៊ីអេត",
    defaultTitleKm: "អគ្គនាយក អាន & អាសូស៊ីអេត អាខេដឺមី",
    defaultTitleEn: "Executive Director of Ann & Associates Academy",
    logoPath: "/frozen/version2/images/logo-academy.png",
    // Official Academy Imperial Red (#FC1E26)
    brandColor: "#fc1e26",
    textAccent: "#dc161d",
    textStrong: "#dc161d",
    linkColor: "#dc161d",
    headerBg: "#c4141b",
    headerAccent: "#fc1e26",
    btnBg: "#e81920",
    btnHoverBg: "#c4141b",
    btnBorder: "#f8efc4",
    pillAccent: "#fff0f0",
    borderGold: "#fc1e26",
    goldText: "#fff5f5",
    cardInk: "#b81118",
    imagePath: "/frozen/version2/images/email-envelope-academy.jpg",
  },
};

const EMAIL_CARD_BLESSINGS = {
  collaborator: {
    forKm: "សូមគោរពជូន",
    forEn: "SPECIALLY FOR",
    fromKm: "គោរពជូនពរពី",
    fromEn: "Warm Wishes From",
    kmLead: "ក្នុងឱកាសឆ្នាំថ្មី ឆ្នាំសកល២០២៧",
    kmLines: [
      "សូមគោរពជូនពរជ័យ សិរីសួស្ដី ជ័យមង្គល វិបុលសុខមហាប្រសើរ",
      "សូមទទួលបាននូវសុខភាពល្អបរិបូរណ៍ កាយពលមាំមួន ប្រាជ្ញាឈ្លាសវៃ អាយុយឺនយូរ",
      "ជោគជ័យគ្រប់ភារកិច្ច និងសូមមានសុខសុភមង្គលជានិរន្តរ៍។",
    ],
    enParagraphs: [
      "Wishing you abundant blessings, prosperity, and happiness.",
      "May you be blessed with excellent health, physical strength and vitality, wisdom, longevity, success in all your endeavours, and everlasting happiness.",
    ],
  },
  beloved: {
    forKm: "ជូនចំពោះ",
    forEn: "WITH LOVE FOR",
    fromKm: "ពីខ្ញុំបាទ",
    fromEn: "With Love From",
    kmLead: "ក្នុងឱកាសឆ្នាំថ្មី ឆ្នាំសកល២០២៧",
    kmLines: [
      "ខ្ញុំបាទសូមគោរពជូនពរជ័យ សិរីសួស្ដី ជ័យមង្គល វិបុលសុខមហាប្រសើរ",
      "សូមទទួលបាននូវសុខភាពល្អបរិបូរណ៍ កាយពលមាំមួន ប្រាជ្ញាឈ្លាសវៃ អាយុយឺនយូរ",
      "ជោគជ័យគ្រប់ភារកិច្ច និងសូមមានសុខសុភមង្គលជានិរន្តរ៍។",
    ],
    enParagraphs: [
      "Wishing you abundant blessings, prosperity, and happiness.",
      "May you be blessed with excellent health, physical strength and vitality, wisdom, longevity, success in all your endeavours, and everlasting happiness.",
    ],
  },
};

const WISHING_CARD_TOKEN_REGEX = /\[(?:wishing\s*card|កាតជូនពរ|envelope\s*link)\]/gi;

function escapeEmailHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cleanSingleLine(value, maxLen = 200) {
  return String(value ?? "")
    .replace(/[\r\n\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen);
}

function safeHttpUrl(rawUrl, fallback = "https://ann-associates.com") {
  const s = String(rawUrl ?? "").trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(s)) return s;
  return fallback;
}

function resolveAbsoluteUrl(pathOrUrl, origin = "") {
  const s = String(pathOrUrl ?? "").trim();
  if (/^https?:\/\//i.test(s)) return safeHttpUrl(s);
  const cleanOrigin = String(origin ?? "").trim().replace(/\/+$/, "");
  if (cleanOrigin && /^https?:\/\//i.test(cleanOrigin)) {
    const cleanPath = s.startsWith("/") ? s : `/${s}`;
    return safeHttpUrl(`${cleanOrigin}${cleanPath}`);
  }
  return s || "/frozen/version2/images/email-envelope-coltd.jpg";
}

function getThemeConfig(theme) {
  return EMAIL_THEME_CONFIG[theme] || EMAIL_THEME_CONFIG.coltd;
}

function getSenderDisplay(envelope, themeCfg) {
  if (envelope?.pageType === "normal") {
    const firm = cleanSingleLine(envelope.from || themeCfg.firmName, 80);
    return { km: firm, en: firm, combined: firm };
  }
  const hasCustom = Boolean(envelope?.hasCustomSender);
  if (hasCustom) {
    // Custom sender rule: NEVER fall back to default founder Ann Sovathana's name
    const km = cleanSingleLine(envelope?.senderKm || "", 64);
    const en = cleanSingleLine(envelope?.senderEn || "", 64);
    const combined =
      km && en && km.toLowerCase() !== en.toLowerCase()
        ? `${km} (${en})`
        : km || en || themeCfg.firmName;
    return { km, en, combined };
  }
  const km = "លោក អាន សុវឌ្ឍនា";
  const en = "Ann Sovathana";
  return { km, en, combined: `${km} (${en})` };
}

export function getDefaultEmailSubject(envelope, { language = "en" } = {}) {
  const themeCfg = getThemeConfig(envelope?.theme);

  if (language === "km") {
    return `សួស្តីឆ្នាំថ្មី ២០២៧ និងអំណរគុណដ៏កក់ក្តៅពី ${themeCfg.firmNameKm}`;
  }
  if (language === "en") {
    return `Happy New Year & Warmest Thanks from ${themeCfg.firmName}`;
  }
  return `សួស្តីឆ្នាំថ្មី ២០២៧ • Happy New Year & Warmest Thanks from ${themeCfg.firmName}`;
}

export function getDefaultButtonLabel(language = "en") {
  if (language === "km") return "បើកសំបុត្រជូនពរឆ្នាំថ្មី ✉";
  if (language === "en") return "Open Your Wishing Card ✉";
  return "បើកសំបុត្រជូនពរ • Open Your Wishing Card ✉";
}

export function getDefaultInlineLinkLabel(language = "en") {
  if (language === "km") return "កាតជូនពរឆ្នាំថ្មី (wishing card)";
  return "wishing card";
}

export function getDefaultIntroLines(envelope, { language = "en" } = {}) {
  const themeCfg = getThemeConfig(envelope?.theme);
  const kmLines = [
    `សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧ ពីយើងខ្ញុំទាំងអស់គ្នានៅ ${themeCfg.firmNameKm}!`,
    "ក្នុងឱកាសឈានចូលឆ្នាំថ្មី ២០២៧ យើងខ្ញុំសូមផ្ញើជូននូវពាក្យជូនពរដ៏កក់ក្តៅ និងសូមថ្លែងអំណរគុណយ៉ាងជ្រាលជ្រៅដែលលោកអ្នកជាផ្នែកដ៏សំខាន់នៃបណ្តាញសហការរបស់យើងខ្ញុំ។ យើងខ្ញុំសង្ឃឹមថានឹងបន្តកិច្ចសហប្រតិបត្តិការដ៏ល្អប្រសើរជាមួយលោកអ្នកក្នុងឆ្នាំថ្មីនេះ។",
    "យើងខ្ញុំបានរៀបចំកាតជូនពរឆ្នាំថ្មីដ៏ពិសេសសម្រាប់លោកអ្នក — សូមចុចលើរូបសំបុត្រខាងក្រោម ឬបើកលីងទីនេះ៖",
    "[wishing card]",
  ];

  const enLines = [
    `Happy New Year from all of us at ${themeCfg.firmSignoff}!`,
    "As we welcome 2027, we want to sincerely thank you for your trust, support, and connection over the past year. Whether we have worked closely together or had the pleasure of meeting at recent events, we truly value having you in our network and look forward to staying connected and collaborating in the year ahead.",
    "We have prepared a special New Year greeting card for you—please click the envelope image below or open the link here: [wishing card] to view your card.",
  ];

  if (language === "km") return kmLines;
  if (language === "en") return enLines;
  return [
    `សួស្តីឆ្នាំថ្មី ២០២៧ ពី ${themeCfg.firmNameKm}! យើងខ្ញុំសូមថ្លែងអំណរគុណ និងផ្ញើជូនកាតជូនពរឆ្នាំថ្មីដ៏ពិសេសសម្រាប់លោកអ្នក — សូមចុចលើរូបសំបុត្រ ឬលីងខាងក្រោម។`,
    ...enLines,
  ];
}

function getClosingWishLines(language) {
  const kmLine = "សូមជូនពរលោកអ្នក និងក្រុមការងារ ទទួលបាននូវសុខភាពល្អ សុភមង្គល និងភាពជោគជ័យត្រចះត្រចង់ក្នុងឆ្នាំថ្មី!";
  const enLine = "Wishing you and your team a joyful, healthy, and prosperous New Year!";
  if (language === "km") return [kmLine];
  if (language === "en") return [enLine];
  return [kmLine, enLine];
}

function escapeRegexLiteral(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Highlights ONLY the entity firm name (Khmer & English) inside an ALREADY HTML-escaped text
 * segment in the official brand color (Law Firm green, Academy red, Co., Ltd. carrot).
 */
function highlightFirmNameOnlyHtml(escapedText, themeCfg) {
  if (!escapedText) return "";
  const strongColor = themeCfg.textStrong || themeCfg.headerBg;

  const firmPhrases = [
    escapeEmailHtml(`${themeCfg.firmSignoff}!`),
    escapeEmailHtml(themeCfg.firmSignoff),
    escapeEmailHtml(`${themeCfg.firmName}!`),
    escapeEmailHtml(themeCfg.firmName),
    escapeEmailHtml(`${themeCfg.firmNameKm}!`),
    escapeEmailHtml(themeCfg.firmNameKm),
  ].filter(Boolean);

  const uniquePhrases = [...new Set(firmPhrases)].sort((a, b) => b.length - a.length);
  if (uniquePhrases.length === 0) return escapedText;

  const pattern = new RegExp(uniquePhrases.map(escapeRegexLiteral).join("|"), "g");
  return escapedText.replace(
    pattern,
    (match) => `<strong style="color:${strongColor};font-weight:700;letter-spacing:0.2px;">${match}</strong>`
  );
}

function renderLineWithClickableLinkHtml(line, { envelopeUrl, linkColor, linkLabel, themeCfg }) {
  const safeHref = escapeEmailHtml(envelopeUrl);
  const safeLabel = escapeEmailHtml(linkLabel);
  const anchorHtml = `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" style="color:${linkColor};font-weight:700;text-decoration:underline;">${safeLabel}</a>`;

  let out = "";
  let lastIdx = 0;
  let matched = false;
  WISHING_CARD_TOKEN_REGEX.lastIndex = 0;
  let m;
  while ((m = WISHING_CARD_TOKEN_REGEX.exec(line)) !== null) {
    matched = true;
    const escapedChunk = escapeEmailHtml(line.slice(lastIdx, m.index));
    out += themeCfg ? highlightFirmNameOnlyHtml(escapedChunk, themeCfg) : escapedChunk;
    out += anchorHtml;
    lastIdx = m.index + m[0].length;
  }
  const tailEscaped = escapeEmailHtml(line.slice(lastIdx));
  out += themeCfg ? highlightFirmNameOnlyHtml(tailEscaped, themeCfg) : tailEscaped;
  return { html: out, matched };
}

function renderLineWithClickableLinkText(line, { envelopeUrl, linkLabel }) {
  WISHING_CARD_TOKEN_REGEX.lastIndex = 0;
  if (!WISHING_CARD_TOKEN_REGEX.test(line)) return { text: line, matched: false };
  WISHING_CARD_TOKEN_REGEX.lastIndex = 0;
  return {
    text: line.replace(WISHING_CARD_TOKEN_REGEX, `${linkLabel}: ${envelopeUrl}`),
    matched: true,
  };
}

function buildSalutation(envelope, language) {
  const isGeneral = Boolean(envelope?.isGeneral);
  const km = cleanSingleLine(envelope?.km || "", 64);
  const en = cleanSingleLine(envelope?.en || "", 64);
  const roleKm = cleanSingleLine(envelope?.roleKm || "", 100);
  const roleEn = cleanSingleLine(envelope?.roleEn || "", 100);

  if (isGeneral) {
    if (language === "km") {
      return {
        lines: ["សូមគោរពជូន ដៃគូសហការ អតិថិជន និងមិត្តភក្តិជាទីគោរព,"],
        entries: [{ prefix: "សូមគោរពជូន ", name: "ដៃគូសហការ អតិថិជន និងមិត្តភក្តិជាទីគោរព", suffix: "," }],
        roleLine: "",
      };
    }
    if (language === "en") {
      return {
        lines: ["Dear Valued Partners, Clients, and Friends,"],
        entries: [{ prefix: "Dear ", name: "Valued Partners, Clients, and Friends", suffix: "," }],
        roleLine: "",
      };
    }
    return {
      lines: ["សូមគោរពជូន ដៃគូសហការ អតិថិជន និងមិត្តភក្តិជាទីគោរព", "Dear Valued Partners, Clients, and Friends,"],
      entries: [
        { prefix: "សូមគោរពជូន ", name: "ដៃគូសហការ អតិថិជន និងមិត្តភក្តិជាទីគោរព", suffix: "" },
        { prefix: "Dear ", name: "Valued Partners, Clients, and Friends", suffix: "," },
      ],
      roleLine: "",
    };
  }

  const lines = [];
  const entries = [];
  if (language === "km") {
    const target = km || en;
    lines.push(`សូមគោរពជូន ${target}`);
    entries.push({ prefix: "សូមគោរពជូន ", name: target, suffix: "" });
  } else if (language === "en") {
    const target = en || km;
    lines.push(`Dear ${target},`);
    entries.push({ prefix: "Dear ", name: target, suffix: "," });
  } else {
    if (km) {
      lines.push(`សូមគោរពជូន ${km}`);
      entries.push({ prefix: "សូមគោរពជូន ", name: km, suffix: "" });
    }
    if (en) {
      lines.push(`Dear ${en},`);
      entries.push({ prefix: "Dear ", name: en, suffix: "," });
    }
    if (lines.length === 0) {
      lines.push("Dear Valued Partner, Client, and Friend,");
      entries.push({ prefix: "Dear ", name: "Valued Partner, Client, and Friend", suffix: "," });
    }
  }

  const roleLine =
    language === "km"
      ? roleKm || roleEn
      : language === "en"
        ? roleEn || roleKm
        : roleKm && roleEn && roleKm.toLowerCase() !== roleEn.toLowerCase()
          ? `${roleKm} • ${roleEn}`
          : roleKm || roleEn;

  return { lines, entries, roleLine };
}

/**
 * Generates a luxury, email-client-safe HTML email (table-based inline CSS + Outlook VML
 * button fallback), a Gmail/Outlook rich-clipboard HTML fragment, and a plain-text fallback.
 */
export function buildEnvelopeEmail(envelope = {}, options = {}) {
  const themeKey = EMAIL_THEME_CONFIG[envelope.theme] ? envelope.theme : "coltd";
  const themeCfg = getThemeConfig(themeKey);
  const language = ["bilingual", "km", "en"].includes(options.language) ? options.language : "en";
  const layout = ["image", "inline-card", "combined", "button"].includes(options.layout) ? options.layout : "image";
  const origin = String(options.origin || "").trim().replace(/\/+$/, "");

  const envelopeUrl = safeHttpUrl(
    envelope.shortUrl || (origin && envelope.shortPath ? `${origin}${envelope.shortPath}` : ""),
    "https://ann-associates.com"
  );
  const imageUrl = resolveAbsoluteUrl(themeCfg.imagePath, origin);
  const logoUrl = resolveAbsoluteUrl(themeCfg.logoPath, origin);
  const founderPhotoUrl = resolveAbsoluteUrl("/frozen/version2/images/founder-portrait.jpg", origin);
  const sender = getSenderDisplay(envelope, themeCfg);
  const isInlineCard = layout === "inline-card";

  const subject = cleanSingleLine(
    options.customSubject || getDefaultEmailSubject(envelope, { language }),
    180
  );
  const buttonLabel = cleanSingleLine(
    options.customButtonLabel || getDefaultButtonLabel(language),
    80
  );

  const customIntro = String(options.customIntro || "").trim();
  const introLines = customIntro
    ? customIntro
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 10)
    : getDefaultIntroLines(envelope, { language });

  const inlineLinkLabel = cleanSingleLine(
    options.customLinkLabel || getDefaultInlineLinkLabel(language),
    60
  );
  const closingLines = getClosingWishLines(language);

  const salutation = buildSalutation(envelope, language);
  const showImage = layout === "image" || layout === "combined";
  const showButton = layout === "combined" || layout === "button";
  const showBigButton = showButton;

  // Luxury Full Greeting Card rendered directly INSIDE the email (zero browser popup needed to view the card!)
  const toneBlessing = EMAIL_CARD_BLESSINGS[envelope.tone === "beloved" ? "beloved" : "collaborator"];
  const isGeneral = Boolean(envelope.isGeneral);
  const cardRecipKm = isGeneral ? "" : cleanSingleLine(envelope.km || "", 64);
  const cardRecipEn = isGeneral ? "" : cleanSingleLine(envelope.en || "", 64);
  const cardRoleKm = isGeneral ? "" : cleanSingleLine(envelope.roleKm || "", 100);
  const cardRoleEn = isGeneral ? "" : cleanSingleLine(envelope.roleEn || "", 100);
  const isDefaultFounder = !envelope.hasCustomSender && envelope.pageType !== "normal";
  const showCorp = envelope.showCorp !== false;

  const inlineCardRecipientHtml = !isGeneral && (cardRecipKm || cardRecipEn)
    ? `
        <p style="margin:0 0 6px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:12px;letter-spacing:1.2px;color:#7a5a26;text-transform:uppercase;text-align:center;">
          ${escapeEmailHtml(toneBlessing.forKm)} &bull; ${escapeEmailHtml(toneBlessing.forEn)}
        </p>
        ${
          cardRecipKm
            ? `<p style="margin:0 0 4px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:22px;line-height:1.35;font-weight:700;color:${themeCfg.cardInk};text-align:center;">${escapeEmailHtml(cardRecipKm)}</p>`
            : ""
        }
        ${
          cardRecipEn
            ? `<p style="margin:0 0 4px;font-family:'Cinzel',Georgia,'Times New Roman',serif;font-size:${cardRecipKm ? 16 : 21}px;line-height:1.35;font-weight:700;color:${themeCfg.cardInk};text-align:center;">${escapeEmailHtml(cardRecipEn)}</p>`
            : ""
        }
        ${
          cardRoleKm || cardRoleEn
            ? `<p style="margin:2px 0 0;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:13px;line-height:1.45;color:#6e5544;text-align:center;">${escapeEmailHtml(
                cardRoleKm && cardRoleEn && cardRoleKm.toLowerCase() !== cardRoleEn.toLowerCase()
                  ? `${cardRoleKm} • ${cardRoleEn}`
                  : cardRoleKm || cardRoleEn
              )}</p>`
            : ""
        }`
    : "";

  const inlineCardSignatureHtml = isDefaultFounder
    ? `
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;">
          <tr>
            <td align="center" style="padding:0 0 8px;">
              <img src="${escapeEmailHtml(founderPhotoUrl)}" alt="Ann Sovathana" width="64" height="64" style="display:block;width:64px;height:64px;border-radius:50%;border:2px solid #c59d45;object-fit:cover;margin:0 auto;">
            </td>
          </tr>
          <tr>
            <td align="center">
              <p style="margin:0 0 2px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:11px;letter-spacing:0.8px;color:#7a5a26;">${escapeEmailHtml(toneBlessing.fromKm)} &bull; ${escapeEmailHtml(toneBlessing.fromEn)}</p>
              <p style="margin:0 0 2px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:15px;font-weight:700;color:${themeCfg.cardInk};">លោក អាន សុវឌ្ឍនា</p>
              <p style="margin:0 0 4px;font-family:'Cinzel',Georgia,'Times New Roman',serif;font-size:12px;font-weight:700;letter-spacing:1.2px;color:#5a4128;text-transform:uppercase;">ANN SOVATHANA</p>
              ${
                showCorp
                  ? `<p style="margin:0;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:11px;line-height:1.45;color:#7a5a26;">${escapeEmailHtml(themeCfg.defaultTitleKm)}<br>${escapeEmailHtml(themeCfg.defaultTitleEn)}</p>`
                  : ""
              }
            </td>
          </tr>
        </table>`
    : `
        <p style="margin:0 0 2px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:11px;letter-spacing:0.8px;color:#7a5a26;text-align:center;">${escapeEmailHtml(toneBlessing.fromKm)} &bull; ${escapeEmailHtml(toneBlessing.fromEn)}</p>
        <p style="margin:0;font-family:'Cinzel',Georgia,'Times New Roman',serif;font-size:14px;font-weight:700;letter-spacing:1px;color:${themeCfg.cardInk};text-align:center;">${escapeEmailHtml(themeCfg.firmSignoff)}</p>`;

  const inlineGreetingCardInnerHtml = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:540px;margin:14px auto 18px;background-color:#fdf9f0;border:2px solid #c59d45;border-radius:14px;border-collapse:separate;">
      <tr>
        <td style="padding:10px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#fdf9f0;border:1px solid #e2ca87;border-radius:10px;border-collapse:separate;">
            <tr>
              <td align="center" style="padding:22px 20px 14px;">
                ${
                  showCorp
                    ? `<img src="${escapeEmailHtml(logoUrl)}" alt="${escapeEmailHtml(themeCfg.firmName)}" width="190" style="display:block;width:190px;max-width:80%;height:auto;margin:0 auto 14px;">`
                    : ""
                }
                <p style="margin:0 0 4px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:24px;line-height:1.35;font-weight:700;color:${themeCfg.cardInk};text-align:center;">សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧</p>
                <p style="margin:0 0 14px;font-family:'Cinzel',Georgia,'Times New Roman',serif;font-size:14px;font-weight:700;letter-spacing:2.4px;color:#8a6216;text-transform:uppercase;text-align:center;">HAPPY NEW YEAR 2027</p>
                <div style="width:90px;height:2px;background-color:#d4af5a;margin:0 auto 16px;font-size:1px;line-height:1px;">&nbsp;</div>
                ${inlineCardRecipientHtml}
                <div style="padding:14px 4px 12px;">
                  <p style="margin:0 0 6px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:14px;line-height:1.75;font-weight:700;color:${themeCfg.cardInk};text-align:center;">${escapeEmailHtml(toneBlessing.kmLead)}</p>
                  <p style="margin:0 0 14px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:13.5px;line-height:1.85;color:#4a2b20;text-align:center;">${toneBlessing.kmLines.map(escapeEmailHtml).join("<br>")}</p>
                  <p style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:13.5px;line-height:1.7;color:#4a2b20;text-align:center;">${toneBlessing.enParagraphs.map(escapeEmailHtml).join("<br>")}</p>
                </div>
                <div style="width:72px;height:1px;background-color:#dfcb96;margin:10px auto 14px;font-size:1px;line-height:1px;">&nbsp;</div>
                ${inlineCardSignatureHtml}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>`;

  const eyebrowText =
    language === "km"
      ? "សួស្តីឆ្នាំថ្មី ឆ្នាំសកល ២០២៧"
      : language === "en"
        ? "HAPPY NEW YEAR 2027"
        : "សួស្តីឆ្នាំថ្មី ២០២៧ • HAPPY NEW YEAR 2027";

  const tapHintText =
    language === "km"
      ? showButton
        ? "ចុចលើសំបុត្រ ឬប៊ូតុងខាងក្រោម — គេហទំព័រសំបុត្រជូនពរនឹងបើកឡើងភ្លាមៗ"
        : "ចុចលើរូបសំបុត្រខាងលើ ដើម្បីបើកសំបុត្រជូនពរឆ្នាំថ្មី"
      : language === "en"
        ? showButton
          ? "Click the envelope image or button below to open your sealed 3D wishing card"
          : "Click the envelope image above to open your wishing card"
        : showButton
          ? "ចុចលើសំបុត្រ ឬប៊ូតុងខាងក្រោម • Click to open your sealed 3D wishing card"
          : "ចុចលើរូបសំបុត្រខាងលើ • Click the envelope image to open your wishing card";

  const fallbackLabel =
    language === "km"
      ? "លីងផ្ទាល់សម្រាប់បើកសំបុត្រ៖"
      : language === "en"
        ? "Direct link:"
        : "លីងផ្ទាល់ • Direct link:";

  const regardsLabel =
    language === "km"
      ? "ដោយក្តីគោរពដ៏ខ្ពង់ខ្ពស់,"
      : language === "en"
        ? "Warmest regards,"
        : "ដោយក្តីគោរពដ៏ខ្ពង់ខ្ពស់ • Warmest regards,";

  const salutationHtml = salutation.entries
    .map(
      (entry, idx) =>
        `<p style="margin:0 0 ${idx === salutation.entries.length - 1 ? 6 : 4}px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:${idx === 0 ? 17 : 16}px;line-height:1.45;font-weight:400;color:#202124;">${escapeEmailHtml(entry.prefix)}<strong style="font-size:${idx === 0 ? 18 : 17}px;font-weight:700;color:#111111;">${escapeEmailHtml(entry.name)}</strong>${escapeEmailHtml(entry.suffix)}</p>`
    )
    .join("\n");

  const roleHtml = salutation.roleLine
    ? `<p style="margin:0 0 14px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:13px;line-height:1.5;color:#5f6368;font-weight:500;">${escapeEmailHtml(salutation.roleLine)}</p>`
    : `<div style="height:8px;line-height:8px;font-size:8px;">&nbsp;</div>`;

  let hasInlineWishingCardLink = false;
  const introHtmlParts = introLines.map((line) => {
    const isStandaloneLinkToken = /^\[(?:wishing\s*card|កាតជូនពរ|envelope\s*link)\]$/i.test(line);
    const rendered = renderLineWithClickableLinkHtml(line, {
      envelopeUrl,
      linkColor: themeCfg.linkColor,
      linkLabel: inlineLinkLabel,
      themeCfg,
    });
    if (rendered.matched) hasInlineWishingCardLink = true;
    if (isStandaloneLinkToken) {
      return `<p style="margin:0 0 14px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:15px;line-height:1.6;">&#128140; ${rendered.html}</p>`;
    }
    return `<p style="margin:0 0 12px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:15px;line-height:1.7;color:#3d2922;">${rendered.html}</p>`;
  });

  if (!hasInlineWishingCardLink) {
    const fallbackInline = renderLineWithClickableLinkHtml("[wishing card]", {
      envelopeUrl,
      linkColor: themeCfg.linkColor,
      linkLabel: inlineLinkLabel,
      themeCfg,
    });
    introHtmlParts.push(
      `<p style="margin:0 0 14px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:16px;line-height:1.6;">&#128140; ${fallbackInline.html}</p>`
    );
  }
  const introHtml = introHtmlParts.join("\n");

  const closingWishHtml = closingLines
    .map(
      (line) =>
        `<p style="margin:0 0 10px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:15px;line-height:1.65;color:#3d2922;font-weight:500;">${escapeEmailHtml(line)}</p>`
    )
    .join("\n");

  // Never print custom sender's personal name in the email signature — sign off cleanly with the firm name
  const showCustomSenderLine = false;

  const envelopeImageBlock = isInlineCard
    ? `
      <tr>
        <td align="center" style="padding:6px 20px 8px;">
          ${inlineGreetingCardInnerHtml}
        </td>
      </tr>`
    : showImage
      ? `
      <tr>
        <td align="center" style="padding:10px 28px 12px;">
          <a href="${escapeEmailHtml(envelopeUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;text-decoration:none;border:0;">
            <img
              src="${escapeEmailHtml(imageUrl)}"
              alt="${escapeEmailHtml(buttonLabel)}"
              width="480"
              height="270"
              style="display:block;width:100%;max-width:480px;height:auto;border-radius:12px;border:2px solid ${themeCfg.borderGold};box-shadow:0 8px 24px rgba(0,0,0,0.16);"
            >
          </a>
          <p style="margin:10px 0 0;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:12px;line-height:1.5;color:#7a604e;">
            ${escapeEmailHtml(tapHintText)}
          </p>
        </td>
      </tr>`
      : "";

  // Bulletproof CTA button (only rendered when layout explicitly includes a button: "combined" or "button")
  const ctaPadding = "14px 32px";
  const ctaFontSize = 16;
  const ctaVmlHeight = "48px";
  const ctaVmlWidth = "320px";

  const buttonBlock = showButton
    ? `
      <tr>
        <td align="center" style="padding:${showImage ? "8px 28px 20px" : "18px 28px 24px"};">
          <!--[if mso]>
          <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word"
            href="${escapeEmailHtml(envelopeUrl)}"
            style="height:${ctaVmlHeight};v-text-anchor:middle;width:${ctaVmlWidth};"
            arcsize="50%"
            strokecolor="${themeCfg.btnBorder}"
            strokeweight="1.5pt"
            fillcolor="${themeCfg.btnBg}">
            <w:anchorlock/>
            <center style="color:#ffffff;font-family:'Segoe UI',Arial,sans-serif;font-size:${ctaFontSize}px;font-weight:bold;">
              ${escapeEmailHtml(buttonLabel)}
            </center>
          </v:roundrect>
          <![endif]-->
          <!--[if !mso]><!-- -->
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;">
            <tr>
              <td align="center" bgcolor="${themeCfg.btnBg}" style="border-radius:999px;background-color:${themeCfg.btnBg};border:2px solid ${themeCfg.btnBorder};">
                <a
                  href="${escapeEmailHtml(envelopeUrl)}"
                  target="_blank"
                  rel="noopener noreferrer"
                  style="display:inline-block;background-color:${themeCfg.btnBg};padding:${ctaPadding};font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:${ctaFontSize}px;font-weight:700;line-height:1.3;color:#ffffff;text-decoration:none;border-radius:999px;mso-padding-alt:0;"
                >${escapeEmailHtml(buttonLabel)}</a>
              </td>
            </tr>
          </table>
          <!--<![endif]-->
        </td>
      </tr>`
    : "";

  const cardTableFragment = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#f6efe4;padding:20px 10px;border-collapse:collapse;">
  <tr>
    <td align="center">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;background-color:#fffdf9;border:1px solid ${themeCfg.borderGold};border-radius:14px;overflow:hidden;border-collapse:separate;">
        <!-- Brand Header -->
        <tr>
          <td align="center" bgcolor="${themeCfg.headerBg}" style="background-color:${themeCfg.headerBg};padding:22px 24px 20px;border-bottom:3px solid ${themeCfg.borderGold};">
            <p style="margin:0 0 6px;font-family:'Cinzel',Georgia,'Times New Roman',serif;font-size:16px;font-weight:700;letter-spacing:1.4px;color:${themeCfg.goldText};text-transform:uppercase;">
              ${escapeEmailHtml(themeCfg.firmName)}
            </p>
            <p style="margin:0;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:12px;letter-spacing:0.6px;color:#f2e2c6;">
              ${escapeEmailHtml(eyebrowText)}
            </p>
          </td>
        </tr>

        <!-- Greeting & Message -->
        <tr>
          <td style="padding:26px 28px 10px;">
            ${salutationHtml}
            ${roleHtml}
            ${introHtml}
          </td>
        </tr>

        <!-- Method 1: Clickable Sealed Envelope Image -->
        ${envelopeImageBlock}

        <!-- Method 2: Bulletproof HTML CTA Button -->
        ${buttonBlock}

        <!-- Closing Wish -->
        <tr>
          <td style="padding:4px 28px 10px;">
            ${closingWishHtml}
          </td>
        </tr>

        <!-- Divider -->
        <tr>
          <td style="padding:0 28px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
              <tr>
                <td style="border-top:1px solid #eadcc5;font-size:1px;line-height:1px;">&nbsp;</td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Sender Signature & Verified Link Fallback -->
        <tr>
          <td style="padding:18px 28px 24px;">
            <p style="margin:0 0 4px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:14px;color:#6e5544;">
              ${escapeEmailHtml(regardsLabel)}
            </p>
            ${
              showCustomSenderLine
                ? `<p style="margin:0 0 2px;font-family:'Kantumruy Pro','Segoe UI',Arial,sans-serif;font-size:15px;font-weight:700;color:${themeCfg.headerBg};">${escapeEmailHtml(sender.combined)}</p>`
                : ""
            }
            <p style="margin:0;font-family:'Cinzel',Georgia,'Times New Roman',serif;font-size:14px;font-weight:700;letter-spacing:0.6px;color:${themeCfg.headerBg};">
              ${escapeEmailHtml(language === "km" ? `${themeCfg.firmNameKm} (${themeCfg.firmSignoff})` : themeCfg.firmSignoff)}
            </p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`;

  const preheaderText = `${eyebrowText} — ${buttonLabel}`;
  const html = `<!DOCTYPE html>
<html lang="${language === "en" ? "en" : "km"}" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="x-apple-disable-message-reformatting">
  <title>${escapeEmailHtml(subject)}</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
</head>
<body style="margin:0;padding:0;background-color:#f6efe4;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">
    ${escapeEmailHtml(preheaderText)}
  </div>
  ${cardTableFragment}
</body>
</html>`;

  let matchedTextLink = false;
  const renderedTextIntro = introLines.map((line) => {
    const res = renderLineWithClickableLinkText(line, { envelopeUrl, linkLabel: inlineLinkLabel });
    if (res.matched) matchedTextLink = true;
    return res.text;
  });
  if (!matchedTextLink) {
    renderedTextIntro.push(`${inlineLinkLabel}: ${envelopeUrl}`);
  }

  const textParts = [
    ...salutation.lines,
    ...(salutation.roleLine ? [salutation.roleLine] : []),
    "",
    renderedTextIntro.join("\r\n\r\n"),
    "",
    ...closingLines,
    "",
    regardsLabel,
    ...(showCustomSenderLine ? [sender.combined] : []),
    themeCfg.firmSignoff,
  ];

  // Clean Gmail / Outlook Compose-native HTML (no button in image/inline-card modes; official brand colors)
  const gmailCardImageHtml = isInlineCard
    ? inlineGreetingCardInnerHtml
    : showImage
      ? `<p style="margin:16px 0 18px 0;"><a href="${escapeEmailHtml(envelopeUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;text-decoration:none;border:0;"><img src="${escapeEmailHtml(imageUrl)}" alt="${escapeEmailHtml(themeCfg.firmName)} — New Year 2027 Wishing Card" width="420" height="236" style="display:block;width:420px;max-width:100%;height:auto;border-radius:12px;border:2px solid ${themeCfg.brandColor};"></a></p>`
      : "";

  const gmailButtonHtml = showButton
    ? `<p style="margin:4px 0 18px 0;"><a href="${escapeEmailHtml(envelopeUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:${themeCfg.btnBg};color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:${ctaFontSize}px;font-weight:700;line-height:1.3;text-decoration:none;padding:12px 28px;border-radius:999px;border:2px solid ${themeCfg.btnBorder};">${escapeEmailHtml(buttonLabel)}</a></p>`
    : "";

  const cardAndButtonHtml = `<div>${gmailCardImageHtml}${gmailButtonHtml}</div>`;

  const gmailSalutationHtml = salutation.entries
    .map(
      (entry, idx) =>
        `<p style="margin:0 0 ${idx === salutation.entries.length - 1 ? 4 : 3}px 0;font-family:'Kantumruy Pro',Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#202124;">${escapeEmailHtml(entry.prefix)}<strong style="font-size:17px;font-weight:700;color:#202124;">${escapeEmailHtml(entry.name)}</strong>${escapeEmailHtml(entry.suffix)}</p>`
    )
    .join("");

  const gmailIntroHtml = introHtmlParts
    .map((p) =>
      p
        .replace(/font-size:15px/g, "font-size:14px")
        .replace(/color:#3d2922/g, "color:#202124")
    )
    .join("");

  const gmailClosingHtml = closingLines
    .map(
      (line) =>
        `<p style="margin:0 0 10px 0;font-family:'Kantumruy Pro',Arial,Helvetica,sans-serif;font-size:14px;line-height:1.65;color:#202124;">${escapeEmailHtml(line)}</p>`
    )
    .join("");

  const gmailSignoffText =
    language === "km" ? `${themeCfg.firmNameKm} (${themeCfg.firmSignoff})` : themeCfg.firmSignoff;

  const gmailClipboardHtml = `<div style="font-family:'Kantumruy Pro',Arial,Helvetica,sans-serif;font-size:14px;line-height:1.65;color:#202124;">${gmailSalutationHtml}${
    salutation.roleLine
      ? `<p style="margin:0 0 12px 0;font-family:'Kantumruy Pro',Arial,Helvetica,sans-serif;font-size:13px;color:#202124;">${escapeEmailHtml(salutation.roleLine)}</p>`
      : `<div style="height:6px;line-height:6px;font-size:6px;">&nbsp;</div>`
  }${gmailIntroHtml}${gmailCardImageHtml}${gmailButtonHtml}${gmailClosingHtml}<p style="margin:14px 0 3px 0;font-family:'Kantumruy Pro',Arial,Helvetica,sans-serif;font-size:14px;color:#202124;">${escapeEmailHtml(regardsLabel)}</p><p style="margin:0;font-family:'Kantumruy Pro',Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;color:${themeCfg.textStrong};">${escapeEmailHtml(gmailSignoffText)}</p></div>`;

  const gmailHtml = `<!DOCTYPE html>
<html lang="${language === "en" ? "en" : "km"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeEmailHtml(subject)}</title>
</head>
<body style="margin:0;padding:18px 20px;background-color:#ffffff;color:#202124;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  ${gmailClipboardHtml}
</body>
</html>`;

  return {
    subject,
    html,
    gmailHtml,
    clipboardHtml: gmailClipboardHtml,
    cardAndButtonHtml,
    text: textParts.join("\r\n"),
    envelopeUrl,
    imageUrl,
    buttonLabel,
    layout,
    language,
    theme: themeKey,
  };
}

function encodeUtf8ToBase64(text) {
  const bytes = new TextEncoder().encode(String(text ?? ""));
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function wrapBase64(b64, lineLen = 76) {
  const chunks = [];
  for (let i = 0; i < b64.length; i += lineLen) {
    chunks.push(b64.slice(i, i + lineLen));
  }
  return chunks.join("\r\n");
}

function encodeRfc2047Header(value) {
  const clean = cleanSingleLine(value, 240);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${encodeUtf8ToBase64(clean)}?=`;
}

/**
 * Generates an RFC-5322 compliant .eml draft file (`X-Unsent: 1`) with UTF-8 Base64
 * encoding so Khmer & English render crisply when opened in Outlook, Apple Mail, or Thunderbird.
 */
export function buildEmlFile({ to = "", from = "", subject = "", html = "", text = "" } = {}) {
  const boundary = `----=_AnnAssociates_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const cleanTo = cleanSingleLine(to, 254);
  const cleanFrom = cleanSingleLine(from, 254);
  const encodedSubject = encodeRfc2047Header(subject || "Happy New Year 2027");
  const dateHeader = new Date().toUTCString();

  const headers = [
    "X-Unsent: 1",
    `Date: ${dateHeader}`,
    ...(cleanFrom ? [`From: ${cleanFrom}`] : []),
    ...(cleanTo ? [`To: ${cleanTo}`] : []),
    `Subject: ${encodedSubject}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const textBody = wrapBase64(encodeUtf8ToBase64(text || ""));
  const htmlBody = wrapBase64(encodeUtf8ToBase64(html || ""));

  return [
    ...headers,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    textBody,
    "",
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: base64",
    "",
    htmlBody,
    "",
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

function normalizeComposeBody(body, maxRawChars = 1800) {
  return String(body ?? "").replace(/\r\n?/g, "\n").trim().slice(0, maxRawChars);
}

function fitComposeUrl(baseUrl, baseParams, rawBody, maxUrlLen = 7200) {
  let cleanBody = normalizeComposeBody(rawBody);
  const buildWith = (bodyText) => {
    const params = new URLSearchParams(baseParams);
    if (bodyText) params.set("body", bodyText);
    return `${baseUrl}${params.toString()}`;
  };
  let url = buildWith(cleanBody);
  while (cleanBody.length > 80 && url.length > maxUrlLen) {
    cleanBody = cleanBody.slice(0, Math.floor(cleanBody.length * 0.85)).trimEnd();
    url = buildWith(cleanBody);
  }
  return url;
}

/**
 * Builds a Gmail Web Compose URL pre-filled with To, Subject, and email content body.
 */
export function buildGmailComposeUrl({ to = "", subject = "", body = "" } = {}) {
  const params = new URLSearchParams();
  params.set("view", "cm");
  params.set("fs", "1");
  if (to) params.set("to", cleanSingleLine(to, 254));
  if (subject) params.set("su", cleanSingleLine(subject, 180));
  return fitComposeUrl("https://mail.google.com/mail/?", params, body);
}

/**
 * Builds an Outlook Web (Microsoft 365) Compose URL pre-filled with To, Subject, and email content body.
 */
export function buildOutlookWebComposeUrl({ to = "", subject = "", body = "" } = {}) {
  const params = new URLSearchParams();
  if (to) params.set("to", cleanSingleLine(to, 254));
  if (subject) params.set("subject", cleanSingleLine(subject, 180));
  return fitComposeUrl("https://outlook.office.com/mail/deeplink/compose?", params, body);
}

/**
 * Builds platform-native Gmail App deep links for iOS (`googlegmail://`), Android (`intent://`),
 * and desktop Gmail Web, supporting both `drafts` (after server-side Gmail Draft creation) and `compose`.
 */
export function buildMobileGmailAppUrl({ to = "", subject = "", body = "", mode = "compose", platform = "desktop" } = {}) {
  const cleanTo = cleanSingleLine(to, 254);
  const cleanSubject = cleanSingleLine(subject, 180);
  const cleanBody = normalizeComposeBody(body, 1400);

  if (platform === "ios") {
    if (mode === "drafts") {
      return "googlegmail:///";
    }
    const qs = [];
    if (cleanTo) qs.push(`to=${encodeURIComponent(cleanTo)}`);
    if (cleanSubject) qs.push(`subject=${encodeURIComponent(cleanSubject)}`);
    if (cleanBody) qs.push(`body=${encodeURIComponent(cleanBody)}`);
    return qs.length ? `googlegmail:///co?${qs.join("&")}` : "googlegmail:///co";
  }

  if (platform === "android") {
    if (mode === "drafts") {
      const fallback = encodeURIComponent("https://mail.google.com/mail/mu/mp/#tl/Drafts");
      return `intent://#Intent;scheme=googlegmail;package=com.google.android.gm;S.browser_fallback_url=${fallback};end`;
    }
    const qs = [];
    if (cleanTo) qs.push(`to=${encodeURIComponent(cleanTo)}`);
    if (cleanSubject) qs.push(`subject=${encodeURIComponent(cleanSubject)}`);
    if (cleanBody) qs.push(`body=${encodeURIComponent(cleanBody)}`);
    const query = qs.length ? `?${qs.join("&")}` : "";
    const fallback = encodeURIComponent("https://mail.google.com/mail/mu/mp/#co");
    return `intent://co${query}#Intent;scheme=googlegmail;package=com.google.android.gm;S.browser_fallback_url=${fallback};end`;
  }

  if (mode === "drafts") {
    return "https://mail.google.com/mail/u/0/#drafts";
  }
  return buildGmailComposeUrl({ to: cleanTo, subject: cleanSubject, body: cleanBody });
}

/**
 * Generates the ready-to-paste Google Apps Script source with the chosen secret pre-filled
 * so admins can connect Gmail once for all phones & laptops without editing any code.
 */
export function buildGoogleAppsScriptSource(secret = "") {
  const cleanSecret = cleanSingleLine(secret, 128).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return [
    `var WEBHOOK_SECRET = "${cleanSecret}";`,
    "",
    "function doGet() {",
    '  return jsonOut({ ok: true, service: "ann-associates-gmail-bridge" });',
    "}",
    "",
    "function doPost(e) {",
    "  try {",
    '    var raw = e && e.postData && e.postData.contents ? e.postData.contents : "{}";',
    "    var payload = JSON.parse(raw);",
    "    if (WEBHOOK_SECRET && String(payload.secret || \"\") !== WEBHOOK_SECRET) {",
    '      return jsonOut({ ok: false, error: "Unauthorized webhook secret." });',
    "    }",
    '    var to = String(payload.to || "").trim();',
    '    var subject = String(payload.subject || "Happy New Year 2027").trim();',
    '    var html = String(payload.html || "");',
    '    var text = String(payload.text || "");',
    '    var mode = payload.mode === "draft" ? "draft" : "send";',
    '    if (!to || to.indexOf("@") === -1) return jsonOut({ ok: false, error: "Missing recipient email." });',
    '    if (!html) return jsonOut({ ok: false, error: "Missing HTML body." });',
    "    var options = { htmlBody: html };",
    "    if (payload.fromName) options.name = String(payload.fromName).trim();",
    "    if (payload.replyTo) options.replyTo = String(payload.replyTo).trim();",
    '    if (mode === "draft") {',
    '      var draft = GmailApp.createDraft(to, subject, text || "Happy New Year 2027", options);',
    '      return jsonOut({ ok: true, mode: "draft", id: draft.getId(), draftId: draft.getId(), draftUrl: "https://mail.google.com/mail/u/0/#drafts" });',
    "    }",
    '    GmailApp.sendEmail(to, subject, text || "Happy New Year 2027", options);',
    '    return jsonOut({ ok: true, mode: "send", id: "gmail-" + Date.now() });',
    "  } catch (err) {",
    "    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });",
    "  }",
    "}",
    "",
    "function jsonOut(data) {",
    "  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);",
    "}",
  ].join("\n");
}
