import { writeFile } from "atomically";

export async function writeTextFileAtomic(filePath: string, content: string) {
  await writeFile(filePath, content, { encoding: "utf8" });
}

export async function writeJsonAtomic(filePath: string, data: unknown) {
  await writeTextFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}
