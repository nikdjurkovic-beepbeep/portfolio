# Sections (category hubs) and page moves

A **section** is a category that owns a URL folder. Its hub page lives at `/<folder>/` and lists every
page in the section; a page in the section lives at `/<folder>/<page>/`. Membership comes from the URL
itself, so it can never disagree with the live site.

## What a move does (one commit)

Adding a page to a section, removing it, or renaming a slug runs the same engine (`cms/worker/src/move.js`
and `planMove` / `executeMove` in `index.js`):

1. Moves the page folder with everything in it (images, child pages) to the new path.
2. Rewrites links to the moved URLs on **every** page: relative (`../seo-myths/`), root-relative and
   absolute `https://nikolaseo.com/...` URLs, including canonical, `og:url`, `og:image` and JSON-LD.
   A moved page gets its own shared-asset links re-prefixed for its new depth (`../site.css` →
   `../../site.css`). Rewriting is done on the raw HTML, so a page's bytes only change where a URL changes.
3. Rebuilds the card list (and its CollectionPage/ItemList JSON-LD) on every affected hub, and publishes a
   hub that is still a draft.
4. Rebuilds `sitemap.xml` from the post-move state.
5. Commits all of it atomically (inline tree content: ~10 GitHub API calls however many pages change;
   the Workers free plan allows ~50).
6. Only after the commit succeeds: adds 301s (`/old/` exact + `/old/*` for the folder's files), re-points
   existing redirects that targeted an old URL (no chains), removes rules that would hide a new URL (e.g.
   moving a page back), backs up the redirect table first, updates menu links and the database.

Every move is previewed first (dry run = the full plan: URLs, redirects, hubs, pages whose links change,
file count, warnings). Nothing is committed until the preview is confirmed.

Other behaviour:
- Publishing, unpublishing or making private a page in a section updates its hub card in the same commit.
- The scheduler refreshes hub lists when an agent commits pages straight into a section folder.
- Auto-sync never imports a file at a URL an active redirect sends elsewhere (an agent re-committing a moved
  page at its old path). It logs `pages.sync_skipped_redirected` instead.
- Hub cards are ordered by the page Order field, then the header menu order, then title.
- `article:section` on articles in a section is the section name.
- A section's URL folder cannot be renamed; deleting a section requires moving its pages out first.

## Navigation, breadcrumbs and section lists on other pages

- **Dropdowns that link to a hub.** A menu dropdown can have its own URL (Menus → the dropdown's URL field).
  The label then renders as a link (`<summary><a class="nav-parent">`) and the arrow opens the list. On
  mouse devices `nav.js` opens dropdowns on hover; on touch devices the arrow opens them.
- **Breadcrumbs.** A page with breadcrumbs on gets the `BreadcrumbList` JSON-LD **and** a visible trail
  (`<nav class="breadcrumb" data-cms-crumbs>`) from the same data: Home › section hub › page. Names come
  from the header-menu labels ("SERP Snippet Preview", not the H1 "SERP snippet preview."), else the title.
  The hub is found from the parent page, or from the section folder for pages an agent committed there.
  The visible trail replaces a hand-written `<div class="breadcrumb">` or goes at the top of the hero.
  Rendered on every publish and move; **Pages → `POST /cms-api/pages/breadcrumbs`** re-renders all of them
  in one commit (`{ "dryRun": true }` lists what would change).
- **Section lists on other pages** (the homepage's "SEO studies"):
  `<div class="tool-cards" data-cms-hub-embed="seo-studies" data-cms-limit="6" data-cms-order="newest"></div>`
  is filled with cards by the CMS and kept current with the hub (moves, publish/unpublish, agent commits).

## Go-live runbook for nikolaseo.com (owner approval required)

1. Merge the PR and deploy (`cms-deploy-N` pre-release). Migration `0003_sections.sql` runs in the workflow.
2. CMS → Categories & tags → **New section** twice, with the texts below.
3. **Add pages…** on SEO Studies → select the 11 studies → keep "Add breadcrumb schema" → Preview → Move.
4. Same for SEO Tools with the 10 tools.
5. Verify: old URLs return one 301 hop to the new URL, new URLs and hubs return 200, `sitemap.xml` lists the
   new URLs and both hubs, internal links resolve (`node cms/scripts/verify-deploy.mjs`).
6. Search Console: resubmit `https://nikolaseo.com/sitemap.xml`.
7. Tell the writer agent (and any other agent that commits pages) to write new studies to
   `seo-studies/<slug>/index.html`, with links two levels up (`../../site.css`, `../../nav.js`).
8. Optional: add "All SEO studies" / "All SEO tools" links to the header dropdowns in Menus.

### SEO Studies

- Name: `SEO Studies` · Folder: `seo-studies` · Card link text: `Read the study →`
- Hub description: `Long-form research on how Google crawls, renders, indexes and ranks pages, checked against documentation, court records, published data and tests.`
- Intro:

```html
<p>Each study takes one technical SEO question and checks it against what can actually be verified: Google’s documentation, statements from Google staff, court records, large public datasets and controlled tests. Where the evidence is thin, the study says so.</p>
<p>They are written for people who run SEO on big sites: migrations, crawl budget, rendering, canonicals, hreflang, internal linking, structured data and AI search. No ranking-factor listicles, no “ultimate guides”.</p>
```

### SEO Tools

- Name: `SEO Tools` · Folder: `seo-tools` · Card link text: `Open tool →`
- Hub description: `Free technical SEO tools for redirects, hreflang, sitemaps, robots.txt, structured data, SERP snippets and Search Console data.`
- Intro:

```html
<p>Small, single-purpose tools for the checks that keep coming up in audits and migrations. Most run entirely in your browser, so the URLs and files you paste stay on your machine. The tools that need to fetch a live URL do it through a small Cloudflare Worker, and GSC Explorer is a free Windows app that pulls Search Console data past the 1,000-row limit.</p>
<p>No sign-up, nothing to install except GSC Explorer.</p>
```

## Go-live 2 (2026-12-07): hub links in the menu, breadcrumbs, homepage studies

1. Merge the PR (site: `site.css`, `nav.js`, homepage studies section, tool pages' "All SEO tools" → `/seo-tools/`), deploy `cms-deploy-6`.
2. Menus → Main navigation: SEO Tools URL `/seo-tools/`, SEO Studies URL `/seo-studies/`; remove Experience and Expertise → Publish.
3. `POST /cms-api/pages/breadcrumbs` (one commit: visible trails on all section pages and hubs; replaces the tools' "Portfolio / SEO Tools").
4. Verify live, then resubmit nothing: URLs did not change.
