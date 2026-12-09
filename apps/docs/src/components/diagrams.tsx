export function BeforeAfterDiagram() {
  return (
    <figure className="not-prose my-6 overflow-hidden rounded-xl border border-fd-border bg-fd-card/70">
      <div className="overflow-x-auto p-5 sm:p-6">
        <svg
          role="img"
          aria-label="Comparison showing global skill installs without kask versus kask's quiet local library with per-project pinned activation."
          viewBox="0 0 780 264"
          className="h-auto w-full min-w-[600px]"
        >
          <defs>
            <marker
              id="ba-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--color-fd-muted-foreground)" />
            </marker>
            <marker
              id="ba-arrow-brand"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--color-fd-primary)" />
            </marker>
          </defs>

          {/* Left side: Without kask */}
          <rect
            x="12"
            y="14"
            width="362"
            height="236"
            rx="12"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-border)"
            strokeWidth="1.25"
          />
          <text
            x="30"
            y="40"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            TYPICAL GLOBAL INSTALL
          </text>
          <text
            x="30"
            y="60"
            fill="var(--color-fd-foreground)"
            fontSize="13.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            One shared pile loaded into every project
          </text>

          <rect
            x="30"
            y="78"
            width="326"
            height="62"
            rx="8"
            fill="var(--color-fd-card)"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />
          <text
            x="44"
            y="100"
            fill="var(--color-fd-foreground)"
            fontSize="11.5"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            ~/.agents/skills/ (all 40+ skills active)
          </text>
          <text
            x="44"
            y="122"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            react · rust · ios · sql · figma · motion · ...
          </text>

          <line
            x1="120"
            y1="140"
            x2="120"
            y2="164"
            stroke="var(--color-fd-muted-foreground)"
            strokeWidth="1.25"
            strokeDasharray="3 3"
            markerEnd="url(#ba-arrow)"
          />
          <line
            x1="264"
            y1="140"
            x2="264"
            y2="164"
            stroke="var(--color-fd-muted-foreground)"
            strokeWidth="1.25"
            strokeDasharray="3 3"
            markerEnd="url(#ba-arrow)"
          />

          <rect
            x="30"
            y="168"
            width="156"
            height="64"
            rx="8"
            fill="var(--color-fd-card)"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />
          <text
            x="44"
            y="189"
            fill="var(--color-fd-foreground)"
            fontSize="11.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            Any repo
          </text>
          <text
            x="44"
            y="207"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            Noisy agent context;
          </text>
          <text
            x="44"
            y="222"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            updates hit every repo
          </text>

          <rect
            x="200"
            y="168"
            width="156"
            height="64"
            rx="8"
            fill="var(--color-fd-card)"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />
          <text
            x="214"
            y="189"
            fill="var(--color-fd-foreground)"
            fontSize="11.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            Extra tool folders
          </text>
          <text
            x="214"
            y="207"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            .claude .cline .trae
          </text>
          <text
            x="214"
            y="222"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            left behind or dangling
          </text>

          {/* Right side: With kask */}
          <rect
            x="398"
            y="14"
            width="370"
            height="236"
            rx="12"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-primary)"
            strokeOpacity="0.6"
            strokeWidth="1.5"
          />
          <text
            x="416"
            y="40"
            fill="var(--color-fd-primary)"
            fontSize="11"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            WITH KASK
          </text>
          <text
            x="416"
            y="60"
            fill="var(--color-fd-foreground)"
            fontSize="13.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            Quiet local library, exact per-project pins
          </text>

          <rect
            x="416"
            y="78"
            width="334"
            height="58"
            rx="8"
            fill="var(--color-fd-card)"
            stroke="var(--color-fd-primary)"
            strokeOpacity="0.45"
            strokeWidth="1.15"
          />
          <text
            x="430"
            y="100"
            fill="var(--color-fd-foreground)"
            fontSize="11.5"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            ~/.kask/ (passive library — inactive until used)
          </text>
          <text
            x="430"
            y="121"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            Immutable snapshots · browseable via CLI or MCP
          </text>

          <line
            x1="494"
            y1="136"
            x2="494"
            y2="164"
            stroke="var(--color-fd-primary)"
            strokeWidth="1.4"
            markerEnd="url(#ba-arrow-brand)"
          />
          <line
            x1="670"
            y1="136"
            x2="670"
            y2="164"
            stroke="var(--color-fd-primary)"
            strokeWidth="1.4"
            markerEnd="url(#ba-arrow-brand)"
          />

          <rect
            x="416"
            y="168"
            width="160"
            height="64"
            rx="8"
            fill="var(--color-fd-card)"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />
          <text
            x="430"
            y="189"
            fill="var(--color-fd-foreground)"
            fontSize="11.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            Project A (Web)
          </text>
          <text
            x="430"
            y="207"
            fill="var(--color-fd-primary)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            animate@v1 · react
          </text>
          <text
            x="430"
            y="222"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            .agents/skills-lock.json
          </text>

          <rect
            x="590"
            y="168"
            width="160"
            height="64"
            rx="8"
            fill="var(--color-fd-card)"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />
          <text
            x="604"
            y="189"
            fill="var(--color-fd-foreground)"
            fontSize="11.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            Project B (API)
          </text>
          <text
            x="604"
            y="207"
            fill="var(--color-fd-primary)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            sql-pack@v2 (--pack)
          </text>
          <text
            x="604"
            y="222"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            only detected adapters
          </text>
        </svg>
      </div>
      <figcaption className="border-t border-fd-border px-5 py-2.5 text-xs text-fd-muted-foreground">
        Think of <code className="font-mono">~/.kask/</code> like a local shelf of books: saving a
        skill doesn&apos;t open it in every workspace—you check out only the ones a project needs.
      </figcaption>
    </figure>
  );
}

export function ArchitectureDiagram() {
  return (
    <figure className="not-prose my-6 overflow-hidden rounded-xl border border-fd-border bg-fd-card/70">
      <div className="overflow-x-auto p-5 sm:p-6">
        <svg
          role="img"
          aria-label="kask architecture: Git and local sources fetch into the passive ~/.kask immutable store, projects pin revisions via .agents/skills-lock.json and symlink into .agents/skills, universal agents read directly while adapters link only when detected or pinned."
          viewBox="0 0 820 264"
          className="h-auto w-full min-w-[640px]"
        >
          <defs>
            <marker
              id="kask-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--color-fd-muted-foreground)" />
            </marker>
            <marker
              id="kask-arrow-brand"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--color-fd-primary)" />
            </marker>
          </defs>

          {/* Column 1: Sources */}
          <rect
            x="16"
            y="64"
            width="148"
            height="136"
            rx="10"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-border)"
            strokeWidth="1.25"
          />
          <text
            x="32"
            y="90"
            fill="var(--color-fd-foreground)"
            fontSize="12.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            Sources
          </text>
          <text
            x="32"
            y="112"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--font-mono)"
          >
            owner/repo
          </text>
          <text
            x="32"
            y="132"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--font-mono)"
          >
            gitlab / git URLs
          </text>
          <text
            x="32"
            y="152"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--font-mono)"
          >
            ./local-skill
          </text>
          <text
            x="32"
            y="182"
            fill="var(--color-fd-primary)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            kask add
          </text>

          {/* Arrow 1 -> 2 */}
          <line
            x1="164"
            y1="132"
            x2="208"
            y2="132"
            stroke="var(--color-fd-primary)"
            strokeWidth="1.5"
            markerEnd="url(#kask-arrow-brand)"
          />

          {/* Column 2: Passive Vault */}
          <rect
            x="212"
            y="24"
            width="206"
            height="216"
            rx="12"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-primary)"
            strokeOpacity="0.55"
            strokeWidth="1.5"
          />
          <text
            x="228"
            y="50"
            fill="var(--color-fd-foreground)"
            fontSize="12.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            Passive Vault
          </text>
          <text
            x="320"
            y="50"
            fill="var(--color-fd-primary)"
            fontSize="11"
            fontFamily="var(--font-mono)"
          >
            ~/.kask/
          </text>

          <rect
            x="228"
            y="66"
            width="174"
            height="56"
            rx="8"
            fill="var(--color-fd-card)"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />
          <text
            x="240"
            y="87"
            fill="var(--color-fd-foreground)"
            fontSize="11"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            store/trees/sha256-...
          </text>
          <text
            x="240"
            y="107"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            Immutable skill snapshots
          </text>

          <rect
            x="228"
            y="132"
            width="174"
            height="56"
            rx="8"
            fill="var(--color-fd-card)"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />
          <text
            x="240"
            y="153"
            fill="var(--color-fd-foreground)"
            fontSize="11"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            store/projections/
          </text>
          <text
            x="240"
            y="173"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            --pack routers &amp; --manual
          </text>

          <text
            x="228"
            y="214"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            vault-lock.json · config.json
          </text>

          {/* Arrow 2 -> 3 */}
          <line
            x1="418"
            y1="132"
            x2="462"
            y2="132"
            stroke="var(--color-fd-primary)"
            strokeWidth="1.5"
            markerEnd="url(#kask-arrow-brand)"
          />
          <text
            x="440"
            y="120"
            textAnchor="middle"
            fill="var(--color-fd-primary)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            use
          </text>

          {/* Column 3: Project Scope */}
          <rect
            x="466"
            y="42"
            width="164"
            height="180"
            rx="12"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-border)"
            strokeWidth="1.25"
          />
          <text
            x="482"
            y="68"
            fill="var(--color-fd-foreground)"
            fontSize="12.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            Project Scope
          </text>
          <text
            x="482"
            y="92"
            fill="var(--color-fd-foreground)"
            fontSize="11"
            fontFamily="var(--font-mono)"
          >
            .agents/skills/
          </text>
          <text
            x="482"
            y="112"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            Symlinks or --copy
          </text>

          <line
            x1="482"
            y1="128"
            x2="614"
            y2="128"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />

          <text
            x="482"
            y="150"
            fill="var(--color-fd-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            skills-lock.json
          </text>
          <text
            x="482"
            y="167"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10"
            fontFamily="var(--default-font-family)"
          >
            Committed pin file
          </text>
          <text
            x="482"
            y="192"
            fill="var(--color-fd-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            .kask-state.json
          </text>
          <text
            x="482"
            y="209"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10"
            fontFamily="var(--default-font-family)"
          >
            Excluded in .git/info
          </text>

          {/* Arrows 3 -> 4 */}
          <path
            d="M 630 96 C 652 96, 650 76, 668 76"
            fill="none"
            stroke="var(--color-fd-muted-foreground)"
            strokeWidth="1.4"
            markerEnd="url(#kask-arrow)"
          />
          <path
            d="M 630 164 C 652 164, 650 184, 668 184"
            fill="none"
            stroke="var(--color-fd-muted-foreground)"
            strokeWidth="1.4"
            strokeDasharray="4 3"
            markerEnd="url(#kask-arrow)"
          />

          {/* Column 4 Top: Universal Agents */}
          <rect
            x="672"
            y="34"
            width="132"
            height="86"
            rx="10"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-border)"
            strokeWidth="1.25"
          />
          <text
            x="686"
            y="58"
            fill="var(--color-fd-foreground)"
            fontSize="12"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            15 Universal
          </text>
          <text
            x="686"
            y="78"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            Read .agents/skills/
          </text>
          <text
            x="686"
            y="96"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            directly (no adapters)
          </text>

          {/* Column 4 Bottom: Adapter-Linked Agents */}
          <rect
            x="672"
            y="142"
            width="132"
            height="86"
            rx="10"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-border)"
            strokeDasharray="4 3"
            strokeWidth="1.25"
          />
          <text
            x="686"
            y="166"
            fill="var(--color-fd-foreground)"
            fontSize="12"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            4 Adapters
          </text>
          <text
            x="686"
            y="186"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            .claude · .cline
          </text>
          <text
            x="686"
            y="204"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            .trae · .continue
          </text>
        </svg>
      </div>
      <figcaption className="border-t border-fd-border px-5 py-2.5 text-xs text-fd-muted-foreground">
        Vault writes never mutate active projects. Adapter directories are linked only when detected
        on your machine or pinned in <code className="font-mono">config.json</code>.
      </figcaption>
    </figure>
  );
}

export function ProjectionModesDiagram() {
  return (
    <figure className="not-prose my-6 overflow-hidden rounded-xl border border-fd-border bg-fd-card/70">
      <div className="overflow-x-auto p-5 sm:p-6">
        <svg
          role="img"
          aria-label="Comparison of kask projection modes: Flat links directly to store/trees, Router Pack builds a navigator SKILL.md under store/projections linking member skills in kask-skills/, and Manual Wrapper writes disable-model-invocation and openai.yaml overrides under store/projections."
          viewBox="0 0 780 230"
          className="h-auto w-full min-w-[600px]"
        >
          {/* Card 1: Flat */}
          <rect
            x="12"
            y="16"
            width="236"
            height="198"
            rx="10"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-border)"
            strokeWidth="1.25"
          />
          <text
            x="28"
            y="42"
            fill="var(--color-fd-primary)"
            fontSize="11"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            01 · FLAT (DEFAULT)
          </text>
          <text
            x="28"
            y="64"
            fill="var(--color-fd-foreground)"
            fontSize="12"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            .agents/skills/animate
          </text>
          <text
            x="28"
            y="84"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--font-mono)"
          >
            └─▶ store/trees/sha256-...
          </text>
          <line
            x1="28"
            y1="104"
            x2="232"
            y2="104"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />
          <text
            x="28"
            y="126"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--default-font-family)"
          >
            Direct symlink to tree snapshot.
          </text>
          <text
            x="28"
            y="146"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--default-font-family)"
          >
            Full prompt picker (/, $) and
          </text>
          <text
            x="28"
            y="164"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--default-font-family)"
          >
            native invocation features.
          </text>
          <text
            x="28"
            y="196"
            fill="var(--color-fd-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            kask use repo#animate
          </text>

          {/* Card 2: Router Pack */}
          <rect
            x="272"
            y="16"
            width="236"
            height="198"
            rx="10"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-primary)"
            strokeOpacity="0.55"
            strokeWidth="1.5"
          />
          <text
            x="288"
            y="42"
            fill="var(--color-fd-primary)"
            fontSize="11"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            02 · ROUTER PACK (--pack)
          </text>
          <text
            x="288"
            y="64"
            fill="var(--color-fd-foreground)"
            fontSize="12"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            .agents/skills/&lt;pack&gt;
          </text>
          <text
            x="288"
            y="84"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--font-mono)"
          >
            └─▶ store/projections/...
          </text>
          <text
            x="298"
            y="102"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            ├── SKILL.md (router index)
          </text>
          <text
            x="298"
            y="119"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            └── kask-skills/&lt;member&gt; →
          </text>
          <line
            x1="288"
            y1="136"
            x2="492"
            y2="136"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />
          <text
            x="288"
            y="156"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--default-font-family)"
          >
            One context entry for a whole
          </text>
          <text
            x="288"
            y="174"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--default-font-family)"
          >
            multi-skill repo.
          </text>
          <text
            x="288"
            y="196"
            fill="var(--color-fd-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            kask use owner/skills --pack
          </text>

          {/* Card 3: Manual */}
          <rect
            x="532"
            y="16"
            width="236"
            height="198"
            rx="10"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-border)"
            strokeWidth="1.25"
          />
          <text
            x="548"
            y="42"
            fill="var(--color-fd-primary)"
            fontSize="11"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            03 · MANUAL (--manual)
          </text>
          <text
            x="548"
            y="64"
            fill="var(--color-fd-foreground)"
            fontSize="12"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            .agents/skills/animate
          </text>
          <text
            x="548"
            y="84"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--font-mono)"
          >
            └─▶ store/projections/...
          </text>
          <text
            x="558"
            y="102"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            ├── SKILL.md (disable-model)
          </text>
          <text
            x="558"
            y="119"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            ├── agents/openai.yaml
          </text>
          <text
            x="558"
            y="136"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            └── references/ → tree
          </text>
          <line
            x1="548"
            y1="150"
            x2="752"
            y2="150"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />
          <text
            x="548"
            y="170"
            fill="var(--color-fd-muted-foreground)"
            fontSize="11"
            fontFamily="var(--default-font-family)"
          >
            Explicit invocation only.
          </text>
          <text
            x="548"
            y="196"
            fill="var(--color-fd-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            kask use repo#animate --manual
          </text>
        </svg>
      </div>
    </figure>
  );
}

export function McpBoundaryDiagram() {
  return (
    <figure className="not-prose my-6 overflow-hidden rounded-xl border border-fd-border bg-fd-card/70">
      <div className="overflow-x-auto p-5 sm:p-6">
        <svg
          role="img"
          aria-label="MCP server boundary: Coding agents communicate over stdio JSON-RPC with kask mcp. Vault tools are read-only against ~/.kask, while project tools pass through a canonical realpath ancestor check against --allow-root."
          viewBox="0 0 780 218"
          className="h-auto w-full min-w-[600px]"
        >
          <defs>
            <marker
              id="mcp-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--color-fd-primary)" />
            </marker>
          </defs>

          {/* Left: Coding Agent */}
          <rect
            x="16"
            y="60"
            width="160"
            height="98"
            rx="10"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-border)"
            strokeWidth="1.25"
          />
          <text
            x="32"
            y="88"
            fill="var(--color-fd-foreground)"
            fontSize="12.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            Coding Agent
          </text>
          <text
            x="32"
            y="110"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            Claude · Codex · Cursor
          </text>
          <text
            x="32"
            y="128"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            Gemini CLI · OpenCode
          </text>

          {/* Bidirectional stdio */}
          <line
            x1="180"
            y1="109"
            x2="254"
            y2="109"
            stroke="var(--color-fd-primary)"
            strokeWidth="1.5"
            markerStart="url(#mcp-arrow)"
            markerEnd="url(#mcp-arrow)"
          />
          <text
            x="217"
            y="96"
            textAnchor="middle"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            stdio JSON-RPC
          </text>

          {/* Center: kask mcp */}
          <rect
            x="258"
            y="34"
            width="216"
            height="150"
            rx="12"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-primary)"
            strokeOpacity="0.55"
            strokeWidth="1.5"
          />
          <text
            x="276"
            y="62"
            fill="var(--color-fd-foreground)"
            fontSize="13"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            kask mcp
          </text>
          <text
            x="276"
            y="84"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--default-font-family)"
          >
            7 direct tools · clean stdout
          </text>

          <rect
            x="274"
            y="100"
            width="184"
            height="68"
            rx="8"
            fill="var(--color-fd-card)"
            stroke="var(--color-fd-border)"
            strokeWidth="1"
          />
          <text
            x="286"
            y="122"
            fill="var(--color-fd-primary)"
            fontSize="10.5"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            --allow-root gate
          </text>
          <text
            x="286"
            y="141"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10"
            fontFamily="var(--default-font-family)"
          >
            realpath ancestor check
          </text>
          <text
            x="286"
            y="156"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            → BOUNDARY_VIOLATION
          </text>

          {/* Right Top: Read-Only Vault Tools */}
          <path
            d="M 474 78 C 502 78, 502 58, 526 58"
            fill="none"
            stroke="var(--color-fd-primary)"
            strokeWidth="1.4"
            markerEnd="url(#mcp-arrow)"
          />
          <rect
            x="530"
            y="18"
            width="234"
            height="82"
            rx="10"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-border)"
            strokeWidth="1.25"
          />
          <text
            x="546"
            y="42"
            fill="var(--color-fd-foreground)"
            fontSize="11.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            Vault Tools (read-only)
          </text>
          <text
            x="546"
            y="64"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            vault_list · vault_search
          </text>
          <text
            x="546"
            y="82"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            vault_inspect
          </text>

          {/* Right Bottom: Project Tools */}
          <path
            d="M 474 140 C 502 140, 502 160, 526 160"
            fill="none"
            stroke="var(--color-fd-primary)"
            strokeWidth="1.4"
            markerEnd="url(#mcp-arrow)"
          />
          <rect
            x="530"
            y="116"
            width="234"
            height="86"
            rx="10"
            fill="var(--color-fd-background)"
            stroke="var(--color-fd-border)"
            strokeWidth="1.25"
          />
          <text
            x="546"
            y="140"
            fill="var(--color-fd-foreground)"
            fontSize="11.5"
            fontWeight="600"
            fontFamily="var(--default-font-family)"
          >
            Project Tools (root-checked)
          </text>
          <text
            x="546"
            y="162"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            project_status · project_suggest
          </text>
          <text
            x="546"
            y="180"
            fill="var(--color-fd-muted-foreground)"
            fontSize="10.5"
            fontFamily="var(--font-mono)"
          >
            project_use · project_unuse
          </text>
        </svg>
      </div>
    </figure>
  );
}
