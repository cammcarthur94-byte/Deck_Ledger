import {useEffect, useState, type InputHTMLAttributes, type Ref} from 'react';

interface CommitNumberInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> {
  value: number;
  onCommit: (nextValue: number) => void;
  integer?: boolean;
  min?: number;
  blankWhenZero?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}

/**
 * Controlled-on-blur numeric input for inline table cells.
 * Lets users type decimals like "0.02" freely and commits only on Enter or blur
 * when the numeric value actually changed—preventing per-keystroke save & toast spam.
 */
export function CommitNumberInput({
  value,
  onCommit,
  integer = false,
  min = 0,
  blankWhenZero = false,
  inputRef,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}: CommitNumberInputProps) {
  const formatDisplay = (v: number) => (blankWhenZero && v <= 0 ? '' : String(v));
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatDisplay(value));

  useEffect(() => {
    if (!focused) {
      setDraft(blankWhenZero && value <= 0 ? '' : String(value));
    }
  }, [value, focused, blankWhenZero]);

  const commitDraft = () => {
    const raw = draft.trim();
    if (blankWhenZero && raw === '') {
      setDraft('');
      if (value !== 0) {
        onCommit(0);
      }
      return;
    }
    const parsed = integer ? Number.parseInt(raw, 10) : Number.parseFloat(raw);
    const safe = Number.isFinite(parsed) ? Math.max(min, parsed) : min;
    setDraft(blankWhenZero && safe <= 0 ? '' : String(safe));
    if (safe !== value) {
      onCommit(safe);
    }
  };

  return (
    <input
      ref={inputRef}
      type="number"
      min={min}
      value={draft}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => {
        setFocused(false);
        commitDraft();
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(String(value));
          setFocused(false);
          e.currentTarget.blur();
        }
        onKeyDown?.(e);
      }}
      {...rest}
    />
  );
}
