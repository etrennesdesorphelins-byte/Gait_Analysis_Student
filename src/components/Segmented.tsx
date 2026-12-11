// 選択肢ボタン群。隠したラジオ＋label 方式は iPad Safari でタップが反映されない例があるため、
// 通常の button（role="radio"）で実装する。
export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  className = '',
}: {
  label: string;
  options: readonly { value: T; text: string }[];
  value: T | null | undefined;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={`segmented ${className}`}>
      <div className="seg-legend">{label}</div>
      <div className="seg-options" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            className={`seg ${value === o.value ? 'on' : ''}`}
            onClick={() => onChange(o.value)}
          >
            {o.text}
          </button>
        ))}
      </div>
    </div>
  );
}
