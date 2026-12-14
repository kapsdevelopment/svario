import { scaleValueLabel, type QuestionScaleVariant, type ScaleValue } from '../../../domain/surveys/survey';

type SurveyScaleInputProps = {
  disabled: boolean;
  name: string;
  onChange: (value: ScaleValue) => void;
  prompt: string;
  required?: boolean;
  selectedValue: ScaleValue | null;
  values: ScaleValue[];
  variant: QuestionScaleVariant | null;
};

const scaleClasses = {
  buttons: 'likert',
  stars: 'star-rating',
  nps: 'nps-scale',
};

export function SurveyScaleInput({
  disabled,
  name,
  onChange,
  prompt,
  required,
  selectedValue,
  values,
  variant,
}: SurveyScaleInputProps) {
  const className = scaleClasses[variant ?? 'buttons'];
  const ratings = values.filter((value): value is number => typeof value === 'number');
  const optOut = values.find((value) => typeof value === 'string');

  return (
    <fieldset className={className}>
      <legend className="sr-only">{prompt}</legend>
      <div className={`${className}__options`}>
        {ratings.map((value) => {
          const isSelected = variant === 'stars'
            ? typeof selectedValue === 'number' && value <= selectedValue
            : variant === 'nps' && value === selectedValue;
          return (
            <label className={isSelected ? 'is-selected' : undefined} key={value}>
              <input
                type="radio"
                name={name}
                value={value}
                checked={selectedValue === value}
                disabled={disabled}
                required={required}
                onChange={() => onChange(value)}
              />
              {variant === 'stars' ? (
                <>
                  <span aria-hidden="true">★</span>
                  <span className="sr-only">{value} av 5 stjerner</span>
                </>
              ) : <span>{value}</span>}
            </label>
          );
        })}
      </div>
      {variant === 'nps' ? (
        <div className="nps-scale__legend" aria-hidden="true">
          <span>Lite sannsynlig</span>
          <span>Svært sannsynlig</span>
        </div>
      ) : null}
      {optOut ? (
        <label className="scale-opt-out">
          <input
            type="radio"
            name={name}
            value={optOut}
            checked={selectedValue === optOut}
            disabled={disabled}
            required={required}
            onChange={() => onChange(optOut)}
          />
          <span>{scaleValueLabel(optOut)}</span>
        </label>
      ) : null}
    </fieldset>
  );
}
