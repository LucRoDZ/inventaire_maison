'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useId, useState } from 'react';

interface PasswordInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  name?: string;
  describedBy?: string;
}

/**
 * Password field with an eye button that shows or hides what is typed. The button sits outside
 * the label, so the field keeps its name (« Mot de passe ») alone.
 */
export function PasswordInput({
  label,
  value,
  onChange,
  autoComplete,
  name,
  describedBy,
}: PasswordInputProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-label">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          name={name}
          className="tap-target border-line text-ink w-full rounded-xl border bg-white pr-12 pl-3 text-base"
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={describedBy}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          className="tap-target text-indigo-mid hover:bg-lavender absolute top-1/2 right-0 flex -translate-y-1/2 items-center justify-center rounded-xl"
          aria-label={visible ? 'Masquer la saisie' : 'Afficher la saisie'}
          aria-pressed={visible}
          aria-controls={id}
          onClick={() => setVisible((v) => !v)}
        >
          <Icon size={20} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
