export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Non-secure contexts and denied permissions can require the fallback.
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  try {
    textarea.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

/**
 * Copies text that is still being produced (e.g. fetched). The clipboard write
 * starts synchronously with a Promise-backed ClipboardItem so Safari keeps the
 * click's user activation; otherwise, or when that write is refused, it falls
 * back to `copyText` with the same text. Never throws.
 */
export async function copyTextAsync(getText: () => Promise<string>): Promise<boolean> {
  const textPromise = getText();
  textPromise.catch(() => {});

  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    const blobPromise = textPromise.then((text) => new Blob([text], { type: "text/plain" }));
    blobPromise.catch(() => {});
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blobPromise })]);
      return true;
    } catch {
      // Fall through: the write was refused or the text could not be produced.
    }
  }

  try {
    return await copyText(await textPromise);
  } catch {
    return false;
  }
}
