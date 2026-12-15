-- Estrellas nuevas por día y repo, desde /stargazers/history (solo días con estrellas).
CREATE TABLE star_days (date TEXT, repo TEXT, stars INTEGER NOT NULL, PRIMARY KEY (date, repo));
