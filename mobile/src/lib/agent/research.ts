/**
 * "Khud ko upgrade karo": research the web/GitHub for better patterns, write a
 * short Hindi report, and - only after the user approves - open a GitHub pull
 * request with that report. Nothing is auto-merged or auto-installed.
 */
import { askWithMemory } from '../orchestrator';
import { SecureKeys } from '../secure-keys';
import { getSearchEndpoint, SEARCH_SECRET_KEY } from '../jarvis-settings';

export type Finding = { title: string; url: string; summary: string };

export type ResearchReport = {
  topic: string;
  findings: Finding[];
  hindi: string;
  at: number;
};

export async function githubSearch(query: string, limit = 6): Promise<Finding[]> {
  const q = `${query} android automation`;
  const res = await fetch(
    `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${limit}`,
    { headers: { Accept: 'application/vnd.github+json' } },
  );
  if (!res.ok) return [];
  const j = (await res.json()) as {
    items?: Array<{ full_name?: string; html_url?: string; description?: string; stargazers_count?: number }>;
  };
  return (j.items ?? [])
    .filter((i) => i.html_url)
    .map((i) => ({
      title: `${i.full_name ?? 'repo'} (★${i.stargazers_count ?? 0})`,
      url: i.html_url!,
      summary: i.description ?? '',
    }));
}

/**
 * Web search. Uses your own search endpoint if configured in Settings
 * (`ultron.search` = {endpoint, key}); otherwise DuckDuckGo's keyless API,
 * which sometimes returns nothing. Never pretends it searched.
 */
export async function webSearch(query: string): Promise<Finding[]> {
  const endpoint = getSearchEndpoint();
  if (endpoint) {
    try {
      const { value: key } = await SecureKeys.get({ key: SEARCH_SECRET_KEY }).catch(() => ({ value: null }));
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ query }),
      });
      if (res.ok) {
        const data = (await res.json()) as { results?: Array<{ title?: string; url?: string; snippet?: string; content?: string }> };
        if (Array.isArray(data.results)) {
          return data.results.slice(0, 8).map((r) => ({
            title: r.title ?? r.url ?? 'result',
            url: r.url ?? '',
            summary: r.snippet ?? r.content ?? '',
          }));
        }
      }
    } catch {
      // fall through to DuckDuckGo
    }
  }
  try {
    const res = await fetch(
      `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
    );
    if (!res.ok) return [];
    const j = (await res.json()) as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
      RelatedTopics?: Array<{ FirstURL?: string; Text?: string }>;
    };
    const out: Finding[] = [];
    if (j.AbstractText) out.push({ title: j.Heading ?? query, url: j.AbstractURL ?? '', summary: j.AbstractText });
    for (const t of j.RelatedTopics ?? []) {
      if (t.FirstURL && t.Text) out.push({ title: t.Text.slice(0, 90), url: t.FirstURL, summary: t.Text });
    }
    return out.slice(0, 6);
  } catch {
    return [];
  }
}

export async function researchUpgrades(topic: string): Promise<ResearchReport> {
  const q = topic.trim() || 'android automation accessibility AI agent';
  const [gh, web] = await Promise.all([
    githubSearch(q).catch(() => [] as Finding[]),
    webSearch(q).catch(() => [] as Finding[]),
  ]);
  const findings = [...gh, ...web].slice(0, 10);
  const hindi = await askWithMemory(
    `Research topic: ${q}\nFindings:\n${
      findings.map((f) => `- ${f.title}: ${f.summary} (${f.url})`).join('\n') || '(koi live result nahi mila)'
    }\n\nEk concise Hindi/Hinglish "Upgrade Report" banao: 1) kya mila, 2) is Android app ke liye kya useful hai (pros/cons), 3) 2-3 proposed features priority ke saath. Chhota rakho.`,
    { system: 'You are a pragmatic Android engineer. Never invent sources; if findings are empty, say so clearly.' },
  );
  return { topic: q, findings, hindi, at: Date.now() };
}

const ghHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'Content-Type': 'application/json',
});

export const reportMarkdown = (r: ResearchReport): string =>
  `# Upgrade research: ${r.topic}\n\n_${new Date(r.at).toISOString()}_\n\n${r.hindi}\n\n## Sources\n\n${
    r.findings.map((f) => `- [${f.title}](${f.url})${f.summary ? ` - ${f.summary}` : ''}`).join('\n') || '- (none found)'
  }\n`;

/**
 * Open a pull request that adds the report under docs/upgrade-reports/.
 * Call only after the user approved in the UI.
 */
export async function createUpgradePr(
  report: ResearchReport,
  opts: { repo: string; token: string; base?: string },
): Promise<string> {
  const [owner, name] = opts.repo.split('/');
  if (!owner || !name) throw new Error('Repo "owner/name" format me do.');
  const base = opts.base || 'main';
  const h = ghHeaders(opts.token);
  const api = `https://api.github.com/repos/${owner}/${name}`;

  const refRes = await fetch(`${api}/git/ref/heads/${base}`, { headers: h });
  if (!refRes.ok) throw new Error(`Branch ${base} nahi mili (${refRes.status}).`);
  const ref = (await refRes.json()) as { object: { sha: string } };

  const branch = `upgrade-report-${Math.floor(report.at / 1000)}`;
  const path = `docs/upgrade-reports/${new Date(report.at).toISOString().slice(0, 10)}-${Math.floor(report.at / 1000)}.md`;
  const md = reportMarkdown(report);

  const blobRes = await fetch(`${api}/git/blobs`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ content: md, encoding: 'utf-8' }),
  });
  if (!blobRes.ok) throw new Error(`Blob create fail (${blobRes.status}).`);
  const blob = (await blobRes.json()) as { sha: string };

  const treeRes = await fetch(`${api}/git/trees`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ base_tree: ref.object.sha, tree: [{ path, mode: '100644', type: 'blob', sha: blob.sha }] }),
  });
  if (!treeRes.ok) throw new Error(`Tree create fail (${treeRes.status}).`);
  const tree = (await treeRes.json()) as { sha: string };

  const commitRes = await fetch(`${api}/git/commits`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ message: `Upgrade research: ${report.topic}`, tree: tree.sha, parents: [ref.object.sha] }),
  });
  if (!commitRes.ok) throw new Error(`Commit create fail (${commitRes.status}).`);
  const commit = (await commitRes.json()) as { sha: string };

  const newRef = await fetch(`${api}/git/refs`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }),
  });
  if (!newRef.ok) throw new Error(`Branch create fail (${newRef.status}).`);

  const prRes = await fetch(`${api}/pulls`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({
      title: `Upgrade research: ${report.topic}`,
      head: branch,
      base,
      draft: true,
      body: `${r0(report.hindi)}\n\n---\nGenerated by Ultron Mobile. Draft only - review before merging. Nothing is auto-merged.`,
    }),
  });
  if (!prRes.ok) throw new Error(`PR create fail (${prRes.status}): ${(await prRes.text()).slice(0, 160)}`);
  const pr = (await prRes.json()) as { html_url?: string };
  return pr.html_url ?? '';
}

const r0 = (s: string): string => s.slice(0, 3000);

/**
 * Open a GitHub draft release carrying the report text. Nothing is published:
 * a draft is invisible to users until you attach an APK (or run the Android
 * workflow) and press Publish on GitHub yourself.
 */
export async function createUpgradeReleaseDraft(
  report: ResearchReport,
  opts: { repo: string; token: string; base?: string },
): Promise<string> {
  const [owner, name] = opts.repo.split('/');
  if (!owner || !name) throw new Error('Repo "owner/name" format me do.');
  const stamp = Math.floor(report.at / 1000);
  const tag = `upgrade-draft-${stamp}`;
  const res = await fetch(`https://api.github.com/repos/${owner}/${name}/releases`, {
    method: 'POST',
    headers: ghHeaders(opts.token),
    body: JSON.stringify({
      tag_name: tag,
      target_commitish: opts.base || 'main',
      name: `Upgrade research (draft): ${report.topic}`.slice(0, 120),
      body: reportMarkdown(report).slice(0, 12000),
      draft: true,
      prerelease: true,
    }),
  });
  if (!res.ok) throw new Error(`Release draft fail (${res.status}): ${(await res.text()).slice(0, 160)}`);
  const rel = (await res.json()) as { html_url?: string };
  return rel.html_url ?? '';
}
