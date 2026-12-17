// Reads public GitHub data for the configured user and saves it to profile/data/github.json.
// Needs GITHUB_TOKEN. Without one it prints a message and exits cleanly (exit code 0).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(resolve(here, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('GITHUB_TOKEN is not set: skipping fetch. The cards will use sample data.');
  process.exit(0);
}

const query = `
query($login: String!) {
  user(login: $login) {
    login
    followers { totalCount }
    repositories(ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      totalCommitContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount weekday } }
      }
    }
    starred: repositories(ownerAffiliations: OWNER, privacy: PUBLIC, first: 100, orderBy: {field: STARGAZERS, direction: DESC}) {
      nodes {
        stargazerCount
        languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
          edges { size node { name color } }
        }
      }
    }
  }
}`;

try {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables: { login: config.username } }),
  });
  if (!res.ok) throw new Error(`GitHub API answered ${res.status}`);
  const json = await res.json();
  if (json.errors) throw new Error(json.errors.map((e) => e.message).join('; '));
  const u = json.data.user;
  if (!u) throw new Error(`User ${config.username} not found`);

  const days = u.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
  const langs = {};
  let stars = 0;
  for (const repo of u.starred.nodes) {
    stars += repo.stargazerCount;
    for (const e of repo.languages.edges) {
      langs[e.node.name] ??= { name: e.node.name, color: e.node.color, size: 0 };
      langs[e.node.name].size += e.size;
    }
  }

  const out = {
    fetchedAt: new Date().toISOString(),
    login: u.login,
    followers: u.followers.totalCount,
    repos: u.repositories.totalCount,
    pullRequests: u.pullRequests.totalCount,
    issues: u.issues.totalCount,
    commits: u.contributionsCollection.totalCommitContributions,
    stars,
    totalContributions: u.contributionsCollection.contributionCalendar.totalContributions,
    days: days.map((d) => ({ date: d.date, count: d.contributionCount, weekday: d.weekday })),
    languages: Object.values(langs).sort((a, b) => b.size - a.size),
  };

  await mkdir(resolve(here, 'data'), { recursive: true });
  await writeFile(resolve(here, 'data/github.json'), JSON.stringify(out, null, 2));
  console.log(`Saved ${days.length} days and ${out.languages.length} languages for ${u.login}.`);
} catch (err) {
  console.log(`Fetch failed (${err.message}). Keeping any existing data; cards fall back to sample data.`);
  process.exit(0);
}
