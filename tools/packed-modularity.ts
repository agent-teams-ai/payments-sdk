import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { command, pnpm, repository } from "./package-artifacts.ts";

/** A second independently published GM adapter must install alongside these archives. */
export async function qualifyMixedHost(
  target: string,
  tarballs: ReadonlyMap<string, string>,
  catalog: Readonly<Record<string, string>>,
  compiler: string,
  manager: "npm" | "pnpm",
  syncArchive?: string,
): Promise<void> {
  await mkdir(target);
  const workspace = JSON.parse(await readFile(join(repository, "package.json"), "utf8")) as {
    devDependencies: Record<string, string>;
  };
  const syncVersion = workspace.devDependencies["@agent-teams/sync-foundation"];
  assert.ok(
    syncVersion !== undefined && /^\d+\.\d+\.\d+$/u.test(syncVersion),
    "Missing exact independent Sync development pin",
  );
  const dependencies: Record<string, string> = {
    "@agent-teams/sync-foundation": syncArchive === undefined ? syncVersion : `file:${syncArchive}`,
  };
  assert.ok(syncArchive === undefined || syncArchive !== "", "Empty Sync archive path");
  for (const name of [
    "@powersync/common",
    "@types/node",
    "@get-modular/core",
    "@get-modular/assembly",
    "@get-modular/resources",
    "@get-modular/conformance",
  ]) {
    const version = catalog[name];
    assert.ok(
      version !== undefined && /^\d+\.\d+\.\d+$/u.test(version),
      `Missing exact pin ${name}`,
    );
    dependencies[name] = version;
  }
  const core = "@agent-teams/payments-core";
  for (const name of [core, "@agent-teams/payments-get-modular"]) {
    const path = tarballs.get(name);
    assert.ok(path !== undefined && path !== "", `Missing archive for ${name}`);
    dependencies[name] = `file:${path}`;
  }
  // Only the unpublished SDK core may be redirected. Never override the GM peers.
  const input = {
    private: true,
    type: "module",
    dependencies,
    ...(manager === "npm"
      ? { overrides: { [core]: `$${core}` } }
      : { packageManager: "pnpm@11.25.0" }),
  };
  await writeFile(join(target, "package.json"), JSON.stringify(input));
  if (manager === "npm") {
    await command(
      "npm",
      ["install", "--ignore-scripts", "--strict-peer-deps", "--no-audit", "--no-fund"],
      target,
    );
  } else {
    await writeFile(
      join(target, "pnpm-workspace.yaml"),
      `overrides:\n  "${core}": ${JSON.stringify(dependencies[core])}\n`,
    );
    await pnpm(["install", "--ignore-scripts", "--strict-peer-dependencies"], target);
  }
  const host = "packages/payments-get-modular/test/module/mixed-host.ts";
  const project = "qualification/modularity/tsconfig.json";
  const fixture =
    "packages/payments-get-modular/test/features/payment-runtime/composition/fixtures.ts";
  for (const path of [host, project, fixture]) {
    await mkdir(dirname(join(target, path)), { recursive: true });
    await copyFile(join(repository, path), join(target, path));
  }
  // Source imports its own public facade; the installed fixture must use the archive.
  const publicImport = 'from "../../src/index.ts"';
  const hostSource = await readFile(join(repository, host), "utf8");
  assert.equal(hostSource.split(publicImport).length, 2, "expected one public facade import");
  await writeFile(
    join(target, host),
    hostSource.replace(publicImport, 'from "@agent-teams/payments-get-modular"'),
  );
  for (const resolution of ["NodeNext", "Bundler"]) {
    await writeFile(
      join(target, "tsconfig.json"),
      JSON.stringify({
        extends: `./${project}`,
        compilerOptions: {
          moduleResolution: resolution,
          module: resolution === "Bundler" ? "ESNext" : "NodeNext",
        },
        files: [host, fixture],
      }),
    );
    await command(process.execPath, [compiler, "-p", "tsconfig.json"], target);
  }
  const result = await command(process.execPath, [host], target);
  console.log(`${manager}: ${result.trim()}`);
}
