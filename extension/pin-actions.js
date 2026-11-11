(function () {
  "use strict";
  if (window.__ripterestPinActions) return;
  window.__ripterestPinActions = true;
  const api = globalThis.browser || globalThis.chrome;
  const collector = window.__ripterestCollector;
  let button = null;
  let timer = null;
  let working = false;
  let route = location.pathname;

  async function download(event) {
    if (!event.isTrusted || working) return;
    event.preventDefault();
    event.stopPropagation();
    const image = collector.pinImage();
    if (!image) return;
    const target = button;
    working = true;
    target.disabled = true;
    target.textContent = "queuing…";
    try {
      const result = await api.runtime.sendMessage({ type: "downloads.pin", image, pageTitle: document.title });
      if (!result || result.error) throw new Error(result?.error || "download could not start");
      target.textContent = "queued";
      target.title = "saving to " + result.filename;
    } catch (error) {
      target.textContent = "try again";
      target.title = error.message || "download failed";
    } finally {
      working = false;
      target.disabled = false;
      update();
      setTimeout(() => { target.textContent = "download"; }, 4000);
    }
  }

  function update() {
    timer = null;
    if (route !== location.pathname) {
      route = location.pathname;
      if (button) button.remove();
      button = null;
    }
    if (!/^\/pin\/\d+(?:\/|$)/.test(location.pathname)) {
      if (button) button.remove();
      return;
    }
    const scope = document.querySelector('[data-test-id="pin-closeup"]') || document;
    const share = scope.querySelector('[data-test-id="closeup-share-button"], [data-test-id="share-button"], [data-test-id="send-pin-button"], button[aria-label="Share"], button[aria-label="Send"]')
      || scope.querySelector('[data-test-id="closeup-more-options"], [data-test-id="more-options-button"], button[aria-label="More options"], button[aria-label="More actions"]');
    if (!share) {
      if (button) button.remove();
      return;
    }
    let anchor = share.closest('button, [role="button"]') || share;
    for (let depth = 0; depth < 3; depth++) {
      const parent = anchor.parentElement;
      if (!parent || parent === scope || parent.querySelectorAll('button:not([data-ripterest-download]), [role="button"]').length > 1) break;
      anchor = parent;
    }
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.setAttribute("data-ripterest-download", "");
      button.setAttribute("aria-label", "download pin image");
      button.textContent = "download";
      button.title = "download this image with ripterest";
      button.addEventListener("click", download);
    }
    if (button.parentElement !== anchor.parentElement || anchor.nextElementSibling !== button) {
      anchor.insertAdjacentElement("afterend", button);
    }
    button.disabled = working || !collector.pinImage();
  }

  const observer = new MutationObserver(() => {
    if (timer !== null) return;
    timer = setTimeout(update, 200);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "srcset"] });
  window.addEventListener("popstate", update);
  document.addEventListener("load", event => {
    if (event.target.tagName === "IMG") update();
  }, true);
  update();
})();
