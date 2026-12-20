import { fingerprint, launchEnvironment, seedWorkspace } from "./effect-fixture.mjs";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import assert from "node:assert/strict";

// Opt-in checks for the Effect renderer build. Without arguments this launches
// effect-out/dist-electron/main.js; --packaged launches a copy of the packaged app.
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const packaged = process.argv.includes("--packaged");
if (packaged && process.platform !== "darwin") throw Error("The packaged check requires macOS");
const directory = await mkdtemp(join(tmpdir(), "tuxedo-effect-"));
const initial = "(A) Call Mom +Family @phone\nPlan sprint +Launch\r\nx 2026-07-10 Finished\n";
const external = "(B) External insertion +Observed @desk\nPlan sprint +Launch\r\n";
let application;
try {
	const { todoPath, cataloguePath } = await seedWorkspace(directory, initial);
	const seeded = { todo: await fingerprint(todoPath), catalogue: await fingerprint(cataloguePath) };
	const bundle = join(directory, "Tuxedo.app");
	if (packaged)
		await cp(resolve(`effect-out/out/Tuxedo-darwin-${process.arch}/Tuxedo.app`), bundle, {
			recursive: true,
			verbatimSymlinks: true,
		});
	application = await electron.launch({
		executablePath: packaged ? join(bundle, "Contents/MacOS/Tuxedo") : electronPath,
		args: packaged ? [] : [resolve("effect-out/dist-electron/main.js")],
		cwd: directory,
		env: launchEnvironment(directory),
		timeout: 20000,
	});
	const page = await application.firstWindow();
	page.setDefaultTimeout(10000);
	const root = page.locator('[data-renderer="effect"]');
	// Startup restoration crosses the real preload, IPC and backend into the Effect root.
	await root.getByText("Call Mom").first().waitFor();
	await root.getByText("Plan sprint").first().waitFor();
	assert.deepEqual(
		await page.evaluate(() => [typeof window.require, typeof window.process]),
		["undefined", "undefined"],
		"Node capabilities reached the renderer"
	);
	console.log("Effect renderer restored the isolated Active workspace through the real preload.");

	if (packaged) {
		const appPath = await application.evaluate(({ app }) => app.isPackaged && app.getAppPath());
		assert(
			appPath && [bundle, await realpath(bundle)].some((path) => appPath.startsWith(path + sep)),
			`Application must run packaged from the copy, not ${appPath}`
		);
		// Bundled styles and fonts load from the copy under the packaged content security policy.
		const styles = await page.evaluate(async () => {
			await document.fonts.ready;
			const sheets = [...document.querySelectorAll('link[rel="stylesheet"]')];
			return {
				sheets: sheets.length,
				unapplied: sheets.filter((link) => !link.sheet).map((link) => link.href),
				loadedFonts: [...document.fonts].filter((font) => font.status === "loaded").length,
				failedFonts: [...document.fonts]
					.filter((font) => font.status === "error")
					.map((font) => font.family),
			};
		});
		assert(styles.sheets > 0 && styles.loadedFonts > 0, JSON.stringify(styles));
		assert.deepEqual(styles.unapplied, []);
		assert.deepEqual(styles.failedFonts, []);
		console.log("Copied package launched outside the checkout with its bundled styles and fonts.");
	} else {
		// Mounting and displaying the session is read-only.
		assert.deepEqual(await fingerprint(todoPath), seeded.todo, "Startup changed the Todo file");
		assert.deepEqual(await fingerprint(cataloguePath), seeded.catalogue, "Startup changed data");
		await writeFile(todoPath, external);
		await root.getByText("External insertion").first().waitFor();
		await root.getByText("Call Mom").first().waitFor({ state: "detached" });
		assert.equal(await readFile(todoPath, "utf8"), external, "Refresh must not write");
		assert.deepEqual(await fingerprint(cataloguePath), seeded.catalogue, "Refresh changed data");
		console.log("External Todo-file edit refreshed the Effect List without writing.");
	}
} finally {
	try {
		await application?.close();
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}
