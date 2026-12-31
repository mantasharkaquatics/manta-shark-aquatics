/** A coach row that holds a place for someone not hired yet: first name
 *  "Coach", "Coach A", "教練 B" (owner, 2026-12-31: the Advanced Team's
 *  practices wait for "Coach A"). The hours count as anyone's, so practice
 *  times still show, but families never read the made-up name. Renaming the
 *  row on Admin > Coaches to the real person ends it. */
export const isPlaceholderCoach = (firstName: string | null | undefined): boolean =>
  /^(coach|教練|教练)\s*[a-z]?$/i.test((firstName || '').trim())
