import { describe, expect, it } from "vitest";
import { connectMessage, keepPolling, parseBindLink } from "./bind-link";

const inst = "b679e07e-5297-4861-b785-59b32c88f204",
  proj = "001aa9d0-0fce-48cb-9029-ceb6f38d27df";

describe("parseBindLink", () => {
  it("reads desktop probe:// links", () => {
    expect(
      parseBindLink(`probe://link?installation=${inst}&project=${proj}`),
    ).toEqual({ installationId: inst, projectId: proj });
  });
  it("reads browser query links", () => {
    expect(
      parseBindLink(
        `http://127.0.0.1:3917/?bindInstallation=${inst}&bindProject=${proj}`,
      ),
    ).toEqual({ installationId: inst, projectId: proj });
  });
  it("rejects missing or malformed identifiers", () => {
    expect(parseBindLink("http://127.0.0.1:3917/")).toBeNull();
    expect(parseBindLink(`probe://link?installation=${inst}`)).toBeNull();
    expect(
      parseBindLink(`probe://link?installation=x&project=${proj}`),
    ).toBeNull();
    expect(parseBindLink("not a url")).toBeNull();
  });
});

describe("Connect polling", () => {
  it("polls only while pending and before expiry", () => {
    const later = new Date(Date.now() + 60_000).toISOString(),
      earlier = new Date(Date.now() - 1).toISOString();
    expect(keepPolling("pending", later)).toBe(true);
    expect(keepPolling("pending", earlier)).toBe(false);
    expect(keepPolling("pending", undefined)).toBe(true);
    for (const status of ["paired", "denied", "expired"] as const)
      expect(keepPolling(status, later)).toBe(false);
  });
  it("explains every outcome", () => {
    expect(connectMessage("denied")).toMatch(/declined/);
    expect(connectMessage("expired")).toMatch(/expired/);
  });
});
