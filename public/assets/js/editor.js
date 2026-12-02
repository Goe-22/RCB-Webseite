/* Seiten-Editor der RC Bande Zwickau: Texte und Bilder direkt auf der Seite bearbeiten. */
(() => {
  const csrf = document.querySelector('meta[name="rcb-csrf"]')?.content || '';
  const MODE = document.currentScript?.dataset.mode || (new URLSearchParams(location.search).has('vorschau') ? 'preview' : 'edit');
  const MODE_PARAM = MODE === 'edit' ? 'bearbeiten=1' : 'vorschau=1';
  let pending = 0;
  const adminUrl = '/admin/index.php';
  const dirty = new Map();
  let PAGES = [];
  try { PAGES = JSON.parse(document.getElementById('rcb-pages')?.textContent || '[]'); } catch (e) { PAGES = []; }

  const el = (tag, attrs = {}, children = []) => {
    const node = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    });
    children.forEach((c) => node.append(c));
    return node;
  };

  /* ---------- Werkzeugleiste oben ---------- */
  const status = el('span', { class: 'rcb-ed-status', text: MODE === 'edit' ? 'Klicke auf markierte Texte oder Bilder, um sie zu ändern.' : 'So sieht die Seite nach dem Veröffentlichen aus.' });
  const draftInfo = el('span', { class: 'rcb-ed-draft', hidden: 'hidden' });
  const saveBtn = el('button', { type: 'button', class: 'rcb-ed-btn rcb-ed-primary', text: 'Jetzt speichern', disabled: 'disabled', title: 'Änderungen werden automatisch als Entwurf gespeichert. Hiermit sofort speichern (Strg+S) – noch nicht online.', onclick: () => save() });
  const publishBtn = el('button', { type: 'button', class: 'rcb-ed-btn rcb-ed-publish', text: '⬆ Veröffentlichen', title: 'Alle Entwurfsänderungen online stellen', onclick: publish });
  const discardBtn = el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Entwurf verwerfen', title: 'Alle gespeicherten, noch nicht veröffentlichten Änderungen löschen', onclick: discardDraft });
  const SCOPE = document.currentScript?.dataset.scope || 'all';
  const hereParams = new URLSearchParams(location.search);
  const hereKey = location.pathname === '/seite.php' ? 'slug' : (location.pathname === '/reglement.php' ? 'klasse' : '');
  const here = location.pathname === '/index.php' ? '/' : location.pathname + (hereKey && hereParams.get(hereKey) ? '?' + hereKey + '=' + encodeURIComponent(hereParams.get(hereKey)) : (location.pathname === '/seite.php' ? '?slug=' : ''));
  const pageSelect = el('select', { class: 'rcb-ed-select', 'aria-label': 'Seite wechseln', onchange: (e) => go(e.target.value) },
    PAGES.map(([url, label]) => { const o = el('option', { value: url, text: label }); if (url === here) o.selected = true; return o; }));
  const plainUrl = location.pathname + location.search.replace(/[?&](bearbeiten|vorschau)=1/g, '').replace(/^&/, '?');
  const withParam = (param) => location.pathname + (plainUrl.includes('?') ? plainUrl.slice(plainUrl.indexOf('?')) + '&' : '?') + param;
  const controls = MODE === 'edit'
    ? [el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Rückgängig', title: 'Ungespeicherte Änderungen auf dieser Seite verwerfen', onclick: () => { if (!dirty.size || confirm('Ungespeicherte Änderungen auf dieser Seite verwerfen?')) { dirty.clear(); location.reload(); } } }),
       saveBtn,
       el('a', { class: 'rcb-ed-btn', href: withParam('vorschau=1'), text: 'Vorschau', title: 'Speichert ungespeicherte Änderungen als Entwurf und zeigt die Seite ohne Bearbeitungsrahmen', onclick: openPreview }),
       publishBtn, discardBtn]
    : [el('a', { class: 'rcb-ed-btn rcb-ed-primary', href: withParam('bearbeiten=1'), text: '← Zurück zum Bearbeiten', title: 'Vorschau schließen und weiter bearbeiten (Esc)' })];
  const bar = MODE === 'edit'
    ? el('div', { class: 'rcb-ed-bar', role: 'toolbar', 'aria-label': 'Seiten-Editor' }, [
        el('strong', { text: '✎ Bearbeiten' }), pageSelect, status, draftInfo,
        el('span', { class: 'rcb-ed-spacer' }),
        ...controls,
        el('a', { class: 'rcb-ed-btn', href: adminUrl + (location.pathname === '/reglement.php' ? '?page=reglement' : '?page=pages'), text: 'Zum Admin' }),
      ])
    : el('div', { class: 'rcb-ed-bar rcb-ed-preview', role: 'toolbar', 'aria-label': 'Entwurfsvorschau' }, [
        el('strong', { text: '👁 Entwurfsvorschau' }), status,
        el('span', { class: 'rcb-ed-spacer' }),
        ...controls,
      ]);
  document.body.prepend(bar);
  document.body.classList.add('rcb-editing');
  const syncBar = () => {
    const h = bar.offsetHeight;
    document.body.style.paddingTop = h + 'px';
    const header = document.querySelector('.site-header');
    if (header) header.style.top = h + 'px';
  };
  syncBar();
  window.addEventListener('resize', syncBar);
  new ResizeObserver(syncBar).observe(bar);

  function showPending(n) {
    pending = n;
    draftInfo.hidden = n === 0;
    draftInfo.textContent = n === 1 ? '1 Änderung im Entwurf, noch nicht online' : n + ' Änderungen im Entwurf, noch nicht online';
    publishBtn.disabled = n === 0 && dirty.size === 0;
    discardBtn.disabled = n === 0;
  }
  async function refreshPending() {
    try { const r = await fetch(adminUrl + '?page=draftstatus', { credentials: 'same-origin' }); const d = await r.json(); if (d.ok) showPending(d.count); } catch (e) { /* Anzeige ist optional */ }
  }
  refreshPending();

  async function post(action, extra = {}) {
    const fd = new FormData();
    fd.append('action', action); fd.append('csrf_token', csrf);
    Object.entries(extra).forEach(([k, v]) => fd.append(k, v));
    const res = await fetch(adminUrl, { method: 'POST', body: fd, headers: { 'X-Requested-With': 'rcb-editor' }, credentials: 'same-origin' });
    const data = await res.json().catch(() => ({ ok: false, error: res.status === 419 ? 'Sitzung abgelaufen. Bitte im Admin neu anmelden.' : 'Unerwartete Antwort vom Server.' }));
    if (!data.ok) throw new Error(data.error || 'Aktion fehlgeschlagen.');
    return data;
  }
  // Vorschau: ungespeicherte Änderungen zuerst als Entwurf sichern, dann die Vorschau (neu) laden.
  async function openPreview(event) {
    event.preventDefault();
    if (dirty.size && !(await save())) return;
    dirty.clear();
    location.href = withParam('vorschau=1');
  }

  // In der Vorschau ist die Seite nur zum Ansehen: Links, Knöpfe und Formulare sind gesperrt.
  if (MODE === 'preview') {
    document.body.classList.add('rcb-previewing');
    let hintTimer;
    const block = (e) => {
      if (bar.contains(e.target)) return;
      const link = e.target.closest('a[href]');
      if (link && link.getAttribute('href').startsWith('#') && e.type === 'click') return; // Sprung innerhalb der Seite erlaubt
      if (e.type === 'click' && !e.target.closest('a, button, input, select, textarea, label, summary, [role="button"], [onclick]')) return;
      e.preventDefault(); e.stopPropagation();
      setStatus('Nur Vorschau – hier lässt sich nichts anklicken. Mit „Zurück zum Bearbeiten“ geht es weiter.', 'error');
      clearTimeout(hintTimer); hintTimer = setTimeout(() => setStatus('So sieht die Seite nach dem Veröffentlichen aus.'), 3500);
    };
    ['click', 'auxclick', 'submit'].forEach((t) => document.addEventListener(t, block, true));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { location.href = withParam('bearbeiten=1'); return; }
      if (!bar.contains(e.target) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) e.preventDefault();
    }, true);
    document.querySelectorAll('input, select, textarea, button').forEach((f) => { if (!bar.contains(f)) f.tabIndex = -1; });
  }

  async function publish() {
    if (dirty.size && !(await save())) return;
    if (!pending) { setStatus('Es gibt keine Änderungen zum Veröffentlichen.'); return; }
    if (!confirm(pending + (pending === 1 ? ' Änderung' : ' Änderungen') + ' jetzt veröffentlichen? Danach sind sie für alle Besucher sichtbar.')) return;
    publishBtn.disabled = true; setStatus('Wird veröffentlicht …');
    try { const d = await post('publish_drafts'); showPending(0); setStatus('Veröffentlicht ✓ – ' + d.published + (d.published === 1 ? ' Änderung ist' : ' Änderungen sind') + ' jetzt online.', 'ok'); }
    catch (err) { publishBtn.disabled = false; setStatus(err.message, 'error'); }
  }
  async function discardDraft() {
    if (!pending) return;
    if (!confirm('Alle ' + pending + ' gespeicherten, noch nicht veröffentlichten Änderungen verwerfen? ' + (SCOPE === 'reglement' ? 'Das betrifft das ganze Reglement.' : 'Das betrifft alle Seiten.'))) return;
    try { await post('discard_drafts'); dirty.clear(); location.reload(); } catch (err) { setStatus(err.message, 'error'); }
  }

  async function go(url) {
    // Offene Änderungen vor dem Seitenwechsel automatisch als Entwurf sichern.
    if (dirty.size && !(await save()) && !confirm('Die letzten Änderungen konnten nicht gespeichert werden. Trotzdem die Seite wechseln?')) { pageSelect.value = here; return; }
    dirty.clear();
    location.href = url + (url.includes('?') ? '&' : '?') + MODE_PARAM;
  }

  function setStatus(text, kind = '') { status.textContent = text; status.dataset.kind = kind; }
  function markDirty(key, type, value) {
    dirty.set(key, { type, value });
    saveBtn.disabled = false;
    publishBtn.disabled = false;
    setStatus('Änderung wird gleich automatisch gespeichert …', 'dirty');
    if (typeof scheduleAutoSave === 'function') scheduleAutoSave();
  }

  if (MODE === 'edit') {
  /* ---------- Texte ---------- */
  const supportsPlain = (() => { const d = document.createElement('div'); d.contentEditable = 'plaintext-only'; return d.contentEditable === 'plaintext-only'; })();
  document.querySelectorAll('[data-rcb-type="text"]').forEach((node) => {
    node.contentEditable = supportsPlain ? 'plaintext-only' : 'true';
    node.spellcheck = true;
    node.title = 'Text bearbeiten';
    node.addEventListener('input', () => markDirty(node.dataset.rcbKey, 'text', node.innerText.replace(/\n$/, '')));
    node.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
    node.addEventListener('keydown', (e) => { if (e.key === 'Enter' && node.closest('h1,h2,h3,.rcb-btn,.rcb-pill')) e.preventDefault(); });
  });

  /* ---------- Formatierte Texte ---------- */
  // Feste Vereinsfarben für Text (die Webseite zeigt sie in den Farben aus Admin → Design).
  const TEXT_COLORS = [['#1d2733', 'Standard'], ['#c9272c', 'Rot'], ['#062b55', 'Blau'], ['#17703a', 'Grün'], ['#657383', 'Grau']];
  // Schriftgrößen in Punkt wie in Word (12 pt = normale Textgröße der Webseite).
  const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36];
  const SIZE_OF = { 'rcb-fs-s': '2', 'rcb-fs-l': '4', 'rcb-fs-xl': '5' };
  const COLOR_OF = { 'rcb-c-red': '#c9272c', 'rcb-c-blue': '#062b55', 'rcb-c-green': '#17703a', 'rcb-c-gray': '#657383' };
  function fontCmd(cmd, value) { document.execCommand('styleWithCSS', false, false); document.execCommand(cmd, false, value); }
  // Schriftarten zur Auswahl (CSS-Klasse => Anzeige). Nur Schriften, die auf allen Geräten vorhanden sind.
  const FONT_FAMILIES = [['arial', 'Arial'], ['verdana', 'Verdana'], ['trebuchet', 'Trebuchet MS'], ['georgia', 'Georgia'], ['times', 'Times New Roman'], ['courier', 'Courier New']];
  const HIGHLIGHTS = [['yellow', '#fff176', 'Gelb'], ['green', '#b9f6ca', 'Grün'], ['blue', '#b3e5fc', 'Blau']];
  // Gestaltungs-<span> (Größe, Schriftart, Textmarker) erkennen.
  const STYLE_SPAN = /^rcb-(fs-\d+|ff-[a-z]+|hl-[a-z]+)$/;
  /**
   * Markierten Text mit einer Gestaltungsklasse versehen, z. B. prefix 'rcb-fs-' und value 14.
   * Mit leerem value wird die jeweilige Angabe im markierten Bereich entfernt.
   */
  function applyStyle(root, prefix, value) {
    if (!root) return;
    fontCmd('fontSize', '7');
    root.querySelectorAll('font[size="7"]').forEach((font) => {
      // Ältere Angaben derselben Art im markierten Bereich entfernen, damit die neue gilt.
      font.querySelectorAll('span[class^="' + prefix + '"]' + (prefix === 'rcb-fs-' ? ', font[size]' : '')).forEach((inner) => {
        if (inner.tagName === 'FONT') { inner.removeAttribute('size'); if (!inner.attributes.length) inner.replaceWith(...inner.childNodes); }
        else inner.replaceWith(...inner.childNodes);
      });
      const span = document.createElement('span');
      if (value) span.className = prefix + value;
      while (font.firstChild) span.append(font.firstChild);
      font.replaceWith(span);
      // Liegt die Markierung genau in einer alten Angabe derselben Art (auch mit anderer Formatierung dazwischen),
      // wird die alte entfernt statt verschachtelt.
      const meaningful = (n) => [...n.childNodes].filter((c) => !(c.nodeType === 3 && !c.textContent.trim()));
      let child = span;
      while (child.parentElement && child.parentElement !== root && meaningful(child.parentElement).length === 1) {
        const parent = child.parentElement;
        if (parent.tagName === 'SPAN' && parent.className.startsWith(prefix)) { parent.replaceWith(...parent.childNodes); continue; }
        if (!['SPAN', 'FONT', 'U', 'S', 'STRONG', 'B', 'EM', 'I', 'SUB', 'SUP', 'A'].includes(parent.tagName)) break;
        child = parent;
      }
      if (!value) span.replaceWith(...span.childNodes);
    });
  }
  function applySize(root, pt) { applyStyle(root, 'rcb-fs-', pt ? String(pt) : ''); }
  // Alle Größen, Schriftarten und Textmarker im markierten Bereich entfernen.
  function clearStyleSpans(root) {
    const sel = getSelection();
    if (!root || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const { startContainer: sc, startOffset: so, endContainer: ec, endOffset: eo } = range;
    const spans = [...root.querySelectorAll('span[class]')].filter((span) => [...span.classList].some((c) => STYLE_SPAN.test(c)) && range.intersectsNode(span));
    spans.forEach((span) => span.replaceWith(...span.childNodes));
    // Markierung wiederherstellen (Textknoten bleiben beim Auspacken erhalten).
    if (sc.nodeType === 3 && ec.nodeType === 3 && root.contains(sc) && root.contains(ec)) {
      const r = document.createRange(); r.setStart(sc, so); r.setEnd(ec, eo); sel.removeAllRanges(); sel.addRange(r);
    }
  }
  // Zeilenabstand wie in Word (Faktor => CSS-Klasse am Absatz).
  const LINE_HEIGHTS = [['10', '1,0'], ['115', '1,15'], ['15', '1,5'], ['20', '2,0'], ['25', '2,5']];
  const BLOCKS = 'p,h2,h3,h4,li,blockquote';
  // Absätze, die von der Markierung berührt werden.
  function selectedBlocks(root) {
    const sel = getSelection();
    if (!root || !sel.rangeCount) return [];
    const range = sel.getRangeAt(0);
    const list = [...root.querySelectorAll(BLOCKS)].filter((b) => range.intersectsNode(b) && !b.querySelector(BLOCKS));
    if (!list.length) {
      let n = range.startContainer; if (n.nodeType === 3) n = n.parentElement;
      const b = n && n.closest(BLOCKS); if (b && root.contains(b)) list.push(b);
    }
    return list;
  }
  function applyLineHeight(root, key) {
    selectedBlocks(root).forEach((b) => {
      [...b.classList].filter((c) => c.startsWith('rcb-lh-')).forEach((c) => b.classList.remove(c));
      if (key) b.classList.add('rcb-lh-' + key);
      if (!b.className) b.removeAttribute('class');
    });
  }
  function currentLineHeight() {
    const node = caretElement();
    const b = node && node.closest(BLOCKS);
    const c = b && [...b.classList].find((x) => x.startsWith('rcb-lh-'));
    return c ? c.replace('rcb-lh-', '') : '';
  }
  // Element an der Schreibmarke (für die Anzeige in den Auswahlfeldern).
  function caretElement() {
    const sel = getSelection();
    if (!sel.rangeCount) return null;
    let node = sel.anchorNode;
    if (node && node.nodeType === 3) node = node.parentElement;
    return node && activeRich && activeRich.contains(node) ? node : null;
  }
  // Punktgröße an der aktuellen Schreibmarke ermitteln.
  function currentPt() {
    const node = caretElement();
    if (!node) return '';
    const px = parseFloat(getComputedStyle(node).fontSize);
    return px ? String(Math.round(px * 0.75)) : '';
  }
  // Gesetzte Schriftart an der Schreibmarke ermitteln ('' = Standardschrift der Webseite).
  function currentFamily() {
    const node = caretElement();
    const span = node && node.closest('span[class^="rcb-ff-"]');
    return span && activeRich.contains(span) ? span.className.replace('rcb-ff-', '') : '';
  }
  // Gespeicherte Gestaltungsklassen in die Form bringen, die der Browser-Editor versteht (<font>, text-align).
  function toEditable(root) {
    root.querySelectorAll('span[class*="rcb-"]').forEach((span) => {
      const keep = [...span.classList].filter((c) => STYLE_SPAN.test(c));
      if (keep.length) {
        // Größe, Schriftart und Textmarker bleiben als <span>, eine Farbe kommt als <font> hinein.
        const color = [...span.classList].map((c) => COLOR_OF[c]).find(Boolean);
        span.className = keep.join(' ');
        if (color) { const font = document.createElement('font'); font.setAttribute('color', color); while (span.firstChild) font.append(span.firstChild); span.append(font); }
        return;
      }
      const font = document.createElement('font');
      span.classList.forEach((c) => { if (SIZE_OF[c]) font.setAttribute('size', SIZE_OF[c]); if (COLOR_OF[c]) font.setAttribute('color', COLOR_OF[c]); });
      while (span.firstChild) font.append(span.firstChild);
      span.replaceWith(font);
    });
    root.querySelectorAll('[class*="rcb-al-"]').forEach((block) => {
      ['left', 'center', 'right'].forEach((a) => { if (block.classList.contains('rcb-al-' + a)) { block.style.textAlign = a; block.classList.remove('rcb-al-' + a); } });
      if (!block.className) block.removeAttribute('class');
    });
  }
  const fmt = el('div', { class: 'rcb-ed-format', hidden: 'hidden' });
  let activeRich = null;
  const fmtButtons = [
    ['¶', 'Absatz', () => document.execCommand('formatBlock', false, 'p')],
    ['Ü1', 'Überschrift', () => document.execCommand('formatBlock', false, 'h2')],
    ['Ü2', 'Zwischenüberschrift', () => document.execCommand('formatBlock', false, 'h3')],
    ['B', 'Fett', () => document.execCommand('bold')],
    ['I', 'Kursiv', () => document.execCommand('italic')],
    ['U', 'Unterstrichen', () => document.execCommand('underline')],
    ['S', 'Durchgestrichen', () => document.execCommand('strikeThrough')],
    ['x²', 'Hochgestellt', () => document.execCommand('superscript')],
    ['x₂', 'Tiefgestellt', () => document.execCommand('subscript')],
    ['•', 'Aufzählung', () => document.execCommand('insertUnorderedList')],
    ['1.', 'Nummerierte Liste', () => document.execCommand('insertOrderedList')],
    ['🔗', 'Link einfügen oder ändern', () => openLinkDialog(), true],
    ['🖼', 'Bild einfügen', () => { const saved = saveSelection(); openImagePicker((url) => { restoreSelection(saved); document.execCommand('insertImage', false, url); richChanged(activeRich); }); }],
    ['―', 'Trennlinie einfügen', () => document.execCommand('insertHorizontalRule')],
    ['⌫', 'Formatierung entfernen', () => { clearStyleSpans(activeRich); document.execCommand('removeFormat'); document.execCommand('unlink'); }],
    ['↶', 'Rückgängig (Strg+Z)', () => undoStep(), true],
    ['↷', 'Wiederholen (Strg+Y)', () => redoStep(), true],
    '|',
    ['⇤', 'Linksbündig', () => document.execCommand('justifyLeft')],
    ['⇔', 'Zentriert', () => document.execCommand('justifyCenter')],
    ['⇥', 'Rechtsbündig', () => document.execCommand('justifyRight')],
    '|',
    { familySelect: true },
    { sizeSelect: true },
    { lineSelect: true },
    '|',
    ...TEXT_COLORS.map(([hex, name]) => ({ swatch: hex, title: 'Textfarbe: ' + name, fn: () => fontCmd('foreColor', hex) })),
    '|',
    ...HIGHLIGHTS.map(([key, hex, name]) => ({ marker: hex, title: 'Textmarker: ' + name, fn: () => applyStyle(activeRich, 'rcb-hl-', key) })),
    { marker: 'none', title: 'Textmarker entfernen', fn: () => applyStyle(activeRich, 'rcb-hl-', '') },
  ];
  let sizeSel = null;
  let famSel = null;
  let lineSel = null;
  fmtButtons.forEach((b) => {
    if (b === '|') { fmt.append(el('span', { class: 'rcb-ed-sep', 'aria-hidden': 'true' })); return; }
    if (b.lineSelect) {
      lineSel = el('select', { class: 'rcb-ed-size rcb-ed-line', title: 'Zeilenabstand der markierten Absätze', 'aria-label': 'Zeilenabstand' });
      lineSel.append(el('option', { value: '', text: '↕ Standard' }));
      LINE_HEIGHTS.forEach(([key, name]) => lineSel.append(el('option', { value: key, text: '↕ ' + name })));
      let savedL = null;
      lineSel.addEventListener('mousedown', () => { savedL = saveSelection(); });
      lineSel.addEventListener('focus', () => { if (!savedL) savedL = saveSelection(); });
      lineSel.addEventListener('change', () => {
        if (!activeRich) return;
        activeRich.focus();
        restoreSelection(savedL);
        snapshot(activeRich);
        applyLineHeight(activeRich, lineSel.value);
        sealSnapshot(activeRich);
        richChanged(activeRich);
        savedL = null;
      });
      lineSel.addEventListener('blur', () => { savedL = null; });
      fmt.append(lineSel);
      return;
    }
    if (b.familySelect) {
      famSel = el('select', { class: 'rcb-ed-size rcb-ed-family', title: 'Schriftart', 'aria-label': 'Schriftart' });
      famSel.append(el('option', { value: '', text: 'Standardschrift' }));
      FONT_FAMILIES.forEach(([key, name]) => { const o = el('option', { value: key, text: name }); o.style.fontFamily = name; famSel.append(o); });
      let savedF = null;
      famSel.addEventListener('mousedown', () => { savedF = saveSelection(); });
      famSel.addEventListener('focus', () => { if (!savedF) savedF = saveSelection(); });
      famSel.addEventListener('change', () => {
        if (!activeRich) return;
        activeRich.focus();
        restoreSelection(savedF);
        snapshot(activeRich);
        applyStyle(activeRich, 'rcb-ff-', famSel.value);
        sealSnapshot(activeRich);
        richChanged(activeRich);
        savedF = null;
        famSel.value = currentFamily();
      });
      famSel.addEventListener('blur', () => { savedF = null; });
      fmt.append(famSel);
      return;
    }
    if (b.sizeSelect) {
      sizeSel = el('select', { class: 'rcb-ed-size', title: 'Schriftgröße in Punkt (12 = normale Textgröße)', 'aria-label': 'Schriftgröße' });
      sizeSel.append(el('option', { value: '', text: 'Größe' }));
      FONT_SIZES.forEach((pt) => sizeSel.append(el('option', { value: String(pt), text: pt + ' pt' })));
      sizeSel.append(el('option', { value: '0', text: 'Standard' }));
      let saved = null;
      sizeSel.addEventListener('mousedown', () => { saved = saveSelection(); });
      sizeSel.addEventListener('focus', () => { if (!saved) saved = saveSelection(); });
      sizeSel.addEventListener('change', () => {
        const v = sizeSel.value;
        if (v === '' || !activeRich) return;
        activeRich.focus();
        restoreSelection(saved);
        snapshot(activeRich);
        applySize(activeRich, Number(v));
        sealSnapshot(activeRich);
        richChanged(activeRich);
        saved = null;
        sizeSel.value = currentPt();
        if (!FONT_SIZES.includes(Number(sizeSel.value))) sizeSel.value = '';
      });
      sizeSel.addEventListener('blur', () => { saved = null; });
      fmt.append(sizeSel);
      return;
    }
    const [label, title, fn] = Array.isArray(b) ? b : ['', b.title, b.fn];
    const btn = el('button', {
      type: 'button', title, 'aria-label': title, text: label,
      onmousedown: (e) => e.preventDefault(),
      onclick: () => { if (activeRich) { activeRich.focus(); if (!b[3]) snapshot(activeRich); fn(); if (!b[3]) sealSnapshot(activeRich); richChanged(activeRich); } },
    });
    if (b.swatch) { btn.classList.add('rcb-ed-swatch'); btn.style.background = b.swatch; }
    if (b.marker) { btn.classList.add('rcb-ed-marker'); btn.textContent = 'ab'; if (b.marker === 'none') btn.classList.add('rcb-ed-marker-none'); else btn.style.background = b.marker; }
    if (Array.isArray(b) && ['B', 'I', 'U', 'S'].includes(label)) btn.classList.add('rcb-ed-' + label.toLowerCase());
    fmt.append(btn);
  });
  document.body.append(fmt);

  function richChanged(node) { if (node) markDirty(node.dataset.rcbKey, 'rich', node.innerHTML); }
  // Eigene Rückgängig-Schritte für Formatierungen aus der Leiste (der Browser kennt nur seine eigenen Befehle).
  const undoStack = [];
  const redoStack = [];
  function snapshot(node) { if (node) { undoStack.push({ node, before: node.innerHTML }); if (undoStack.length > 50) undoStack.shift(); redoStack.length = 0; } }
  function sealSnapshot(node) { const last = undoStack[undoStack.length - 1]; if (last && last.node === node) last.after = node.innerHTML; }
  function undoStep() {
    const last = undoStack[undoStack.length - 1];
    if (last && last.node === activeRich && activeRich.innerHTML === last.after) {
      undoStack.pop(); redoStack.push(last); activeRich.innerHTML = last.before; return;
    }
    document.execCommand('undo');
  }
  function redoStep() {
    const next = redoStack[redoStack.length - 1];
    if (next && next.node === activeRich && activeRich.innerHTML === next.before) {
      redoStack.pop(); undoStack.push(next); activeRich.innerHTML = next.after; return;
    }
    document.execCommand('redo');
  }
  function placeFormatBar(node) {
    const r = node.getBoundingClientRect();
    fmt.hidden = false;
    // Die Leiste schwebt über dem Text. Ist dessen Anfang aus dem Bild gescrollt, bleibt sie unter der oberen
    // Editor-Leiste stehen und wandert mit, bis das Textende erreicht ist.
    const minTop = bar.offsetHeight + 6;
    let top = Math.max(minTop, r.top - fmt.offsetHeight - 8);
    if (r.bottom < minTop + 24) top = r.bottom - fmt.offsetHeight - 24; // Text ist ganz vorbeigescrollt: Leiste geht mit.
    fmt.style.top = top + 'px';
    fmt.style.left = Math.max(8, Math.min(r.left, window.innerWidth - fmt.offsetWidth - 8)) + 'px';
  }
  document.querySelectorAll('[data-rcb-type="rich"]').forEach((node) => {
    node.contentEditable = 'true';
    node.title = 'Text bearbeiten';
    toEditable(node);
    if (!node.innerHTML.trim()) node.innerHTML = '<p><br></p>';
    node.addEventListener('focus', () => { activeRich = node; placeFormatBar(node); });
    node.addEventListener('input', () => { richChanged(node); placeFormatBar(node); });
    node.addEventListener('blur', () => setTimeout(() => { if (!fmt.contains(document.activeElement) && document.activeElement !== node) fmt.hidden = true; }, 150));
  });
  window.addEventListener('scroll', () => { if (activeRich && !fmt.hidden) placeFormatBar(activeRich); }, { passive: true });
  window.addEventListener('resize', () => { if (activeRich && !fmt.hidden) placeFormatBar(activeRich); });
  document.addEventListener('selectionchange', () => {
    if (!sizeSel || !activeRich || document.activeElement === sizeSel) return;
    const pt = currentPt();
    sizeSel.value = FONT_SIZES.includes(Number(pt)) ? pt : '';
    if (famSel && document.activeElement !== famSel) famSel.value = currentFamily();
    if (lineSel && document.activeElement !== lineSel) lineSel.value = currentLineHeight();
  });

  function saveSelection() { const s = getSelection(); return s.rangeCount ? s.getRangeAt(0).cloneRange() : null; }
  function restoreSelection(r) { if (!r) return; const s = getSelection(); s.removeAllRanges(); s.addRange(r); }

  /* ---------- Bilder ---------- */
  document.querySelectorAll('[data-rcb-type="image"]').forEach((node) => {
    const holder = node.tagName === 'IMG' ? node.parentElement : node;
    holder.classList.add('rcb-ed-imgholder');
    const inGallery = !!holder.closest('.rcb-gallery');
    const btn = el('button', { type: 'button', class: 'rcb-ed-imgbtn', text: '🖼 Bild ändern', onclick: (e) => {
      e.preventDefault(); e.stopPropagation();
      const current = node.dataset.rcbCurrent || (node.tagName === 'IMG' ? (node.dataset.rcbSrc || node.getAttribute('src')) : (((node.style.backgroundImage.match(/url\(["']?([^"')]+)["']?\)\s*$/) || [])[1] || '') + posHash(node.style.backgroundPosition)));
      openImagePicker((url) => {
        const [clean, pos] = splitPos(url);
        if (node.tagName === 'IMG') { node.src = clean; node.style.objectPosition = pos; }
        else { node.style.backgroundImage = node.style.backgroundImage.replace(/url\([^)]*\)\s*$/, 'url("' + clean.replace(/"/g, '%22') + '")') || 'linear-gradient(125deg,var(--rcb-ov1,rgba(4,29,58,.78)),var(--rcb-ov2,rgba(13,71,119,.55))),url("' + clean.replace(/"/g, '%22') + '")'; node.style.backgroundPosition = pos; }
        node.dataset.rcbCurrent = url;
        markDirty(node.dataset.rcbKey, 'image', url);
      }, () => { markDirty(node.dataset.rcbKey, 'image', ''); if (inGallery) holder.classList.add('rcb-ed-removed'); }, inGallery, current);
    } });
    if (node.tagName === 'IMG') node.insertAdjacentElement('afterend', btn); else holder.prepend(btn);
  });

  /* ---------- Videos (Clips) ---------- */
  document.querySelectorAll('[data-rcb-type="video"]').forEach((node) => {
    const holder = node.tagName === 'VIDEO' ? node.parentElement : node;
    holder.classList.add('rcb-ed-imgholder');
    const btn = el('button', { type: 'button', class: 'rcb-ed-imgbtn', text: node.tagName === 'VIDEO' ? '🎬 Video ändern' : '🎬 Video wählen', onclick: (e) => {
      e.preventDefault(); e.stopPropagation();
      openVideoPicker((url) => {
        holder.classList.remove('rcb-ed-removed', 'rcb-gallery-empty');
        let v = holder.querySelector('video');
        if (!v) { holder.textContent = ''; v = el('video', { class: 'rcb-gallery-vid', muted: 'muted', playsinline: 'playsinline', preload: 'metadata' }); holder.append(v, btn); }
        v.src = url + '#t=0.5';
        markDirty(node.dataset.rcbKey, 'video', url);
      }, () => { markDirty(node.dataset.rcbKey, 'video', ''); holder.classList.add('rcb-ed-removed'); });
    } });
    holder.append(btn);
  });

  function openVideoPicker(onPick, onRemove) {
    const MAX = 50 * 1024 * 1024;
    modal.innerHTML = '';
    const close = () => { modal.hidden = true; };
    const grid = el('div', { class: 'rcb-ed-grid', text: 'Videos werden geladen …' });
    const file = el('input', { type: 'file', accept: 'video/mp4,video/webm,video/quicktime' });
    const info = el('p', { class: 'rcb-ed-hint', text: 'MP4, WebM oder MOV, höchstens 50 MB – ideal sind 10 bis 40 Sekunden, quer gefilmt. iPhone: Einstellungen › Kamera › Formate › „Maximale Kompatibilität“, sonst laufen Videos nicht in jedem Browser.' });
    const bar = el('progress', { max: '100', value: '0', hidden: 'hidden', style: 'width:100%' });
    file.addEventListener('change', () => {
      const f = file.files[0];
      if (!f) return;
      if (f.size > MAX) { info.textContent = 'Das Video ist ' + Math.round(f.size / 1048576) + ' MB groß – erlaubt sind höchstens 50 MB. Bitte kürzen oder in geringerer Auflösung (z. B. 1080p) exportieren.'; file.value = ''; return; }
      const fd = new FormData();
      fd.append('action', 'upload_block_video'); fd.append('csrf_token', csrf); fd.append('media_file', f);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', adminUrl + '?editor=upload_block_video');
      xhr.setRequestHeader('X-Requested-With', 'rcb-editor');
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) { bar.value = Math.round(e.loaded / e.total * 100); info.textContent = 'Wird hochgeladen … ' + bar.value + ' %'; } };
      xhr.onload = () => {
        let data; try { data = JSON.parse(xhr.responseText); } catch (_) { data = { ok: false, error: xhr.status === 413 ? 'Das Video ist zu groß für den Server.' : 'Unerwartete Antwort vom Server.' }; }
        bar.hidden = true;
        if (data.ok) { onPick(data.url); close(); } else { info.textContent = data.error || 'Upload fehlgeschlagen.'; }
      };
      xhr.onerror = () => { bar.hidden = true; info.textContent = 'Upload abgebrochen – bitte Verbindung prüfen und erneut versuchen.'; };
      bar.hidden = false; info.textContent = 'Wird hochgeladen …';
      xhr.send(fd);
    });
    const box = el('div', { class: 'rcb-ed-modal-box' }, [
      el('div', { class: 'rcb-ed-modal-head' }, [el('h2', { text: 'Video auswählen' }), el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Schließen', onclick: close })]),
      el('h3', { text: 'Neues Video hochladen' }), file, bar, info,
      el('h3', { text: 'Oder vorhandenes Video wählen' }), grid,
      el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Video aus der Galerie entfernen', onclick: () => { onRemove(); close(); setStatus('Das Video wird nach dem Speichern entfernt.', 'dirty'); } }),
    ]);
    modal.append(box);
    modal.hidden = false;
    modal.onclick = (e) => { if (e.target === modal) close(); };
    fetch(adminUrl + '?page=mediajson&type=video', { credentials: 'same-origin' }).then((r) => r.json()).then((items) => {
      grid.textContent = '';
      if (!items.length) grid.textContent = 'Noch keine Videos vorhanden.';
      items.forEach((it) => grid.append(el('button', { type: 'button', title: it.title || it.url, onclick: () => { onPick(it.url); close(); } }, [el('video', { src: it.url + '#t=0.5', muted: 'muted', preload: 'metadata', playsinline: 'playsinline' })])));
    }).catch(() => { grid.textContent = 'Videos konnten nicht geladen werden.'; });
  }

  const modal = el('div', { class: 'rcb-ed-modal', hidden: 'hidden', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Bild auswählen' });
  document.body.append(modal);
  // Link-Dialog: Ziel wählen (Seite der Homepage, Internetseite, Bild, Dokument, E-Mail).
  let LINK_TARGETS = {};
  try { LINK_TARGETS = JSON.parse(document.getElementById('rcb-link-targets')?.textContent || '{}'); } catch (e) { LINK_TARGETS = {}; }
  function openLinkDialog() {
    const root = activeRich;
    if (!root) return;
    const saved = saveSelection();
    const selText = saved ? saved.toString().trim() : '';
    let node = saved ? saved.commonAncestorContainer : null;
    if (node && node.nodeType === 3) node = node.parentElement;
    const existing = node && node.closest('a') && root.contains(node.closest('a')) ? node.closest('a') : null;
    const oldHref = existing ? existing.getAttribute('href') || '' : '';
    const close = () => { modal.hidden = true; };
    let chosen = { url: '', label: '' };
    const preview = el('p', { class: 'rcb-ed-hint', text: 'Noch kein Ziel gewählt.' });
    const choose = (url, label) => { chosen = { url, label }; preview.textContent = 'Ziel: ' + label + (label !== url ? '  (' + url + ')' : ''); okBtn.disabled = !url; };
    const textInput = el('input', { type: 'text', class: 'rcb-ed-input', placeholder: 'Angezeigter Text (leer = Name des Ziels)', value: existing ? existing.textContent : selText });
    // Bereiche
    const panes = {};
    // 1) Seite der Homepage
    const siteSel = el('select', { class: 'rcb-ed-input' });
    siteSel.append(el('option', { value: '', text: '– Seite auswählen –' }));
    Object.entries(LINK_TARGETS).forEach(([group, items]) => {
      if (!items || !items.length || group === 'Dokumente') return;
      const og = el('optgroup', { label: group });
      items.forEach(([url, name]) => og.append(el('option', { value: url, text: (group === 'Reglement' ? 'Reglement – ' : '') + name })));
      siteSel.append(og);
    });
    siteSel.addEventListener('change', () => choose(siteSel.value, siteSel.selectedOptions[0]?.text.replace(/^Reglement – /, '') || ''));
    panes.site = el('div', {}, [el('p', { class: 'rcb-ed-hint', text: 'Verlinkt auf eine Seite dieser Webseite, z. B. Termine oder eine Reglement-Klasse.' }), siteSel]);
    // 2) Internetseite
    const webInput = el('input', { type: 'url', class: 'rcb-ed-input', placeholder: 'z. B. www.myrcm.ch oder https://…' });
    webInput.addEventListener('input', () => {
      let v = webInput.value.trim();
      if (v && !/^https?:\/\//i.test(v)) v = 'https://' + v;
      choose(/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(v) ? v : '', v.replace(/^https?:\/\//i, ''));
    });
    panes.web = el('div', {}, [el('p', { class: 'rcb-ed-hint', text: 'Adresse einer anderen Internetseite. Sie öffnet sich für Besucher in einem neuen Fenster.' }), webInput]);
    // 3) Bild
    const grid = el('div', { class: 'rcb-ed-grid', text: 'Bilder werden geladen …' });
    panes.image = el('div', {}, [el('p', { class: 'rcb-ed-hint', text: 'Ein Klick auf den Link zeigt das Bild groß an. Neue Bilder lädst du unter „Bilder & Videos“ im Admin oder über 🖼 hoch.' }), grid]);
    let imagesLoaded = false;
    const loadImages = () => {
      if (imagesLoaded) return; imagesLoaded = true;
      fetch(adminUrl + '?page=mediajson', { credentials: 'same-origin' }).then((r) => r.json()).then((items) => {
        grid.textContent = '';
        if (!items.length) grid.textContent = 'Noch keine Bilder vorhanden.';
        items.forEach((it) => {
          const btn = el('button', { type: 'button', title: it.title || it.url }, [el('img', { src: it.url, alt: it.title || '' })]);
          btn.addEventListener('click', () => { grid.querySelectorAll('.rcb-ed-picked').forEach((x) => x.classList.remove('rcb-ed-picked')); btn.classList.add('rcb-ed-picked'); choose(it.url, 'Bild „' + (it.title || it.url.split('/').pop()) + '“'); });
          grid.append(el('div', { class: 'rcb-ed-pick' }, [btn]));
        });
      }).catch(() => { grid.textContent = 'Bilder konnten nicht geladen werden.'; });
    };
    // 4) Dokument
    const docSel = el('select', { class: 'rcb-ed-input' });
    docSel.append(el('option', { value: '', text: (LINK_TARGETS.Dokumente || []).length ? '– Dokument auswählen –' : 'Noch keine Dokumente unter „Dateien“ im Admin' }));
    (LINK_TARGETS.Dokumente || []).forEach(([url, name]) => docSel.append(el('option', { value: url, text: name })));
    docSel.addEventListener('change', () => choose(docSel.value, docSel.selectedOptions[0]?.text || ''));
    panes.doc = el('div', {}, [el('p', { class: 'rcb-ed-hint', text: 'PDFs und andere Dateien aus „Dateien“ im Admin, z. B. Aufnahmeantrag oder Satzung.' }), docSel]);
    // 5) E-Mail
    const mailInput = el('input', { type: 'email', class: 'rcb-ed-input', placeholder: 'name@beispiel.de' });
    mailInput.addEventListener('input', () => { const v = mailInput.value.trim(); choose(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? 'mailto:' + v : '', v); });
    panes.mail = el('div', {}, [el('p', { class: 'rcb-ed-hint', text: 'Ein Klick öffnet das E-Mail-Programm des Besuchers.' }), mailInput]);

    const tabs = [['site', '🏠 Seite der Homepage'], ['web', '🌐 Internetseite'], ['image', '🖼 Bild'], ['doc', '📎 Dokument'], ['mail', '✉ E-Mail']];
    const tabBar = el('div', { class: 'rcb-ed-tabs', role: 'tablist' });
    const paneBox = el('div', { class: 'rcb-ed-pane' });
    const show = (key) => {
      tabBar.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.key === key));
      paneBox.innerHTML = ''; paneBox.append(panes[key]);
      choose('', ''); preview.textContent = 'Noch kein Ziel gewählt.';
      if (key === 'image') loadImages();
      const f = panes[key].querySelector('input,select'); if (f) setTimeout(() => f.focus(), 30);
    };
    tabs.forEach(([key, label]) => { const b = el('button', { type: 'button', role: 'tab', text: label }); b.dataset.key = key; b.addEventListener('click', () => show(key)); tabBar.append(b); });
    const okBtn = el('button', { type: 'button', class: 'rcb-ed-btn rcb-ed-primary', text: 'Link übernehmen' });
    okBtn.disabled = true;
    okBtn.addEventListener('click', () => {
      if (!chosen.url) return;
      root.focus(); restoreSelection(saved); snapshot(root);
      const text = textInput.value.trim() || chosen.label || chosen.url;
      if (existing) {
        existing.setAttribute('href', chosen.url);
        if (text !== existing.textContent) existing.textContent = text;
      } else if (selText && text === selText) {
        document.execCommand('createLink', false, chosen.url);
      } else {
        const a = document.createElement('a'); a.href = chosen.url; a.textContent = text;
        document.execCommand('insertHTML', false, a.outerHTML);
      }
      sealSnapshot(root); richChanged(root); close();
    });
    const actions = el('div', { class: 'rcb-crop-tools' }, [okBtn]);
    if (existing) actions.append(el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Link entfernen', onclick: () => { root.focus(); snapshot(root); existing.replaceWith(...existing.childNodes); sealSnapshot(root); richChanged(root); close(); } }));
    actions.append(el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Abbrechen', onclick: close }));
    modal.innerHTML = '';
    modal.append(el('div', { class: 'rcb-ed-modal-box' }, [
      el('div', { class: 'rcb-ed-modal-head' }, [el('h2', { text: existing ? 'Link ändern' : 'Link einfügen' }), el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Schließen', onclick: close })]),
      el('h3', { text: 'Was soll verlinkt werden?' }), tabBar, paneBox,
      el('h3', { text: 'Angezeigter Text' }), textInput, preview, actions,
    ]));
    modal.hidden = false;
    modal.onclick = (e) => { if (e.target === modal) close(); };
    // Vorhandenen Link vorbelegen
    let start = 'site';
    if (oldHref.startsWith('mailto:')) { start = 'mail'; } else if (/^https?:/i.test(oldHref)) { start = 'web'; } else if (oldHref.startsWith('/uploads/')) { start = (LINK_TARGETS.Dokumente || []).some(([u]) => u === oldHref) ? 'doc' : 'image'; }
    show(start);
    if (oldHref) {
      if (start === 'site') { siteSel.value = oldHref; if (siteSel.value === oldHref) siteSel.dispatchEvent(new Event('change')); }
      if (start === 'web') { webInput.value = oldHref; webInput.dispatchEvent(new Event('input')); }
      if (start === 'doc') { docSel.value = oldHref; docSel.dispatchEvent(new Event('change')); }
      if (start === 'mail') { mailInput.value = oldHref.replace(/^mailto:/, ''); mailInput.dispatchEvent(new Event('input')); }
      if (start === 'image') choose(oldHref, 'bisheriges Bild');
    }
  }
  function openImagePicker(onPick, onReset, isGallery, currentUrl) {
    modal.innerHTML = '';
    const grid = el('div', { class: 'rcb-ed-grid', text: 'Bilder werden geladen …' });
    const file = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
    const info = el('p', { class: 'rcb-ed-hint', text: 'JPG, PNG oder WebP, höchstens 8 MB. Das Bild wird auch unter „Bilder“ im Admin gespeichert.' });
    const close = () => { modal.hidden = true; };
    file.addEventListener('change', () => {
      const f = file.files[0];
      if (!f) return;
      if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { info.textContent = 'Dieses Format geht leider nicht. Bitte JPG, PNG oder WebP wählen (iPhone: Einstellungen › Kamera › Formate › „Maximale Kompatibilität“).'; file.value = ''; return; }
      openImageEditor(URL.createObjectURL(f), f, onPick, f.name);
    });
    const box = el('div', { class: 'rcb-ed-modal-box' }, [
      el('div', { class: 'rcb-ed-modal-head' }, [el('h2', { text: 'Bild auswählen' }), el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Schließen', onclick: close })]),
      el('h3', { text: 'Neues Bild hochladen' }), file, info,
      ...(currentUrl ? [el('h3', { text: 'Aktuelles Bild' }), el('div', { class: 'rcb-crop-tools' }, [
        el('button', { type: 'button', class: 'rcb-ed-btn rcb-ed-primary', text: '✂ Bearbeiten (zuschneiden, drehen, aufhellen)', onclick: () => openImageEditor(splitPos(currentUrl)[0], null, onPick, (splitPos(currentUrl)[0].split('/').pop() || 'bild')) }),
        el('button', { type: 'button', class: 'rcb-ed-btn rcb-ed-primary', text: '◎ Sichtbaren Ausschnitt festlegen', onclick: () => openFocusPicker(currentUrl, onPick) }),
      ])] : []),
      el('h3', { text: 'Oder vorhandenes Bild wählen' }), grid,
    ]);
    if (onReset) box.append(el('button', { type: 'button', class: 'rcb-ed-btn', text: isGallery ? 'Bild aus der Galerie entfernen' : 'Ursprüngliches Bild wiederherstellen', onclick: () => { onReset(); close(); setStatus(isGallery ? 'Das Bild wird nach dem Speichern aus der Galerie entfernt.' : 'Ursprüngliches Bild wird nach dem Speichern wieder angezeigt.', 'dirty'); } }));
    modal.append(box);
    modal.hidden = false;
    modal.onclick = (e) => { if (e.target === modal) close(); };
    fetch(adminUrl + '?page=mediajson', { credentials: 'same-origin' }).then((r) => r.json()).then((items) => {
      grid.textContent = '';
      if (!items.length) grid.textContent = 'Noch keine Bilder vorhanden.';
      items.forEach((it) => grid.append(el('div', { class: 'rcb-ed-pick' }, [
        el('button', { type: 'button', title: (it.title || it.url) + ' – übernehmen', onclick: () => { onPick(it.url); close(); } }, [el('img', { src: it.url, alt: it.title || '' })]),
        el('button', { type: 'button', class: 'rcb-ed-pick-edit', title: 'Zuschneiden und übernehmen', 'aria-label': 'Zuschneiden und übernehmen', text: '✂', onclick: () => openImageEditor(it.url, null, onPick, it.title || 'bild') }),
      ])));
    }).catch(() => { grid.textContent = 'Bilder konnten nicht geladen werden.'; });
  }

  /* ---------- Bildmittelpunkt: welcher Teil bei beschnittenen Ansichten sichtbar bleibt ---------- */
  // Wird als „#p=x,y“ (Prozent) an die Bildadresse gehängt; das Bild selbst bleibt unverändert.
  function splitPos(url) {
    const m = String(url || '').match(/^(.*)#p=(\d{1,3}),(\d{1,3})$/);
    return m ? [m[1], m[2] + '% ' + m[3] + '%', +m[2], +m[3]] : [String(url || ''), 'center', 50, 50];
  }
  function posHash(cssPos) {
    const m = String(cssPos || '').match(/^(\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)%$/);
    return m && !(m[1] === '50' && m[2] === '50') ? '#p=' + Math.round(m[1]) + ',' + Math.round(m[2]) : '';
  }
  function openFocusPicker(url, onPick) {
    modal.innerHTML = '';
    const close = () => { modal.hidden = true; };
    let [clean, , px, py] = splitPos(url);
    const dot = el('span', { class: 'rcb-focus-dot' });
    const full = el('img', { src: clean, alt: '', draggable: 'false' });
    const pick = el('div', { class: 'rcb-focus-pick' }, [full, dot]);
    const previews = [['Titelbild (breit)', '21 / 7'], ['Kachel', '4 / 3'], ['Handy (hoch)', '3 / 4']].map(([label, ar]) =>
      el('figure', { class: 'rcb-focus-prev' }, [el('div', { style: 'aspect-ratio:' + ar + ';background-image:url("' + clean.replace(/"/g, '%22') + '")' }), el('figcaption', { text: label })]));
    const update = () => {
      dot.style.left = px + '%'; dot.style.top = py + '%';
      previews.forEach((f) => { f.firstChild.style.backgroundPosition = px + '% ' + py + '%'; });
    };
    const setFrom = (e) => { const r = full.getBoundingClientRect(); px = Math.round(Math.min(100, Math.max(0, (e.clientX - r.left) / r.width * 100))); py = Math.round(Math.min(100, Math.max(0, (e.clientY - r.top) / r.height * 100))); update(); };
    pick.addEventListener('pointerdown', (e) => { e.preventDefault(); pick.setPointerCapture(e.pointerId); setFrom(e); const mv = (ev) => setFrom(ev); pick.addEventListener('pointermove', mv); pick.addEventListener('pointerup', () => pick.removeEventListener('pointermove', mv), { once: true }); });
    modal.append(el('div', { class: 'rcb-ed-modal-box rcb-crop-modal' }, [
      el('div', { class: 'rcb-ed-modal-head' }, [el('h2', { text: 'Sichtbaren Ausschnitt festlegen' }), el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Abbrechen', onclick: close })]),
      el('p', { class: 'rcb-ed-hint', text: 'Klicke auf den wichtigsten Teil des Bildes (z. B. Fahrerstand oder Auto). Je nach Bildschirm wird das Bild beschnitten – dieser Punkt bleibt immer sichtbar. Das Bild selbst wird nicht verändert.' }),
      pick,
      el('div', { class: 'rcb-focus-prevs' }, previews),
      el('div', { class: 'rcb-crop-actions' }, [
        el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Mitte (Standard)', onclick: () => { px = 50; py = 50; update(); } }),
        el('button', { type: 'button', class: 'rcb-ed-btn rcb-ed-primary', text: '✓ Übernehmen', onclick: () => { onPick(clean + (px === 50 && py === 50 ? '' : '#p=' + px + ',' + py)); close(); setStatus('Ausschnitt geändert – zum Veröffentlichen speichern.', 'dirty'); } }),
      ]),
    ]));
    modal.hidden = false;
    modal.onclick = null;
    update();
  }

  /* ---------- Bild bearbeiten: zuschneiden, drehen, Helligkeit/Kontrast ---------- */
  // Arbeitet komplett im Browser. Gespeichert wird eine bearbeitete Kopie, das Original bleibt erhalten.
  function openImageEditor(src, originalFile, onPick, name) {
    modal.innerHTML = '';
    const close = () => { modal.hidden = true; if (originalFile) URL.revokeObjectURL(src); };
    const MAXW = 2400; // längste Seite des Ergebnisses
    const img = new Image();
    let rot = null;            // gedrehte Arbeitskopie (Canvas)
    let angle = 0;             // 0, 90, 180, 270
    let crop = null;           // Ausschnitt in Arbeitskopie-Pixeln {x,y,w,h}
    let ratio = 0;             // 0 = frei
    let scale = 1;             // Anzeige-Pixel je Arbeitskopie-Pixel
    let changed = false;
    const view = el('canvas', { class: 'rcb-crop-canvas' });
    const box = el('div', { class: 'rcb-crop-box' }, ['nw', 'ne', 'sw', 'se'].map((h) => el('span', { class: 'rcb-crop-h rcb-crop-' + h, 'data-h': h })));
    const stage = el('div', { class: 'rcb-crop-stage' }, [view, box]);
    const status = el('p', { class: 'rcb-ed-hint', text: 'Bild wird geladen …' });
    const bright = el('input', { type: 'range', min: '60', max: '150', value: '100', 'aria-label': 'Helligkeit' });
    const contrast = el('input', { type: 'range', min: '60', max: '150', value: '100', 'aria-label': 'Kontrast' });
    const ratios = [['Frei', 0], ['Titelbild 16:9', 16 / 9], ['Galerie 4:3', 4 / 3], ['Quadrat', 1], ['Hochformat 3:4', 3 / 4]];
    const ratioBtns = ratios.map(([label, r]) => el('button', { type: 'button', class: 'rcb-ed-btn' + (r === 0 ? ' rcb-ed-on' : ''), text: label, onclick: (e) => { ratio = r; ratioBtns.forEach((b) => b.classList.remove('rcb-ed-on')); e.currentTarget.classList.add('rcb-ed-on'); fitCrop(); changed = true; } }));
    const applyFilter = () => { view.style.filter = 'brightness(' + bright.value / 100 + ') contrast(' + contrast.value / 100 + ')'; changed = true; };
    bright.addEventListener('input', applyFilter); contrast.addEventListener('input', applyFilter);

    function buildRot() {
      const s = Math.min(1, MAXW / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
      rot = document.createElement('canvas');
      const turn = angle % 180 !== 0;
      rot.width = turn ? h : w; rot.height = turn ? w : h;
      const c = rot.getContext('2d');
      c.translate(rot.width / 2, rot.height / 2); c.rotate(angle * Math.PI / 180); c.drawImage(img, -w / 2, -h / 2, w, h);
      const maxW = Math.min(820, window.innerWidth - 80), maxH = Math.min(520, window.innerHeight - 330);
      scale = Math.min(maxW / rot.width, maxH / rot.height, 1);
      view.width = Math.round(rot.width * scale); view.height = Math.round(rot.height * scale);
      view.getContext('2d').drawImage(rot, 0, 0, view.width, view.height);
      stage.style.width = view.width + 'px'; stage.style.height = view.height + 'px';
      fitCrop();
    }
    function fitCrop() {
      if (!rot) return;
      let w = rot.width, h = rot.height;
      if (ratio) { if (w / h > ratio) w = h * ratio; else h = w / ratio; }
      crop = { x: (rot.width - w) / 2, y: (rot.height - h) / 2, w, h };
      drawBox();
    }
    function drawBox() {
      Object.assign(box.style, { left: crop.x * scale + 'px', top: crop.y * scale + 'px', width: crop.w * scale + 'px', height: crop.h * scale + 'px' });
      status.textContent = 'Ausschnitt: ' + Math.round(crop.w) + ' × ' + Math.round(crop.h) + ' Pixel' + (crop.w < 1000 ? ' – etwas klein, für Titelbilder besser größer wählen' : '');
    }
    // Ausschnitt verschieben bzw. an den Ecken größer/kleiner ziehen (Maus und Touch)
    box.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const handle = e.target.dataset.h || 'move';
      const start = { x: e.clientX, y: e.clientY, c: { ...crop } };
      box.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const dx = (ev.clientX - start.x) / scale, dy = (ev.clientY - start.y) / scale, o = start.c;
        let { x, y, w, h } = o;
        if (handle === 'move') {
          x = Math.min(Math.max(0, o.x + dx), rot.width - o.w); y = Math.min(Math.max(0, o.y + dy), rot.height - o.h);
        } else {
          const left = handle.includes('w'), top = handle.includes('n');
          w = Math.max(40, o.w + (left ? -dx : dx)); h = Math.max(40, o.h + (top ? -dy : dy));
          if (ratio) { if (Math.abs(dx) > Math.abs(dy)) h = w / ratio; else w = h * ratio; }
          const maxW = left ? o.x + o.w : rot.width - o.x, maxH = top ? o.y + o.h : rot.height - o.y;
          if (w > maxW) { w = maxW; if (ratio) h = w / ratio; }
          if (h > maxH) { h = maxH; if (ratio) w = h * ratio; }
          x = left ? o.x + o.w - w : o.x; y = top ? o.y + o.h - h : o.y;
        }
        crop = { x, y, w, h }; changed = true; drawBox();
      };
      const up = () => { box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', up); };
      box.addEventListener('pointermove', move); box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
    });

    async function apply(btn) {
      const isPng = originalFile ? originalFile.type === 'image/png' : /\.png$/i.test(src);
      let blob;
      if (!changed && originalFile) {
        blob = originalFile; // unverändert: Original hochladen (z. B. PNG mit Transparenz)
      } else if (!changed && !originalFile) {
        onPick(src); close(); return;
      } else {
        const out = document.createElement('canvas');
        out.width = Math.round(crop.w); out.height = Math.round(crop.h);
        const c = out.getContext('2d');
        c.drawImage(rot, crop.x, crop.y, crop.w, crop.h, 0, 0, out.width, out.height);
        const b = bright.value / 100, k = contrast.value / 100;
        if (b !== 1 || k !== 1) { // Helligkeit/Kontrast pixelweise – funktioniert in jedem Browser
          const d = c.getImageData(0, 0, out.width, out.height), px = d.data;
          for (let i = 0; i < px.length; i += 4) for (let j = 0; j < 3; j++) px[i + j] = Math.max(0, Math.min(255, ((px[i + j] * b) - 128) * k + 128));
          c.putImageData(d, 0, 0);
        }
        blob = await new Promise((r) => out.toBlob(r, isPng ? 'image/png' : 'image/jpeg', 0.86));
      }
      btn.disabled = true; status.textContent = 'Wird gespeichert …';
      const fd = new FormData();
      const base = String(name || 'bild').replace(/\.[a-z0-9]+$/i, '').slice(0, 80) || 'bild';
      fd.append('action', 'upload_block_image'); fd.append('csrf_token', csrf);
      fd.append('media_file', new File([blob], base + (changed ? ' (bearbeitet)' : '') + (blob.type === 'image/png' ? '.png' : blob.type === 'image/webp' ? '.webp' : '.jpg'), { type: blob.type }));
      try {
        const res = await fetch(adminUrl, { method: 'POST', body: fd, headers: { 'X-Requested-With': 'rcb-editor' }, credentials: 'same-origin' });
        const data = await res.json().catch(() => ({ ok: false, error: 'Unerwartete Antwort vom Server.' }));
        if (!data.ok) throw new Error(data.error || 'Speichern fehlgeschlagen.');
        onPick(data.url); close();
        setStatus('Bild übernommen – zum Veröffentlichen speichern.', 'dirty');
      } catch (err) { status.textContent = err.message; btn.disabled = false; }
    }

    const applyBtn = el('button', { type: 'button', class: 'rcb-ed-btn rcb-ed-primary', text: '✓ Übernehmen', onclick: (e) => apply(e.currentTarget) });
    modal.append(el('div', { class: 'rcb-ed-modal-box rcb-crop-modal' }, [
      el('div', { class: 'rcb-ed-modal-head' }, [el('h2', { text: 'Bild bearbeiten' }), el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Abbrechen', onclick: close })]),
      el('div', { class: 'rcb-crop-tools' }, [
        ...ratioBtns,
        el('button', { type: 'button', class: 'rcb-ed-btn', text: '⟲ Drehen', title: '90° nach links drehen', onclick: () => { angle = (angle + 270) % 360; changed = true; buildRot(); } }),
        el('button', { type: 'button', class: 'rcb-ed-btn', text: '⟳ Drehen', title: '90° nach rechts drehen', onclick: () => { angle = (angle + 90) % 360; changed = true; buildRot(); } }),
      ]),
      stage,
      el('div', { class: 'rcb-crop-tools' }, [el('label', {}, ['☀ Helligkeit ', bright]), el('label', {}, ['◐ Kontrast ', contrast]),
        el('button', { type: 'button', class: 'rcb-ed-btn', text: 'Zurücksetzen', onclick: () => { angle = 0; ratio = 0; bright.value = 100; contrast.value = 100; view.style.filter = ''; ratioBtns.forEach((b, i) => b.classList.toggle('rcb-ed-on', i === 0)); buildRot(); changed = false; } })]),
      status,
      el('p', { class: 'rcb-ed-hint', text: 'Rahmen verschieben oder an den Ecken ziehen. Gespeichert wird eine bearbeitete Kopie – das Original bleibt unter „Bilder & Videos“ erhalten.' }),
      el('div', { class: 'rcb-crop-actions' }, [applyBtn]),
    ]));
    modal.hidden = false;
    modal.onclick = null;
    img.onload = () => buildRot();
    img.onerror = () => { status.textContent = 'Das Bild konnte nicht geladen werden.'; };
    img.src = src;
  }

  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } });
  }

  /* ---------- Entwurf speichern ---------- */
  let saving = null;
  async function save() {
    if (saving) { await saving; }
    if (!dirty.size) return true;
    clearTimeout(autoTimer);
    saveBtn.disabled = true;
    setStatus('Entwurf wird gespeichert …');
    const blocks = {};
    dirty.forEach((v, k) => { blocks[k] = v; });
    const run = (async () => {
      try {
        const data = await post('save_blocks', { blocks: JSON.stringify(blocks) });
        // Nur das als gespeichert abhaken, was sich während des Speicherns nicht weiter geändert hat.
        Object.entries(blocks).forEach(([k, v]) => { const now = dirty.get(k); if (now && now.value === v.value && now.type === v.type) dirty.delete(k); });
        showPending(data.pending ?? pending);
        if (dirty.size) { saveBtn.disabled = false; scheduleAutoSave(); }
        else setStatus('Automatisch gespeichert ✓ ' + new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' – noch nicht online. Zum Online-Stellen „Veröffentlichen“ klicken.', 'ok');
        return true;
      } catch (err) {
        saveBtn.disabled = false;
        setStatus(err.message + ' – wird gleich erneut versucht.', 'error');
        autoTimer = setTimeout(() => save(), 15000);
        return false;
      }
    })();
    saving = run;
    const ok = await run;
    saving = null;
    return ok;
  }
  // Entwurf automatisch speichern: 2 Sekunden nach der letzten Änderung, beim Verlassen der Seite und beim Wechsel in eine andere App.
  let autoTimer = null;
  function scheduleAutoSave() { clearTimeout(autoTimer); autoTimer = setTimeout(() => save(), 2000); }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && dirty.size) save(); });
  window.addEventListener('pagehide', () => { if (dirty.size) save(); });
  window.addEventListener('beforeunload', (e) => { if (dirty.size) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- Links: im Bearbeitungsmodus bleiben, Klicks in Textfeldern nicht folgen ---------- */
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a || bar.contains(a)) return;
    if (a.closest('[contenteditable="true"],[contenteditable="plaintext-only"]') || a.querySelector('.rcb-edit')) { e.preventDefault(); return; }
    const url = new URL(a.href, location.href);
    if (url.origin === location.origin && !url.pathname.startsWith('/admin') && !url.pathname.startsWith('/uploads')) {
      e.preventDefault();
      go(url.pathname + url.search);
    }
  });
})();
