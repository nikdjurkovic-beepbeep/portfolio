// Unit tests for the page-move link rewriter (worker/src/move.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { urlMapper, rewriteLinks, rewriteValue, retarget, sectionPath, relativeHref } from '../worker/src/move.js';

const map = urlMapper([{ from: '/seo-myths/', to: '/seo-studies/seo-myths/' }, { from: '/crawl-budget/', to: '/seo-studies/crawl-budget/' }]);

test('mapper: folder, contents and slash-less form; others untouched', () => {
  assert.equal(map('/seo-myths/'), '/seo-studies/seo-myths/');
  assert.equal(map('/seo-myths'), '/seo-studies/seo-myths/');
  assert.equal(map('/seo-myths/og.png'), '/seo-studies/seo-myths/og.png');
  assert.equal(map('/seo-myths-2/'), null);
  assert.equal(map('/'), null);
});

test('moved page: shared assets and other pages get the deeper prefix; own folder files stay relative', () => {
  const ctx = { oldPath: 'seo-myths/index.html', newPath: 'seo-studies/seo-myths/index.html', map };
  assert.equal(rewriteValue('../site.css', ctx), '../../site.css');
  assert.equal(rewriteValue('../#about', ctx), '../../#about');
  assert.equal(rewriteValue('../hreflang/', ctx), '../../hreflang/');
  assert.equal(rewriteValue('../crawl-budget/', ctx), '../crawl-budget/', 'sibling that moved along still resolves');
  assert.equal(rewriteValue('chart.svg', ctx), 'chart.svg');
  assert.equal(rewriteValue('#sources', ctx), '#sources');
  assert.equal(rewriteValue('mailto:a@b.c', ctx), 'mailto:a@b.c');
  assert.equal(rewriteValue('/seo-myths/?x=1#y', ctx), '/seo-studies/seo-myths/?x=1#y');
});

test('page that stays: only links to moved pages change', () => {
  const ctx = { oldPath: 'index.html', newPath: 'index.html', map };
  assert.equal(rewriteValue('seo-myths/', ctx), 'seo-studies/seo-myths/');
  assert.equal(rewriteValue('site.css', ctx), 'site.css');
});

test('rewriteLinks: absolute URLs anywhere, tags only, script and comment bodies untouched, srcset', () => {
  const html = `<link rel="canonical" href="https://nikolaseo.com/seo-myths/"><script type="application/ld+json">{"url":"https://nikolaseo.com/seo-myths/"}</script>
<script src="../nav.js"></script><script>const a = ' href="../site.css"';</script><!-- <a href="../x/"> -->
<picture><source srcset="a-mobile.svg 1x, ../seo-myths/b.svg 2x"><img src="../favicon.svg"></picture><a href='../crawl-budget/'>x</a>`;
  const map2 = urlMapper([{ from: '/seo-myths/', to: '/seo-studies/seo-myths/' }, { from: '/crawl-budget/', to: '/seo-studies/crawl-budget/' }, { from: '/hreflang/', to: '/seo-studies/hreflang/' }]);
  const { html: out, changes } = rewriteLinks(html, { oldPath: 'hreflang/index.html', newPath: 'seo-studies/hreflang/index.html', map: map2 });
  assert.match(out, /href="https:\/\/nikolaseo\.com\/seo-studies\/seo-myths\/"/);
  assert.match(out, /"url":"https:\/\/nikolaseo\.com\/seo-studies\/seo-myths\/"/);
  assert.match(out, /<script src="\.\.\/\.\.\/nav\.js">/);
  assert.match(out, /const a = ' href="\.\.\/site\.css"'/, 'script bodies are not rewritten');
  assert.match(out, /<!-- <a href="\.\.\/x\/"> -->/);
  assert.match(out, /srcset="a-mobile\.svg 1x, \.\.\/seo-myths\/b\.svg 2x"/);
  assert.match(out, /src="\.\.\/\.\.\/favicon\.svg"/);
  assert.match(out, /href='\.\.\/crawl-budget\/'/);
  assert.ok(changes >= 4);
});

test('unrelated page is byte-identical', () => {
  const html = '<a href="../hreflang/">x</a><img src="pic.png">';
  assert.equal(rewriteLinks(html, { oldPath: 'serp-preview/index.html', map }).html, html);
});

test('retarget, sectionPath, relativeHref', () => {
  assert.equal(retarget('/seo-myths/', map), '/seo-studies/seo-myths/');
  assert.equal(retarget('https://nikolaseo.com/seo-myths/?a=1', map), 'https://nikolaseo.com/seo-studies/seo-myths/?a=1');
  assert.equal(retarget('/other/', map), null);
  assert.equal(sectionPath('seo-myths/index.html', 'seo-studies'), 'seo-studies/seo-myths/index.html');
  assert.equal(sectionPath('seo-studies/seo-myths/index.html', null), 'seo-myths/index.html');
  assert.equal(relativeHref('/', 'index.html'), './');
  assert.equal(relativeHref('/', 'a/b/index.html'), '../../');
});
