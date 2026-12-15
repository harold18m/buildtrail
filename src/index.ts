import { collect } from './collect';
import { badge } from './badge';
import { page } from './page';

export interface Env {
  DB: D1Database;
  GH_USER: string;
  GITHUB_TOKEN?: string; // fine-grained, solo lectura; sin él no hay traffic
  DASH_KEY?: string; // protege la página y /collect
}

export const authorized = (req: Request, env: Env) => {
  if (!env.DASH_KEY) return true;
  const url = new URL(req.url);
  return url.searchParams.get('k') === env.DASH_KEY || (req.headers.get('Cookie') ?? '').includes(`k=${env.DASH_KEY}`);
};

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/views.svg') return badge(env);
    if (url.pathname === '/') return page(req, env);
    if (url.pathname === '/collect' && authorized(req, env)) return Response.json(await collect(env));
    return new Response('not found', { status: 404 });
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(collect(env));
  },
};
