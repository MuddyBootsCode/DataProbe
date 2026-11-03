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
  const match = rules.find(([pattern]) => pattern.test(message));
  return match ? { text: match[1], detail: message } : { text: message };
}

export function ErrorText({ message }: { message: string }) {
  const { text, detail } = friendlyError(message);
  return (
    <>
      {text}
      {detail && (
        <details>
          <summary>Details</summary>
          <code>{detail}</code>
        </details>
      )}
    </>
  );
}
