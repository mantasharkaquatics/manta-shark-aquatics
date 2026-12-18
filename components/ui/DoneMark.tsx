/* The big green tick of a finished booking (owner, 2026-12-18, third batch
   item 2): the circle pops, the tick draws itself, and the lines under it
   (in a .msa-done-card) rise one after another -- under a second in all.
   Still, as before, with reduced motion. Styles: app/globals.css. */
export default function DoneMark({ size = 72 }: { size?: number }) {
  return (
    <svg className="msa-done-mark" width={size} height={size} viewBox="0 0 72 72" aria-hidden="true">
      <circle cx="36" cy="36" r="34" />
      <path d="M22 37l9 9 19-19" />
    </svg>
  )
}
