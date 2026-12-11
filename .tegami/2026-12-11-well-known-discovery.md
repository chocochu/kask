---
packages:
  "@chocockc/kask": minor
---

## Add skills from well-known discovery sites

`kask add <domain>` (or `https://<domain>`) installs skills that sites publish at `/.well-known/agent-skills/index.json`, following the [Agent Skills Discovery RFC](https://github.com/cloudflare/agent-skills-discovery-rfc) v0.2.0.

- Downloads only the selected skills and rejects artifacts whose SHA-256 differs from the index digest.
- Unpacks `.tar.gz` and `.zip` skill archives, refusing path traversal, escaping symlinks, hard links, and oversized payloads.
- Pins skills by their published digest; `skills-lock.json` records the artifact URL so `kask install --frozen` works on a clean machine.
- `kask outdated` and `kask update` compare index digests and reuse unchanged skills without downloading them again.
- Falls back to legacy v0.1.0 indexes at `/.well-known/skills/` with a warning.
