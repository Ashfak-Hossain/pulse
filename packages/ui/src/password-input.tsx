'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useState, type ComponentProps } from 'react';
import { cn } from './cn';
import { Input } from './input';

/** A password box with a button that shows what was typed. */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;

  return (
    <div className="relative">
      <Input
        {...props}
        type={shown ? 'text' : 'password'}
        // While it is shown, some browsers send the text of a normal box to a spelling service
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        className={cn('pr-13', className)}
      />
      <button
        type="button"
        aria-label={shown ? 'Hide password' : 'Show password'}
        onClick={() => setShown(!shown)}
        className="absolute inset-y-0 right-0 grid w-12 cursor-pointer place-items-center rounded-control text-muted-foreground hover:text-foreground"
      >
        <Icon aria-hidden="true" className="size-5" />
      </button>
    </div>
  );
}
