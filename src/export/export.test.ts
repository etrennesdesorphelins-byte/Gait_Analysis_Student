import { describe, expect, it } from 'vitest';
import { reportFileName, safeFilePart } from './filename';
import { wrapText } from './textWrap';

describe('filename', () => {
  it('学籍番号の先頭ゼロと日本語を保持', () => {
    expect(reportFileName('0012345', '山田 太郎')).toBe('歩行解析レポート_0012345_山田_太郎.pdf');
  });
  it('禁止文字・制御文字・全角空白を置換', () => {
    expect(safeFilePart('a/b\\c:d*e?f"g<h>i|j')).toBe('a_b_c_d_e_f_g_h_i_j');
    expect(safeFilePart('山田　花子\n')).toBe('山田_花子');
    expect(safeFilePart('..secret')).toBe('secret');
  });
  it('空は「未入力」、サロゲートペアを壊さず切り詰め', () => {
    expect(safeFilePart('   ')).toBe('未入力');
    const s = safeFilePart('𠮷'.repeat(50), 3);
    expect(s).toBe('𠮷𠮷𠮷');
  });
});

describe('wrapText', () => {
  const measure = (s: string) => [...s].length; // 1文字=幅1
  it('幅で折り返す', () => {
    expect(wrapText('あいうえおかきくけこ', 4, measure)).toEqual(['あいうえ', 'おかきく', 'けこ']);
  });
  it('行頭禁則（句点を前行へ）', () => {
    expect(wrapText('あいうえ。おか', 4, measure)).toEqual(['あいうえ。', 'おか']);
  });
  it('行末禁則（開き括弧を次行へ）', () => {
    expect(wrapText('あいう（えお）', 4, measure)).toEqual(['あいう', '（えお）']);
  });
  it('改行を保持', () => {
    expect(wrapText('あ\nい', 10, measure)).toEqual(['あ', 'い']);
  });
});
