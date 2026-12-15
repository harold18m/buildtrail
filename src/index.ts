export interface Env {
  DB: D1Database;
  GH_USER: string;
  GITHUB_TOKEN?: string; // fine-grained, solo lectura; sin él no hay traffic
  DASH_KEY?: string; // protege la página y /collect
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return new Response('not found', { status: 404 });
  },
};
