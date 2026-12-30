# komyl.com

Personal website, portfolio, and technical blog of **Komeyl Kalhorinia** — Network & Infrastructure Engineer and Security Researcher.

Live at **[www.komyl.com](https://www.komyl.com)**.

## Features

- **Modern Technical Editorial Design:** Dark-first palette with a persistent Light/Dark theme switcher (no theme flash on load) and Geist / Geist Mono typography.
- **Content Collections:** Strongly typed Astro Content Collections for projects (`src/content/projects/`) and blog posts (`src/content/blog/`), with draft support and automatic filtering.
- **Blog & Reading Experience:** Year-grouped `/blog/` archive, RSS feed (`/rss.xml`), sticky table of contents with scroll tracking, reading progress bar, dual-theme Shiki syntax highlighting, and JSON-LD structured data.
- **Filterable Portfolio:** Dedicated `/projects/` page with client/personal category filtering and links to technical write-ups.
- **Decap CMS:** Git-backed CMS configured at `/admin/` via Netlify Git Gateway with clean file slugs.
- **SEO & Accessibility:** Canonical URLs, Open Graph / Twitter metadata, XML sitemap (`@astrojs/sitemap`), semantic HTML, and skip-to-content navigation.

## Tech Stack

- **Framework:** [Astro 5](https://astro.build/)
- **Language:** TypeScript
- **Styling:** Vanilla CSS with custom design tokens
- **CMS:** [Decap CMS 3](https://decapcms.org/)
- **Deployment:** Netlify

## Local Development

### Prerequisites

- Node.js 20+

### Setup

```bash
git clone https://github.com/komyl/komyl.github.io.git
cd komyl.github.io
npm install
npm run dev
```

### Build & Preview

```bash
npm run build
npm run preview
```

## Project Structure

```text
├── public/
│   ├── admin/            # Decap CMS (index.html, config.yml)
│   ├── CNAME
│   ├── favicon.svg
│   ├── manifest.json
│   ├── og.png
│   └── robots.txt
└── src/
    ├── components/       # Header, Footer, ProjectCard, PostItem, CopyableField, Icons
    ├── content/
    │   ├── blog/         # Markdown blog posts
    │   ├── projects/     # Markdown project entries
    │   └── config.ts     # Content Collection schemas
    ├── data/
    │   └── site.ts       # Site metadata, nav, and social links
    ├── layouts/
    │   └── Layout.astro
    ├── lib/
    │   └── content.ts    # Collection queries, sorting, date & reading-time helpers
    ├── pages/
    │   ├── blog/
    │   │   ├── index.astro
    │   │   └── [slug].astro
    │   ├── 404.astro
    │   ├── about.astro
    │   ├── contact.astro
    │   ├── index.astro
    │   ├── projects.astro
    │   ├── rss.xml.ts
    │   └── support.astro
    └── styles/
        └── global.css    # Design tokens, typography, and Shiki dual-theme styles
```

## License

See [LICENSE](./LICENSE).