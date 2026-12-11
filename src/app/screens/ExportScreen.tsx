// R09：PDF の作成と保存（共有シート／ダウンロード）。学生が明示的に操作した場合のみ保存する。
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TrialAnalysis } from '../../analysis/trialAnalysis';
import { missingGlyphs } from '../../export/pdfFonts';
import { buildReport } from '../../export/report';
import { canShareFile, downloadBlob, shareFile } from '../../export/saveBlob';
import type { Condition } from '../../domain/types';
import { trialAnalysisFor } from '../analysis';
import { CONDITIONS, resolveCalibration, validateStudent, type AppState } from '../state';

export function ExportScreen({ state, onRunning }: { state: AppState; onRunning: (b: boolean) => void }) {
  const results = useMemo(() => ({ comfortable: trialAnalysisFor(state, 'comfortable'), slow: trialAnalysisFor(state, 'slow') }), [state]);
  const student = validateStudent(state.student);
  const blockers = [...student.errors, ...CONDITIONS.map((c) => results[c].error).filter((e): e is string => !!e)];
  const warnings = CONDITIONS.flatMap((c) => (resolveCalibration(state, c).mPerPx === null ? [`${c === 'comfortable' ? '快適速度' : '低速度'}の距離補正が未完了のため、距離・速度は「—」になります。`] : []));
  const [skeleton, setSkeleton] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ file: File; pages: number; ms: number } | null>(null);
  const urlRef = useRef<string | null>(null);

  // 入力が変わったら作成済み PDF は古くなるため破棄
  useEffect(() => {
    setMade(null);
  }, [state, skeleton]);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const generate = async () => {
    setError(null);
    const missing = await missingGlyphs(`${state.student.id}${state.student.name}`);
    if (missing.length && !confirm(`次の文字は PDF のフォントにないため正しく表示されません：${missing.join(' ')}\n代わりの字に変えるには「学生情報」で修正してください。このまま作成しますか？`)) return;
    onRunning(true);
    const t0 = performance.now();
    try {
      const analyses = { comfortable: results.comfortable.analysis!, slow: results.slow.analysis! } as Record<Condition, TrialAnalysis>;
      const out = await buildReport({ state, analyses, skeletonPhotos: skeleton, now: new Date(), onProgress: setProgress });
      const file = new File([out.bytes as Uint8Array<ArrayBuffer>], out.fileName, { type: 'application/pdf' });
      setMade({ file, pages: out.pages, ms: performance.now() - t0 });
    } catch (e) {
      setError(`PDF を作成できませんでした：${(e as Error).message}`);
    } finally {
      setProgress(null);
      onRunning(false);
    }
  };

  const open = () => {
    if (!made) return;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = URL.createObjectURL(made.file);
    window.open(urlRef.current, '_blank', 'noopener');
  };

  return (
    <section className="screen">
      <h2>8. PDF の作成・保存</h2>
      <div className="card">
        <h3>解析資料（PDF）</h3>
        <p className="muted">
          学籍番号・氏名入りの日本語 PDF を、この端末内で作成します（外部へは送信しません）。内容：解析情報と時間距離因子、関節角度グラフ、代表値・歩行相・品質と限界、各条件の連続写真（0〜100%）・イベント画像・身長補正画像。
        </p>
        {blockers.length > 0 ? (
          <>
            <p className="msg error">次の項目が未完了のため、PDF を作成できません。</p>
            <ul className="msg error todo">
              {blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </>
        ) : (
          <>
            {warnings.map((w) => (
              <p key={w} className="msg warn">
                {w}
              </p>
            ))}
            <label className="check">
              <input type="checkbox" checked={skeleton} onChange={(e) => setSkeleton(e.target.checked)} disabled={!!progress} />
              <span>骨格を重ねた連続写真のページも追加する（骨格なしの写真は常に掲載）</span>
            </label>
            {progress ? (
              <p className="msg">{progress}</p>
            ) : (
              <div className="actions start">
                <button type="button" className="btn primary" onClick={() => void generate()}>
                  {made ? 'PDF を作り直す' : 'PDF を作成'}
                </button>
              </div>
            )}
          </>
        )}
        {error && <p className="msg error">{error}</p>}
        {made && (
          <div className="made">
            <p>
              <strong>{made.file.name}</strong>
              <br />
              {made.pages} ページ・{(made.file.size / 1e6).toFixed(2)} MB・作成 {(made.ms / 1000).toFixed(1)} 秒
            </p>
            <div className="row-actions">
              {canShareFile(made.file) && (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() =>
                    void shareFile(made.file).catch((e: Error) => setError(`共有できませんでした：${e.message}。「ダウンロード」を使ってください。`))
                  }
                >
                  共有（「ファイル」に保存）
                </button>
              )}
              <button type="button" className="btn" onClick={() => downloadBlob(made.file, made.file.name)}>
                ダウンロード
              </button>
              <button type="button" className="btn secondary" onClick={open}>
                開いて確認
              </button>
            </div>
            <p className="muted">
              iPad では「共有」→「"ファイル"に保存」で保存できます。保存先は大学の指示に従ってください。保存したファイルは、このアプリの「全消去」では消えません。不要になったら「ファイル」アプリで削除してください。
            </p>
          </div>
        )}
      </div>
      <div className="card">
        <h3>CSV・PNG・JSON の保存</h3>
        <p className="muted">この版では未対応です（次の版で追加予定）。</p>
      </div>
    </section>
  );
}
