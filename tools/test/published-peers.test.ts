import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditPackageArchive, packPackages, pnpm, repository } from "../package-artifacts.ts";
import { assertPublishedPeers, beforePacking } from "../published-peers.ts";

const expected = {
  "@get-modular/core": "^0.9.0",
  "@get-modular/assembly": "^0.9.0",
  "@get-modular/resources": "^0.3.0",
  "@get-modular/observation": "^0.3.0",
};
function manifest() {
  const exact = {
    "@get-modular/core": "0.9.0",
    "@get-modular/assembly": "0.9.0",
    "@get-modular/resources": "0.3.0",
    "@get-modular/observation": "0.3.0",
  };
  return {
    name: "@agent-teams/payments-get-modular",
    version: "0.10.0",
    dependencies: { "@agent-teams/payments-core": "0.10.0" },
    peerDependencies: { ...exact },
    devDependencies: { ...exact },
    peerDependenciesMeta: { "@get-modular/observation": { optional: true } },
  };
}
void test("packing changes only the admitted peers without mutating workspace metadata", () => {
  const input = manifest();
  const original = structuredClone(input);
  const output = beforePacking(input);
  assert.deepEqual(output, { ...original, peerDependencies: expected });
  assert.deepEqual(input, original);
  assertPublishedPeers(output);
  assert.throws(() => {
    assertPublishedPeers(input);
  }, /published GM peer policy drift/u);
});
void test("wrong package, missing/unknown peers, broadened ranges and dev drift refuse", () => {
  assert.throws(() => beforePacking({ ...manifest(), name: "another-sdk" }));
  const missing = manifest();
  delete (missing.peerDependencies as Partial<typeof missing.peerDependencies>)[
    "@get-modular/core"
  ];
  assert.throws(() => beforePacking(missing));
  assert.throws(() =>
    beforePacking({
      ...manifest(),
      peerDependencies: { ...manifest().peerDependencies, unknown: "0.1.0" },
    }),
  );
  assert.throws(() =>
    beforePacking({
      ...manifest(),
      devDependencies: { ...manifest().devDependencies, "@get-modular/core": "0.9.1" },
    }),
  );
  assert.throws(() => {
    assertPublishedPeers({
      ...beforePacking(manifest()),
      peerDependencies: { ...expected, "@get-modular/core": ">=0.9.0 <1" },
    });
  });
  assert.throws(() => {
    assertPublishedPeers({ ...beforePacking(manifest()), peerDependenciesMeta: {} });
  });
});

void test("real archives reject a bypassed hook and admit the single qualified pack path", async () => {
  const directory = await mkdtemp(join(tmpdir(), "payments-peer-archives-"));
  try {
    const raw = join(directory, "raw");
    await mkdir(raw);
    await pnpm(
      ["pack", "--pack-destination", raw],
      join(repository, "packages/payments-get-modular"),
    );
    const { version } = JSON.parse(
      await readFile(join(repository, "packages/payments-get-modular/package.json"), "utf8"),
    ) as { version: string };
    await assert.rejects(
      auditPackageArchive(
        join(raw, `agent-teams-payments-get-modular-${version}.tgz`),
        "@agent-teams/payments-get-modular",
      ),
      /published GM peer policy drift/u,
    );
    const packed = await packPackages(["get-modular"], join(directory, "qualified"));
    const archive = packed.get("@agent-teams/payments-get-modular");
    assert.ok(archive !== undefined);
    const { manifest: actual } = await auditPackageArchive(
      archive,
      "@agent-teams/payments-get-modular",
    );
    assert.deepEqual(actual.peerDependencies, expected);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
