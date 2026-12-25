/**
 * Présence en mémoire : nombre de sockets ouverts par membre. Un membre
 * déconnecté reste membre (§2) ; seule sa présence change.
 *
 * Limite assumée : un seul processus API. Pour plusieurs instances, il
 * faudra l'adaptateur Redis de Socket.IO et une présence partagée.
 */
export class Presence {
  private counts = new Map<string, number>();

  connect(membershipId: string): boolean {
    const n = (this.counts.get(membershipId) ?? 0) + 1;
    this.counts.set(membershipId, n);
    return n === 1;
  }

  disconnect(membershipId: string): boolean {
    const n = (this.counts.get(membershipId) ?? 1) - 1;
    if (n <= 0) {
      this.counts.delete(membershipId);
      return true;
    }
    this.counts.set(membershipId, n);
    return false;
  }

  private hidden = new Map<string, number>();

  /** Une liaison de plus (1) ou de moins (-1) dont la page est cachée. */
  away(membershipId: string, delta: 1 | -1): void {
    const n = (this.hidden.get(membershipId) ?? 0) + delta;
    if (n > 0) this.hidden.set(membershipId, n);
    else this.hidden.delete(membershipId);
  }

  /** L'app est ouverte quelque part et peut prévenir elle-même (D144). */
  isAttentive(membershipId: string): boolean {
    return (this.counts.get(membershipId) ?? 0) > (this.hidden.get(membershipId) ?? 0);
  }

  isOnline(membershipId: string): boolean {
    return this.counts.has(membershipId);
  }
}
