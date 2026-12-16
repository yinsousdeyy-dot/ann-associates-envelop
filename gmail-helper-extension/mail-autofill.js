(() => {
  const host = window.location.hostname.toLowerCase();
  const hostDest = host.includes("google.com") ? "gmail" : "outlook";

  const GMAIL_EDITORS = [
    'div[role="textbox"][contenteditable="true"][g_editable="true"]',
    'div.Am.Al.editable[contenteditable="true"]',
    'div[role="textbox"][contenteditable="true"][aria-multiline="true"]',
    'div[contenteditable="true"][aria-label*="Message Body" i]',
  ];

  const OUTLOOK_EDITORS = [
    'div[role="textbox"][contenteditable="true"][aria-label*="Message body" i]',
    'div[role="textbox"][contenteditable="true"][aria-multiline="true"]',
    'div[contenteditable="true"][aria-label*="body" i]',
  ];

  function isVisibleElement(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 80 && rect.height > 20;
  }

  function findComposeEditor() {
    const selectors = hostDest === "gmail" ? GMAIL_EDITORS : OUTLOOK_EDITORS;
    for (const sel of selectors) {
      const candidates = document.querySelectorAll(sel);
      for (const el of candidates) {
        if (isVisibleElement(el)) return el;
      }
    }
    return null;
  }

  function waitForComposeEditor(timeoutMs = 15000) {
    return new Promise((resolve) => {
      const immediate = findComposeEditor();
      if (immediate) {
        resolve(immediate);
        return;
      }

      let done = false;
      const finish = (el) => {
        if (done) return;
        done = true;
        observer.disconnect();
        clearTimeout(timer);
        resolve(el);
      };

      const observer = new MutationObserver(() => {
        const found = findComposeEditor();
        if (found) finish(found);
      });

      observer.observe(document.documentElement || document.body, {
        childList: true,
        subtree: true,
      });

      const timer = setTimeout(() => finish(null), timeoutMs);
    });
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function showReadyToast(message) {
    const existing = document.getElementById("ann-mail-helper-toast-host");
    if (existing) existing.remove();

    const hostEl = document.createElement("div");
    hostEl.id = "ann-mail-helper-toast-host";
    hostEl.style.cssText =
      "position:fixed;right:20px;bottom:20px;z-index:2147483647;pointer-events:none;";

    const shadow = hostEl.attachShadow({ mode: "open" });
    const box = document.createElement("div");
    box.setAttribute("role", "status");
    box.style.cssText =
      "background:#155d27;color:#ecfff0;border:1px solid #80ed99;border-radius:10px;padding:12px 16px;font-family:system-ui,-apple-system,Segoe UI,Arial,sans-serif;font-size:13px;font-weight:600;box-shadow:0 10px 28px rgba(0,0,0,0.28);transition:opacity 0.35s ease;";
    box.textContent = message;
    shadow.appendChild(box);
    document.body.appendChild(hostEl);

    setTimeout(() => {
      box.style.opacity = "0";
      setTimeout(() => hostEl.remove(), 400);
    }, 3600);
  }

  function placeCaretAtStart(editor) {
    editor.focus();
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  async function insertHtmlIntoEditor(editor, html, text) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    placeCaretAtStart(editor);

    const expectImg = /<img\b/i.test(html);
    const initialLen = (editor.textContent || "").trim().length;
    const isInserted = () =>
      expectImg
        ? Boolean(editor.querySelector("img"))
        : (editor.textContent || "").trim().length > initialLen + 15;

    // 1. Primary path: insertHTML keeps Gmail/Outlook Closure draft state synced cleanly
    let inserted = false;
    try {
      inserted = document.execCommand("insertHTML", false, html);
    } catch {
      inserted = false;
    }

    // 2. Fallback: synthetic paste event if execCommand did not insert the content
    if (!inserted || !isInserted()) {
      try {
        placeCaretAtStart(editor);
        const dt = new DataTransfer();
        dt.setData("text/html", html);
        dt.setData("text/plain", text || "");
        const pasteEv = new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData: dt,
        });
        editor.dispatchEvent(pasteEv);
      } catch {
        // Proceed to DOM fragment fallback below
      }
    }

    // 3. Final fallback: Range contextual fragment insertion
    if (!isInserted()) {
      placeCaretAtStart(editor);
      const range = document.createRange();
      range.setStart(editor, 0);
      range.collapse(true);
      const fragment = range.createContextualFragment(html);
      range.insertNode(fragment);
    }

    // Trigger input/change events so Gmail & Outlook immediately register & save the draft
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
    editor.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function runAutoFill() {
    try {
      const peek = await chrome.runtime.sendMessage({ type: "PEEK_EMAIL", dest: hostDest });
      if (!peek || !peek.hasPending) return;

      const editor = await waitForComposeEditor(25000);
      if (!editor) return;

      // Allow Gmail/Outlook ~250ms to finish initializing compose editor & any default signature
      await sleep(250);

      const consumed = await chrome.runtime.sendMessage({ type: "CONSUME_EMAIL", dest: hostDest });
      if (!consumed || !consumed.ok || !consumed.payload || !consumed.payload.html) return;

      await insertHtmlIntoEditor(editor, consumed.payload.html, consumed.payload.text);
      showReadyToast("✓ Wishing card email is ready — click Send!");
    } catch {
      // Ignore if extension context reloads during navigation
    }
  }

  runAutoFill();
})();
