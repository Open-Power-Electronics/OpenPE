import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdtemp, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseInstallers } from './release-artifacts.mjs';

const repo = 'Open-Power-Electronics/OpenPE';
const url = 'https://github.com/' + repo;
const platforms = [
  ['windows-x64', 'win32-x64'],
  ['macos-arm64', 'darwin-arm64'],
  ['linux-x64', 'linux-x64'],
];

function github(args, input) {
  return execFileSync('gh', args, {
    input,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
}

async function verifyBundle(folder, names) {
  assert.deepEqual((await readdir(folder)).sort(), [...names, 'SHA256SUMS'].sort());
  const files = [];
  for (const name of names) {
    const file = path.join(folder, name);
    const info = await lstat(file);
    assert.ok(info.isFile() && info.size > 0 && info.size < 2 ** 31, 'Invalid installer ' + name);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    files.push({ name, file, size: info.size, sha256: hash.digest('hex') });
  }
  const manifest = path.join(folder, 'SHA256SUMS');
  const info = await lstat(manifest);
  assert.ok(info.isFile() && info.size < 1024);
  const sums = files.map(({ name, sha256 }) => sha256 + '  ' + name + '\n').join('');
  assert.equal(await readFile(manifest, 'utf8'), sums, 'Installer checksum mismatch');
  return files;
}

function checkRelease(release, identity, files) {
  for (const [key, value] of Object.entries(identity)) assert.equal(release[key], value, key);
  const missing = new Map(files.map((file) => [file.name, file]));
  for (const asset of release.assets) {
    const file = missing.get(asset.name);
    assert.ok(file, 'Unexpected or duplicate asset ' + asset.name);
    assert.equal(asset.state, 'uploaded');
    assert.equal(asset.size, file.size);
    assert.equal(asset.digest, 'sha256:' + file.sha256, asset.name);
    missing.delete(asset.name);
  }
  for (const { name, sha256 } of files) {
    assert.ok(
      release.body.split('\n').some((line) => line.includes(name) && line.includes(sha256)),
      'Check notes for ' + name,
    );
  }
  return [...missing.values()];
}

export async function publishDesktop(env, gh = github) {
  const { VERSION: version, BUILD_RUN_ID: runId, SOURCE_SHA: sha } = env;
  assert.equal(env.GITHUB_REPOSITORY, repo);
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.match(runId, /^[1-9]\d*$/);
  assert.match(sha, /^[0-9a-f]{40}$/);
  // Reuse the build's version checks and host-specific installer names.
  const bundles = platforms.map(([platform, host]) => ({
    name: 'OpenPE-' + version + '-' + platform,
    names: releaseInstallers(version, platform, host),
  }));
  function api(route, method = 'GET', body) {
    const args = ['api', 'repos/' + repo + '/' + route, '--method', method];
    if (body) args.push('--input', '-');
    return JSON.parse(gh(args, JSON.stringify(body)));
  }

  const run = api('actions/runs/' + runId);
  assert.equal(run.path, '.github/workflows/release-build.yml');
  assert.equal(run.event, 'workflow_dispatch');
  assert.equal(run.head_branch, 'main');
  assert.equal(run.head_repository.full_name, repo);
  assert.equal(run.head_sha, sha);
  assert.equal(run.conclusion, 'success');
  const { jobs } = api('actions/runs/' + runId + '/jobs');
  assert.ok(
    jobs.some(
      (job) => job.name === 'Verify the four uploaded installers' && job.conclusion === 'success',
    ),
    'Missing installer verification',
  );
  const ci = api('actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=' + sha);
  assert.ok(
    ci.workflow_runs.some((r) => r.head_sha === sha && r.conclusion === 'success'),
    'Missing successful push CI',
  );

  // Never check out or execute code from the selected build or its artifacts.
  const temp = await mkdtemp(path.join(env.RUNNER_TEMP, 'openpe-release-'));
  const files = [];
  for (const { name, names } of bundles) {
    const folder = path.join(temp, name);
    gh(['run', 'download', runId, '--repo', repo, '--name', name, '--dir', folder]);
    files.push(...(await verifyBundle(folder, names)));
  }

  const tag = 'v' + version;
  const identity = {
    tag_name: tag,
    target_commitish: sha,
    name: 'OpenPE ' + version,
    prerelease: false,
  };
  function checkTag() {
    const ref = api('git/matching-refs/tags/' + tag).find((r) => r.ref === 'refs/tags/' + tag);
    if (!ref) return false;
    const target =
      ref.object.type === 'tag' ? api('git/tags/' + ref.object.sha).object : ref.object;
    assert.equal(target.type, 'commit');
    assert.equal(target.sha, sha, 'Tag points to another commit');
    return true;
  }
  const releases = api('releases?per_page=100');
  const matching = releases.filter((r) => r.tag_name === tag);
  assert.ok(matching.length <= 1, 'Multiple releases for ' + tag);
  let release = matching[0];
  const tagged = checkTag();
  if (release) {
    const missing = checkRelease(release, identity, files);
    if (!release.draft) {
      assert.ok(tagged && !missing.length, 'Incomplete published release');
      console.log('Verified existing release', release.html_url);
      return;
    }
  }

  const latest = api('releases/latest');
  assert.match(latest.tag_name, /^v\d+\.\d+\.\d+$/);
  assert.ok(
    tag.localeCompare(latest.tag_name, 'en', { numeric: true }) > 0,
    'Expected a newer release',
  );
  const notesPath = 'docs/releases/' + tag + '.md';
  const notes = api('contents/' + notesPath + '?ref=' + sha);
  const base = url + '/blob/' + tag + '/' + notesPath;
  const markdown = Buffer.from(notes.content, 'base64').toString('utf8').trim();
  assert.ok(markdown.startsWith('# OpenPE ' + tag + '\n'), 'Unexpected release notes');
  const links = files.map(
    ({ name, sha256 }) => `| [${name}](${url}/releases/download/${tag}/${name}) | \`${sha256}\` |`,
  );
  const body = [
    markdown.replace(/\]\((\.\.?\/[^)]+)\)/g, (_, link) => '](' + new URL(link, base).href + ')'),
    '## SHA-256',
    ['| Installer | SHA-256 |', '| --- | --- |', ...links].join('\n'),
    `[Verified build](${run.html_url}) · [Source commit](${url}/commit/${sha})`,
  ].join('\n\n');

  if (!tagged) {
    const object = api('git/tags', 'POST', {
      tag,
      message: identity.name,
      object: sha,
      type: 'commit',
    });
    api('git/refs', 'POST', { ref: 'refs/tags/' + tag, sha: object.sha });
  }
  assert.ok(checkTag());
  release ??= api('releases', 'POST', { ...identity, body, draft: true });
  const missing = checkRelease(release, identity, files);
  if (missing.length) {
    gh(['release', 'upload', tag, '--repo', repo, ...missing.map((file) => file.file)]);
  }
  const route = 'releases/' + release.id;
  const draft = api(route);
  assert.ok(draft.draft && checkTag());
  assert.equal(checkRelease(draft, identity, files).length, 0);
  const published = api(route, 'PATCH', { draft: false, make_latest: 'true' });
  assert.equal(published.draft, false);
  assert.equal(checkRelease(published, identity, files).length, 0);
  assert.equal(api('releases/latest').id, published.id);
  console.log('Published', published.html_url);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await publishDesktop(process.env);
}
