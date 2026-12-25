import { describe, expect, it } from 'vitest';
import { addFact, DIGEST_MS, digestDue, digestProblem, digestTurns, EMPTY, recall, situationFact, type Chronicle } from '../chronicle';
import { sitrep } from '../events';
import { clock } from '../summary';
import { CENTER, NOW, state, TEAM, uuid } from './helpers';

const MIN = 60_000;
const fill = (n: number, from: Chronicle = EMPTY) => Array.from({ length: n }).reduce<Chronicle>((c, _, i) => addFact(c, `fait ${i}`, NOW + i * MIN), from);
const at = (min: number) => clock(NOW + min * MIN);

describe('journal de l\'événement', () => {
  it('garde l\'ordre et l\'heure, coupe les longs textes et borne la liste', () => {
    let c = addFact(addFact(EMPTY, 'a', NOW), 'b', NOW - 5);
    expect(c.facts.map((f) => f.at)).toEqual([NOW, NOW + 1]);
    c = addFact(c, 'x'.repeat(900), NOW + MIN);
    expect(c.facts.at(-1)!.text).toHaveLength(240);
    expect(fill(500).facts).toHaveLength(400);
  });

  it('résumé toutes les 15 min s\'il y a du neuf, plus tôt si les faits s\'accumulent', () => {
    expect(digestDue(fill(2), DIGEST_MS)).toBe(false);
    expect(digestDue(fill(3), DIGEST_MS - 1)).toBe(false);
    expect(digestDue(fill(3), DIGEST_MS)).toBe(true);
    expect(digestDue(fill(21), DIGEST_MS / 5)).toBe(true);
    expect(digestDue({ ...fill(21), until: NOW + 20 * MIN }, DIGEST_MS)).toBe(false);
  });

  it('rappelle le résumé, la suite, et un vieux fait seulement s\'il touche à la demande', () => {
    let c = addFact(EMPTY, 'Compte rendu de Renard : « un promeneur près de Bospertus »', NOW);
    c = addFact(c, 'Drapeau « Nord » pris', NOW + MIN);
    c = { ...c, summary: 'Tout va bien.', until: NOW + MIN };
    c = addFact(c, 'Homme touché : Loup', NOW + 2 * MIN);
    const text = recall(c, ['Que se passe-t-il à Bospertus ?'], 'Faucon');
    expect(text).toBe(`Résumé jusqu'à ${at(1)} : Tout va bien.\nFaits plus anciens à ce sujet :\n- ${at(0)} Compte rendu de Renard : « un promeneur près de Bospertus »\nDepuis :\n- ${at(2)} Homme touché : Loup`);
    expect(recall(EMPTY, ['x'], 'Faucon')).toBe('');
  });

  it('ne résume que le neuf, et refuse une heure inventée', () => {
    const c = { ...fill(4), summary: 'Avant.', until: NOW + MIN };
    const asked = digestTurns(c, 'Faucon', 'Bleus')[1]!.content;
    expect(asked).toContain('Avant.');
    expect(asked).toContain('fait 2');
    expect(asked).not.toContain('fait 1');
    expect(digestProblem(c, `À ${at(2)}, contact ; à ${at(3).replace(':', 'h')}, rien.`)).toBeNull();
    expect(digestProblem(c, 'À 03:33, victoire.')).toContain('03:33');
    expect(digestProblem(c, ' ')).toContain('vide');
    expect(digestProblem(c, 'x'.repeat(1300))).toContain('dépasse');
  });

  it('photographie l\'équipe : effectif, lieu, drapeaux, contacts', () => {
    const s = state();
    const text = situationFact(sitrep(s, new Map([[uuid(50), CENTER]])), TEAM, () => 'à « la Farge »');
    expect(text).toMatch(/Alpha \d+ en jeu sur \d+, à « la Farge »/);
    expect(text).toMatch(/contacts? ennemis? sur la carte$/);
  });
});
