// Electron net.fetch rejects manual redirects. Return the target to the TI
// archive or Toshiba lookup validator without allowing Chromium to follow it.
function fetchModelRedirect(net, url, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const request = net.request({
      url,
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      headers: { 'Cache-Control': 'no-store' },
    });
    let body;
    // Electron can close the outgoing request before delivering the redirect
    // or incoming data. Keep cancellation live until the transfer itself ends.
    const release = () => signal.removeEventListener('abort', abort);
    const fail = (error) => {
      release();
      body?.error(error);
      body = undefined;
      reject(error);
    };
    const abort = () => {
      fail(signal.reason);
      request.abort();
    };
    signal.addEventListener('abort', abort, { once: true });
    request.on('error', fail);
    request.once('redirect', (status, _method, location) => {
      release();
      try {
        if (
          ![301, 302, 303, 307, 308].includes(status) ||
          typeof location !== 'string' ||
          !location
        )
          throw new Error('Invalid model redirect.');
        resolve(new Response(null, { status, headers: { location } }));
      } catch (error) {
        fail(error);
      } finally {
        request.abort();
      }
    });
    request.once('response', (response) => {
      response.on('error', fail);
      const status = response.statusCode;
      if (!Number.isInteger(status) || status < 200 || status > 599) {
        fail(new Error('Invalid model transfer status.'));
        request.abort();
        return;
      }
      if (status !== 200) {
        release();
        resolve(new Response(null, { status }));
        request.abort();
        return;
      }
      const stream = new ReadableStream({
        start(controller) {
          body = controller;
          response.on('data', (chunk) => {
            if (body) controller.enqueue(chunk);
          });
          response.once('end', () => {
            release();
            body?.close();
            body = undefined;
          });
          response.once('aborted', () => fail(new Error('Model transfer interrupted.')));
        },
        cancel() {
          release();
          body = undefined;
          request.abort();
        },
      });
      resolve(new Response(stream, { status }));
    });
    try {
      request.end();
    } catch (error) {
      fail(error);
    }
  });
}

module.exports = { fetchModelRedirect };
