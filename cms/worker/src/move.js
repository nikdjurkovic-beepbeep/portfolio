// Moving pages between URL folders on a static site whose pages link to each other with
// relative URLs ("../site.css", "../crawl-budget/").
//
// Rewriting works on the raw HTML string, not a parsed DOM: a page's bytes stay identical
// except for the URLs that actually change, and it costs far less CPU than parsing (the
// Workers free plan allows ~10 ms of CPU per request).
import { depthPrefix, urlForPath } from './html.js';

const SITE_RE = /(https?:\/\/(?:www\.)?nikolaseo\.com)(\/[^\s"'<>?#)\\]*)?/gi;
const URL_ATTRS = 'href|src|action|poster|data-src';

/**
 * moves: [{ from: '/seo-myths/', to: '/seo-studies/seo-myths/' }].
 * Returns pathname -> new pathname, or null when the path is not affected.
 * Folder URLs cover everything inside them (images, child pages) and the slash-less form.
 */
export function urlMapper(moves) {
  const list = [...moves].sort((a, b) => b.from.length - a.from.length);
  return pathname => {
    if (!pathname) return null;
    for (const m of list) {
      if (m.from.endsWith('/')) {
        if (pathname.startsWith(m.from)) return m.to + pathname.slice(m.from.length);
        if (pathname === m.from.slice(0, -1)) return m.to;
      } else if (pathname === m.from) return m.to;
    }
    return null;
  };
}

/** Link from the page at repository path `pagePath` to site path `target`, in the site's style (up to the root, then down). */
export function relativeHref(target, pagePath) {
  const out = `${depthPrefix(pagePath)}${target.replace(/^\//, '')}`;
  return out === '' ? './' : out;
}

function splitSuffix(v) {
  const i = v.search(/[?#]/);
  return i === -1 ? [v, ''] : [v.slice(0, i), v.slice(i)];
}

/**
 * Rewrite one URL value found in an attribute of the page that moves from oldPath to newPath
 * (both repository paths; equal when the page itself does not move).
 */
export function rewriteValue(v, { oldPath, newPath, map }) {
  const raw = v.trim();
  if (!raw || raw.startsWith('#') || raw.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return v; // absolute URLs are handled separately
  const [p, suffix] = splitSuffix(raw);
  if (!p) return v;
  const oldBase = `https://x${urlForPath(oldPath)}`;
  let target;
  try { target = new URL(p, oldBase).pathname; } catch { return v; }
  const mapped = map(target) ?? target;
  if (raw.startsWith('/')) return mapped === target ? v : `${mapped}${suffix}`;
  let resolvedNew;
  try { resolvedNew = new URL(p, `https://x${urlForPath(newPath)}`).pathname; } catch { return v; }
  if (resolvedNew === mapped) return v; // still points at the right place (e.g. an image in the same moved folder)
  return `${relativeHref(mapped, newPath)}${suffix}`;
}

function rewriteTagAttrs(tag, ctx, count) {
  return tag
    .replace(new RegExp(`(\\s(?:${URL_ATTRS})\\s*=\\s*)("([^"]*)"|'([^']*)')`, 'gi'), (all, pre, quoted, dq, sq) => {
      const v = dq ?? sq;
      const next = rewriteValue(v, ctx);
      if (next === v) return all;
      count.n++;
      const q = quoted[0];
      return `${pre}${q}${next}${q}`;
    })
    .replace(/(\ssrcset\s*=\s*)("([^"]*)"|'([^']*)')/gi, (all, pre, quoted, dq, sq) => {
      const v = dq ?? sq;
      const next = v.split(',').map(part => {
        const m = part.match(/^(\s*)(\S+)(.*)$/s);
        if (!m) return part;
        const u = rewriteValue(m[2], ctx);
        return u === m[2] ? part : `${m[1]}${u}${m[3]}`;
      }).join(',');
      if (next === v) return all;
      count.n++;
      const q = quoted[0];
      return `${pre}${q}${next}${q}`;
    });
}

/**
 * Rewrite every link in one page for a set of moves.
 * - absolute https://nikolaseo.com/... URLs anywhere (canonical, og:url, JSON-LD, text)
 * - root-relative and relative href/src/srcset/action/poster in tags (never inside script or
 *   style bodies or comments), recomputed for the page's new depth when it moves.
 * Returns { html, changes } with the number of rewritten URLs.
 */
export function rewriteLinks(html, { oldPath, newPath = oldPath, map }) {
  const count = { n: 0 };
  let out = html.replace(SITE_RE, (all, origin, path) => {
    const mapped = map(path || '/');
    if (!mapped || mapped === (path || '/')) return all;
    count.n++;
    return `${origin}${mapped}`;
  });
  const ctx = { oldPath, newPath, map };
  out = out.replace(/<!--[\s\S]*?-->|(<(script|style)\b[^>]*>)[\s\S]*?<\/\2\s*>|<[a-zA-Z][^>]*>/g, (seg, openTag) => {
    if (seg.startsWith('<!--')) return seg;
    if (openTag) return rewriteTagAttrs(openTag, ctx, count) + seg.slice(openTag.length); // e.g. <script src="../nav.js">
    return rewriteTagAttrs(seg, ctx, count);
  });
  return { html: out, changes: count.n };
}

/** New target for an existing redirect whose target sits inside a moved folder (avoids chains). */
export function retarget(target, map) {
  const m = String(target).match(/^(https?:\/\/(?:www\.)?nikolaseo\.com)?(\/[^?#]*)(.*)$/i);
  if (!m) return null;
  const mapped = map(m[2]);
  return mapped && mapped !== m[2] ? `${m[1] || ''}${mapped}${m[3]}` : null;
}

/** Repository path of a folder page after moving it into `sectionSlug` (null = site root). */
export function sectionPath(path, sectionSlug) {
  const slug = path.replace(/\/index\.html$/, '').split('/').pop();
  return sectionSlug ? `${sectionSlug}/${slug}/index.html` : `${slug}/index.html`;
}
