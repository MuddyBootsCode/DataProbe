import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleInfo } from "@fortawesome/free-solid-svg-icons";
import { useState } from "react";

/** Known raw service errors read as plain sentences; the original text stays one click away. */
export function friendlyError(message: string): {
  text: string;
  detail?: string;
} {
  const rules: [RegExp, string][] = [
    [
      /unknown field `|missing field `/,
      "This file or saved setting was written by a different Probe version.",
    ],
    [
      /Source session changed/,
      "The dataset was reopened elsewhere. Close this dialog and try again.",
    ],
    [
      /Unknown operation/,
      "Probe's local service is out of date. Run just start web to restart it.",
    ],
  ];
  // lance-csr names a column `<var>__<prop>` and also lists table-qualified duplicates.
  const missing =
    /No field named (\w+?)__(\w+)\. Valid fields are (.+?)\.(?:\s|$)/.exec(
      message,
    );
  if (missing) {
    // shortcut: splits at the first `__`, so a variable named with `__` reads oddly; fine until lance-csr reports plain names.
    const [, variable, property, fields] = missing;
    const prefix = `${variable}__`;
    const properties = fields
      .split(", ")
      .filter((field) => field.startsWith(prefix))
      .map((field) => field.slice(prefix.length));
    if (properties.length)
      return {
        text: `${variable} has no property "${property}". Its properties are: ${properties.join(", ")}.`,
        detail: message,
      };
  }
  // Newer lance-csr suggests one close match instead of listing every field.
  const suggested =
    /No field named (\w+?)__(\w+)\. Did you mean '\1__(\w+)'\?/.exec(message);
  if (suggested) {
    const [, variable, property, suggestion] = suggested;
    return {
      text: `${variable} has no property "${property}". Did you mean "${suggestion}"?`,
      detail: message,
    };
  }
  const match = rules.find(([pattern]) => pattern.test(message));
  return match ? { text: match[1], detail: message } : { text: message };
}

export function ErrorText({ message }: { message: string }) {
  const { text, detail } = friendlyError(message);
  const [open, setOpen] = useState(false);
  return (
    <>
      {text}
      {detail && (
        <>
          {" "}
          <button
            type="button"
            className="error-more"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <FontAwesomeIcon icon={faCircleInfo} />
            {open ? "Less Info" : "More Info"}
          </button>
          {open && <code className="error-detail">{detail}</code>}
        </>
      )}
    </>
  );
}
