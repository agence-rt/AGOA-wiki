export const $ = (id) => document.getElementById(id);

/* Crée un élément. Les textes passent toujours par des nœuds texte, jamais par innerHTML. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c != null));
  return el;
}

const ICONS = {
  search: 'M17 11a6 6 0 1 1-12 0a6 6 0 1 1 12 0M20 20l-4.7-4.7',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M17 7a2 2 0 1 1-4 0a2 2 0 1 1 4 0M11 17a2 2 0 1 1-4 0a2 2 0 1 1 4 0',
  import: 'M12 4v11M7 10.500l5 5 5-5M4 20h16',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  edit: 'M12 20h8M4 20l1-4L16 5l3 3L8 19z',
  fold: 'M12 6l-6 6 6 6M19 6l-6 6 6 6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  star: 'M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1 5.900L12 16.900l-5.200 2.800 1-5.900L3.500 9.700l5.900-.8z',
  dots: 'M5.500 12h.01M12 12h.01M18.500 12h.01',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  plus: 'M12 5v14M5 12h14',
  chevron: 'M9.500 6l6 6-6 6',
  down: 'M6 9.500l6 6 6-6',
  doc: 'M6 3.500h8l4 4v13H6zM14 3.500v4h4M9 12h6M9 15.500h6',
  user: 'M16 8a4 4 0 1 1-8 0a4 4 0 1 1 8 0M4.500 20c0-3.500 3.500-5.500 7.500-5.500s7.500 2 7.500 5.500',
  calendar: 'M4 6h16v14H4zM4 10.500h16M8 3.500v4M16 3.500v4',
  clock: 'M20 12a8 8 0 1 1-16 0a8 8 0 1 1 16 0M12 7.500V12l3 2',
  smile: 'M20 12a8 8 0 1 1-16 0a8 8 0 1 1 16 0M9 10h.01M15 10h.01M8.500 14c1.800 2.400 5.200 2.400 7 0',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 4M15.500 9h.01',
  link: 'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1.500 1.500M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1.500-1.500',
  history: 'M4.500 9A8 8 0 1 1 4 12M4 5v4.500h4.500M12 8v4.500l3 1.500',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
};
export function icon(name, size = 18) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  const p = document.createElementNS(NS, 'path');
  const dotted = name === 'dots' || name === 'grip';
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': dotted ? 3 : 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  p.setAttribute('d', ICONS[name]);
  s.append(p);
  return s;
}
export const drawIcons = () => document.querySelectorAll('[data-icon]').forEach((el) => el.prepend(icon(el.dataset.icon)));

/* Emoji de la page, ou feuille par défaut. */
export const pic = (page, size = 18) => h('span', { class: 'pic', 'aria-hidden': 'true' }, (page && page.icon) || icon('doc', size));

/* Menu flottant. `items` : { label, icon|glyph, hint, danger, run }, '-' pour un trait, 'texte' pour un titre, ou un élément. */
let closeCurrent = null;
export function openMenu(at, items, cls = '') {
  if (closeCurrent) closeCurrent();
  const el = $('menu');
  const back = document.activeElement;
  const close = (refocus) => {
    if (closeCurrent !== close) return;
    closeCurrent = null;
    el.hidden = true;
    document.removeEventListener('mousedown', outside, true);
    document.removeEventListener('keydown', keys, true);
    window.removeEventListener('blur', close);
    if (refocus === true && back && back.isConnected) back.focus();
  };
  const outside = (e) => !el.contains(e.target) && close();
  const keys = (e) => {
    const list = [...el.querySelectorAll('button')];
    const i = list.indexOf(document.activeElement);
    if (e.key === 'Escape') close(true);
    else if (e.key === 'ArrowDown') list[(i + 1) % list.length].focus();
    else if (e.key === 'ArrowUp') list[(i + list.length - 1) % list.length].focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  closeCurrent = close;
  el.className = 'menu ' + cls;
  el.replaceChildren(
    ...items.map((it) =>
      it === '-' ? h('hr') : typeof it === 'string' ? h('h3', {}, it) : it instanceof Element ? it
        : h('button', { type: 'button', role: 'menuitem', class: it.danger ? 'danger' : null, onclick: () => { close(); it.run(); } }, h('b', {}, it.glyph || icon(it.icon)), it.label, it.hint ? h('kbd', {}, it.hint) : null)
    )
  );
  el.hidden = false;
  const r = at instanceof Element ? at.getBoundingClientRect() : at;
  const w = el.offsetWidth;
  const height = el.offsetHeight;
  el.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  el.style.top = (r.bottom + 4 + height > innerHeight - 8 ? Math.max(8, Math.min(r.top - height - 4, innerHeight - height - 8)) : r.bottom + 4) + 'px';
  document.addEventListener('mousedown', outside, true);
  document.addEventListener('keydown', keys, true);
  window.addEventListener('blur', close);
  const first = el.querySelector('input,button');
  if (first) first.focus({ focusVisible: false });
  return close;
}

/* Sans accents ni majuscules, pour comparer et chercher. */
export const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").toLowerCase();

export const dateTime = (t) => (t ? new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
