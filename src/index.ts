import { collect } from './collect';
import { badge } from './badge';
import { page } from './page';
import { createLink, redirect } from './links';

export interface Env {
  DB: D1Database;
  GH_USER: string;
  PUBLIC_URL: string;
  GITHUB_TOKEN?: string; // fine-grained, solo lectura; sin él no hay traffic ni estrellas
  TOKEN_EXPIRES?: string; // fecha de vencimiento del GITHUB_TOKEN, para avisar en la página
  DASH_KEY?: string; // protege la página, /links y /collect
}

export const authorized = (req: Request, env: Env) => {
  if (!env.DASH_KEY) return true;
  const url = new URL(req.url);
  return url.searchParams.get('k') === env.DASH_KEY ||
    req.headers.get('Authorization') === `Bearer ${env.DASH_KEY}` ||
    (req.headers.get('Cookie') ?? '').includes(`k=${env.DASH_KEY}`);
};

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path === '/views.svg') return badge(env);
    if (path === '/') return page(req, env);
    if (path === '/collect' && authorized(req, env)) return Response.json(await collect(env));
    if (path === '/links' && req.method === 'POST' && authorized(req, env)) {
      const form = await req.formData();
      const result = await createLink(env, String(form.get('q') ?? ''));
      if (req.headers.get('Accept')?.includes('application/json')) return Response.json(result, { status: 'error' in result ? 400 : 201 });
      const back = new URL('/', url);
      if ('error' in result) back.searchParams.set('error', result.error);
      else back.searchParams.set('nuevo', result.slug);
      return Response.redirect(back.toString(), 303);
    }
    const slug = path.slice(1);
    if (/^[a-z0-9-]+$/.test(slug)) return redirect(req, env, ctx, slug);
    return new Response('not found', { status: 404 });
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(collect(env));
  },
};
