import LegalPage from '@/components/brand/LegalPage'
import { LEGAL_VERSIONS } from '@/lib/legal'

export const metadata = { title: 'Liability Waiver — Manta Shark Aquatics' }

export default function Page() {
  return (
    <LegalPage
      title="Liability Waiver"
      subtitle="Release of liability and assumption of risk for swim instruction."
      meta={<>Version: {LEGAL_VERSIONS.waiver} · Last updated December 8, 2026</>}
    >
          <p><strong>PLEASE READ CAREFULLY. THIS DOCUMENT AFFECTS YOUR LEGAL RIGHTS. BY ACCEPTING IT YOU GIVE UP THE RIGHT TO SUE THE RELEASED PARTIES FOR INJURIES CAUSED BY THEIR ORDINARY NEGLIGENCE.</strong></p>
          <h2>Who Is Released</h2>
          <p>In this waiver, the &ldquo;Released Parties&rdquo; are Manta Shark Aquatics, its owners, coaches, employees, volunteers and agents, and the owners, operators and lessors of every facility where lessons or related activities take place, together with their affiliates, employees and agents.</p>
          <h2>Assumption of Risk</h2>
          <p>I understand that swimming and swim instruction involve inherent risks, including but not limited to drowning, near-drowning, slips and falls, collisions, muscle strain, and illness from waterborne contaminants. I acknowledge that these risks cannot be entirely eliminated even with proper instruction and supervision, and I voluntarily accept and assume all such risks on behalf of myself and my minor child(ren) enrolled at Manta Shark Aquatics.</p>
          <h2>Release of Liability</h2>
          <p><strong>IN CONSIDERATION OF MY CHILD(REN) BEING PERMITTED TO PARTICIPATE IN SWIM LESSONS AND RELATED ACTIVITIES, I, ON BEHALF OF MYSELF, MY CHILD(REN), AND OUR HEIRS AND ASSIGNS, HEREBY RELEASE, WAIVE, AND DISCHARGE THE RELEASED PARTIES FROM ANY AND ALL CLAIMS, DEMANDS, OR CAUSES OF ACTION FOR ANY LOSS, DAMAGE, OR INJURY, INCLUDING DEATH, ARISING OUT OF OR RELATED TO PARTICIPATION IN LESSONS OR PRESENCE ON THE PREMISES, INCLUDING CLAIMS ARISING FROM THE ORDINARY NEGLIGENCE OF ANY RELEASED PARTY, TO THE FULLEST EXTENT PERMITTED BY CALIFORNIA LAW.</strong> This release does not apply to gross negligence, recklessness, or intentional misconduct.</p>
          <h2>Responsibility for Harm to Others</h2>
          <p>I agree to be responsible for, and to indemnify the Released Parties against, claims by other people for injury or property damage caused by my child(ren)&rsquo;s deliberate or careless conduct, or by my own, except to the extent caused by a Released Party&rsquo;s gross negligence or willful misconduct.</p>
          <h2>Medical Authorization</h2>
          <p>In the event of an emergency, I authorize the staff of Manta Shark Aquatics to secure emergency medical treatment for my child(ren), including contacting emergency services. I understand that I am responsible for any resulting medical expenses. I confirm that I have disclosed all relevant medical conditions during registration and will keep them up to date in my account.</p>
          <h2>Swim Ability Acknowledgment</h2>
          <p>I understand that swim lessons do not make a child &ldquo;drown-proof&rdquo; and that constant supervision around water remains essential outside of lessons. Level assignments reflect instructional progress only and are not a certification of unsupervised swim ability.</p>
          <h2>Severability</h2>
          <p>This waiver is intended to be as broad and inclusive as California law permits. If any part of it is held invalid, the rest continues in full force and effect.</p>
          <h2>Acknowledgment</h2>
          <p>I confirm that I am the parent or legal guardian of the enrolled student(s), that I am at least 18 years old, that I have read and understood this waiver, and that I accept it voluntarily by checking the corresponding box during registration. My electronic acceptance has the same legal effect as a handwritten signature. This waiver applies to every lesson and activity of my child(ren) with Manta Shark Aquatics, now and in the future, until I withdraw in writing.</p>

    </LegalPage>
  )
}
