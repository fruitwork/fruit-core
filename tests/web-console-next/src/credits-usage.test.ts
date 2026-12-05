import {
  recentPeriods,
  periodLabel,
  entryLabel,
  signedCredits,
  entryDetail,
  memberNamer,
  shareOfMax,
} from "@web-console-next/components/usage/credits";

describe("credits on the Usage page (FC8)", () => {
  it("lists the last months, newest first, across a year", () => {
    expect(recentPeriods(new Date("2027-02-10T00:00:00Z"), 4)).toEqual(["2027-02", "2027-01", "2026-12", "2026-11"]);
  });

  it("labels months and ledger entries", () => {
    expect(periodLabel("2026-12")).toBe("December 2026");
    expect(periodLabel("nope")).toBe("nope");
    expect(entryLabel("grant")).toBe("Monthly credits");
    expect(entryLabel("release")).toMatch(/credits back/);
  });

  it("signs amounts", () => {
    expect(signedCredits(5000)).toBe("+5,000");
    expect(signedCredits(-3)).toBe("−3");
    expect(signedCredits(0)).toBe("0");
  });

  it("names members, the reader as You, an unknown actor by id", () => {
    const name = memberNamer(
      [
        { subjectId: "usr_a", displayName: "Ana", email: "a@example.com" },
        { subjectId: "usr_b", displayName: " ", email: "b@example.com" },
      ],
      "usr_me",
    );
    expect(name("usr_a")).toBe("Ana");
    expect(name("usr_b")).toBe("b@example.com");
    expect(name("usr_me")).toBe("You");
    expect(name("usr_x")).toBe("usr_x");
    expect(entryDetail({ appId: "pdf", actor: "usr_a", ref: "job_1" }, name)).toBe("pdf · Ana · job_1");
    expect(entryDetail({ appId: null, actor: null, ref: null }, name)).toBe("");
  });

  it("bars are shares of the largest", () => {
    expect(shareOfMax([{ credits: 10 }, { credits: 5 }, { credits: 0 }])).toEqual([100, 50, 0]);
    expect(shareOfMax([{ credits: 0 }])).toEqual([0]);
  });
});
