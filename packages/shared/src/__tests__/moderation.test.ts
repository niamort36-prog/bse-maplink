import { describe, expect, it } from 'vitest';
import { cleanText, createReportSchema, hasBannedWord } from '../moderation.js';

describe('filtre des mots injurieux (D108)', () => {
  it('masque un mot interdit, avec ou sans accents ni majuscules, au pluriel', () => {
    expect(cleanText('Bande de CONNARDS')).toBe('Bande de C*******');
    expect(cleanText('espèce d’enculé')).toBe('espèce d’e*****');
    expect(cleanText('fuck this')).toBe('f*** this');
  });
  it('laisse le vocabulaire du jeu et les mots qui en contiennent un autre', () => {
    const ok = 'Tango neutralisé au nord, on tient la position. Dickens, Scunthorpe, pédestre.';
    expect(cleanText(ok)).toBe(ok);
    expect(hasBannedWord(ok)).toBe(false);
  });
  it('laisse « retard », mot français courant, et masque toujours les insultes', () => {
    expect(cleanText('on est en retard')).toBe('on est en retard');
    expect(cleanText('on est en retard, connard')).toBe('on est en retard, c******');
  });
  it('un signalement exige un motif connu', () => {
    expect(createReportSchema.safeParse({ kind: 'message', targetId: crypto.randomUUID(), reason: 'harassment' }).success).toBe(true);
    expect(createReportSchema.safeParse({ kind: 'message', targetId: crypto.randomUUID(), reason: 'nope' }).success).toBe(false);
  });
});
