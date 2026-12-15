# Buildtrail — is building in public actually working? Find out.

**git blame for your GitHub growth.**

You post on X, write on LinkedIn, ship a repo, land a PR somewhere. Some of it brings people to your GitHub
and most of it doesn't. GitHub won't tell you which: repo traffic disappears after 14 days, followers have no dates,
and nothing ties a visit back to the post that caused it.

Buildtrail gives every post its own short link, counts the clicks, and lines them up with what happened on
your GitHub in the days that followed: profile views, repo visits, new followers, stars.

```
buildtrail.harold18m.dev/x-reaper          → 41 clicks · profile views 63 (12 the days before) · +3 followers · +5 stars
buildtrail.harold18m.dev/linkedin-cartero  → 9 clicks  · profile views 14 (11 the days before) · +0 followers
```
<sub>Illustrative numbers. Real ones are coming: see below.</sub>

## Built in public, measured with itself

I'm building Buildtrail in public, and every post about it carries its own Buildtrail link. The launch is the
first real demo: the numbers in this README will be swapped for my own once there are some.

## What it records

- **Links per post.** `/x-reaper` counts the click (date, referer, country) and redirects. Link previews from X,
  LinkedIn, WhatsApp and Slack are counted separately so they don't inflate the numbers.
- **Daily GitHub snapshot.** Views, clones, referrers and popular pages for every public repo; followers who came and
  went; new stars per day from GitHub's stargazers history (rebuilt back ~30 weeks on the first run) and forks with dates. Stored in D1 so the history outlives GitHub's 14-day window.
- **Profile views.** A badge for your profile README: `![profile views](https://<your-domain>/views.svg)`.

GitHub doesn't say *who* visits. The "who" comes only from followers and forks.

The comparison is the 4 days after a post against the 4 days before. It shows what happened at the same time, not
proof that the post caused it.

## Run your own

One Cloudflare Worker, one D1 database, an hourly cron (6 repos per run, to fit the free plan's subrequest limit).

```sh
# wrangler.jsonc: set GH_USER, PUBLIC_URL and your route
npx wrangler deploy                                   # creates the D1 database on first deploy
npx wrangler d1 migrations apply buildtrail --remote
npx wrangler secret put GITHUB_TOKEN                  # fine-grained, read-only: Administration (repos)
npx wrangler secret put DASH_KEY                      # protects the dashboard and link creation
```

Create a link from the dashboard form, or:

```sh
scripts/link.sh x-reaper                              # no target: the own repo the slug names, or your profile
scripts/link.sh x-reaper https://github.com/org/repo
```

Days are counted in UTC. The dashboard is in Spanish for now.

## License

MIT
