import { launchEnvironment, seedWorkspace } from "./effect-fixture.mjs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

// Manual comparison captures; never part of CI. Each build opens its own copy of one fixture.
const { values } = parseArgs({
	options: {
		out: { type: "string" },
		fixture: { type: "string" },
		"ready-text": { type: "string" },
		builds: { type: "string", default: "old,new" },
	},
});
const cwd = process.cwd();
if (!values.out || (values.fixture && !values["ready-text"]))
	throw Error(
		"Usage: effect-screenshots.mjs --out <directory> [--fixture <todo.txt> --ready-text <item text>]"
	);
const out = resolve(cwd, values.out);
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const contents = await readFile(
	values.fixture ? resolve(cwd, values.fixture) : resolve("../../examples/todo.txt"),
	"utf8"
);
// Both renderers show this item once the restored Workspace is displayed.
const readyText = values["ready-text"] ?? "Review todo.txt parser";
const entries = { old: "dist-electron/main.js", new: "effect-out/dist-electron/main.js" };
const builds = values.builds.split(",");
for (const build of builds) assert(build in entries, `Unknown build ${build}`);
const sizes = { wide: [1440, 900], narrow: [720, 900] };
await mkdir(out, { recursive: true });

for (const build of builds) {
	const directory = await mkdtemp(join(tmpdir(), `tuxedo-screenshots-${build}-`));
	let application;
	try {
		await seedWorkspace(directory, contents);
		application = await electron.launch({
			executablePath: electronPath,
			args: [resolve(entries[build])],
			cwd: directory,
			env: launchEnvironment(directory),
			timeout: 20000,
		});
		const page = await application.firstWindow();
		page.setDefaultTimeout(15000);
		for (const [size, [width, height]] of Object.entries(sizes))
			for (const theme of ["light", "dark"]) {
				// Load at the final size and theme so no resize or theme transition is captured.
				await application.evaluate(
					({ BrowserWindow, nativeTheme }, { width, height, theme }) => {
						nativeTheme.themeSource = theme;
						BrowserWindow.getAllWindows()[0].setContentSize(width, height);
					},
					{ width, height, theme }
				);
				await page.waitForFunction(
					([width, height]) => innerWidth === width && innerHeight === height,
					[width, height]
				);
				await page.reload();
				await page.getByText(readyText).first().waitFor();
				await page.waitForFunction(
					(dark) => matchMedia("(prefers-color-scheme: dark)").matches === dark,
					theme === "dark"
				);
				await page.evaluate(async () => {
					await document.fonts.ready;
					await Promise.all(
						document
							.getAnimations()
							.filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
							.map((animation) => animation.finished.catch(() => {}))
					);
				});
				// capturePage renders hidden windows without showing them.
				const png = await application.evaluate(async ({ BrowserWindow }) => {
					const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
					return image.isEmpty() ? null : image.toPNG().toString("base64");
				});
				assert(png, `Empty capture for ${build} ${size} ${theme}`);
				const file = join(out, `${build}-${size}-${theme}.png`);
				await writeFile(file, Buffer.from(png, "base64"));
				console.log(file);
			}
	} finally {
		try {
			await application?.close();
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	}
}
