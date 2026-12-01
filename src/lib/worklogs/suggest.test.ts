import { describe, expect, it } from "vitest";
import {
  activityWeight,
  cleanCommitMessage,
  commitAuthorNames,
  draftDescription,
  isOwnCommit,
  secondsToJiraDuration,
  splitHours,
  type SuggestionActivity,
} from "./suggest";

const at = (time: string) => new Date(`2026-12-01T${time}:00+07:00`);

function activity(patch: Partial<SuggestionActivity>): SuggestionActivity {
  return { jiraKey: "POS-1", sources: [], commits: [], prTitles: [], comments: [], ...patch };
}

describe("commit ownership", () => {
  const names = commitAuthorNames({
    aliases: ["anhnk"],
    displayName: "Nguyễn Kiều Anh",
    email: "anh.nk@example.com",
  });

  it("matches username, display name without accents, email and its local part", () => {
    expect(isOwnCommit({ name: "anhnk" }, names)).toBe(true);
    expect(isOwnCommit({ name: "Nguyen Kieu Anh" }, names)).toBe(true);
    expect(isOwnCommit({ name: "someone", emailAddress: "ANH.NK@example.com" }, names)).toBe(true);
    expect(isOwnCommit({ name: "anh.nk" }, names)).toBe(true);
  });

  it("rejects other people and missing authors", () => {
    expect(isOwnCommit({ name: "binhlv", emailAddress: "binh@example.com" }, names)).toBe(false);
    expect(isOwnCommit(undefined, names)).toBe(false);
  });
});

describe("draftDescription", () => {
  it("strips issue keys and commit types, skips merges and duplicates, keeps time order", () => {
    const text = draftDescription(
      activity({
        commits: [
          { at: at("15:00"), message: "POS-1 fix(api): validate inventory payload" },
          { at: at("09:30"), message: "[POS-1] Add inventory reconciliation endpoint\n\nlong body" },
          { at: at("16:00"), message: "Merge branch 'develop' into feature/POS-1" },
          { at: at("16:30"), message: "POS-1: validate inventory payload" },
        ],
      })
    );
    expect(text).toBe("Add inventory reconciliation endpoint; validate inventory payload");
  });

  it("falls back to PR titles, then comments, then nothing", () => {
    expect(draftDescription(activity({ prTitles: ["POS-1 Đối soát tồn kho theo kho con"] }))).toBe(
      "Đối soát tồn kho theo kho con"
    );
    expect(draftDescription(activity({ comments: ["Đã test lại trên staging\nchi tiết"] }))).toBe(
      "Đã test lại trên staging"
    );
    expect(draftDescription(activity({ sources: ["in_progress"] }))).toBe("");
  });

  it("cleans a message with the key in the middle", () => {
    expect(cleanCommitMessage("feat: POS-12 add export button", "POS-12")).toBe("add export button");
  });
});

describe("splitHours", () => {
  it("weights by commit span and lands exactly on the budget in 15 minute steps", () => {
    const a = activityWeight(activity({ jiraKey: "A", commits: [{ at: at("09:00"), message: "x" }, { at: at("12:00"), message: "y" }] }));
    const b = activityWeight(activity({ jiraKey: "B", sources: ["transition"] }));
    const c = activityWeight(activity({ jiraKey: "C", sources: ["sprint_common"] }));
    const split = splitHours(
      [
        { jiraKey: "A", weight: a },
        { jiraKey: "B", weight: b },
        { jiraKey: "C", weight: c },
      ],
      8 * 3600
    );
    expect(split.get("C")).toBe(0);
    expect((split.get("A") ?? 0) + (split.get("B") ?? 0)).toBe(8 * 3600);
    expect(split.get("A")).toBeGreaterThan(split.get("B") ?? 0);
    for (const value of split.values()) expect(value % (15 * 60)).toBe(0);
  });

  it("gives no hours to a task already logged on that day, even with fresh activity", () => {
    const logged = activityWeight(
      activity({ jiraKey: "L", sources: ["in_progress", "logged"], commits: [{ at: at("09:00"), message: "x" }] })
    );
    expect(logged).toBe(0);
    const split = splitHours(
      [
        { jiraKey: "L", weight: logged },
        { jiraKey: "B", weight: activityWeight(activity({ jiraKey: "B", sources: ["transition"] })) },
      ],
      4 * 3600
    );
    expect(split.get("L")).toBe(0);
    expect(split.get("B")).toBe(4 * 3600);
  });

  it("returns zeros when the day is already full", () => {
    const split = splitHours([{ jiraKey: "A", weight: 3600 }], 0);
    expect(split.get("A")).toBe(0);
  });

  it("gives every task at least 15 minutes and still matches a small budget", () => {
    const split = splitHours(
      [
        { jiraKey: "A", weight: 10 * 3600 },
        { jiraKey: "B", weight: 60 },
        { jiraKey: "C", weight: 60 },
      ],
      3600
    );
    expect(split.get("B")).toBe(15 * 60);
    expect(split.get("C")).toBe(15 * 60);
    expect([...split.values()].reduce((sum, value) => sum + value, 0)).toBe(3600);
  });

  it("keeps the heaviest tasks when there are more tasks than 15 minute slots", () => {
    const split = splitHours(
      [
        { jiraKey: "A", weight: 3 },
        { jiraKey: "B", weight: 2 },
        { jiraKey: "C", weight: 1 },
      ],
      30 * 60
    );
    expect(split.get("A")).toBe(15 * 60);
    expect(split.get("B")).toBe(15 * 60);
    expect(split.get("C")).toBe(0);
  });
});

describe("secondsToJiraDuration", () => {
  it("formats hours and minutes", () => {
    expect(secondsToJiraDuration(5400)).toBe("1h 30m");
    expect(secondsToJiraDuration(7200)).toBe("2h");
    expect(secondsToJiraDuration(900)).toBe("15m");
    expect(secondsToJiraDuration(0)).toBe("");
  });
});

describe("isOwnCommit name matching", () => {
  it("matches names regardless of spacing, dots and accents", () => {
    const names = commitAuthorNames({ aliases: [], displayName: "Nguyễn Kiều Anh", email: "kieu.anh@x.vn" });
    expect(isOwnCommit({ name: "nguyen.kieu_anh" }, names)).toBe(true);
    expect(isOwnCommit({ name: "KieuAnh" }, names)).toBe(true);
    expect(isOwnCommit({ name: "Someone Else" }, names)).toBe(false);
  });
});

import { needsEvidenceNote } from "./suggest";

describe("needsEvidenceNote", () => {
  it("flags a long log with no technical evidence", () => {
    expect(needsEvidenceNote(["in_progress"], 5 * 3600)).toBe(true);
  });

  it("is quiet when there is a commit, PR, transition or comment", () => {
    for (const source of ["commit", "pull_request", "transition", "comment"] as const) {
      expect(needsEvidenceNote([source], 8 * 3600)).toBe(false);
    }
  });

  it("is quiet for short logs and shared sprint issues", () => {
    expect(needsEvidenceNote(["in_progress"], 3 * 3600)).toBe(false);
    expect(needsEvidenceNote(["sprint_common"], 8 * 3600)).toBe(false);
  });
});
