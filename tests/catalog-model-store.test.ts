import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readCatalogModel } from '../server/catalog-model-store.mjs';

test('a manufacturer may relocate its pinned library on its own origin; returned bytes must still match', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-catalog-model-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const signal = new AbortController().signal;
  const requests: string[] = [];
  const fake = async (url: string | URL | Request) => {
    requests.push(String(url));
    return requests.length === 1
      ? Response.redirect('https://www.infineon.com/assets/irf5210.spi', 302)
      : new Response('different bytes');
  };
  await assert.rejects(readCatalogModel('catalog-irf5210', dir, signal, fake), /digest differs/);
  assert.equal(requests.length, 2);
  let calls = 0;
  await assert.rejects(
    readCatalogModel('catalog-irf5210', dir, signal, async () => {
      calls++;
      return Response.redirect('https://other.example/model', 302);
    }),
    /approved manufacturer origin/,
  );
  assert.equal(calls, 1);
});
