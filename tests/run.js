"use strict";

const assert = require("assert").strict;
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { imageSource, largestSource } = require("../extension/content.js");
const { safeName, pageFolder, downloadFolder, validateImageUrl, imageFilename, prepareImages, installDownloadManager } = require("../extension/background.js");

const tests = [];
function test(name, run) {
  tests.push({ name, run });
}

const small = "https://i.pinimg.com/236x/ab/cd/photo.jpg";
const large = "https://i.pinimg.com/736x/ab/cd/photo.jpg";
const original = "https://i.pinimg.com/originals/ab/cd/photo.jpg";

test("normalizes size variants to one original image", () => {
  assert.equal(imageSource(small).url, original);
  assert.equal(imageSource(large).key, imageSource(small).key);
  assert.equal(imageSource(small + "?width=236#preview").url, original);
});

test("rejects unrelated, insecure and non-image urls", () => {
  for (const url of ["not a url", "http://i.pinimg.com/236x/a.jpg", "https://pinimg.com.evil.test/236x/a.jpg", "https://example.com/236x/a.jpg", "https://i.pinimg.com/236x/a.html", "https://user:pass@i.pinimg.com/236x/a.jpg", "https://i.pinimg.com:444/236x/a.jpg", "data:image/png;base64,abc"]) {
    assert.equal(imageSource(url), null, url);
  }
});

test("prefers the largest available image and retains its fallback", () => {
  const source = largestSource({ srcset: small + " 236w, " + large + " 736w", src: small });
  assert.equal(source.url, original);
  assert.equal(source.source, large);
  assert.equal(largestSource({ currentSrc: small, src: large }).source, small);
});

function collector() {
  let listener;
  let nodes = [];
  let pinNodes = [];
  let nextTimer = 1;
  const timers = new Map();
  const location = { pathname: "/board/", search: "", href: "https://www.pinterest.com/person/board/" };
  const window = {
    scrollX: 0, scrollY: 0, innerHeight: 800,
    scrollBy(x, y) { this.scrollY += y; },
    scrollTo(x, y) { this.scrollX = x; this.scrollY = y; }
  };
  const context = {
    URL, window, location,
    document: { title: "my board | Pinterest", querySelectorAll: selector => selector === "img" ? nodes : pinNodes, documentElement: { scrollHeight: 3000 } },
    chrome: { runtime: { onMessage: { addListener(fn) { listener = fn; } } } },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout(fn) { const id = nextTimer++; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../extension/content.js"), "utf8"), context);
  return {
    window, location, timers,
    setNodes(value) { nodes = value; },
    setPinNodes(value) { pinNodes = value; },
    pinImage() { return window.__ripterestCollector.pinImage(); },
    send(type, extra = {}) {
      let result;
      listener({ type, ...extra }, {}, response => { result = response; });
      return result;
    },
    tick() {
      const entry = timers.entries().next().value;
      assert.ok(entry, "expected a scheduled scroll step");
      timers.delete(entry[0]);
      entry[1]();
    }
  };
}

function image(url, width = 236, height = 300, avatar = false) {
  return {
    src: url, currentSrc: url, srcset: "", naturalWidth: width, naturalHeight: height,
    closest(selector) { return selector.startsWith("[data-test-id") ? avatar : { href: "https://www.pinterest.com/pin/123/" }; }
  };
}

test("retains virtualized images, deduplicates sizes, and excludes avatars", () => {
  const page = collector();
  page.setNodes([image(small), image(small, 40, 40), image("https://i.pinimg.com/236x/avatar.jpg", 236, 300, true)]);
  assert.equal(page.send("collector.scan").images.length, 1);
  page.setNodes([image(large, 736, 900), image("https://i.pinimg.com/236x/another.png")]);
  const state = page.send("collector.scan");
  assert.equal(state.images.length, 2);
  assert.equal(state.images[0].fallbackUrl, large);
  page.setNodes([]);
  assert.equal(page.send("collector.scan").images.length, 2);
});

test("navigation clears the previous page collection", () => {
  const page = collector();
  page.setNodes([image(small)]);
  page.send("collector.scan");
  page.location.pathname = "/another-board/";
  page.setNodes([]);
  const state = page.send("collector.status");
  assert.equal(state.images.length, 0);
  assert.equal(state.running, false);
});

test("auto-scroll can stop and restores its initial position", () => {
  const page = collector();
  page.window.scrollY = 250;
  assert.equal(page.send("collector.start").running, true);
  page.tick();
  assert.ok(page.window.scrollY > 250);
  assert.equal(page.send("collector.stop").running, false);
  assert.equal(page.window.scrollY, 250);
  assert.equal(page.timers.size, 0);
});

test("auto-scroll honors the requested step limit", () => {
  const page = collector();
  page.send("collector.start", { maxSteps: 1 });
  page.tick();
  page.tick();
  const state = page.send("collector.status");
  assert.equal(state.running, false);
  assert.equal(state.steps, 1);
  assert.equal(state.reason, "scroll limit reached");
});

test("download validation rejects credentials, ports, and foreign hosts", () => {
  assert.equal(validateImageUrl(original), original);
  for (const url of ["https://user:pass@i.pinimg.com/a.jpg", "https://i.pinimg.com:444/a.jpg", "http://i.pinimg.com/a.jpg", "https://i.pinimg.com.evil.test/a.jpg", "https://i.pinimg.com/a.exe"]) {
    assert.equal(validateImageUrl(url), null, url);
  }
  assert.equal(prepareImages([{ url: small }, { url: large }, { url: "https://example.com/a.jpg" }]).length, 1);
  assert.equal(imageFilename(original, 0), "ripterest/00001-photo.jpg");
});

function manager(stored) {
  let messageListener;
  let downloadListener;
  let nextId = 1;
  let rejectNext = false;
  let storage = stored ? JSON.parse(JSON.stringify(stored)) : {};
  const files = new Map();
  const started = [];
  const cancelled = [];
  const badge = {};
  const api = {
    action: {
      async setBadgeText({ text }) { badge.text = text; },
      async setBadgeBackgroundColor({ color }) { badge.color = color; },
      async setTitle({ title }) { badge.title = title; }
    },
    runtime: {
      id: "test-extension", onMessage: { addListener(fn) { messageListener = fn; } },
      getManifest() { return JSON.parse(fs.readFileSync(path.join(__dirname, "../extension/manifest.json"), "utf8")); }
    },
    storage: { local: {
      async get(key) { return JSON.parse(JSON.stringify(storage)); },
      async set(value) { storage = JSON.parse(JSON.stringify({ ...storage, ...value })); }
    } },
    downloads: {
      onChanged: { addListener(fn) { downloadListener = fn; } },
      async download(options) {
        started.push(options);
        if (rejectNext) { rejectNext = false; throw new Error("server rejected original"); }
        const id = nextId++;
        files.set(id, { id, state: "in_progress" });
        return id;
      },
      async search(query) {
        if (query.id) return files.has(query.id) ? [files.get(query.id)] : [];
        return [];
      },
      async cancel(id) { cancelled.push(id); }
    }
  };
  installDownloadManager(api);
  return {
    started, cancelled, files, badge,
    rejectNext() { rejectNext = true; },
    storage() { return storage; },
    send(type, extra = {}, sender = { id: "test-extension" }) {
      return new Promise(resolve => messageListener({ type, ...extra }, sender, resolve));
    },
    finish(id, state = "complete") {
      files.set(id, { id, state });
      downloadListener({ id, state: { current: state }, error: { current: "server failed" } });
    }
  };
}

function jobs(count) {
  return Array.from({ length: count }, (_, i) => ({ url: `https://i.pinimg.com/originals/image-${i}.jpg` }));
}

test("download queue limits concurrency and counts actual completions", async () => {
  const queue = manager();
  let state = await queue.send("downloads.start", { images: jobs(5) });
  assert.equal(queue.started.length, 3);
  assert.equal(state.completed, 0);
  assert.equal(state.pending, 5);
  queue.finish(1);
  state = await queue.send("downloads.status");
  assert.equal(queue.started.length, 4);
  assert.equal(state.completed, 1);
  queue.finish(2);
  await queue.send("downloads.status");
  for (const id of [3, 4, 5]) queue.finish(id);
  state = await queue.send("downloads.status");
  assert.equal(state.completed, 5);
  assert.equal(state.savedImages.length, 5);
  assert.equal(state.savedImages[0].url, jobs(1)[0].url);
  assert.equal(state.pending, 0);
  assert.equal(state.running, false);
});

test("interrupted original retries the known image exactly once", async () => {
  const queue = manager();
  await queue.send("downloads.start", { images: [{ url: original, fallbackUrl: large }] });
  queue.finish(1, "interrupted");
  let state = await queue.send("downloads.status");
  assert.equal(queue.started.length, 2);
  assert.equal(queue.started[1].url, large);
  assert.equal(state.failed, 0);
  queue.finish(2, "interrupted");
  state = await queue.send("downloads.status");
  assert.equal(queue.started.length, 2);
  assert.equal(state.failed, 1);
  assert.equal(state.running, false);
});

test("rejected original request falls back and can complete", async () => {
  const queue = manager();
  queue.rejectNext();
  await queue.send("downloads.start", { images: [{ url: original, fallbackUrl: large }] });
  assert.equal(queue.started.length, 2);
  queue.finish(1);
  const state = await queue.send("downloads.status");
  assert.equal(state.completed, 1);
  assert.equal(state.failed, 0);
});

test("stop cancels active and queued jobs without starting more", async () => {
  const queue = manager();
  await queue.send("downloads.start", { images: jobs(5) });
  const state = await queue.send("downloads.stop");
  assert.equal(state.running, false);
  assert.equal(state.pending, 0);
  assert.equal(state.cancelled, 5);
  assert.deepEqual(queue.cancelled, [1, 2, 3]);
  queue.finish(1, "interrupted");
  await queue.send("downloads.status");
  assert.equal(queue.started.length, 3);
});

test("a second batch cannot replace an active one", async () => {
  const queue = manager();
  await queue.send("downloads.start", { images: jobs(2) });
  const state = await queue.send("downloads.start", { images: jobs(8) });
  assert.equal(state.total, 2);
  assert.ok(state.error);
  assert.equal(queue.started.length, 2);
});

test("webpage senders cannot control downloads", async () => {
  const queue = manager();
  const state = await queue.send("downloads.start", { images: jobs(1) }, { id: "test-extension", tab: { id: 1 } });
  assert.ok(state.error);
  assert.equal(queue.started.length, 0);
});

test("worker restart recovers persisted pending downloads", async () => {
  const pending = prepareImages(jobs(2));
  const queue = manager({ "ripterest.downloads": { running: true, startedAt: new Date().toISOString(), jobs: pending } });
  const state = await queue.send("downloads.status");
  assert.equal(queue.started.length, 2);
  assert.equal(state.pending, 2);
  assert.equal(state.running, true);
});

test("folder names cannot escape downloads or use reserved device names", () => {
  for (const name of ["../../outside", "C:\\secret\\folder", "hidden/../folder", "a\u0000b"]) {
    const folder = downloadFolder({ downloadFolderMode: "custom", downloadFolderName: name });
    assert.ok(folder.startsWith("ripterest/"));
    assert.equal(folder.split("/").length, 2);
    assert.ok(!folder.includes("\\"));
    assert.ok(!/[\x00-\x1f]/.test(folder));
  }
  assert.equal(safeName("..."), "page");
  assert.equal(safeName("CON"), "_CON");
  assert.equal(downloadFolder({ downloadFolderMode: "custom", downloadFolderName: "inspiration" }), "ripterest/inspiration");
});

test("page folders distinguish pages and ignore tracking parameters", () => {
  const page = { title: "(12) cozy rooms | Pinterest", url: "https://www.pinterest.com/mia/rooms/?utm_source=one" };
  const folder = pageFolder(page);
  assert.ok(folder.startsWith("ripterest/cozy rooms-"));
  assert.equal(pageFolder({ ...page, url: page.url.replace("one", "two") }), folder);
  assert.notEqual(pageFolder({ ...page, url: "https://www.pinterest.com/mia/other/" }), folder);
  assert.equal(pageFolder({ title: "cozy room | Pinterest", url: "https://www.pinterest.com/pin/123/" }), "ripterest/cozy room-123");
  assert.notEqual(pageFolder({ url: "https://www.pinterest.com/search/pins/?q=cats" }), pageFolder({ url: "https://www.pinterest.com/search/pins/?q=dogs" }));
});

test("downloads use readable titles and the selected custom directory", async () => {
  const queue = manager({ downloadFolderMode: "custom", downloadFolderName: "my board" });
  await queue.send("downloads.start", { images: [{ url: original, title: "a cozy room", pinUrl: "https://www.pinterest.com/pin/123/" }] });
  assert.equal(queue.started[0].filename, "ripterest/my board/00001-a cozy room-123.jpg");
  assert.equal(queue.started[0].saveAs, false);
});

test("batch folder preview matches the actual per-page destination", async () => {
  const queue = manager();
  const page = { title: "rooms | Pinterest", url: "https://www.pinterest.com/mia/rooms/" };
  const preview = await queue.send("downloads.folder", { page });
  await queue.send("downloads.start", { images: jobs(1), page });
  assert.ok(queue.started[0].filename.startsWith(preview.folder + "/"));
});

const pinSender = { id: "test-extension", frameId: 0, url: "https://www.pinterest.com/pin/123/", tab: { id: 4 } };

test("inline downloads can join an active batch and preserve queue concurrency", async () => {
  const queue = manager();
  await queue.send("downloads.start", { images: jobs(3) });
  const state = await queue.send("downloads.pin", { image: { url: original, fallbackUrl: large, title: "cozy room", pinUrl: pinSender.url }, pageTitle: "cozy room | Pinterest" }, pinSender);
  assert.equal(state.total, 4);
  assert.equal(queue.started.length, 3);
  assert.ok(state.filename.startsWith("ripterest/cozy room-123/"));
  queue.finish(1);
  await queue.send("downloads.status");
  assert.equal(queue.started.length, 4);
  assert.equal(queue.started[3].url, original);
});

test("inline downloads reject foreign pages, frames, and queue-control requests", async () => {
  const queue = manager();
  for (const sender of [
    { ...pinSender, url: "https://www.pinterest.com.evil.test/pin/123/" },
    { ...pinSender, url: "https://www.pinterest.com/home/" },
    { ...pinSender, frameId: 1 },
    { ...pinSender, id: "other-extension" }
  ]) {
    assert.ok((await queue.send("downloads.pin", { image: { url: original } }, sender)).error);
  }
  assert.ok((await queue.send("downloads.stop", {}, pinSender)).error);
  assert.equal(queue.started.length, 0);
});

test("inline downloads deduplicate repeated clicks and retain fallback behavior", async () => {
  const queue = manager({ downloadFolderMode: "custom", downloadFolderName: "saved" });
  const payload = { image: { url: original, fallbackUrl: large } };
  await queue.send("downloads.pin", payload, pinSender);
  await queue.send("downloads.pin", payload, pinSender);
  assert.equal(queue.started.length, 1);
  queue.finish(1, "interrupted");
  await queue.send("downloads.status");
  assert.equal(queue.started[1].url, large);
  assert.ok(queue.started[1].filename.startsWith("ripterest/saved/"));
});

test("main-pin extraction ignores unrelated feed images and includes page metadata", () => {
  const page = collector();
  page.setNodes([image("https://i.pinimg.com/736x/unrelated.jpg", 736, 1000)]);
  assert.equal(page.pinImage(), null);
  const main = image(small);
  main.alt = "a cozy room";
  page.setPinNodes([main]);
  assert.equal(page.pinImage().url, original);
  assert.equal(page.pinImage().title, "a cozy room");
  const state = page.send("collector.scan");
  assert.equal(state.page.url, "https://www.pinterest.com/person/board/");
  assert.equal(state.page.title, "my board | Pinterest");
});

function pinToolbar() {
  const events = {};
  const timers = new Map();
  const sent = [];
  let nextTimer = 0;
  let changed;
  let available = true;
  let mainImage = { url: original, title: "cozy room" };
  const location = { pathname: "/pin/123/" };
  class Element {
    constructor(tag) { this.tagName = tag; this.children = []; this.attributes = {}; this.listeners = {}; this.parentElement = null; }
    append(child) { child.parentElement = this; this.children.push(child); }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    closest() { return this.tagName === "BUTTON" ? this : null; }
    querySelectorAll() {
      const result = [];
      for (const child of this.children) {
        if (child.tagName === "BUTTON" && !("data-ripterest-download" in child.attributes)) result.push(child);
        result.push(...child.querySelectorAll());
      }
      return result;
    }
    get nextElementSibling() {
      return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] || null;
    }
    insertAdjacentElement(position, child) {
      assert.equal(position, "afterend");
      child.remove();
      const siblings = this.parentElement.children;
      siblings.splice(siblings.indexOf(this) + 1, 0, child);
      child.parentElement = this.parentElement;
    }
    remove() {
      if (this.parentElement) {
        const siblings = this.parentElement.children;
        siblings.splice(siblings.indexOf(this), 1);
        this.parentElement = null;
      }
    }
  }
  const scope = new Element("DIV");
  const row = new Element("DIV");
  const share = new Element("DIV");
  const nativeShare = new Element("BUTTON");
  const more = new Element("BUTTON");
  share.append(nativeShare);
  row.append(share);
  row.append(more);
  scope.append(row);
  scope.querySelector = () => available ? share : null;
  const context = {
    window: { __ripterestCollector: { pinImage: () => mainImage }, addEventListener(name, fn) { events[name] = fn; } },
    location,
    document: {
      title: "cozy room | Pinterest", documentElement: scope,
      querySelector: () => scope,
      createElement: tag => new Element(tag.toUpperCase()),
      addEventListener(name, fn) { events[name] = fn; }
    },
    chrome: { runtime: { async sendMessage(message) {
      sent.push(message);
      return { filename: "ripterest/cozy room-123/room.jpg" };
    } } },
    MutationObserver: class { constructor(fn) { changed = fn; } observe() {} },
    setTimeout(fn) { timers.set(++nextTimer, fn); return nextTimer; }
  };
  const source = fs.readFileSync(path.join(__dirname, "../extension/pin-actions.js"), "utf8");
  vm.runInNewContext(source, context);
  return {
    row, share, more, nativeShare, location, sent, events,
    button() { return row.children.find(child => "data-ripterest-download" in child.attributes); },
    reinject() { vm.runInNewContext(source, context); },
    setAvailable(value) { available = value; },
    setImage(value) { mainImage = value; },
    change() {
      changed();
      for (const [id, callback] of [...timers]) { timers.delete(id); callback(); }
    }
  };
}

test("pin toolbar adds one download beside share and preserves the native menu", () => {
  const page = pinToolbar();
  const button = page.button();
  assert.ok(button);
  assert.deepEqual(page.row.children, [page.share, button, page.more]);
  assert.equal(page.share.children[0], page.nativeShare);
  page.reinject();
  for (let i = 0; i < 5; i++) page.change();
  assert.deepEqual(page.row.children, [page.share, button, page.more]);
});

test("pin toolbar queues trusted clicks and disables itself without a main image", async () => {
  const page = pinToolbar();
  const button = page.button();
  await button.listeners.click({ isTrusted: false });
  assert.equal(page.sent.length, 0);
  await button.listeners.click({ isTrusted: true, preventDefault() {}, stopPropagation() {} });
  assert.equal(page.sent[0].type, "downloads.pin");
  assert.equal(page.sent[0].image.url, original);
  assert.equal(button.textContent, "queued");
  assert.ok(button.title.includes("ripterest/cozy room-123/"));
  page.setImage(null);
  page.change();
  assert.equal(page.button().disabled, true);
});

test("pin navigation replaces the old button and removes it outside a pin", () => {
  const page = pinToolbar();
  const previous = page.button();
  page.location.pathname = "/pin/456/";
  page.events.popstate();
  assert.notEqual(page.button(), previous);
  assert.equal(previous.parentElement, null);
  page.location.pathname = "/mia/board/";
  page.events.popstate();
  assert.equal(page.button(), undefined);
});

test("minimal mode and its permissions are removed", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../extension/manifest.json"), "utf8"));
  assert.ok(!manifest.permissions.includes("declarativeNetRequest"));
  assert.ok(!manifest.declarative_net_request);
  for (const name of ["cleanup.js", "cleanup.css", "cleanup-network.js", "rules/minimal.json"]) {
    assert.ok(!fs.existsSync(path.join(__dirname, "../extension", name)));
  }
  assert.ok(!fs.readFileSync(path.join(__dirname, "../extension/popup.html"), "utf8").includes("minimal pinterest"));
  assert.ok(manifest.content_scripts[0].js.includes("pin-actions.js"));
});

async function popupFixture(initialStatus = {}, delayStatus = false) {
  const elements = {};
  let poll;
  let status = initialStatus;
  let images = [{ url: original }, { url: "https://i.pinimg.com/originals/second.jpg" }];
  let settings = {};
  let resolveStatus;
  let waiting = delayStatus;
  const delayedStatus = new Promise(resolve => { resolveStatus = resolve; });
  class Element {
    constructor(tag = "DIV") { this.tagName = tag; this.children = []; this.listeners = {}; this.value = ""; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    setAttribute() {}
    append(...children) {
      for (const child of children) {
        if (child.tagName === "FRAGMENT") this.append(...child.children);
        else { this.children.push(child); child.parent = this; }
      }
    }
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
    querySelector() { return this.children.find(child => child.tagName === "INPUT"); }
  }
  const api = {
    storage: { local: { async get() { return settings; }, async set(value) { settings = value; } } },
    tabs: {
      async query() { return [{ id: 1, url: "https://www.pinterest.com/mia/rooms/" }]; },
      async sendMessage() { return { images, running: false, page: { url: "https://www.pinterest.com/mia/rooms/", title: "rooms" } }; }
    },
    scripting: { async insertCSS() {}, async executeScript() {} },
    runtime: { async sendMessage(message) {
      if (message.type === "downloads.folder") return { folder: settings.downloadFolderMode === "custom" ? "ripterest/" + settings.downloadFolderName : "ripterest/rooms" };
      if (message.type === "downloads.start") status = { running: true, total: message.images.length, completed: 0, savedImages: [] };
      if (message.type === "downloads.status" && waiting) return delayedStatus;
      return status;
    } }
  };
  const context = {
    URL, chrome: api,
    document: {
      getElementById(id) { return elements[id] || (elements[id] = new Element()); },
      createElement(tag) { return new Element(tag.toUpperCase()); },
      createDocumentFragment() { return new Element("FRAGMENT"); }
    },
    setInterval(fn) { poll = fn; }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../extension/popup.js"), "utf8"), context);
  await new Promise(setImmediate);
  return {
    elements,
    async releaseStatus(value) { status = value; waiting = false; resolveStatus(value); await new Promise(setImmediate); },
    async status(value) { status = value; await poll(); },
    async addImage() { images = [...images, { url: "https://i.pinimg.com/originals/third.jpg" }]; await poll(); }
  };
}

function savedSelection() {
  return [original, "https://i.pinimg.com/originals/second.jpg"].map((url, index) => ({ url, filename: `ripterest/rooms/${index}.jpg` }));
}

test("popup disables and labels the selection only after every image completes", async () => {
  const popup = await popupFixture();
  const button = popup.elements.download;
  assert.equal(button.disabled, false);
  await button.listeners.click();
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, "download 2 selected");
  await popup.status({ running: true, total: 2, completed: 1, savedImages: savedSelection().slice(0, 1) });
  assert.equal(button.textContent, "download 2 selected");
  await popup.status({ running: false, total: 2, completed: 2, savedImages: savedSelection() });
  assert.equal(button.textContent, "downloaded selected");
  assert.equal(button.disabled, true);
  await popup.addImage();
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, "download 3 selected");
});

test("reopening the popup restores completion and changing the folder enables saving again", async () => {
  const popup = await popupFixture({ running: false, total: 2, completed: 2, savedImages: savedSelection() });
  assert.equal(popup.elements.download.textContent, "downloaded selected");
  assert.equal(popup.elements.download.disabled, true);
  popup.elements["folder-mode"].value = "custom";
  popup.elements["folder-name"].value = "another folder";
  await popup.elements["folder-mode"].listeners.change();
  assert.equal(popup.elements.download.textContent, "download 2 selected");
  assert.equal(popup.elements.download.disabled, false);
});

test("failed and cancelled selections stay available to retry", async () => {
  for (const reason of ["failed", "cancelled"]) {
    const popup = await popupFixture({ running: false, total: 2, completed: 1, [reason]: 1, savedImages: savedSelection().slice(0, 1) });
    assert.equal(popup.elements.download.disabled, false);
    assert.equal(popup.elements.download.textContent, "download 2 selected");
  }
});

test("badge reports a 343-image batch and restores its completion after restart", async () => {
  const queue = manager();
  await queue.send("downloads.start", { images: jobs(343) });
  assert.equal(queue.badge.text, "343");
  assert.ok(queue.badge.title.includes("0/343 images downloaded"));
  for (let id = 1; id <= 343; id++) queue.finish(id);
  const finished = await queue.send("downloads.status");
  assert.equal(finished.completed, 343);
  assert.equal(queue.badge.text, "✓");
  assert.equal(queue.badge.color, "#27844b");
  assert.ok(queue.badge.title.includes("343/343 images downloaded"));
  const restarted = manager(queue.storage());
  const restored = await restarted.send("downloads.status");
  assert.equal(restored.savedImages.length, 343);
  assert.equal(restarted.badge.text, "✓");
  assert.ok(restarted.badge.title.includes("343/343 images downloaded"));
  assert.equal(restarted.started.length, 0);
});

test("saved images survive later batches and repeat requests do not download again", async () => {
  const queue = manager({ downloadFolderMode: "custom", downloadFolderName: "saved" });
  await queue.send("downloads.start", { images: jobs(1) });
  queue.finish(1);
  await queue.send("downloads.status");
  await queue.send("downloads.start", { images: jobs(2).slice(1) });
  queue.finish(2);
  await queue.send("downloads.status");
  const restarted = manager(queue.storage());
  const state = await restarted.send("downloads.start", { images: jobs(2) });
  assert.equal(state.savedImages.length, 2);
  assert.equal(restarted.started.length, 0);
  assert.equal(state.running, false);
});

test("completed batches from previous versions populate persistent saved history", async () => {
  const saved = prepareImages([{ url: original }], "ripterest/saved");
  saved[0].state = "complete";
  const queue = manager({ "ripterest.downloads": { running: false, jobs: saved } });
  const state = await queue.send("downloads.status");
  assert.equal(state.savedImages[0].url, original);
  assert.equal(queue.storage()["ripterest.savedImages"][0].url, original);
  assert.equal(queue.badge.text, "✓");
});

test("failed and cancelled files get a warning badge and are not remembered as saved", async () => {
  for (const cancelled of [true, false]) {
    const queue = manager();
    await queue.send("downloads.start", { images: jobs(1) });
    if (cancelled) await queue.send("downloads.stop");
    else queue.finish(1, "interrupted");
    const state = await queue.send("downloads.status");
    assert.equal(state.savedImages.length, 0);
    assert.equal(queue.badge.text, "!");
    assert.equal(queue.badge.color, "#ad5200");
    assert.ok(queue.badge.title.includes(cancelled ? "1 cancelled" : "1 failed"));
  }
});

test("reopening the popup never enables downloads before completed state arrives", async () => {
  const popup = await popupFixture({}, true);
  assert.equal(popup.elements.count.textContent, "2 images · 2 selected");
  assert.equal(popup.elements.download.disabled, true);
  await popup.releaseStatus({ running: false, total: 2, completed: 2, savedImages: savedSelection() });
  assert.equal(popup.elements.download.disabled, true);
  assert.equal(popup.elements.download.textContent, "downloaded selected");
});

test("popup supports every pinterest domain declared by the manifest", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../extension/manifest.json"), "utf8"));
  const popup = fs.readFileSync(path.join(__dirname, "../extension/popup.js"), "utf8");
  const match = popup.match(/const pinterestDomains = new Set\((\[[\s\S]*?\])\)/);
  assert.ok(match, "expected the explicit supported-domain list");
  const supported = new Set(JSON.parse(match[1]));
  for (const script of manifest.content_scripts) {
    for (const pattern of script.matches) {
      const suffix = pattern.match(/^https:\/\/\*\.pinterest\.(.+)\/\*$/)?.[1];
      assert.ok(suffix && supported.has(suffix), pattern);
    }
  }
});

async function main() {
  let failed = 0;
  for (const item of tests) {
    try {
      await item.run();
      console.log("ok - " + item.name);
    } catch (error) {
      failed += 1;
      console.error("not ok - " + item.name);
      console.error(error);
    }
  }
  console.log(`${tests.length - failed}/${tests.length} checks passed`);
  if (failed) process.exitCode = 1;
}

main();
