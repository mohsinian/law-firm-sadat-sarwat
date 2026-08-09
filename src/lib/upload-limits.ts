/**
 * Upload limits — a single source of truth for per-kind size caps and allowed
 * extensions, shared conceptually between the client (pre-check) and server
 * (hard enforcement).
 *
 * The client imports the kinds it needs (kind -> {maxBytes, accept}) to reject
 * oversized / wrong-type files *before* a network round-trip. The server
 * (/api/admin/upload) re-validates authoritatively because client checks are
 * trivially bypassed.
 *
 * Keep these modest: large uploads consume Worker CPU + R2 write bandwidth and
 * memory, and an unbounded upload path is a classic DoS vector on edge runtimes.
 */

export type UploadKind = 'cover' | 'photo' | 'inline' | 'pdf' | 'docx';

/** 1 MB = 1024 * 1024. */
export const MB = 1024 * 1024;

export interface KindLimit {
  /** Human label, e.g. "Cover image". */
  label: string;
  /** Hard size cap in bytes. */
  maxBytes: number;
  /** Lowercased extensions (without dot) accepted for this kind. */
  exts: readonly string[];
  /** MIME prefixes accepted (matched against the start of the file.type).
   *  Empty array = accept any (extension-checked only). */
  mimePrefixes: readonly string[];
}

export const UPLOAD_LIMITS: Record<UploadKind, KindLimit> = {
  cover: {
    label: 'Cover image',
    maxBytes: 5 * MB,
    exts: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'svg'],
    mimePrefixes: ['image/'],
  },
  photo: {
    label: 'Profile photo',
    maxBytes: 5 * MB,
    exts: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'svg'],
    mimePrefixes: ['image/'],
  },
  inline: {
    label: 'In-body image',
    maxBytes: 5 * MB,
    exts: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'svg'],
    mimePrefixes: ['image/'],
  },
  pdf: {
    label: 'PDF document',
    maxBytes: 20 * MB,
    exts: ['pdf'],
    mimePrefixes: ['application/pdf'],
  },
  // Legacy .doc binary is intentionally NOT accepted — only modern .docx, which
  // mammoth can parse. Rejecting .doc avoids a confusing "import succeeded but
  // body is empty" failure.
  docx: {
    label: 'Word document',
    maxBytes: 20 * MB,
    exts: ['docx'],
    mimePrefixes: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
  },
};

/** Build the `accept` attribute value for an <input type=file>, e.g.
 *  ".jpg,.jpeg,.png,image/*". */
export function acceptAttr(kind: UploadKind): string {
  const lim = UPLOAD_LIMITS[kind];
  const dotExts = lim.exts.map((e) => `.${e}`);
  // Include MIME types too so OS file pickers filter reliably cross-platform.
  const mimes =
    kind === 'pdf' || kind === 'docx'
      ? lim.mimePrefixes.slice()
      : ['image/*'];
  return [...new Set([...dotExts, ...mimes])].join(',');
}

export interface ValidationError {
  ok: false;
  message: string;
}
export interface ValidationOk {
  ok: true;
}
export type ValidationResult = ValidationOk | ValidationError;

/** Validate a File against a kind's limits. Returns a friendly error message. */
export function validateUpload(file: File, kind: UploadKind): ValidationResult {
  const lim = UPLOAD_LIMITS[kind];

  if (file.size === 0) {
    return { ok: false, message: 'That file is empty.' };
  }
  if (file.size > lim.maxBytes) {
    return {
      ok: false,
      message: `${lim.label} is too large (${formatBytes(file.size)}). The limit is ${formatBytes(lim.maxBytes)}.`,
    };
  }

  // Extension check (case-insensitive).
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  if (!ext || !lim.exts.includes(ext)) {
    const allowed = lim.exts.map((e) => `.${e}`).join(', ');
    return {
      ok: false,
      message: `${lim.label} must be one of: ${allowed}.`,
    };
  }

  // MIME check: for image kinds, require an image/* type; for docs, trust the
  // extension if the browser didn't supply a MIME (some Windows setups send an
  // empty or generic octet-stream type for .docx).
  if (lim.mimePrefixes.length && file.type) {
    const mimeOk = lim.mimePrefixes.some((p) => file.type.startsWith(p));
    if (!mimeOk) {
      return {
        ok: false,
        message: `${lim.label} looks like the wrong type (${file.type || 'unknown'}).`,
      };
    }
  }

  return { ok: true };
}

/** Format bytes as e.g. "3.4 MB" / "800 KB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}
