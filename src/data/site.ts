// Site-wide facts used by the layout and pages.

export const SITE = {
  name: 'Ali Rezaei',
  description:
    'Ali Rezaei is a neuroscientist at Queen’s University who studies motor learning and memory with brain imaging and movement experiments, and builds open-source Python tools for brain data.',
};

// Ali's public profiles. These are the site's contact options.
export const PROFILES = [
  { label: 'GitHub', href: 'https://github.com/alirzar' },
  { label: 'Google Scholar', href: 'https://scholar.google.ca/citations?user=o_6zIgIAAAAJ&hl=en' },
] as const;

export const SCHOLAR_URL = PROFILES[1].href;
export const GITHUB_URL = PROFILES[0].href;

// Primary navigation, shown as tabs. Each page has its own URL.
export const NAV = [
  { label: 'Home', href: '/' },
  { label: 'Publications', href: '/publications/' },
  { label: 'Projects', href: '/projects/' },
] as const;
