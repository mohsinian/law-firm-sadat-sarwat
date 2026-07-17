/**
 * Minimal, dependency-free Markdown renderer for article bodies.
 *
 * We avoid pulling in a full Markdown library (marked, remark, etc.) to keep the
 * Worker bundle tiny. This handles the subset the articles actually use after the
 * WP -> Markdown export: headings, bold/italic, links, lists, blockquotes,
 * horizontal rules, and paragraphs.
 *
 * If articles later need richer Markdown (tables, code), swap this for `marked`.
 */

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Convert inline Markdown (bold, italic, links, code) to HTML. */
function renderInline(s: string): string {
  let out = escapeHtml(s);
  // Inline code first so its contents aren't mangled.
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Links: [text](href)
  out = out.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_, text, href) => `<a href="${href}" rel="noopener">${text}</a>`
  );
  // Bold then italic.
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  return out;
}

/** Render block-level Markdown to an HTML fragment. */
export function renderMarkdown(md: string): string {
  if (!md) return '';
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];
  let inList = false;
  let inQuote = false;

  const closeList = () => {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
  };
  const closeQuote = () => {
    if (inQuote) {
      html.push('</blockquote>');
      inQuote = false;
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();

    // Blank line — close open blocks.
    if (!line.trim()) {
      closeList();
      closeQuote();
      continue;
    }

    // Horizontal rule.
    if (/^---+$/.test(line.trim())) {
      closeList();
      closeQuote();
      html.push('<hr />');
      continue;
    }

    // Headings.
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      closeList();
      closeQuote();
      const level = h[1].length;
      html.push(`<h${level}>${renderInline(h[2].trim())}</h${level}>`);
      continue;
    }

    // Blockquote.
    if (/^>\s?/.test(line)) {
      closeList();
      if (!inQuote) {
        html.push('<blockquote>');
        inQuote = true;
      }
      html.push(`<p>${renderInline(line.replace(/^>\s?/, ''))}</p>`);
      continue;
    }

    // List item.
    if (/^[-*]\s+/.test(line)) {
      closeQuote();
      if (!inList) {
        html.push('<ul>');
        inList = true;
      }
      html.push(`<li>${renderInline(line.replace(/^[-*]\s+/, ''))}</li>`);
      continue;
    }

    // Paragraph.
    closeList();
    closeQuote();
    html.push(`<p>${renderInline(line)}</p>`);
  }

  closeList();
  closeQuote();
  return html.join('\n');
}

/** Format an ISO/datetime string as e.g. "1 June 2026". */
export function formatDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso.replace(' ', 'T'));
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' });
}
