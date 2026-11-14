// src/utils/hashId.ts
// Hash consumer IDs for privacy (matches backend hashed_id)

export function hashConsumerId(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = ((hash << 5) - hash) + id.charCodeAt(i);
    hash |= 0;
  }
  return "C" + Math.abs(hash).toString().padStart(7, "0");
}

export function formatLeadId(lead: { lead_id: string; lead_type: string }, hide = true): string {
  if (hide && lead.lead_type === "consumer") {
    return hashConsumerId(lead.lead_id);
  }
  return lead.lead_id;
}