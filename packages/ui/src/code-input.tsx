'use client';

import { useState, type ComponentProps } from 'react';
import { cn } from './cn';

type CodeInputProps = Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'maxLength'> & {
  value: string;
  onChange: (code: string) => void;
  length?: number;
};

/**
 * Boxes for a one-time code, drawn over one real input. Six separate inputs would break pasting,
 * the phone's "fill in the code" button and screen readers.
 */
export function CodeInput({ value, onChange, length = 6, className, ...props }: CodeInputProps) {
  const [focused, setFocused] = useState(false);
  const active = focused ? Math.min(value.length, length - 1) : -1;
  // Codes get copied with spaces or a dash in them
  const change = (text: string) => onChange(text.replace(/\D/g, '').slice(0, length));

  return (
    <div className={cn('group relative', className)}>
      <input
        {...props}
        value={value}
        onChange={(event) => change(event.target.value)}
        onPaste={(event) => {
          // Pasting means a new code, even when an old one fills the boxes
          event.preventDefault();
          change(event.clipboardData.getData('text'));
        }}
        onFocus={(event) => {
          setFocused(true);
          props.onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          props.onBlur?.(event);
        }}
        onSelect={(event) => {
          // The caret cannot be seen, so it stays after the last digit
          const { selectionStart, selectionEnd, value: text } = event.currentTarget;
          if (selectionStart === selectionEnd && selectionEnd !== text.length) {
            event.currentTarget.setSelectionRange(text.length, text.length);
          }
        }}
        inputMode="numeric"
        autoComplete="one-time-code"
        // 16px, or iPhones zoom in on focus
        className="absolute inset-0 w-full cursor-text text-base opacity-0"
      />
      <div aria-hidden="true" className="pointer-events-none flex gap-2 sm:gap-2.5">
        {Array.from({ length }, (_, index) => (
          <span
            key={index}
            className={cn(
              'grid h-16 flex-1 place-items-center rounded-control border-[1.5px] border-input bg-background text-[1.75rem] font-bold',
              'group-has-aria-invalid:border-destructive group-has-aria-invalid:ring-1 group-has-aria-invalid:ring-destructive',
              // Red after a wrong code too: one green box would look like one right digit
              index === active &&
                'outline-2 -outline-offset-2 outline-ring group-has-aria-invalid:outline-destructive',
            )}
          >
            {value[index]}
          </span>
        ))}
      </div>
    </div>
  );
}
