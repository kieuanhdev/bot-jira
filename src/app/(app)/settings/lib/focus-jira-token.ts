import { JIRA_TOKEN_SECTION_ID } from "@/lib/jira/token-settings-link";

export const JIRA_TOKEN_INPUT_ID = "jira-token-input";
const HIGHLIGHT_MS = 2500;

/**
 * Bring the Jira section into view, put the cursor in the token field and
 * briefly highlight the section. Returns false when the section is not on the page.
 */
export function focusJiraTokenField(): boolean {
  const section = document.getElementById(JIRA_TOKEN_SECTION_ID);
  const input = document.getElementById(JIRA_TOKEN_INPUT_ID);
  if (!section || !(input instanceof HTMLInputElement)) return false;

  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  section.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
  input.focus({ preventScroll: true });
  section.dataset.highlight = "true";
  window.setTimeout(() => {
    delete section.dataset.highlight;
  }, HIGHLIGHT_MS);
  return true;
}
