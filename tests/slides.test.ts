import { describe, expect, it } from "vitest";
import { checkRequirements, demoSpec, slideSpec } from "@/shared/contracts/slides";

describe("slide preview", () => {
  it("recognizes required pages, values, language and sections", () => {
    expect(checkRequirements(demoSpec, { pageCount: 4, language: "zh", sections: ["活动目标"], numbers: ["30", "120"] })).toEqual([]);
    expect(checkRequirements(demoSpec, { pageCount: 2, numbers: ["999"] }).map(check => check.code)).toEqual(["page_count", "number"]);
  });

  it("rejects arbitrary rendering instructions and external image URLs", () => {
    expect(slideSpec.safeParse({ ...demoSpec, extra: "<script></script>" }).success).toBe(false);
    expect(slideSpec.safeParse({ ...demoSpec, slides: [{ ...demoSpec.slides[0], image: { url: "https://example.test" } }] }).success).toBe(false);
  });
});
