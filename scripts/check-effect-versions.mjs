// Fails when Effect versions drift: every `effect` / `@effect/*` dependency must use the
// `effect` catalog, all catalog entries must share one version, and the .repos/effect
// snapshot (and its README metadata) must be that same version.
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(new URL(path, `file://${root}`), "utf8");
const isEffectPackage = (name) => name === "effect" || name.startsWith("@effect/");
const dependencyFields = [
	"dependencies",
	"devDependencies",
	"peerDependencies",
	"optionalDependencies",
];

const errors = [];
const workspace = parse(read("pnpm-workspace.yaml"));
const catalog = workspace.catalogs?.effect ?? {};
const versions = new Set(Object.values(catalog).map(String));

if (!("effect" in catalog)) {
	errors.push("pnpm-workspace.yaml: the `effect` catalog must contain `effect`.");
}
for (const name of Object.keys(catalog)) {
	if (!isEffectPackage(name)) {
		errors.push(`pnpm-workspace.yaml: \`${name}\` does not belong in the \`effect\` catalog.`);
	}
}
if (versions.size > 1) {
	const entries = Object.entries(catalog).map(([name, version]) => `${name}@${version}`);
	errors.push(`pnpm-workspace.yaml: Effect catalog versions differ: ${entries.join(", ")}.`);
}

const manifests = globSync(
	workspace.packages.map((pattern) => `${pattern}/package.json`),
	{ cwd: root }
);
for (const manifest of manifests.toSorted()) {
	const pkg = JSON.parse(read(manifest));
	for (const field of dependencyFields) {
		for (const [name, specifier] of Object.entries(pkg[field] ?? {})) {
			if (!isEffectPackage(name)) continue;
			if (specifier !== "catalog:effect") {
				errors.push(`${manifest}: ${field}.${name} must be "catalog:effect", not "${specifier}".`);
			} else if (!(name in catalog)) {
				errors.push(`${manifest}: ${name} is missing from the \`effect\` catalog.`);
			}
		}
	}
}

const version = String(catalog.effect);
if (versions.size === 1) {
	const snapshotVersion = JSON.parse(read(".repos/effect/packages/effect/package.json")).version;
	if (snapshotVersion !== version) {
		errors.push(
			`.repos/effect is effect@${snapshotVersion} but the catalog uses ${version}; ` +
				"update the subtree as described in .repos/README.md."
		);
	}
	if (
		!read(".repos/README.md").includes(`Effect package version in this snapshot: \`${version}\``)
	) {
		errors.push(`.repos/README.md: snapshot metadata must list Effect version \`${version}\`.`);
	}
}

if (errors.length > 0) {
	console.error(`Effect version check failed:\n${errors.map((error) => `- ${error}`).join("\n")}`);
	process.exitCode = 1;
} else {
	console.log(`Effect packages and .repos/effect are all on ${version}.`);
}
