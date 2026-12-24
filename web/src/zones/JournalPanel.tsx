import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { JournalEntry, LiveMember } from '@bse/shared';
import { api } from '../api/client';
import type { LiveSocket } from '../live/useLiveGame';
import { hhmm } from '../objects/render';

type Filter = 'all' | 'zones' | 'players';
const ZONE_TYPES = new Set(['zone_enter', 'zone_exit', 'zone_created', 'zone_updated', 'zone_deleted']);

/** Phrase affichée pour une entrée du journal. Pur. */
export function describeEntry(e: JournalEntry, nameOf: (id: string) => string, t: TFunction, teamNameOf: (id: string) => string = () => ''): string {
  const p = e.payload as Record<string, unknown>;
  // Un joueur sorti n'est plus dans la photo live : le serveur joint alors son pseudo (D63).
  const known = typeof p.membershipId === 'string' ? nameOf(p.membershipId) : '';
  const who = known && known !== '?' ? known : typeof p.nickname === 'string' ? p.nickname : known;
  switch (e.type) {
    case 'zone_enter':
    case 'zone_exit':
      return String(p.message ?? '');
    case 'zone_created':
    case 'zone_updated':
      return t(`journal.${e.type}`, { name: (p.zone as { name?: string } | undefined)?.name ?? '' });
    case 'zone_deleted':
      return t('journal.zone_deleted', { name: String(p.name ?? '') });
    case 'player_status':
      return t('journal.player_status', { name: who, status: t(`playerStatus.${String(p.status)}`) });
    case 'gps_anomaly':
      return t('journal.gps_anomaly', { name: who });
    case 'player_removed':
      return t('journal.player_removed', { name: who });
    case 'player_left':
      return t('journal.player_left', { name: who });
    case 'mission_assigned':
      return t('journal.mission_assigned', { title: String(p.title ?? ''), name: String(p.targetName ?? '') });
    case 'mission_phase':
      return t(p.done ? 'journal.mission_phase' : 'journal.mission_phase_reopened', { title: String(p.title ?? ''), phase: String(p.phase ?? ''), name: String(p.name ?? '') || t('chat.channel.orga') });
    case 'mission_report':
      return t('journal.mission_report', { title: String(p.title ?? ''), name: String(p.name ?? ''), text: String(p.text ?? '') });
    case 'mission_expired':
      return t('journal.mission_expired', { title: String(p.title ?? ''), name: String(p.targetName ?? '') });
    case 'mission_resolved':
      if (p.expired) return t('journal.mission_failed_time', { title: String(p.title ?? ''), name: String(p.targetName ?? '') });
      return t(p.result === 'success' ? 'journal.mission_resolved_success' : 'journal.mission_resolved_failure', { title: String(p.title ?? ''), name: String(p.targetName ?? '') });
    case 'referee_note':
      return t(p.kind === 'warning' ? 'journal.referee_warning' : 'journal.referee_good', {
        by: String(p.byName ?? ''),
        name: String(p.targetName ?? ''),
        note: p.note ? ` : ${String(p.note)}` : '',
      });
    case 'perk_activated':
      return t('journal.perk_activated', { name: who, perk: t(`perks.ids.${String(p.perkId)}`) });
    case 'perk_neutralized':
      return t('journal.perk_neutralized');
    case 'perk_intercept':
      return t('journal.perk_intercept', { team: teamNameOf(String(p.teamId ?? '')), body: String(p.body ?? '') });
    case 'game_status':
      return t('journal.game_status', { status: t(`status.${String(p.status)}`) });
    case 'flag_captured':
      return t('journal.flag_captured', { name: who, flag: String(p.name ?? ''), team: teamNameOf(String(p.teamId ?? '')) });
    case 'flag_created':
    case 'flag_updated':
    case 'flag_deleted':
      return t(`journal.${e.type}`, { flag: String(p.name ?? '') });
    case 'flag_capture_started':
      return t('journal.flag_capture_started', { name: who, flag: String(p.name ?? ''), team: teamNameOf(String(p.teamId ?? '')) });
    case 'flag_capture_cancelled':
      return t('journal.flag_capture_cancelled', { flag: String(p.name ?? ''), team: teamNameOf(String(p.teamId ?? '')), reason: t(`flags.cancelReason.${String(p.reason ?? 'flag')}`) });
    case 'flag_alarm':
      return t('journal.flag_alarm', { flag: String(p.flagName ?? ''), team: teamNameOf(String(p.teamId ?? '')) });
    case 'score_adjusted': {
      const delta = Number(p.delta ?? 0);
      return t('journal.score_adjusted', { team: teamNameOf(String(p.teamId ?? '')), delta: `${delta > 0 ? '+' : ''}${delta}`, reason: String(p.reason ?? '') });
    }
    case 'score_reset':
      return t('journal.score_reset');
    case 'flag_victory':
      return p.teamId
        ? t('journal.flag_victory', { team: teamNameOf(String(p.teamId)), reason: t(`flags.score.reasons.${String(p.reason)}`) })
        : t('journal.flag_draw', { reason: t(`flags.score.reasons.${String(p.reason)}`) });
    case 'escort_enter':
    case 'escort_step':
      return t(`journal.${e.type}`, { zone: String(p.zoneName ?? ''), team: teamNameOf(String(p.teamId ?? '')) });
    case 'escort_victory':
      return t('journal.escort_victory', { side: p.teamId ? teamNameOf(String(p.teamId)) : t(p.side === 'attackers' ? 'escort.attackers' : 'escort.defenders'), reason: t(`escort.reasons.${String(p.reason)}`) });
    case 'mortar_shot':
      return t('journal.mortar_shot', { team: teamNameOf(String(p.teamId ?? '')), by: String(p.by ?? '?') });
    case 'mortar_impact': {
      const hits = Array.isArray(p.hits) ? (p.hits as Array<{ name?: string }>).map((h) => h.name).filter(Boolean) : [];
      return hits.length ? t('journal.mortar_impact_hits', { team: teamNameOf(String(p.teamId ?? '')), names: hits.join(', ') }) : t('journal.mortar_impact', { team: teamNameOf(String(p.teamId ?? '')) });
    }
    case 'medic_draw': {
      const pos = Array.isArray(p.position) ? (p.position as number[]) : null;
      const card = [p.card, p.severity].filter(Boolean).join(' · ');
      return t(pos ? 'journal.medic_draw_at' : 'journal.medic_draw', { name: String(p.name ?? '?'), team: teamNameOf(String(p.teamId ?? '')), card: card || '—', lat: pos?.[1]?.toFixed(5), lon: pos?.[0]?.toFixed(5) });
    }
    case 'escort_reset':
      return t('journal.escort_reset');
    case 'rush_captured':
      return t(p.forced ? 'journal.rush_given' : 'journal.rush_captured', { zone: String(p.zoneName ?? ''), team: teamNameOf(String(p.teamId ?? '')), n: Number(p.index ?? 0), total: Number(p.total ?? 0) });
    case 'rush_returned':
      return t('journal.rush_returned', { zone: String(p.zoneName ?? '') });
    case 'rush_reset':
      return t('journal.rush_reset');
    case 'br_started':
      return t('journal.br_started');
    case 'br_eliminated':
      return t('journal.br_eliminated', { name: String(p.name ?? '?'), reason: t(`br.elim.${String(p.reason ?? 'orga')}`) });
    case 'br_revived':
      return t('journal.br_revived', { name: String(p.name ?? '?') });
    case 'br_victory':
      return p.reason === 'last' ? t('journal.br_victory', { name: String(p.name ?? '?') }) : t(`br.reasons.${String(p.reason)}`);
    case 'br_reset':
      return t('journal.br_reset');
    case 'command_points': {
      const delta = Number(p.delta ?? 0);
      return t('journal.command_points', { team: teamNameOf(String(p.teamId ?? '')), delta: `${delta > 0 ? '+' : ''}${delta}`, why: commandReason(t, String(p.reason), String(p.detail ?? '')), balance: Number(p.balance ?? 0) });
    }
    case 'perk_cancelled':
      return t('journal.perk_cancelled', { perk: t(`perks.ids.${String(p.perkId)}`) });
    default:
      return e.type;
  }
}

/** Journal d'événements de la partie (§3.7) : historique + nouvelles entrées en direct. */
export function JournalPanel({ gameId, socket, members, teams = [] }: { gameId: string; socket: LiveSocket | null; members: LiveMember[]; teams?: ReadonlyArray<{ id: string; name: string }> }) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    let alive = true;
    void api<JournalEntry[]>(`/games/${gameId}/journal?limit=200`).then((list) => alive && setEntries(list), () => {});
    return () => {
      alive = false;
    };
  }, [gameId]);

  useEffect(() => {
    if (!socket) return;
    const add = (e: JournalEntry) => setEntries((list) => (list.some((x) => x.id === e.id) ? list : [e, ...list].slice(0, 500)));
    socket.on('journal:new', add);
    return () => {
      socket.off('journal:new', add);
    };
  }, [socket]);

  const nameOf = (id: string) => {
    const m = members.find((x) => x.membershipId === id);
    return m ? m.callsign || m.nickname : '?';
  };
  const shown = entries.filter((e) => (filter === 'all' ? true : filter === 'zones' ? ZONE_TYPES.has(e.type) : !ZONE_TYPES.has(e.type)));

  return (
    <section className="panel">
      <div className="field-row" role="radiogroup" aria-label={t('journal.filter')}>
        {(['all', 'zones', 'players'] as const).map((f) => (
          <button key={f} className="btn" role="radio" aria-checked={filter === f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {t(`journal.filters.${f}`)}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="dim">{t('journal.empty')}</p>
      ) : (
        <ol className="journal">
          {shown.map((e) => (
            <li key={e.id} className={e.isKeyEvent ? 'key' : undefined}>
              <span className="data dim">{hhmm(e.occurredAt)}</span> {describeEntry(e, nameOf, t, (id) => teams.find((x) => x.id === id)?.name ?? '')}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Raison lisible d'un mouvement de points de commandement (D88). */
export function commandReason(t: TFunction, reason: string, detail: string): string {
  if (reason === 'perk') return t('command.reason.perk', { perk: t(`perks.ids.${detail}`) });
  if (reason === 'orga') return detail ? t('command.reason.orgaNote', { note: detail }) : t('command.reason.orga');
  return detail ? `${t(`command.reason.${reason}`)} · ${detail}` : t(`command.reason.${reason}`);
}
