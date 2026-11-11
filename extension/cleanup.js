(function () {
  "use strict";
  if (window.__ripterestCleanup) return;
  window.__ripterestCleanup = true;

  const api = globalThis.browser || globalThis.chrome;
  const hidden = new Map();
  const unlocked = new Map();
  const videos = new Map();
  let enabled = true;
  let timer;
  const selectors = [
    '[data-test-id="fullPageSignupModal"]',
    '[data-test-id="giftWrap"]',
    '[data-test-id="unauthBanner"]',
    '[data-test-id="signup-modal"]',
    '[data-test-id="login-modal"]',
    '[data-test-id="unauth-modal"]',
    '[data-test-id="signup-wall"]',
    '[data-test-id="unauth-banner"]',
    '[data-test-id="bottom-signup-banner"]',
    '[data-test-id="app-upsell"]',
    '[data-test-id="install-app-prompt"]',
    '[data-test-id="promoted-pin"]',
    '[data-test-id="shopping-module"]',
    '[data-test-id="shopping-recommendations"]',
    '[data-test-id="related-products"]',
    '[data-test-id="floating-buttons"]',
    '[data-test-id="notifications-button"]',
    '[data-test-id="messages-button"]',
    '[data-test-id="help-button"]'
  ];

  function excludedPage() {
    return /^\/(login|signup|password|settings)(\/|$)/i.test(location.pathname);
  }

  function pauseVideo(video) {
    if (!enabled || excludedPage()) return;
    if (!videos.has(video)) videos.set(video, {
      autoplay: video.getAttribute("autoplay"),
      preload: video.getAttribute("preload")
    });
    if (!video.paused) video.pause();
    if (video.hasAttribute("autoplay")) video.removeAttribute("autoplay");
    if (video.getAttribute("preload") !== "none") video.setAttribute("preload", "none");
  }

  function hide(element) {
    if (!hidden.has(element)) hidden.set(element, {
      value: element.style.getPropertyValue("display"),
      priority: element.style.getPropertyPriority("display")
    });
    if (element.style.getPropertyValue("display") !== "none") {
      element.style.setProperty("display", "none", "important");
    }
  }

  function clean() {
    if (!enabled || !document.documentElement) return;
    // leave intentional login pages and unrelated dialogs usable.
    if (excludedPage()) {
      restore();
      return;
    }
    document.documentElement.setAttribute("data-ripterest-minimal", "");
    let blocked = false;
    for (const element of document.querySelectorAll(selectors.join(","))) {
      hide(element);
      if (/modal|wall|giftWrap/i.test(element.getAttribute("data-test-id") || "")) blocked = true;
    }
    for (const dialog of document.querySelectorAll('[role="dialog"], [aria-modal="true"]')) {
      const auth = dialog.querySelector('input[type="password"], a[href^="/login"], a[href^="/signup"], [data-test-id="signup"], [data-test-id="registerForm"]');
      const app = dialog.querySelector('a[href*="apps.apple.com"], a[href*="play.google.com/store"]');
      if (auth || app) {
        hide(dialog);
        blocked = true;
      }
    }
    if (blocked) {
      for (const element of [document.documentElement, document.body]) {
        if (!element) continue;
        if (!["hidden", "clip"].includes(getComputedStyle(element).overflow)) continue;
        if (!unlocked.has(element)) unlocked.set(element, {
          value: element.style.getPropertyValue("overflow"),
          priority: element.style.getPropertyPriority("overflow")
        });
        element.style.setProperty("overflow", "auto", "important");
      }
    }
    for (const element of hidden.keys()) if (!element.isConnected) hidden.delete(element);
    for (const video of document.querySelectorAll("video")) pauseVideo(video);
    for (const video of videos.keys()) if (!video.isConnected) videos.delete(video);
  }

  function restore() {
    if (document.documentElement) document.documentElement.removeAttribute("data-ripterest-minimal");
    for (const [element, style] of hidden) {
      if (style.value) element.style.setProperty("display", style.value, style.priority);
      else element.style.removeProperty("display");
    }
    for (const [element, style] of unlocked) {
      if (style.value) element.style.setProperty("overflow", style.value, style.priority);
      else element.style.removeProperty("overflow");
    }
    hidden.clear();
    unlocked.clear();
    for (const [video, attributes] of videos) {
      for (const [name, value] of Object.entries(attributes)) {
        if (value === null) video.removeAttribute(name);
        else video.setAttribute(name, value);
      }
    }
    videos.clear();
  }

  function setEnabled(value) {
    enabled = value !== false;
    if (enabled) {
      observer.observe(document.documentElement || document, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "role", "aria-modal", "autoplay", "preload"] });
      clean();
    } else {
      observer.disconnect();
      clearTimeout(timer);
      timer = null;
      restore();
    }
  }

  const observer = new MutationObserver(() => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      clean();
    }, 250);
  });
  document.addEventListener("play", event => {
    if (event.target.tagName === "VIDEO") pauseVideo(event.target);
  }, true);
  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== "cleanup.set") return;
    setEnabled(message.enabled);
    sendResponse({ enabled });
  });
  api.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.cleanupEnabled) setEnabled(changes.cleanupEnabled.newValue);
  });
  api.storage.local.get("cleanupEnabled").then(settings => setEnabled(settings.cleanupEnabled)).catch(() => setEnabled(true));
})();
