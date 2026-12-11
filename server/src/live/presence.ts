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

  isOnline(membershipId: string): boolean {
    return this.counts.has(membershipId);
  }
}
