const STORAGE_KEY = "ann_pending_email";
const PENDING_TTL_MS = 120_000;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "QUEUE_EMAIL") {
    (async () => {
      try {
        const p = message.payload || {};
        const record = {
          to: String(p.to || "").trim(),
          subject: String(p.subject || "").trim(),
          html: String(p.html || ""),
          text: String(p.text || ""),
          dest: p.dest === "outlook" ? "outlook" : "gmail",
          createdAt: Date.now(),
        };
        await chrome.storage.local.set({ [STORAGE_KEY]: record });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : "Storage error" });
      }
    })();
    return true;
  }

  if (message.type === "PEEK_EMAIL") {
    (async () => {
      try {
        const stored = await chrome.storage.local.get(STORAGE_KEY);
        const item = stored[STORAGE_KEY];
        if (!item || !item.html || Date.now() - Number(item.createdAt || 0) > PENDING_TTL_MS) {
          if (item) await chrome.storage.local.remove(STORAGE_KEY);
          sendResponse({ ok: false, hasPending: false });
          return;
        }
        const wantDest = message.dest === "outlook" ? "outlook" : "gmail";
        if (item.dest && item.dest !== wantDest) {
          sendResponse({ ok: false, hasPending: false });
          return;
        }
        sendResponse({ ok: true, hasPending: true, to: item.to, subject: item.subject });
      } catch {
        sendResponse({ ok: false, hasPending: false });
      }
    })();
    return true;
  }

  if (message.type === "CONSUME_EMAIL") {
    (async () => {
      try {
        const stored = await chrome.storage.local.get(STORAGE_KEY);
        const item = stored[STORAGE_KEY];
        if (!item || !item.html || Date.now() - Number(item.createdAt || 0) > PENDING_TTL_MS) {
          if (item) await chrome.storage.local.remove(STORAGE_KEY);
          sendResponse({ ok: false, payload: null });
          return;
        }
        const wantDest = message.dest === "outlook" ? "outlook" : "gmail";
        if (item.dest && item.dest !== wantDest) {
          sendResponse({ ok: false, payload: null });
          return;
        }
        await chrome.storage.local.remove(STORAGE_KEY);
        sendResponse({ ok: true, payload: item });
      } catch {
        sendResponse({ ok: false, payload: null });
      }
    })();
    return true;
  }
});
