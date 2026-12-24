import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { API_KEY_PREFIX, type ApiScope } from '@bse/shared';
import { accounts, apiKeys, memberships, sessions } from '../db/schema.js';
import { hashToken, newToken } from './tokens.js';

/** Clé API (§10) : agit comme son compte propriétaire, mais seulement avec ses droits. */
export interface ApiKeyGrant {
  id: string;
  scopes: readonly ApiScope[];
  /** null = toutes les parties du propriétaire. */
  gameIds: readonly string[] | null;
}

export type Principal =
  | { kind: 'account'; sessionId: string; accountId: string; role: 'superadmin' | 'orga'; apiKey?: ApiKeyGrant }
  | {
      kind: 'player';
      sessionId: string;
      membershipId: string;
      gameId: string;
      teamId: string | null;
      unitId: string | null;
      level: number;
      /** Marshall (arbitre, D93) ; sa visibilité change en coupant ses sockets (comme D34). */
      marshal?: boolean;
      marshalVisible?: boolean;
    };

export async function createAccountSession(db: Db, accountId: string): Promise<string> {
  const token = newToken();
  await db.insert(sessions).values({ tokenHash: hashToken(token), accountId });
  return token;
}

export async function createPlayerSession(db: Db, membershipId: string): Promise<string> {
  const token = newToken();
  await db.insert(sessions).values({ tokenHash: hashToken(token), membershipId });
  return token;
}

/** Résout un jeton en principal. Une session révoquée, ou un joueur retiré, ne résout rien. */
export async function resolveToken(db: Db, token: string): Promise<Principal | null> {
  if (token.startsWith(API_KEY_PREFIX)) return resolveApiKey(db, token);
  const rows = await db
    .select({
      sessionId: sessions.id,
      accountId: accounts.id,
      role: accounts.role,
      membershipId: memberships.id,
      gameId: memberships.gameId,
      teamId: memberships.teamId,
      unitId: memberships.unitId,
      level: memberships.level,
      marshal: memberships.marshal,
      marshalVisible: memberships.marshalVisible,
      removedAt: memberships.removedAt,
    })
    .from(sessions)
    .leftJoin(accounts, eq(accounts.id, sessions.accountId))
    .leftJoin(memberships, eq(memberships.id, sessions.membershipId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  if (row.accountId && row.role) {
    return { kind: 'account', sessionId: row.sessionId, accountId: row.accountId, role: row.role };
  }
  if (row.membershipId && row.gameId && row.level !== null && !row.removedAt) {
    return {
      kind: 'player',
      sessionId: row.sessionId,
      membershipId: row.membershipId,
      gameId: row.gameId,
      teamId: row.teamId,
      unitId: row.unitId,
      level: row.level,
      ...(row.marshal ? { marshal: true, marshalVisible: Boolean(row.marshalVisible) } : {}),
    };
  }
  return null;
}

/** Un joueur, présent ou parti de lui-même : seulement pour ses parties terminées (D128). */
export interface FormerPlayer {
  membershipId: string;
  gameId: string;
  teamId: string | null;
  unitId: string | null;
  level: number;
  removedAt: Date | null;
}

/**
 * Comme `resolveToken`, mais garde qui a quitté la partie de lui-même : sa session ne lui ouvre plus
 * rien d'autre que le replay. Un joueur retiré par l'orga a sa session révoquée.
 */
export async function resolveFormer(db: Db, token: string): Promise<FormerPlayer | null> {
  const [row] = await db
    .select({
      membershipId: memberships.id,
      gameId: memberships.gameId,
      teamId: memberships.teamId,
      unitId: memberships.unitId,
      level: memberships.level,
      removedAt: memberships.removedAt,
    })
    .from(sessions)
    .innerJoin(memberships, eq(memberships.id, sessions.membershipId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt)))
    .limit(1);
  return row ?? null;
}

/** Dernière utilisation d'une clé : écrite au plus une fois par minute. */
const lastTouched = new Map<string, number>();

async function resolveApiKey(db: Db, token: string): Promise<Principal | null> {
  const [row] = await db
    .select({ id: apiKeys.id, accountId: apiKeys.accountId, scopes: apiKeys.scopes, gameIds: apiKeys.gameIds })
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, hashToken(token)), isNull(apiKeys.revokedAt)))
    .limit(1);
  if (!row) return null;
  const now = Date.now();
  if (now - (lastTouched.get(row.id) ?? 0) > 60_000) {
    lastTouched.set(row.id, now);
    await db.update(apiKeys).set({ lastUsedAt: new Date(now) }).where(eq(apiKeys.id, row.id));
  }
  // Jamais les pouvoirs de super-admin par une clé, même créée pour ce compte.
  return {
    kind: 'account',
    sessionId: row.id,
    accountId: row.accountId,
    role: 'orga',
    apiKey: { id: row.id, scopes: row.scopes as ApiScope[], gameIds: row.gameIds },
  };
}

export async function revokeSession(db: Db, sessionId: string): Promise<void> {
  await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sessionId));
}
