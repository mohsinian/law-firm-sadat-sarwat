/**
 * RichTextEditor — WYSIWYG article body editor (TipTap), used by ArticleEditor.
 *
 * Why TipTap core (no React binding): the admin islands are plain Preact. We
 * instantiate TipTap's framework-agnostic `Editor` imperatively and drive a
 * toolbar via re-render. One runtime (Preact), no React/compat shim.
 *
 * Responsibilities:
 *   - Word-style toolbar: bold/italic/underline, H2/H3, bullet & ordered lists,
 *     blockquote, link, text-align, image insert, undo/redo.
 *   - In-body image upload via toolbar button, drag-and-drop, and paste.
 *   - Sanitize all inbound HTML (paste / setContent) with DOMPurify so no
 *     scripts or event handlers ever enter the stored article body.
 *
 * The editor emits HTML up to the parent through `onChange(html)`. The parent
 * stores it as `body_html`. Initial HTML comes in via `initialHtml`.
 *
 * Image upload reuses the existing `/api/admin/upload` endpoint (kind: 'inline').
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TextAlign } from '@tiptap/extension-text-align';
import { Link } from '@tiptap/extension-link';
import { TableKit } from '@tiptap/extension-table';
import createDOMPurify, { type DOMPurify as DOMPurifyNS } from 'dompurify';
import { validateUpload, acceptAttr } from '../../lib/upload-limits';
import { AlignedImage, type ImageAlign } from './AlignedImage';
import { ImageRow } from './ImageRow';

export interface RichTextEditorHandle {
  /** Replace the editor's content with sanitized HTML (used by doc import). */
  setContent: (html: string) => void;
  /** Insert an image at the current selection. */
  insertImage: (src: string) => void;
}

interface Props {
  initialHtml: string;
  /** Slug used to namespace uploaded in-body images in R2. */
  slug: string;
  onChange: (html: string) => void;
  onBusyChange?: (busy: boolean) => void;
  /** Surfaces upload/validation errors to the parent's error banner. */
  onError?: (msg: string) => void;
  /** Receives the imperative handle on mount (parent uses it for doc import). */
  registerHandle?: (handle: RichTextEditorHandle) => void;
}

// DOMPurify resolves lazily and only in the browser. Astro imports island
// modules on the server to discover the component, so any `window` access at
// module top-level throws ("window is not defined"). We resolve the instance on
// first use inside client-only code paths (effects / event handlers).
let _domPurify: DOMPurifyNS | null = null;
function domPurify(): DOMPurifyNS {
  if (_domPurify) return _domPurify;
  // In a bundler, the default export is the factory; in some builds it's already
  // bound. Handle both, guarded so this never runs server-side.
  const factory = createDOMPurify as unknown as
    ((w: typeof window) => DOMPurifyNS) & Partial<DOMPurifyNS>;
  _domPurify = typeof factory.sanitize === 'function'
    ? (factory as unknown as DOMPurifyNS)
    : factory(window);
  return _domPurify;
}

/** Tag/attribute allow-list matching what the toolbar can produce.
 *  Tables (incl. the TipTap-emitted <colgroup>/<col>) and the image-row div
 *  are allowed so pasted/imported content and editor output survive sanitize. */
const SANITIZE_CONFIG = {
  ALLOWED_TAGS: [
    'p', 'br', 'hr',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'strong', 'b', 'em', 'i', 'u', 's', 'del',
    'ul', 'ol', 'li',
    'blockquote', 'a', 'img',
    'span', 'div',
    'table', 'thead', 'tbody', 'tr', 'th', 'td', 'colgroup', 'col',
  ],
  ALLOWED_ATTR: ['href', 'target', 'rel', 'src', 'alt', 'title', 'style', 'class', 'colspan', 'rowspan', 'width'],
  ALLOW_DATA_ATTR: false,
};

/** Sanitize a raw HTML string for safe use in the editor / stored body. */
export function sanitizeHtml(html: string): string {
  return domPurify().sanitize(html, SANITIZE_CONFIG) as string;
}

function csrfToken(): string {
  return document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') ?? '';
}

/** Upload an in-body image to R2 via the existing upload endpoint. Returns its
 *  /media/... URL. Validates size/type first; throws with a friendly message. */
export async function uploadInlineImage(file: File, slug: string): Promise<string> {
  const v = validateUpload(file, 'inline');
  if (!v.ok) throw new Error(v.message);
  const form = new FormData();
  form.append('file', file);
  form.append('namespace', 'articles');
  form.append('slug', slug || 'article');
  form.append('kind', 'inline');
  const res = await fetch('/api/admin/upload', {
    method: 'POST',
    headers: { 'x-csrf-token': csrfToken() },
    body: form,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Image upload failed');
  return `/media/${data.key}`;
}

function RichTextEditor(props: Props) {
  const { initialHtml, slug, onChange, onBusyChange, onError, registerHandle } = props;
  const editorEl = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  // Re-render the toolbar when the editor's active marks/blocks change.
  const [, bump] = useState(0);
  const force = () => bump((n) => n + 1);

  useEffect(() => {
    if (!editorEl.current) return;
    const editor = new Editor({
      element: editorEl.current,
      extensions: [
        StarterKit.configure({
          // StarterKit v3 bundles Heading, Bold, Italic, Underline, lists,
          // blockquote, code, hard-break, horizontal-rule, history (undo/redo).
          heading: { levels: [2, 3, 4] },
        }),
        Link.configure({
          openOnClick: false,
          autolink: true,
          HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
        }),
        TextAlign.configure({ types: ['heading', 'paragraph'] }),
        AlignedImage.configure({ inline: false, allowBase64: false }),
        // Tables: TableKit bundles Table + Row/Header/Cell + commands. Not
        // included in StarterKit, so registered explicitly. Class hooks let the
        // editor/public CSS style borders, header shading, cell selection.
        TableKit.configure({
          table: { HTMLAttributes: { class: 'article-table' } },
          tableRow: { HTMLAttributes: { class: 'article-table-row' } },
          tableHeader: { HTMLAttributes: { class: 'article-table-header' } },
          tableCell: { HTMLAttributes: { class: 'article-table-cell' } },
        }),
        // ImageRow: side-by-side image layout (content: image+).
        ImageRow,
      ],
      content: sanitizeHtml(initialHtml || ''),
      editable: true,
      onUpdate: ({ editor: ed }) => {
        onChange(ed.getHTML());
      },
      onSelectionUpdate: force,
      onTransaction: force,
    });
    editorRef.current = editor;
    force();
    return () => {
      editor.destroy();
      editorRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Expose imperative API to the parent (doc import uses setContent). We build
  // it once the editor exists and register it via a prop callback — avoids
  // forwardRef/compat and keeps everything on plain preact/hooks.
  useEffect(() => {
    if (!registerHandle) return;
    registerHandle({
      setContent: (html: string) => {
        const ed = editorRef.current;
        if (!ed) return;
        ed.commands.setContent(sanitizeHtml(html), { emitUpdate: true });
      },
      insertImage: (src: string) => {
        const ed = editorRef.current;
        if (!ed) return;
        ed.chain().focus().setImage({ src }).run();
      },
    });
  }, [registerHandle]);

  // ---- Image upload (toolbar button + file input) ----
  // 2+ images are wrapped in an ImageRow so they render side by side; a single
  // image is inserted as a plain block image (current behavior). This applies
  // to the toolbar picker, drag-and-drop, and paste uniformly, so "paste two
  // images side by side" just works.
  async function handleImageFiles(files: FileList | File[]) {
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (list.length === 0) {
      onError?.('Please choose an image file.');
      return;
    }
    onBusyChange?.(true);
    try {
      const srcs: string[] = [];
      for (const file of list) {
        srcs.push(await uploadInlineImage(file, slug));
      }
      const ed = editorRef.current;
      if (!ed) return;
      if (srcs.length === 1) {
        ed.chain().focus().setImage({ src: srcs[0] }).run();
      } else {
        // Build an imageRow node containing one image node per uploaded src.
        const content = {
          type: 'imageRow',
          content: srcs.map((src) => ({ type: 'image', attrs: { src } })),
        };
        ed.chain().focus().insertContent(content).run();
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      onBusyChange?.(false);
    }
  }

  // ---- Drag & drop / paste of images ----
  useEffect(() => {
    const el = editorEl.current;
    if (!el) return;
    const onDrop = (e: DragEvent) => {
      const files = e.dataTransfer?.files;
      if (files && files.length && Array.from(files).some((f) => f.type.startsWith('image/'))) {
        e.preventDefault();
        void handleImageFiles(files);
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      const files = e.clipboardData?.files;
      if (files && files.length && Array.from(files).some((f) => f.type.startsWith('image/'))) {
        e.preventDefault();
        void handleImageFiles(files);
        return;
      }
      // Sanitize pasted HTML (e.g. from Word / a web page).
      const html = e.clipboardData?.getData('text/html');
      if (html) {
        e.preventDefault();
        editorRef.current?.chain().focus().insertContent(sanitizeHtml(html)).run();
      }
    };
    el.addEventListener('drop', onDrop);
    el.addEventListener('paste', onPaste);
    return () => {
      el.removeEventListener('drop', onDrop);
      el.removeEventListener('paste', onPaste);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Toolbar command helpers ----
  const ed = () => editorRef.current;
  const run = (fn: (e: Editor) => void) => () => {
    const e = ed();
    if (e) {
      fn(e);
      e.commands.focus();
    }
  };

  /** Read the align attribute of the image at the current selection. */
  const imageAlignAtSel = (): ImageAlign => {
    const e = ed();
    if (!e) return null;
    // isActive('image') is true when the selection is inside/on an image node.
    if (!e.isActive('image')) return null;
    const attrs = e.getAttributes('image');
    return (attrs.align as ImageAlign) ?? null;
  };
  /** True when the selection is on an image (so the align buttons are relevant). */
  const hasImageSel = ed()?.isActive('image') ?? false;
  /** True when the cursor is inside a table (shows contextual table controls). */
  const inTable = ed()?.isActive('table') ?? false;

  const can = {
    bold: () => ed()?.isActive('bold') ?? false,
    italic: () => ed()?.isActive('italic') ?? false,
    underline: () => ed()?.isActive('underline') ?? false,
    strike: () => ed()?.isActive('strike') ?? false,
    h2: () => ed()?.isActive('heading', { level: 2 }) ?? false,
    h3: () => ed()?.isActive('heading', { level: 3 }) ?? false,
    bullet: () => ed()?.isActive('bulletList') ?? false,
    ordered: () => ed()?.isActive('orderedList') ?? false,
    quote: () => ed()?.isActive('blockquote') ?? false,
    link: () => ed()?.isActive('link') ?? false,
    left: () => ed()?.isActive({ textAlign: 'left' }) ?? false,
    center: () => ed()?.isActive({ textAlign: 'center' }) ?? false,
    right: () => ed()?.isActive({ textAlign: 'right' }) ?? false,
    imageLeft: () => imageAlignAtSel() === 'left',
    imageCenter: () => imageAlignAtSel() === 'center',
    imageRight: () => imageAlignAtSel() === 'right',
  };

  /** Set the align attribute on the currently-selected image node. */
  function setImageAlign(e: Editor, align: ImageAlign) {
    const tr = e.state.tr;
    let changed = false;
    e.state.doc.descendants((node, pos) => {
      if (node.type.name !== 'image') return;
      // Only mutate the image within / covering the current selection.
      const sel = e.state.selection;
      const end = pos + node.nodeSize;
      const overlaps = !(end < sel.from || pos > sel.to);
      if (!overlaps) return;
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, align });
      changed = true;
      return false;
    });
    if (changed) {
      e.view.dispatch(tr);
      e.commands.focus();
    }
  }

  function toggleLink() {
    const e = ed();
    if (!e) return;
    const prev = e.getAttributes('link').href as string | undefined;
    const url = window.prompt('Link URL', prev ?? 'https://');
    if (url === null) return; // cancelled
    if (url === '') {
      e.chain().focus().extendMarkRange('link').unsetLink().run();
      return;
    }
    e.chain()
      .focus()
      .extendMarkRange('link')
      .setLink({ href: url })
      .run();
  }

  const fileInput = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<'write' | 'preview'>('write');

  // Live HTML for the preview pane — re-read on every render (cheap; the editor
  // emits onUpdate which bumps state via force()).
  const liveHtml = ed()?.getHTML() ?? '';

  return (
    <div class="rte">
      {/* Write / Preview toggle (sits above the toolbar). */}
      <div class="rte-tabs" role="tablist" aria-label="Editor view">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'write'}
          class={`rte-tab ${tab === 'write' ? 'is-active' : ''}`}
          onClick={() => setTab('write')}
        >
          ✎ Write
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'preview'}
          class={`rte-tab ${tab === 'preview' ? 'is-active' : ''}`}
          onClick={() => setTab('preview')}
        >
          👁 Preview
        </button>
      </div>

      {/* The editor (toolbar + surface) stays mounted so its state persists; we
          only hide it while previewing. Hiding via CSS keeps the ProseMirror
          view alive (no re-init / content loss when toggling back). */}
      <div class={`rte-edit ${tab === 'preview' ? 'is-hidden' : ''}`}>
      <div class="rte-toolbar" role="toolbar" aria-label="Formatting">
        <button type="button" class={`tb ${can.bold() ? 'is-active' : ''}`} title="Bold (Ctrl+B)"
          onClick={run((e) => e.chain().toggleBold().run())}><b>B</b></button>
        <button type="button" class={`tb ${can.italic() ? 'is-active' : ''}`} title="Italic (Ctrl+I)"
          onClick={run((e) => e.chain().toggleItalic().run())}><i>I</i></button>
        <button type="button" class={`tb ${can.underline() ? 'is-active' : ''}`} title="Underline (Ctrl+U)"
          onClick={run((e) => e.chain().toggleUnderline().run())}><u>U</u></button>
        <span class="tb-sep" />
        <button type="button" class={`tb ${can.h2() ? 'is-active' : ''}`} title="Heading 2"
          onClick={run((e) => e.chain().toggleHeading({ level: 2 }).run())}>H2</button>
        <button type="button" class={`tb ${can.h3() ? 'is-active' : ''}`} title="Heading 3"
          onClick={run((e) => e.chain().toggleHeading({ level: 3 }).run())}>H3</button>
        <span class="tb-sep" />
        <button type="button" class={`tb ${can.bullet() ? 'is-active' : ''}`} title="Bulleted list"
          onClick={run((e) => e.chain().toggleBulletList().run())}>• List</button>
        <button type="button" class={`tb ${can.ordered() ? 'is-active' : ''}`} title="Numbered list"
          onClick={run((e) => e.chain().toggleOrderedList().run())}>1. List</button>
        <button type="button" class={`tb ${can.quote() ? 'is-active' : ''}`} title="Quote"
          onClick={run((e) => e.chain().toggleBlockquote().run())}>❝ Quote</button>
        <button type="button" class="tb" title="Insert table"
          onClick={run((e) => e.chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}>▦ Table</button>
        {inTable && (
          <>
            <span class="tb-sep" />
            <button type="button" class="tb" title="Add row above"
              onClick={run((e) => e.chain().addRowBefore().run())}>↕ Row +</button>
            <button type="button" class="tb" title="Add row below"
              onClick={run((e) => e.chain().addRowAfter().run())}>Row + ↕</button>
            <button type="button" class="tb" title="Add column before"
              onClick={run((e) => e.chain().addColumnBefore().run())}>↔ Col +</button>
            <button type="button" class="tb" title="Add column after"
              onClick={run((e) => e.chain().addColumnAfter().run())}>Col + ↔</button>
            <button type="button" class="tb" title="Toggle header row"
              onClick={run((e) => e.chain().toggleHeaderRow().run())}>Hdr</button>
            <button type="button" class="tb" title="Delete row"
              onClick={run((e) => e.chain().deleteRow().run())}>Del row</button>
            <button type="button" class="tb" title="Delete column"
              onClick={run((e) => e.chain().deleteColumn().run())}>Del col</button>
            <button type="button" class="tb" title="Delete table"
              onClick={run((e) => e.chain().deleteTable().run())}>✕ Table</button>
          </>
        )}
        <span class="tb-sep" />
        <button type="button" class={`tb ${can.link() ? 'is-active' : ''}`} title="Insert / edit link"
          onClick={toggleLink}>🔗 Link</button>
        <button type="button" class="tb" title="Insert image"
          onClick={() => fileInput.current?.click()}>🖼 Image</button>
        <button type="button" class="tb" title="Insert 2+ images side by side"
          onClick={() => fileInput.current?.click()}>▭▭ Side by side</button>
        {hasImageSel && (
          <>
            <span class="tb-sep" />
            <button type="button" class={`tb ${can.imageLeft() ? 'is-active' : ''}`} title="Float image left"
              onClick={run((e) => setImageAlign(e, 'left'))}>Image ◀</button>
            <button type="button" class={`tb ${can.imageCenter() ? 'is-active' : ''}`} title="Center image"
              onClick={run((e) => setImageAlign(e, 'center'))}>Image ▲▼</button>
            <button type="button" class={`tb ${can.imageRight() ? 'is-active' : ''}`} title="Float image right"
              onClick={run((e) => setImageAlign(e, 'right'))}>▶ Image</button>
          </>
        )}
        <span class="tb-sep" />
        <button type="button" class={`tb ${can.left() ? 'is-active' : ''}`} title="Align left"
          onClick={run((e) => e.chain().setTextAlign('left').run())}>⬅</button>
        <button type="button" class={`tb ${can.center() ? 'is-active' : ''}`} title="Align center"
          onClick={run((e) => e.chain().setTextAlign('center').run())}>⬌</button>
        <button type="button" class={`tb ${can.right() ? 'is-active' : ''}`} title="Align right"
          onClick={run((e) => e.chain().setTextAlign('right').run())}>➡</button>
        <span class="tb-sep" />
        <button type="button" class="tb" title="Undo (Ctrl+Z)"
          onClick={run((e) => e.chain().undo().run())}>↶</button>
        <button type="button" class="tb" title="Redo (Ctrl+Y)"
          onClick={run((e) => e.chain().redo().run())}>↷</button>
        <input
          ref={fileInput}
          type="file"
          accept={acceptAttr('inline')}
          multiple
          hidden
          onChange={(e) => {
            const input = e.target as HTMLInputElement;
            if (input.files) void handleImageFiles(input.files);
            input.value = '';
          }}
        />
      </div>

      <div class="rte-surface" ref={editorEl} />

      <p class="rte-hint">
        Tip: paste images directly, or drag &amp; drop them — selecting or pasting{' '}
        <strong>2+ images</strong> places them side by side. Use the ▦ Table
        button to insert a table. You can also paste from Microsoft Word.
      </p>
      </div>{/* /.rte-edit */}

      {/* Preview pane — renders the live editor HTML with the same prose styles
          the public article page uses, so authors see exactly what they'll get. */}
      <div class={`rte-preview-pane ${tab === 'preview' ? '' : 'is-hidden'}`}>
        {liveHtml.trim() ? (
          <div class="prose" dangerouslySetInnerHTML={{ __html: liveHtml }} />
        ) : (
          <p class="rte-preview-empty">Nothing to preview yet — start writing.</p>
        )}
      </div>
    </div>
  );
}

export default RichTextEditor;
