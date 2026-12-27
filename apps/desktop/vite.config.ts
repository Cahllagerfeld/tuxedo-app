import { join } from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import type { ElectronOptions } from "vite-plugin-electron";
import electron from "vite-plugin-electron/simple";
import { defineConfig, type ViteUserConfig } from "vitest/config";

const desktop = fileURLToPath(new URL(".", import.meta.url));
const rendererOrigin = "http://127.0.0.1:1420";

function desktopElectron() {
	let started = false;
	const start: NonNullable<ElectronOptions["onstart"]> = async ({ startup }) => {
		// The plugin's convenience environment flags must not weaken desktop isolation.
		delete process.env.ELECTRON_DISABLE_WEB_SECURITY;
		delete process.env.ELECTRON_IGNORE_CERTIFICATE_ERRORS;
		started = await startup(["."], {
			cwd: desktop,
			env: { ...process.env, TUXEDO_RENDERER_ORIGIN: rendererOrigin },
		});
	};
	const output = { root: desktop, build: { outDir: join(desktop, "dist-electron") } };
	return electron({
		main: { entry: join(desktop, "electron/main.ts"), onstart: start, vite: output },
		preload: {
			input: join(desktop, "electron/preload.ts"),
			onstart: async (context) => {
				if (started) context.reload();
				else await start(context);
			},
			vite: {
				...output,
				build: {
					...output.build,
					rolldownOptions: {
						output: { entryFileNames: "preload.cjs", codeSplitting: false },
					},
				},
			},
		},
	});
}

export default defineConfig(async (): Promise<ViteUserConfig> => ({
	root: join(desktop, "src/renderer"),
	envDir: desktop,
	publicDir: false,
	base: "./",
	plugins: [...(process.env.VITEST ? [] : await desktopElectron()), tailwindcss()],
	build: {
		outDir: join(desktop, "build"),
		rolldownOptions: {
			input: ["index.html", "quick-add.html"].map((page) => join(desktop, "src/renderer", page)),
		},
		emptyOutDir: true,
		// The renderer CSP allows fonts and images only from 'self', so never inline assets.
		assetsInlineLimit: 0,
	},
	test: { environment: "node", expect: { requireAssertions: true } },
	clearScreen: false,
	server: { port: 1420, strictPort: true, host: "127.0.0.1" },
}));
