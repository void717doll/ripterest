(function () {
  "use strict";

  const api = globalThis.browser || globalThis.chrome;
  const elements = {};
  for (const id of ["folder-mode", "folder-name", "folder-preview", "scan", "collect", "collection-status", "count", "select-all", "select-none", "empty", "images", "notice", "download", "cancel-download", "download-status"]) {
    elements[id] = document.getElementById(id);
  }

  const pinterestDomains = new Set([
    "com", "at", "be", "ca", "ch", "cl", "co.kr", "co.uk", "com.au", "com.br", "com.mx",
    "de", "dk", "es", "fr", "ie", "info", "it", "jp", "nl", "nz", "ph", "pt", "ru", "se"
  ]);
  let tabId = null;
  let ready = false;
  let collectorRunning = false;
  let downloadRunning = false;
  let downloadStatusReady = false;
  let busy = false;
  let polling = false;
  let images = [];
  let page = {};
  let folder = "";
  const savedDownloads = new Set();
  let selectNewImages = true;
  const selected = new Set();
  const previews = new Map();

  function isPinterest(value) {
    try {
      const url = new URL(value);
      const match = url.hostname.match(/^(?:[a-z0-9-]+\.)?pinterest\.(.+)$/i);
      return url.protocol === "https:" && match && pinterestDomains.has(match[1].toLowerCase());
    } catch {
      return false;
    }
  }

  function imageUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && /(^|\.)pinimg\.com$/i.test(url.hostname) ? url.href : null;
    } catch {
      return null;
    }
  }

  function notice(message = "") {
    elements.notice.textContent = message;
    elements.notice.hidden = !message;
  }

  function updateControls() {
    elements.scan.disabled = !ready || busy || collectorRunning;
    elements.collect.disabled = !ready || busy;
    elements.collect.textContent = collectorRunning ? "stop scrolling" : "load more images";
    elements["select-all"].disabled = !images.length;
    elements["select-none"].disabled = !images.length;
    const downloaded = folder && selected.size > 0 && Array.from(selected).every(url => savedDownloads.has(folder + "\n" + url));
    elements.download.disabled = !downloadStatusReady || !selected.size || downloadRunning || busy || downloaded;
    elements.download.textContent = downloaded ? "downloaded selected" : selected.size ? `download ${selected.size} selected` : "download selected";
    elements["cancel-download"].hidden = !downloadRunning;
    elements.count.textContent = `${images.length} images · ${selected.size} selected`;
    elements.empty.hidden = images.length > 0;
  }

  function renderCollection(result) {
    if (!result || !Array.isArray(result.images)) throw new Error("the page did not return an image list.");
    collectorRunning = result.running === true;
    if (result.page && (page.url !== result.page.url || page.title !== result.page.title)) {
      page = result.page;
      refreshFolder().catch(error => notice(error.message));
    }
    const nextImages = result.images.filter(image => imageUrl(image.url));
    const urls = new Set(nextImages.map(image => image.url));
    for (const [url, preview] of previews) {
      if (!urls.has(url)) {
        preview.remove();
        previews.delete(url);
        selected.delete(url);
      }
    }
    const fragment = document.createDocumentFragment();
    for (const image of nextImages) {
      if (previews.has(image.url)) continue;
      if (selectNewImages) selected.add(image.url);
      const label = document.createElement("label");
      label.className = "image";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = selected.has(image.url);
      checkbox.setAttribute("aria-label", `select image ${previews.size + 1}`);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selected.add(image.url);
        else selected.delete(image.url);
        updateControls();
      });
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.src = imageUrl(image.thumbnail) || imageUrl(image.fallbackUrl) || image.url;
      img.addEventListener("error", () => {
        img.hidden = true;
        const text = document.createElement("span");
        text.className = "unavailable";
        text.textContent = "preview unavailable";
        label.append(text);
      }, { once: true });
      label.append(img, checkbox);
      label.title = `${image.width || "?"} × ${image.height || "?"}`;
      previews.set(image.url, label);
      fragment.append(label);
    }
    elements.images.append(fragment);
    images = nextImages;
    elements["collection-status"].textContent = collectorRunning
      ? `collecting images · ${result.steps || 0} scroll steps`
      : (result.reason === "ready" ? "scan loaded images or scroll to collect more." : result.reason || "page scanned.");
    if (!images.length) elements.empty.textContent = "no images found yet. let the page load, then scan again.";
    updateControls();
  }

  function renderDownloads(result) {
    if (!result) return;
    downloadStatusReady = true;
    downloadRunning = result.running === true;
    for (const image of result.savedImages || []) {
      savedDownloads.add(image.filename.slice(0, image.filename.lastIndexOf("/")) + "\n" + image.url);
    }
    if (result.total) {
      const failed = result.failed ? ` · ${result.failed} failed` : "";
      const stoppedCount = (result.cancelled || 0) + (!downloadRunning ? result.pending || 0 : 0);
      const stopped = stoppedCount ? ` · ${stoppedCount} not downloaded` : "";
      elements["download-status"].textContent = `${result.completed || 0}/${result.total} saved${failed}${stopped}${downloadRunning ? " · downloading…" : ""}`;
    }
    if (result.error) notice(result.error);
    updateControls();
  }

  async function collector(type) {
    const result = await api.tabs.sendMessage(tabId, { type });
    renderCollection(result);
  }

  async function action(callback) {
    busy = true;
    notice();
    updateControls();
    try {
      await callback();
    } catch (error) {
      notice(error.message || "the action failed. reopen the extension and try again.");
    } finally {
      busy = false;
      updateControls();
    }
  }

  elements.scan.addEventListener("click", () => action(() => collector("collector.scan")));
  elements.collect.addEventListener("click", () => action(() => collector(collectorRunning ? "collector.stop" : "collector.start")));
  for (const [id, value] of [["select-all", true], ["select-none", false]]) {
    elements[id].addEventListener("click", () => {
      selectNewImages = value;
      selected.clear();
      for (const image of images) {
        if (value) selected.add(image.url);
        previews.get(image.url).querySelector("input").checked = value;
      }
      updateControls();
    });
  }
  elements.download.addEventListener("click", () => action(async () => {
    await saveFolder();
    const result = await api.runtime.sendMessage({
      type: "downloads.start",
      images: images.filter(image => selected.has(image.url)),
      page
    });
    renderDownloads(result);
  }));
  elements["cancel-download"].addEventListener("click", () => action(async () => {
    renderDownloads(await api.runtime.sendMessage({ type: "downloads.stop" }));
  }));
  async function refreshFolder() {
    elements["folder-name"].hidden = elements["folder-mode"].value !== "custom";
    const result = await api.runtime.sendMessage({ type: "downloads.folder", page });
    if (result?.folder) {
      folder = result.folder;
      elements["folder-preview"].textContent = "downloads/" + folder + "/";
      updateControls();
    }
    if (result?.error) notice(result.error);
  }

  async function saveFolder() {
    await api.storage.local.set({
      downloadFolderMode: elements["folder-mode"].value,
      downloadFolderName: elements["folder-name"].value
    });
    await refreshFolder();
  }

  for (const id of ["folder-mode", "folder-name"]) {
    elements[id].addEventListener("change", () => saveFolder().catch(error => notice(error.message)));
  }

  async function poll() {
    if (polling || busy) return;
    polling = true;
    try {
      if (ready) await collector("collector.status");
    } catch {
      ready = false;
      collectorRunning = false;
      elements["collection-status"].textContent = "the page changed. reopen the extension to reconnect.";
      updateControls();
    }
    try {
      renderDownloads(await api.runtime.sendMessage({ type: "downloads.status" }));
    } catch {
      downloadStatusReady = false;
      elements["download-status"].textContent = "download status unavailable. reopen the extension to retry.";
      updateControls();
    } finally {
      polling = false;
    }
  }

  async function open() {
    try {
      const settings = await api.storage.local.get(["downloadFolderMode", "downloadFolderName"]);
      elements["folder-mode"].value = settings.downloadFolderMode === "custom" ? "custom" : "page";
      elements["folder-name"].value = settings.downloadFolderName || "";
      await refreshFolder();
      const [tab] = await api.tabs.query({ active: true, currentWindow: true });
      if (!tab || !isPinterest(tab.url)) {
        elements["collection-status"].textContent = "open a pinterest page to collect images.";
        return;
      }
      tabId = tab.id;
      await api.scripting.insertCSS({ target: { tabId }, files: ["pin-actions.css"] });
      await api.scripting.executeScript({ target: { tabId }, files: ["content.js", "pin-actions.js"] });
      ready = true;
      await collector("collector.scan");
    } catch (error) {
      ready = false;
      elements["collection-status"].textContent = "could not connect to this page.";
      notice(error.message || "reload the pinterest tab, then reopen the extension.");
    } finally {
      updateControls();
      await poll();
      setInterval(poll, 1000);
    }
  }

  open();
})();
