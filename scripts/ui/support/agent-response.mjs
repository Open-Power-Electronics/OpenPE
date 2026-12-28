import { readFile } from 'node:fs/promises';
import { buildRendererFixture } from '../../test-support/renderer.mjs';

export async function buildAgentResponse({ math = false } = {}) {
  const mount = await buildRendererFixture({
    entry: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import Response from './components/agent/AgentResponse';

      function Fixture() {
        const [text, setText] = useState('Ready.');
        const [active, setActive] = useState(true);
        window.setReply = setText;
        window.setVisible = setActive;
        window.reply = text;
        return (
          <article className="message assistant" hidden={!active}>
            <Response text={text} active={active} />
          </article>
        );
      }
      createRoot(document.getElementById('root')).render(
        <React.StrictMode><Fixture /></React.StrictMode>
      );
    `,
    layoutStyles: false,
    frameCss:
      'html,body{height:auto;overflow:auto}.chat-panel{width:100%;max-width:640px;padding:16px;margin:auto}' +
      (math ? '' : '.message.assistant[hidden]{display:none}'),
  });
  return async (page) => {
    await mount(page);
    return (text) => page.evaluate((text) => window.setReply(text), text);
  };
}

// Exercise the same stylesheet, face declarations and local font bytes as Next.
export async function prepareMathPage(page) {
  await page.route('**/*', async (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== 'http://localhost') return route.abort();
    if (/^\/node_modules\/katex\/dist\/fonts\/KaTeX_[\w-]+\.woff2$/.test(pathname))
      return route.fulfill({ contentType: 'font/woff2', body: await readFile('.' + pathname) });
    if (pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<main class="chat-panel"><div id="root"></div></main>',
      });
    return route.abort();
  });
  await page.goto('http://localhost/');
  await page.addStyleTag({ content: await readFile('app/katex.generated.css', 'utf8') });
}
