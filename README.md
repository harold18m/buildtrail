# pulse

Mira quién está mirando tu GitHub: analytics para un perfil de GitHub.

GitHub borra el traffic de cada repo a los 14 días y no guarda fechas de followers. Este Worker toma
una foto diaria (cron cada hora, de a 6 repos) y la guarda en D1, para tener el historial que GitHub no da.

- `/` resumen de la semana y detalle (protegido con `DASH_KEY`, `?k=` la deja en una cookie)
- `/views.svg` badge de visitas al perfil, para el README del perfil
- `/collect` corre la recolección a mano (también con `DASH_KEY`)

GitHub no dice quién visita: el "quién" sale solo de followers, estrellas y forks.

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
