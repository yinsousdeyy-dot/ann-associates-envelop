/**
 * Pure ESM CSV/TSV parsing, Khmer/English auto-detection, position formula builder,
 * and CSV export helper shared between the Admin UI (/admin) and automated tests.
 */

const KHMER_SCRIPT_REGEX = /[\u1780-\u17FF]/;

export function containsKhmer(text) {
  return typeof text === "string" && KHMER_SCRIPT_REGEX.test(text);
}

export function cleanCell(raw, maxLen = 120) {
  if (raw === null || raw === undefined) return "";
  return String(raw)
    .normalize("NFC")
    .replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen)
    .trim();
}

/**
 * Formats Position + Company using Bong Philen's formula:
 *   position = position + " of " + companyName (for English)
 *   or customizable Khmer connector ("នៃ" / "of" / space) when Khmer text is detected.
 */
export function formatPositionWithCompany(
  positionRaw,
  companyRaw,
  { enConnector = "of", kmConnector = "នៃ" } = {}
) {
  const position = cleanCell(positionRaw, 100);
  const company = cleanCell(companyRaw, 120);

  if (!position && !company) return "";
  if (!company) return position.slice(0, 100);
  if (!position) return company.slice(0, 100);

  const lowerPos = position.toLowerCase();
  const lowerComp = company.toLowerCase();
  if (lowerPos.includes(lowerComp)) {
    return position.slice(0, 100);
  }

  const isKhmer = containsKhmer(position) || containsKhmer(company);
  const connector = isKhmer ? kmConnector : enConnector;
  const cleanConn = typeof connector === "string" ? connector.trim() : "";

  if (!cleanConn) {
    return `${position} ${company}`.slice(0, 100).trim();
  }

  // Avoid duplicating trailing connector (e.g., "CEO of" + "ABC" -> "CEO of ABC")
  const escapedConn = cleanConn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const trailingConnRegex = new RegExp(`(?:^|\\s)${escapedConn}$`, "i");
  if (trailingConnRegex.test(position)) {
    return `${position} ${company}`.slice(0, 100).trim();
  }

  return `${position} ${cleanConn} ${company}`.slice(0, 100).trim();
}

/**
 * Splits a single name string into { km, en } based on script detection:
 * Khmer script -> km; English/Latin -> en.
 */
export function splitByLanguage(value, maxLen = 64) {
  const clean = cleanCell(value, maxLen);
  if (!clean) return { km: "", en: "" };
  if (containsKhmer(clean)) {
    return { km: clean, en: "" };
  }
  return { km: "", en: clean };
}

/**
 * Detects whether text is primarily Tab-separated (pasted from Excel/Google Sheets)
 * or Comma-separated (.csv file).
 */
export function detectDelimiter(text) {
  const sampleLines = String(text || "")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 5);

  if (sampleLines.length === 0) return ",";

  let tabCount = 0;
  let commaCount = 0;
  let semicolonCount = 0;
  for (const line of sampleLines) {
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (!inQuotes) {
        if (ch === "\t") tabCount++;
        else if (ch === ",") commaCount++;
        else if (ch === ";") semicolonCount++;
      }
    }
  }

  if (tabCount > 0 && tabCount >= commaCount) return "\t";
  if (semicolonCount > commaCount && commaCount === 0) return ";";
  return ",";
}

/**
 * RFC-4180 compliant CSV / TSV parser supporting UTF-8 BOM, quoted commas/newlines,
 * and escaped double-quotes ("").
 * Returns { headers: string[], rows: string[][], delimiter: string }.
 */
export function parseDelimitedText(rawText, explicitDelimiter = null) {
  const text = String(rawText ?? "").replace(/^\uFEFF/, "");
  if (!text.trim()) {
    return { headers: [], rows: [], delimiter: "," };
  }

  const delimiter = explicitDelimiter || detectDelimiter(text);
  const records = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      records.push(row);
      row = [];
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      records.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push(row);
  }

  const nonEmpty = records.filter((r) => r.some((cell) => String(cell).trim() !== ""));
  if (nonEmpty.length === 0) {
    return { headers: [], rows: [], delimiter };
  }

  const headers = nonEmpty[0].map((h, idx) => cleanCell(h, 64) || `Column ${idx + 1}`);
  const rows = nonEmpty.slice(1).map((r) => {
    const normalized = new Array(headers.length).fill("");
    for (let c = 0; c < headers.length; c++) {
      normalized[c] = r[c] !== undefined ? String(r[c]).trim() : "";
    }
    return normalized;
  });

  return { headers, rows, delimiter };
}

/**
 * Automatically maps spreadsheet header names (English or Khmer) to envelope fields.
 */
export function autoDetectColumns(headers) {
  const mapping = {
    nameAuto: -1,
    nameKm: -1,
    nameEn: -1,
    honorific: -1,
    position: -1,
    company: -1,
    email: -1,
    theme: -1,
    tone: -1,
  };

  if (!Array.isArray(headers)) return mapping;

  headers.forEach((rawHeader, idx) => {
    const h = String(rawHeader || "").trim().toLowerCase();
    if (!h) return;

    // Separate Khmer Name / English Name
    if (
      mapping.nameKm === -1 &&
      ((h.includes("name") && (h.includes("km") || h.includes("khmer"))) ||
        h.includes("ឈ្មោះខ្មែរ") ||
        (h.includes("ឈ្មោះ") && h.includes("ខ្មែរ")))
    ) {
      mapping.nameKm = idx;
      return;
    }

    if (
      mapping.nameEn === -1 &&
      ((h.includes("name") && (h.includes("en") || h.includes("english"))) ||
        h.includes("ឈ្មោះអង់គ្លេស") ||
        (h.includes("ឈ្មោះ") && h.includes("អង់គ្លេស")))
    ) {
      mapping.nameEn = idx;
      return;
    }

    // Honorific / Salutation (Mr., Ms., H.E., លោក, លោកស្រី)
    if (
      mapping.honorific === -1 &&
      (h === "title" ||
        h.includes("salutation") ||
        h.includes("honorific") ||
        h.includes("prefix") ||
        h.includes("គោរមងារ") ||
        h === "ងារ")
    ) {
      mapping.honorific = idx;
      return;
    }

    // Company / Organization (check before generic "name" so "Company Name" maps to company!)
    if (
      mapping.company === -1 &&
      (h.includes("company") ||
        h.includes("organization") ||
        h.includes("organisation") ||
        h.includes("institution") ||
        h.includes("firm") ||
        h.includes("bank") ||
        h.includes("ministry") ||
        h.includes("ក្រុមហ៊ុន") ||
        h.includes("ស្ថាប័ន") ||
        h.includes("អង្គភាព"))
    ) {
      mapping.company = idx;
      return;
    }

    // Position / Role / Job Title
    if (
      mapping.position === -1 &&
      (h.includes("position") ||
        h.includes("role") ||
        h.includes("job") ||
        h.includes("designation") ||
        h.includes("តួនាទី") ||
        h.includes("តំណែង"))
    ) {
      mapping.position = idx;
      return;
    }

    // Email address column
    if (
      mapping.email === -1 &&
      (h.includes("email") ||
        h.includes("e-mail") ||
        h === "mail" ||
        h.includes("អ៊ីមែល") ||
        h.includes("សារអេឡិចត្រូនិក"))
    ) {
      mapping.email = idx;
      return;
    }

    // Theme / Envelope Color / Entity
    if (
      mapping.theme === -1 &&
      (h.includes("theme") ||
        h.includes("color") ||
        h.includes("colour") ||
        h.includes("envelope") ||
        h.includes("entity") ||
        h.includes("ពណ៌"))
    ) {
      mapping.theme = idx;
      return;
    }

    // Greeting Tone / Style
    if (
      mapping.tone === -1 &&
      (h.includes("tone") ||
        h.includes("style") ||
        h.includes("relation") ||
        h.includes("ទម្រង់"))
    ) {
      mapping.tone = idx;
      return;
    }

    // Primary / Auto-language Receiver Name
    if (
      mapping.nameAuto === -1 &&
      (h.includes("name") ||
        h.includes("client") ||
        h.includes("guest") ||
        h.includes("receiver") ||
        h.includes("recipient") ||
        h.includes("ឈ្មោះ"))
    ) {
      mapping.nameAuto = idx;
    }
  });

  // Fallback: if no explicit name column was matched, pick the first non-index column
  if (mapping.nameAuto === -1 && mapping.nameKm === -1 && mapping.nameEn === -1 && headers.length > 0) {
    const firstNonNo = headers.findIndex((h) => !/^(#|no\.?|ល\.?រ\.?|id)$/i.test(String(h).trim()));
    if (firstNonNo >= 0) {
      mapping.nameAuto = firstNonNo;
    }
  }

  return mapping;
}

export function normalizeThemeValue(raw, fallback = "coltd") {
  const token = String(raw || "").toLowerCase().replace(/[^a-z]/g, "");
  if (token.includes("law") || token === "green" || token === "emerald") return "lawfirm";
  if (token.includes("acad") || token === "red" || token === "burgundy") return "academy";
  if (token.includes("coltd") || token === "co" || token === "ltd" || token === "orange" || token === "carrot") {
    return "coltd";
  }
  return fallback;
}

export function normalizeToneValue(raw, fallback = "collaborator") {
  const token = String(raw || "").toLowerCase().replace(/[^a-z]/g, "");
  if (token.includes("belov") || token.includes("fam") || token.includes("love") || token.includes("friend")) {
    return "beloved";
  }
  if (token.includes("collab") || token.includes("partner") || token.includes("client") || token.includes("work")) {
    return "collaborator";
  }
  return fallback;
}

/**
 * Converts a parsed CSV row into a ready-to-generate envelope draft object.
 */
export function buildEnvelopeDraftFromRow(row, mapping, options = {}) {
  const {
    defaultTheme = "coltd",
    defaultTone = "collaborator",
    showCorp = true,
    enConnector = "of",
    kmConnector = "នៃ",
  } = options;

  const getVal = (idx) => (idx >= 0 && idx < row.length ? cleanCell(row[idx], 120) : "");

  const honorific = getVal(mapping.honorific);
  let km = "";
  let en = "";

  const explicitKm = getVal(mapping.nameKm);
  const explicitEn = getVal(mapping.nameEn);
  const autoName = getVal(mapping.nameAuto);

  if (explicitKm || explicitEn) {
    km = cleanCell(explicitKm, 64);
    en = cleanCell(explicitEn, 64);
    if (honorific) {
      if (containsKhmer(honorific) && km && !km.startsWith(honorific)) {
        km = cleanCell(`${honorific} ${km}`, 64);
      } else if (!containsKhmer(honorific) && en && !en.toLowerCase().startsWith(honorific.toLowerCase())) {
        en = cleanCell(`${honorific} ${en}`, 64);
      }
    }
  } else if (autoName) {
    const fullName =
      honorific && !autoName.toLowerCase().startsWith(honorific.toLowerCase())
        ? `${honorific} ${autoName}`
        : autoName;
    const split = splitByLanguage(fullName, 64);
    km = split.km;
    en = split.en;
  }

  const rawPosition = getVal(mapping.position);
  const companyName = cleanCell(getVal(mapping.company), 120);
  const email = cleanCell(getVal(mapping.email), 254).toLowerCase();
  const formattedPosition = formatPositionWithCompany(rawPosition, companyName, {
    enConnector,
    kmConnector,
  });

  let roleKm = "";
  let roleEn = "";
  if (formattedPosition) {
    if (containsKhmer(formattedPosition)) {
      roleKm = formattedPosition;
    } else {
      roleEn = formattedPosition;
    }
  }

  const theme = mapping.theme >= 0 ? normalizeThemeValue(getVal(mapping.theme), defaultTheme) : defaultTheme;
  const tone = mapping.tone >= 0 ? normalizeToneValue(getVal(mapping.tone), defaultTone) : defaultTone;

  return {
    pageType: "founder",
    isGeneral: false,
    km,
    en,
    roleKm,
    roleEn,
    companyName,
    email,
    theme,
    tone,
    showCorp: Boolean(showCorp),
  };
}

/**
 * Escapes a CSV cell safely (RFC-4180 + spreadsheet formula-injection guard).
 */
export function escapeCsvCell(value) {
  let str = String(value ?? "");
  // Prevent CSV formula injection in Excel/Sheets unless it's a normal http(s) URL
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exports saved envelopes table to a UTF-8 BOM CSV string ready for Excel/Google Sheets.
 */
export function generateEnvelopesCsvExport(envelopes, origin = "") {
  const headers = [
    "No",
    "Type",
    "Name (Khmer)",
    "Name (English)",
    "Position (Khmer)",
    "Position (English)",
    "Company",
    "Email",
    "Email Status",
    "Envelope Color",
    "Greeting Style",
    "Generated Link",
    "Opened Count",
    "Created At",
  ];

  const lines = [headers.map(escapeCsvCell).join(",")];
  envelopes.forEach((env, idx) => {
    const fullUrl = env.shortUrl || (origin && env.shortPath ? `${origin}${env.shortPath}` : env.shortPath || "");
    const emailStatus =
      Number(env.emailSendCount ?? 0) > 0
        ? `Sent (${Number(env.emailSendCount)})`
        : env.emailLastStatus === "failed"
          ? "Failed"
          : "";
    const row = [
      idx + 1,
      env.isGeneral ? "General (ទូទៅ)" : "Personalized",
      env.km || "",
      env.en || "",
      env.roleKm || "",
      env.roleEn || "",
      env.companyName || "",
      env.email || "",
      emailStatus,
      env.theme || "coltd",
      env.tone || "collaborator",
      fullUrl,
      Number(env.openCount ?? 0),
      env.createdAtLocal || env.createdAt || "",
    ];
    lines.push(row.map(escapeCsvCell).join(","));
  });

  return "\uFEFF" + lines.join("\r\n");
}
