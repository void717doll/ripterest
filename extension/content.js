(function () {
  "use strict";

  function imageSource(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || !/(^|\.)pinimg\.com$/i.test(url.hostname) || url.username || url.password || url.port) return null;
      const match = url.pathname.match(/^\/(originals|\d+x(?:\d+)?(?:_[a-z]+)?)\/(.+\.(?:jpe?g|png|webp|gif|avif))$/i);
      if (!match) return null;
      const original = new URL(url.href);
      original.pathname = "/originals/" + match[2];
      original.search = "";
      original.hash = "";
      return { key: match[2], url: original.href, source: url.href };
    } catch {
      return null;
    }
  }

  function largestSource(img) {
    const candidates = [];
    for (const entry of (img.srcset || "").split(",")) {
      const parts = entry.trim().split(/\s+/);
      const image = imageSource(parts[0]);
      if (image) candidates.push({ image, size: parseFloat(parts[1]) || 0 });
    }
    candidates.sort((a, b) => b.size - a.size);
    if (candidates.length) return candidates[0].image;
    return imageSource(img.currentSrc) || imageSource(img.src);
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { imageSource, largestSource };
  }
  if (typeof window === "undefined" || !globalThis.chrome && !globalThis.browser) return;
  if (window.__ripterestCollector) return;
  window.__ripterestCollector = true;

  const api = globalThis.browser || globalThis.chrome;
  const images = new Map();
  let route = location.pathname + location.search;
  let running = false;
  let reason = "ready";
  let steps = 0;
  let limit = 200;
  let unchanged = 0;
  let timer = null;
  let scanTimer = null;
  let startPosition = null;

  const observer = new MutationObserver(() => {
    if (scanTimer !== null) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      if (running) scan();
    }, 200);
  });

  function finish(message, restore = true) {
    running = false;
    reason = message;
    clearTimeout(timer);
    clearTimeout(scanTimer);
    timer = null;
    scanTimer = null;
    observer.disconnect();
    if (restore && startPosition) window.scrollTo(startPosition.x, startPosition.y);
    startPosition = null;
  }

  function checkRoute() {
    const current = location.pathname + location.search;
    if (route === current) return;
    finish("page changed", false);
    route = current;
    images.clear();
    steps = 0;
  }

  function scan() {
    checkRoute();
    for (const img of document.querySelectorAll("img")) {
      if (img.closest('[data-test-id*="avatar" i], [data-test-id*="profile-image" i]')) continue;
      const source = largestSource(img);
      if (!source) continue;
      if (/\/\d+x\d+_RS\//i.test(source.source)) continue;
      const width = img.naturalWidth || img.width || 0;
      const height = img.naturalHeight || img.height || 0;
      if (!width || !height || width < 100 || height < 80) continue;
      const anchor = img.closest('a[href*="/pin/"]');
      const previous = images.get(source.key);
      if (previous && previous.width >= width && previous.height >= height) continue;
      images.set(source.key, {
        url: source.url,
        fallbackUrl: source.source,
        thumbnail: img.currentSrc || source.source,
        pinUrl: anchor ? anchor.href : "",
        title: img.alt || "",
        width,
        height
      });
    }
  }

  function status() {
    checkRoute();
    return { images: Array.from(images.values()), running, reason, steps, page: pageInfo() };
  }

  function pageInfo() {
    return { url: location.href, title: document.title || "" };
  }

  function pinImage() {
    const selectors = [
      'img[data-test-id="pin-closeup-image"], [data-test-id="pin-closeup-image"] img',
      'img[data-test-id="closeup-image-main"], [data-test-id="closeup-image-main"] img',
      'img[data-test-id="closeup-image"], [data-test-id="closeup-image"] img'
    ];
    for (const selector of selectors) {
      for (const img of document.querySelectorAll(selector)) {
        const source = largestSource(img);
        if (!source || !(img.naturalWidth || img.width)) continue;
        return {
          url: source.url, fallbackUrl: source.source, thumbnail: img.currentSrc || source.source,
          title: img.alt || document.title || "pin", pinUrl: location.href,
          width: img.naturalWidth || img.width, height: img.naturalHeight || img.height
        };
      }
    }
    return null;
  }

  function scrollStep() {
    if (!running) return;
    scan();
    if (!running) return;
    if (steps >= limit) {
      finish("scroll limit reached");
      return;
    }
    const previousY = window.scrollY;
    const previousCount = images.size;
    window.scrollBy(0, Math.max(400, Math.round(window.innerHeight * 0.85)));
    steps += 1;
    timer = setTimeout(() => {
      if (!running) return;
      scan();
      if (!running) return;
      const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 10;
      if (images.size === previousCount && (window.scrollY === previousY || atBottom)) unchanged += 1;
      else unchanged = 0;
      if (unchanged >= 6) {
        finish("end of page reached");
        return;
      }
      scrollStep();
    }, 1000);
  }

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !["collector.scan", "collector.start", "collector.stop", "collector.status"].includes(message.type)) return;
    if (message.type === "collector.scan") scan();
    if (message.type === "collector.start") {
      scan();
      if (!running) {
        running = true;
        reason = "collecting";
        steps = 0;
        unchanged = 0;
        const requested = Number(message.maxSteps);
        limit = Number.isFinite(requested) && requested > 0 ? Math.min(200, Math.floor(requested)) : 200;
        startPosition = { x: window.scrollX, y: window.scrollY };
        observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "srcset"] });
        timer = setTimeout(scrollStep, 300);
      }
    }
    if (message.type === "collector.stop") {
      scan();
      finish("stopped");
    }
    sendResponse(status());
    return false;
  });
  window.__ripterestCollector = { pageInfo, pinImage };
})();
