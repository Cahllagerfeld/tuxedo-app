import "./styles.css";
import { Effect, Fiber, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { localToday } from "#lib/modules/todo/domain/todo-due.ts";
import { App } from "./App";
import { Desktop } from "./Desktop";

const Main = Layer.suspend(() =>
	BrowserHost.mount(App, { today: localToday() }, document.getElementById("app")!)
).pipe(Layer.provide(Desktop.layer));

const running = Effect.runFork(Layer.launch(Main));

// Interrupting the mount removes the Todo-file change listener before the page goes away.
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(running)), { once: true });
