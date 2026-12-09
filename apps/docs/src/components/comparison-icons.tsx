import type { ReactNode } from "react";

interface MarkProps {
  label?: string;
}

interface MarkShellProps extends MarkProps {
  name: string;
  className: string;
  children: ReactNode;
}

function Mark({ name, label, className, children }: MarkShellProps) {
  return (
    <span className="whitespace-nowrap">
      <svg
        role="img"
        aria-label={name}
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`inline-block size-4 align-[-0.2em] ${className}`}
      >
        {children}
      </svg>
      {label ? <span className="ms-1.5 text-[13px] text-fd-muted-foreground">{label}</span> : null}
    </span>
  );
}

export function Yes({ label }: MarkProps) {
  return (
    <Mark name="Yes" label={label} className="text-fd-primary">
      <path d="M4.5 10.5 8.5 14.5 15.5 6" strokeWidth="2.2" />
    </Mark>
  );
}

export function No({ label }: MarkProps) {
  return (
    <Mark name="No" label={label} className="text-fd-muted-foreground opacity-50">
      <path d="M6.5 6.5l7 7M13.5 6.5l-7 7" strokeWidth="1.8" />
    </Mark>
  );
}

export function Partial({ label }: MarkProps) {
  return (
    <Mark name="Partial" label={label} className="text-fd-muted-foreground">
      <path d="M5.5 10h9" />
    </Mark>
  );
}
