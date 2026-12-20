import "./styles.css";
import { Effect, Fiber, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { localToday } from "#lib/modules/todo/domain/todo-due.ts";
import { App } from "./App";
import { Desktop } from "./Desktop";

// The entry provides only the platform: this window's preload bridge. Reading
// `document` and `window` inside the Layer keeps importing this module inert.
const Main = Layer.suspend(() =>
	BrowserHost.mount(App, { today: localToday() }, document.getElementById("app")!)
).pipe(Layer.provide(Desktop.layer));

const running = Effect.runFork(Layer.launch(Main));

// Closing the mount's Scope stops the root's Subscriptions, which removes the
// Todo-file change listener from the bridge before the page goes away.
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(running)), { once: true });
