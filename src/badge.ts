import type { Env } from './index';
import { today } from './collect';

// Contador de visitas al perfil: cada carga del README pide esta imagen.
export async function badge(env: Env): Promise<Response> {
  const [, total] = await env.DB.batch([
    env.DB.prepare('INSERT INTO profile_views (day, count) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET count = count + 1').bind(today()),
    env.DB.prepare('SELECT SUM(count) AS n FROM profile_views'),
  ]);
  const n = String((total.results[0] as { n: number }).n ?? 0);
  const label = 'profile views';
  const lw = label.length * 6.5 + 12;
  const vw = n.length * 7.5 + 12;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + vw}" height="20" role="img" aria-label="${label}: ${n}">
<rect width="${lw}" height="20" fill="#555"/><rect x="${lw}" width="${vw}" height="20" fill="#0a7d4f"/>
<g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle">
<text x="${lw / 2}" y="14">${label}</text><text x="${lw + vw / 2}" y="14">${n}</text></g></svg>`;
  return new Response(svg, {
    headers: {
      'Content-Type': 'image/svg+xml',
      // la caché de imágenes de GitHub (camo) respeta esto y vuelve a pedirla en cada visita
      'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
    },
  });
}
