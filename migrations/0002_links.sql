-- Cada link es una publicación: se crea al publicar y su slug dice dónde (x-reaper, linkedin-cartero).
CREATE TABLE links (
  slug TEXT PRIMARY KEY,
  target TEXT NOT NULL,
  repo TEXT, -- repo propio al que apunta; NULL si apunta al perfil u otro lado
  created_at TEXT NOT NULL
);
CREATE TABLE clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL,
  ts TEXT NOT NULL,
  day TEXT NOT NULL,
  referer TEXT,
  country TEXT,
  bot INTEGER NOT NULL DEFAULT 0 -- vistas previas de X, LinkedIn, WhatsApp, Slack: no son personas
);
CREATE INDEX clicks_slug ON clicks (slug, day);
