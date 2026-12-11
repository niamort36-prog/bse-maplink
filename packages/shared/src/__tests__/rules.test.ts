import { describe, expect, it } from 'vitest';
import { affiliationFor, canInviteLevel, canTransition, LEVEL } from '../index.js';

describe('règle d\'or des invitations (§2)', () => {
  it('un chef de groupe peut inviter un joueur', () => {
    expect(canInviteLevel(LEVEL.squadLeader, LEVEL.player)).toBe(true);
  });
  it('personne n\'invite à son propre grade', () => {
    expect(canInviteLevel(LEVEL.captain, LEVEL.captain)).toBe(false);
  });
  it('personne n\'invite au-dessus de soi', () => {
    expect(canInviteLevel(LEVEL.squadLeader, LEVEL.commander)).toBe(false);
  });
  it('l\'orga n\'a pas de limite, y compris pour un autre orga', () => {
    expect(canInviteLevel(LEVEL.orga, LEVEL.orga)).toBe(true);
    expect(canInviteLevel(LEVEL.orga, LEVEL.commander)).toBe(true);
  });
});

describe('BLUFOR / REDFOR (§4.3)', () => {
  it('chaque joueur voit son camp en ami', () => {
    expect(affiliationFor('a', 'a')).toBe('friend');
    expect(affiliationFor('b', 'b')).toBe('friend');
  });
  it('toute autre équipe est hostile', () => {
    expect(affiliationFor('a', 'b')).toBe('hostile');
  });
});

describe('cycle de vie d\'une partie (§3.1)', () => {
  it('une partie archivée est figée', () => {
    expect(canTransition('archived', 'running')).toBe(false);
  });
  it('on ne relance pas une partie terminée', () => {
    expect(canTransition('ended', 'running')).toBe(false);
  });
  it('pause puis reprise', () => {
    expect(canTransition('running', 'paused')).toBe(true);
    expect(canTransition('paused', 'running')).toBe(true);
  });
});
