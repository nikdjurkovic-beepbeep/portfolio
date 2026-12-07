import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from '../worker/src/html.js';

const items = [
  { label: 'About', url: '/#about', children: [] },
  { label: 'Home', url: '/', children: [] },
  { label: 'Tool', url: '/serp-preview/', children: [] }
];
const hrefs = path => [...H.renderNav(items, path).matchAll(/href="([^"]+)"/g)].map(m => m[1]);

test('nav links never point at index.html', () => {
  assert.deepEqual(hrefs('index.html'), ['./#about', './', 'serp-preview/']);
  assert.deepEqual(hrefs('seo-myths/index.html'), ['../#about', '../', '../serp-preview/']);
  for (const p of ['index.html', 'a/index.html', 'a/b/index.html']) assert.ok(!hrefs(p).some(h => /\.html/.test(h)), p);
});

test('a menu read back from a rendered header matches the menu that rendered it', () => {
  const menu = [
    { label: 'About', url: '/#about', newTab: false, children: [] },
    { label: 'SEO Studies', url: '', newTab: false, children: [
      { label: 'Crawl Budget', url: '/crawl-budget/', newTab: false, children: [] },
      { label: 'Crawlability vs. Indexability', url: '/crawlability-vs-indexability/', newTab: false, children: [] }
    ] }
  ];
  for (const path of ['index.html', 'crawl-budget/index.html']) {
    const page = `<html><body><header><nav aria-label="Main navigation">${H.renderNav(menu, path)}</nav></header></body></html>`;
    assert.ok(H.sameMenu(H.readMenuFromHtml(page), menu), path);
  }
});

test('sameMenu ignores storage-only differences but sees a new or changed entry', () => {
  const base = [{ label: 'SEO Studies', url: '', children: [{ label: 'A', url: '/a/', children: [] }] }];
  assert.ok(H.sameMenu(base, [{ label: 'SEO Studies', url: '', newTab: false, external: false, children: [{ label: 'A', url: '/a/', newTab: false }] }]));
  assert.ok(!H.sameMenu(base, [{ label: 'SEO Studies', url: '', children: [{ label: 'A', url: '/a/', children: [] }, { label: 'B', url: '/b/', children: [] }] }]));
  assert.ok(!H.sameMenu(base, [{ label: 'SEO Studies', url: '', children: [{ label: 'A2', url: '/a/', children: [] }] }]));
  assert.ok(!H.sameMenu(base, null));
});

test('a dropdown with its own URL renders the label as a link and reads back with that URL', () => {
  const items = [{ label: 'SEO Studies', url: '/seo-studies/', newTab: false, children: [{ label: 'Myths', url: '/seo-studies/seo-myths/', newTab: false, children: [] }] }, { label: 'Contact', url: '/#contact', newTab: false, children: [] }];
  const onHub = H.renderNav(items, 'seo-studies/index.html');
  assert.match(onHub, /<summary class="active"><a class="nav-parent" href="\.\.\/seo-studies\/" aria-current="page">SEO Studies<\/a><\/summary>/);
  const onPage = H.renderNav(items, 'seo-studies/seo-myths/index.html');
  assert.match(onPage, /<summary class="active"><a class="nav-parent" href="\.\.\/\.\.\/seo-studies\/">SEO Studies<\/a>/);
  const html = `<html><head></head><body><header><nav aria-label="Main navigation">${onPage}</nav></header></body></html>`;
  assert.ok(H.sameMenu(H.readMenuFromHtml(html), items));
  const plain = H.renderNav([{ ...items[0], url: '' }], 'index.html');
  assert.match(plain, /<summary>SEO Studies<\/summary>/, 'dropdowns without a URL are unchanged');
});

test('visible breadcrumbs: replace the hand-written trail, insert into a hero, idempotent, removable', () => {
  const trail = [{ name: 'Home', url: '/' }, { name: 'SEO Tools', url: '/seo-tools/' }, { name: 'SERP Snippet Preview', url: '/seo-tools/serp-preview/' }];
  const path = 'seo-tools/serp-preview/index.html';
  const tool = '<main><div class="wrap"><section class="page-hero gx"><div class="breadcrumb"><a href="../../">Portfolio</a> / SEO Tools</div><h1>x</h1></section></div></main>';
  const a = H.setVisibleBreadcrumbs(tool, path, trail);
  assert.doesNotMatch(a, /Portfolio/);
  assert.match(a, /<nav class="breadcrumb" aria-label="Breadcrumb" data-cms-crumbs><a href="\.\.\/\.\.\/">Home<\/a><span class="sep" aria-hidden="true"> \/ <\/span><a href="\.\.\/\.\.\/seo-tools\/">SEO Tools<\/a><span class="sep" aria-hidden="true"> \/ <\/span><span aria-current="page">SERP Snippet Preview<\/span><\/nav><h1>/);
  assert.equal(H.setVisibleBreadcrumbs(a, path, trail), a);
  const study = '<main><div class="wrap"><section class="hero"><div class="eyebrow">E</div></section></div></main>';
  assert.match(H.setVisibleBreadcrumbs(study, path, trail), /<section class="hero"><nav class="breadcrumb"[^>]*>.*<\/nav><div class="eyebrow">/);
  assert.equal(H.setVisibleBreadcrumbs(H.setVisibleBreadcrumbs(study, path, trail), path, null), study);
  const both = H.setBreadcrumbs(study.replace('<main>', '<head></head><main>'), path, trail);
  assert.match(both, /data-cms-breadcrumbs>.*"name":"SERP Snippet Preview"/);
});

test('section list embedded in another page: newest first, limited, links relative to that page', () => {
  const items = [
    { url: '/seo-studies/a/', title: 'A', description: 'a', published_at: '2026-11-01' },
    { url: '/seo-studies/b/', title: 'B', description: 'b', published_at: '2026-11-20' },
    { url: '/seo-studies/c/', title: 'C', description: 'c', published_at: '2026-11-10' }];
  const html = '<section><div class="tool-cards" data-cms-hub-embed="seo-studies" data-cms-limit="2" data-cms-order="newest">old</div><p>after</p></section>';
  const out = H.applyHubEmbeds(html, 'index.html', new Map([['seo-studies', { items, cta: 'Read →' }]]));
  assert.match(out, /<a class="tool-card" href="seo-studies\/b\/"><h3>B<\/h3><p>b<\/p><span class="card-link">Read →<\/span><\/a><a class="tool-card" href="seo-studies\/c\/">/);
  assert.doesNotMatch(out, /seo-studies\/a\//);
  assert.match(out, /<\/div><p>after<\/p>/);
  assert.deepEqual(H.embeddedSections(out), ['seo-studies']);
});
