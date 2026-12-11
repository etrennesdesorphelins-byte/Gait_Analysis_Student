// 出力ファイル名の安全化（要件 §4：ファイル名は安全な文字へ置換）。日本語は保持する。

const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

export function safeFilePart(s: string, maxLength = 40): string {
  const cleaned = s
    .normalize('NFC')
    .replace(FORBIDDEN, '_')
    .replace(/[\s　]+/g, '_')
    .replace(/^\.+/, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  // サロゲートペアを壊さないよう、コードポイント単位で切り詰める
  return [...cleaned].slice(0, maxLength).join('') || '未入力';
}

export function reportFileName(studentId: string, name: string, ext = 'pdf'): string {
  return `歩行解析レポート_${safeFilePart(studentId)}_${safeFilePart(name)}.${ext}`;
}
