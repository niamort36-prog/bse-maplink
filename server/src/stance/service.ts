import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  assignSlots,
  canLeadStance,
  followLeader,
  newTrack,
  placeFrom,
  stanceLayout,
  stanceUnits,
  type ChatActor,
  type GameStatus,
  type LayoutSlot,
  type Stance,
  type StanceInput,
  type StanceLayout,
  type StanceState,
  type StanceTrack,
} from '@bse/shared';
import { games, memberships, players, positions } from '../db/schema.js';
import { forbidden, HttpError } from '../errors.js';
import { rooms, soloGames } from '../live/rooms.js';

interface Entry {
  gameId: string;
  leaderId: string;
  kind: Stance['kind'];
  shape: Stance['shape'];
  spacing: number;
  track: StanceTrack;
  leader: StanceLayout['leader'];
  men: Map<string, LayoutSlot>;
}

const PLAYABLE = new Set(['open', 'running', 'paused']);

/**
 * Dispositif d'un groupe (D121) : secteurs ou formation. Le serveur place chaque homme et fait suivre la
 * formation au chef ; le chef reçoit tout le dispositif, un homme sa seule place.
 *
 * shortcut: gardé en mémoire, un redémarrage de l'API l'efface (le chef le relance) ; table si on veut le revoir au replay.
 */
export class StanceService {
  private readonly byLeader = new Map<string, Entry>();

  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  private shown(e: Entry, only?: string): Stance {
    const facing = (rel: number) => Math.round((e.track.axis + rel + 720) % 360) % 360;
    const leader = e.leader && !only ? { facing: facing(e.leader.facing), arc: e.leader.arc } : null;
    const slots = [...e.men]
      .filter(([id]) => !only || id === only)
      .map(([membershipId, s]) => ({
        membershipId,
        position: placeFrom(e.track.anchor, e.track.axis, s.x, s.y),
        facing: facing(s.facing),
        arc: s.arc,
      }));
    return { leaderId: e.leaderId, kind: e.kind, shape: e.shape, spacing: e.spacing, axis: Math.round(e.track.axis) % 360, leader, slots };
  }

  state(membershipId: string): StanceState {
    const lead = this.byLeader.get(membershipId);
    const mine = [...this.byLeader.values()].find((e) => e.men.has(membershipId));
    return { lead: lead ? this.shown(lead) : null, mine: mine ? this.shown(mine, membershipId) : null };
  }

  private send(ids: Iterable<string>) {
    for (const id of new Set(ids)) this.app.io.to(rooms.player(id)).emit('stance:update', this.state(id));
  }

  /** Retire des hommes des dispositifs ; un dispositif vide prend fin. Rend qui doit être prévenu. */
  private release(ids: Iterable<string>): string[] {
    const touched: string[] = [];
    for (const id of ids) {
      for (const e of this.byLeader.values()) {
        if (!e.men.delete(id)) continue;
        touched.push(id, e.leaderId);
        if (e.men.size === 0) this.byLeader.delete(e.leaderId);
      }
    }
    return touched;
  }

  private end(leaderId: string): string[] {
    const e = this.byLeader.get(leaderId);
    if (!e) return [];
    this.byLeader.delete(leaderId);
    return [leaderId, ...e.men.keys()];
  }

  async start(gameId: string, actor: ChatActor, input: StanceInput): Promise<StanceState> {
    if (actor.kind !== 'member' || !actor.unitId) throw forbidden('Réservé au chef d\'un groupe.');
    const [game] = await this.db.select({ status: games.status }).from(games).where(eq(games.id, gameId));
    if (!PLAYABLE.has(game?.status ?? '')) throw new HttpError(409, 'GAME_NOT_JOINABLE', 'La partie n\'est pas en cours.');
    // Battle Royale en solo : les coéquipiers ne se voient pas.
    if (soloGames.has(gameId)) throw forbidden('Pas de groupe en solo.');
    const units = await this.app.orbat.gameUnits(gameId);
    const me = { membershipId: actor.membershipId, level: actor.level };
    if (!canLeadStance(me, units.find((u) => u.id === actor.unitId))) throw forbidden('Réservé au chef du groupe.');

    const current = this.byLeader.get(actor.membershipId);
    // Même dispositif, autre direction : chacun garde sa place, sans nouvelle alerte.
    if (current && input.axis != null && current.kind === input.kind && current.shape === (input.shape ?? null) && current.spacing === input.spacing) {
      current.track = newTrack(input.axis, current.track.anchor, Date.now());
      this.send([current.leaderId, ...current.men.keys()]);
      return this.state(actor.membershipId);
    }

    const point = { lon: sql<number | null>`ST_X(${positions.point})`, lat: sql<number | null>`ST_Y(${positions.point})` };
    const [here] = await this.db.select({ ...point, heading: positions.heading }).from(positions).where(eq(positions.membershipId, actor.membershipId));
    if (!here || here.lon === null || here.lat === null) throw new HttpError(409, 'NO_POSITION', 'Votre position GPS n\'est pas encore connue.');
    const men = await this.db
      .select({ id: memberships.id, role: players.individualRole, ...point })
      .from(memberships)
      .innerJoin(players, eq(players.id, memberships.playerId))
      .leftJoin(positions, eq(positions.membershipId, memberships.id))
      .where(
        and(
          eq(memberships.gameId, gameId),
          inArray(memberships.unitId, stanceUnits(units, actor.unitId)),
          ne(memberships.id, actor.membershipId),
          ne(memberships.status, 'out'),
          isNull(memberships.removedAt),
        ),
      )
      .orderBy(memberships.id);
    if (men.length === 0) throw new HttpError(409, 'NO_TEAMMATE', 'Il faut au moins un équipier en jeu dans votre groupe.');

    const track = newTrack(input.axis ?? current?.track.axis ?? here.heading ?? 0, [Number(here.lon), Number(here.lat)], Date.now());
    const { slots, leader } = stanceLayout(input.kind, input.shape ?? null, men.length, input.spacing);
    const ids = assignSlots(
      slots,
      men.map((m) => ({ id: m.id, role: m.role, position: m.lon === null || m.lat === null ? null : [Number(m.lon), Number(m.lat)] })),
      (s) => placeFrom(track.anchor, track.axis, s.x, s.y),
    );
    // Un homme n'a qu'une place : la dernière demandée l'emporte (chef de groupe ou d'équipe de feu).
    const touched = [...this.end(actor.membershipId), ...this.release(ids)];
    this.byLeader.set(actor.membershipId, {
      gameId,
      leaderId: actor.membershipId,
      kind: input.kind,
      shape: input.shape ?? null,
      spacing: input.spacing,
      track,
      leader,
      men: new Map(ids.map((id, i) => [id, slots[i]!])),
    });
    this.send([actor.membershipId, ...ids, ...touched]);
    for (const id of ids) this.app.io.to(rooms.player(id)).emit('stance:alert', { kind: input.kind, shape: input.shape ?? null, spacing: input.spacing });
    return this.state(actor.membershipId);
  }

  stop(leaderId: string): void {
    this.send(this.end(leaderId));
  }

  /** Position reçue : si c'est un chef en formation, elle suit. Les secteurs, eux, restent sur place. */
  onPosition(membershipId: string, lon: number, lat: number, accuracy: number | null, at: number): void {
    const e = this.byLeader.get(membershipId);
    if (!e || e.kind !== 'formation') return;
    const { anchor, axis } = e.track;
    e.track = followLeader(e.track, [lon, lat], accuracy, at);
    if (e.track.anchor !== anchor || Math.abs(e.track.axis - axis) >= 0.5) this.send([membershipId, ...e.men.keys()]);
  }

  /** Joueur sorti de la partie, ou changé d'unité ou de grade : il n'a plus ni commandement ni place. */
  forget(membershipId: string): void {
    this.send([...this.end(membershipId), ...this.release([membershipId])]);
  }

  onStatus(gameId: string, to: GameStatus): void {
    if (PLAYABLE.has(to)) return;
    for (const e of [...this.byLeader.values()]) if (e.gameId === gameId) this.stop(e.leaderId);
  }
}
