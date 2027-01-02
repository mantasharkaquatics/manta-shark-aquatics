/* The coaches the public pages introduce (/about and the home page), with the
   words in about.coach.<slug>.* and home.swim.coach.<slug>. `photo` is a file in
   /public ('/coaches/shane.jpg'); until there is one the initials stand in
   its place. */
export const PUBLIC_COACHES: { name: string; slug: string; accent: string; initials: string; photo: string | null }[] = [
  { name: 'Shane', slug: 'shane', accent: '#4a90c4', initials: 'SH', photo: null },
  { name: 'Mitch', slug: 'mitch', accent: '#4caf72', initials: 'MT', photo: null },
  { name: 'Mitzi', slug: 'mitzi', accent: '#e05a4a', initials: 'MZ', photo: null },
]
