import assert from "node:assert/strict";
import test from "node:test";
import { assertPublishedPeers, beforePacking } from "../published-peers.ts";

const expected = {
  "@get-modular/core": "^0.8.0",
  "@get-modular/assembly": "^0.8.0",
  "@get-modular/resources": "^0.2.3",
  "@get-modular/observation": "^0.2.2",
};
function manifest() {
  const exact = {
    "@get-modular/core": "0.8.0",
    "@get-modular/assembly": "0.8.0",
    "@get-modular/resources": "0.2.3",
    "@get-modular/observation": "0.2.2",
  };
  return {
    name: "@agent-teams/payments-get-modular",
    version: "0.9.0",
    dependencies: { "@agent-teams/payments-core": "0.9.0" },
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
      devDependencies: { ...manifest().devDependencies, "@get-modular/core": "0.8.1" },
    }),
  );
  assert.throws(() => {
    assertPublishedPeers({
      ...beforePacking(manifest()),
      peerDependencies: { ...expected, "@get-modular/core": ">=0.8.0 <1" },
    });
  });
  assert.throws(() => {
    assertPublishedPeers({ ...beforePacking(manifest()), peerDependenciesMeta: {} });
  });
});

void test("real archives reject a bypassed hook and admit the single qualified pack path", async () => {
  const { mkdtemp, mkdir, readFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { auditPackageArchive, packPackages, pnpm, repository } =
    await import("../package-artifacts.ts");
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
