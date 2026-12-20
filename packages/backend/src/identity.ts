import { randomUUID } from "node:crypto";

import { Context, Layer } from "effect";

export class Identity extends Context.Service<
	Identity,
	{
		uuid: () => string;
		now: () => string;
	}
>()("tuxedo/backend/Identity") {}

export const identityLayer = Layer.succeed(Identity, {
	uuid: randomUUID,
	now: () => new Date().toISOString(),
});
