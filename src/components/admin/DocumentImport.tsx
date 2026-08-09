/**
 * DocumentImport — "Import document" control for the article editor.
 *
 * Two flows, matching the chosen approach (DOCX editable + PDF embedded):
 *
 *   .docx → mammoth converts the file to semantic HTML *in the browser*. Extracted
 *           images (mammoth emits them as base64 data URIs) are uploaded to R2 and
 *           their <img src> rewritten to /media/... The resulting HTML is handed to
 *           the WYSIWYG editor via `onImportHtml(html)`, so the author can edit it
 *           like any other article and the body is stored as HTML.
 *
 *   .pdf  → the file is uploaded to R2 and reported via `onAttachment(key, 'pdf')`.
 *           The article is then rendered on the public page as an embedded PDF
 *           viewer. (Browsers render PDFs natively; no server-side conversion.)
 *
 * This module is the reusable core of the Phase-5 SharePoint intake — the same
 * mammoth + R2 pipeline will convert Word docs dropped into SharePoint.
 */
import { useState } from 'preact/hooks';
import mammoth from 'mammoth';
import { sanitizeHtml, uploadInlineImage } from './RichTextEditor';
import { validateUpload, acceptAttr, type UploadKind } from '../../lib/upload-limits';

interface Props {
  /** Slug used to namespace uploaded assets in R2. */
  slug: string;
  /** Current attachment type, if any ('pdf' | 'docx' | null). */
  attachmentType: string | null;
  /** Called with sanitized HTML when a .docx is imported into the editor. */
  onImportHtml: (html: string) => void;
  /** Called with (key, 'pdf') when a PDF is attached, or (null, null) to clear. */
  onAttachment: (key: string | null, type: string | null) => void;
  /** Called with any error message to surface in the parent editor. */
  onError: (msg: string) => void;
}

type Status = 'idle' | 'working';

function csrfToken(): string {
  return document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') ?? '';
}

/**
 * mammoth style map — recover more structure from Word than the defaults.
 *
 * mammoth converts .docx to *semantic* HTML by design: it maps paragraph/run
 * *styles* to HTML elements and intentionally drops direct formatting (fonts,
 * colors, sizes, exact indentation). That trade-off was chosen deliberately
 * (clean, editable stored HTML) over a faithful but verbose rendering. With
 * tables now passing the sanitizer, Word tables survive import — that alone
 * recovers a large share of "lost formatting."
 *
 * The mappings below teach mammoth about common built-in Word styles so
 * headings, subtitles, quotes, and emphasis land in the right semantic tags
 * rather than generic <p>. Anything not mapped here falls back to mammoth's
 * built-in handling.
 */
const MAMMOTH_STYLE_MAP = [
  // Document-level headings / title.
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='Subtitle'] => h2:fresh",
  "p[style-name='Heading 1'] => h1:fresh",
  "p[style-name='Heading 2'] => h2:fresh",
  "p[style-name='Heading 3'] => h3:fresh",
  "p[style-name='Heading 4'] => h4:fresh",
  // Quote styles → blockquote.
  "p[style-name='Quote'] => blockquote:fresh",
  "p[style-name='Intense Quote'] => blockquote:fresh",
  // Intense Emphasis → bold + italic.
  "p[style-name='Intense Emphasis'] => strong:fresh > em:fresh",
].join('\n');

/** Upload a PDF attachment to R2. Returns its key. Validates size/type first. */
async function uploadPdf(file: File, slug: string): Promise<string> {
  const v = validateUpload(file, 'pdf');
  if (!v.ok) throw new Error(v.message);
  const form = new FormData();
  form.append('file', file);
  form.append('namespace', 'articles');
  form.append('slug', slug || 'article');
  form.append('kind', 'pdf');
  const res = await fetch('/api/admin/upload', {
    method: 'POST',
    headers: { 'x-csrf-token': csrfToken() },
    body: form,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'PDF upload failed');
  return data.key as string;
}

/** Rewrite every <img> in `html`: base64 data URIs are uploaded to R2 and the
 *  src is replaced with the /media/... URL. Returns the rewritten, sanitized HTML. */
async function inlineDataImages(html: string, slug: string): Promise<string> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const imgs = Array.from(doc.querySelectorAll('img'));
  await Promise.all(
    imgs.map(async (img) => {
      const src = img.getAttribute('src') ?? '';
      // Only handle base64 images (mammoth's default for embedded images).
      const match = src.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!match) return;
      const mime = match[1];
      const ext = mimeToExt(mime);
      if (!ext) return;
      const bytes = base64ToBytes(match[2]);
      const file = new File([bytes], `image.${ext}`, { type: mime });
      try {
        const url = await uploadInlineImage(file, slug);
        img.setAttribute('src', url);
      } catch {
        // Drop images that fail to upload rather than store a huge data URI.
        img.remove();
      }
    })
  );
  return sanitizeHtml(doc.body.innerHTML);
}

function mimeToExt(mime: string): string | null {
  switch (mime) {
    case 'image/jpeg': return 'jpg';
    case 'image/png': return 'png';
    case 'image/gif': return 'gif';
    case 'image/webp': return 'webp';
    case 'image/svg+xml': return 'svg';
    default: return null;
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export default function DocumentImport({
  slug,
  attachmentType,
  onImportHtml,
  onAttachment,
  onError,
}: Props) {
  const [status, setStatus] = useState<Status>('idle');
  const [fileName, setFileName] = useState<string | null>(null);

  async function onFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    const name = file.name.toLowerCase();
    const isPdf = name.endsWith('.pdf') || file.type === 'application/pdf';
    const isDocx = name.endsWith('.docx');
    if (!isPdf && !isDocx) {
      onError('Unsupported file. Please upload a .docx or .pdf document.');
      return;
    }
    // Validate size/type before any heavy work (reading, mammoth parse, upload).
    const kind: UploadKind = isPdf ? 'pdf' : 'docx';
    const v = validateUpload(file, kind);
    if (!v.ok) {
      onError(v.message);
      return;
    }

    setStatus('working');
    setFileName(file.name);
    try {
      if (isPdf) {
        const key = await uploadPdf(file, slug);
        onAttachment(key, 'pdf');
        onError('');
        return;
      }
      const arrayBuffer = await file.arrayBuffer();
      const result = await mammoth.convertToHtml(
        { arrayBuffer },
        { styleMap: MAMMOTH_STYLE_MAP },
      );
      const rewritten = await inlineDataImages(result.value, slug);
      onImportHtml(rewritten);
      // A .docx import replaces the body, so clear any prior PDF attachment.
      onAttachment(null, null);
      onError('');
      return;
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Document import failed');
    } finally {
      setStatus('idle');
    }
  }

  return (
    <div class="side-card doc-import">
      <h3>Import a document</h3>
      <p class="hint">
        Upload a Word (.docx) to <strong>fill the editor with editable text &amp; images</strong>,
        or a PDF to <strong>show the document itself</strong> on the article page.
      </p>
      {attachmentType === 'pdf' && (
        <p class="doc-attached">📎 Attached PDF{fileName ? `: ${fileName}` : ''}</p>
      )}
      <label class="btn-admin upload-btn">
        {status === 'working' ? 'Working…' : 'Choose document'}
        <input
          type="file"
          accept={`${acceptAttr('pdf')},${acceptAttr('docx')}`}
          hidden
          disabled={status === 'working'}
          onChange={onFile}
        />
      </label>
    </div>
  );
}
