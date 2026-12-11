import type { ParsedSource } from "./addressing";
import { KaskError } from "./errors";

export const WELL_KNOWN_OWNER = ".well-known";
export const WELL_KNOWN_REPO = "agent-skills";

export const WELL_KNOWN_PATH_RE = /^\/\.well-known\/(?:agent-)?skills(?:\/|$)/;

export const BARE_DOMAIN_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9](?::\d+)?$/i;

export function wellKnownSource(
  url: URL | null,
  raw: string,
  ref: string | undefined,
  skillName?: string,
) {
  if (ref !== undefined) {
    throw new KaskError(
      "INVALID_REF",
      `Cannot pin ref "@${ref}" on well-known source "${raw}"; skills are pinned by their published digest.`,
    );
  }

  if (!url || url.username || url.password) {
    throw new KaskError("INVALID_REF", `Invalid well-known source "${raw}": expected a host name.`);
  }

  const host = url.host.toLowerCase();

  return {
    kind: "well-known",
    repoKey: `${host}/${WELL_KNOWN_OWNER}/${WELL_KNOWN_REPO}`,
    host,
    owner: WELL_KNOWN_OWNER,
    repo: WELL_KNOWN_REPO,
    locator: `${url.protocol}//${host}`,
    ...(skillName !== undefined ? { skillName } : {}),
  } satisfies ParsedSource;
}
