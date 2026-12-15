import type { Env } from './index';

export async function gh(env: Env, path: string, accept = 'application/vnd.github+json'): Promise<any> {
  const headers: Record<string, string> = {
    'User-Agent': 'pulse-worker',
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (!res.ok) throw new Error(`GitHub ${res.status} en ${path}`);
  return res.json();
}

export async function ghAll(env: Env, path: string, accept?: string): Promise<any[]> {
  const out: any[] = [];
  const sep = path.includes('?') ? '&' : '?';
  for (let page = 1; ; page++) {
    const items = await gh(env, `${path}${sep}per_page=100&page=${page}`, accept);
    out.push(...items);
    if (items.length < 100) return out;
  }
}
