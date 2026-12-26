import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parse } from "yaml";
import { command, packPackages, pnpm, repository } from "./package-artifacts.ts";
import { qualifyMixedHost } from "./packed-modularity.ts";
import {
  consumerPackage,
  qualifyNpmConsumer,
  qualifyNpmQueueConsumer,
  type ConsumerPackage,
} from "./packed-npm.ts";

assert.ok(
  process.argv[2] === undefined || process.argv[2] === "npm",
  "Expected packed-consumers.ts [npm]",
);
const tarballs = await packPackages();
const packages: ConsumerPackage[] = [];
for (const [name, tarball] of tarballs) {
  packages.push(await consumerPackage(name, tarball));
}
const root = await mkdtemp(join(tmpdir(), "payments-packed-"));
const compiler = join(repository, "node_modules/typescript/bin/tsc");
const profiles = ["NodeNext", "Bundler"] as const;
const catalog = (
  parse(await readFile(join(repository, "pnpm-workspace.yaml"), "utf8")) as {
    catalog: Record<string, string>;
  }
).catalog;
const report = [];
// Qualify the private candidate outside the workspace; do not put it in the release archive set.
async function qualifyNowPaymentsCandidate(): Promise<void> {
  const name = "@agent-teams/payments-nowpayments";
  const archives = await packPackages(["nowpayments"], join(root, "nowpayments-archive"));
  const archive = archives.get(name);
  assert.ok(archive !== undefined && archive !== "", "Missing NOWPayments candidate archive");
  const target = join(root, "nowpayments-consumer");
  await mkdir(target);
  const core = tarballs.get("@agent-teams/payments-core");
  assert.ok(core !== undefined && core !== "", "Missing matching Core archive");
  const coreVersion = packages.find(
    (candidate) => candidate.name === "@agent-teams/payments-core",
  )?.version;
  assert.ok(coreVersion !== undefined, "Missing packed Core version");
  await writeFile(
    join(target, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      dependencies: {
        [name]: `file:${archive}`,
        "@agent-teams/payments-core": `file:${core}`,
      },
      overrides: { "@agent-teams/payments-core": "$@agent-teams/payments-core" },
    }),
  );
  await command(
    "npm",
    ["install", "--omit=dev", "--ignore-scripts", "--strict-peer-deps", "--no-audit", "--no-fund"],
    target,
  );
  const installed = JSON.parse(
    await readFile(join(target, "node_modules", name, "package.json"), "utf8"),
  ) as {
    name: string;
    version: string;
    private: boolean;
    dependencies?: unknown;
    peerDependencies?: unknown;
  };
  assert.equal(installed.name, name);
  assert.equal(installed.private, true, "Unqualified candidate cannot be released");
  assert.equal(installed.version, coreVersion);
  assert.deepEqual(installed.dependencies ?? {}, { "@agent-teams/payments-core": coreVersion });
  assert.deepEqual(installed.peerDependencies ?? {}, {});
  const lock = JSON.parse(await readFile(join(target, "package-lock.json"), "utf8")) as {
    packages: Record<string, { link?: boolean }>;
  };
  assert.deepEqual(Object.keys(lock.packages).toSorted(), [
    "",
    "node_modules/@agent-teams/payments-core",
    `node_modules/${name}`,
  ]);
  assert.notEqual(lock.packages[`node_modules/${name}`]?.link, true);
  await writeFile(
    join(target, "index.ts"),
    'import { createNowPaymentsProductionProvider, createNowPaymentsProvider, type NowPaymentsProductionOptions, type NowPaymentsSyntheticOptions } from "@agent-teams/payments-nowpayments";\nimport type { PaymentProvider } from "@agent-teams/payments-core/provider";\nconst create = (input: NowPaymentsSyntheticOptions): PaymentProvider => createNowPaymentsProvider(input);\nconst live = (input: NowPaymentsProductionOptions): PaymentProvider => createNowPaymentsProductionProvider(input);\nvoid create;\nvoid live;\n',
  );
  for (const profile of profiles) {
    await writeFile(
      join(target, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2024",
          module: profile === "Bundler" ? "ESNext" : "NodeNext",
          moduleResolution: profile,
          strict: true,
          exactOptionalPropertyTypes: true,
          noUncheckedIndexedAccess: true,
          skipLibCheck: false,
          noEmit: true,
          types: [],
        },
        include: ["index.ts"],
      }),
    );
    await command(process.execPath, [compiler, "-p", "tsconfig.json"], target);
  }
  // Run the candidate's sandbox and production suites against the installed archive.
  const candidateTests = ["sandbox.test.ts", "production.test.ts"];
  const sourceImport = 'from "../../../src/index.ts"';
  for (const file of candidateTests) {
    const candidateTest = await readFile(
      join(repository, "packages/payments-nowpayments/test/features/nowpayments-integration", file),
      "utf8",
    );
    assert.equal(candidateTest.split(sourceImport).length, 2, "Expected one source facade import");
    await writeFile(join(target, file), candidateTest.replace(sourceImport, `from "${name}"`));
  }
  const output = await command(process.execPath, ["--test", ...candidateTests], target);
  console.log(output);
  // Retain the exact tested pair for the stacked consumer; keep it outside the release set.
  if (process.argv[2] === undefined) {
    const handoff = join(repository, ".artifacts", "nowpayments-candidate");
    await mkdir(handoff, { recursive: true });
    await copyFile(archive, join(handoff, basename(archive)));
    await copyFile(core, join(handoff, basename(core)));
  }
  const proof = {
    status: "passed",
    candidateOnly: true,
    package: name,
    node: process.versions.node,
    archiveSha256: createHash("sha256")
      .update(await readFile(archive))
      .digest("hex"),
    coreArchiveSha256: createHash("sha256")
      .update(await readFile(core))
      .digest("hex"),
    resolvers: profiles,
    standaloneInstall: true,
    externalSandboxQualified: false,
  };
  await mkdir(join(repository, ".artifacts"), { recursive: true });
  await writeFile(
    join(repository, `.artifacts/packed-npm-node-${process.versions.node}-nowpayments.json`),
    `${JSON.stringify(proof, null, 2)}\n`,
  );
  console.log(JSON.stringify(proof, null, 2));
}

try {
  await qualifyMixedHost(
    join(root, "mixed-host"),
    tarballs,
    catalog,
    compiler,
    process.argv[2] === "npm" ? "npm" : "pnpm",
  );
  await qualifyNowPaymentsCandidate();
  if (process.argv[2] === "npm") {
    await qualifyNpmQueueConsumer(join(root, "npm-postgres-root"), packages, compiler, false);
    await qualifyNpmQueueConsumer(join(root, "npm-queue"), packages, compiler, true);
    await qualifyNpmConsumer(join(root, "npm"), packages, compiler);
  } else {
    for (const plain of [true, false]) {
      const target = join(root, plain ? "plain" : "adapters");
      await mkdir(target);
      const dependencies: Record<string, string> = {};
      for (const [name, tarball] of tarballs) {
        if (!plain || name === "@agent-teams/payments-core") {
          dependencies[name] = `file:${tarball}`;
        }
      }
      if (!plain) {
        for (const name of [
          "@get-modular/core",
          "@get-modular/assembly",
          "@get-modular/resources",
          "pg",
          "@types/pg",
          "pg-boss",
        ]) {
          const version = catalog[name];
          assert.ok(
            version !== undefined && /^\d+\.\d+\.\d+$/u.test(version),
            `Missing exact selected peer pin ${name}`,
          );
          dependencies[name] = version;
        }
      }
      await writeFile(
        join(target, "package.json"),
        JSON.stringify({
          private: true,
          type: "module",
          dependencies,
          packageManager: "pnpm@11.25.0",
        }),
      );
      // Every internal transitive dependency must resolve to this build, before these versions
      // exist in a registry. pnpm 11 reads overrides from the workspace file, not package.json.
      const overrides = Object.entries(dependencies).filter(([name]) =>
        name.startsWith("@agent-teams/payments-"),
      );
      await writeFile(
        join(target, "pnpm-workspace.yaml"),
        `overrides:\n${overrides.map(([name, value]) => `  ${JSON.stringify(name)}: ${JSON.stringify(value)}`).join("\n")}\n  "@types/node": "24.13.3"\n`,
      );
      // A fresh CI cache contains the locked package bytes but may lack registry metadata.
      // Permit that metadata lookup while reusing cached bytes for this new consumer graph.
      await pnpm(
        [
          "install",
          "--prefer-offline",
          "--ignore-scripts",
          "--lockfile=false",
          "--strict-peer-dependencies",
        ],
        target,
      );
      const source = packages
        .filter((item) => dependencies[item.name] !== undefined)
        .flatMap((item) => item.entrypoints)
        .filter((name) => !name.endsWith("/observation"))
        .map((name, index) => `import * as api${index} from '${name}';\nvoid api${index};`)
        .join("\n");
      await writeFile(join(target, "index.ts"), source);
      for (const profile of profiles) {
        await writeFile(
          join(target, "tsconfig.json"),
          JSON.stringify({
            compilerOptions: {
              target: "ES2024",
              module: profile === "Bundler" ? "ESNext" : "NodeNext",
              moduleResolution: profile,
              strict: true,
              exactOptionalPropertyTypes: true,
              noUncheckedIndexedAccess: true,
              skipLibCheck: false,
              noEmit: true,
              types: [],
            },
            include: ["index.ts"],
          }),
        );
        await command(process.execPath, [compiler, "-p", "tsconfig.json"], target);
        report.push({
          consumer: plain ? "plain" : "adapters",
          resolution: profile,
          strict: true,
          exactOptionalPropertyTypes: true,
          noUncheckedIndexedAccess: true,
          skipLibCheck: false,
          passed: true,
        });
      }
      await command(process.execPath, ["--input-type=module", "-e", source], target);
      if (plain) {
        await command(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            "for (const dependency of ['@get-modular/core','@get-modular/observation','@paddle/paddle-node-sdk','pg','pg-boss','drizzle-orm','mysql2','@agent-teams/engineering-foundation','node-or-bun']) { try { import.meta.resolve(dependency); throw new Error('Unexpected optional dependency '+dependency); } catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; } }",
          ],
          target,
        );
      } else {
        // The installed peer graph must resolve one physical Resources copy for every GM consumer.
        const expected = (
          await command(
            process.execPath,
            [
              "--input-type=module",
              "-e",
              "import {realpathSync} from 'node:fs'; import {fileURLToPath} from 'node:url'; console.log(realpathSync(fileURLToPath(import.meta.resolve('@get-modular/resources'))));",
            ],
            target,
          )
        ).trim();
        const packageManifest = JSON.parse(
          await readFile(
            join(target, "node_modules/@agent-teams/payments-get-modular/package.json"),
            "utf8",
          ),
        ) as { name: string };
        assert.equal(packageManifest.name, "@agent-teams/payments-get-modular");
        const observed = (
          await command(
            process.execPath,
            [
              "--input-type=module",
              "-e",
              "import {createRequire} from 'node:module'; import {realpathSync} from 'node:fs'; const require=createRequire(import.meta.resolve('@agent-teams/payments-get-modular')); console.log(realpathSync(require.resolve('@get-modular/resources')));",
            ],
            target,
          )
        ).trim();
        assert.equal(
          observed,
          expected,
          "GM integration and host must share the same physical Resources package",
        );
        // The optional subpath must not make the static runtime or declarations require Observation.
        await command(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            "try { import.meta.resolve('@get-modular/observation'); throw new Error('Unexpected optional Observation'); } catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; }",
          ],
          target,
        );
      }
    }
    await mkdir(join(repository, ".artifacts"), { recursive: true });
    await writeFile(
      join(repository, ".artifacts/packed-consumers.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    console.log(JSON.stringify(report, null, 2));
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
