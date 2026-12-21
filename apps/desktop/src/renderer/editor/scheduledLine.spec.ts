import { describe, expect, it } from "vitest";

import { scheduledLine } from "./scheduledLine";

describe("scheduledLine", () => {
	it("replaces only the effective repeated token and leaves the other date untouched", () => {
		const raw = "(A) 2026-12-01 Call  Sam due:2026-01-01 +Launch due:soon\tt:2027-02-01 @phone";
		expect(scheduledLine({ raw }, "due", "2027-01-18")).toBe(
			"(A) 2026-12-01 Call  Sam due:2026-01-01 +Launch due:2027-01-18\tt:2027-02-01 @phone"
		);
	});

	it("clears every token of the key so a shadowed date cannot resurface", () => {
		expect(
			scheduledLine({ raw: "t:2026-01-01 Plan  trip t:2027-01-01 due:2027-02-01" }, "t", null)
		).toBe("Plan  trip due:2027-02-01");
	});
});
