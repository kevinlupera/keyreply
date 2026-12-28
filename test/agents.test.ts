import { expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { restoreFetch, setup } from "./helpers";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const MCP = "https://mcp.facebook.com/devtools";

test("every agent finds the same skills", () => {
  const skills = readdirSync(join(root, ".agents/skills"));
  expect(readdirSync(join(root, ".claude/skills"))).toEqual(skills);
  for (const skill of skills) {
    expect(realpathSync(join(root, ".claude/skills", skill))).toBe(realpathSync(join(root, ".agents/skills", skill)));
    expect(read(`.agents/skills/${skill}/SKILL.md`)).toStartWith(`---\nname: ${skill}\ndescription: `);
  }
  for (const guide of ["AGENTS.md", "INSTALL.md"]) for (const [path] of read(guide).matchAll(/\.agents\/skills\/[\w-]+\/SKILL\.md/g)) expect(existsSync(join(root, path))).toBe(true);
});
test("Meta's MCP server is offered in the folder and on the Setup page", async () => {
  for (const file of [".mcp.json", ".cursor/mcp.json"]) expect(JSON.parse(read(file)).mcpServers.meta_devtools.url).toBe(MCP);
  const t = await setup({ connected: false });
  expect(await (await t.admin("/setup")).text()).toContain(MCP);
  restoreFetch();
});
