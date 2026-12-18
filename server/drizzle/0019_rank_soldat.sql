-- Grade de niveau 5 : « Joueur » devient « Soldat » (seulement s'il n'a pas été renommé).
UPDATE "ranks" SET "label" = 'Soldat' WHERE "level" = 5 AND "label" = 'Joueur';
