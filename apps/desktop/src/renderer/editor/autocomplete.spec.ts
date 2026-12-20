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

const at = (template: string) => [template.replace("|", ""), template.indexOf("|")] as const;

describe("suggestions", () => {
	it("matches the prefix case-insensitively, keeping distinct spellings", () => {
		const sorted = (values: string[]) => [...values].sort();
		expect(sorted(suggestions(items, ...at("call +W|")))).toEqual(["+Work", "+work", "+writing"]);
		expect(sorted(suggestions(items, ...at("call @|")))).toEqual(["@Phone", "@pc", "@phone"]);
	});

	it("matches up to a mid-line caret and omits the exact current token", () => {
		expect(suggestions(items, ...at("call +wo|rk today"))).toEqual(["+Work"]);
	});

	it("ignores embedded sigils", () => {
		expect(suggestions(items, ...at("mail a@p|"))).toEqual([]);
		expect(suggestions(items, ...at("2+w|"))).toEqual([]);
	});
});

describe("applySuggestion", () => {
	it("replaces the whole token, preserving surrounding text and spacing", () => {
		expect(applySuggestion(...at("call  +wo|rk\ttoday"), "+Work")).toEqual({
			text: "call  +Work\ttoday",
			caret: 11,
		});
	});
});
