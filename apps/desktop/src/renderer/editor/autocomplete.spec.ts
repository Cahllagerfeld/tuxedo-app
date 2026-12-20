import { describe, expect, it } from "vitest";

import type { TodoItem } from "@tuxedo/contracts/todo";

import { applySuggestion, suggestions } from "./autocomplete";

const item = (projects: string[], contexts: string[]): TodoItem => ({
	line_number: 1,
	raw: "task",
	completed: false,
	priority: null,
	creation_date: null,
	completion_date: null,
	description: "task",
	edit: { description: "task", metadata: [] },
	projects,
	contexts,
	metadata: {},
});

const items = [item(["Work", "home"], ["phone"]), item(["work", "writing"], ["Phone", "pc"])];

const today = "2026-12-20";

const at = (template: string) => [template.replace("|", ""), template.indexOf("|")] as const;

const values = (template: string) =>
	suggestions(items, today, ...at(template)).map(({ value }) => value);

describe("suggestions", () => {
	it("matches the prefix case-insensitively, keeping distinct spellings", () => {
		const sorted = (found: string[]) => found.toSorted();
		expect(sorted(values("call +W|"))).toEqual(["+Work", "+work", "+writing"]);
		expect(sorted(values("call @|"))).toEqual(["@Phone", "@pc", "@phone"]);
	});

	it("matches up to a mid-line caret and omits the exact current token", () => {
		expect(values("call +wo|rk today")).toEqual(["+Work"]);
	});

	it("ignores embedded sigils", () => {
		expect(values("mail a@p|")).toEqual([]);
		expect(values("2+w|")).toEqual([]);
	});

	it("offers labelled ISO dates for a standalone lowercase due: or t: key, omitting the exact token", () => {
		expect(suggestions(items, today, ...at("pay due:tom|"))).toEqual([
			{ kind: "due:", value: "due:2026-12-21", label: "Tomorrow", date: "2026-12-21" },
		]);
		expect(values("pay t:3D| +Bills")).toEqual(["t:2026-12-23"]);
		expect(values("pay due:2026-12-20|1")).toEqual(["due:2026-12-20"]);
		expect(values("pay due:2026-12-21|")).toEqual([]);
		for (const ignored of ["pay Due:|", "pay xdue:|", "pay du|e:", "pay at:|"])
			expect(values(ignored)).toEqual([]);
	});
});

describe("applySuggestion", () => {
	it("replaces only the date token with a same-key value, preserving spacing and caret", () => {
		expect(applySuggestion(...at("pay\t due:to|m  +Bills"), "due:2026-12-21")).toEqual({
			text: "pay\t due:2026-12-21  +Bills",
			caret: 19,
		});
		expect(applySuggestion(...at("pay t:|"), "due:2026-12-21")).toEqual({
			text: "pay t:",
			caret: 6,
		});
	});
});
