/**
 * Hand the user a file. The link has to be in the document when it is clicked: Safari ignores a click on a link that is
 * not (found by running the browser tests in WebKit; "Save file" in the editor silently did nothing there).
 */
export function downloadText(filename: string, text: string | Uint8Array, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
