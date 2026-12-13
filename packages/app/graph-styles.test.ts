import { expect, it } from "vitest";
import { applyGraphStyle, captureGraphStyle } from "./graph-styles";
import { palette, typeStyle } from "./appearance";
import hdc from "../../crates/dataprobe-core/src/hdc-style.json";
import type { Source } from "./types";
const source: Source = {
  sourceId: "test",
  sessionId: "s",
  name: "style fixture",
  path: "/data",
  diagnostic: null,
  tables: [
    {
      name: "people",
      path: "/data/people.lance",
      version: 1,
      rows: 1,
      fields: [
        { name: "name", dataType: "Utf8", nullable: false, children: [] },
      ],
    },
  ],
  mapping: {
    version: 1,
    nodes: [
      { label: "Person", table: "people", key: "id", display: "name" },
      { label: "Vehicle", table: "vehicles", key: "id", display: null },
    ],
    edges: [],
  },
  workspace: { revision: 0, mapping: null, appearance: {} },
};
it("ships the HDC Labs palette as the default for every newly styled type", () => {
  expect(hdc.name).toBe("HDC Labs");
  expect(palette[0]).toBe("#CD6F3E");
  expect(typeStyle(source, "Person").color).toBe(hdc.palette[0]);
  expect(typeStyle(source, "Vehicle").color).toBe(hdc.palette[1]);
});
it("captures presentation without source data and reapplies by type without mutating the preset", () => {
  const custom = {
    ...source,
    workspace: {
      ...source.workspace,
      appearance: {
        Person: {
          icon: "car",
          color: "#123456",
          size: 20,
          display: "name",
          displayTemplate: "{name|upper}",
          subtitleTemplate: "A person",
        },
      },
    },
  };
  const style = captureGraphStyle(custom, "  My style  ");
  expect(style.name).toBe("My style");
  expect(style).not.toHaveProperty("path");
  const applied = applyGraphStyle(source, style);
  expect(applied.Person).toEqual(custom.workspace.appearance.Person);
  applied.Person.color = "#000000";
  expect(style.appearance.Person.color).toBe("#123456");
});
it("uses the preset palette for new types and falls back from display fields absent in another source", () => {
  const style = captureGraphStyle(source, "Reusable");
  style.appearance.Person.display = "missing";
  delete style.appearance.Vehicle;
  const applied = applyGraphStyle(source, style);
  expect(applied.Person.display).toBe("name");
  expect(applied.Vehicle.color).toBe(style.palette[1]);
  const branded = applyGraphStyle(source, hdc);
  expect(branded.Person.color).toBe("#CD6F3E");
  expect(branded.Person.display).toBe("name");
});
it("keeps each source's map columns when capturing and applying a style", () => {
  const located = {
    ...source,
    workspace: {
      ...source.workspace,
      appearance: {
        Person: {
          icon: "user",
          color: "#123456",
          size: 20,
          display: "name",
          latitude: "lat",
          longitude: "lon",
        },
      },
    },
  };
  const style = captureGraphStyle(located, "Located");
  expect(style.appearance.Person).not.toHaveProperty("latitude");
  expect(style.appearance.Person).not.toHaveProperty("longitude");
  // An older preset that carried other columns neither erases nor replaces these.
  const older = {
    ...style,
    appearance: {
      Person: { ...style.appearance.Person, latitude: "y", longitude: "x" },
    },
  };
  const applied = applyGraphStyle(located, older);
  expect(applied.Person.latitude).toBe("lat");
  expect(applied.Person.longitude).toBe("lon");
  expect(applyGraphStyle(source, older).Person).not.toHaveProperty("latitude");
});
