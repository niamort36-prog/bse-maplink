import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { accounts, memberships, sessions } from '../db/schema.js';
import { hashToken, newToken } from './tokens.js';

export type Principal =
  | { kind: 'account'; sessionId: string; accountId: string; role: 'superadmin' | 'orga' }
  | { kind: 'player'; sessionId: string; membershipId: string; gameId: string; teamId: string | null; unitId: string | null; level: number };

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
    };
  }
  return null;
}

export async function revokeSession(db: Db, sessionId: string): Promise<void> {
  await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sessionId));
}
