import { wordCloudModeLabels, type WordCloudMode } from '../../domain/surveys/survey';

type Props = {
  mode: WordCloudMode;
  disabled: boolean;
  onChange: (mode: WordCloudMode) => void;
};

export function WordCloudModeSwitch({ mode, disabled, onChange }: Props) {
  return (
    <div className="visual-switch" role="group" aria-label="Visning i ordskyen">
      {(['answers', 'words'] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={mode === value}
          disabled={disabled}
          onClick={() => { if (mode !== value) onChange(value); }}
        >
          {wordCloudModeLabels[value]}
        </button>
      ))}
    </div>
  );
}
