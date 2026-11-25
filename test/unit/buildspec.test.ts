import * as fs from "fs";
import * as path from "path";
import * as yaml from "js-yaml";

interface BuildSpec {
  version?: unknown;
  phases?: { [name: string]: { commands?: unknown } };
}

const buildspecDir = path.join(__dirname, "../../assets/buildspec");
const buildspecs = fs
  .readdirSync(buildspecDir)
  .filter((file) => file.endsWith(".yml"))
  .sort();

// The phases CodeBuild runs, in the order it runs them.
const phaseNames = ["install", "pre_build", "build", "post_build"];

describe("buildspecs", () => {
  test.each(buildspecs)("%s is a valid buildspec", (file) => {
    const spec = yaml.load(
      fs.readFileSync(path.join(buildspecDir, file), "utf8")
    ) as BuildSpec;

    expect(spec.version).toBe(0.2);

    const phases = Object.entries(spec.phases ?? {});
    expect(phases.length).toBeGreaterThan(0);
    phases.forEach(([name, phase]) => {
      expect(phaseNames).toContain(name);

      // A command with an unquoted ": " parses as a map, not a string.
      const commands = phase.commands as unknown[];
      expect(Array.isArray(commands)).toBe(true);
      expect(commands.length).toBeGreaterThan(0);
      commands.forEach((command) => expect(typeof command).toBe("string"));
    });
  });
});
