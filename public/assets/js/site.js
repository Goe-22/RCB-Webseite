document.addEventListener('DOMContentLoaded', () => {
  // Untermenüs (z. B. „Strecken“): per Klick öffnen, Klick daneben oder Escape schließt.
  const closeSubs = (except) => document.querySelectorAll('.rcb-has-sub.open').forEach((li) => {
    if (li !== except) { li.classList.remove('open'); li.querySelector('.rcb-sub-toggle')?.setAttribute('aria-expanded', 'false'); }
  });
  document.querySelectorAll('.rcb-sub-toggle').forEach((toggle) => {
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      const li = toggle.closest('.rcb-has-sub');
      closeSubs(li);
      const open = li.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
      if (open) li.querySelector('.rcb-sub a')?.focus({ preventScroll: true });
    });
  });
  document.addEventListener('click', (event) => { if (!event.target.closest('.rcb-has-sub')) closeSubs(); });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const open = document.querySelector('.rcb-has-sub.open');
    if (open) { closeSubs(); open.querySelector('.rcb-sub-toggle')?.focus(); }
  });

  const button = document.querySelector('.rcb-menu-button');
  const nav = document.querySelector('.rcb-nav nav');
  if (!button || !nav) return;

  button.addEventListener('click', () => {
    const isOpen = nav.classList.toggle('open');
    button.setAttribute('aria-expanded', String(isOpen));
    button.setAttribute('aria-label', isOpen ? 'Menü schließen' : 'Menü öffnen');
    button.textContent = isOpen ? '×' : '☰';
  });

  nav.addEventListener('click', (event) => {
    if (event.target instanceof HTMLAnchorElement && window.matchMedia('(max-width: 900px)').matches) {
      nav.classList.remove('open');
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-label', 'Menü öffnen');
      button.textContent = '☰';
    }
  });
});

// Druck-Knopf (z. B. ausgefüllter Aufnahmeantrag)
document.addEventListener('click', (event) => {
  if (event.target.closest('[data-print]')) { window.print(); }
});

// Galerie: Bild per Klick groß anzeigen (nicht im Bearbeiten-Modus)
document.addEventListener('click', (event) => {
  if (document.body.classList.contains('rcb-editing')) return;
  let img = event.target.closest('.rcb-gallery-img');
  const clip = event.target.closest('.rcb-gallery-video');
  // Links im Text, die auf ein Bild zeigen, ebenfalls groß anzeigen statt die Seite zu verlassen.
  const imgLink = !img && !clip ? event.target.closest('a[href^="/uploads/"]') : null;
  if (imgLink && /\.(jpe?g|png|webp|gif)(#.*)?$/i.test(imgLink.getAttribute('href'))) {
    event.preventDefault();
    img = { currentSrc: imgLink.getAttribute('href').replace(/#.*$/, ''), alt: imgLink.textContent.trim() };
  }
  if (!img && !clip) return;
  const box = document.createElement('div');
  box.className = 'rcb-lightbox';
  box.setAttribute('role', 'dialog');
  let big;
  if (clip) {
    const vid = clip.querySelector('video');
    big = document.createElement('video');
    big.src = (vid.currentSrc || vid.src).replace(/#.*$/, '');
    big.controls = true; big.autoplay = true; big.playsInline = true;
    big.addEventListener('click', (e) => e.stopPropagation());
    box.setAttribute('aria-label', vid.getAttribute('aria-label') || 'Video');
  } else {
    big = document.createElement('img');
    big.src = img.currentSrc || img.src;
    big.alt = img.alt;
    box.setAttribute('aria-label', img.alt || 'Bild');
  }
  box.appendChild(big);
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  box.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.appendChild(box);
});

// Anonyme Klick-Zählung für Links zu anderen Seiten, Dateien, E-Mail und Telefon (ohne Cookies).
document.addEventListener('click', (event) => {
  const a = event.target.closest && event.target.closest('a[href]');
  if (!a || document.body.classList.contains('rcb-editing') || !navigator.sendBeacon) return;
  const href = a.getAttribute('href') || '';
  let url = '';
  if (/^(mailto|tel):/i.test(href)) url = href.split('?')[0];
  else {
    try {
      const u = new URL(href, location.href);
      if (u.origin !== location.origin && /^https?:$/.test(u.protocol)) url = u.href;
      else if (u.origin === location.origin && u.pathname.startsWith('/uploads/')) url = u.pathname;
    } catch (e) { return; }
  }
  if (!url) return;
  const label = (a.textContent || a.getAttribute('aria-label') || a.title || '').trim().slice(0, 120);
  const data = new FormData();
  data.append('u', url.slice(0, 500));
  data.append('l', label);
  data.append('p', location.pathname + location.search);
  navigator.sendBeacon('/stat.php', data);
}, { capture: true });
