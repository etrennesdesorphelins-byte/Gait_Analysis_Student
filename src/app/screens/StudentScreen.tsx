// R01：学籍番号・氏名・身長、撮影説明・同意。
import { useEffect, useState } from 'react';
import { missingGlyphs } from '../../export/pdfFonts';
import { parseHeight, type AppState, type Action } from '../state';

export function StudentScreen({ state, dispatch, onNext }: { state: AppState; dispatch: React.Dispatch<Action>; onNext: () => void }) {
  const st = state.student;
  const h = parseHeight(st.heightText);
  const [missing, setMissing] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      missingGlyphs(st.id + st.name)
        .then((m) => alive && setMissing(m))
        .catch(() => alive && setMissing([]));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [st.id, st.name]);

  const set = (patch: Partial<typeof st>) => dispatch({ type: 'student', patch });

  return (
    <section className="screen">
      <h2>1. 学生情報と撮影の確認</h2>
      <div className="card form">
        <label className="field">
          <span>学籍番号</span>
          {/* 文字列として扱う（先頭ゼロを保持） */}
          <input type="text" inputMode="text" autoComplete="off" autoCapitalize="off" spellCheck={false} value={st.id} onChange={(e) => set({ id: e.target.value })} />
        </label>
        <label className="field">
          <span>氏名</span>
          <input type="text" autoComplete="off" value={st.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span>身長（m）</span>
          <input type="text" inputMode="decimal" autoComplete="off" placeholder="例：1.70" value={st.heightText} onChange={(e) => set({ heightText: e.target.value })} />
        </label>
        {st.heightText && h.error && <p className="msg error">{h.error}</p>}
        {h.warning && <p className="msg warn">{h.warning}</p>}
        {missing.length > 0 && (
          <p className="msg warn">
            次の文字はPDF用フォントに含まれていないため、PDFで表示できません：{missing.join(' ')}。PDF出力前に表記を確認してください。
          </p>
        )}
      </div>

      <div className="card">
        <h3>撮影のしかた（要点）</h3>
        <ul className="guide">
          <li>快適速度と低速度の2本を、同じ側・同じカメラ位置・高さ・倍率・歩行線・靴で撮影します。</li>
          <li>カメラは固定し、真横から撮影します。頭頂から足部まで全身が画面に入り、床が水平に写るようにします。カメラの追従・超広角・ズームの変更は避けます。</li>
          <li>通常撮影（60 fps 推奨、30 fps 可）。スロー・タイムラプスは使いません。</li>
          <li>加速・減速の区間を設け、歩行路の中央で2〜3周期が写るようにします（動画は5〜15秒程度）。</li>
          <li>低速度は快適速度のおよそ50〜60%を目標にします（歩幅や歩行率は指定しません）。</li>
        </ul>
      </div>

      <div className="card">
        <h3>個人情報について</h3>
        <ul className="guide">
          <li>動画・氏名・解析結果はこの端末のブラウザ内だけで処理され、外部へ送信されません。</li>
          <li>作業中のデータは保存されません。タブを閉じる・再読み込みすると消えます。必要な結果は最後に明示的に保存してください。</li>
          <li>保存したPDF等は端末に残ります。提出は大学の指定する提出先へ行い、不要になったファイルは自分で削除してください。</li>
        </ul>
        <label className="check">
          <input type="checkbox" checked={st.consent} onChange={(e) => set({ consent: e.target.checked })} />
          <span>本人の同意のもとで撮影し、背景に他の人が映り込んでいないことを確認しました。上記の取り扱いを理解しました。</span>
        </label>
      </div>

      <div className="actions">
        <button type="button" className="btn primary" onClick={onNext}>
          次へ：動画の選択
        </button>
      </div>
    </section>
  );
}
