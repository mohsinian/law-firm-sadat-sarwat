/**
 * AlignedImage — TipTap Image extension with alignment + live mouse resizing.
 *
 * Adds two things on top of @tiptap/extension-image:
 *
 *   1. An `align` attribute ('left' | 'center' | 'right' | null), rendered as a
 *      class so authors can float images left/right or center them — matching
 *      how images are placed in Word. Styled by the editor surface and the
 *      public article prose CSS.
 *
 *   2. A `width` attribute (a CSS length string, e.g. "60%" or "320px") plus a
 *      NodeView that draws corner drag handles so the author can resize the
 *      image with the mouse, Word-style. Dragging a corner scales width while
 *      keeping the aspect ratio (height follows from the image's intrinsic
 *      ratio); the chosen width persists as an inline style and renders on the
 *      public article page.
 *
 * Why a NodeView (not inline styles edited via a menu): a NodeView is the only
 * way to layer interactive DOM (resize handles, selection outline) around a
 * ProseMirror node while keeping the editor's selection/typing behavior intact.
 * It renders a transparent wrapper .aligned-image-wrap (which carries the
 * selection outline + handles) containing the <img> (which carries class+width).
 *
 * Children of an imageRow use the same node, so images placed side by side are
 * independently resizable too.
 */
import Image from '@tiptap/extension-image';
import type { NodeViewProps } from '@tiptap/core';

export type ImageAlign = 'left' | 'center' | 'right' | null;

export const AlignedImage = Image.extend({
  // An atom leaf node: it holds no editable text content, so ProseMirror selects
  // the whole node on click (a NodeSelection) rather than placing a text cursor.
  // Without atom+selectable, clicking the image never produces a NodeSelection,
  // which means selectNode() never fires and the resize handles never show.
  atom: true,
  selectable: true,
  // Keep the parent's draggable:true so the image can still be drag-moved, but
  // our NodeView's stopEvent lets handle pointer-events through for resizing.
  addAttributes() {
    return {
      ...this.parent?.(),
      align: {
        default: null,
        parseHTML: (el) => {
          const cls = el.getAttribute('class') ?? '';
          if (/\balign-left\b/.test(cls)) return 'left';
          if (/\balign-center\b/.test(cls)) return 'center';
          if (/\balign-right\b/.test(cls)) return 'right';
          return null;
        },
        // Render as a class so the attribute survives round-trips and is
        // styleable with plain CSS (no inline styles stored for alignment).
        renderHTML: (attrs) => {
          const a = attrs.align as ImageAlign;
          if (!a) return {};
          return { class: `align-${a}` };
        },
      },
      width: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-width') || el.style.width || null,
        // Persist as an inline style so the public page renders the chosen
        // width without needing any extra markup/CSS. Also emit data-width so
        // the value round-trips cleanly through setContent/getHTML.
        renderHTML: (attrs) => {
          const w = attrs.width as string | null;
          if (!w) return {};
          return { style: `width: ${w}`, 'data-width': w };
        },
      },
    };
  },

  // Render via a NodeView so we can attach resize handles. We keep
  // selectable/draggable semantics from the parent image extension.
  addNodeView() {
    return ResizableImageView;
  },
});

/**
 * NodeView component for AlignedImage. Renders:
 *   <div class="aligned-image-wrap [selected]">  // selection outline + handles
 *     <img ... width />
 *     <span class="resize-handle tl" /> ... 4 corner handles (selected only)
 *   </div>
 *
 * Dragging a corner updates the `width` attribute live. Because the handle is
 * positioned over the image corner and we read the bounding rect on each move,
 * the math is simple: newWidth = pointer_x - imageLeft (for right corners) or
 * imageRight - pointer_x (for left corners), clamped to [40px, maxWidth].
 */
function ResizableImageView(props: NodeViewProps) {
  const { node, selected, getPos, editor, view } = props;
  const align = (node.attrs.align as ImageAlign) ?? null;
  const width = (node.attrs.width as string | null) ?? null;

  const img = document.createElement('img');
  // Disable native drag on the img so (a) a click selects the node instead of
  // starting a drag-move, and (b) pointerdown on a handle isn't preempted.
  // Dragging the image node still works via ProseMirror's node-drag handling.
  img.draggable = false;
  if (node.attrs.src) img.setAttribute('src', node.attrs.src);
  if (node.attrs.alt) img.setAttribute('alt', node.attrs.alt);
  if (node.attrs.title) img.setAttribute('title', node.attrs.title);
  if (align) img.setAttribute('class', `align-${align}`);
  if (width) {
    img.setAttribute('style', `width: ${width}`);
    img.setAttribute('data-width', width);
  }
  // Width also enforces max-width so a 120% drag can't overflow the column.
  img.style.maxWidth = '100%';
  img.style.height = 'auto';

  const wrap = document.createElement('div');
  // The wrapper carries the alignment class so float/center layout works in the
  // editor (the wrapper is the block-level element here). The <img> also keeps
  // the class so the public page — where there's no wrapper — floats correctly.
  wrap.setAttribute('class', align ? `aligned-image-wrap align-${align}` : 'aligned-image-wrap');
  wrap.appendChild(img);

  // Corner handles (only meaningful when selected, so we create/show on select).
  const corners = ['tl', 'tr', 'bl', 'br'] as const;
  const handles = corners.map((c) => {
    const h = document.createElement('span');
    h.setAttribute('class', `resize-handle resize-handle--${c}`);
    h.setAttribute('data-corner', c);
    wrap.appendChild(h);
    return h;
  });

  function setSelected(on: boolean) {
    wrap.classList.toggle('is-selected', on);
    handles.forEach((h) => (h.style.display = on ? 'block' : 'none'));
  }
  setSelected(!!selected);

  // ---- Resize drag (mouse only; touch would need pointer events) ----
  let startX = 0;
  let startWidth = 0;
  let dragging = false;
  let activeCorner: (typeof corners)[number] = 'br';

  function onPointerDown(e: PointerEvent) {
    const handle = (e.target as HTMLElement)?.dataset?.corner;
    if (!handle) return; // not on a handle — let ProseMirror handle the click
    e.preventDefault();
    e.stopPropagation();
    activeCorner = handle as (typeof corners)[number];
    dragging = true;
    startX = e.clientX;
    startWidth = img.getBoundingClientRect().width;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    const rect = img.getBoundingClientRect();
    // Right corners: new width grows as the pointer moves right; left corners:
    // grows as the pointer moves left (distance from the image's left edge).
    const isLeft = activeCorner === 'tl' || activeCorner === 'bl';
    const dx = isLeft ? startX - e.clientX : e.clientX - startX;
    let next = startWidth + dx;
    // Clamp: min 40px so the image stays grabbable; max = column width.
    const max = wrap.parentElement?.clientWidth ?? rect.width;
    next = Math.max(40, Math.min(next, max));
    // Apply live so the drag feels responsive; persist as a px value.
    img.style.width = `${next}px`;
    img.style.maxWidth = '100%';
  }

  function onPointerUp() {
    if (!dragging) return;
    dragging = false;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    // Persist the chosen width as a percentage of the column so it scales
    // sensibly across the (wider) public article column and on mobile. Round to
    // the nearest percent; fall back to px if we can't compute a ratio.
    const parentW = wrap.parentElement?.clientWidth ?? 0;
    const finalW = img.getBoundingClientRect().width;
    let persisted: string;
    if (parentW > 0) {
      const pct = Math.round((finalW / parentW) * 100);
      persisted = `${Math.max(5, Math.min(100, pct))}%`;
    } else {
      persisted = `${Math.round(finalW)}px`;
    }
    img.setAttribute('data-width', persisted);
    img.style.width = persisted;
    // Write the width into the ProseMirror document via an explicit transaction.
    // We use setNodeMarkup at the node's position (getPos) rather than the
    // `updateAttributes` helper, because the latter targets the current selection
    // — and after a handle drag the selection may not be a NodeSelection on this
    // image, which silently drops the change. setNodeMarkup at a known position
    // always applies, so getHTML() serializes the new width on save.
    const pos = typeof getPos === 'function' ? getPos() : null;
    if (pos != null && view) {
      const tr = view.state.tr.setNodeMarkup(
        pos,
        undefined,
        { ...node.attrs, width: persisted },
      );
      tr.setMeta('addToHistory', true);
      view.dispatch(tr);
    }
    editor.commands.focus();
  }

  wrap.addEventListener('pointerdown', onPointerDown);

  return {
    dom: wrap,
    contentDOM: undefined,
    // Keep the view's DOM in sync when the node attrs change externally
    // (e.g. align buttons, setContent, undo/redo).
    update(node) {
      if (node.type.name !== 'image') return false;
      const newAlign = (node.attrs.align as ImageAlign) ?? null;
      const newWidth = (node.attrs.width as string | null) ?? null;
      img.setAttribute('src', node.attrs.src ?? '');
      if (node.attrs.alt) img.setAttribute('alt', node.attrs.alt);
      else img.removeAttribute('alt');
      if (node.attrs.title) img.setAttribute('title', node.attrs.title);
      else img.removeAttribute('title');
      img.setAttribute('class', newAlign ? `align-${newAlign}` : '');
      // Preserve the is-selected flag when rebuilding the wrapper class —
      // overwriting class wholesale would hide the handles/outline mid-drag.
      const isSelected = wrap.classList.contains('is-selected');
      wrap.setAttribute('class', newAlign ? `aligned-image-wrap align-${newAlign}` : 'aligned-image-wrap');
      if (isSelected) wrap.classList.add('is-selected');
      if (newWidth) {
        img.setAttribute('style', `width: ${newWidth}`);
        img.style.maxWidth = '100%';
        img.style.height = 'auto';
        img.setAttribute('data-width', newWidth);
      } else {
        img.removeAttribute('style');
        img.removeAttribute('data-width');
        img.style.maxWidth = '100%';
        img.style.height = 'auto';
      }
      return true;
    },
    selectNode() {
      setSelected(true);
    },
    deselectNode() {
      setSelected(false);
    },
    ignoreMutation() {
      return true;
    },
    stopEvent(e) {
      // Don't let ProseMirror swallow pointer events on the handles.
      return dragging || (e.target as HTMLElement)?.dataset?.corner != null;
    },
    destroy() {
      wrap.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    },
  };
}
