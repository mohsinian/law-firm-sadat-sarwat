/**
 * Practice areas data.
 * Kept in code (not D1) because these change almost never — see PROJECT_PLAN §8.
 * Phase 2 will surface these on /practice-areas and /[slug] routes.
 */

export interface PracticeArea {
  slug: string;
  title: string;
  shortTitle: string;
  blurb: string;
  icon: string; // emoji placeholder; Phase 6 swaps for inline SVG icons
  description: string;
  services: string[];
}

export const practiceAreas: PracticeArea[] = [
  {
    slug: 'corporate-advisory',
    title: 'Corporate & Advisory',
    shortTitle: 'Corporate',
    icon: '🏛️',
    blurb:
      'Incorporation, M&A, joint ventures, and ongoing corporate governance counsel.',
    description:
      'We advise businesses through every stage of their lifecycle — from formation and structuring to complex cross-border transactions. Our corporate team works alongside founders, boards, and in-house counsel to keep deals moving and risks managed.',
    services: [
      'Company formation & secretarial',
      'Mergers & acquisitions',
      'Joint ventures & foreign investment',
      'Corporate governance & compliance',
      'Commercial contracts',
      'Regulatory licensing',
    ],
  },
  {
    slug: 'finance-and-markets',
    title: 'Finance & Markets',
    shortTitle: 'Finance',
    icon: '⚖️',
    blurb:
      'Bank lending, project finance, debt capital markets, and financial regulatory work.',
    description:
      'We act for lenders, sponsors, and borrowers on financing structures across the spectrum. From syndicated facilities to project finance and capital-market issuances, we negotiate, document, and close.',
    services: [
      'Syndicated & bilateral lending',
      'Project & infrastructure finance',
      'Debt capital markets',
      'Banking regulation',
      'Restructuring & insolvency',
      'Islamic finance',
    ],
  },
  {
    slug: 'dispute-resolution',
    title: 'Dispute Resolution',
    shortTitle: 'Disputes',
    icon: '🛡️',
    blurb:
      'Litigation, arbitration, and alternative dispute resolution across all forums.',
    description:
      'Our advocates represent clients before the Supreme Court, High Court Division, tribunals, and arbitral institutions. We combine courtroom experience with a commercial, settlement-minded approach to resolve disputes efficiently.',
    services: [
      'Supreme Court & High Court litigation',
      'Commercial arbitration',
      'Enforcement of foreign awards',
      'Banking & financial disputes',
      'Employment & labour',
      'Alternative dispute resolution',
    ],
  },
];

export function getPracticeArea(slug: string): PracticeArea | undefined {
  return practiceAreas.find((p) => p.slug === slug);
}
