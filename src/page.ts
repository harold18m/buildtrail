import type { Env } from './index';
import { authorized } from './index';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Followers que aparecen o desaparecen entre una foto diaria y la anterior.
const FOLLOWER_EVENTS = `
WITH days AS (SELECT DISTINCT day FROM followers_snapshot),
pairs AS (SELECT d.day, (SELECT MAX(p.day) FROM days p WHERE p.day < d.day) AS prev FROM days d)
SELECT p.day, 'nuevo' AS kind, f.login FROM pairs p JOIN followers_snapshot f ON f.day = p.day
  WHERE p.prev IS NOT NULL AND NOT EXISTS (SELECT 1 FROM followers_snapshot g WHERE g.day = p.prev AND g.login = f.login)
UNION ALL
SELECT p.day, 'se fue', f.login FROM pairs p JOIN followers_snapshot f ON f.day = p.prev
  WHERE NOT EXISTS (SELECT 1 FROM followers_snapshot g WHERE g.day = p.day AND g.login = f.login)
ORDER BY 1 DESC LIMIT 100`;

export async function page(req: Request, env: Env): Promise<Response> {
  if (!authorized(req, env)) return new Response('not found', { status: 404 });
  const q = (sql: string) => env.DB.prepare(sql);
  const [week, followers, events, stars, forks, repoVisits, daily, referrers, paths, last] = (await env.DB.batch([
    q(`SELECT
      (SELECT COALESCE(SUM(count),0) FROM profile_views WHERE day > date('now','-7 day')) AS pv,
      (SELECT COALESCE(SUM(count),0) FROM profile_views WHERE day <= date('now','-7 day') AND day > date('now','-14 day')) AS pv_prev,
      (SELECT COALESCE(SUM(views),0) FROM traffic_daily WHERE date > date('now','-7 day')) AS rv,
      (SELECT COALESCE(SUM(views),0) FROM traffic_daily WHERE date <= date('now','-7 day') AND date > date('now','-14 day')) AS rv_prev,
      (SELECT COUNT(*) FROM stars WHERE starred_at > date('now','-7 day')) AS st,
      (SELECT COUNT(*) FROM forks WHERE created_at > date('now','-7 day')) AS fk`),
    q('SELECT day, followers, following FROM profile_daily ORDER BY day DESC LIMIT 8'),
    q(FOLLOWER_EVENTS),
    q('SELECT repo, login, starred_at FROM stars ORDER BY starred_at DESC LIMIT 30'),
    q('SELECT repo, owner, created_at FROM forks ORDER BY created_at DESC LIMIT 30'),
    q(`SELECT repo, SUM(views) AS views, SUM(view_uniques) AS uniques, SUM(clones) AS clones
       FROM traffic_daily WHERE date > date('now','-14 day') GROUP BY repo ORDER BY views DESC`),
    q(`SELECT date, SUM(views) AS views FROM traffic_daily WHERE date > date('now','-30 day') GROUP BY date ORDER BY date`),
    q(`SELECT repo, referrer, count, uniques FROM referrers_snapshot
       WHERE day = (SELECT MAX(day) FROM referrers_snapshot) ORDER BY count DESC LIMIT 30`),
    q(`SELECT repo, path, count, uniques FROM paths_snapshot
       WHERE day = (SELECT MAX(day) FROM paths_snapshot) ORDER BY count DESC LIMIT 30`),
    q('SELECT MAX(day) AS day FROM profile_daily'),
  ])).map((r) => r.results as any[]);

  const w = week[0];
  const fNow = followers[0];
  const fWeekAgo = followers[followers.length - 1];
  const weekEvents = events.filter((e) => e.day > isoDaysAgo(7));
  const delta = (a: number, b: number) => (a - b > 0 ? `+${a - b}` : String(a - b));

  const table = (rows: any[], cols: [string, string][], empty: string) =>
    rows.length
      ? `<table><tr>${cols.map(([, h]) => `<th>${h}</th>`).join('')}</tr>${rows
          .map((r) => `<tr>${cols.map(([k]) => `<td>${esc(r[k])}</td>`).join('')}</tr>`)
          .join('')}</table>`
      : `<p class="empty">${empty}</p>`;

  const max = Math.max(1, ...daily.map((d) => d.views));
  const bars = daily
    .map((d) => `<div class="bar"><span>${esc(d.date.slice(5))}</span><i style="width:${(d.views / max) * 100}%"></i><b>${d.views}</b></div>`)
    .join('');

  const html = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>pulse · ${esc(env.GH_USER)}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#1a1a1a}
h1{margin:0}h2{margin-top:2.5rem;border-bottom:1px solid #ddd;padding-bottom:.3rem}.muted,.empty{color:#777}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.8rem;margin-top:1.2rem}
.card{border:1px solid #ddd;border-radius:10px;padding:.8rem}.card b{font-size:1.8rem;display:block}.card small{color:#777}
table{border-collapse:collapse;width:100%;font-size:14px}td,th{text-align:left;padding:.3rem .5rem;border-bottom:1px solid #eee}
.bar{display:grid;grid-template-columns:3.5rem 1fr 3rem;align-items:center;gap:.5rem;font-size:13px}.bar i{background:#0a7d4f;height:10px;border-radius:3px}
.nuevo{color:#0a7d4f}.se\\ fue{color:#b42318}
</style>
<h1>Mira quién está mirando tu GitHub</h1>
<p class="muted">@${esc(env.GH_USER)} · última foto: ${esc(last[0]?.day ?? 'ninguna aún')}</p>

<h2>Esta semana</h2>
<div class="cards">
  <div class="card"><b>${w.pv}</b>visitas al perfil<br><small>semana anterior: ${w.pv_prev}</small></div>
  <div class="card"><b>${w.rv}</b>visitas a tus repos<br><small>semana anterior: ${w.rv_prev}</small></div>
  <div class="card"><b>${fNow ? fNow.followers : '—'}</b>followers<br><small>${fNow && fWeekAgo ? delta(fNow.followers, fWeekAgo.followers) + ' en la semana' : ''}</small></div>
  <div class="card"><b>${w.st}</b>estrellas nuevas</div>
  <div class="card"><b>${w.fk}</b>forks nuevos</div>
</div>
${weekEvents.length ? `<p>${weekEvents.map((e) => `<span class="${e.kind}">${e.kind === 'nuevo' ? '+' : '−'} <a href="https://github.com/${esc(e.login)}">${esc(e.login)}</a></span>`).join(' · ')}</p>` : ''}

<h2>De dónde llegan</h2>
<p class="muted">Últimos 14 días, según GitHub.</p>
${table(referrers, [['referrer', 'Origen'], ['repo', 'Repo'], ['count', 'Visitas'], ['uniques', 'Personas']], 'Sin datos de origen todavía (necesita el token de GitHub).')}

<h2>Visitas por día</h2>
${bars || '<p class="empty">Sin datos de visitas todavía.</p>'}

<h2>Repos más vistos</h2>
${table(repoVisits, [['repo', 'Repo'], ['views', 'Visitas'], ['uniques', 'Personas'], ['clones', 'Clones']], 'Sin datos todavía.')}

<h2>Páginas más vistas</h2>
${table(paths, [['path', 'Página'], ['count', 'Visitas'], ['uniques', 'Personas']], 'Sin datos todavía.')}

<h2>Quién llegó y quién se fue</h2>
${table(events, [['day', 'Día'], ['kind', ''], ['login', 'Usuario']], 'Aún no hay cambios: se comparan las fotos de cada día a partir de mañana.')}

<h2>Estrellas</h2>
${table(stars, [['starred_at', 'Fecha'], ['login', 'Usuario'], ['repo', 'Repo']], 'Sin estrellas registradas.')}

<h2>Forks</h2>
${table(forks, [['created_at', 'Fecha'], ['owner', 'Usuario'], ['repo', 'Repo']], 'Sin forks registrados.')}
</html>`;

  const headers: Record<string, string> = { 'Content-Type': 'text/html; charset=utf-8' };
  const k = new URL(req.url).searchParams.get('k');
  if (k) headers['Set-Cookie'] = `k=${k}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`;
  return new Response(html, { headers });
}

const isoDaysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
