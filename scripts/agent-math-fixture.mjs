import { readFile } from 'node:fs/promises';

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
  for (const file of ['app/katex.generated.css', 'app/globals.css', 'app/workspace.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
}
