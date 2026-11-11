/* global browser, chrome */

if (typeof importScripts === 'function') importScripts('cleanup-network.js');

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

function imageFilename(url, index) {
  const pathname = new URL(url).pathname;
  const leaf = pathname.slice(pathname.lastIndexOf('/') + 1);
  const safeName = leaf.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-140);
  return `ripterest/${String(index + 1).padStart(5, '0')}-${safeName}`;
}

function prepareImages(images) {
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
      filename: imageFilename(url, jobs.length),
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
  let batch = { running: false, startedAt: null, jobs: [] };
  let serial = Promise.resolve();

  function enqueue(work) {
    const result = serial.then(work);
    serial = result.catch((error) => console.error('ripterest downloads:', error));
    return result;
  }

  async function save() {
    await api.storage.local.set({ [storageKey]: batch });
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
    const stored = (await api.storage.local.get(storageKey))[storageKey];
    if (!stored || !Array.isArray(stored.jobs)) return;
    batch = stored;
    if (!batch.running) return;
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
      if (change.state.current === 'complete') job.state = 'complete';
      else fail(job, change.error?.current);
      await pump();
    });
  });

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!['downloads.start', 'downloads.status', 'downloads.stop'].includes(message?.type)) return undefined;
    // only extension pages may create or control download batches.
    if (sender.id !== api.runtime.id || sender.tab) {
      sendResponse({ error: 'downloads must be requested from the extension popup' });
      return false;
    }
    enqueue(async () => {
      if (message.type === 'downloads.start') {
        if (batch.running) return { ...batchStatus(batch), error: 'a download batch is already running' };
        const jobs = prepareImages(message.images);
        if (!jobs.length) return { ...batchStatus(batch), error: 'no supported images selected' };
        batch = { running: true, startedAt: new Date().toISOString(), jobs };
        await save();
        await pump();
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
      return batchStatus(batch);
    }).then(sendResponse, (error) => sendResponse({ ...batchStatus(batch), error: error.message }));
    return true;
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { validateImageUrl, imageFilename, prepareImages, batchStatus, installDownloadManager };
}

if (typeof browser !== 'undefined' || typeof chrome !== 'undefined') {
  installDownloadManager(typeof browser !== 'undefined' ? browser : chrome);
}
