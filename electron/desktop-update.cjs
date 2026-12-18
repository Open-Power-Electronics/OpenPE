const { createHash } = require('node:crypto');
const { createReadStream, unlinkSync, rmdirSync } = require('node:fs');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');

const repository = 'Open-Power-Electronics/OpenPE';
const releaseApi = `https://api.github.com/repos/${repository}/releases?per_page=30`;
const releaseDownloads = `https://github.com/${repository}/releases/download`;
const assetOrigin = 'https://release-assets.githubusercontent.com';
const maxReleaseBytes = 1024 * 1024;
const maxPackageBytes = 2 * 1024 * 1024 * 1024 - 1;
const checkTimeout = 8000;
const downloadTimeout = 60 * 60 * 1000;
const installErrors = new Map([
  ['OPENPE_DEBIAN_UPDATE_AUTH_CANCELLED', 'Authorization cancelled.'],
  [
    'OPENPE_DEBIAN_UPDATE_AUTH_UNAVAILABLE',
    'Administrator authorization failed. Check your PolicyKit agent.',
  ],
]);

function versionParts(version) {
  if (typeof version !== 'string' || version.length > 50) return null;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if (!match || match[0] !== version) return null;
  const parts = match.slice(1).map(Number);
  return parts.every(Number.isSafeInteger) ? parts : null;
}

function uploadedAsset(release, name) {
  const item = release.assets.find((asset) => asset?.state === 'uploaded' && asset.name === name);
  if (
    !item ||
    !Number.isSafeInteger(item.size) ||
    item.size < 1 ||
    item.size > maxPackageBytes ||
    typeof item.digest !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/.test(item.digest) ||
    item.digest.length !== 71
  )
    return null;
  return {
    name,
    url: `${releaseDownloads}/${release.tag_name}/${name}`,
    size: item.size,
    hash: item.digest.slice(7),
  };
}

function newerRelease(releases, installed, installer) {
  if (!Array.isArray(releases)) return null;
  let latest = null;
  let best = installed;
  for (const release of releases) {
    if (release?.draft !== false || typeof release.tag_name !== 'string') continue;
    const tag = release.tag_name;
    if (!tag.startsWith('v') || !Array.isArray(release.assets)) continue;
    const version = tag.slice(1);
    const parts = versionParts(version);
    if (!parts) continue;
    const changed = parts.findIndex((part, index) => part !== best[index]);
    if (changed === -1 || parts[changed] < best[changed]) continue;
    const asset = uploadedAsset(release, installer.assetName(version));
    if (!asset) continue;
    best = parts;
    latest = { version, asset };
  }
  return latest;
}

async function downloadAsset(fetcher, asset, signal, onChunk) {
  let url = asset.url;
  const options = { credentials: 'omit', cache: 'no-store', signal };
  let response = await fetcher(url, { ...options, redirect: 'manual' });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const target = response.headers.get('location');
    await response.body?.cancel();
    const redirect = target && new URL(target);
    if (
      !redirect ||
      redirect.origin !== assetOrigin ||
      redirect.username ||
      redirect.password ||
      redirect.hash
    )
      throw new Error('Invalid release asset redirect.');
    url = redirect.href;
    response = await fetcher(url, { ...options, redirect: 'error' });
  }
  if (response.status !== 200 || response.redirected || (response.url && response.url !== url)) {
    await response.body?.cancel();
    throw new Error('Could not read the release asset.');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Empty release asset.');
  const hash = createHash('sha256');
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > asset.size) throw new Error('Release asset exceeds its declared size.');
      hash.update(value);
      await onChunk(value, size);
    }
    signal.throwIfAborted();
    if (size !== asset.size || hash.digest('hex') !== asset.hash)
      throw new Error('Release asset integrity check failed.');
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

async function removeDownload(stage) {
  await fs.unlink(stage.file).catch(() => {});
  await fs.rmdir(stage.directory).catch(() => {});
}

async function stageDownload(fetcher, asset, signal, onProgress) {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'openpe-update-'));
  const stage = { directory, file: path.join(directory, asset.name) };
  try {
    const file = await fs.open(stage.file, 'wx', 0o600);
    try {
      await downloadAsset(fetcher, asset, signal, async (bytes, length) => {
        await file.writeFile(bytes);
        onProgress(Math.min(99, Math.floor((length * 100) / asset.size)));
      });
      await file.sync();
    } finally {
      await file.close();
    }
    signal.throwIfAborted();
    return stage;
  } catch (error) {
    await removeDownload(stage);
    throw error;
  }
}

async function verifyStagedFile(file, asset, signal) {
  const info = await fs.lstat(file);
  if (!info.isFile() || info.size !== asset.size) throw new Error('The staged update changed.');
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(file, { signal })) {
    size += chunk.length;
    if (size > asset.size) throw new Error('The staged update changed.');
    hash.update(chunk);
  }
  signal.throwIfAborted();
  if (size !== asset.size || hash.digest('hex') !== asset.hash)
    throw new Error('The staged update changed.');
}

function createDesktopUpdate({ installedVersion, installer, fetcher, onChange }) {
  const shutdown = new AbortController();
  let offer = null;
  let update = null;
  let staged = null;
  let pending = false;
  let handedOff = false;
  function publish(phase, detail) {
    update = Object.freeze({ version: offer.version, phase, ...detail });
    onChange(update);
  }

  return {
    status: () => update,
    async check() {
      const installed = versionParts(installedVersion);
      if (!installed || !installer || shutdown.signal.aborted) return;
      const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(checkTimeout)]);
      try {
        const { readCatalogBytes } = await import('../server/online-library-fetch.mjs');
        const bytes = await readCatalogBytes(
          'GitHub',
          fetcher,
          releaseApi,
          {
            cache: 'no-store',
            headers: {
              Accept: 'application/vnd.github+json',
              'X-GitHub-Api-Version': '2026-03-10',
            },
          },
          maxReleaseBytes,
          signal,
        );
        offer = newerRelease(JSON.parse(bytes.toString('utf8')), installed, installer);
      } catch {
        // A failed check leaves the rail quiet. The next launch checks again.
        return;
      }
      if (offer && !signal.aborted) publish('available');
    },
    async start(requestRestart) {
      if (!update || shutdown.signal.aborted) throw new Error('No OpenPE update is available.');
      if (pending || update.phase === 'restarting') return;
      pending = true;
      try {
        if (!staged) {
          publish('downloading', { progress: 0 });
          const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(downloadTimeout)]);
          try {
            staged = await stageDownload(fetcher, offer.asset, signal, (progress) => {
              if (update.progress !== progress) publish('downloading', { progress });
            });
          } catch {
            if (!shutdown.signal.aborted)
              publish('available', {
                error: 'Could not download or verify the update.',
              });
            return;
          }
        }
        if (shutdown.signal.aborted) {
          await removeDownload(staged);
          staged = null;
          return;
        }
        publish('restarting');
        try {
          if (requestRestart()) return;
        } catch {
          // The originating renderer may have been replaced during download.
        }
        publish('ready');
      } finally {
        pending = false;
      }
    },
    deferRestart() {
      if (update?.phase === 'restarting') publish('ready');
    },
    async install() {
      if (update?.phase !== 'restarting' || !staged || shutdown.signal.aborted)
        throw new Error('The OpenPE update is not ready.');
      try {
        await verifyStagedFile(staged.file, offer.asset, shutdown.signal);
      } catch {
        await removeDownload(staged);
        staged = null;
        publish('available', {
          error: 'The verified download changed.',
        });
        throw new Error(update.error);
      }
      try {
        await installer.install(staged.file, offer.version, {
          sha256: offer.asset.hash,
          size: offer.asset.size,
          signal: shutdown.signal,
        });
        handedOff = true;
      } catch (error) {
        publish('ready', {
          error: installErrors.get(error?.code) ?? 'Could not complete the update.',
        });
        throw new Error(update.error);
      }
    },
    close() {
      shutdown.abort();
      if (!staged || (handedOff && installer.retainsDownload)) return;
      try {
        unlinkSync(staged.file);
        rmdirSync(staged.directory);
      } catch {
        // Closing the app must not depend on temporary-file cleanup.
      }
    },
  };
}

module.exports = { createDesktopUpdate };
