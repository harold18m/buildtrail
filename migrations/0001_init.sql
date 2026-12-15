-- GitHub no guarda historial: cada tabla es una foto diaria o un evento con fecha.
CREATE TABLE profile_daily (day TEXT PRIMARY KEY, followers INTEGER, following INTEGER, public_repos INTEGER);
CREATE TABLE followers_snapshot (day TEXT, login TEXT, PRIMARY KEY (day, login));
CREATE TABLE repo_daily (
  day TEXT, repo TEXT, stars INTEGER, forks INTEGER, watchers INTEGER,
  done INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, repo)
);
CREATE TABLE stars (repo TEXT, login TEXT, starred_at TEXT, first_seen TEXT, last_seen TEXT, PRIMARY KEY (repo, login));
CREATE TABLE forks (repo TEXT, owner TEXT, created_at TEXT, first_seen TEXT, last_seen TEXT, PRIMARY KEY (repo, owner));
-- traffic: GitHub da 14 días por día; se sobrescribe con el dato más nuevo
CREATE TABLE traffic_daily (
  date TEXT, repo TEXT,
  views INTEGER NOT NULL DEFAULT 0, view_uniques INTEGER NOT NULL DEFAULT 0,
  clones INTEGER NOT NULL DEFAULT 0, clone_uniques INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, repo)
);
-- referrers y paths: GitHub solo da el total de 14 días, así que se guarda la foto de cada día
CREATE TABLE referrers_snapshot (day TEXT, repo TEXT, referrer TEXT, count INTEGER, uniques INTEGER, PRIMARY KEY (day, repo, referrer));
CREATE TABLE paths_snapshot (day TEXT, repo TEXT, path TEXT, title TEXT, count INTEGER, uniques INTEGER, PRIMARY KEY (day, repo, path));
CREATE TABLE profile_views (day TEXT PRIMARY KEY, count INTEGER NOT NULL);
