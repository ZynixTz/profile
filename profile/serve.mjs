// Local preview: shows every card in light and dark at GitHub's README width.
//   npm run preview                  -> http://localhost:4173
//   node profile/serve.mjs --embed out.html  -> writes one self-contained HTML file and exits
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLayout } from './layout.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const config = JSON.parse(await readFile(resolve(here, 'config.json'), 'utf8'));
const README_WIDTH = 830;

async function buildPreview({ embed = false } = {}) {
  const rows = buildLayout(config);
  const src = async (id, theme) => {
    const file = resolve(here, 'cards', `${id}-${theme}.svg`);
    if (!embed) return `/profile/cards/${id}-${theme}.svg`;
    return 'data:image/svg+xml;base64,' + (await readFile(file)).toString('base64');
  };
  const frame = async (theme) => {
    let html = '';
    for (const row of rows) {
      html += '<p align="center">';
      for (const card of row) {
        const img = `<img src="${await src(card.id, theme)}" alt="${card.alt.replace(/"/g, '&quot;')}" width="${card.width}">`;
        html += card.href ? `<a href="${card.href}" target="_blank" rel="noreferrer">${img}</a>` : img;
      }
      html += '</p>\n';
    }
    return html;
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Profile preview</title>
<style>
  body{margin:0;padding:24px 16px 48px;font:14px/1.5 ui-monospace,Menlo,Consolas,monospace;background:#6e7681;color:#fff}
  h1{font-size:16px;margin:0 0 4px;text-align:center}
  .note{text-align:center;opacity:.85;margin:0 0 20px}
  .wrap{display:flex;flex-wrap:wrap;gap:24px;justify-content:center;align-items:flex-start}
  .col{width:${README_WIDTH}px;max-width:100%}
  .col>h2{font-size:13px;margin:0 0 8px;text-align:center;font-weight:600}
  .frame{box-sizing:border-box;padding:16px;border:1px solid;border-radius:6px}
  .frame.light{background:#fff;border-color:#d0d7de}
  .frame.dark{background:#0d1117;border-color:#30363d}
  .frame p{margin:0 0 16px;text-align:center;font-size:0;line-height:0}
  .frame p:last-child{margin-bottom:0}
  .frame img{vertical-align:top;max-width:100%}
  .frame a{display:inline}
</style></head><body>
<h1>Profile README preview</h1>
<p class="note">Shown at ${README_WIDTH}px, about the width of a GitHub README. Cards loop every 10 to 14 seconds.</p>
<div class="wrap">
  <div class="col"><h2>Light mode</h2><div class="frame light">
${await frame('light')}  </div></div>
  <div class="col"><h2>Dark mode</h2><div class="frame dark">
${await frame('dark')}  </div></div>
</div>
</body></html>`;
}

const embedAt = process.argv.indexOf('--embed');
if (embedAt > -1) {
  const out = resolve(process.argv[embedAt + 1] ?? 'preview.html');
  await writeFile(out, await buildPreview({ embed: true }));
  console.log(`Wrote ${out}`);
  process.exit(0);
}

const types = { '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.md': 'text/markdown' };
const port = Number(process.env.PORT) || 4173;
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'content-type': types['.html'] });
      return res.end(await buildPreview());
    }
    const file = normalize(resolve(root, '.' + decodeURIComponent(url.pathname)));
    if (!file.startsWith(resolve(here, 'cards'))) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}).listen(port, () => console.log(`Preview: http://localhost:${port}`));
