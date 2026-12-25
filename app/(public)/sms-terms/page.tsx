import LegalPage from '@/components/brand/LegalPage'
import { CONTACT_EMAIL } from '@/lib/site-config'
export const metadata = { title: 'SMS Terms & Conditions | Manta Shark Aquatics' }

export default function SmsTermsPage() {
  return (
    <LegalPage
      title="SMS Terms & Conditions"
      subtitle="Message frequency, rates, and how to opt out."
      meta="Last updated: December 25, 2026"
    >
        <h2>Program Description</h2>
        <p>
          Manta Shark Aquatics sends text messages to the mobile number on your account at
          www.mantasharkaquatics.net. When you enter your phone number and tap &quot;Send Verification
          Code&quot;, you agree to receive:
        </p>
        <ul>
          <li><strong>Verification passcodes.</strong> A one-time passcode to confirm your phone number when you register, or when you apply for a coaching position, sent only when you request it.</li>
          <li><strong>Lesson reminders.</strong> A reminder the day before each lesson you have booked, with the swimmer, lesson time and coach.</li>
          <li><strong>Lesson changes.</strong> A message when we have to cancel a lesson you booked that starts within the next 48 hours.</li>
          <li><strong>Waitlist notices.</strong> A message when a place opens on a waitlist you joined, saying how long it is held for you.</li>
          {/* Added 2026-12-25 (owner: announcements by text; lib/announcement-sms.ts). Draft for the lawyer. */}
          <li><strong>School notices.</strong> Occasional messages from the school that affect your lessons, such as a pool closure, a change to the schedule or a holiday break, sent between 8 AM and 9 PM Pacific time. Never offers or promotions.</li>
          <li><strong>Account notices.</strong> Occasional messages about your account, such as a confirmation when the phone number on your account is changed.</li>
        </ul>
        <p>We do not send marketing or promotional text messages.</p>
        {/* Added 2026-11-05 (owner, 決定 4 選項 A): push replaces these texts in the app. */}
        <p>If you use our mobile app and allow its notifications, lesson reminders, lesson changes and waitlist notices come as app notifications instead of text messages. Switch reminders off in the app&apos;s notification settings to receive them by text again.</p>

        <h2>Message Frequency</h2>
        <p>
          Message frequency varies. Passcodes are sent only when you request one. Lesson reminders are
          one message for each lesson you have booked; a 60-minute lesson, or two of your children in
          the same lesson, gets one reminder, not two. A lesson-change message is sent only when we
          cancel a lesson of yours at short notice, and a waitlist notice only when a place you are
          waiting for opens. School notices are occasional, usually no more than a few a month.
        </p>

        <h2>Fees</h2>
        <p>
          Message and data rates may apply. Charges are billed by your mobile carrier according to
          your mobile plan. Carriers are not liable for delayed or undelivered messages.
        </p>

        <h2>Opting Out</h2>
        <p>
          Reply STOP to any message to opt out. After opting out you will receive one final
          confirmation message and no further text messages, including lesson reminders; booking
          confirmations and other notices continue by email. Reply START to receive text messages
          again. Creating an account needs a passcode sent by text to confirm your phone; after
          that, opting out of text messages does not affect buying points or taking lessons.{' '}
          {/* Owner, 2026-11-06, run-2 J19: the old "not a condition of purchase" read
              against the required passcode. Draft for the lawyer. */}
          If you cannot receive a
          verification passcode by text, contact us at{' '}
          {CONTACT_EMAIL} and we will help you finish setting up your account.
        </p>

        <h2>Help</h2>
        <p>Reply HELP to any message, or contact us at {CONTACT_EMAIL}.</p>

        <h2>Privacy</h2>
        <p>
          Your phone number is used only as described in these terms and in our{' '}
          <a href="/privacy-policy">Privacy Policy</a>. No mobile information
          will be shared with third parties or affiliates for marketing or promotional purposes.
        </p>

        <h2>Contact</h2>
        <p>
          Manta Shark Aquatics<br />
          Email: {CONTACT_EMAIL}<br />
          Website: www.mantasharkaquatics.net
        </p>

    </LegalPage>
  )
}
