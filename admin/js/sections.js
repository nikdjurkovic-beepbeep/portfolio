// Sections (category hubs): a section owns the URL folder /<slug>/, has a hub page there that lists
// its pages, and adding a page to it moves the page to /<slug>/<page>/ with site-wide link updates,
// 301 redirects and a new sitemap, all in one commit. Every move is previewed before it runs.
import { can, esc, api, toast, toastError, modal, statePill, action } from './core.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function planHtml(plan) {
  const r = plan.redirects || { add: [], retarget: [], remove: [] };
  const rows = plan.moves.map(m => `<tr><td><b>${esc(m.title)}</b>${m.live ? '' : ' <span class="muted">(not live)</span>'}</td><td><code>${esc(m.from)}</code></td><td><code>${esc(m.to)}</code></td></tr>`).join('');
  const hubs = (plan.hubs || []).map(h => `<li><span><b>${esc(h.name)}</b> <code>${esc(h.url)}</code><small>${plural(h.count, 'page')} listed${h.publishedNow ? ' · <b>the hub page is published now</b>' : h.published ? ' · list updated' : ' · hub is a draft, not published'}</small></span></li>`).join('');
  const list = (items, fmt) => items.length ? `<ul class="plain-list">${items.map(fmt).join('')}</ul>` : '';
  return `
    <table class="data-table"><thead><tr><th>Page</th><th>Old URL</th><th>New URL</th></tr></thead><tbody>${rows}</tbody></table>
    ${plan.warnings?.length ? `<div class="notice warn" style="margin-top:12px">${plan.warnings.map(w => `<p>${esc(w)}</p>`).join('')}</div>` : ''}
    <div class="two-col" style="margin-top:14px">
      <section class="panel"><h3>Hub pages</h3>${hubs ? `<ul class="plain-list">${hubs}</ul>` : '<p class="muted">No hub changes.</p>'}</section>
      <section class="panel"><h3>Redirects</h3>
        <p>${plural(r.add.length, '301 redirect')} added (each page, plus the files in its folder).</p>
        ${r.retarget.length ? `<p>${plural(r.retarget.length, 'existing redirect')} re-pointed straight to the new URL (no chains):</p>${list(r.retarget, x => `<li><small><code>${esc(x.source)}</code> → <code>${esc(x.to)}</code></small></li>`)}` : ''}
        ${r.remove.length ? `<p>${plural(r.remove.length, 'existing redirect')} removed because it would hide a new URL:</p>${list(r.remove, x => `<li><small><code>${esc(x.source)}</code> → <code>${esc(x.target)}</code></small></li>`)}` : ''}
      </section>
    </div>
    <section class="panel"><h3>Links and files</h3>
      <p>Links are updated on ${plural(plan.linksUpdatedOn?.length || 0, 'other page')} (the moved pages are updated too)${plan.menus?.length ? `; menu links follow in: ${esc(plan.menus.join(', '))}` : ''}.</p>
      ${plan.linksUpdatedOn?.length ? `<details><summary class="muted">Show pages</summary><p><small>${plan.linksUpdatedOn.map(u => `<code>${esc(u)}</code>`).join(' ')}</small></p></details>` : ''}
      <p>${plural(plan.files || 0, 'file')} written in <b>one commit</b>, including <code>sitemap.xml</code>. GitHub Pages takes about a minute to rebuild: until then the new URLs can return 404 while the old ones already redirect.</p>
    </section>`;
}

/**
 * Preview a move, then run it on confirmation.
 * body: { moves: [{ page_id, section_id }], breadcrumbs }. Resolves true when the move ran.
 */
export async function previewAndMove(body, { title = 'Move pages' } = {}) {
  let plan;
  try { plan = (await api('POST', '/sections/move', { ...body, dryRun: true })).plan; } catch (e) { toastError(e); return false; }
  if (!plan.moves.length) { toast(plan.warnings?.[0] || 'Nothing to move.', 'info'); return false; }
  const m = modal(title, planHtml(plan), { wide: true, actions: `<button class="button quiet" data-cancel>Cancel</button><button class="button primary" data-go>Move ${plural(plan.moves.length, 'page')}</button>` });
  m.$('[data-cancel]').onclick = () => m.close(false);
  m.$('[data-go]').onclick = action(m.$('[data-go]'), async () => {
    const out = await api('POST', '/sections/move', body);
    toast(`Moved ${plural(out.plan.moves.length, 'page')} in one commit. ${out.redirectsCreated.length} redirects are live.`);
    m.close(true);
  }, 'Moving…');
  return m.done;
}

function pagesDialog(section, candidates, mode, onDone) {
  const pool = mode === 'add' ? candidates.filter(c => c.section !== section.id) : section.pages;
  if (!pool.length) { toast(mode === 'add' ? 'Every top-level page is already in this section.' : 'This section has no pages.', 'info'); return; }
  const where = c => (mode === 'add' ? (c.section ? 'in another section' : 'site root') : '');
  const m = modal(mode === 'add' ? `Add pages to ${section.name}` : `Move pages out of ${section.name}`, `
    <p class="muted">${mode === 'add' ? `Each page moves to <code>/${esc(section.slug)}/&lt;page&gt;/</code>.` : 'Each page moves back to the site root (<code>/&lt;page&gt;/</code>).'} You will see every change before anything is committed.</p>
    <div class="field"><label class="check"><input type="checkbox" id="selAll"> <b>Select all</b></label>
    ${pool.map(c => `<label class="check"><input type="checkbox" data-pid="${c.id}"> <span>${esc(c.title)} <small class="muted"><code>${esc(c.url)}</code> ${where(c) ? `· ${where(c)}` : ''}</small></span> ${statePill(c.state)}</label>`).join('')}</div>
    ${mode === 'add' ? `<label class="check"><input type="checkbox" id="crumbs" checked> Add breadcrumb schema to the moved pages (Home › ${esc(section.name)} › Page)</label>` : ''}`,
  { wide: true, actions: '<button class="button quiet" data-cancel>Cancel</button><button class="button primary" data-next>Preview changes</button>' });
  m.$('#selAll').onchange = e => m.$$('[data-pid]').forEach(x => { x.checked = e.target.checked; });
  m.$('[data-cancel]').onclick = () => m.close();
  m.$('[data-next]').onclick = async () => {
    const ids = m.$$('[data-pid]:checked').map(x => Number(x.dataset.pid));
    if (!ids.length) { toast('Choose at least one page.', 'error'); return; }
    const breadcrumbs = Boolean(m.$('#crumbs')?.checked);
    m.close();
    const moved = await previewAndMove({ moves: ids.map(id => ({ page_id: id, section_id: mode === 'add' ? section.id : null })), breadcrumbs });
    if (moved) onDone();
  };
}

function settingsDialog(section, onDone) {
  const m = modal(`Section settings: ${section.name}`, `
    <div class="field"><label for="secName">Name</label><input id="secName" value="${esc(section.name)}" maxlength="80"><small class="hint">Used on the hub cards' schema, breadcrumbs and <code>article:section</code>.</small></div>
    <div class="field"><label for="secCta">Card link text</label><input id="secCta" value="${esc(section.cta || '')}" maxlength="40" placeholder="Read more →"></div>
    <p class="hint">URL folder: <code>/${esc(section.slug)}/</code> (fixed: changing it would move every page in the section).</p>`,
  { actions: '<button class="button quiet" data-cancel>Cancel</button><button class="button primary" data-save>Save</button>' });
  m.$('[data-cancel]').onclick = () => m.close();
  m.$('[data-save]').onclick = action(m.$('[data-save]'), async () => {
    const r = await api('PATCH', `/terms/${section.id}`, { name: m.$('#secName').value, cta: m.$('#secCta').value });
    toast(r.note || 'Saved.');
    m.close(); onDone();
  }, 'Saving…');
}

function newSectionDialog(onDone) {
  const m = modal('New section', `
    <p class="muted">A section owns a URL folder. Its hub page lives at <code>/folder/</code> and lists every page in the section. The hub is created as a draft; it is published by its first page move, or by you from the editor.</p>
    <div class="field"><label for="nsName">Name</label><input id="nsName" required maxlength="80" placeholder="SEO Studies"></div>
    <div class="field"><label for="nsSlug">URL folder</label><input id="nsSlug" maxlength="60" placeholder="seo-studies"><small class="hint">Lowercase letters, numbers and hyphens. Cannot be changed later.</small></div>
    <div class="field"><label for="nsDesc">Hub description</label><input id="nsDesc" maxlength="300"><small class="hint">Lead text under the hub's H1, and its meta and Open Graph description.</small></div>
    <div class="field"><label for="nsCta">Card link text</label><input id="nsCta" maxlength="40" placeholder="Read the study →"></div>
    <div class="field"><label for="nsIntro">Intro (HTML)</label><textarea id="nsIntro" rows="6" placeholder="<p>…</p>"></textarea><small class="hint">Shown above the list. You can edit it later in the page editor like any other page.</small></div>`,
  { wide: true, actions: '<button class="button quiet" data-cancel>Cancel</button><button class="button primary" data-save>Create section</button>' });
  const slugify = v => v.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  m.$('#nsName').oninput = e => { if (!m.$('#nsSlug').dataset.touched) m.$('#nsSlug').value = slugify(e.target.value); };
  m.$('#nsSlug').oninput = e => { e.target.dataset.touched = '1'; };
  m.$('[data-cancel]').onclick = () => m.close();
  m.$('[data-save]').onclick = action(m.$('[data-save]'), async () => {
    const r = await api('POST', '/terms', { section: true, name: m.$('#nsName').value, slug: m.$('#nsSlug').value, description: m.$('#nsDesc').value, cta: m.$('#nsCta').value, intro: m.$('#nsIntro').value });
    toast(r.note || 'Section created.');
    m.close(); onDone();
  }, 'Creating…');
}

/** Sections panel for the Categories & tags screen. */
export async function sectionsPanel(container, onChange) {
  const data = await api('GET', '/sections');
  const manage = can('terms.manage');
  const move = can('pages.edit_any') || can('pages.publish_any');
  container.innerHTML = `<section class="panel"><div class="panel-heading"><h2>Sections (category hubs)</h2>${manage && can('pages.create') ? '<button class="button secondary small" data-new>＋ New section</button>' : ''}</div>
    <p class="muted">Adding a page to a section moves it to <code>/section/page/</code>: links to it are rewritten on every page, 301 redirects are added for the old URL and its files, the hub list and <code>sitemap.xml</code> are updated, all in one commit. Use <b>Remove</b> to move pages back to the root.</p>
    ${data.sections.length ? `<ul class="plain-list">${data.sections.map(s => `<li><span><b>${esc(s.name)}</b> <code>${esc(s.url)}</code><small>${plural(s.pages.length, 'page')} · hub ${s.hub ? `${statePill(s.hub.state)} <a href="#/pages/${s.hub.id}">Edit hub page</a>` : '<span class="muted">missing</span>'}</small></span>
      <span>${move ? `<button class="button secondary small" data-add="${s.id}">Add pages…</button><button class="button quiet small" data-remove="${s.id}">Remove…</button>` : ''}${can('pages.publish_any') && s.hub?.state === 'published' ? `<button class="button quiet small" data-refresh="${s.id}" title="Rebuild the card list on the hub">Refresh hub</button>` : ''}${manage ? `<button class="button quiet small" data-settings="${s.id}">Settings</button><button class="button quiet small danger-text" data-del="${s.id}">Delete</button>` : ''}</span></li>`).join('')}</ul>` : '<p class="muted">No sections yet.</p>'}
  </section>`;
  const find = id => data.sections.find(s => s.id === Number(id));
  container.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.new !== undefined) newSectionDialog(onChange);
      if (b.dataset.add) pagesDialog(find(b.dataset.add), data.candidates, 'add', onChange);
      if (b.dataset.remove) pagesDialog(find(b.dataset.remove), data.candidates, 'remove', onChange);
      if (b.dataset.settings) settingsDialog(find(b.dataset.settings), onChange);
      if (b.dataset.refresh) { const r = await api('POST', `/sections/${b.dataset.refresh}/refresh`, {}); toast(r.updated.length ? 'Hub list updated.' : 'The hub list was already up to date.'); }
      if (b.dataset.del) { const r = await api('DELETE', `/terms/${b.dataset.del}`); toast(r.note || 'Section deleted.'); onChange(); }
    } catch (err) { toastError(err); }
  };
}

/** Editor panel: shows the page's section and moves it. */
export async function editorSectionPanel(el, page, { readOnly, canMove = () => true, onMoved }) {
  let data;
  try { data = await api('GET', '/sections'); } catch { el.innerHTML = ''; return; }
  if (!data.sections.length) { el.innerHTML = '<h3>Section</h3><p class="hint">No sections yet. <a href="#/terms">Create one</a> to group pages under a hub URL.</p>'; return; }
  const hubOf = data.sections.find(s => s.hub_page_id === page.id);
  const cand = data.candidates.find(c => c.id === page.id);
  const current = data.sections.find(s => s.pages.some(p => p.id === page.id));
  if (hubOf) { el.innerHTML = `<h3>Section</h3><p class="hint">This is the hub page of <b>${esc(hubOf.name)}</b>. Its card list is rebuilt automatically.</p>`; return; }
  if (!cand && !current) { el.innerHTML = '<h3>Section</h3><p class="hint">Only top-level folder pages (<code>/name/</code>) can join a section.</p>'; return; }
  el.innerHTML = `<h3>Section</h3>
    <div class="field"><label for="secSel">Section</label><select id="secSel" ${readOnly ? 'disabled' : ''}><option value="">— None (site root) —</option>${data.sections.map(s => `<option value="${s.id}" ${current?.id === s.id ? 'selected' : ''}>${esc(s.name)} (${esc(s.url)})</option>`).join('')}</select>
    <small class="hint">Changing it moves the page to a new URL (preview first).</small></div>
    <label class="check"><input type="checkbox" id="secCrumbs" checked ${readOnly ? 'disabled' : ''}> Add breadcrumb schema</label>
    <button class="button secondary small" id="secMove" disabled>Move page…</button>`;
  const sel = el.querySelector('#secSel');
  const btn = el.querySelector('#secMove');
  sel.onchange = () => { btn.disabled = String(current?.id || '') === sel.value; };
  btn.onclick = async () => {
    if (!canMove()) return;
    const moved = await previewAndMove({ moves: [{ page_id: page.id, section_id: sel.value ? Number(sel.value) : null }], breadcrumbs: el.querySelector('#secCrumbs').checked }, { title: 'Move this page' });
    if (moved) onMoved();
  };
}
