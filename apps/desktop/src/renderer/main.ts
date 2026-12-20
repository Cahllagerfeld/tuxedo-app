import "./styles.css";
import { Effect, Fiber, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { localToday } from "#lib/modules/todo/domain/todo-due.ts";
import { App } from "./App";
import { Desktop } from "./Desktop";
import { draftGuardLayer } from "./draftGuard";

const Main = Layer.suspend(() =>
	BrowserHost.mount(App, { today: localToday() }, document.getElementById("app")!)
).pipe(Layer.provide(Layer.merge(Desktop.layer, draftGuardLayer(window, window.desktop))));

const running = Effect.runFork(Layer.launch(Main));

window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(running)), { once: true });
