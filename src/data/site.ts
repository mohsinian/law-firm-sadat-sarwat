/**
 * Site-wide configuration: firm identity, contact details, navigation.
 * Single source of truth consumed by Header, Footer, Contact page, etc.
 */

export interface NavItem {
  label: string;
  href: string;
  children?: NavItem[];
}

export const site = {
  name: 'Sadat Sarwat & Associates',
  shortName: 'SSA',
  tagline: 'Leading Law Firm in Bangladesh',
  // Hero stat shown on the homepage
  yearsExperience: '27+',
  description:
    'A leading law firm in Bangladesh offering a wide range of legal services with a commitment to excellence and client satisfaction.',

  contact: {
    phone: '+8801711-593477',
    phoneHref: 'tel:+8801711593477',
    email: 'info@sadat-sarwat.com',
    address: 'Dhaka, Bangladesh',
    mapHref: 'https://maps.google.com/?q=Dhaka,Bangladesh',
  },

  social: {
    linkedin: 'https://www.linkedin.com/',
    facebook: 'https://www.facebook.com/',
  },
} as const;

export const mainNav: NavItem[] = [
  { label: 'Home', href: '/' },
  { label: 'About', href: '/about' },
  {
    label: 'Practice Areas',
    href: '/practice-areas',
    children: [
      { label: 'Corporate & Advisory', href: '/practice-areas/corporate-advisory' },
      { label: 'Finance & Markets', href: '/practice-areas/finance-and-markets' },
      { label: 'Dispute Resolution', href: '/practice-areas/dispute-resolution' },
    ],
  },
  { label: 'Our Team', href: '/team' },
  { label: 'Articles', href: '/articles' },
  { label: 'Career', href: '/career' },
  { label: 'Contact', href: '/contact' },
];

export const footerNav = {
  firm: [
    { label: 'About Us', href: '/about' },
    { label: 'Our Team', href: '/team' },
    { label: 'Career', href: '/career' },
    { label: 'Contact', href: '/contact' },
  ],
  expertise: [
    { label: 'Corporate & Advisory', href: '/practice-areas/corporate-advisory' },
    { label: 'Finance & Markets', href: '/practice-areas/finance-and-markets' },
    { label: 'Dispute Resolution', href: '/practice-areas/dispute-resolution' },
  ],
  resources: [
    { label: 'Articles', href: '/articles' },
    { label: 'Clients', href: '/#clients' },
  ],
} as const;
