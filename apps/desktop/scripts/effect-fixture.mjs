import { readFile, realpath, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const workspaceId = "5f0c8d2e-3b7a-4c1e-9d24-6a8f1b2c3d4e";

// A returning user's data: a version-1 catalogue whose Active workspace references an existing file.
export async function seedWorkspace(directory, contents) {
	const todoPath = join(await realpath(directory), "todo.txt");
	const cataloguePath = join(directory, "workspaces.json");
	await writeFile(todoPath, contents);
	await writeFile(
		cataloguePath,
		`${JSON.stringify(
			{
				version: 1,
				active_workspace_id: workspaceId,
				workspaces: [
					{
						id: workspaceId,
						name: "Fixture",
						color: "blue",
						todo_path: todoPath,
						created_at: "2026-01-01T00:00:00Z",
					},
				],
			},
			null,
			2
		)}\n`
	);
	return { todoPath, cataloguePath };
}

// Identical bytes are not enough: an atomic rewrite replaces the inode and modification time.
export async function fingerprint(path) {
	const [bytes, info] = await Promise.all([readFile(path), stat(path)]);
	return { contents: bytes.toString("base64"), ino: info.ino, mtimeMs: info.mtimeMs };
}

// Launch like a user would: isolated data, hidden window and no development overrides.
export function launchEnvironment(directory) {
	const environment = { ...process.env, TUXEDO_USER_DATA: directory, TUXEDO_TEST_HIDDEN: "1" };
	for (const name of [
		"ELECTRON_RUN_AS_NODE",
		"ELECTRON_DISABLE_WEB_SECURITY",
		"ELECTRON_IGNORE_CERTIFICATE_ERRORS",
		"NODE_OPTIONS",
		"NODE_PATH",
		"TUXEDO_RENDERER_ORIGIN",
	])
		delete environment[name];
	return environment;
}

export const effectRoot = (page) => page.locator('[data-renderer="effect"]');

// The plain description of the first open Todo item, which every renderer displays.
export function firstOpenDescription(contents) {
	for (const line of contents.split(/\r?\n/)) {
		if (!line.trim() || line.startsWith("x ")) continue;
		const words = line
			.replace(/^\([A-Z]\) /, "")
			.replace(/^(\d{4}-\d{2}-\d{2} ){1,2}/, "")
			.split(" ");
		const end = words.findIndex((word) => /^[+@]\S|^[^\s:]+:[^\s:]/.test(word));
		const description = words.slice(0, end < 0 ? undefined : end).join(" ");
		if (description) return description;
	}
	throw Error("The fixture needs an open Todo item with a plain description");
}
