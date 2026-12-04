// One factory engine runs at a time: the owner of a fresh lease leads.
export function canLead(lease, me, now, staleMs = 6000) {
  if (!lease || lease.owner === me) return true;
  return now - lease.at > staleMs;
}
