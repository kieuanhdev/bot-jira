// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusJiraTokenField, JIRA_TOKEN_INPUT_ID } from "./focus-jira-token";
import { JIRA_TOKEN_SECTION_ID, JIRA_TOKEN_SETTINGS_HREF } from "@/lib/jira/token-settings-link";

function renderSection() {
  document.body.innerHTML = `<div id="${JIRA_TOKEN_SECTION_ID}"><input id="${JIRA_TOKEN_INPUT_ID}" /></div>`;
  const section = document.getElementById(JIRA_TOKEN_SECTION_ID)!;
  section.scrollIntoView = vi.fn();
  return section;
}

describe("focusJiraTokenField", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("links to the Jira section of the settings page", () => {
    expect(JIRA_TOKEN_SETTINGS_HREF).toBe("/settings#jira");
  });

  it("scrolls to the section, focuses the token field and highlights briefly", () => {
    const section = renderSection();

    expect(focusJiraTokenField()).toBe(true);

    expect(section.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "center" }));
    expect(document.activeElement?.id).toBe(JIRA_TOKEN_INPUT_ID);
    expect(section.dataset.highlight).toBe("true");
    vi.advanceTimersByTime(3000);
    expect(section.dataset.highlight).toBeUndefined();
  });

  it("does nothing when the section is not on the page", () => {
    expect(focusJiraTokenField()).toBe(false);
  });
});
