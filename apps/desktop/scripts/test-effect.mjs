import { effectRoot, fingerprint, launchEnvironment, seedWorkspace } from "./effect-fixture.mjs";
import { readConfirmation } from "./read-confirmation.mjs";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { listPackage } from "@electron/asar";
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
	let entries = [];
	if (packaged) {
		await cp(resolve(`effect-out/out/Tuxedo-darwin-${process.arch}/Tuxedo.app`), bundle, {
			recursive: true,
			verbatimSymlinks: true,
		});
		entries = listPackage(join(bundle, "Contents/Resources/app.asar"));
		for (const required of [
			"/build/index.html",
			"/dist-electron/main.js",
			"/dist-electron/preload.cjs",
		])
			assert(entries.includes(required), `Package is missing ${required}`);
	}
	application = await electron.launch({
		executablePath: packaged ? join(bundle, "Contents/MacOS/Tuxedo") : electronPath,
		args: packaged ? [] : [resolve("effect-out/dist-electron/main.js")],
		cwd: directory,
		env: launchEnvironment(directory),
		timeout: 20000,
	});
	const page = await application.firstWindow();
	page.setDefaultTimeout(10000);
	const root = effectRoot(page);
	// Startup restoration crosses the real preload, IPC and backend into the Effect root.
	await root.getByText("Call Mom").first().waitFor();
	await root.getByText("Plan sprint").first().waitFor();
	assert.equal(page.url(), "tuxedo://app/");
	console.log("Effect renderer restored the isolated Active workspace through the real preload.");

	if (packaged) {
		const host = await application.evaluate(({ app }) => ({
			isPackaged: app.isPackaged,
			appPath: app.getAppPath(),
		}));
		assert.equal(host.isPackaged, true);
		const bundles = [bundle, await realpath(bundle)];
		assert(
			bundles.some((path) => host.appPath.startsWith(path + sep)),
			`Application must run from the copy, not ${host.appPath}`
		);
		// Every bundled renderer file resolves through the packaged protocol.
		const assets = entries.filter((path) => /^\/build\/.*\.[^/]+$/.test(path));
		for (const asset of assets) {
			const result = await application.evaluate(async ({ net }, path) => {
				const response = await net.fetch(`tuxedo://app${path.slice("/build".length)}`);
				return { status: response.status, bytes: (await response.arrayBuffer()).byteLength };
			}, asset);
			assert.equal(result.status, 200, asset);
			assert(result.bytes > 0, asset);
		}
		// The displayed document applied its stylesheets and used fonts under the packaged CSP.
		const loaded = await page.evaluate(async () => {
			await document.fonts.ready;
			const stylesheets = [...document.querySelectorAll('link[rel="stylesheet"]')];
			return {
				urls: [...stylesheets.map((link) => link.href), ...[...document.scripts].map((s) => s.src)],
				unappliedStylesheets: stylesheets.filter((link) => !link.sheet).map((link) => link.href),
				failedFonts: [...document.fonts]
					.filter((font) => font.status === "error")
					.map((font) => font.family),
			};
		});
		assert(loaded.urls.length > 0, "Renderer assets must load from the bundle");
		for (const url of loaded.urls.filter(Boolean))
			assert(url.startsWith("tuxedo://app/"), `Unexpected asset origin: ${url}`);
		assert.deepEqual(loaded.unappliedStylesheets, []);
		assert.deepEqual(loaded.failedFonts, []);
		console.log(
			`Copied package ran outside the checkout and resolved ${assets.length} bundled assets.`
		);
	} else {
		// Mounting and displaying the session is read-only.
		assert.deepEqual(await fingerprint(todoPath), seeded.todo, "Startup changed the Todo file");
		assert.deepEqual(await fingerprint(cataloguePath), seeded.catalogue, "Startup changed data");
		assert.equal((await readConfirmation(page)).undoLabel, undefined, "Startup wrote a Todo item");
		// A real disk change reaches the backend observer, then the displayed List.
		await page.evaluate(() => {
			window.effectTestObserved = false;
			const stop = window.desktop.onTodoFileChanged(() => {
				stop();
				window.effectTestObserved = true;
			});
		});
		await writeFile(todoPath, external);
		await page.waitForFunction(() => window.effectTestObserved);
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
