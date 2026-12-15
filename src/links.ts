import type { Env } from './index';
import { today } from './collect';

// Las apps piden el link para armar la vista previa; eso no es una persona.
const BOT = /bot\b|bot\/|crawler|spider|facebookexternalhit|whatsapp|telegram|slack|discord|embedly|preview|headless/i;
const RESERVED = new Set(['', 'views.svg', 'collect', 'links', 'favicon.ico', 'robots.txt']);

export const slugify = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');

export async function redirect(req: Request, env: Env, ctx: ExecutionContext, slug: string): Promise<Response> {
  const link = await env.DB.prepare('SELECT target FROM links WHERE slug = ?').bind(slug).first<{ target: string }>();
  const profile = `https://github.com/${env.GH_USER}`;
  if (!link) return Response.redirect(profile, 302); // un link mal escrito igual lleva al perfil
  const now = new Date().toISOString();
  ctx.waitUntil(
    env.DB.prepare('INSERT INTO clicks (slug, ts, day, referer, country, bot) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(slug, now, today(), req.headers.get('Referer'), (req as any).cf?.country ?? null,
        BOT.test(req.headers.get('User-Agent') ?? '') ? 1 : 0)
      .run(),
  );
  return new Response(null, { status: 302, headers: { Location: link.target, 'Cache-Control': 'no-store' } });
}

// "x-reaper" o "x-reaper https://destino". Sin destino: el repo propio que nombra el slug, o el perfil.
export async function createLink(env: Env, input: string): Promise<{ slug: string; target: string; url: string } | { error: string }> {
  const [raw, given] = input.trim().split(/\s+/);
  const slug = slugify(raw ?? '');
  if (!slug || RESERVED.has(slug)) return { error: 'Escribe un nombre para el link, por ejemplo x-reaper.' };
  if (given && !/^https:\/\//.test(given)) return { error: 'El destino tiene que empezar con https://' };

  let target = given;
  let repo: string | null = null;
  if (!target) {
    const name = slug.split('-').slice(1).join('-');
    const own = name
      ? await env.DB.prepare('SELECT repo FROM repo_daily WHERE lower(repo) = ? ORDER BY day DESC LIMIT 1').bind(name).first<{ repo: string }>()
      : null;
    repo = own?.repo ?? null;
    target = `https://github.com/${env.GH_USER}${repo ? '/' + repo : ''}`;
  } else {
    const m = given.match(new RegExp(`^https://github\\.com/${env.GH_USER}/([^/?#]+)`, 'i'));
    repo = m ? m[1] : null;
  }

  const res = await env.DB.prepare('INSERT OR IGNORE INTO links (slug, target, repo, created_at) VALUES (?, ?, ?, ?)')
    .bind(slug, target, repo, new Date().toISOString()).run();
  if (!res.meta.changes) return { error: `Ya existe un link llamado ${slug}.` };
  return { slug, target, url: `${env.PUBLIC_URL}/${slug}` };
}
