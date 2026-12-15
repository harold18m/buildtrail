import type { Env } from './index';
import { gh, ghAll } from './github';

// Las estrellas salen de /stargazers/history: estrellas nuevas por día, sin identidades. GitHub solo
// devuelve las últimas ~30 semanas, así que cada corrida las guarda y el historial crece en D1.
// Workers Free permite 50 subrequests por invocación: ~7 por repo, así que van de a 6.
const BATCH = 6;
const MAX_ATTEMPTS = 3;

export const today = () => new Date().toISOString().slice(0, 10);

export async function collect(env: Env) {
  const day = today();
  const started = await env.DB.prepare('SELECT 1 FROM profile_daily WHERE day = ?').bind(day).first();
  if (!started) await collectProfile(env, day);

  const { results } = await env.DB.prepare(
    'SELECT repo, stars, forks FROM repo_daily WHERE day = ? AND done = 0 AND attempts < ? LIMIT ?',
  ).bind(day, MAX_ATTEMPTS, BATCH).all<{ repo: string; stars: number; forks: number }>();

  const errors: string[] = [];
  for (const r of results) {
    try {
      await collectRepo(env, day, r);
    } catch (e) {
      errors.push(`${r.repo}: ${(e as Error).message}`);
      await env.DB.prepare('UPDATE repo_daily SET attempts = attempts + 1 WHERE day = ? AND repo = ?').bind(day, r.repo).run();
    }
  }
  return { day, profile: !started, repos: results.length, errors };
}

async function collectProfile(env: Env, day: string) {
  const u = env.GH_USER;
  const [profile, followers, repos] = await Promise.all([
    gh(env, `/users/${u}`),
    ghAll(env, `/users/${u}/followers`),
    ghAll(env, `/users/${u}/repos?type=owner`),
  ]);
  const own = repos.filter((r) => !r.fork && !r.private);
  await env.DB.batch([
    ...followers.map((f) =>
      env.DB.prepare('INSERT OR IGNORE INTO followers_snapshot (day, login) VALUES (?, ?)').bind(day, f.login)),
    ...own.map((r) =>
      env.DB.prepare('INSERT OR IGNORE INTO repo_daily (day, repo, stars, forks, watchers) VALUES (?, ?, ?, ?, ?)')
        .bind(day, r.name, r.stargazers_count, r.forks_count, r.watchers_count)),
    // va al final: marca el día como empezado solo si todo lo anterior entró
    env.DB.prepare('INSERT OR REPLACE INTO profile_daily (day, followers, following, public_repos) VALUES (?, ?, ?, ?)')
      .bind(day, profile.followers, profile.following, profile.public_repos),
  ]);
}

async function collectRepo(env: Env, day: string, r: { repo: string; stars: number; forks: number }) {
  const full = `${env.GH_USER}/${r.repo}`;
  const db = env.DB;
  const stmts: D1PreparedStatement[] = [];

  // los forks no deben tumbar el traffic del repo: si fallan, se anota y sigue
  const optional = async <T>(what: string, fn: () => Promise<T>): Promise<T | []> => {
    try { return await fn(); } catch (e) { console.warn(`${r.repo} ${what}: ${(e as Error).message}`); return []; }
  };

  const history: { week: number; days: number[] }[] = await gh(env, `/repos/${full}/stargazers/history`);
  for (const w of history) {
    w.days.forEach((n, i) => {
      if (!n) return;
      const date = new Date((w.week + i * 86400) * 1000).toISOString().slice(0, 10);
      stmts.push(db.prepare('INSERT OR REPLACE INTO star_days (date, repo, stars) VALUES (?, ?, ?)').bind(date, r.repo, n));
    });
  }

  if (r.forks > 0) {
    const forks = await optional('forks', () => ghAll(env, `/repos/${full}/forks`));
    for (const f of forks) {
      stmts.push(db.prepare(
        `INSERT INTO forks (repo, owner, created_at, first_seen, last_seen) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (repo, owner) DO UPDATE SET last_seen = excluded.last_seen`,
      ).bind(r.repo, f.owner.login, f.created_at, day, day));
    }
  }

  // traffic exige token con acceso al repo
  if (env.GITHUB_TOKEN) {
    const base = `/repos/${full}/traffic`;
    const [views, clones, referrers, paths] = await Promise.all([
      gh(env, `${base}/views`),
      gh(env, `${base}/clones`),
      gh(env, `${base}/popular/referrers`),
      gh(env, `${base}/popular/paths`),
    ]);
    for (const v of views.views) {
      stmts.push(db.prepare(
        `INSERT INTO traffic_daily (date, repo, views, view_uniques) VALUES (?, ?, ?, ?)
         ON CONFLICT (date, repo) DO UPDATE SET views = excluded.views, view_uniques = excluded.view_uniques`,
      ).bind(v.timestamp.slice(0, 10), r.repo, v.count, v.uniques));
    }
    for (const c of clones.clones) {
      stmts.push(db.prepare(
        `INSERT INTO traffic_daily (date, repo, clones, clone_uniques) VALUES (?, ?, ?, ?)
         ON CONFLICT (date, repo) DO UPDATE SET clones = excluded.clones, clone_uniques = excluded.clone_uniques`,
      ).bind(c.timestamp.slice(0, 10), r.repo, c.count, c.uniques));
    }
    for (const x of referrers) {
      stmts.push(db.prepare('INSERT OR REPLACE INTO referrers_snapshot (day, repo, referrer, count, uniques) VALUES (?, ?, ?, ?, ?)')
        .bind(day, r.repo, x.referrer, x.count, x.uniques));
    }
    for (const p of paths) {
      stmts.push(db.prepare('INSERT OR REPLACE INTO paths_snapshot (day, repo, path, title, count, uniques) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(day, r.repo, p.path, p.title, p.count, p.uniques));
    }
  }

  stmts.push(db.prepare('UPDATE repo_daily SET done = 1 WHERE day = ? AND repo = ?').bind(day, r.repo));
  await db.batch(stmts);
}
