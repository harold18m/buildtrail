import type { Env } from './index';
import { authorized } from './index';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const isoDaysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const fmtDay = (d: string) => { const [, m, dd] = d.split('-'); return `${+dd}/${+m}`; };

// Estrellas nuevas por día (desde /stargazers/history).
const SD = 'sd AS (SELECT date AS day, repo, stars AS delta FROM star_days)';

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
WITH sd AS (SELECT date AS day, repo, stars AS delta FROM star_days),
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
  const [week, followers, events, stars, forks, repoVisits, traffic, profileDays, referrers, paths, last, links] = (await env.DB.batch([
    q(`WITH ${SD} SELECT
      (SELECT COALESCE(SUM(view_uniques),0) FROM traffic_daily WHERE date > date('now','-7 day')) AS people,
      (SELECT COALESCE(SUM(view_uniques),0) FROM traffic_daily WHERE date <= date('now','-7 day') AND date > date('now','-14 day')) AS people_prev,
      (SELECT COALESCE(SUM(count),0) FROM profile_views WHERE day > date('now','-7 day')) AS pv,
      (SELECT COALESCE(SUM(count),0) FROM profile_views WHERE day <= date('now','-7 day') AND day > date('now','-14 day')) AS pv_prev,
      (SELECT COALESCE(SUM(views),0) FROM traffic_daily WHERE date > date('now','-7 day')) AS rv,
      (SELECT COALESCE(SUM(views),0) FROM traffic_daily WHERE date <= date('now','-7 day') AND date > date('now','-14 day')) AS rv_prev,
      (SELECT COALESCE(SUM(delta),0) FROM sd WHERE day > date('now','-7 day')) AS st,
      (SELECT COUNT(*) FROM forks WHERE created_at > date('now','-7 day')) AS fk`),
    q('SELECT day, followers, following FROM profile_daily ORDER BY day DESC LIMIT 8'),
    q(FOLLOWER_EVENTS),
    q(`WITH ${SD} SELECT day, repo, delta FROM sd ORDER BY day DESC LIMIT 20`),
    q('SELECT repo, owner, created_at FROM forks ORDER BY created_at DESC LIMIT 20'),
    q(`SELECT repo, SUM(views) AS views, SUM(view_uniques) AS uniques, SUM(clones) AS clones
       FROM traffic_daily WHERE date > date('now','-14 day') GROUP BY repo ORDER BY views DESC, clones DESC`),
    q(`SELECT date, SUM(views) AS views FROM traffic_daily WHERE date > date('now','-30 day') GROUP BY date`),
    q(`SELECT day, count FROM profile_views WHERE day > date('now','-30 day')`),
    q(`SELECT repo, referrer, count, uniques FROM referrers_snapshot
       WHERE day = (SELECT MAX(day) FROM referrers_snapshot) ORDER BY uniques DESC, count DESC LIMIT 12`),
    q(`SELECT repo, path, title, count, uniques FROM paths_snapshot
       WHERE day = (SELECT MAX(day) FROM paths_snapshot) ORDER BY count DESC LIMIT 10`),
    q('SELECT MAX(day) AS day FROM profile_daily'),
    q(LINKS),
  ])).map((r) => r.results as any[]);

  const url = new URL(req.url);
  const w = week[0];
  const user = env.GH_USER;

  // --- avisos
  const nuevo = url.searchParams.get('nuevo');
  const error = url.searchParams.get('error');
  const short = env.PUBLIC_URL.replace('https://', '');
  const msg = error ? `<p class="note bad">${esc(error)}</p>`
    : nuevo ? `<p class="note good">Listo. Pega este link en tu publicación: <b>${esc(short)}/${esc(nuevo)}</b></p>` : '';
  const expires = env.TOKEN_EXPIRES ? Math.ceil((Date.parse(env.TOKEN_EXPIRES) - Date.now()) / 864e5) : null;
  const tokenWarn = expires != null && expires <= 21
    ? `<p class="note bad">${expires > 0 ? `El token de GitHub vence en ${expires} días` : 'El token de GitHub venció'} (${esc(env.TOKEN_EXPIRES)}). Renuévalo en github.com/settings/personal-access-tokens y cárgalo con <code>wrangler secret put GITHUB_TOKEN</code>.</p>` : '';

  // --- la frase de arriba
  const weekLinks = links.filter((l) => l.d0 > isoDaysAgo(7));
  const topLink = [...weekLinks].sort((a, b) => b.clicks - a.clicks)[0];
  const topRef = referrers[0];
  const source = topLink && topLink.clicks >= (topRef?.uniques ?? 0) && topLink.clicks > 0
    ? `tu link <b>${esc(topLink.slug)}</b>`
    : topRef ? `<b>${esc(topRef.referrer)}</b> → <b>${esc(topRef.repo)}</b>` : '';
  const insight = w.people > 0
    ? `Esta semana <em>${w.people} ${w.people === 1 ? 'persona llegó' : 'personas llegaron'}</em> a tu trabajo.${source ? ` Lo que más trajo: ${source}.` : ''}`
    : links.length
      ? 'Esta semana nadie llegó a tus repos todavía. Comparte tus links donde está tu audiencia.'
      : 'Esta semana nadie llegó a tus repos todavía. Crea tu primer link abajo y compártelo.';

  const trend = (now: number, prev: number) => {
    const d = now - prev;
    if (d === 0) return `<span class="flat">igual que la semana anterior</span>`;
    return `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}</span> vs. semana anterior (${prev})`;
  };
  const fNow = followers[0];
  const fWeekAgo = followers[followers.length - 1];
  const fDelta = fNow && fWeekAgo ? fNow.followers - fWeekAgo.followers : 0;
  const sign = (n: number) => (n > 0 ? `+${n}` : String(n));

  // --- gráfico: 30 días, perfil y repos, con una marca por cada link creado
  const days = Array.from({ length: 30 }, (_, i) => isoDaysAgo(29 - i));
  const repoBy = new Map(traffic.map((t) => [t.date, t.views]));
  const profBy = new Map(profileDays.map((p) => [p.day, p.count]));
  const repoS = days.map((d) => repoBy.get(d) ?? 0);
  const profS = days.map((d) => profBy.get(d) ?? 0);
  const W = 720, H = 220, L = 34, R = 10, T = 22, B = 26;
  const top = Math.max(4, ...repoS, ...profS);
  const step = Math.ceil(top / 4);
  const ymax = step * 4;
  const x = (i: number) => L + (i * (W - L - R)) / (days.length - 1);
  const y = (v: number) => T + (H - T - B) * (1 - v / ymax);
  const line = (s: number[]) => s.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const area = (s: number[]) => `${line(s)}L${x(s.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`;
  const grid = [0, 1, 2, 3, 4].map((k) => `<line x1="${L}" x2="${W - R}" y1="${y(k * step)}" y2="${y(k * step)}" class="grid"/><text x="${L - 8}" y="${y(k * step) + 4}" class="axis" text-anchor="end">${k * step}</text>`).join('');
  const ticks = days.map((d, i) => (i % 7 === 1 || i === days.length - 1) ? `<text x="${x(i)}" y="${H - 6}" class="axis" text-anchor="${i === days.length - 1 ? 'end' : 'middle'}">${fmtDay(d)}</text>` : '').join('');
  const marks = links.filter((l) => days.includes(l.d0)).map((l) => {
    const i = days.indexOf(l.d0);
    return `<g class="mark"><line x1="${x(i)}" x2="${x(i)}" y1="${T - 6}" y2="${y(0)}"/><circle cx="${x(i)}" cy="${T - 6}" r="3.5"/><title>${esc(l.slug)} · ${fmtDay(l.d0)}</title></g>`;
  }).join('');
  const dots = (s: number[], cls: string, label: string) => s.map((v, i) => v ? `<circle cx="${x(i)}" cy="${y(v)}" r="3" class="${cls}"><title>${fmtDay(days[i])}: ${v} ${label}</title></circle>` : '').join('');
  const chart = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Visitas por día en los últimos 30 días">${grid}${ticks}
<path d="${area(repoS)}" class="area-repo"/><path d="${line(repoS)}" class="line-repo"/><path d="${line(profS)}" class="line-prof"/>
${dots(repoS, 'dot-repo', 'visitas a repos')}${dots(profS, 'dot-prof', 'visitas al perfil')}${marks}</svg>`;
  const markLegend = links.filter((l) => days.includes(l.d0)).length
    ? '<span><i class="k-mark"></i>publicaste un link</span>'
    : '<span class="muted">Las publicaciones aparecerán aquí como marcas: crea tu primer link y compártelo.</span>';

  // --- publicaciones
  const chip = (label: string, after: number, before: number, signed = false) => {
    const d = after - before;
    const cls = d > 0 ? 'up' : d < 0 ? 'down' : 'flat';
    return `<div class="chip"><span class="chip-l">${label}</span><span class="chip-v">${signed ? sign(before) : before}<span class="arrow">→</span><b class="${cls}">${signed ? sign(after) : after}</b></span></div>`;
  };
  const linkCards = links.length ? links.map((l) => `<article class="post">
  <div class="post-head">
    <div><a class="slug" href="${esc(env.PUBLIC_URL)}/${esc(l.slug)}">${esc(short)}/<b>${esc(l.slug)}</b></a>
    <p class="muted small">${fmtDay(l.d0)} · lleva a ${esc(l.target.replace('https://github.com/', ''))}</p></div>
    <div class="clicks"><b>${l.clicks}</b><span>clics</span>${l.previews ? `<small class="muted">+${l.previews} vistas previas</small>` : ''}</div>
  </div>
  <div class="chips">${chip('Perfil', l.pv, l.pv_b)}${chip(l.repo ? esc(l.repo) : 'Repos', l.rv, l.rv_b)}${chip('Followers', l.fl ?? 0, 0, true)}${chip('Estrellas', l.st, l.st_b)}</div>
  ${l.countries ? `<p class="muted small">Desde: ${esc(l.countries)}</p>` : ''}
</article>`).join('') + '<p class="muted small">Cada fila compara los 4 días antes de publicar con los 4 días después. Muestra qué pasó a la vez, no prueba que lo causó el post.</p>'
    : `<div class="empty-box"><b>Crea tu primer link y compártelo.</b><p>Escribe dónde lo vas a publicar y de qué trata, por ejemplo <code>x-reaper</code>. Usa ese link en tu post en vez del link directo y aquí verás cuánta gente trajo.</p></div>`;

  // --- detalle
  const maxRef = Math.max(1, ...referrers.map((r) => r.uniques));
  const refBars = referrers.length ? referrers.map((r) => `<div class="hbar"><span class="hbar-l">${esc(r.referrer)} <small class="muted">→ ${esc(r.repo)}</small></span><span class="hbar-t"><i style="width:${(r.uniques / maxRef) * 100}%"></i></span><b>${r.uniques}</b></div>`).join('')
    : '<p class="empty">Aún no hay orígenes. Aparecen cuando alguien llega a un repo desde otro sitio.</p>';
  const seen = repoVisits.filter((r) => r.views > 0);
  const unseen = repoVisits.length - seen.length;
  const repoRows = seen.length ? `<table><tr><th>Repo</th><th class="n">Visitas</th><th class="n">Personas</th><th class="n">Clones</th></tr>${seen.map((r) => `<tr><td><a href="https://github.com/${esc(user)}/${esc(r.repo)}">${esc(r.repo)}</a></td><td class="n">${r.views}</td><td class="n">${r.uniques}</td><td class="n">${r.clones}</td></tr>`).join('')}</table>${unseen ? `<p class="muted small">${unseen} repos más sin visitas en 14 días.</p>` : ''}`
    : '<p class="empty">Ningún repo tuvo visitas en 14 días. Un link en tu próximo post cambia eso.</p>';
  const pathRows = paths.length ? `<table><tr><th>Página</th><th class="n">Visitas</th></tr>${paths.map((p) => `<tr><td class="path"><a href="https://github.com${esc(p.path)}" title="${esc(p.path)}">${esc(p.path.replace(`/${user}/`, ''))}</a></td><td class="n">${p.count}</td></tr>`).join('')}</table>`
    : '<p class="empty">Sin páginas vistas todavía.</p>';
  const eventRows = events.length ? `<ul class="list">${events.slice(0, 15).map((e) => `<li><span class="${e.kind === 'nuevo' ? 'up' : 'down'}">${e.kind === 'nuevo' ? '+' : '−'}</span> <a href="https://github.com/${esc(e.login)}">${esc(e.login)}</a> <small class="muted">${fmtDay(e.day)}</small></li>`).join('')}</ul>`
    : '<p class="empty">Sin cambios todavía. Desde mañana verás aquí quién te empezó a seguir y quién dejó de hacerlo.</p>';
  const starRows = stars.length ? `<ul class="list">${stars.map((s) => `<li><span class="up">+${s.delta}</span> ${esc(s.repo)} <small class="muted">${fmtDay(s.day)}</small></li>`).join('')}</ul>`
    : '<p class="empty">Sin estrellas todavía.</p>';
  const forkRows = forks.length ? `<ul class="list">${forks.map((f) => `<li><a href="https://github.com/${esc(f.owner)}">${esc(f.owner)}</a> → ${esc(f.repo)} <small class="muted">${fmtDay(f.created_at.slice(0, 10))}</small></li>`).join('')}</ul>`
    : '<p class="empty">Sin forks todavía.</p>';

  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><meta name="theme-color" content="#0d1117"><meta name="robots" content="noindex">
<title>buildtrail · ${esc(user)}</title>
<style>
:root{--bg:#0d1117;--panel:#161b22;--line:#30363d;--ink:#e6edf3;--muted:#8b949e;--green:#3fb950;--blue:#58a6ff;--orange:#d29922;--red:#f85149;--r:10px}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif;font-variant-numeric:tabular-nums}
.wrap{max-width:1040px;margin:0 auto;padding:28px 20px 64px}
a{color:var(--blue);text-decoration:none}a:hover{text-decoration:underline}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;background:#6e768166;padding:1px 6px;border-radius:6px}
.muted{color:var(--muted)}.small{font-size:13px;margin:.3rem 0 0}
.up{color:var(--green)}.down{color:var(--red)}.flat{color:var(--muted)}
header{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap;padding-bottom:18px;border-bottom:1px solid var(--line)}
.brand{font:600 15px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--ink)}.brand span{color:var(--green)}
.insight{font-size:clamp(22px,3.2vw,30px);line-height:1.3;font-weight:600;letter-spacing:-.01em;margin:28px 0 22px;max-width:30ch}
.insight em{font-style:normal;color:var(--green)}.insight b{color:var(--blue);font-weight:600}
.note{padding:10px 14px;border-radius:var(--r);border:1px solid}.good{border-color:#2ea04366;background:#2ea0431a}.bad{border-color:#f8514966;background:#f851491a}
.kpis{display:grid;grid-template-columns:1.4fr repeat(4,1fr);gap:12px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:16px}
.card b{display:block;font-size:26px;line-height:1.2;font-weight:600}.card span{color:var(--muted);font-size:13px}
.hero{border-color:#2ea04366}.hero b{font-size:52px;letter-spacing:-.02em}.hero .lbl{color:var(--ink);font-size:15px;display:block}.hero .tr{font-size:13px;color:var(--muted)}
h2{font-size:18px;margin:44px 0 6px}h2+p{margin:0 0 14px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:18px}
.legend{display:flex;gap:18px;flex-wrap:wrap;font-size:13px;margin-bottom:8px}.legend i{display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:6px;vertical-align:middle}
.k-repo{background:var(--blue)}.k-prof{background:var(--green)}.k-mark{background:var(--orange);height:12px!important;width:2px!important}
svg{width:100%;height:auto;display:block}.chart{overflow-x:auto}
.grid{stroke:#21262d}.axis{fill:var(--muted);font-size:11px}
.line-repo,.line-prof{fill:none;stroke-width:2;stroke-linejoin:round}.line-repo{stroke:var(--blue)}.line-prof{stroke:var(--green)}
.area-repo{fill:#58a6ff1f}.dot-repo{fill:var(--blue)}.dot-prof{fill:var(--green)}
.mark line{stroke:var(--orange);stroke-dasharray:3 3}.mark circle{fill:var(--orange)}
form{display:flex;gap:10px;margin:14px 0 16px}
input{flex:1;min-width:0;min-height:44px;font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:0 12px}
input:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
button{min-height:44px;font:600 14px/1 inherit;padding:0 18px;border:1px solid #f0f6fc1a;border-radius:8px;background:#238636;color:#fff;cursor:pointer;transition:background .15s,transform .1s}
button:hover{background:#2ea043}button:active{transform:translateY(1px)}
.post{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:16px;margin-bottom:12px;transition:border-color .15s}
.post:hover{border-color:#8b949e66}
.post-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
.slug{font:14px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--muted)}.slug b{color:var(--ink)}
.clicks{text-align:right;display:flex;flex-direction:column}.clicks b{font-size:28px;line-height:1}.clicks span{font-size:12px;color:var(--muted)}
.chips{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:14px}
.chip{background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px}
.chip-l{display:block;font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chip-v{font-size:15px;color:var(--muted)}.chip-v b{font-size:17px}.arrow{margin:0 6px;color:#6e7681}
.empty-box{border:1px dashed var(--line);border-radius:var(--r);padding:20px}.empty-box p{margin:.4rem 0 0;color:var(--muted)}
.empty{color:var(--muted);margin:0}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px}
.cols h3{font-size:15px;margin:0 0 12px}
.hbar{display:grid;grid-template-columns:minmax(0,1.3fr) 1fr 28px;gap:10px;align-items:center;font-size:14px;padding:5px 0}
.hbar-l{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.hbar-t{background:#21262d;height:8px;border-radius:4px}.hbar-t i{display:block;height:100%;border-radius:4px;background:var(--blue)}
.hbar b{text-align:right}
table{border-collapse:collapse;width:100%;font-size:14px;table-layout:fixed}th{color:var(--muted);font-weight:500;font-size:12px;text-align:left}
td,th{padding:7px 6px;border-bottom:1px solid #21262d}th.n,td.n{text-align:right;width:72px}
td.path{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.list{list-style:none;margin:0;padding:0}.list li{padding:6px 0;border-bottom:1px solid #21262d;font-size:14px}
footer{margin-top:48px;color:var(--muted);font-size:13px}
@media (max-width:820px){.kpis{grid-template-columns:repeat(2,1fr)}.hero{grid-column:1/-1}.cols{grid-template-columns:1fr}.chips{grid-template-columns:repeat(2,1fr)}.chart svg{min-width:560px}}
@media (max-width:420px){form{flex-direction:column}.hero b{font-size:44px}}
</style></head><body><div class="wrap">
<header><a class="brand" href="/">build<span>trail</span></a><span class="muted small">@${esc(user)} · datos al ${esc(last[0]?.day ? fmtDay(last[0].day) : '—')}</span></header>
${tokenWarn}
<h1 class="insight">${insight}</h1>

<section class="kpis" aria-label="Esta semana">
  <div class="card hero"><b>${w.people}</b><span class="lbl">${w.people === 1 ? 'persona vio' : 'personas vieron'} tus repos esta semana</span><span class="tr">${trend(w.people, w.people_prev)}</span></div>
  <div class="card"><b>${w.pv}</b><span>visitas al perfil</span></div>
  <div class="card"><b>${w.rv}</b><span>visitas a repos</span></div>
  <div class="card"><b>${fNow ? fNow.followers : '—'}</b><span>followers${fDelta ? ` · <span class="${fDelta > 0 ? 'up' : 'down'}">${sign(fDelta)}</span>` : ''}</span></div>
  <div class="card"><b>${w.st}</b><span>estrellas nuevas${w.fk ? ` · ${w.fk} forks` : ''}</span></div>
</section>

<h2>Visitas y publicaciones</h2>
<p class="muted">Últimos 30 días. Cada marca naranja es un link que creaste: mira qué pasa con las líneas después.</p>
<div class="panel">
  <div class="legend"><span><i class="k-repo"></i>visitas a repos</span><span><i class="k-prof"></i>visitas al perfil</span>${markLegend}</div>
  <div class="chart">${chart}</div>
</div>

<h2>Tus publicaciones</h2>
<p class="muted">Un link por publicación. Escribe dónde y qué, como <code>x-reaper</code> o <code>linkedin-cartero</code>; si quieres otro destino, agrégalo después de un espacio.</p>
${msg}
<form method="post" action="/links"><input name="q" placeholder="x-reaper" aria-label="Nombre del link" required autocomplete="off"><button>Crear link</button></form>
${linkCards}

<h2>De dónde llegan</h2>
<p class="muted">Últimos 14 días, según GitHub.</p>
<div class="cols">
  <div class="panel"><h3>Orígenes</h3>${refBars}</div>
  <div class="panel"><h3>Repos más vistos</h3>${repoRows}</div>
  <div class="panel"><h3>Páginas más vistas</h3>${pathRows}</div>
  <div class="panel"><h3>Quién llegó y quién se fue</h3>${eventRows}</div>
  <div class="panel"><h3>Estrellas</h3><p class="muted small" style="margin:-6px 0 10px">GitHub dice cuántas llegaron, no quién.</p>${starRows}</div>
  <div class="panel"><h3>Forks</h3>${forkRows}</div>
</div>
<footer>buildtrail · los días se cuentan en UTC</footer>
</div></body></html>`;

  const headers: Record<string, string> = { 'Content-Type': 'text/html; charset=utf-8' };
  const k = url.searchParams.get('k');
  if (k) headers['Set-Cookie'] = `k=${k}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`;
  return new Response(html, { headers });
}
