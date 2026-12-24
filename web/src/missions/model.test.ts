import { describe, expect, it } from 'vitest';
import type { Mission } from '@bse/shared';
import { duplicate, editBlock, emptyDraft, stageOf, START, toInput, withPhases } from './model';

const icon = { id: 'i', iconKey: 'task-seize', color: '#FFD24D', label: '', position: [2, 48] as [number, number] };
const draft = { ...emptyDraft('T'), title: ' Raid ', phases: [{ id: 'a', text: 'Un', photoIds: [], icons: [icon] }, { id: 'b', text: '  ', photoIds: [], icons: [] }] };

describe('missions, console (D120)', () => {
  it('mission d\'avant les phases : objectifs repris, tout visible', () => {
    const m = withPhases({ id: 'm', objectives: ['Un', 'Deux'], status: 'assigned' } as Mission);
    expect(m.phases.map((p) => p.text)).toEqual(['Un', 'Deux']);
    expect(m.progressive).toBe(false);
    expect(stageOf(m)).toBe('run');
    expect(stageOf({ ...m, durationMin: 5, remainingMs: 0 })).toBe('judge');
  });
  it('envoi : phase vide ignorée ; départ prévu seulement si le destinataire est choisi', () => {
    expect(toInput(draft)).toMatchObject({ title: 'Raid', objectives: ['Un'], launch: null });
    const when = { kind: 'time' as const, at: '2026-01-01T10:00:00.000Z' };
    expect(toInput({ ...draft, when }).launch).toMatchObject({ when, to: { teamId: 'T' } });
    expect(toInput({ ...draft, when, to: { ...draft.to, target: 'unit' } }).launch).toBeNull();
  });
  it('copie : nouveaux identifiants, sans toucher à l\'original', () => {
    const copy = duplicate(draft, 'Copie');
    expect(copy.phases[0]!.id).not.toBe('a');
    expect(copy.phases[0]!.icons[0]).toMatchObject({ iconKey: 'task-seize' });
    expect(copy.phases[0]!.icons[0]!.id).not.toBe('i');
    expect(draft.phases[0]!.id).toBe('a');
  });
  it('photos et icônes vont au départ ou à la phase voulue', () => {
    expect(editBlock(draft, START, () => ({ photoIds: ['p'] })).photoIds).toEqual(['p']);
    expect(editBlock(draft, 'a', () => ({ photoIds: ['p'] })).phases.map((p) => p.photoIds.length)).toEqual([1, 0]);
  });
});
