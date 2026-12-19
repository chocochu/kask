---
packages:
  "@chocockc/kask": minor
---

## Live TTY progress across CLI commands

- **Crust progress indicators on stderr**: Commands now display live spinners (`@crustjs/progress` `spinner`), determinate progress bars (`progress`), and multi-source progress groups (`progressGroup`) in interactive terminals, while keeping `stdout` strictly clean for command output and piping.
- **Quiet where it counts**: Progress is automatically suppressed under `--json`, non-TTY pipes, `CI`, `TERM=dumb`, `kask mcp`, `kask hook-reroute`, and `kask setup --shell <shell>`, and delayed (`120ms`) on fast local reads/writes (`list`, `search`, `inspect`, `config`, `preset`, `mcp config`) so instant commands never emit duplicate status lines.
- **Accurate outcomes, redaction & cancellation**: Partial failures (`doctor`, `outdated`, `vault auto`, `well-known` downloads, `migrate --clean-links`) report accurate error counts and symbols, URL credentials and query strings are redacted from progress text, and `SIGINT`/`AbortSignal` cancels multi-step mutations (`remove`, `gc`, `migrate`, `self-update`, `implode`, `vault auto --interval`) cleanly before subsequent steps run.
