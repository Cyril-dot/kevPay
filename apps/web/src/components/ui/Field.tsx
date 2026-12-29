"use client";

import { useId, useState } from "react";
import { EyeToggle } from "./EyeToggle";

/**
 * Text input with a visible label and inline error.
 *
 * Placeholder-as-label is banned: it vanishes on focus, fails
 * for screen readers, and leaves the user guessing what they
 * typed into. Contrast on the label, the input text, the
 * placeholder and the error all pass AA against the chalk
 * background.
 */
export function Field({
  label,
  type = "text",
  name,
  hint,
  autoComplete,
  required,
  defaultValue,
  value,
  onChange,
  placeholder,
  min,
  max,
  step,
}: {
  label: string;
  type?: string;
  name: string;
  hint?: string;
  autoComplete?: string;
  required?: boolean;
  defaultValue?: string;
  /** Controlled mode: pass value + onChange and every keystroke
      reaches the parent live (used by the signup draft). */
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  min?: string;
  max?: string;
  step?: string;
}) {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const isPassword = type === "password";
  const [showPassword, setShowPassword] = useState(false);

  const input = (
    <input
      id={id}
      name={name}
      type={isPassword ? (showPassword ? "text" : "password") : type}
      required={required}
      autoComplete={autoComplete}
      defaultValue={defaultValue}
      value={value}
      onChange={onChange ? (e) => onChange(e.target.value) : undefined}
      placeholder={placeholder}
      min={min}
      max={max}
      step={step}
      aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
      aria-invalid={error ? true : undefined}
      onBlur={(e) => {
        if (required && !e.target.value) setError(`${label} is required`);
        else if (type === "email" && e.target.value && !e.target.value.includes("@"))
          setError("Enter a valid email address");
        else setError(null);
      }}
      className={`w-full min-w-0 px-3.5 py-3 bg-white border-2 rounded-xl text-[0.93rem] text-[#111827] placeholder:text-[#9ca3af] focus:border-[#D92D20] focus:ring-4 focus:ring-[#D92D20]/15 outline-none transition ${error ? "border-[#E5484D]" : "border-[#e5e7eb]"} ${isPassword ? "pr-11" : ""}`}
    />
  );

  return (
    <div className="grid gap-1.5 min-w-0">
      <label htmlFor={id} className="type-label text-[0.82rem] text-[#111827]">
        {label}
      </label>
      {isPassword ? (
        <div className="relative">
          {input}
          <EyeToggle
            visible={showPassword}
            onToggle={() => setShowPassword((v) => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#4b5563] hover:text-[#111827]"
          />
        </div>
      ) : (
        input
      )}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-[0.76rem] text-[#4b5563]">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} className="text-[0.76rem] text-[#C62F35]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
