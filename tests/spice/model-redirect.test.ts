import assert from 'node:assert/strict';
import { EventEmitter, getEventListeners } from 'node:events';
import { createRequire } from 'node:module';
import test from 'node:test';
import { downloadTiModelArchive } from '../../server/ti-models.mjs';

const require = createRequire(import.meta.url);
const { fetchModelRedirect } = require('../../plugins/spice-simulation/electron/model-fetch.cjs');

function transport() {
  const calls: string[] = [];
  let aborted = 0;
  const request = Object.assign(new EventEmitter(), {
    end() {},
    abort() {
      aborted++;
      request.emit('close');
    },
  });
  const network = {
    request(options: { url: string }) {
      assert.deepEqual(options, {
        url: options.url,
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        headers: { 'Cache-Control': 'no-store' },
      });
      calls.push(options.url);
      return request;
    },
  };
  const fetcher = (url: string, options: { signal: AbortSignal }): Promise<Response> =>
    fetchModelRedirect(network, url, options.signal);
  return { calls, request, fetcher, aborted: () => aborted };
}

test('Electron manual transfer stops at a redirect and TI checks its origin before another request', async () => {
  const { calls, request, fetcher, aborted } = transport();
  const { signal } = new AbortController();
  const archive = downloadTiModelArchive('SNVM921', signal, fetcher);
  request.emit('close');
  request.emit('redirect', 302, 'GET', 'https://www.ti.com.example.test/tracker');
  await assert.rejects(archive, /outside the approved source/);
  assert.deepEqual(calls, ['https://www.ti.com/lit/zip/SNVM921']);
  assert.equal(aborted(), 1);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  const invalid = transport();
  const pending = invalid.fetcher(calls[0], { signal });
  invalid.request.emit('redirect', 302, 'GET', 'invalid\r\nheader');
  await assert.rejects(pending);
  assert.equal(invalid.aborted(), 1);
});

test('manual transfer streams the exact bytes and cancels early or interrupted reads', async () => {
  const url = 'https://www.ti.com/lit/zip/SNVM921';
  const complete = transport();
  const controller = new AbortController();
  const response = complete.fetcher(url, controller);
  const input = Object.assign(new EventEmitter(), { statusCode: 200 });
  complete.request.emit('close');
  complete.request.emit('response', input);
  const pending = (await response).arrayBuffer();
  input.emit('data', Buffer.from([1, 2]));
  input.emit('data', Buffer.from([255]));
  input.emit('end');
  assert.deepEqual(Buffer.from(await pending), Buffer.from([1, 2, 255]));
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  for (const phase of ['before', 'after', 'cancel', 'interrupted']) {
    const client = transport();
    const controller = new AbortController();
    const response = client.fetcher(url, controller);
    client.request.emit('close');
    if (phase === 'before') {
      controller.abort();
      await assert.rejects(response, { name: 'AbortError' });
    } else {
      const input = Object.assign(new EventEmitter(), { statusCode: 200 });
      client.request.emit('response', input);
      const reply = await response;
      if (phase === 'interrupted') {
        const pending = reply.arrayBuffer();
        input.emit('aborted');
        await assert.rejects(pending, /interrupted/);
      } else if (phase === 'cancel') await reply.body!.cancel();
      else {
        const pending = reply.arrayBuffer();
        controller.abort();
        await assert.rejects(pending, { name: 'AbortError' });
      }
    }
    assert.equal(client.aborted(), phase === 'interrupted' ? 0 : 1);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  }
});
