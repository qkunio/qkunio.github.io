export type InternshipEntry = {
  company: string;
  role: string;
  summary: string;
  logo?: string;
};

export type ProjectEntry = {
  name: string;
  summary: string;
  highlights?: string[];
  logo?: string;
  link?: string;
};

export type Profile = {
  sidebar: {
    name: string;
    tagline: string;
  };
  about: string[];
  internships: InternshipEntry[];
  projects: ProjectEntry[];
  contact: {
    description: string;
    email: string;
    github: {
      label: string;
      href: string;
    };
  };
};
