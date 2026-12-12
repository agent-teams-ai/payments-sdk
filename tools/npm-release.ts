import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { command, packageNames, repository } from "./package-artifacts.ts";
import { consumerPackage, qualifyNpmConsumer, qualifyNpmQueueConsumer } from "./packed-npm.ts";
import {
  assertRegistryReceipt,
  assertReleaseCommit,
  npmReleaseVersion,
  releaseRepository,
} from "./release-policy.ts";
import type { NpmRelease } from "./release-policy.ts";

type CandidateManifest = Readonly<{
  repository: string;
  tag: string;
  commit: string;
  packages: readonly Readonly<{
    name: string;
    version: string;
    filename: string;
    sha256: string;
  }>[];
}>;

function required(name: string): string {
  const value = process.env[name];
  assert.ok(value !== undefined && value !== "", `Missing ${name}`);
  return value;
}
const identity = (manifest: CandidateManifest) => ({
  repository: manifest.repository,
  tag: manifest.tag,
  commit: manifest.commit,
  packages: manifest.packages.map(({ name, version, filename, sha256 }) => ({
    name,
    version,
    filename,
    sha256,
  })),
});

/** Turn the audited candidate into the shared publisher's archive set. The bytes come from the
 * exact main-push Checks artifact and must equal the published GitHub prerelease assets byte for
 * byte, so npm and the GitHub release carry the same archives. Core is listed first. */
async function prepare(): Promise<void> {
  assert.equal(required("GITHUB_REPOSITORY"), releaseRepository);
  const tag = required("RELEASE_TAG"),
    commit = required("RELEASE_COMMIT"),
    version = npmReleaseVersion(tag);
  assertReleaseCommit(commit);
  // Release candidate creates the tag; publication never does.
  assert.equal(
    (await command("git", ["rev-parse", "--verify", `refs/tags/${tag}^{commit}`])).trim(),
    commit,
    "The release tag must already exist at this commit",
  );
  const candidate = resolve(repository, ".artifacts/release"),
    target = resolve(repository, ".artifacts/npm");
  const local = JSON.parse(
    await readFile(join(candidate, "release-manifest.json"), "utf8"),
  ) as CandidateManifest;
  assert.equal(local.commit, commit);
  assert.equal(local.tag, tag);
  const download = await mkdtemp(join(tmpdir(), "payments-github-release-"));
  try {
    const release = JSON.parse(
      await command("gh", [
        "release",
        "view",
        tag,
        "--repo",
        releaseRepository,
        "--json",
        "isDraft,tagName",
      ]),
    ) as Readonly<{ isDraft: boolean; tagName: string }>;
    assert.deepEqual(release, { isDraft: false, tagName: tag }, "Publish the GitHub release first");
    await command("gh", [
      "release",
      "download",
      tag,
      "--repo",
      releaseRepository,
      "--pattern",
      "release-manifest.json",
      "--pattern",
      "*.tgz",
      "--dir",
      download,
    ]);
    const published = JSON.parse(
      await readFile(join(download, "release-manifest.json"), "utf8"),
    ) as CandidateManifest;
    assert.deepEqual(
      identity(local),
      identity(published),
      "The GitHub prerelease must carry exactly the audited archives of this commit",
    );
    for (const item of local.packages) {
      assert.ok(
        (await readFile(join(download, item.filename))).equals(
          await readFile(join(candidate, item.filename)),
        ),
        `${item.name}: GitHub release asset differs from the audited archive`,
      );
    }
  } finally {
    await rm(download, { recursive: true, force: true });
  }
  await mkdir(target, { recursive: true });
  const packages = [];
  for (const short of packageNames) {
    const name = `@agent-teams/payments-${short}`,
      file = `agent-teams-payments-${short}-${version}.tgz`;
    const entry = local.packages.find((item) => item.name === name);
    assert.ok(entry !== undefined && entry.filename === file, `Missing candidate ${name}`);
    const bytes = await readFile(join(candidate, file));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    assert.equal(sha256, entry.sha256, `${name}: candidate digest changed`);
    await copyFile(join(candidate, file), join(target, file));
    packages.push({
      name,
      version,
      file,
      sha256,
      integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}`,
    });
  }
  const release: NpmRelease = {
    schemaVersion: 1,
    repository: releaseRepository,
    source: commit,
    packages,
  };
  await writeFile(join(target, "release.json"), `${JSON.stringify(release, null, 2)}\n`);
  console.log(`Prepared ${packages.length} archives of ${tag} for npm publication`);
}

/** Install the registry readback bytes in the same strict npm consumers that Checks runs on
 * the packed archives, after proving they are the prepared bytes certified by this run. */
async function consume(): Promise<void> {
  const original = resolve(required("ORIGINAL_RELEASE")),
    registry = resolve(required("REGISTRY_RELEASE")),
    runId = required("RELEASE_RUN_ID"),
    commit = required("RELEASE_COMMIT");
  assertReleaseCommit(commit);
  const release = JSON.parse(await readFile(join(original, "release.json"), "utf8")) as NpmRelease;
  assert.equal(release.repository, releaseRepository);
  assert.equal(release.source, commit, "Prepared set belongs to another commit");
  assert.deepEqual(
    JSON.parse(await readFile(join(registry, "release.json"), "utf8")),
    release,
    "Registry evidence names another prepared set",
  );
  assertRegistryReceipt(
    release,
    JSON.parse(await readFile(join(registry, "receipt.json"), "utf8")),
    runId,
  );
  const packages = [];
  for (const item of release.packages) {
    const readback = await readFile(join(registry, item.file));
    assert.ok(
      readback.equals(await readFile(join(original, item.file))),
      `${item.name}: registry bytes differ from the prepared archive`,
    );
    assert.equal(createHash("sha256").update(readback).digest("hex"), item.sha256);
    packages.push(await consumerPackage(item.name, join(registry, item.file)));
    assert.equal(packages.at(-1)?.version, item.version);
  }
  const root = await mkdtemp(join(tmpdir(), "payments-registry-consumer-"));
  const compiler = join(repository, "node_modules/typescript/bin/tsc");
  await qualifyNpmQueueConsumer(join(root, "npm-postgres-root"), packages, compiler, false);
  await qualifyNpmQueueConsumer(join(root, "npm-queue"), packages, compiler, true);
  await qualifyNpmConsumer(join(root, "npm"), packages, compiler);
  console.log(`Registry consumers passed for ${packages.length} archives at ${commit}`);
}

const operation = process.argv[2];
if (operation === "prepare") {
  await prepare();
} else if (operation === "consume") {
  await consume();
} else {
  throw new Error("Expected npm-release.ts prepare|consume");
}
