import { missionToJudge, type Mission, type MissionAssign, type MissionIcon, type MissionInput, type MissionLaunch } from '@bse/shared';

/** Mission d'un serveur (ou d'un cache) d'avant les phases (D120) : on complète les champs absents. */
export function withPhases(m: Mission): Mission {
  if (m.phases) return m;
  return {
    ...m,
    phases: m.objectives.map((text, i) => ({ id: `${m.id}-${i}`, text, photoIds: [], icons: [], doneAt: null })),
    progressive: false,
    icons: [],
    zoneId: null,
    area: null,
    durationMin: null,
    failOnTimeout: true,
    dueAt: null,
    remainingMs: null,
    rewardScore: 0,
    rewardCommand: 0,
    launch: null,
    leaderIds: [],
    report: null,
  };
}

export const STAGES = ['run', 'judge', 'draft', 'done'] as const;
export type Stage = (typeof STAGES)[number];
export const stageOf = (m: Mission): Stage => (m.status === 'draft' ? 'draft' : m.status !== 'assigned' ? 'done' : missionToJudge(m) ? 'judge' : 'run');

/** Bloc qui porte des photos et des icônes : le départ de la mission, ou une phase (son identifiant). */
export const START = 'start';

export interface DraftPhase {
  id: string;
  text: string;
  photoIds: string[];
  icons: MissionIcon[];
}
export interface Draft extends Omit<DraftPhase, 'id' | 'text'> {
  title: string;
  description: string;
  position: [number, number] | null;
  zoneId: string | null;
  phases: DraftPhase[];
  progressive: boolean;
  durationMin: number | null;
  failOnTimeout: boolean;
  rewardScore: number;
  rewardCommand: number;
  to: Required<MissionAssign>;
  /** null : départ à la main. */
  when: MissionLaunch['when'] | null;
}

export const emptyDraft = (teamId: string): Draft => ({
  title: '',
  description: '',
  photoIds: [],
  icons: [],
  position: null,
  zoneId: null,
  phases: [],
  progressive: true,
  durationMin: null,
  failOnTimeout: true,
  rewardScore: 0,
  rewardCommand: 0,
  to: { target: 'team', teamId, unitId: null, membershipId: null },
  when: null,
});

export const toDraft = (m: Mission, teamId: string): Draft => ({
  title: m.title,
  description: m.description,
  photoIds: m.photoIds,
  icons: m.icons,
  position: m.position,
  zoneId: m.zoneId,
  phases: m.phases.map(({ id, text, photoIds, icons }) => ({ id, text, photoIds, icons })),
  progressive: m.progressive,
  durationMin: m.durationMin,
  failOnTimeout: m.failOnTimeout,
  rewardScore: m.rewardScore,
  rewardCommand: m.rewardCommand,
  to: m.launch?.to ?? { target: m.target ?? 'team', teamId: m.teamId ?? teamId, unitId: m.unitId, membershipId: m.membershipId },
  when: m.launch?.when ?? null,
});

export const targetReady = (a: Draft['to']) => !!a.teamId && (a.target !== 'unit' || !!a.unitId) && (a.target !== 'member' || !!a.membershipId);

/** Une phase laissée vide est ignorée. `objectives` sert aux serveurs d'avant les phases. */
export function toInput(d: Draft): MissionInput {
  const { to, when, ...rest } = d;
  const phases = d.phases.filter((p) => p.text.trim()).map((p) => ({ ...p, text: p.text.trim() }));
  return {
    ...rest,
    title: d.title.trim(),
    description: d.description.trim(),
    phases,
    objectives: phases.map((p) => p.text),
    launch: when && targetReady(to) ? { to, when } : null,
  };
}

/** Copie à attribuer à d'autres : nouveaux identifiants, départ à la main. */
export function duplicate(d: Draft, title: string): Draft {
  const icons = (list: MissionIcon[]) => list.map((i) => ({ ...i, id: crypto.randomUUID() }));
  return { ...d, title: title.slice(0, 80), when: null, icons: icons(d.icons), phases: d.phases.map((p) => ({ ...p, id: crypto.randomUUID(), icons: icons(p.icons) })) };
}

/** Change le bloc `block` (départ ou phase) du brouillon. */
export function editBlock(d: Draft, block: string, change: (b: { photoIds: string[]; icons: MissionIcon[] }) => { photoIds?: string[]; icons?: MissionIcon[] }): Draft {
  if (block === START) return { ...d, ...change(d) };
  return { ...d, phases: d.phases.map((p) => (p.id === block ? { ...p, ...change(p) } : p)) };
}
