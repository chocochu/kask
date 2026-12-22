---
packages:
  "@chocockc/kask": minor
---

### Standalone binaries

- `kask` now ships as a native binary for macOS and Linux (glibc) on x64 and arm64, and starts several times faster. Windows and Alpine are not supported in this release.
- GitHub Releases include downloads that run without Node.js. Installs from npm, pnpm, and Bun still need Node.js 24 or later to launch the binary.
