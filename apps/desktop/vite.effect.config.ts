import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type UserConfig } from "vite";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { desktopElectron } from "./vite.electron.ts";

// Opt-in Effect UI renderer: a plain HTML entry without the SvelteKit plugin or adapter.
// Outputs mirror the default `build` and `dist-electron` pair under `effect-out`, so main
// finds its renderer at `../build` and the default outputs stay intact.
const desktop = fileURLToPath(new URL(".", import.meta.url));
const output = join(desktop, "effect-out");

export default defineConfig(async (): Promise<UserConfig> => ({
	root: join(desktop, "src/renderer"),
	envDir: desktop,
	publicDir: false,
	base: "./",
	plugins: [
		...(process.env.VITEST ? [] : await desktopElectron(desktop, join(output, "dist-electron"))),
		tailwindcss(),
	],
	build: {
		outDir: join(output, "build"),
		emptyOutDir: true,
		// The renderer CSP allows fonts and images only from 'self', so never inline assets.
		assetsInlineLimit: 0,
	},
	clearScreen: false,
	server: {
		port: 1420,
		strictPort: true,
		host: "127.0.0.1",
	},
}));
