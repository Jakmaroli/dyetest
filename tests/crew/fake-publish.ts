/** A target that publishes: a bare repository as GitHub, a fake gh and a fake SonarQube. */
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { FixOptions } from "../../src/crew/fixes.ts";
import { fakeTarget, git, type Step } from "./fake-target.ts";

const FAKE_GH = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const file = path.join(__dirname, "prs.json");
const prs = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
fs.appendFileSync(path.join(__dirname, "gh.jsonl"), JSON.stringify(args) + "\\n");
if (args[1] === "list") {
  console.log(JSON.stringify(prs.filter((pr) => pr.head === after("--head"))));
} else {
  const number = prs.length + 1;
  const url = "https://github.test/o/r/pull/" + number;
  prs.push({ number, url, state: "OPEN", head: after("--head") });
  fs.writeFileSync(file, JSON.stringify(prs));
  console.log(url);
}
`;

export interface Sonar {
  /** The gate for each commit in the order first seen. The last one repeats. */
  gates: string[];
  /** The analysis is of an older commit, never arrives, or SonarQube fails. */
  broken?: "old" | "never" | "down";
}

/** Answers for the commit the branch on the remote is at. */
async function fakeSonar(remote: string, sonar: Sonar) {
  const commits: string[] = [];
  const asked: { path: string; authorization: string | undefined }[] = [];
  let branch = "";

  const answer = (url: URL): object => {
    if (url.pathname.endsWith("/project_pull_requests/list")) {
      if (sonar.broken === "never") return { pullRequests: [] };
      branch ||= git(remote, "for-each-ref", "--format=%(refname)", "refs/heads/dyetest").trim();
      const head = git(remote, "rev-parse", branch).trim();
      if (!commits.includes(head)) commits.push(head);
      const sha = sonar.broken === "old" ? git(remote, "rev-parse", "main").trim() : head;
      return { pullRequests: [{ key: "1", commit: { sha } }, { key: "7", commit: { sha } }] };
    }
    const status = sonar.gates[commits.length - 1] ?? sonar.gates.at(-1);
    if (url.pathname.endsWith("/issues/search")) {
      const issue = { rule: "python:S1", message: "Do not log this", component: "key:app.py" };
      return { issues: [{ ...issue, line: 3 }, issue] };
    }
    const conditions = [
      { status, metricKey: "new_violations", actualValue: "2", errorThreshold: "0" },
    ];
    return { projectStatus: { status, conditions } };
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "", "http://127.0.0.1");
    asked.push({ path: url.pathname, authorization: request.headers.authorization });
    response.writeHead(sonar.broken === "down" ? 503 : 200, {
      "content-type": "application/json",
    });
    response.end(JSON.stringify(answer(url)));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const close = () => new Promise((done) => server.close(done));
  return { url: `http://127.0.0.1:${port}`, asked, close };
}

export async function publishingTarget(plan: Step[], sonar: Sonar) {
  const target = await fakeTarget(plan, "log\n");
  const remote = join(target.root, "owner", "remote.git");
  await mkdir(remote, { recursive: true });
  git(remote, "init", "-q", "--bare", "-b", "main");
  git(target.repo, "push", "-q", remote, "main");
  const bin = join(target.root, "bin");
  await writeFile(join(bin, "gh"), FAKE_GH);
  await chmod(join(bin, "gh"), 0o755);

  const server = await fakeSonar(remote, sonar);
  const pack = { ...target.pack, remote, sonarProjectKey: "key" };
  const options: FixOptions = {
    ...target.options,
    load: () => Promise.resolve(pack),
    sonar: { url: server.url, waitMs: 300, pollMs: 20 },
  };
  const gh = async () =>
    (await readFile(join(bin, "gh.jsonl"), "utf8").catch(() => ""))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as string[]);
  const setPrs = (prs: object[]) => writeFile(join(bin, "prs.json"), JSON.stringify(prs));
  const remove = async () => {
    await server.close();
    await target.remove();
  };
  return { ...target, pack, options, remote, sonar, asked: server.asked, gh, setPrs, remove };
}
