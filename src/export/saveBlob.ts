// iPad Safari を含むブラウザでの明示的なファイル保存（技術提案 §9）。共有は学生が明示操作した場合のみ。

export function canShareFile(file: File): boolean {
  try {
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/** 共有シート（iPad では「"ファイル"に保存」を選べる）。キャンセルは false。 */
export async function shareFile(file: File): Promise<boolean> {
  try {
    await navigator.share({ files: [file] });
    return true;
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return false;
    throw e;
  }
}

/** a[download] による保存。iPad Safari ではダウンロード確認→「ファイル」アプリのダウンロードへ保存される。 */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Safari はクリック直後に解放するとダウンロードが失敗することがあるため遅延解放
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
