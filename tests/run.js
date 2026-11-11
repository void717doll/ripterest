"use strict";

const assert = require("assert").strict;
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { imageSource, largestSource } = require("../extension/content.js");
const { validateImageUrl, imageFilename, prepareImages, installDownloadManager } = require("../extension/background.js");
const { installNetworkCleanup } = require("../extension/cleanup-network.js");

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
  let nextTimer = 1;
  const timers = new Map();
  const location = { pathname: "/board/", search: "" };
  const window = {
    scrollX: 0, scrollY: 0, innerHeight: 800,
    scrollBy(x, y) { this.scrollY += y; },
    scrollTo(x, y) { this.scrollX = x; this.scrollY = y; }
  };
  const context = {
    URL, window, location,
    document: { querySelectorAll: () => nodes, documentElement: { scrollHeight: 3000 } },
    chrome: { runtime: { onMessage: { addListener(fn) { listener = fn; } } } },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout(fn) { const id = nextTimer++; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../extension/content.js"), "utf8"), context);
  return {
    window, location, timers,
    setNodes(value) { nodes = value; },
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
  const api = {
    runtime: { id: "test-extension", onMessage: { addListener(fn) { messageListener = fn; } } },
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
    started, cancelled, files,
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

function cleanupElement(values = {}, testId = "", auth = false) {
  const properties = new Map(Object.entries(values).map(([name, value]) => [name, { value, priority: "" }]));
  const attributes = new Map();
  return {
    isConnected: true,
    getAttribute(name) { return name === "data-test-id" ? testId : attributes.get(name) ?? null; },
    setAttribute(name, value) { attributes.set(name, value); },
    removeAttribute(name) { attributes.delete(name); },
    hasAttribute(name) { return attributes.has(name); },
    querySelector(selector) { return auth && selector.includes("password") ? {} : null; },
    style: {
      getPropertyValue(name) { return properties.get(name)?.value || ""; },
      getPropertyPriority(name) { return properties.get(name)?.priority || ""; },
      setProperty(name, value, priority = "") { properties.set(name, { value, priority }); },
      removeProperty(name) { properties.delete(name); }
    }
  };
}

async function cleanupPage(rootAvailable = true) {
  let listener;
  let observing = false;
  const modal = cleanupElement({ display: "flex" }, "signup-modal");
  modal.style.setProperty("display", "flex", "important");
  const normalDialog = cleanupElement({ display: "block" });
  const authDialog = cleanupElement({}, "", true);
  const root = cleanupElement({ overflow: "hidden" });
  const body = cleanupElement({ overflow: "clip" });
  const video = cleanupElement();
  video.tagName = "VIDEO";
  video.paused = false;
  video.pause = () => { video.paused = true; };
  video.setAttribute("autoplay", "");
  video.setAttribute("preload", "auto");
  const events = {};
  const timers = new Map();
  let nextTimer = 0;
  let onMutation;
  const location = { pathname: "/board/" };
  const context = {
    window: {}, location,
    document: {
      documentElement: rootAvailable ? root : null, body,
      addEventListener(name, listener) { events[name] = listener; },
      querySelectorAll(selector) {
        if (selector === "video") return [video];
        return selector.startsWith("[role=") ? [normalDialog, authDialog] : [modal];
      }
    },
    getComputedStyle(element) { return { overflow: element.style.getPropertyValue("overflow") }; },
    MutationObserver: class {
      constructor(callback) { onMutation = callback; }
      observe() { observing = true; }
      disconnect() { observing = false; }
    },
    setTimeout(callback) { timers.set(++nextTimer, callback); return nextTimer; },
    clearTimeout(id) { timers.delete(id); },
    chrome: {
      runtime: { onMessage: { addListener(fn) { listener = fn; } } },
      storage: {
        local: { async get() { return { cleanupEnabled: true }; } },
        onChanged: { addListener() {} }
      }
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../extension/cleanup.js"), "utf8"), context);
  await Promise.resolve();
  return {
    modal, normalDialog, authDialog, root, body, location, video, events, timers,
    mountRoot() { context.document.documentElement = root; },
    mutate() { onMutation(); },
    observing() { return observing; },
    set(enabled) {
      let response;
      listener({ type: "cleanup.set", enabled }, {}, value => { response = value; });
      return response;
    }
  };
}

test("cleanup hides auth nags and unlocks scrolling while preserving ordinary dialogs", async () => {
  const page = await cleanupPage();
  assert.equal(page.modal.style.getPropertyValue("display"), "none");
  assert.equal(page.authDialog.style.getPropertyValue("display"), "none");
  assert.equal(page.normalDialog.style.getPropertyValue("display"), "block");
  assert.equal(page.root.style.getPropertyValue("overflow"), "auto");
  assert.equal(page.body.style.getPropertyValue("overflow"), "auto");
  assert.equal(page.observing(), true);
});

test("disabling cleanup restores original inline styles and priorities", async () => {
  const page = await cleanupPage();
  assert.equal(page.set(false).enabled, false);
  assert.equal(page.modal.style.getPropertyValue("display"), "flex");
  assert.equal(page.modal.style.getPropertyPriority("display"), "important");
  assert.equal(page.authDialog.style.getPropertyValue("display"), "");
  assert.equal(page.root.style.getPropertyValue("overflow"), "hidden");
  assert.equal(page.body.style.getPropertyValue("overflow"), "clip");
  assert.equal(page.observing(), false);
});

test("intentional login navigation restores previously hidden elements", async () => {
  const page = await cleanupPage();
  page.location.pathname = "/login/";
  page.set(true);
  assert.equal(page.modal.style.getPropertyValue("display"), "flex");
  assert.equal(page.authDialog.style.getPropertyValue("display"), "");
  assert.equal(page.root.style.getPropertyValue("overflow"), "hidden");
});

test("minimal mode pauses video and restores its loading preferences when disabled", async () => {
  const page = await cleanupPage();
  assert.equal(page.video.paused, true);
  assert.equal(page.video.getAttribute("autoplay"), null);
  assert.equal(page.video.getAttribute("preload"), "none");
  assert.equal(page.root.hasAttribute("data-ripterest-minimal"), true);
  page.video.paused = false;
  page.events.play({ target: page.video });
  assert.equal(page.video.paused, true);
  page.set(false);
  assert.equal(page.video.getAttribute("autoplay"), "");
  assert.equal(page.video.getAttribute("preload"), "auto");
  assert.equal(page.root.hasAttribute("data-ripterest-minimal"), false);
  page.video.paused = false;
  page.events.play({ target: page.video });
  assert.equal(page.video.paused, false);
});

test("continuous page mutations schedule one cleanup pass and toggles reset the timer", async () => {
  const page = await cleanupPage();
  for (let i = 0; i < 100; i++) page.mutate();
  assert.equal(page.timers.size, 1);
  page.set(false);
  assert.equal(page.timers.size, 0);
  page.set(true);
  page.mutate();
  assert.equal(page.timers.size, 1);
});

test("document-start cleanup waits for the page root before changing it", async () => {
  const page = await cleanupPage(false);
  assert.equal(page.observing(), true);
  assert.equal(page.modal.style.getPropertyValue("display"), "flex");
  page.mountRoot();
  page.mutate();
  const [id, callback] = page.timers.entries().next().value;
  page.timers.delete(id);
  callback();
  assert.equal(page.modal.style.getPropertyValue("display"), "none");
  assert.equal(page.root.hasAttribute("data-ripterest-minimal"), true);
});

test("network cleanup follows saved preferences, startup, and rapid toggles", async () => {
  const calls = [];
  const listeners = {};
  let enabled = false;
  const api = {
    storage: {
      local: { async get() { return { cleanupEnabled: enabled }; } },
      onChanged: { addListener(fn) { listeners.changed = fn; } }
    },
    runtime: {
      onInstalled: { addListener(fn) { listeners.installed = fn; } },
      onStartup: { addListener(fn) { listeners.startup = fn; } }
    },
    declarativeNetRequest: { async updateEnabledRulesets(value) { calls.push(value); } }
  };
  const sync = installNetworkCleanup(api);
  await sync();
  assert.deepEqual(calls[calls.length - 1], { enableRulesetIds: [], disableRulesetIds: ["minimal"] });
  enabled = true;
  listeners.changed({ cleanupEnabled: { newValue: true } }, "local");
  enabled = false;
  listeners.changed({ cleanupEnabled: { newValue: false } }, "local");
  enabled = true;
  listeners.changed({ cleanupEnabled: { newValue: true } }, "local");
  await sync();
  assert.deepEqual(calls[calls.length - 1], { enableRulesetIds: ["minimal"], disableRulesetIds: [] });
  enabled = false;
  await listeners.startup();
  assert.deepEqual(calls[calls.length - 1], { enableRulesetIds: [], disableRulesetIds: ["minimal"] });
  enabled = undefined;
  await listeners.installed();
  assert.deepEqual(calls[calls.length - 1], { enableRulesetIds: ["minimal"], disableRulesetIds: [] });
});

test("blocking rules are scoped to pinterest and preserve image downloads and core scripts", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../extension/manifest.json"), "utf8"));
  const rules = JSON.parse(fs.readFileSync(path.join(__dirname, "../extension/rules/minimal.json"), "utf8"));
  const domains = manifest.host_permissions.map(pattern => pattern.slice("https://*.".length, -2));
  assert.ok(manifest.permissions.includes("declarativeNetRequest"));
  assert.equal(new Set(rules.map(rule => rule.id)).size, rules.length);
  for (const rule of rules) {
    assert.deepEqual(rule.condition.initiatorDomains, domains);
    assert.equal(rule.action.type, "block");
    assert.ok(!rule.condition.resourceTypes.includes("main_frame"));
    if (rule.condition.resourceTypes.includes("image") || rule.condition.resourceTypes.includes("script")) {
      assert.ok(rule.condition.urlFilter || rule.condition.requestDomains);
      assert.ok(!rule.condition.requestDomains?.includes("pinimg.com"));
      assert.ok(!rule.condition.requestDomains?.includes("i.pinimg.com"));
    }
  }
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
