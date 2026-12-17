// Draws every card (light + dark) into profile/cards/ and writes README.md.
// Everything is built from squares. Animation is CSS keyframes only (GitHub loads SVGs as images).
import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';
import { buildLayout } from './layout.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const config = JSON.parse(await readFile(resolve(here, 'config.json'), 'utf8'));

// ---------------------------------------------------------------- theme
const THEMES = {
  light: {
    card: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', sub: '#7A5E5A', acc: '#E1141A',
    levels: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
  },
  dark: {
    card: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', sub: '#A98F8B', acc: '#FF5A5E',
    levels: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
  },
};

const r = (n) => Math.round(n * 100) / 100;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hex2 = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (a) => '#' + a.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
function ramp(levels, n) {
  return Array.from({ length: n }, (_, i) => {
    const t = (i / (n - 1)) * (levels.length - 1);
    const a = Math.floor(t);
    const b = Math.min(a + 1, levels.length - 1);
    const f = t - a;
    const A = hex2(levels[a]);
    const B = hex2(levels[b]);
    return toHex(A.map((v, k) => v + (B[k] - v) * f));
  });
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
};

// ---------------------------------------------------------------- fonts (subset per card)
const fontBuf = {
  400: await readFile(resolve(here, 'fonts/JetBrainsMono-Regular.ttf')),
  700: await readFile(resolve(here, 'fonts/JetBrainsMono-Bold.ttf')),
};
async function fontCss(charsByWeight) {
  const out = [];
  for (const w of [400, 700]) {
    const set = charsByWeight[w];
    if (!set.size) continue;
    const text = [...set].join('') + ' ';
    const buf = await subsetFont(fontBuf[w], text, { targetFormat: 'woff2' });
    out.push(`@font-face{font-family:JB;font-weight:${w};src:url(data:font/woff2;base64,${buf.toString('base64')}) format('woff2')}`);
  }
  return out.join('');
}

// ---------------------------------------------------------------- card builder
class Card {
  constructor(theme, { w, h, T, title }) {
    this.th = THEMES[theme];
    this.theme = theme;
    this.w = w;
    this.h = h;
    this.T = T;
    this.title = title;
    this.chars = { 400: new Set(), 700: new Set() };
    this.delays = new Set();
    this.body = [];
    this.extraCss = '';
  }
  d(sec) {
    const n = Math.max(0, Math.round(sec / 0.04));
    this.delays.add(n);
    return `d${n}`;
  }
  cls(base, fx, delay = 0) {
    const c = [base];
    if (fx) c.push(fx, this.d(delay));
    return `class="${c.filter(Boolean).join(' ')}"`;
  }
  sq(x, y, s, cl, { fx, delay = 0, rx = Math.max(1.5, s * 0.2), extra = '' } = {}) {
    this.body.push(`<rect ${this.cls(cl, fx, delay)} x="${r(x)}" y="${r(y)}" width="${r(s)}" height="${r(s)}" rx="${r(rx)}"${extra}/>`);
  }
  rect(x, y, w, h, cl, { fx, delay = 0, rx = 0, extra = '' } = {}) {
    this.body.push(`<rect ${this.cls(cl, fx, delay)} x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}" rx="${r(rx)}"${extra}/>`);
  }
  text(x, y, str, { size = 22, w = 400, c = 't', anchor = 'start', fx, delay = 0 } = {}) {
    for (const ch of str) this.chars[w].add(ch);
    this.body.push(
      `<text ${this.cls(c, fx, delay)} x="${r(x)}" y="${r(y)}" font-size="${size}" font-weight="${w}"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}>${esc(str)}</text>`,
    );
  }
  raw(s) {
    this.body.push(s);
  }
  css() {
    const th = this.th;
    const T = this.T;
    const lv = th.levels.map((c, i) => `.c${i}{fill:${c}}`).join('');
    const delay = [...this.delays].sort((a, b) => a - b).map((n) => `.d${n}{animation-delay:${r(n * 0.04)}s}`).join('');
    return (
      `.card{fill:${th.card};stroke:${th.border};stroke-width:1.5}` +
      `text{font-family:JB,'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace}` +
      `.t{fill:${th.text}}.s{fill:${th.sub}}.a{fill:${th.acc}}${lv}` +
      `.bd{fill:none;stroke:${th.border};stroke-width:1.5}` +
      `.ic{fill:none;stroke:${th.text};stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}` +
      `.ics{fill:none;stroke:${th.sub};stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}` +
      `.hl{stroke:${th.text};stroke-width:1.2}` +
      this.extraCss +
      `.p,.lit,.fl,.dr,.gr,.sh{animation-duration:${T}s;animation-iteration-count:infinite;animation-fill-mode:backwards;animation-timing-function:cubic-bezier(.3,.7,.3,1);transform-box:fill-box;transform-origin:center}` +
      `.p{animation-name:pop}.lit{animation-name:lit}.fl{animation-name:fl}.dr{animation-name:dr}.gr{animation-name:gr;transform-origin:50% 0}` +
      `.sh{animation-name:sh;fill:#fff;opacity:0;animation-timing-function:linear}` +
      `@keyframes pop{0%{opacity:0;transform:scale(0)}3%{opacity:1;transform:scale(1.25)}5%{opacity:1;transform:scale(1)}89%{opacity:1;transform:scale(1)}95%{opacity:0;transform:scale(0)}100%{opacity:0;transform:scale(0)}}` +
      `@keyframes lit{0%{opacity:0}3%{opacity:1}89%{opacity:1}95%{opacity:0}100%{opacity:0}}` +
      `@keyframes fl{0%{opacity:0;transform:scaleX(0)}4%{opacity:1;transform:scaleX(1.06)}6%{opacity:1;transform:scaleX(1)}89%{opacity:1;transform:scaleX(1)}95%{opacity:0;transform:scaleX(0)}100%{opacity:0;transform:scaleX(0)}}` +
      `@keyframes dr{0%{opacity:0;transform:translateY(-40px)}4%{opacity:1;transform:translateY(4px)}6%{opacity:1;transform:translateY(0)}89%{opacity:1;transform:translateY(0)}95%{opacity:0;transform:translateY(-14px)}100%{opacity:0;transform:translateY(-14px)}}` +
      `@keyframes gr{0%{opacity:1;transform:scaleY(0)}20%{opacity:1;transform:scaleY(1)}89%{opacity:1;transform:scaleY(1)}95%{opacity:0;transform:scaleY(1)}100%{opacity:0;transform:scaleY(0)}}` +
      `@keyframes sh{0%{opacity:0}2%{opacity:.5}9%{opacity:0}100%{opacity:0}}` +
      `@media (prefers-reduced-motion:reduce){.p,.lit,.fl,.dr,.gr,.sh{animation:none!important}}` +
      delay
    );
  }
  async svg() {
    const font = await fontCss(this.chars);
    const { w, h } = this;
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(this.title)}">` +
      `<title>${esc(this.title)}</title><style>${font}${this.css()}</style>` +
      `<rect class="card" x=".75" y=".75" width="${w - 1.5}" height="${h - 1.5}" rx="14"/>` +
      this.body.join('') +
      `</svg>\n`
    );
  }
}

// ---------------------------------------------------------------- icons
function iconMarkup(c, name, x, y, size, { fx, delay = 0 } = {}) {
  // wrapper <g> carries the animation, inner <g> carries the transform (CSS transform would override the attribute)
  const s = size / 24;
  let inner;
  if (name === 'custom:linkedin') {
    inner =
      `<g class="ic"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10.5V17M12 17v-3.8a2.2 2.2 0 0 1 4.4 0V17M12 10.5V17"/><path d="M8 7.2h.01" stroke-width="2.6"/></g>`;
  } else {
    const icon = simpleIcons[name];
    inner = icon ? `<path class="t" d="${icon.path}"/>` : `<g class="ic"><rect x="4" y="4" width="16" height="16" rx="3"/></g>`;
  }
  c.raw(`<g ${c.cls('', fx, delay)}><g transform="translate(${r(x)} ${r(y)}) scale(${r(s)})">${inner}</g></g>`);
}

// ---------------------------------------------------------------- 5x7 pixel font
const GLYPHS = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.###.'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.....', '..#..'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  _: ['.....', '.....', '.....', '.....', '.....', '.....', '#####'],
  ' ': ['...', '...', '...', '...', '...', '...', '...'],
};
function pixelText(str) {
  const cells = []; // [col,row]
  let col = 0;
  for (const ch of str.toUpperCase()) {
    const g = GLYPHS[ch] ?? GLYPHS[' '];
    for (let rr = 0; rr < 7; rr++) for (let cc = 0; cc < g[rr].length; cc++) if (g[rr][cc] === '#') cells.push([col + cc, rr]);
    col += g[0].length + 1;
  }
  return { cells, cols: col - 1 };
}

// ---------------------------------------------------------------- data
function sampleData() {
  const rng = mulberry32(20260617);
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end.getTime() - (52 * 7 + end.getUTCDay()) * 86400000);
  const days = [];
  for (let t = start.getTime(), i = 0; t <= end.getTime(); t += 86400000, i++) {
    const dt = new Date(t);
    const wd = dt.getUTCDay();
    const p = wd === 0 || wd === 6 ? 0.3 : 0.62;
    const count = rng() < p ? 1 + Math.floor(rng() * rng() * 9) : 0;
    days.push({ date: dt.toISOString().slice(0, 10), count, weekday: wd });
  }
  const s = 150;
  for (let i = s; i < s + 23; i++) if (days[i] && days[i].count === 0) days[i].count = 1 + Math.floor(rng() * 4);
  const total = days.reduce((a, d) => a + d.count, 0);
  return {
    sample: true,
    days,
    totalContributions: total,
    commits: Math.round(total * 0.82),
    pullRequests: 31,
    issues: 9,
    stars: 17,
    repos: 14,
    languages: [
      { name: 'JavaScript', size: 380 }, { name: 'TypeScript', size: 240 }, { name: 'Python', size: 150 },
      { name: 'Dart', size: 100 }, { name: 'CSS', size: 70 }, { name: 'HTML', size: 40 }, { name: 'Java', size: 20 },
    ],
  };
}
async function loadData() {
  const p = resolve(here, 'data/github.json');
  if (existsSync(p)) {
    try {
      const d = JSON.parse(await readFile(p, 'utf8'));
      if (d.days?.length) return { ...d, sample: false };
    } catch {
      /* fall through to sample data */
    }
  }
  return sampleData();
}

// ---------------------------------------------------------------- face grid from the photo
const N = 40;
function placeholderZ() {
  const rng = mulberry32(7);
  const lv = new Array(N * N).fill(0);
  for (let rr = 0; rr < N; rr++)
    for (let cc = 0; cc < N; cc++) {
      const top = rr >= 7 && rr <= 11 && cc >= 8 && cc <= 31;
      const bot = rr >= 28 && rr <= 32 && cc >= 8 && cc <= 31;
      const diag = rr > 11 && rr < 28 && Math.abs(cc - (31 - ((rr - 11) * 23) / 17)) < 2.6;
      if (top || bot || diag) lv[rr * N + cc] = 4 + Math.floor(rng() * 3);
    }
  return lv;
}
async function loadFace() {
  const file = resolve(root, config.photo);
  if (!existsSync(file)) return { levels: placeholderZ(), placeholder: true };
  const meta = await sharp(file).metadata();
  const s = Math.min(meta.width, meta.height);
  const crop = config.photoCrop ?? { left: Math.floor((meta.width - s) / 2), top: Math.floor((meta.height - s) / 2), size: s };
  const size = Math.min(crop.size, meta.width - crop.left, meta.height - crop.top);
  // optional black patches over parts of the source (e.g. stray text next to a logo)
  let source = sharp(file).rotate();
  const masks = config.photoMask ?? [];
  if (masks.length) {
    const patches = masks.map((m) => ({
      input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${m.width}" height="${m.height}"><rect width="100%" height="100%" fill="#000"/></svg>`),
      left: m.left,
      top: m.top,
    }));
    source = sharp(await source.composite(patches).png().toBuffer());
  }
  const { data } = await source
    .extract({ left: crop.left, top: crop.top, width: size, height: size })
    .flatten({ background: '#000000' })
    .resize(N, N, { fit: 'fill', kernel: 'lanczos3' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const px = (i) => [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
  const border = [];
  for (let k = 0; k < N; k++) border.push(px(k), px((N - 1) * N + k), px(k * N), px(k * N + N - 1));
  const med = (ch) => border.map((p) => p[ch]).sort((a, b) => a - b)[Math.floor(border.length / 2)];
  const bg = [med(0), med(1), med(2)];
  const dist = Array.from({ length: N * N }, (_, i) => Math.hypot(...px(i).map((v, k) => v - bg[k])));
  const sorted = [...dist].sort((a, b) => a - b);
  const hi = Math.max(sorted[Math.floor(sorted.length * 0.97)], 1);
  const levels = dist.map((d) => {
    const t = Math.min(1, d / hi) ** 0.85;
    return t < 0.2 ? 0 : 1 + Math.min(5, Math.floor(t * 6));
  });
  return { levels, placeholder: false };
}

// ---------------------------------------------------------------- shared bits
function heading(c, title, x0, { sample = false } = {}) {
  c.sq(x0, 24, 20, 'c3', { fx: 'p', delay: 0.1, rx: 5 });
  c.text(x0 + 34, 43, title, { size: 28, w: 700, fx: 'lit', delay: 0.15 });
  if (sample) {
    const label = 'Sample data';
    const tw = label.length * 10.8 + 24;
    const x = c.w - x0 - tw;
    c.raw(`<rect class="bd" x="${r(x)}" y="20" width="${r(tw)}" height="32" rx="8"/>`);
    c.text(x + tw / 2, 42, label, { size: 18, c: 's', anchor: 'middle' });
  }
}
function wrap(str, max) {
  const words = str.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > max) {
      lines.push(cur);
      cur = w;
    } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------- 1. header
function header(theme, ctx) {
  const c = new Card(theme, { w: 1280, h: 420, T: 13, title: `${config.name}, ${config.role}, ${config.location}` });
  const th = c.th;
  const shades = ramp(th.levels, 7);
  c.extraCss += shades.map((s, i) => `.f${i}{fill:${s}}`).join('') + `.e{fill:${shades[0]};stroke:${shades[0]};stroke-width:2.4;stroke-linejoin:round}`;
  // face: 40x40 grid
  const pitch = 9, cell = 7.6, gx = 40, gy = 30;
  let empty = '';
  const rng = mulberry32(11);
  for (let row = 0; row < N; row++)
    for (let col = 0; col < N; col++) {
      const lv = ctx.face.levels[row * N + col];
      const x = gx + col * pitch, y = gy + row * pitch;
      if (lv === 0) {
        empty += `M${r(x + 1.2)} ${r(y + 1.2)}h${r(cell - 2.4)}v${r(cell - 2.4)}h${r(-(cell - 2.4))}z`;
      } else {
        const dist = Math.hypot(col - 19.5, row - 19.5) / 27.6;
        c.sq(x, y, cell, `f${lv}`, { fx: 'p', delay: 0.1 + dist * 1.7 + rng() * 0.15, rx: 2 });
      }
    }
  c.body.unshift(`<path class="e" d="${empty}"/>`);
  // name grid
  const name = pixelText(config.name);
  const P = 16, S = 13, COLS = 50, ROWS = 13, X0 = 440, Y0 = 60;
  const nameCol0 = Math.floor((COLS - name.cols) / 2);
  const nameRow0 = 3;
  const inName = new Map(name.cells.map(([cc, rr]) => [`${cc + nameCol0},${rr + nameRow0}`, cc]));
  const weights = [0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 2]; // keep random squares calm so the lit name stands out
  const rng2 = mulberry32(2024);
  for (let col = 0; col < COLS; col++)
    for (let row = 0; row < ROWS; row++) {
      const lv = weights[Math.floor(rng2() * weights.length)];
      c.sq(X0 + col * P, Y0 + row * P, S, `c${lv}`, { fx: 'p', delay: 0.2 + col * 0.03 + rng2() * 0.2, rx: 3 });
    }
  for (const [key, idx] of inName) {
    const [col, row] = key.split(',').map(Number);
    c.sq(X0 + col * P, Y0 + row * P, S, 'c4', { fx: 'lit', delay: 2.2 + idx * 0.05, rx: 3 });
  }
  for (const [key, idx] of inName) {
    const [col, row] = key.split(',').map(Number);
    c.sq(X0 + col * P, Y0 + row * P, S, 'sh', { fx: 'sh', delay: 4.4 + idx * 0.035, rx: 3 });
  }
  // role + location
  c.text(X0, 318, config.role, { size: 26, w: 700, fx: 'lit', delay: 3.0 });
  c.raw(`<g ${c.cls('', 'lit', 3.3)}><g transform="translate(${X0} 338) scale(1.3)"><path class="ics" d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle class="ics" cx="12" cy="10" r="2.5"/></g></g>`);
  c.text(X0 + 40, 360, config.location, { size: 22, c: 's', fx: 'lit', delay: 3.3 });
  return c;
}

// ---------------------------------------------------------------- 2. about (git log --graph)
function about(theme) {
  const c = new Card(theme, { w: 1280, h: 360, T: 11, title: 'About me as a git log graph' });
  [['c1', 40], ['c2', 66], ['c3', 92]].forEach(([cl, x], i) => c.sq(x, 24, 16, cl, { fx: 'p', delay: 0.1 + i * 0.1, rx: 4 }));
  c.text(130, 38, 'git log --graph --oneline --decorate', { size: 20, c: 's', fx: 'lit', delay: 0.3 });
  c.raw(`<path class="bd" d="M1 64H1279"/>`);
  const n = config.about.length;
  const y0 = 128, pitch = 64, nx = 60;
  c.rect(nx - 1.5, y0 - 8, 3, (n - 1) * pitch, 'c2', { fx: 'gr', delay: 0.5 });
  config.about.forEach((a, i) => {
    const y = y0 + i * pitch;
    const d = 0.5 + i * 0.5;
    c.sq(nx - 9, y - 17, 18, i === 0 ? 'c4' : 'c3', { fx: 'p', delay: d, rx: 4 });
    const hash = createHash('sha1').update(a.message + '|' + a.date).digest('hex').slice(0, 7);
    c.text(100, y, hash, { size: 24, w: 700, c: 'a', fx: 'lit', delay: d + 0.1 });
    let mx = 100 + 7 * 14.4 + 18;
    if (i === 0) {
      c.text(mx, y, '(HEAD -> main)', { size: 24, w: 700, c: 'a', fx: 'lit', delay: d + 0.15 });
      mx += 14 * 14.4 + 16;
    }
    c.text(mx, y, a.message, { size: 24, fx: 'lit', delay: d + 0.2 });
    c.text(1240, y, a.date || '–', { size: 20, c: 's', anchor: 'end', fx: 'lit', delay: d + 0.2 });
  });
  return c;
}

// ---------------------------------------------------------------- 3. stack
function stack(theme) {
  const c = new Card(theme, { w: 1280, h: 400, T: 12, title: 'Tech stack' });
  heading(c, 'stack', 40);
  const tile = 136, gap = 16, x0 = 40, y0 = 76;
  config.stack.forEach((s, i) => {
    const col = i % 8, row = Math.floor(i / 8);
    const x = x0 + col * (tile + gap), y = y0 + row * (tile + gap);
    const d = 0.3 + i * 0.12;
    c.raw(`<g ${c.cls('', 'fl', d)}>`);
    c.raw(`<rect class="c0" x="${x}" y="${y}" width="${tile}" height="${tile}" rx="14"/><rect class="bd" x="${x}" y="${y}" width="${tile}" height="${tile}" rx="14"/>`);
    iconMarkup(c, s.icon, x + tile / 2 - 24, y + 24, 48);
    c.text(x + tile / 2, y + 112, s.name, { size: 16, w: 700, anchor: 'middle' });
    c.raw('</g>');
  });
  return c;
}

// ---------------------------------------------------------------- 4. stats towers
function stats(theme, ctx) {
  const c = new Card(theme, { w: 630, h: 450, T: 11, title: 'GitHub stats as towers of blocks' });
  heading(c, 'stats', 30, { sample: ctx.data.sample });
  const items = [
    ['commits', ctx.data.commits], ['PRs', ctx.data.pullRequests], ['issues', ctx.data.issues],
    ['stars', ctx.data.stars], ['repos', ctx.data.repos],
  ];
  const max = Math.max(...items.map((i) => i[1]), 1);
  const colW = 114, x0 = 30, base = 385, B = 24, pitch = 28;
  items.forEach(([label, v], i) => {
    const cx = x0 + i * colW + colW / 2;
    const blocks = v > 0 ? Math.max(1, Math.round((10 * Math.log1p(v)) / Math.log1p(max))) : 0;
    const d0 = 0.3 + i * 0.35;
    if (blocks === 0) c.sq(cx - B / 2, base - B, B, 'c0', { fx: 'p', delay: d0, rx: 5 });
    for (let j = 0; j < blocks; j++) {
      const lvl = 1 + Math.min(3, Math.floor((j / Math.max(blocks - 1, 1)) * 3.99));
      c.sq(cx - B / 2, base - B - j * pitch, B, `c${lvl}`, { fx: 'dr', delay: d0 + j * 0.07, rx: 5 });
    }
    const top = base - B - Math.max(blocks - 1, 0) * pitch;
    c.text(cx, top - 12, String(v), { size: 26, w: 700, anchor: 'middle', fx: 'lit', delay: d0 + blocks * 0.07 + 0.2 });
    c.text(cx, 420, label, { size: 18, c: 's', anchor: 'middle', fx: 'lit', delay: d0 });
  });
  return c;
}

// ---------------------------------------------------------------- 5. languages 10x10
function languages(theme, ctx) {
  const c = new Card(theme, { w: 630, h: 450, T: 12, title: 'Most used languages, each square is 1 percent' });
  heading(c, 'languages', 30, { sample: ctx.data.sample });
  const langs = [...ctx.data.languages].sort((a, b) => b.size - a.size);
  const total = langs.reduce((a, l) => a + l.size, 0) || 1;
  let top = langs.slice(0, 5).filter((l) => (l.size / total) * 100 >= 1);
  const topSize = top.reduce((a, l) => a + l.size, 0);
  const entries = top.map((l) => ({ name: l.name, share: (l.size / total) * 100 }));
  if (total - topSize > 0) entries.push({ name: 'Other', share: ((total - topSize) / total) * 100 });
  // largest remainder -> exactly 100 squares
  entries.forEach((e) => { e.n = Math.floor(e.share); e.rem = e.share - e.n; });
  let left = 100 - entries.reduce((a, e) => a + e.n, 0);
  [...entries].sort((a, b) => b.rem - a.rem).forEach((e) => { if (left > 0) { e.n++; left--; } });
  const shades = ramp(c.th.levels, 7).slice(1); // 6 non-empty shades
  entries.forEach((e, i) => { e.color = shades[Math.min(5, Math.round((1 - i / Math.max(entries.length - 1, 1)) * 5))]; e.cls = `L${i}`; });
  c.extraCss += entries.map((e) => `.${e.cls}{fill:${e.color}}`).join('');
  let k = 0;
  entries.forEach((e) => {
    for (let q = 0; q < e.n; q++, k++) {
      const col = k % 10, row = Math.floor(k / 10);
      c.sq(30 + col * 27, 100 + row * 27, 24, e.cls, { fx: 'p', delay: 0.3 + k * 0.02, rx: 5 });
    }
  });
  entries.forEach((e, i) => {
    const y = 128 + i * 42;
    c.sq(332, y - 17, 20, e.cls, { fx: 'p', delay: 0.5 + i * 0.12, rx: 5 });
    c.text(364, y, e.name, { size: 22, fx: 'lit', delay: 0.55 + i * 0.12 });
    c.text(600, y, `${Math.round(e.share)}%`, { size: 22, w: 700, anchor: 'end', c: 's', fx: 'lit', delay: 0.6 + i * 0.12 });
  });
  return c;
}

// ---------------------------------------------------------------- 6. streak
function analyseStreaks(days) {
  let best = { len: 0, s: 0, e: -1 };
  let curS = -1;
  days.forEach((d, i) => {
    if (d.count > 0) {
      if (curS < 0) curS = i;
      if (i - curS + 1 > best.len) best = { len: i - curS + 1, s: curS, e: i };
    } else curS = -1;
  });
  let e = days.length - 1;
  if (days[e].count === 0) e--;
  let s = e;
  while (s >= 0 && days[s].count > 0) s--;
  const cur = e >= 0 && days[e].count > 0 ? { len: e - s, s: s + 1, e } : { len: 0, s: -1, e: -1 };
  return { best, cur };
}
function streak(theme, ctx) {
  const days = ctx.data.days;
  const c = new Card(theme, { w: 1280, h: 400, T: 13.5, title: 'Contribution graph for the last year with streaks' });
  heading(c, 'contributions', 40, { sample: ctx.data.sample });
  const nz = days.map((d) => d.count).filter((v) => v > 0).sort((a, b) => a - b);
  const q = (p) => nz[Math.min(nz.length - 1, Math.floor(nz.length * p))] ?? 1;
  const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)];
  const level = (v) => (v === 0 ? 0 : v <= q1 ? 1 : v <= q2 ? 2 : v <= q3 ? 3 : 4);
  const gx = 40, gy = 160, P = 15, S = 12;
  const w0 = days[0].weekday ?? new Date(days[0].date + 'T00:00:00Z').getUTCDay();
  const pos = days.map((_, i) => ({ col: Math.floor((i + w0) / 7), row: (i + w0) % 7 }));
  let lastMonthCol = -10;
  days.forEach((d, i) => {
    const { col, row } = pos[i];
    c.sq(gx + col * P, gy + row * P, S, `c${level(d.count)}`, { fx: 'p', delay: 0.2 + col * 0.025 + row * 0.01, rx: 2.5 });
    const dayNum = Number(d.date.slice(8, 10));
    if (dayNum <= 7 && row === 0 && col - lastMonthCol >= 3) {
      c.text(gx + col * P, gy - 14, MONTHS[Number(d.date.slice(5, 7)) - 1], { size: 16, c: 's', fx: 'lit', delay: 0.2 + col * 0.025 });
      lastMonthCol = col;
    }
  });
  const { best, cur } = analyseStreaks(days);
  const step = Math.min(0.09, 2.4 / Math.max(best.len, 1));
  for (let i = best.s; i <= best.e && best.len > 0; i++) {
    const { col, row } = pos[i];
    c.sq(gx + col * P, gy + row * P, S, 'c4 hl', { fx: 'lit', delay: 2.2 + (i - best.s) * step, rx: 2.5 });
  }
  // legend
  c.text(gx, 300, 'Less', { size: 16, c: 's' });
  for (let i = 0; i < 5; i++) c.sq(gx + 56 + i * 17, 287, 12, `c${i}`, { rx: 2.5 });
  c.text(gx + 56 + 5 * 17 + 4, 300, 'More', { size: 16, c: 's' });
  c.text(gx + 260, 300, 'Outlined squares: longest streak', { size: 16, c: 's' });
  // stats panel
  const px = 900;
  const first = days[0].date, last = days[days.length - 1].date;
  const blocks = [
    ['Total contributions', String(ctx.data.totalContributions ?? days.reduce((a, d) => a + d.count, 0)), `${fmtDate(first)} – ${fmtDate(last)}`],
    ['Current streak', `${cur.len} ${cur.len === 1 ? 'day' : 'days'}`, cur.len ? `${fmtDate(days[cur.s].date)} – ${fmtDate(days[cur.e].date)}` : 'No active streak'],
    ['Longest streak', `${best.len} ${best.len === 1 ? 'day' : 'days'}`, best.len ? `${fmtDate(days[best.s].date)} – ${fmtDate(days[best.e].date)}` : 'No streak yet'],
  ];
  blocks.forEach(([label, big, dates], i) => {
    const y = 104 + i * 104;
    const d = 0.8 + i * 0.5;
    c.text(px, y, label, { size: 18, c: 's', fx: 'lit', delay: d });
    c.text(px, y + 40, big, { size: 44, w: 700, c: 'a', fx: 'lit', delay: d + 0.1 });
    c.text(px, y + 66, dates, { size: 18, c: 's', fx: 'lit', delay: d + 0.2 });
  });
  return c;
}

// ---------------------------------------------------------------- 7. projects
function projectsHeading(theme) {
  const c = new Card(theme, { w: 1280, h: 100, T: 11, title: 'Projects' });
  c.sq(40, 30, 40, 'c3', { fx: 'p', delay: 0.1, rx: 9 });
  c.text(104, 60, 'Projects', { size: 36, w: 700, fx: 'lit', delay: 0.2 });
  c.text(104, 86, 'featured repositories', { size: 20, c: 's', fx: 'lit', delay: 0.3 });
  const rng = mulberry32(5);
  for (let i = 0; i < 24; i++) c.sq(1240 - (24 - i) * 22, 38, 16, `c${[0, 1, 1, 2, 3, 4][Math.floor(rng() * 6)]}`, { fx: 'p', delay: 0.3 + i * 0.05, rx: 4 });
  return c;
}
function projectCard(theme, ctx, i) {
  const p = config.projects[i];
  const c = new Card(theme, { w: 630, h: 240, T: 11 + (i % 2), title: `${p.name}: ${p.description}` });
  const d = 0.15 + i * 0.15;
  c.text(30, 60, p.name, { size: 28, w: 700, fx: 'lit', delay: d });
  for (let k = 0; k < 6; k++) c.sq(630 - 30 - (6 - k) * 20, 38, 14, `c${[1, 2, 3, 2, 4, 3][k]}`, { fx: 'p', delay: d + k * 0.07, rx: 3 });
  wrap(p.description, 46).slice(0, 3).forEach((ln, k) => c.text(30, 104 + k * 28, ln, { size: 20, c: 's', fx: 'lit', delay: d + 0.3 + k * 0.1 }));
  c.sq(30, 191, 16, 'c3', { fx: 'p', delay: d + 0.7, rx: 4 });
  c.text(54, 206, p.language, { size: 20, w: 700, fx: 'lit', delay: d + 0.75 });
  let x = 54 + p.language.length * 12 + 24;
  p.tags.slice(0, 3).forEach((t, k) => {
    const w = t.length * 10.2 + 20;
    c.raw(`<g ${c.cls('', 'lit', d + 0.9 + k * 0.1)}><rect class="bd" x="${r(x)}" y="186" width="${r(w)}" height="30" rx="8"/></g>`);
    c.text(x + w / 2, 207, t, { size: 17, c: 's', anchor: 'middle', fx: 'lit', delay: d + 0.9 + k * 0.1 });
    x += w + 10;
  });
  return c;
}

// ---------------------------------------------------------------- 8. link buttons
function linkCard(theme, ctx, i) {
  const l = config.links[i];
  const c = new Card(theme, { w: 260, h: 84, T: 10 + (i % 3), title: l.label });
  const d = 0.1 + i * 0.12;
  c.raw(`<g ${c.cls('', 'fl', d)}><rect class="c0" x="14" y="14" width="56" height="56" rx="12"/></g>`);
  iconMarkup(c, l.icon, 26, 26, 32, { fx: 'lit', delay: d + 0.3 });
  c.text(84, 40, l.label, { size: 22, w: 700, fx: 'lit', delay: d + 0.2 });
  let sub = 'link not added yet';
  if (l.url) sub = l.url.startsWith('mailto:') ? l.url.slice(7) : l.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').split('/').slice(-1)[0];
  if (sub.length > 17) sub = sub.slice(0, 16) + '…';
  c.text(84, 62, sub, { size: 14, c: 's', fx: 'lit', delay: d + 0.35 });
  for (let k = 0; k < 4; k++) c.sq(190 + k * 14, 66, 8, `c${k + 1}`, { fx: 'p', delay: d + 0.4 + k * 0.08, rx: 2 });
  return c;
}

// ---------------------------------------------------------------- 9. footer
function footer(theme) {
  const c = new Card(theme, { w: 1280, h: 170, T: 11, title: 'git push origin main, everything up-to-date' });
  c.text(40, 56, '$', { size: 28, w: 700, c: 'a', fx: 'lit', delay: 0.1 });
  c.text(72, 56, 'git push origin main', { size: 28, fx: 'lit', delay: 0.2 });
  const n = 54;
  for (let k = 0; k < n; k++) c.sq(40 + k * 22.2, 80, 20, `c${Math.min(4, 1 + Math.floor((k / n) * 4))}`, { fx: 'p', delay: 1 + k * 0.04, rx: 4 });
  c.text(40, 148, 'Everything up-to-date', { size: 28, w: 700, c: 'a', fx: 'lit', delay: 3.4 });
  return c;
}

// ---------------------------------------------------------------- build
const data = await loadData();
const face = await loadFace();
const ctx = { data, face };
const registry = {
  header: (t) => header(t, ctx),
  about: (t) => about(t),
  stack: (t) => stack(t),
  stats: (t) => stats(t, ctx),
  languages: (t) => languages(t, ctx),
  streak: (t) => streak(t, ctx),
  'projects-heading': (t) => projectsHeading(t),
  footer: (t) => footer(t),
};
config.projects.forEach((_, i) => (registry[`project-${i + 1}`] = (t) => projectCard(t, ctx, i)));
config.links.forEach((_, i) => (registry[`link-${i + 1}`] = (t) => linkCard(t, ctx, i)));

const outDir = resolve(here, 'cards');
await mkdir(outDir, { recursive: true });
for (const f of await readdir(outDir)) if (f.endsWith('.svg')) await unlink(resolve(outDir, f));
let total = 0;
for (const [id, make] of Object.entries(registry)) {
  for (const theme of ['light', 'dark']) {
    const svg = await make(theme).svg();
    total += svg.length;
    await writeFile(resolve(outDir, `${id}-${theme}.svg`), svg);
  }
}

// README.md
const pic = (card) => {
  const base = `profile/cards/${card.id}`;
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="${base}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="${base}-light.svg"><img src="${base}-light.svg" alt="${esc(card.alt)}" width="${card.width}"></picture>`;
  return card.href ? `<a href="${esc(card.href)}">${img}</a>` : img;
};
const rows = buildLayout(config);
const readme =
  `<!-- Generated by profile/render.mjs. Edit profile/config.json instead of this file. -->\n` +
  rows.map((row) => `<p align="center">\n${row.map((card) => '  ' + pic(card)).join('\n')}\n</p>`).join('\n\n') +
  '\n';
await writeFile(resolve(root, 'README.md'), readme);
console.log(`Rendered ${Object.keys(registry).length * 2} SVG files (${Math.round(total / 1024)} KB) and README.md`);
console.log(data.sample ? 'Data: sample data (no profile/data/github.json yet)' : `Data: GitHub, fetched ${data.fetchedAt}`);
if (face.placeholder) console.log('Photo not found: used a placeholder.');
