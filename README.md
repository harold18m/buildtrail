# pulse

Qué de lo que publicas afuera (posts, repos, PRs) trae gente a tu perfil de GitHub, para repetirlo.

En vivo en https://pulse.harold18m.dev (la página pide `DASH_KEY`).

GitHub borra el traffic de cada repo a los 14 días y no guarda fechas de followers. Este Worker toma
una foto diaria (cron cada hora, de a 6 repos) y la guarda en D1, para tener el historial que GitHub no da.

- `/` resumen de la semana y detalle (protegido con `DASH_KEY`, `?k=` la deja en una cookie)
- `/<slug>` link rastreable de una publicación: cuenta el clic (fecha, referer, país; marca las vistas previas de bots) y redirige
- `/views.svg` badge de visitas al perfil, para el README del perfil
- `/collect` corre la recolección a mano (también con `DASH_KEY`)

GitHub no dice quién visita: el "quién" sale solo de followers, estrellas y forks.

## Crear un link por publicación

```sh
scripts/link.sh x-reaper                       # -> pulse.harold18m.dev/x-reaper
scripts/link.sh linkedin-cartero               # sin destino: el repo propio que nombra (cartero) o el perfil
scripts/link.sh x-reaper https://github.com/platanus-hack/platanus-hack-26-cl-team-7
```

O el formulario de la página. Cada link es el registro de la publicación: la página muestra sus clics y lo que pasó
en GitHub los 4 días siguientes (visitas, followers, estrellas) contra los 4 días anteriores.

## Secretos

```sh
wrangler secret put GITHUB_TOKEN   # fine-grained, solo lectura: Administration (traffic) y Metadata, todos los repos
wrangler secret put DASH_KEY
```

## Deploy

```sh
npx wrangler deploy                                  # crea la D1 "pulse" la primera vez
npx wrangler d1 migrations apply pulse --remote
```

Los días se cuentan en UTC.
