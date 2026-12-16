(() => {
  // Announce presence cleanly to /admin so the button switches to zero-copy-paste auto-fill mode
  document.documentElement.dataset.annMailHelper = "1";
  window.dispatchEvent(new CustomEvent("ann-mail-helper-ready"));

  window.addEventListener("message", async (event) => {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.type !== "ANN_ENVELOPE_QUEUE_EMAIL") return;

    const requestId = data.requestId || "";
    try {
      const resp = await chrome.runtime.sendMessage({
        type: "QUEUE_EMAIL",
        payload: data.payload || {},
      });
      window.postMessage(
        {
          type: "ANN_ENVELOPE_QUEUE_EMAIL_ACK",
          requestId,
          ok: Boolean(resp && resp.ok),
        },
        window.location.origin
      );
    } catch {
      window.postMessage(
        {
          type: "ANN_ENVELOPE_QUEUE_EMAIL_ACK",
          requestId,
          ok: false,
        },
        window.location.origin
      );
    }
  });
})();
