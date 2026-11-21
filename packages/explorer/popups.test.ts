import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { expect, it } from "vitest";
import { InfoTip } from "./InfoTip";
import {
  innermostPopup,
  popupsOutside,
  popupsToCloseOnOpen,
} from "./popups";

/** A popup stand-in: contains itself, its listed children and their descendants. */
function popup(name: string, children: object[] = []) {
  const node = {
    name,
    contains(other: unknown): boolean {
      return (
        other === node ||
        children.some(
          (child) =>
            child === other ||
            ("contains" in child &&
              (child as { contains(o: unknown): boolean }).contains(other)),
        )
      );
    },
  };
  return node;
}

it("closes open popups when the press lands outside them", () => {
  const canvas = {};
  const tools = popup("tools"),
    info = popup("info");
  expect(popupsOutside([tools, info], canvas)).toEqual([tools, info]);
});

it("keeps the popup that was pressed, and its ancestors, open", () => {
  const button = {};
  const nested = popup("nested", [button]);
  const outer = popup("outer", [nested]);
  const other = popup("other");
  expect(popupsOutside([outer, nested, other], button)).toEqual([other]);
});

it("leaves only one popup chain open when another opens", () => {
  const nested = popup("nested");
  const outer = popup("outer", [nested]);
  const filters = popup("filters");
  expect(popupsToCloseOnOpen([filters, outer, nested], nested)).toEqual([
    filters,
  ]);
  expect(popupsToCloseOnOpen([filters, outer], outer)).toEqual([filters]);
});

it("closes the innermost popup first on Escape", () => {
  const outer = popup("outer"),
    nested = popup("nested");
  expect(innermostPopup([outer, nested])).toBe(nested);
  expect(innermostPopup([])).toBeUndefined();
});

it("marks info tips as dismissible popups", () => {
  const html = renderToStaticMarkup(
    createElement(InfoTip, { label: "About", children: "rules" }),
  );
  expect(html).toContain("data-popup");
});
