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


// Por cada link: clics y lo que pasó en GitHub los 4 días desde que se publicó, contra los 4 días anteriores.
// Es una coincidencia en el tiempo, no una prueba de causa.
const LINKS = `
WITH sd AS (SELECT day, repo, stars - LAG(stars) OVER (PARTITION BY repo ORDER BY day) AS delta FROM repo_daily),
l AS (SELECT slug, target, repo, created_at, date(created_at) AS d0, date(created_at, '+3 day') AS d1,
                  date(created_at, '-4 day') AS b0, date(created_at, '-1 day') AS b1 FROM links)
SELECT slug, target, repo, d0,
  (SELECT COUNT(*) FROM clicks c WHERE c.slug = l.slug AND c.bot = 0) AS clicks,
  (SELECT COUNT(*) FROM clicks c WHERE c.slug = l.slug AND c.bot = 1) AS previews,
  (SELECT group_concat(country, ' ') FROM (SELECT country FROM clicks c WHERE c.slug = l.slug AND c.bot = 0 AND country IS NOT NULL
     GROUP BY country ORDER BY COUNT(*) DESC LIMIT 3)) AS countries,
  (SELECT COALESCE(SUM(count), 0) FROM profile_views WHERE day BETWEEN d0 AND d1) AS pv,
  (SELECT COALESCE(SUM(count), 0) FROM profile_views WHERE day BETWEEN b0 AND b1) AS pv_b,
  (SELECT COALESCE(SUM(views), 0) FROM traffic_daily t WHERE (l.repo IS NULL OR t.repo = l.repo) AND date BETWEEN d0 AND d1) AS rv,
  (SELECT COALESCE(SUM(views), 0) FROM traffic_daily t WHERE (l.repo IS NULL OR t.repo = l.repo) AND date BETWEEN b0 AND b1) AS rv_b,
  (SELECT COALESCE(SUM(delta), 0) FROM sd WHERE (l.repo IS NULL OR sd.repo = l.repo) AND sd.day BETWEEN d0 AND d1) AS st,
  (SELECT COALESCE(SUM(delta), 0) FROM sd WHERE (l.repo IS NULL OR sd.repo = l.repo) AND sd.day BETWEEN b0 AND b1) AS st_b,
  (SELECT followers FROM profile_daily WHERE day <= d1 ORDER BY day DESC LIMIT 1)
    - (SELECT followers FROM profile_daily WHERE day < d0 ORDER BY day DESC LIMIT 1) AS fl
FROM l ORDER BY created_at DESC LIMIT 50`;

export async function page(req: Request, env: Env): Promise<Response> {
  if (!authorized(req, env)) return new Response('not found', { status: 404 });
  const q = (sql: string) => env.DB.prepare(sql);
  const [week, followers, events, stars, forks, repoVisits, daily, referrers, paths, last, links] = (await env.DB.batch([
    q(`WITH sd AS (SELECT day, repo, stars - LAG(stars) OVER (PARTITION BY repo ORDER BY day) AS delta FROM repo_daily) SELECT
      (SELECT COALESCE(SUM(count),0) FROM profile_views WHERE day > date('now','-7 day')) AS pv,
      (SELECT COALESCE(SUM(count),0) FROM profile_views WHERE day <= date('now','-7 day') AND day > date('now','-14 day')) AS pv_prev,
      (SELECT COALESCE(SUM(views),0) FROM traffic_daily WHERE date > date('now','-7 day')) AS rv,
      (SELECT COALESCE(SUM(views),0) FROM traffic_daily WHERE date <= date('now','-7 day') AND date > date('now','-14 day')) AS rv_prev,
      (SELECT COALESCE(SUM(delta),0) FROM sd WHERE day > date('now','-7 day')) AS st,
      (SELECT COUNT(*) FROM forks WHERE created_at > date('now','-7 day')) AS fk`),
    q('SELECT day, followers, following FROM profile_daily ORDER BY day DESC LIMIT 8'),
    q(FOLLOWER_EVENTS),
    q(`WITH sd AS (SELECT day, repo, stars - LAG(stars) OVER (PARTITION BY repo ORDER BY day) AS delta FROM repo_daily) SELECT day, repo, (CASE WHEN delta > 0 THEN '+' ELSE '' END) || delta AS delta FROM sd WHERE delta != 0 ORDER BY day DESC LIMIT 30`),
    q('SELECT repo, owner, created_at FROM forks ORDER BY created_at DESC LIMIT 30'),
    q(`SELECT repo, SUM(views) AS views, SUM(view_uniques) AS uniques, SUM(clones) AS clones
       FROM traffic_daily WHERE date > date('now','-14 day') GROUP BY repo ORDER BY views DESC`),
    q(`SELECT date, SUM(views) AS views FROM traffic_daily WHERE date > date('now','-30 day') GROUP BY date ORDER BY date`),
    q(`SELECT repo, referrer, count, uniques FROM referrers_snapshot
       WHERE day = (SELECT MAX(day) FROM referrers_snapshot) ORDER BY count DESC LIMIT 30`),
    q(`SELECT repo, path, count, uniques FROM paths_snapshot
       WHERE day = (SELECT MAX(day) FROM paths_snapshot) ORDER BY count DESC LIMIT 30`),
    q('SELECT MAX(day) AS day FROM profile_daily'),
    q(LINKS),
  ])).map((r) => r.results as any[]);

  const url = new URL(req.url);
  const nuevo = url.searchParams.get('nuevo');
  const error = url.searchParams.get('error');
  const msg = error ? `<p class="error">${esc(error)}</p>`
    : nuevo ? `<p class="ok">Listo. Usa este link en tu publicación: <b>${esc(env.PUBLIC_URL.replace('https://', ''))}/${esc(nuevo)}</b></p>` : '';
  const expires = env.TOKEN_EXPIRES ? Math.ceil((Date.parse(env.TOKEN_EXPIRES) - Date.now()) / 864e5) : null;
  const tokenWarn = expires != null && expires <= 21
    ? `<p class="error">${expires > 0 ? `El token de GitHub vence en ${expires} días` : 'El token de GitHub venció'} (${esc(env.TOKEN_EXPIRES)}). Renuévalo en github.com/settings/personal-access-tokens y cárgalo con <code>wrangler secret put GITHUB_TOKEN</code>.</p>` : '';
  const vs = (a: number, b: number) => `${a} <small class="muted">(${b})</small>`;
  const weekLinks = links.filter((l) => l.d0 > isoDaysAgo(7));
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
<title>buildtrail · ${esc(env.GH_USER)}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#1a1a1a}
h1{margin:0}h2{margin-top:2.5rem;border-bottom:1px solid #ddd;padding-bottom:.3rem}.muted,.empty{color:#777}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.8rem;margin-top:1.2rem}
.card{border:1px solid #ddd;border-radius:10px;padding:.8rem}.card b{font-size:1.8rem;display:block}.card small{color:#777}
table{border-collapse:collapse;width:100%;font-size:14px}td,th{text-align:left;padding:.3rem .5rem;border-bottom:1px solid #eee}
.bar{display:grid;grid-template-columns:3.5rem 1fr 3rem;align-items:center;gap:.5rem;font-size:13px}.bar i{background:#0a7d4f;height:10px;border-radius:3px}
form{display:flex;gap:.5rem;margin:.8rem 0}input{flex:1;font:inherit;padding:.5rem .7rem;border:1px solid #ccc;border-radius:8px}
button{font:inherit;padding:.5rem 1rem;border:0;border-radius:8px;background:#0a7d4f;color:#fff;cursor:pointer}
.ok{background:#e8f5ee;padding:.6rem .8rem;border-radius:8px}.error{background:#fdecea;padding:.6rem .8rem;border-radius:8px;color:#b42318}
.nuevo{color:#0a7d4f}.se\\ fue{color:#b42318}
</style>
<h1>Mira quién está mirando tu GitHub</h1>
<p class="muted">@${esc(env.GH_USER)} · última foto: ${esc(last[0]?.day ?? 'ninguna aún')}</p>
${tokenWarn}

<h2>Esta semana</h2>
<div class="cards">
  <div class="card"><b>${w.pv}</b>visitas al perfil<br><small>semana anterior: ${w.pv_prev}</small></div>
  <div class="card"><b>${w.rv}</b>visitas a tus repos<br><small>semana anterior: ${w.rv_prev}</small></div>
  <div class="card"><b>${fNow ? fNow.followers : '—'}</b>followers<br><small>${fNow && fWeekAgo ? delta(fNow.followers, fWeekAgo.followers) + ' en la semana' : ''}</small></div>
  <div class="card"><b>${w.st}</b>estrellas nuevas</div>
  <div class="card"><b>${w.fk}</b>forks nuevos</div>
</div>
${weekLinks.length ? `<p>Publicaste ${weekLinks.length}: ${weekLinks.map((l) => `<b>${esc(l.slug)}</b> ${l.clicks} clics`).join(' · ')}</p>` : ''}
${weekEvents.length ? `<p>${weekEvents.map((e) => `<span class="${e.kind}">${e.kind === 'nuevo' ? '+' : '−'} <a href="https://github.com/${esc(e.login)}">${esc(e.login)}</a></span>`).join(' · ')}</p>` : ''}

<h2>Tus publicaciones</h2>
<p class="muted">Crea un link por cada publicación y úsalo en vez del link directo. Escribe dónde y qué: <code>x-reaper</code>, <code>linkedin-cartero</code>. Si quieres otro destino, agrégalo después de un espacio.</p>
${msg}
<form method="post" action="/links"><input name="q" placeholder="x-reaper" required autocomplete="off"><button>Crear link</button></form>
${links.length ? `<table><tr><th>Link</th><th>Publicado</th><th>Clics</th><th>Visitas al perfil</th><th>Visitas al repo</th><th>Followers</th><th>Estrellas</th></tr>${links.map((l) => `<tr>
  <td><a href="${esc(env.PUBLIC_URL)}/${esc(l.slug)}">${esc(l.slug)}</a><br><small class="muted">→ ${esc(l.target.replace('https://github.com/', ''))}</small></td>
  <td>${esc(l.d0)}</td>
  <td><b>${l.clicks}</b>${l.countries ? `<br><small class="muted">${esc(l.countries)}</small>` : ''}${l.previews ? `<br><small class="muted">+${l.previews} vistas previas</small>` : ''}</td>
  <td>${vs(l.pv, l.pv_b)}</td><td>${vs(l.rv, l.rv_b)}</td>
  <td>${l.fl == null ? '—' : (l.fl > 0 ? '+' : '') + l.fl}</td><td>${vs(l.st, l.st_b)}</td></tr>`).join('')}</table>
<p class="muted">Cada número cuenta los 4 días desde que publicaste; entre paréntesis, los 4 días anteriores. Muestra qué pasó a la vez, no prueba que lo causó el post.</p>`
  : '<p class="empty">Aún no hay links.</p>'}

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
<p class="muted">GitHub no dice quién dio la estrella sin permisos de escritura; se cuenta cuántas cambian cada día.</p>
${table(stars, [['day', 'Día'], ['repo', 'Repo'], ['delta', 'Estrellas']], 'Sin cambios en las estrellas todavía.')}

<h2>Forks</h2>
${table(forks, [['created_at', 'Fecha'], ['owner', 'Usuario'], ['repo', 'Repo']], 'Sin forks registrados.')}
</html>`;

  const headers: Record<string, string> = { 'Content-Type': 'text/html; charset=utf-8' };
  const k = url.searchParams.get('k');
  if (k) headers['Set-Cookie'] = `k=${k}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`;
  return new Response(html, { headers });
}

const isoDaysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
