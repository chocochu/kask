import type { SVGProps } from "react";

export const brand = {
  copper: "#C2571A",
  ink: "#14120F",
  paper: "#ECE7E1",
  muted: "#A39A90",
  rule: "#2B2724",
  accent: "#F0904F",
} as const;

export const markPath =
  "M9.5 2H11.5V30H9.5Q2 16 9.5 2ZM13.5 2H21.49L13.5 14.18ZM13.5 30H21.49L13.5 17.82ZM14.7 16L23.11 3.18Q29.39 16 23.11 28.82Z";

export function KaskMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true" {...props}>
      <path d={markPath} />
    </svg>
  );
}

interface OgCardProps {
  title: string;
  description?: string;
  section?: string;
}

export function OgCard({ title, description, section }: OgCardProps) {
  return (
    <div
      style={{
        display: "flex",
        width: "100%",
        height: "100%",
        backgroundColor: brand.ink,
        color: brand.paper,
        padding: "72px 80px",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
          <span style={{ fontSize: "40px", fontWeight: 600, letterSpacing: "-0.02em" }}>kask</span>
          {section ? (
            <span style={{ fontSize: "40px", color: brand.muted, marginLeft: "4px" }}>
              / {section}
            </span>
          ) : null}
        </div>
        <div style={{ display: "flex", alignItems: "flex-end", marginTop: "auto", gap: "64px" }}>
          <div style={{ display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0 }}>
            <p
              style={{
                margin: 0,
                fontSize: title.length > 40 ? "60px" : "72px",
                fontWeight: 600,
                lineHeight: 1.08,
                letterSpacing: "-0.035em",
              }}
            >
              {title}
            </p>
            {description ? (
              <p
                style={{
                  margin: 0,
                  marginTop: "24px",
                  fontSize: "28px",
                  lineHeight: 1.4,
                  color: brand.muted,
                  lineClamp: 3,
                }}
              >
                {description}
              </p>
            ) : null}
          </div>
          <svg
            width="200"
            height="200"
            viewBox="0 0 32 32"
            fill={brand.copper}
            style={{ flexShrink: 0 }}
          >
            <path d={markPath} />
          </svg>
        </div>
        <div
          style={{
            display: "flex",
            marginTop: "48px",
            paddingTop: "24px",
            borderTop: `2px solid ${brand.rule}`,
            fontSize: "24px",
            color: brand.muted,
          }}
        >
          <span style={{ color: brand.accent }}>kask.chocology.dev</span>
          <span style={{ marginLeft: "auto" }}>Local-first Agent Skills</span>
        </div>
      </div>
    </div>
  );
}
