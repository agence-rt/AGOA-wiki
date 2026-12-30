/* Éditeur par blocs (TipTap) : extensions, barre d'outils et menu « / ». */
import { Editor, Node, mergeAttributes } from '@tiptap/core';
import { StarterKit } from '@tiptap/starter-kit';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Image } from '@tiptap/extension-image';
import { Placeholder, Focus } from '@tiptap/extensions';
import { h, fold, icon, openMenu } from './dom.js';
import { attachGutter } from './gutter.js';

const LINK_OK = /^(https?:\/\/|mailto:|agoa-wiki:[a-z0-9]{8,40}$)/i;
const IMG = 'agoa-img://wiki/';

const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  parseHTML: () => [{ tag: 'div[data-callout]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-callout': '', class: 'callout' }), 0],
});

/* Seules les images rangées dans le dossier du wiki sont acceptées. */
const WikiImage = Image.extend({
  parseHTML: () => [{ tag: 'img[src^="' + IMG + '"]' }],
});

const extensions = () => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: {
      openOnClick: false,
      defaultProtocol: 'https',
      isAllowedUri: (url) => LINK_OK.test(url || ''),
      HTMLAttributes: { target: null, rel: null },
    },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit.configure({ table: { resizable: true } }),
  WikiImage,
  Callout,
  Focus.configure({ className: 'has-focus', mode: 'deepest' }),
  Placeholder.configure({ placeholder: 'Écrivez, ou appuyez sur « / » pour les commandes' }),
];

export const preview = (element, doc) => new Editor({ element, extensions: extensions(), content: doc, editable: false });

export function docText(node) {
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(docText).join('');
  return ['doc', 'text'].includes(node.type) ? inner : inner + ' ';
}

export function createEditor({ element, bubble, tableTools, slash, gutter, onChange, onOpenLink, pickPage, askUrl, addImage, chooseImage, onError }) {
  let menu = null; /* { from, to, items, index } */
  let dismissed = -1;

  const insertImage = (name) => name && editor.chain().focus().setImage({ src: IMG + name }).run();
  const guard = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      onError(e);
    }
  };
  const linkPage = guard(async () => {
    const page = await pickPage();
    if (!page) return editor.commands.focus();
    const href = 'agoa-wiki:' + page.id;
    if (!editor.state.selection.empty) return editor.chain().focus().setLink({ href }).run();
    editor.chain().focus().insertContent([{ type: 'text', text: page.title || 'Sans titre', marks: [{ type: 'link', attrs: { href } }] }, { type: 'text', text: ' ' }]).run();
  });
  const linkWeb = guard(async () => {
    const cur = editor.getAttributes('link').href || '';
    const answer = await askUrl(LINK_OK.test(cur) && !cur.startsWith('agoa-wiki:') ? cur : '');
    if (answer === null) return editor.commands.focus();
    const c = editor.chain().focus().extendMarkRange('link');
    if (!answer) return c.unsetLink().run();
    const href = LINK_OK.test(answer) ? answer : 'https://' + answer;
    if (editor.state.selection.empty && !cur) return editor.chain().focus().insertContent([{ type: 'text', text: answer, marks: [{ type: 'link', attrs: { href } }] }, { type: 'text', text: ' ' }]).run();
    c.setLink({ href }).run();
  });
  const image = guard(async () => insertImage(await chooseImage()));

  const BLOCKS = [
    ['T', 'Texte', '', 'paragraphe', (c) => c.setParagraph()],
    ['H1', 'Titre 1', '#', 'h1', (c) => c.setHeading({ level: 1 })],
    ['H2', 'Titre 2', '##', 'h2', (c) => c.setHeading({ level: 2 })],
    ['H3', 'Titre 3', '###', 'h3', (c) => c.setHeading({ level: 3 })],
    ['•', 'Liste à puces', '-', 'liste puce', (c) => c.toggleBulletList()],
    ['1.', 'Liste numérotée', '1.', 'liste numero etape', (c) => c.toggleOrderedList()],
    ['☑', 'Liste de tâches', '[]', 'liste case cocher todo tache', (c) => c.toggleTaskList()],
    ['❝', 'Citation', '>', 'citation', (c) => c.toggleBlockquote()],
    ['💡', 'Encadré', '', 'encadre note important', (c) => c.wrapIn('callout')],
    ['</>', 'Code', '```', 'code', (c) => c.toggleCodeBlock()],
    ['▦', 'Tableau', '', 'tableau table', (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true })],
    ['—', 'Séparateur', '---', 'separateur ligne trait', (c) => c.setHorizontalRule()],
    ['▣', 'Image', '', 'image photo', null, image],
    ['↗', 'Lien vers une page', '', 'lien page', null, linkPage],
  ].map(([glyph, label, hint, keys, run, act]) => ({ glyph, label, hint, keys: fold(label + ' ' + keys), run, act }));
  const TEXTS = BLOCKS.slice(0, 10);
  const turnInto = () => TEXTS.map((b) => ({ glyph: b.glyph, label: b.label, run: () => b.run(editor.chain().focus().clearNodes()).run() }));
  const currentBlock = () => {
    const on = (n, a) => editor.isActive(n, a);
    const i = on('codeBlock') ? 9 : on('heading') ? editor.getAttributes('heading').level : on('taskList') ? 6 : on('orderedList') ? 5 : on('bulletList') ? 4 : on('callout') ? 8 : on('blockquote') ? 7 : 0;
    return TEXTS[i].label;
  };

  function closeMenu() {
    menu = null;
    slash.hidden = true;
  }
  function choose(item) {
    const { from, to } = menu;
    closeMenu();
    const c = editor.chain().focus().deleteRange({ from, to });
    if (item.run) item.run(c).run();
    else {
      c.run();
      item.act();
    }
  }
  function drawMenu() {
    slash.replaceChildren(
      h('h3', {}, menu.q ? 'Résultats' : 'Blocs'),
      ...menu.items.map((it, i) =>
        h('button', { type: 'button', role: 'option', 'aria-selected': String(i === menu.index), onmousedown: (e) => { e.preventDefault(); choose(it); } }, h('b', {}, it.glyph), it.label, h('kbd', {}, it.hint))
      )
    );
    slash.hidden = false;
    const at = editor.view.coordsAtPos(menu.from);
    const height = slash.offsetHeight;
    slash.style.left = Math.min(at.left, innerWidth - 280) + 'px';
    slash.style.top = (at.bottom + 6 + height > innerHeight ? Math.max(8, at.top - height - 6) : at.bottom + 6) + 'px';
    slash.querySelectorAll('button')[menu.index].scrollIntoView({ block: 'nearest' });
  }
  function updateMenu() {
    const { $from, empty } = editor.state.selection;
    if (!empty || !editor.isFocused || !$from.parent.isTextblock || $from.parent.type.name === 'codeBlock') return closeMenu();
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
    const m = /(?:^|\s)\/([\p{L}0-9]{0,20})$/u.exec(before);
    if (!m) {
      dismissed = -1;
      return closeMenu();
    }
    const from = $from.pos - m[1].length - 1;
    if (from === dismissed) return closeMenu();
    const q = fold(m[1]);
    const items = BLOCKS.filter((b) => b.keys.split(' ').some((w) => w.startsWith(q)));
    if (!items.length) return closeMenu();
    const index = menu && menu.from === from && menu.q === q ? menu.index : 0;
    menu = { from, to: $from.pos, q, items, index };
    drawMenu();
  }

  /* ---------- barre qui apparaît sur le texte sélectionné ---------- */
  const typeName = h('span', {});
  const typeButton = h('button', { type: 'button', title: 'Transformer en', 'aria-haspopup': 'menu', onmousedown: (ev) => ev.preventDefault(), onclick: () => openMenu(typeButton, ['Transformer en', ...turnInto()]) }, typeName, icon('down', 12));
  const styled = (tag, style, text) => h(tag, { style }, text);
  const T = [
    [styled('b', '', 'B'), 'Gras (Ctrl+B)', 'bold', (c) => c.toggleBold()],
    [styled('i', 'font-family:Georgia,serif', 'i'), 'Italique (Ctrl+I)', 'italic', (c) => c.toggleItalic()],
    [styled('u', '', 'U'), 'Souligné (Ctrl+U)', 'underline', (c) => c.toggleUnderline()],
    [styled('s', '', 'S'), 'Barré', 'strike', (c) => c.toggleStrike()],
    ['</>', 'Code', 'code', (c) => c.toggleCode()],
    null,
    [icon('link', 16), 'Lien web', 'link', null, linkWeb],
    [icon('doc', 16), 'Lien vers une page', '', null, linkPage],
  ];
  const TABLE = [
    ['+ Ligne', 'Ajouter une ligne dessous', '', (c) => c.addRowAfter()],
    ['+ Colonne', 'Ajouter une colonne à droite', '', (c) => c.addColumnAfter()],
    null,
    ['− Ligne', 'Supprimer la ligne', '', (c) => c.deleteRow()],
    ['− Colonne', 'Supprimer la colonne', '', (c) => c.deleteColumn()],
    [icon('trash', 16), 'Supprimer le tableau', '', (c) => c.deleteTable()],
  ];
  const buttons = [];
  const draw = (list) =>
    list.map((t) => {
      if (!t) return h('span', { class: 'sep' });
      const [face, title, mark, run, act] = t;
      const b = h('button', { type: 'button', title, 'aria-label': title, onmousedown: (ev) => ev.preventDefault(), onclick: () => (run ? run(editor.chain().focus()).run() : act()) }, face);
      if (mark) buttons.push([b, mark]);
      return b;
    });
  bubble.replaceChildren(typeButton, h('span', { class: 'sep' }), ...draw(T));
  tableTools.replaceChildren(...draw(TABLE));
  let selecting = false; /* la barre attend la fin de la sélection à la souris */
  function updateTools() {
    const { selection } = editor.state;
    tableTools.hidden = !editor.isFocused || !editor.isActive('table');
    const show = editor.isFocused && !selecting && !selection.empty && !selection.node && !editor.isActive('codeBlock');
    bubble.hidden = !show;
    if (!show) return;
    typeName.textContent = currentBlock();
    buttons.forEach(([b, mark]) => b.setAttribute('aria-pressed', String(editor.isActive(mark))));
    const a = editor.view.coordsAtPos(selection.from);
    const z = editor.view.coordsAtPos(selection.to);
    const height = bubble.offsetHeight;
    const above = a.top - height - 8;
    bubble.style.left = Math.max(8, Math.min(a.left - 20, innerWidth - bubble.offsetWidth - 8)) + 'px';
    bubble.style.top = (above > 48 ? above : Math.min(z.bottom + 8, innerHeight - height - 8)) + 'px';
  }

  function takeFiles(files) {
    const images = Array.from(files || []).filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));
    if (!images.length) return false;
    guard(async () => {
      for (const f of images) insertImage(await addImage(new Uint8Array(await f.arrayBuffer()), f.type.slice(6)));
    })();
    return true;
  }

  const editor = new Editor({
    element,
    extensions: extensions(),
    editorProps: {
      attributes: { 'aria-label': 'Contenu de la page', lang: 'fr', spellcheck: 'true' },
      handleKeyDown(_view, e) {
        if (!menu) return false;
        const n = menu.items.length;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          menu.index = (menu.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
          drawMenu();
          return true;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          choose(menu.items[menu.index]);
          return true;
        }
        if (e.key === 'Escape') {
          dismissed = menu.from;
          closeMenu();
          return true;
        }
        return false;
      },
      handlePaste: (_v, e) => !e.clipboardData.getData('text/html') && takeFiles(e.clipboardData.files),
      handleDrop: (_v, e, _s, moved) => !moved && takeFiles(e.dataTransfer && e.dataTransfer.files),
      handleDOMEvents: {
        mousedown() {
          selecting = true;
          const end = () => {
            selecting = false;
            setTimeout(updateTools);
          };
          window.addEventListener('mouseup', end, { once: true });
          return false;
        },
        click(_v, e) {
          const a = e.target.closest && e.target.closest('a[href]');
          if (!a) return false;
          e.preventDefault();
          onOpenLink(a.getAttribute('href'));
          return true;
        },
      },
    },
    onUpdate: () => onChange(),
    onTransaction: () => {
      updateTools();
      updateMenu();
    },
    onFocus: () => {
      updateTools();
      updateMenu();
    },
    onBlur: () => {
      closeMenu();
      updateTools();
    },
  });
  const sheet = element.closest('.sheet');
  sheet.addEventListener('scroll', () => {
    closeMenu();
    bubble.hidden = true;
  });
  attachGutter({ editor, sheet, gutter, turnInto });
  updateTools();
  return editor;
}
