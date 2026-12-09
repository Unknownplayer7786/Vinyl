/**
 * Clipboard writes that tell the truth.
 *
 * `navigator.clipboard.writeText` rejects with NotAllowedError whenever the page
 * is not a secure context, is embedded in a sandboxed iframe, or the user has not
 * granted clipboard-write — which is exactly the situation on mobile Safari and
 * Chrome-on-Android in the wild. Two call sites did this:
 *
 *     navigator.clipboard?.writeText(shareUrl); toast('Link copied', 'success');
 *
 * The optional chain only guards a *missing* clipboard, not a rejecting one, so
 * the promise rejected unhandled (an uncaught error in the page) while the toast
 * still claimed the link had been copied. The batch-8 device matrix caught it on
 * every touch profile.
 *
 * This helper never claims success it cannot prove: it tries the async Clipboard
 * API, then the legacy `execCommand('copy')` path, and returns whether the text
 * really reached the clipboard.
 */
export async function copyText(text: string): Promise<boolean> {
  if (!text) return false;

  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const clock = nav?.clipboard;
  if (clock && typeof clock.writeText === 'function') {
    try {
      await clock.writeText(text);
      return true;
    } catch {
      // Permission denied / insecure context / iframe: fall through to legacy.
    }
  }

  const doc = typeof document !== 'undefined' ? document : undefined;
  if (!doc || typeof doc.createElement !== 'function' || typeof doc.execCommand !== 'function') return false;

  let area: HTMLTextAreaElement | null = null;
  try {
    area = doc.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.setAttribute('aria-hidden', 'true');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.left = '-1000px';
    area.style.opacity = '0';
    doc.body.appendChild(area);
    area.select();
    try {
      area.setSelectionRange(0, text.length);
    } catch {
      // iOS Safari ignores selection ranges on readonly fields.
    }
    return doc.execCommand('copy') === true;
  } catch {
    return false;
  } finally {
    if (area && area.parentNode) area.parentNode.removeChild(area);
  }
}

/** Copies and reports honestly — the shape every call site needs. */
export async function copyTextWithToast(text: string, okMessage = 'Link copied'): Promise<boolean> {
  const ok = await copyText(text);
  const { toast } = await import('../state/toast');
  toast(ok ? okMessage : 'Could not copy — copy it from the address bar instead', ok ? 'success' : 'error');
  return ok;
}
