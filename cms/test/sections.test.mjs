// Section hubs + page moves, end to end against `wrangler dev` (local D1) + mock GitHub/Pages.
// Needs a fresh environment: ./test/restart.sh && node --test --test-concurrency=1 test/sections.test.mjs
//
// Rehearses the real migration: SEO studies -> /seo-studies/<slug>/, SEO tools -> /seo-tools/<slug>/,
// then checks every link on every page of the resulting site resolves to a real file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const W = 'http://localhost:8787';
const GH = 'http://localhost:8789/repos/o/r';
const AUTH = { headers: { Authorization: 'Bearer test-token' } };
const ADMIN = { email: 'admin@nikolaseo.com', password: 'correct horse battery staple' };

const STUDIES = ['canonical-tags', 'crawl-budget', 'crawlability-vs-indexability', 'hreflang', 'internal-linking', 'javascript-seo', 'query-fan-out', 'schema-markup', 'seo-migrations', 'seo-myths', 'seo-vs-geo-case-study'];
const TOOLS = ['ai-crawler-access-checker', 'gsc-explorer', 'hreflang-validator', 'http-status-checker', 'redirect-mapping-validator', 'robots-txt-generator', 'schema-markup-generator', 'seo-regex-tester', 'serp-preview', 'xml-sitemap-analyzer'];

let cookie = '', csrf = '';
async function api(method, path, body) {
  const h = { Cookie: cookie };
  if (method !== 'GET') h['X-CSRF-Token'] = csrf;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(W + '/cms-api' + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie');
  if (sc?.startsWith('cms_session=')) cookie = sc.split(';')[0];
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const gh = async p => (await fetch(GH + p, AUTH)).json();
async function repo() {
  const ref = await gh('/git/ref/heads/main');
  const c = await gh(`/git/commits/${ref.object.sha}`);
  const t = await gh(`/git/trees/${c.tree.sha}?recursive=1`);
  const files = new Map(t.tree.map(e => [e.path, e.sha]));
  return { files, text: async path => { const b = await gh(`/git/blobs/${files.get(path)}`); return Buffer.from(b.content, 'base64').toString('utf8'); } };
}
const requests = async () => (await gh('/_log')).requests;
const live = path => fetch(W + path, { redirect: 'manual' });

/** Every relative / root-relative / own-site absolute href|src|srcset on every HTML page must resolve to a file. */
async function brokenLinks() {
  const r = await repo();
  const broken = [];
  for (const path of [...r.files.keys()].filter(p => p.endsWith('.html') && !p.startsWith('admin/') && !p.startsWith('google'))) {
    const html = await r.text(path);
    const base = `https://nikolaseo.com/${path.replace(/index\.html$/, '')}`;
    const body = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, m => m.slice(0, m.indexOf('>') + 1));
    const values = [...body.matchAll(/\s(?:href|src)="([^"]*)"/g)].map(m => m[1])
      .concat([...body.matchAll(/\ssrcset="([^"]*)"/g)].flatMap(m => m[1].split(',').map(s => s.trim().split(/\s+/)[0])));
    for (const v of values) {
      if (!v || v.startsWith('#') || /^(mailto|tel|data|javascript):/i.test(v)) continue;
      let u; try { u = new URL(v, base); } catch { broken.push(`${path}: ${v}`); continue; }
      if (u.hostname !== 'nikolaseo.com') continue;
      let p = decodeURIComponent(u.pathname).slice(1);
      if (p === '' || p.endsWith('/')) p += 'index.html';
      if (!r.files.has(p) && !p.startsWith('cms-api/') && !p.startsWith('admin/')) broken.push(`${path}: ${v}`);
    }
  }
  return broken;
}

let studies, tools;

test('setup, sync and menu import', async () => {
  let r = await api('POST', '/setup', { setupToken: 'setup-123', email: ADMIN.email, name: 'Nikola', password: ADMIN.password });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await api('POST', '/auth/login', ADMIN); csrf = r.data.csrf;
  r = await api('POST', '/pages/sync');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await api('POST', '/menus/import-from-site');
  assert.equal(r.status, 200);
  // The homepage gets a CMS-managed "latest studies" list, like the live homepage.
  const home = fs.readFileSync(`${process.env.CMS_FIXTURE || '/tmp/cms-fixture'}/index.html`, 'utf8')
    .replace('  <section id="tools">', '  <section id="studies"><h2>SEO studies</h2><div class="tool-cards" data-cms-hub-embed="seo-studies" data-cms-limit="6" data-cms-order="newest"></div></section>\n  <section id="tools">');
  await fetch(`${GH}/_external-commit`, { method: 'POST', headers: { ...AUTH.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'index.html', text: home }) });
  r = await api('POST', '/pages/sync');
  assert.deepEqual(r.data.updated, ['index.html']);
  assert.deepEqual(await brokenLinks(), [], 'the site starts with no broken links');
});

test('create sections: hub pages start as drafts, URL folder is reserved', async () => {
  let r = await api('POST', '/terms', { section: true, name: 'SEO Studies', slug: 'seo-studies', cta: 'Read the study →', description: 'Research on how search engines crawl, render and rank.', intro: '<p>Intro for studies.</p>' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  studies = r.data;
  r = await api('POST', '/terms', { section: true, name: 'SEO Tools', slug: 'seo-tools', cta: 'Open tool →', description: 'Free technical SEO tools.', intro: '<p>Intro for tools.</p>' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  tools = r.data;
  r = await api('POST', '/terms', { section: true, name: 'Myths', slug: 'seo-myths' });
  assert.equal(r.status, 409, 'a folder used by a page cannot become a section');
  const hub = await api('GET', `/pages/${studies.hubPageId}`);
  assert.equal(hub.data.page.state, 'draft');
  assert.equal(hub.data.page.url, '/seo-studies/');
  const terms = await api('GET', '/terms');
  assert.equal(terms.data.terms.find(t => t.slug === 'seo-studies').section, 1);
});

async function moveAll(slugs, sectionId) {
  const s = await api('GET', '/sections');
  const ids = slugs.map(slug => s.data.candidates.find(c => c.url === `/${slug}/`).id);
  return { moves: ids.map(id => ({ page_id: id, section_id: sectionId })) };
}

test('dry run: full plan, nothing changes', async () => {
  const before = (await gh('/_log')).head;
  const body = await moveAll(STUDIES, studies.id);
  const r = await api('POST', '/sections/move', { ...body, dryRun: true, breadcrumbs: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const plan = r.data.plan;
  assert.equal(plan.moves.length, 11);
  assert.ok(plan.moves.every(m => m.to.startsWith('/seo-studies/')));
  assert.equal(plan.redirects.add.length, 22, 'exact + wildcard per page');
  assert.ok(plan.linksUpdatedOn.includes('/'), 'homepage links are updated');
  assert.ok(plan.linksUpdatedOn.includes('/serp-preview/'), 'tool pages link to studies in the nav');
  assert.deepEqual(plan.hubs.map(h => [h.url, h.count, h.publishedNow]), [['/seo-studies/', 11, true]]);
  assert.equal((await gh('/_log')).head, before, 'dry run commits nothing');
  assert.equal((await live('/seo-myths/')).status, 200);
});

test('move studies: one commit, few GitHub calls, 301s, hub published, no broken links', async () => {
  const body = await moveAll(STUDIES, studies.id);
  const calls0 = await requests();
  const r = await api('POST', '/sections/move', { ...body, breadcrumbs: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const calls = (await requests()) - calls0;
  assert.ok(calls <= 15, `GitHub API calls for the whole move: ${calls}`);
  const log = await gh('/_log');
  assert.equal(log.log.at(-1), 'Move 11 pages between sections');

  const rp = await repo();
  assert.ok(!rp.files.has('seo-myths/index.html'));
  assert.ok(rp.files.has('seo-studies/seo-myths/index.html'));
  assert.ok(rp.files.has('seo-studies/seo-myths/seo-myths-og.png'), 'images move with the page');
  assert.ok(rp.files.has('seo-studies/index.html'), 'hub published in the same commit');
  const page = await rp.text('seo-studies/seo-myths/index.html');
  assert.match(page, /href="\.\.\/\.\.\/site\.css"/);
  assert.match(page, /<link rel="canonical" href="https:\/\/nikolaseo\.com\/seo-studies\/seo-myths\/">/);
  assert.match(page, /"mainEntityOfPage": "https:\/\/nikolaseo\.com\/seo-studies\/seo-myths\/"/);
  assert.match(page, /data-cms-breadcrumbs>.*"name":"SEO Studies","item":"https:\/\/nikolaseo\.com\/seo-studies\/"/);
  assert.match(page, /<nav class="breadcrumb" aria-label="Breadcrumb" data-cms-crumbs><a href="\.\.\/\.\.\/">Home<\/a><span class="sep" aria-hidden="true"> \/ <\/span><a href="\.\.\/\.\.\/seo-studies\/">SEO Studies<\/a><span class="sep" aria-hidden="true"> \/ <\/span><span aria-current="page">10 SEO Myths That Won’t Die<\/span><\/nav>/, 'visible trail uses the short nav label');
  const home = await rp.text('index.html');
  assert.match(home, /href="seo-studies\/seo-myths\/"/);
  const latest = home.match(/data-cms-hub-embed="seo-studies"[^>]*>([\s\S]*?)<\/div>/)[1];
  assert.equal((latest.match(/class="tool-card"/g) || []).length, 6, 'homepage lists the 6 newest studies');
  assert.match(latest, /^<a class="tool-card" href="seo-studies\/query-fan-out\/">/, 'newest first');
  assert.doesNotMatch(home, /href="seo-myths\/"/);
  const hub = await rp.text('seo-studies/index.html');
  assert.equal((hub.match(/class="tool-card"/g) || []).length, 11);
  assert.match(hub, /href="seo-myths\/"/);
  const hubNav = hub.match(/<nav aria-label="Main navigation">[\s\S]*?<\/nav>/)[0];
  assert.match(hubNav, /href="\.\.\/seo-studies\/seo-myths\/"/, 'hub nav uses the new URLs');
  assert.doesNotMatch(hubNav, /href="\.\.\/seo-myths\/"/);
  const cards = hub.match(/<section class="hub-list"[\s\S]*?<\/section>/)[0];
  assert.ok(cards.indexOf('GEO – Snake Oil') < cards.indexOf('10 SEO Myths') && cards.indexOf('10 SEO Myths') < cards.indexOf('Crawl Budget'), 'cards follow the header menu order');
  assert.doesNotMatch(hub, /lightbox/);
  assert.match(hub, /Read the study →/);
  assert.match(hub, /"@type":"CollectionPage".*"numberOfItems":11/);
  assert.match(hub, /<p>Intro for studies\.<\/p>/);
  const sitemap = await rp.text('sitemap.xml');
  assert.match(sitemap, /<loc>https:\/\/nikolaseo\.com\/seo-studies\/seo-myths\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/nikolaseo\.com\/seo-studies\/<\/loc>/);
  assert.doesNotMatch(sitemap, /<loc>https:\/\/nikolaseo\.com\/seo-myths\/<\/loc>/);

  let res = await live('/seo-myths/');
  assert.equal(res.status, 301);
  assert.equal(new URL(res.headers.get('location')).pathname, '/seo-studies/seo-myths/');
  res = await live('/seo-myths');
  assert.equal(new URL(res.headers.get('location')).pathname, '/seo-studies/seo-myths/', 'slash-less form, one hop');
  res = await live('/seo-myths/seo-myths-og.png');
  assert.equal(new URL(res.headers.get('location')).pathname, '/seo-studies/seo-myths/seo-myths-og.png');
  res = await live('/seo-myths/?utm_source=x');
  assert.equal(new URL(res.headers.get('location')).search, '?utm_source=x');
  assert.equal((await live('/seo-studies/seo-myths/')).status, 200);
  assert.equal((await live('/seo-studies/')).status, 200);

  const menus = await api('GET', '/menus');
  const studiesMenu = menus.data.menus[0].published_items.find(i => i.label === 'SEO Studies');
  assert.ok(studiesMenu.children.every(ch => ch.url.startsWith('/seo-studies/')), 'menu follows the move');
  assert.deepEqual(await brokenLinks(), []);
});

test('move tools too; then the whole site still has no broken links', async () => {
  const r = await api('POST', '/sections/move', { ...(await moveAll(TOOLS, tools.id)), breadcrumbs: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const rp = await repo();
  assert.ok(rp.files.has('seo-tools/gsc-explorer/index.html'));
  const serp = await rp.text('seo-tools/serp-preview/index.html');
  assert.doesNotMatch(serp, /Portfolio<\/a> \/ SEO Tools/, 'hand-written trail replaced');
  assert.match(serp, /data-cms-crumbs>.*<a href="\.\.\/\.\.\/seo-tools\/">SEO Tools<\/a>.*<span aria-current="page">SERP Snippet Preview<\/span>/);
  assert.equal(((await rp.text('seo-tools/index.html')).match(/class="tool-card"/g) || []).length, 10);
  assert.equal((await live('/serp-preview/')).headers.get('location')?.endsWith('/seo-tools/serp-preview/'), true);
  assert.deepEqual(await brokenLinks(), []);
  const redirects = await api('GET', '/redirects');
  const issues = (redirects.data.issues ? Object.values(redirects.data.issues).flat() : []).filter(i => ['loop', 'chain'].includes(i.type));
  assert.deepEqual(issues, []);
});

test('move a page back to the root: old rules removed, no loop, hub list shrinks', async () => {
  const s = await api('GET', '/sections');
  const myths = s.data.candidates.find(c => c.url === '/seo-studies/seo-myths/')
    || s.data.sections.find(x => x.slug === 'seo-studies').pages.find(p => p.url === '/seo-studies/seo-myths/');
  const r = await api('POST', '/sections/move', { moves: [{ page_id: myths.id, section_id: null }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.plan.redirects.remove.some(x => x.source === '/seo-myths/'), 'the old /seo-myths/ rule would have hidden the page');
  assert.equal((await live('/seo-myths/')).status, 200);
  const back = await live('/seo-studies/seo-myths/');
  assert.equal(back.status, 301);
  assert.equal(new URL(back.headers.get('location')).pathname, '/seo-myths/');
  const rp = await repo();
  assert.equal(((await rp.text('seo-studies/index.html')).match(/class="tool-card"/g) || []).length, 10);
  assert.deepEqual(await brokenLinks(), []);
  // and in again, for the remaining tests
  const again = await api('POST', '/sections/move', { moves: [{ page_id: myths.id, section_id: studies.id }] });
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.equal((await live('/seo-myths/')).status, 301);
  assert.deepEqual(await brokenLinks(), []);
});

test('an agent re-committing a page at its old URL is not imported', async () => {
  await fetch(`${GH}/_external-commit`, { method: 'POST', ...AUTH, headers: { ...AUTH.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'crawl-budget/index.html', text: '<!doctype html><title>Old copy</title><h1>Old copy</h1>' }) });
  const r = await api('POST', '/pages/sync');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.shadowed, ['crawl-budget/index.html']);
  assert.ok(!r.data.added.includes('crawl-budget/index.html'));
  const map = await api('GET', '/sitemap/preview');
  assert.doesNotMatch(map.data, /<loc>https:\/\/nikolaseo\.com\/crawl-budget\/<\/loc>/);
});

test('publishing a section page updates its card on the hub', async () => {
  const list = await api('GET', '/pages');
  const page = list.data.pages.find(p => p.url === '/seo-studies/hreflang/');
  const open = await api('GET', `/pages/${page.id}`);
  let r = await api('PUT', `/pages/${page.id}/draft`, { base_version: open.data.page.version, title: 'Hreflang, revisited', seo: { description: 'A new card description.' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await api('POST', `/pages/${page.id}/publish`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const hub = await (await repo()).text('seo-studies/index.html');
  assert.match(hub, /<h3>Hreflang, revisited<\/h3><p>A new card description\.<\/p>/);
  const pageHtml = await (await repo()).text('seo-studies/hreflang/index.html');
  assert.match(pageHtml, /<meta property="article:section" content="SEO Studies">/);
  assert.match(await (await repo()).text('index.html'), /<h3>Hreflang, revisited<\/h3><p>A new card description\.<\/p>/, 'homepage list follows too');
});

test('slug rename inside a section updates links site-wide and the hub', async () => {
  const list = await api('GET', '/pages');
  const page = list.data.pages.find(p => p.url === '/seo-studies/query-fan-out/');
  const r = await api('POST', `/pages/${page.id}/slug`, { slug: 'query-fan-out-explained', createRedirect: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.url, '/seo-studies/query-fan-out-explained/');
  const rp = await repo();
  assert.match(await rp.text('index.html'), /href="seo-studies\/query-fan-out-explained\/"/);
  assert.match(await rp.text('seo-studies/index.html'), /href="query-fan-out-explained\/"/);
  assert.equal(new URL((await live('/seo-studies/query-fan-out/')).headers.get('location')).pathname, '/seo-studies/query-fan-out-explained/');
  assert.deepEqual(await brokenLinks(), []);
});

test('guards: hubs and nested pages cannot join a section; deleting a non-empty section is refused', async () => {
  let r = await api('POST', '/sections/move', { moves: [{ page_id: tools.hubPageId, section_id: studies.id }] });
  assert.equal(r.status, 422);
  r = await api('DELETE', `/terms/${studies.id}`);
  assert.equal(r.status, 409);
  r = await api('PATCH', `/terms/${studies.id}`, { slug: 'research' });
  assert.equal(r.status, 422);
});

test('menu: section labels link to their hubs, Experience/Expertise removed; breadcrumbs re-rendered in one commit', async () => {
  const menus = await api('GET', '/menus');
  const m = menus.data.menus.find(x => x.location === 'primary');
  const items = m.items.filter(i => !['Experience', 'Expertise'].includes(i.label)).map(i => (i.label === 'SEO Studies' ? { ...i, url: '/seo-studies/' } : i.label === 'SEO Tools' ? { ...i, url: '/seo-tools/' } : i));
  let r = await api('PUT', `/menus/${m.id}`, { items });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await api('POST', `/menus/${m.id}/publish`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const rp = await repo();
  const tool = await rp.text('seo-tools/serp-preview/index.html');
  const nav = tool.match(/<nav aria-label="Main navigation">[\s\S]*?<\/nav>/)[0];
  assert.match(nav, /<summary class="active"><a class="nav-parent" href="\.\.\/\.\.\/seo-tools\/">SEO Tools<\/a><\/summary>/);
  assert.match(nav, /<summary><a class="nav-parent" href="\.\.\/\.\.\/seo-studies\/">SEO Studies<\/a><\/summary>/);
  assert.doesNotMatch(nav, /Experience|Expertise/);
  const hub = await rp.text('seo-studies/index.html');
  assert.match(hub, /<a class="nav-parent" href="\.\.\/seo-studies\/" aria-current="page">/);
  assert.match(hub, /data-cms-crumbs(="")?><a href="\.\.\/">Home<\/a><span class="sep" aria-hidden="true"> \/ <\/span><span aria-current="page">SEO Studies<\/span><\/nav>/, 'hub has a visible trail');
  // Re-reading the menu from the site keeps the hub URLs (auto-sync must not undo them).
  const back = await api('POST', '/menus/import-from-site');
  assert.equal(back.data.items.find(i => i.label === 'SEO Studies').url, '/seo-studies/');
  r = await api('POST', '/pages/breadcrumbs', { dryRun: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const again = await api('POST', '/pages/breadcrumbs', {});
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.deepEqual((await api('POST', '/pages/breadcrumbs', { dryRun: true })).data.pages, [], 'idempotent');
  assert.deepEqual(await brokenLinks(), []);
});

test('final state: sitemap lists exactly the live pages, every one answers 200, every old URL is one 301 hop', async () => {
  const rp = await repo();
  const sitemap = await rp.text('sitemap.xml');
  const locs = [...sitemap.matchAll(/<loc>https:\/\/nikolaseo\.com([^<]*)<\/loc>/g)].map(m => m[1]).sort();
  const files = [...rp.files.keys()].filter(p => p.endsWith('index.html') && !p.startsWith('admin/')).map(p => `/${p.replace(/index\.html$/, '')}`).sort();
  // A file that the edge redirects (test 7's re-committed /crawl-budget/) is not a live page.
  const pages = [];
  for (const f of files) if ((await live(f)).status === 200) pages.push(f);
  assert.deepEqual(files.filter(f => !pages.includes(f)), ['/crawl-budget/']);
  assert.deepEqual(locs, pages);
  assert.equal(locs.length, 1 + 11 + 10 + 2);
  for (const loc of locs) assert.equal((await live(loc)).status, 200, loc);
  for (const slug of [...STUDIES, ...TOOLS]) {
    const res = await live(`/${slug}/`);
    assert.equal(res.status, 301, slug);
    const next = await live(new URL(res.headers.get('location')).pathname);
    assert.equal(next.status, 200, `${slug} -> ${res.headers.get('location')} is a single hop`);
  }
});
