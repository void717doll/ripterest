/* global browser, chrome */

function safeName(value, fallback = 'page') {
  const name = String(value || '').normalize('NFKC')
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '-')
    .replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 80).replace(/[.\s]+$/g, '');
  if (!name) return fallback;
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? '_' + name : name;
}

function pageFolder(page = {}) {
  let identity = 'home';
  let fallback = 'home';
  let pinId;
  try {
    const url = new URL(page.url);
    pinId = url.pathname.match(/^\/pin\/(\d+)/)?.[1];
    identity = url.hostname + url.pathname + (url.searchParams.get('q') || '');
    fallback = url.searchParams.get('q') || decodeURIComponent(url.pathname).replace(/\//g, ' ').trim() || 'home';
  } catch {}
  let hash = 2166136261;
  for (const char of identity) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  const title = String(page.title || '').replace(/^\(\d+\)\s*/, '').replace(/\s*(?:[|–-]\s*)?Pinterest\s*$/i, '').trim();
  return 'ripterest/' + safeName(title || fallback) + '-' + (pinId || (hash >>> 0).toString(36));
}

function downloadFolder(settings, page) {
  return settings.downloadFolderMode === 'custom'
    ? 'ripterest/' + safeName(settings.downloadFolderName, 'images')
    : pageFolder(page);
}

function validateImageUrl(value) {
  try {
    const url = new URL(value);
    const validHost = url.hostname === 'pinimg.com' || url.hostname.endsWith('.pinimg.com');
    if (url.protocol !== 'https:' || !validHost || url.username || url.password || url.port) return null;
    if (!/\.(?:jpe?g|png|webp|gif|avif)$/i.test(url.pathname)) return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

function imageFilename(url, index, folder = 'ripterest', image = {}) {
  const pathname = new URL(url).pathname;
  const leaf = pathname.slice(pathname.lastIndexOf('/') + 1);
  const safeLeaf = leaf.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-140);
  let name = safeLeaf;
  if (image.title) {
    const extension = leaf.match(/\.(jpe?g|png|webp|gif|avif)$/i)[0];
    const pinId = String(image.pinUrl || '').match(/\/pin\/(\d+)/)?.[1];
    name = safeName(image.title, 'image') + '-' + (pinId || safeLeaf.slice(0, 16).replace(/\.[^.]+$/, '')) + extension;
  }
  return `${folder}/${String(index + 1).padStart(5, '0')}-${name}`;
}

function prepareImages(images, folder = 'ripterest') {
  if (!Array.isArray(images)) return [];
  const seen = new Set();
  const jobs = [];
  for (const image of images.slice(0, 10000)) {
    const url = validateImageUrl(image?.url);
    if (!url) continue;
    const key = new URL(url).pathname.replace(/^\/[^/]+\//, '/');
    if (seen.has(key)) continue;
    seen.add(key);
    const fallbackUrl = validateImageUrl(image.fallbackUrl);
    jobs.push({
      url,
      fallbackUrl: fallbackUrl !== url ? fallbackUrl : null,
      filename: imageFilename(url, jobs.length, folder, image),
      state: 'pending',
      attempt: 0,
      downloadId: null,
      error: null,
    });
  }
  return jobs;
}

function batchStatus(batch) {
  const count = (state) => batch.jobs.filter((job) => job.state === state).length;
  return {
    running: batch.running,
    total: batch.jobs.length,
    completed: count('complete'),
    failed: count('failed'),
    cancelled: count('cancelled'),
    pending: count('pending') + count('starting') + count('active'),
    errors: batch.jobs.filter((job) => job.state === 'failed').slice(0, 20)
      .map((job) => ({ filename: job.filename, error: job.error })),
  };
}

function installDownloadManager(api) {
  const storageKey = 'ripterest.downloads';
  const savedKey = 'ripterest.savedImages';
  const savedImages = new Map();
  let savedChanged = false;
  let badgeState = '';
  let batch = { running: false, startedAt: null, jobs: [] };
  let serial = Promise.resolve();

  function enqueue(work) {
    const result = serial.then(work);
    serial = result.catch((error) => console.error('ripterest downloads:', error));
    return result;
  }

  function imageKey(image) {
    return image.filename.slice(0, image.filename.lastIndexOf('/')) + '\n' + image.url;
  }

  function remember(job) {
    const key = imageKey(job);
    if (savedImages.has(key)) return;
    savedImages.set(key, { url: job.url, filename: job.filename });
    while (savedImages.size > 10000) savedImages.delete(savedImages.keys().next().value);
    savedChanged = true;
  }

  function status() {
    return { ...batchStatus(batch), savedImages: Array.from(savedImages.values()) };
  }

  async function updateBadge() {
    const current = batchStatus(batch);
    let text = '';
    let color = '#555555';
    let title = 'ripterest';
    if (current.total) {
      title = `ripterest: ${current.completed}/${current.total} images downloaded`;
      if (current.running) {
        text = current.pending > 999 ? '999+' : String(current.pending);
        color = '#285ca5';
        title += `, ${current.pending} remaining`;
      } else if (current.failed || current.cancelled) {
        text = '!';
        color = '#ad5200';
        title += `, ${current.failed} failed, ${current.cancelled} cancelled`;
      } else if (current.completed === current.total) {
        text = '✓';
        color = '#27844b';
      }
    }
    const next = JSON.stringify({ text, color, title });
    if (next === badgeState) return;
    try {
      await Promise.all([
        api.action.setBadgeText({ text }),
        api.action.setBadgeBackgroundColor({ color }),
        api.action.setTitle({ title })
      ]);
      badgeState = next;
    } catch (error) {
      console.error('ripterest badge:', error);
    }
  }

  async function save() {
    const changes = { [storageKey]: batch };
    if (savedChanged) changes[savedKey] = Array.from(savedImages.values());
    await api.storage.local.set(changes);
    savedChanged = false;
    await updateBadge();
  }

  function fail(job, error) {
    job.downloadId = null;
    if (job.attempt === 0 && job.fallbackUrl) {
      job.attempt = 1;
      job.state = 'pending';
    } else {
      job.state = 'failed';
      job.error = String(error || 'download interrupted');
    }
  }

  async function pump() {
    while (batch.running) {
      const active = batch.jobs.filter((job) => job.state === 'active').length;
      const job = batch.jobs.find((item) => item.state === 'pending');
      if (active >= 3 || !job) break;
      job.state = 'starting';
      // save the intent before calling the browser so a worker restart can recover it.
      await save();
      try {
        job.downloadId = await api.downloads.download({
          url: job.attempt ? job.fallbackUrl : job.url,
          filename: job.filename,
          conflictAction: 'uniquify',
          saveAs: false,
        });
        job.state = 'active';
      } catch (error) {
        fail(job, error.message);
      }
      await save();
    }
    if (!batch.jobs.some((job) => ['pending', 'starting', 'active'].includes(job.state))) {
      batch.running = false;
    }
    await save();
  }

  async function restore() {
    const settings = await api.storage.local.get([storageKey, savedKey]);
    for (const image of (settings[savedKey] || []).slice(-10000)) savedImages.set(imageKey(image), image);
    const stored = settings[storageKey];
    if (!stored || !Array.isArray(stored.jobs)) {
      await updateBadge();
      return;
    }
    batch = stored;
    for (const job of batch.jobs) if (job.state === 'complete') remember(job);
    if (!batch.running) {
      await save();
      return;
    }
    for (const job of batch.jobs) {
      if (!['starting', 'active'].includes(job.state)) continue;
      let downloads;
      if (Number.isInteger(job.downloadId)) {
        downloads = await api.downloads.search({ id: job.downloadId });
      } else {
        const filename = job.filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        downloads = await api.downloads.search({
          filenameRegex: filename,
          startedAfter: batch.startedAt,
          orderBy: ['-startTime'],
          limit: 1,
        });
      }
      const download = downloads[0];
      if (!download) {
        job.state = 'pending';
        job.downloadId = null;
      } else if (download.state === 'complete') {
        job.state = 'complete';
        job.downloadId = download.id;
        remember(job);
      } else if (download.state === 'interrupted') {
        fail(job, download.error);
      } else {
        job.state = 'active';
        job.downloadId = download.id;
      }
    }
    await pump();
  }

  enqueue(restore);

  api.downloads.onChanged.addListener((change) => {
    if (!['complete', 'interrupted'].includes(change.state?.current)) return;
    enqueue(async () => {
      const job = batch.jobs.find((item) => item.downloadId === change.id && item.state === 'active');
      if (!job) return;
      if (change.state.current === 'complete') {
        job.state = 'complete';
        remember(job);
      } else {
        fail(job, change.error?.current);
      }
      await pump();
    });
  });

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!['downloads.start', 'downloads.status', 'downloads.stop', 'downloads.pin', 'downloads.folder'].includes(message?.type)) return undefined;
    let pinSender = false;
    if (message.type === 'downloads.pin' && sender.tab && sender.frameId === 0) {
      try {
        const url = new URL(sender.url);
        const domains = api.runtime.getManifest().content_scripts[0].matches;
        pinSender = url.protocol === 'https:' && /^\/pin\/\d+(?:\/|$)/.test(url.pathname) && domains.some(pattern => {
          const domain = pattern.slice('https://*.'.length, -2);
          return url.hostname === domain || url.hostname.endsWith('.' + domain);
        });
      } catch {}
    }
    if (sender.id !== api.runtime.id || (sender.tab ? !pinSender : message.type === 'downloads.pin')) {
      sendResponse({ error: 'downloads must be requested from the extension popup' });
      return false;
    }
    enqueue(async () => {
      if (message.type === 'downloads.folder') {
        const settings = await api.storage.local.get(['downloadFolderMode', 'downloadFolderName']);
        return { folder: downloadFolder(settings, message.page) };
      }
      if (message.type === 'downloads.start') {
        if (batch.running) return { ...status(), error: 'a download batch is already running' };
        const settings = await api.storage.local.get(['downloadFolderMode', 'downloadFolderName']);
        const folder = downloadFolder(settings, message.page);
        const jobs = prepareImages(message.images, folder);
        if (!jobs.length) return { ...status(), error: 'no supported images selected' };
        const pending = jobs.filter(job => !savedImages.has(imageKey(job)));
        if (!pending.length) return status();
        batch = { running: true, startedAt: new Date().toISOString(), jobs: pending };
        await save();
        await pump();
      }
      if (message.type === 'downloads.pin') {
        const settings = await api.storage.local.get(['downloadFolderMode', 'downloadFolderName']);
        const jobs = prepareImages([message.image], downloadFolder(settings, { url: sender.url, title: message.pageTitle }));
        if (!jobs.length) return { error: 'no supported pin image found' };
        const saved = savedImages.get(imageKey(jobs[0]));
        if (saved) return { ...status(), filename: saved.filename, error: null };
        if (!batch.running) batch = { running: true, startedAt: new Date().toISOString(), jobs: [] };
        let job = batch.jobs.find(item => item.url === jobs[0].url && ['pending', 'starting', 'active'].includes(item.state));
        if (!job) {
          job = jobs[0];
          batch.jobs.push(job);
        }
        await save();
        await pump();
        return { ...status(), filename: job.filename, error: job.state === 'failed' ? job.error : null };
      }
      if (message.type === 'downloads.stop') {
        batch.running = false;
        const activeIds = [];
        for (const job of batch.jobs) {
          if (!['pending', 'starting', 'active'].includes(job.state)) continue;
          if (job.state === 'active') activeIds.push(job.downloadId);
          job.state = 'cancelled';
        }
        await save();
        await Promise.all(activeIds.map((id) => api.downloads.cancel(id).catch(() => {})));
      }
      return status();
    }).then(sendResponse, (error) => sendResponse({ ...status(), error: error.message }));
    return true;
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { safeName, pageFolder, downloadFolder, validateImageUrl, imageFilename, prepareImages, batchStatus, installDownloadManager };
}

if (typeof browser !== 'undefined' || typeof chrome !== 'undefined') {
  installDownloadManager(typeof browser !== 'undefined' ? browser : chrome);
}
