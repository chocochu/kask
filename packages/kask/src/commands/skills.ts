import { defineExtension } from "crustjs";
import { getSkillStatus, loadPackagedSkills, type Scope } from "crustjs/skills";

import { KaskError } from "../core/errors";
import { getScopeRoot } from "../core/paths";

export const SKILLS_DEFAULT_SCOPE: Scope = "project";

const SKILLS_COMMAND = "skills";

function assertProjectScopeRoot() {
  try {
    getScopeRoot(undefined, false);
  } catch (error) {
    if (!(error instanceof KaskError)) throw error;

    throw new KaskError(error.code, error.summary, {
      ...(error.details ? { details: error.details } : {}),
      hint: "Run from a project directory, or pass --scope global to manage ~/.agents/skills.",
    });
  }
}

async function readSkillLinks(scope: Scope) {
  const skills = await Promise.all(
    loadPackagedSkills().map(async ({ name, sourceDir }) => ({
      name,
      rows: (await getSkillStatus({ name, sourceDir, scope })).agents,
    })),
  );

  return {
    scope,
    skills: skills.map(({ name, rows }) => {
      const links = Map.groupBy(
        rows.filter((row) => row.status !== "absent"),
        (row) => row.outputDir,
      );

      return {
        name,
        links: [...links].map(([outputDir, group]) => ({
          outputDir,
          status: group[0]!.status,
          agents: group.map((row) => row.agent),
        })),
      };
    }),
  };
}

const isSkillsAction = (commandPath: readonly string[]) =>
  commandPath[1] === SKILLS_COMMAND && commandPath[2] !== undefined;

export const skillsJson = defineExtension("kask:skills-json").factory((extension) =>
  extension
    .preRun((ctx) => {
      if (isSkillsAction(ctx.commandPath) && ctx.input.flags.scope !== "global") {
        assertProjectScopeRoot();
      }
    })
    .postRun(async (ctx, outcome) => {
      if (!isSkillsAction(ctx.commandPath)) return;

      if (outcome.status !== "completed" || ctx.input.flags.json !== true) return;

      const scope = ctx.input.flags.scope === "global" ? "global" : SKILLS_DEFAULT_SCOPE;

      ctx.stdout(JSON.stringify({ action: ctx.commandPath[2], ...(await readSkillLinks(scope)) }));
    }),
);
