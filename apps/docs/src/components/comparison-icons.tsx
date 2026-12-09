interface MarkProps {
  label?: string;
}

export function Yes({ label }: MarkProps) {
  return (
    <span className="inline-flex items-center gap-1.5 text-fd-foreground whitespace-nowrap">
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-label={label ? undefined : "Yes"}
        aria-hidden={label ? true : undefined}
        className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
      >
        <polyline points="4.5 10.5 8.5 14.5 15.5 6" />
      </svg>
      {label ? <span className="text-xs text-fd-muted-foreground">{label}</span> : null}
    </span>
  );
}

export function No({ label }: MarkProps) {
  return (
    <span className="inline-flex items-center gap-1.5 text-fd-muted-foreground whitespace-nowrap">
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-label={label ? undefined : "No"}
        aria-hidden={label ? true : undefined}
        className="size-4 shrink-0 opacity-55"
      >
        <line x1="6" y1="6" x2="14" y2="14" />
        <line x1="14" y1="6" x2="6" y2="14" />
      </svg>
      {label ? <span className="text-xs">{label}</span> : null}
    </span>
  );
}

export function Partial({ label }: MarkProps) {
  return (
    <span className="inline-flex items-center gap-1.5 text-fd-muted-foreground whitespace-nowrap">
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-label={label ? undefined : "Partial"}
        aria-hidden={label ? true : undefined}
        className="size-4 shrink-0 text-fd-primary"
      >
        <line x1="5" y1="10" x2="15" y2="10" />
      </svg>
      {label ? <span className="text-xs">{label}</span> : null}
    </span>
  );
}
