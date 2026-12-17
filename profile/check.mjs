// Checks that every generated card is valid XML, follows GitHub's SVG-as-image rules, and is referenced in README.md.
import { readFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { allCardIds } from './layout.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const config = JSON.parse(await readFile(resolve(here, 'config.json'), 'utf8'));
const dir = resolve(here, 'cards');
const files = (await readdir(dir)).filter((f) => f.endsWith('.svg')).sort();
const problems = [];

const expected = allCardIds(config).flatMap((id) => [`${id}-light.svg`, `${id}-dark.svg`]);
for (const f of expected) if (!files.includes(f)) problems.push(`${f}: missing`);

const banned = [
  [/<script/i, 'contains <script>'],
  [/\son[a-z]+\s*=/i, 'contains an event handler attribute'],
  [/<foreignObject/i, 'contains <foreignObject>'],
  [/<image[\s>]/i, 'contains <image> (no outside files)'],
  [/<a[\s>]/i, 'contains a link (SVG cards cannot be clickable)'],
  [/(?:xlink:)?href\s*=/i, 'contains an href'],
  [/url\(\s*['"]?https?:/i, 'loads an outside file with url(http...)'],
  [/@import/i, 'uses @import'],
  [/:hover/i, 'uses :hover'],
];
const required = [
  [/@font-face/, 'no embedded font'],
  [/data:font\/woff2;base64,/, 'font is not base64'],
  [/@keyframes/, 'no CSS keyframes'],
  [/prefers-reduced-motion/, 'no reduced-motion rule'],
  [/<title>/, 'no <title>'],
  [/viewBox="0 0 \d+ \d+"/, 'no viewBox'],
];

let hasXmllint = true;
try {
  execFileSync('xmllint', ['--version'], { stdio: 'pipe' });
} catch {
  hasXmllint = false;
  console.log('xmllint not found: relying on the sharp/librsvg parse for XML validity.');
}

let bytes = 0;
for (const f of files) {
  const p = resolve(dir, f);
  const svg = await readFile(p, 'utf8');
  bytes += svg.length;
  if (hasXmllint) {
    try {
      execFileSync('xmllint', ['--noout', p], { stdio: 'pipe' });
    } catch (e) {
      problems.push(`${f}: invalid XML: ${String(e.stderr ?? e.message).split('\n')[0]}`);
      continue;
    }
  }
  for (const [re, msg] of banned) if (re.test(svg)) problems.push(`${f}: ${msg}`);
  for (const [re, msg] of required) if (!re.test(svg)) problems.push(`${f}: ${msg}`);
  if (svg.length > 400_000) problems.push(`${f}: larger than 400 KB (${Math.round(svg.length / 1024)} KB)`);
  try {
    await sharp(Buffer.from(svg)).metadata();
  } catch (e) {
    problems.push(`${f}: cannot be rasterised: ${e.message}`);
  }
}

const readme = await readFile(resolve(root, 'README.md'), 'utf8');
const imgs = readme.match(/<img [^>]*>/g) ?? [];
if (imgs.length !== allCardIds(config).length) problems.push(`README.md: expected ${allCardIds(config).length} images, found ${imgs.length}`);
for (const tag of imgs) if (!/alt="[^"]+"/.test(tag)) problems.push(`README.md: image without alt text: ${tag.slice(0, 60)}`);
if (!readme.includes('prefers-color-scheme: dark')) problems.push('README.md: no dark mode <source>');

console.log(`Checked ${files.length} SVG files (${Math.round(bytes / 1024)} KB) and README.md (${imgs.length} images).`);
if (problems.length) {
  console.log('PROBLEMS:\n' + problems.map((p) => ' - ' + p).join('\n'));
  process.exit(1);
}
console.log('All SVGs are valid XML, follow GitHub image rules, and every image has alt text.');
