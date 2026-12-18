// Checks docs/guide: every link to a page or heading, every image, the sidebar,
// and the links from the app (its <Learn> links and the tour). npm run check:docs
import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

const ROOT = "docs/guide";
const pages = globSync("**/*.md", { cwd: ROOT });
const read = (page: string) => readFileSync(join(ROOT, page), "utf8");
const slug = (heading: string) => heading.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-");
const headings = new Map(pages.map((p) => [p, new Set([...read(p).matchAll(/^#{1,4} (.+)$/gm)].map((m) => slug(m[1]!)))]));

const problems: string[] = [];
let checked = 0;
function check(from: string, target: string, page: string) {
  checked++;
  const [path, anchor] = target.split("#");
  const file = path ? normalize(join(dirname(page), path)) : page;
  if (!existsSync(join(ROOT, file))) problems.push(`${from}: ${target} does not exist`);
  else if (anchor && !headings.get(file)?.has(anchor)) problems.push(`${from}: ${target} has no such heading`);
}

const usedImages = new Set<string>();
for (const page of pages)
  for (const [, target] of read(page).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^https?:/.test(target!)) continue;
    check(page, target!, page);
    if (target!.endsWith(".png")) usedImages.add(normalize(join(dirname(page), target!)));
  }
for (const image of globSync("img/*", { cwd: ROOT })) if (!usedImages.has(image)) problems.push(`${image} is not used`);

const config = readFileSync("apps/docs/.vitepress/config.ts", "utf8");
const sidebar = [...config.matchAll(/link: "\/([^"]*)"/g)].map((m) => `${m[1] || "index"}.md`);
for (const page of sidebar) check("sidebar", page, "index.md");
for (const page of pages) if (!sidebar.includes(page)) problems.push(`${page} is not in the sidebar`);

for (const file of globSync("apps/web/src/**/*.{ts,tsx}"))
  for (const [, page, anchor] of readFileSync(file, "utf8").matchAll(/(?:<Learn page=|learn: )"([^"#]+)(#[^"]+)?"/g))
    check(file, `${page}.md${anchor ?? ""}`, "index.md");

for (const p of problems) console.error(p);
console.log(`${pages.length} pages, ${checked} links and images checked, ${problems.length} problems`);
process.exitCode = problems.length ? 1 : 0;
