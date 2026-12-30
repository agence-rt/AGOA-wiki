/* Poignées à gauche du bloc survolé : « + » ajoute un bloc, « ⠿ » le déplace ou ouvre son menu. */
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { openMenu } from './dom.js';

const within = (el, y) => {
  const r = el.getBoundingClientRect();
  return y >= r.top - 2 && y <= r.bottom + 2;
};

/* Bloc situé à la hauteur du pointeur ; dans une liste, chaque ligne est un bloc. */
function blockAt(root, y) {
  let el = [...root.children].find((c) => within(c, y));
  while (el) {
    const list = el.matches('ul,ol') ? el : [...el.querySelectorAll(':scope > ul, :scope > ol, :scope > div > ul, :scope > div > ol')].find((l) => el.matches('li') && within(l, y));
    const li = list && [...list.children].find((c) => within(c, y));
    if (!li) break;
    el = li;
  }
  return el || null;
}

export function attachGutter({ editor, sheet, gutter, turnInto }) {
  const [add, grip] = gutter.children;
  let current = null;
  let dragging = false;

  const hide = () => {
    if (!dragging) gutter.hidden = true;
  };
  /* Position ProseMirror du bloc affiché par `el`. */
  function locate(el) {
    if (!el || !el.isConnected) return null;
    const { view, state } = editor;
    const p = view.posAtDOM(el, 0);
    if (view.nodeDOM(p) === el) return { pos: p, node: state.doc.nodeAt(p) };
    const $p = state.doc.resolve(p);
    for (let d = $p.depth; d > 0; d--) if (view.nodeDOM($p.before(d)) === el) return { pos: $p.before(d), node: $p.node(d) };
    return null;
  }

  sheet.addEventListener('mousemove', (e) => {
    if (dragging || e.buttons) return;
    const el = blockAt(editor.view.dom, e.clientY);
    if (!el || !locate(el)) return hide();
    current = el;
    gutter.hidden = false;
    const line = el.querySelector('p') && el.matches('li') ? el.querySelector('p') : el;
    const r = line.getBoundingClientRect();
    const css = getComputedStyle(line);
    const lh = parseFloat(css.lineHeight) || 24;
    const left = (el.closest('li') ? el.parentElement : el).getBoundingClientRect().left;
    gutter.style.left = left - 46 + 'px';
    gutter.style.top = r.top + (parseFloat(css.paddingTop) || 0) + Math.min(lh, r.height) / 2 - 13 + 'px';
  });
  document.addEventListener('mousemove', (e) => {
    if (!sheet.contains(e.target) && !gutter.contains(e.target)) hide();
  });
  sheet.addEventListener('scroll', hide);
  editor.on('update', hide);

  add.addEventListener('mousedown', (e) => e.preventDefault());
  add.addEventListener('click', () => {
    const at = locate(current);
    if (!at) return;
    const { doc } = editor.state;
    const blank = at.node.type.name === 'paragraph' && !at.node.content.size;
    const pos = blank ? at.pos : doc.resolve(at.pos + 1).after(1);
    editor
      .chain()
      .command(({ tr, state }) => {
        const p = state.schema.nodes.paragraph.create(null, state.schema.text('/'));
        tr.replaceWith(pos, blank ? pos + at.node.nodeSize : pos, p);
        tr.setSelection(TextSelection.create(tr.doc, pos + 2)).scrollIntoView();
        return true;
      })
      .run();
    editor.view.focus();
  });

  grip.addEventListener('click', () => {
    const at = locate(current);
    if (!at) return;
    const { pos, node } = at;
    const box = grip.getBoundingClientRect();
    const isText = node.isTextblock || ['listItem', 'taskItem', 'callout', 'blockquote'].includes(node.type.name);
    editor.commands.command(({ tr, state }) => {
      tr.setSelection(isText ? TextSelection.near(state.doc.resolve(pos + 1)) : NodeSelection.create(state.doc, pos));
      return true;
    });
    const edit = (fn) => () => {
      editor.commands.command(({ tr }) => {
        fn(tr);
        return true;
      });
      editor.view.focus();
    };
    openMenu(box, [
      { icon: 'trash', label: 'Supprimer', danger: true, run: edit((tr) => tr.deleteRange(pos, pos + node.nodeSize)) },
      { icon: 'copy', label: 'Dupliquer', run: edit((tr) => tr.insert(pos + node.nodeSize, node)) },
      ...(isText ? ['-', 'Transformer en', ...turnInto()] : []),
    ]);
  });

  grip.addEventListener('dragstart', (e) => {
    const at = locate(current);
    if (!at) return e.preventDefault();
    const { view } = editor;
    const sel = NodeSelection.create(view.state.doc, at.pos);
    view.dispatch(view.state.tr.setSelection(sel));
    e.dataTransfer.clearData();
    e.dataTransfer.setData('text/plain', at.node.textContent || ' ');
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setDragImage(current, 0, 0);
    view.dragging = { slice: sel.content(), move: true, node: sel };
    dragging = true;
  });
  grip.addEventListener('dragend', () => {
    dragging = false;
    editor.view.dragging = null;
    hide();
  });
}
