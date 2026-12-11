# Perks

Chaque perk sera un module déclarant : `id`, schéma zod de ses paramètres,
conditions de déclenchement, effet serveur, durée, cooldown (§5). Le moteur
(phase 9) les charge depuis un registre ; ajouter un perk ne touche pas au cœur.
