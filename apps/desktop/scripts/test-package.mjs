import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { listPackage } from "@electron/asar";
import { cp, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import assert from "node:assert/strict";
import { once } from "node:events";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const directory = await realpath(await mkdtemp(join(tmpdir(), "tuxedo-packaged-")));
const bundle = join(directory, "Tuxedo.app");
const visible = process.argv.includes("--visible");
const environment = {
	...process.env,
	TUXEDO_USER_DATA: directory,
	TUXEDO_TEST_HIDDEN: visible ? "0" : "1",
	// A packaged app must ignore a development origin and load its bundled renderer.
	TUXEDO_RENDERER_ORIGIN: "http://127.0.0.1:1",
};
for (const name of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_PATH"]) delete environment[name];
let application;
// After a failure the isolated instance may hold a native prompt, so cleanup kills it instead of closing.
const stop = async () => {
	const child = application?.process();
	application = undefined;
	if (!child || child.exitCode !== null || child.signalCode !== null) return;
	const exited = once(child, "exit", { signal: AbortSignal.timeout(5000) });
	child.kill("SIGKILL");
	await exited;
};
try {
	await cp(resolve(`out/Tuxedo-darwin-${process.arch}/Tuxedo.app`), bundle, {
		recursive: true,
		verbatimSymlinks: true,
	});
	const entries = listPackage(join(bundle, "Contents/Resources/app.asar"));
	for (const entry of ["/build/index.html", "/dist-electron/main.js", "/dist-electron/preload.cjs"])
		assert(entries.includes(entry), entry);
	assert(
		!entries.some((path) => path.startsWith("/node_modules/")),
		"Runtime packages are bundled"
	);
	assert(
		entries.every((path) => /^\/(build|dist-electron|package\.json|node_modules)(\/|$)/.test(path))
	);
	application = await electron.launch({
		executablePath: join(bundle, "Contents/MacOS/Tuxedo"),
		args: [],
		cwd: directory,
		env: environment,
		timeout: 20000,
	});
	const page = await application.firstWindow();
	page.setDefaultTimeout(10000);
	await page.getByText("No workspace open", { exact: true }).waitFor();
	assert.equal(page.url(), "tuxedo://app/");
	const appPath = await application.evaluate(({ app }) => app.isPackaged && app.getAppPath());
	assert(appPath?.startsWith(bundle + sep), `Application must run from the copy, not ${appPath}`);

	const assets = entries.filter(
		(path) => /\.(js|css|woff2)$/.test(path) && path.startsWith("/build/")
	);
	assert(assets.some((path) => path.endsWith(".woff2")));
	const fetched = (requests) =>
		application.evaluate(
			({ net }, requests) =>
				Promise.all(
					requests.map(async ([url, method = "GET"]) => {
						const response = await net.fetch(url, { method });
						return [response.status, (await response.arrayBuffer()).byteLength];
					})
				),
			requests
		);
	for (const [index, [status, bytes]] of (
		await fetched(assets.map((path) => [`tuxedo://app${path.slice("/build".length)}`]))
	).entries())
		assert(status === 200 && bytes > 0, assets[index]);
	assert.deepEqual(
		(
			await fetched([
				["tuxedo://other/index.html"],
				["tuxedo://app/%2e%2e%2fpackage.json"],
				["tuxedo://app/%"],
				["tuxedo://app/", "POST"],
			])
		).map(([status]) => status),
		[403, 403, 400, 403]
	);
	const styles = await page.evaluate(async () => {
		await document.fonts.ready;
		const sheets = [...document.querySelectorAll('link[rel="stylesheet"]')];
		return {
			sheets: sheets.length,
			unapplied: sheets.filter((link) => !link.sheet).map((link) => link.href),
			loaded: [...document.fonts].filter((font) => font.status === "loaded").length,
			failed: [...document.fonts]
				.filter((font) => font.status === "error")
				.map((font) => font.family),
		};
	});
	assert(styles.sheets > 0 && styles.loaded > 0, JSON.stringify(styles));
	assert.deepEqual(styles.unapplied, []);
	assert.deepEqual(styles.failed, []);
	console.log(
		"Copied package loaded its bundled renderer, styles and fonts under a constrained protocol."
	);

	// Bundled backend dependencies create, append and undo outside the checkout.
	const todoPath = join(directory, "todo.txt");
	await application.evaluate(({ dialog }, path) => {
		dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
	}, todoPath);
	await page.getByRole("button", { name: "New workspace", exact: true }).click();
	const setup = page.getByRole("dialog");
	await setup.getByRole("textbox", { name: "Name", exact: true }).fill("Packaged");
	await setup.getByRole("button", { name: "Create a Todo file…", exact: true }).click();
	await setup.getByText(todoPath, { exact: true }).waitFor();
	await setup.getByRole("button", { name: "Create workspace", exact: true }).click();
	await setup.waitFor({ state: "detached" });
	const quickAdd = page.getByRole("textbox", { name: "Add a Todo item", exact: true });
	await quickAdd.fill("Packaged item");
	await page
		.getByRole("button", { name: "Add", exact: true })
		.and(page.locator(":enabled"))
		.waitFor();
	await quickAdd.press("Enter");
	const item = page.getByRole("checkbox", { name: "Packaged item", exact: true });
	await item.waitFor();
	assert.match(await readFile(todoPath, "utf8"), /^\d{4}-\d{2}-\d{2} Packaged item$/);
	await page.reload();
	await item.waitFor();
	await page.getByRole("button", { name: "Undo creation", exact: true }).click();
	await item.waitFor({ state: "detached" });
	assert.equal(await readFile(todoPath, "utf8"), "");
	console.log("Packaged Workspace creation, Quick add, reload and Undo passed.");
} finally {
	try {
		await stop();
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}
