import AuthBar from '@/components/brand/AuthBar'
import GlobalChat from '@/components/GlobalChat'
import EnterNext from '@/components/EnterNext'

// Sign-in and sign-up (both steps): the site's floating bar with just the name,
// so there is always a visible way back to the home page.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AuthBar />
      {children}
      <GlobalChat />
      <EnterNext />
    </>
  )
}
