import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { version } from '../package.json';
import { publishDesktop } from '../scripts/release-publish.mjs';
import { temporaryDirectory } from './fixtures/temporary-directory';

const repo = 'Open-Power-Electronics/OpenPE';
const sha = 'a'.repeat(40);
const tag = 'v' + version;
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

async function fixture(t: TestContext) {
  const temp = await temporaryDirectory(t, 'release-publish');
  const env = {
    GITHUB_REPOSITORY: repo,
    GITHUB_REF: 'refs/heads/main',
    RUNNER_TEMP: temp,
    VERSION: version,
    SOURCE_SHA: sha,
    BUILD_RUN_ID: '123',
  };
  const assets: { name: string; state: string; size: number; digest: string }[] = [];
  const writes: string[] = [];
  let release: { draft: boolean; body: string } | undefined;
  const state = { target: '', corrupt: false, failUpload: false, verified: true };
  function gh(args: string[], input?: string) {
    if (args[0] === 'run') {
      assert.deepEqual(args.slice(1, 6), ['download', '123', '--repo', repo, '--name']);
      const folder = args[8];
      mkdirSync(folder);
      const names = args[6].endsWith('windows-x64')
        ? ['OpenPE-' + version + '-x64.exe']
        : args[6].endsWith('macos-arm64')
          ? ['OpenPE-' + version + '-arm64.dmg']
          : ['OpenPE-' + version + '.AppImage', 'openpe_' + version + '_amd64.deb'];
      for (const name of names)
        writeFileSync(path.join(folder, name), state.corrupt ? 'corrupt' : name);
      writeFileSync(
        path.join(folder, 'SHA256SUMS'),
        names.map((name) => hash(name) + '  ' + name + '\n').join(''),
      );
      return '';
    }
    if (args[0] === 'release') {
      assert.deepEqual(args.slice(1, 5), ['upload', tag, '--repo', repo]);
      writes.push('upload');
      for (const file of args.slice(5)) {
        const bytes = readFileSync(file);
        assets.push({
          name: path.basename(file),
          state: 'uploaded',
          size: bytes.length,
          digest: 'sha256:' + hash(bytes),
        });
        if (state.failUpload) throw new Error('Interrupted');
      }
      return '';
    }
    const route = args[1].slice(('repos/' + repo + '/').length).split('?')[0];
    const method = args[3];
    if (method !== 'GET') writes.push(method + ' ' + route);
    const body = input && JSON.parse(input);
    switch (route) {
      case 'actions/runs/123':
        return JSON.stringify({
          path: '.github/workflows/release-build.yml',
          head_branch: 'main',
          head_sha: sha,
          head_repository: { full_name: repo },
          event: 'workflow_dispatch',
          conclusion: 'success',
          html_url: 'https://github.com/' + repo + '/actions/runs/123',
        });
      case 'actions/runs/123/jobs':
        return JSON.stringify({
          jobs: [
            {
              name: 'Verify the four uploaded installers',
              conclusion: state.verified ? 'success' : 'skipped',
            },
          ],
        });
      case 'actions/workflows/ci.yml/runs':
        return JSON.stringify({ workflow_runs: [{ head_sha: sha, conclusion: 'success' }] });
      case 'git/matching-refs/tags/' + tag:
        return JSON.stringify(
          state.target ? [{ ref: 'refs/tags/' + tag, object: { type: 'tag', sha: 'object' } }] : [],
        );
      case 'git/tags/object':
        return JSON.stringify({ object: { type: 'commit', sha: state.target } });
      case 'git/tags':
        assert.equal(body.object, sha);
        return JSON.stringify({ sha: 'object' });
      case 'git/refs':
        assert.deepEqual(body, { ref: 'refs/tags/' + tag, sha: 'object' });
        state.target = sha;
        return '{}';
      case 'releases/latest':
        return JSON.stringify(release?.draft === false ? release : { tag_name: 'v0.0.1' });
      case 'contents/docs/releases/' + tag + '.md':
        return JSON.stringify({
          content: Buffer.from('# OpenPE ' + tag + '\n[Guide](../README.md)').toString('base64'),
        });
      case 'releases':
        if (method === 'GET') return JSON.stringify(release ? [release] : []);
        assert.equal(body.draft, true);
        release = { ...body, id: 1, assets, html_url: 'https://example.invalid/release' };
        return JSON.stringify(release);
      case 'releases/1':
        if (method === 'PATCH') {
          assert.deepEqual(body, { draft: false, make_latest: 'true' });
          assert.equal(assets.length, 4);
          assert.ok(release);
          release.draft = false;
        }
        return JSON.stringify(release);
      default:
        throw new Error('Unexpected request ' + route);
    }
  }
  return {
    env,
    state,
    assets,
    writes,
    run: () => publishDesktop(env, gh),
    notes: () => release?.body,
  };
}

test('publication resumes a partial draft, checks all four assets and leaves published releases untouched', async (t) => {
  const f = await fixture(t);
  f.state.failUpload = true;
  await assert.rejects(f.run(), /Interrupted/);
  assert.equal(f.assets.length, 1);
  f.state.failUpload = false;
  await f.run();
  assert.deepEqual(f.writes, [
    'POST git/tags',
    'POST git/refs',
    'POST releases',
    'upload',
    'upload',
    'PATCH releases/1',
  ]);
  assert.ok(f.notes()?.includes('/blob/' + tag + '/docs/README.md'));
  for (const asset of f.assets) assert.ok(f.notes()?.includes(asset.digest.slice(7)));
  f.writes.length = 0;
  await f.run();
  f.assets[0].digest = 'sha256:' + '0'.repeat(64);
  await assert.rejects(f.run(), /OpenPE-/);
  assert.deepEqual(f.writes, []);
});

test('wrong commit, skipped verification, corrupt installers and tag conflicts fail before writes', async (t) => {
  const f = await fixture(t);
  f.env.SOURCE_SHA = 'b'.repeat(40);
  await assert.rejects(f.run(), /strictly equal/);
  f.env.SOURCE_SHA = sha;
  f.state.verified = false;
  await assert.rejects(f.run(), /Missing installer verification/);
  f.state.verified = true;
  f.state.corrupt = true;
  await assert.rejects(f.run(), /checksum mismatch/);
  f.state.corrupt = false;
  f.state.target = 'b'.repeat(40);
  await assert.rejects(f.run(), /another commit/);
  assert.deepEqual(f.writes, []);
});
