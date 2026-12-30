// .github/release/version.sh, the first step of release.yml: which version a run releases, and the runs it
// refuses before anything is built or pushed (pazka/hosh-management#134: a second dispatch of v0.6.1 on
// another commit re-pushed :v0.6.1 with other code and deployed it).
// Same tests as pazka/datefinder test/pipeline/release-version.test.js (QA-approved there, #23). Needs git, so it
// runs in the CI `test` job (`node --test .github/release/version.test.mjs`), never in the image build.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./version.sh", import.meta.url));

let dir, remote, first, second;
const git = (...args) => execFileSync("git", ["-C", remote, ...args], { encoding: "utf8" }).trim();

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "livres-release-"));
  remote = join(dir, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", remote]);
  const commit = (msg) => {
    git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", msg);
    return git("rev-parse", "HEAD");
  };
  first = commit("first");
  git("tag", "v0.6.0", first); // lightweight tag
  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "tag", "-a", "-m", "annotated", "v0.6.1", first);
  second = commit("second");
});
after(() => rm(dir, { recursive: true, force: true }));

/** Runs the script like the workflow does; returns its exit status, stderr and what it wrote to GITHUB_OUTPUT. */
async function run(env) {
  const out = join(dir, `out-${Math.random().toString(36).slice(2)}`);
  await writeFile(out, "");
  const r = spawnSync("bash", [SCRIPT], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, RELEASE_REMOTE: remote, ...env },
  });
  return { status: r.status, stderr: r.stderr, output: await readFile(out, "utf8") };
}
const dispatch = (version, sha, ref = "refs/heads/main") =>
  run({ GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: ref, GITHUB_REF_NAME: ref.split("/").pop(), GITHUB_SHA: sha, INPUT_VERSION: version });

test("a new version dispatched from main is released: tag and minor are output", async () => {
  const r = await dispatch("v0.6.2", second);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.output, "tag=v0.6.2\nminor=0.6\n");
});

test("the 2026-12-29 replay: a version whose annotated tag is on another commit is refused, nothing output", async () => {
  const r = await dispatch("v0.6.1", second);
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`tag v0\\.6\\.1 already exists on ${first}, not on the commit of this run \\(${second}\\)`));
  assert.equal(r.output, "");
});

test("a lightweight tag on another commit is refused too", async () => {
  const r = await dispatch("v0.6.0", second);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /tag v0\.6\.0 already exists on /);
  assert.equal(r.output, "");
});

test("a re-run on the very commit of the tag is allowed (retry after a failed deploy)", async () => {
  for (const v of ["v0.6.0", "v0.6.1"]) {
    const r = await dispatch(v, first);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.output, `tag=${v}\nminor=0.6\n`);
  }
});

test("a dispatch from another ref than main is refused, even with a new version", async () => {
  for (const ref of ["refs/heads/agent/x-20261229", "refs/tags/v0.6.1", "refs/heads/mainx"]) {
    const r = await dispatch("v0.9.0", second, ref);
    assert.equal(r.status, 1, ref);
    assert.match(r.stderr, /a release must be dispatched from main/);
    assert.equal(r.output, "");
  }
});

test("a version that is not exactly vX.Y.Z is refused (whole string, not line by line)", async () => {
  for (const v of ["", "0.7.0", "v0.7", "v0.7.0-rc.1", "v0.7.0 ", "v0.7.0\nv0.7.1", "x\nv0.7.0", "v0.7.0;id"]) {
    const r = await dispatch(v, second);
    assert.equal(r.status, 1, JSON.stringify(v));
    assert.match(r.stderr, /version must be vX\.Y\.Z/);
    assert.equal(r.output, "");
  }
});

test("a tag push releases its own tag (the tag is on the commit of the run)", async () => {
  const r = await run({ GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/tags/v0.6.1", GITHUB_REF_NAME: "v0.6.1", GITHUB_SHA: first });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.output, "tag=v0.6.1\nminor=0.6\n");
});

test("tags that cannot be listed stop the release", async () => {
  const r = await run({ GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main", GITHUB_SHA: second, INPUT_VERSION: "v0.7.0", RELEASE_REMOTE: join(dir, "missing") });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cannot list the tags/);
  assert.equal(r.output, "");
});
