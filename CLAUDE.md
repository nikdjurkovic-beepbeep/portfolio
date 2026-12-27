# nikolaseo.com shared rules
- Nothing is deployed without Nikola's approval. Exception: the daily SEO Studies article from the Agent writer.
- Before each deploy, record the status code and indexability of every page. After it, check they still match, check any new pages, and post the result.
- Add redirects through the CMS, never as Cloudflare rules.
- URLs: /seo-studies/<slug>/ and /seo-tools/<slug>/. Never at root level.
- If a URL changes, 301 the old one and update the sitemap.
- Each study appears exactly once in the SEO Studies menu on every page.
- Link to the same article at most once per article.
- Never use the word "within-site" in content.
- Stay on the free Cloudflare Workers plan.
