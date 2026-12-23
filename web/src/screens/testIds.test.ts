import { describe, expect, it } from "vitest";

const sources = import.meta.glob<string>("./*.tsx", { query: "?raw", import: "default", eager: true });

/** The kinds an ID may end with; a control must say what it really is. */
const kinds = "btn|link|input|form|modal|text|heading|section|card|nav|image|overlay|progress";
const kindOf: Record<string, string> = {
  button: "btn",
  summary: "btn",
  a: "link",
  input: "input",
  form: "form",
  dialog: "modal",
  progress: "progress",
  h1: "heading",
  h2: "heading",
  h3: "heading",
  nav: "nav",
};

/** Every opening tag with its attributes; a ">" inside {…} or quotes does not end a tag. */
function openingTags(source: string): { tag: string; attributes: string }[] {
  return [...source.matchAll(/<([a-z][a-z0-9]*)(?=[\s>])((?:"[^"]*"|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|[^>"{])*)>/g)].map(
    ([, tag = "", attributes = ""]) => ({ tag, attributes }),
  );
}

const tags = Object.entries(sources).flatMap(([file, source]) => openingTags(source).map((found) => ({ file, ...found })));
/** The ID as written; a name passed in, like ${name}, counts as a plain section. */
const idIn = (attributes: string) =>
  /data-testid=(?:"([^"]+)"|\{`([^`]+)`\})/.exec(attributes)?.slice(1).find((id) => id !== undefined)?.replace("${name}", "name");

describe("test IDs", () => {
  it("are on every control, with the kind of thing it is", () => {
    const controls = tags.filter(({ tag }) => tag in kindOf);
    expect(controls.length).toBeGreaterThan(30);
    for (const { file, tag, attributes } of controls) {
      if (attributes.includes("data-testid={testId}")) continue;
      expect(idIn(attributes) ?? "no test ID", `${file}: <${tag}${attributes}>`).toMatch(new RegExp(`_${kindOf[tag]}$`));
    }
  });

  it("all follow section__elementName_elementType", () => {
    const passed = Object.values(sources).flatMap((source) => [...source.matchAll(/ testId="([^"]+)"/g)].map(([, id]) => id));
    const ids = [...tags.map(({ attributes }) => idIn(attributes)).filter((id) => id !== undefined), ...passed];
    expect(ids.length).toBeGreaterThan(70);
    for (const id of ids) expect(id).toMatch(new RegExp(`^[a-z]+__[a-z][A-Za-z]*_(${kinds})$`));
  });
});
