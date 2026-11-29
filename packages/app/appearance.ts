import hdcStyle from "../../crates/dataprobe-core/src/hdc-style.json";
/** One type-style resolver serves the schema, graph, legend and inspectors. */
import {
  faCircle,
  faUser,
  faBuilding,
  faFlask,
  faDatabase,
  faFileLines,
  faGlobe,
  faCode,
  faBook,
  faBolt,
  faUsers,
  faFolder,
  fas,
} from "@fortawesome/free-solid-svg-icons";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import type { Appearance, Entity, Source } from "./types";
const legacyIcons = {
  circle: faCircle,
  person: faUser,
  building: faBuilding,
  flask: faFlask,
  database: faDatabase,
  file: faFileLines,
  globe: faGlobe,
  code: faCode,
  book: faBook,
  bolt: faBolt,
  users: faUsers,
  folder: faFolder,
};
const allIcons: Record<string, IconDefinition> = Object.fromEntries(
  Object.values(fas).map((icon) => [icon.iconName, icon]),
);
export const icons: Record<string, IconDefinition> = Object.fromEntries(
  [
    ...new Set([
      ...Object.values(legacyIcons).map((icon) => icon.iconName),
      ...Object.keys(allIcons).sort(),
    ]),
  ].map((name) => [name, allIcons[name]]),
);
/** Bundled HDC Labs website warm/neutral tokens, shared with the native service. */
export const palette = hdcStyle.palette;
export function typeStyle(source: Source, label: string): Appearance {
  const index = Math.max(
    0,
    source.mapping?.nodes.findIndex((n) => n.label === label) ?? 0,
  );
  const node = source.mapping?.nodes.find((n) => n.label === label);
  return (
    source.workspace.appearance[label] ?? {
      icon: ["person", "flask", "file"][index % 3],
      color: palette[index % palette.length],
      size: 10,
      display: node?.display ?? null,
    }
  );
}
export function entityName(
  entity: Pick<Entity, "label" | "key" | "properties">,
  source: Source,
): string {
  const template = typeStyle(source, entity.label).displayTemplate;
  if (template) {
    const caption = displayLabel(template, entity.properties);
    if (caption.trim()) return caption;
  }
  const display = typeStyle(source, entity.label).display;
  const value = display ? entity.properties[display] : null;
  return value === null || value === undefined || typeof value === "object"
    ? `${entity.label} ${String(entity.key)}`
    : String(value);
}
export function iconFor(name: string) {
  if (name.startsWith("solid:")) return allIcons[name.slice(6)] ?? faCircle;
  return (
    legacyIcons[name as keyof typeof legacyIcons] ?? icons[name] ?? faCircle
  );
}

/** Field templates compose captions without JavaScript evaluation or modifying source properties. */
export function displayLabel(
  template: string,
  properties: Record<string, unknown>,
): string {
  return template
    .slice(0, 2000)
    .replace(/\{([^{}]+)\}/g, (_, field: string) => {
      const [name, ...filters] = field.split("|").map((s) => s.trim());
      let value: any = properties;
      for (const part of name.split("."))
        value = value && typeof value === "object" ? value[part] : undefined;
      let result =
        value == null
          ? ""
          : typeof value === "object"
            ? JSON.stringify(value)
            : String(value);
      for (const filter of filters) {
        if (filter === "upper") result = result.toLocaleUpperCase();
        else if (filter === "lower") result = result.toLocaleLowerCase();
        else if (filter === "trim") result = result.trim();
      }
      return result;
    });
}
