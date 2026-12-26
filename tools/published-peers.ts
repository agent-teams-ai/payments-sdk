import assert from "node:assert/strict";

export const publishedPeerRanges = Object.freeze({
  "@get-modular/core": "^0.8.0",
  "@get-modular/assembly": "^0.8.0",
  "@get-modular/resources": "^0.2.3",
  "@get-modular/observation": "^0.2.2",
});

type Manifest = Record<string, unknown>;
function record(value: unknown): Manifest {
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value));
  return value as Manifest;
}

export function assertPublishedPeers(manifest: Manifest): void {
  if (manifest["name"] !== "@agent-teams/payments-get-modular") {
    return;
  }
  assert.deepEqual(
    manifest["peerDependencies"],
    publishedPeerRanges,
    "published GM peer policy drift",
  );
  const development = record(manifest["devDependencies"]);
  for (const [name, range] of Object.entries(publishedPeerRanges)) {
    assert.equal(development[name], range.slice(1), `${name}: exact tested development pin drift`);
  }
  assert.deepEqual(manifest["peerDependenciesMeta"], {
    "@get-modular/observation": { optional: true },
  });
}

export function beforePacking(manifest: Manifest): Manifest {
  assert.equal(
    manifest["name"],
    "@agent-teams/payments-get-modular",
    "hook restricted to Payments GM",
  );
  const peers = record(manifest["peerDependencies"]);
  const development = record(manifest["devDependencies"]);
  assert.deepEqual(
    Object.keys(peers).toSorted(),
    Object.keys(publishedPeerRanges).toSorted(),
    "unknown or missing GM peer",
  );
  for (const [name, range] of Object.entries(publishedPeerRanges)) {
    assert.equal(peers[name], range.slice(1), `${name}: workspace peer pin drift`);
    assert.equal(development[name], range.slice(1), `${name}: development pin drift`);
  }
  const published = { ...manifest, peerDependencies: { ...publishedPeerRanges } };
  assertPublishedPeers(published);
  return published;
}

export const hooks = { beforePacking };
