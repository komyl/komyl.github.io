// Central site metadata, navigation, and verified research entries.
export const SITE = {
  name: 'Komeyl Kalhorinia',
  handle: 'komyl',
  domain: 'komyl.com',
  url: 'https://www.komyl.com',
  role: 'Network & Infrastructure Engineer · Security Researcher',
  description:
    'Komeyl Kalhorinia — Network & Infrastructure Engineer and Security Researcher. Routed networks, infrastructure tooling, firmware reverse engineering, and vulnerability research.',
  email: 'komylfa@gmail.com',
};

export const SOCIALS = {
  github: 'https://github.com/komyl',
  x: 'https://x.com/Komylfa',
  linktree: 'https://linktr.ee/komylf',
};

export const NAV = [
  { label: 'Research', href: '/blog/' },
  { label: 'Projects', href: '/projects/' },
  { label: 'About', href: '/about/' },
  { label: 'Contact', href: '/contact/' },
];

export const ILO4_CVES = [
  {
    id: 'CVE-2026-65206',
    component: 'RMCP+ IPMI',
    summary: 'Unauthenticated administrator bypass via payload-type confusion',
    patch: '5 sites',
  },
  {
    id: 'CVE-2026-65205',
    component: 'RMCP+ Session',
    summary: 'Cleartext command injection on active negotiated sessions',
    patch: '1 site · 24B',
  },
  {
    id: 'CVE-2026-65204',
    component: 'Pre-Auth SSH',
    summary: 'Signedness overflow in transport packet-length check',
    patch: '1 byte',
  },
  {
    id: 'CVE-2026-65207',
    component: 'json.c',
    summary: 'Infinite loop on truncated \\u Unicode escapes across 8 static copies',
    patch: '8 copies',
  },
  {
    id: 'CVE-2026-65209',
    component: 'Redfish jsoncpp',
    summary: 'Unbounded recursion DoS fixed with zero-state W^X-safe .text guard',
    patch: '3 sites · 20B',
  },
];
