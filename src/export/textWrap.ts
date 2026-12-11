// 日本語テキストの折り返し（簡易禁則）。幅の計測関数を受け取る純粋関数。

const NO_LINE_START = new Set([...'、。，．・：；？！）」』】〕〉》ー～ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ%）],.:;!?']);
const NO_LINE_END = new Set([...'（「『【〔〈《([']);

export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const chars = [...para];
    let line = '';
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i]!;
      const next = line + c;
      if (line && measure(next) > maxWidth) {
        // 行頭禁則：c を前の行に追い込む（1文字まで許容）
        if (NO_LINE_START.has(c)) {
          out.push(next);
          line = '';
          continue;
        }
        // 行末禁則：直前文字が開き括弧なら次行へ送る
        const last = [...line].at(-1)!;
        if (NO_LINE_END.has(last) && [...line].length > 1) {
          out.push([...line].slice(0, -1).join(''));
          line = last + c;
          continue;
        }
        out.push(line);
        line = c;
      } else {
        line = next;
      }
    }
    out.push(line);
  }
  return out;
}
