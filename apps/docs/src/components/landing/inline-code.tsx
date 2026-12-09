import { Fragment } from "react";

export function InlineCode({ text }: { text: string }) {
  return text.split("`").map((part, index) =>
    index % 2 === 1 ? (
      <code
        key={index}
        className="rounded-[5px] bg-fd-accent px-1 py-px font-mono text-[0.86em] text-fd-foreground"
      >
        {part}
      </code>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    ),
  );
}
