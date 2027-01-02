/* Swim Team practices (owner, 2027-01-01: "don't set which squad a coach
   teaches, we decide that at the pool; families still see the squads").

   A coach's 'team' zone is a time and a pool, nothing more: every active squad
   practises then. Two coaches with the same time and pool are ONE practice.
   Families keep their squad (the membership's), without a coach's name.

   coach_availability_zones.team_tier_id is still filled, because the table
   requires it (chk_team_tier), but it means nothing: never read it to decide
   whose practice a zone is. */
export const practiceKey = (z: { start_time: string; end_time: string; location_id?: string | null }) =>
  `${String(z.start_time).slice(0, 5)}|${String(z.end_time).slice(0, 5)}|${z.location_id || ''}`
