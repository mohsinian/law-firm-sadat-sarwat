/**
 * ImageRow — a block node that lays out two or more images side by side.
 *
 * Why this exists: the base `image` node is a block (`inline: false`), so two
 * images always stack vertically. Authors need a way to place images next to
 * each other (the classic "two photos side by side" layout). Rather than flip
 * images to inline (which makes them awkward to select/resize), we introduce a
 * dedicated container node whose content is `image+`. CSS turns that container
 * into a responsive grid on both the editor surface and the public article page.
 *
 * Children are plain `image` nodes (the AlignedImage extension), so a single
 * source of truth governs how images render, upload, and round-trip. The row
 * itself stores no data attributes — the `image-row` class carries the layout.
 *
 * Insertion is driven from RichTextEditor: a multi-file picker uploads N images
 * and inserts one ImageRow containing N image nodes; pasting/dropping 2+ image
 * files at once also wraps them in an ImageRow (single images stay as-is).
 */
import { Node, mergeAttributes } from '@tiptap/core';

export const ImageRow = Node.create({
  name: 'imageRow',
  group: 'block',
  // One or more image nodes. We rely on the `image` node being registered
  // (AlignedImage) so this content expression resolves at schema build time.
  content: 'image+',
  isolating: true,
  // Render a plain div; the layout is pure CSS keyed off the class.
  parseHTML() {
    return [{ tag: 'div[class~="image-row"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'image-row' }), 0];
  },
});
