import { useId, useRef, useState } from 'react';
import ColorField from './ColorField';
import { defaultModelSolderMaskColor } from './assembly/model-board-display';

export default function SolderMaskColorField({
  value,
  defaultValue,
  disabled,
  onChange,
}: {
  value: string;
  defaultValue: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const composing = useRef(false);
  const [text, setText] = useState<string>();
  function accept(next: string) {
    setText(undefined);
    if (next !== value) onChange(next);
  }
  return (
    <div
      className="model-board-mask-color"
      role="group"
      aria-labelledby={id}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
    >
      <span id={id} className="model-board-mask-label">
        Solder mask
      </span>
      <ColorField
        label="Solder mask color"
        hexLabel="HEX color"
        value={value.toUpperCase()}
        text={text}
        disabled={disabled}
        composing={composing}
        green={defaultModelSolderMaskColor}
        resetDisabled={value === defaultValue}
        onReset={() => accept(defaultValue)}
        onEdit={setText}
        onChange={accept}
        onCancel={() => setText(undefined)}
      />
    </div>
  );
}
