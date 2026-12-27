import "../styles.css";
import { Effect, Fiber, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";

import { draftGuardLayer } from "../draftGuard";
import { QuickAddHost } from "./QuickAddHost";
import { QuickAddPanel } from "./QuickAddPanel";

const Main = Layer.suspend(() =>
	BrowserHost.mount(QuickAddPanel, {}, document.getElementById("app")!)
).pipe(
	Layer.provide(
		Layer.merge(QuickAddHost.fromBridge(window.desktop), draftGuardLayer(window, window.desktop))
	)
);

const running = Effect.runFork(Layer.launch(Main));

window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(running)), { once: true });
