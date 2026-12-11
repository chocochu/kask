import { WELL_KNOWN_OWNER } from "../core/well-known-address";
import { sanitizeSkillName } from "../core/spec";

export function defaultPackPublicName(
  source: { host: string; owner: string; repo: string },
  existingNames: Set<string>,
) {
  const { repo } = source;

  if (source.owner === WELL_KNOWN_OWNER) {
    const site = source.host.replace(/:\d+$/, "");
    const siteName = sanitizeSkillName(site.replace(/^www\./, "").replace(/\.[^.]+$/, ""));

    return existingNames.has(siteName) ? sanitizeSkillName(site) : siteName;
  }

  const owner = source.owner.replaceAll("/", "-");
  const isGenericRepo = repo === "skills" || repo === "agent-skills";
  const ownerCandidate = sanitizeSkillName(owner);
  const combinedCandidate = sanitizeSkillName(`${owner}-${repo}`);

  if (isGenericRepo && !existingNames.has(ownerCandidate)) {
    return ownerCandidate;
  }

  return combinedCandidate;
}
