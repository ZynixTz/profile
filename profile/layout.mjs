// Single source of truth for which cards exist and how they are arranged.
// Used by render.mjs (README.md) and serve.mjs (local preview).

export function buildLayout(config) {
  const rows = [];
  rows.push([{ id: 'header', width: '100%', alt: `${config.name}: ${config.role}, ${config.location}` }]);
  rows.push([{ id: 'about', width: '100%', alt: 'About me as a git log: ' + config.about.map((a) => a.message).join('; ') }]);
  rows.push([{ id: 'stack', width: '100%', alt: 'Tech stack: ' + config.stack.map((s) => s.name).join(', ') }]);
  rows.push([
    { id: 'stats', width: '49%', alt: 'GitHub stats: commits, pull requests, issues, stars and repositories as towers of blocks' },
    { id: 'languages', width: '49%', alt: 'Most used languages as a 10 by 10 grid where each square is 1 percent' },
  ]);
  rows.push([{ id: 'streak', width: '100%', alt: 'Contribution graph for the last year with total contributions, current streak and longest streak' }]);
  rows.push([{ id: 'projects-heading', width: '100%', alt: 'Projects' }]);
  const proj = config.projects.map((p, i) => ({
    id: `project-${i + 1}`,
    width: '49%',
    href: p.url,
    alt: `${p.name}: ${p.description} Main language ${p.language}. Tags: ${p.tags.join(', ')}.`,
  }));
  for (let i = 0; i < proj.length; i += 2) rows.push(proj.slice(i, i + 2));
  rows.push(
    config.links.map((l, i) => ({
      id: `link-${i + 1}`,
      width: '23%',
      href: l.url || undefined,
      alt: l.url ? `${l.label} link` : `${l.label} (link not added yet)`,
    })),
  );
  rows.push([{ id: 'footer', width: '100%', alt: 'git push origin main: everything up-to-date' }]);
  return rows;
}

export const allCardIds = (config) => buildLayout(config).flat().map((c) => c.id);
