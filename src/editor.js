/* Éditeur par blocs (TipTap) : extensions, barre d'outils et menu « / ». */
import { Editor, Node, mergeAttributes } from '@tiptap/core';
import { StarterKit } from '@tiptap/starter-kit';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Image } from '@tiptap/extension-image';
import { Placeholder, Focus } from '@tiptap/extensions';
import { h, fold } from './dom.js';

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
  Placeholder.configure({ placeholder: 'Écrivez, ou tapez « / » pour insérer un bloc' }),
];

export const preview = (element, doc) => new Editor({ element, extensions: extensions(), content: doc, editable: false });

export function docText(node) {
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(docText).join('');
  return ['doc', 'text'].includes(node.type) ? inner : inner + ' ';
}

export function createEditor({ element, toolbar, tableTools, slash, onChange, onOpenLink, pickPage, askUrl, addImage, chooseImage, onError }) {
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
    ['Texte', 'Paragraphe simple', 'paragraphe', (c) => c.setParagraph()],
    ['Titre 1', 'Grande partie', 'titre h1', (c) => c.setHeading({ level: 1 })],
    ['Titre 2', 'Sous-partie', 'titre h2', (c) => c.setHeading({ level: 2 })],
    ['Titre 3', 'Petit titre', 'titre h3', (c) => c.setHeading({ level: 3 })],
    ['Liste à puces', 'Points sans ordre', 'liste puce', (c) => c.toggleBulletList()],
    ['Liste numérotée', 'Étapes à suivre', 'liste numero etape', (c) => c.toggleOrderedList()],
    ['Cases à cocher', 'Liste de contrôle', 'case todo tache', (c) => c.toggleTaskList()],
    ['Tableau', '3 colonnes, 3 lignes', 'tableau table', (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true })],
    ['Encadré', 'Mettre un point en valeur', 'encadre note important', (c) => c.wrapIn('callout')],
    ['Image', 'Depuis un fichier', 'image photo', null, image],
    ['Lien vers une page', 'Page du wiki', 'lien page', null, linkPage],
    ['Séparateur', 'Trait horizontal', 'separateur ligne trait', (c) => c.setHorizontalRule()],
    ['Citation', 'Texte cité', 'citation', (c) => c.toggleBlockquote()],
    ['Code', 'Texte à chasse fixe', 'code', (c) => c.toggleCodeBlock()],
  ].map(([label, hint, keys, run, act]) => ({ label, hint, keys: fold(label + ' ' + keys), run, act }));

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
      ...menu.items.map((it, i) =>
        h('button', { type: 'button', role: 'option', 'aria-selected': String(i === menu.index), onmousedown: (e) => { e.preventDefault(); choose(it); } }, it.label, h('small', {}, it.hint))
      )
    );
    slash.hidden = false;
    const at = editor.view.coordsAtPos(menu.from);
    const height = slash.offsetHeight;
    slash.style.left = Math.min(at.left, innerWidth - 300) + 'px';
    slash.style.top = (at.bottom + 6 + height > innerHeight ? Math.max(8, at.top - height - 6) : at.bottom + 6) + 'px';
    slash.children[menu.index].scrollIntoView({ block: 'nearest' });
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

  /* ---------- barre d'outils ---------- */
  const T = [
    ['Gras', 'Ctrl+B', () => editor.isActive('bold'), (c) => c.toggleBold()],
    ['Italique', 'Ctrl+I', () => editor.isActive('italic'), (c) => c.toggleItalic()],
    ['Barré', '', () => editor.isActive('strike'), (c) => c.toggleStrike()],
    null,
    ['Titre 1', '', () => editor.isActive('heading', { level: 1 }), (c) => c.toggleHeading({ level: 1 })],
    ['Titre 2', '', () => editor.isActive('heading', { level: 2 }), (c) => c.toggleHeading({ level: 2 })],
    ['Puces', '', () => editor.isActive('bulletList'), (c) => c.toggleBulletList()],
    ['Numéros', '', () => editor.isActive('orderedList'), (c) => c.toggleOrderedList()],
    ['Cases', '', () => editor.isActive('taskList'), (c) => c.toggleTaskList()],
    ['Encadré', '', () => editor.isActive('callout'), (c) => (editor.isActive('callout') ? c.lift('callout') : c.wrapIn('callout'))],
    null,
    ['Lien page', '', null, null, linkPage],
    ['Lien web', '', () => editor.isActive('link'), null, linkWeb],
    ['Image', '', null, null, image],
  ];
  const TABLE = [
    ['+ Ligne', 'Ajouter une ligne dessous', null, (c) => c.addRowAfter()],
    ['+ Colonne', 'Ajouter une colonne à droite', null, (c) => c.addColumnAfter()],
    ['− Ligne', 'Supprimer la ligne', null, (c) => c.deleteRow()],
    ['− Colonne', 'Supprimer la colonne', null, (c) => c.deleteColumn()],
    ['Supprimer le tableau', '', null, (c) => c.deleteTable()],
  ];
  const buttons = [];
  const draw = (list) =>
    list.map((t) => {
      if (!t) return h('span', { class: 'sep' });
      const [label, hint, active, run, act] = t;
      const b = h('button', { type: 'button', title: hint || label, onmousedown: (e) => e.preventDefault(), onclick: () => (run ? run(editor.chain().focus()).run() : act()) }, label);
      if (active) buttons.push([b, active]);
      return b;
    });
  toolbar.replaceChildren(...draw(T));
  /* Barre flottante : l'afficher ne doit pas décaler la page sous le pointeur. */
  tableTools.replaceChildren(...draw(TABLE));
  function updateTools() {
    buttons.forEach(([b, active]) => b.setAttribute('aria-pressed', String(!!active())));
    tableTools.hidden = !editor.isFocused || !editor.isActive('table');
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
    onFocus: updateTools,
    onBlur: () => {
      closeMenu();
      updateTools();
    },
  });
  element.closest('.sheet').addEventListener('scroll', closeMenu);
  updateTools();
  return editor;
}
