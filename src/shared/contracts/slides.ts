import { z } from "zod";

const short = z.string().trim().min(1).max(90);
const body = z.string().trim().min(1).max(320);
const image = z.object({ assetId: z.uuid(), alt: short }).strict();
const base = { title: short, image: image.optional(), sources: z.array(short).max(3).optional() };

export const slideSchema = z.discriminatedUnion("layout", [
  z.object({ ...base, layout: z.literal("cover"), subtitle: body }).strict(),
  z.object({ ...base, layout: z.literal("body"), bullets: z.array(body).min(1).max(6) }).strict(),
  z.object({ ...base, layout: z.literal("columns"), left: z.array(body).min(1).max(4), right: z.array(body).min(1).max(4) }).strict(),
  z.object({ ...base, layout: z.literal("metrics"), metrics: z.array(z.object({ label: short, value: short }).strict()).min(1).max(4) }).strict(),
  z.object({ ...base, layout: z.literal("table"), headers: z.array(short).min(2).max(5), rows: z.array(z.array(short).min(2).max(5)).min(1).max(5) }).strict(),
  z.object({ ...base, layout: z.literal("chart"), bars: z.array(z.object({
    label: short, value: z.number().nonnegative().max(1e9),
  }).strict()).min(1).max(6) }).strict(),
]);

export const slideSpec = z.object({
  schemaVersion: z.literal(1), title: short, theme: z.enum(["forest", "ink", "sand"]),
  language: z.enum(["zh", "en"]), slides: z.array(slideSchema).min(1).max(12),
}).strict();
export type SlideSpec = z.infer<typeof slideSpec>;
export const expectations = z.object({
  pageCount: z.number().int().min(1).max(12).optional(),
  language: z.enum(["zh", "en"]).optional(),
  sections: z.array(short).max(12).optional(),
  numbers: z.array(short).max(24).optional(),
  sources: z.array(short).max(24).optional(),
}).strict();
export type Expectations = z.infer<typeof expectations>;
export type SlideCheck = { code: string; detail: string; page?: number; element?: string };

export function checkRequirements(spec: SlideSpec, required: Expectations): SlideCheck[] {
  const checks: SlideCheck[] = [];
  if (required.pageCount && spec.slides.length !== required.pageCount) checks.push({ code: "page_count", detail: "页数与要求不一致" });
  if (required.language && spec.language !== required.language) checks.push({ code: "language", detail: "语言与要求不一致" });
  const content = spec.slides.map(slide => {
    const { image, sources, ...fields } = slide;
    void image;
    void sources;
    return JSON.stringify(fields);
  }).join(" ");
  for (const section of required.sections ?? []) {
    if (!spec.slides.some(slide => slide.title.includes(section))) checks.push({ code: "section", detail: "缺少章节 " + section });
  }
  const numericToken = /[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?/g;
  const numbers = [...content.matchAll(numericToken)];
  for (const number of required.numbers ?? []) {
    const [expected] = number.matchAll(numericToken);
    if (!expected || !numbers.some(found =>
      found[0] === expected[0] && content.startsWith(number, found.index - expected.index),
    )) checks.push({ code: "number", detail: "缺少关键数字 " + number });
  }
  for (const source of required.sources ?? []) {
    if (!spec.slides.some(slide => slide.sources?.includes(source))) checks.push({ code: "source", detail: "缺少来源 " + source });
  }
  spec.slides.forEach((slide, index) => {
    if (slide.layout === "table" && slide.rows.some(row => row.length !== slide.headers.length)) {
      checks.push({ code: "table_width", page: index + 1, detail: "表格列数不一致" });
    }
  });
  return checks;
}

export const demoSpec: SlideSpec = {
  schemaVersion: 1, title: "社区共创活动", theme: "forest", language: "zh",
  slides: [
    { layout: "cover", title: "社区共创活动", subtitle: "从一次周末活动开始，把邻里的想法变成行动。" },
    { layout: "body", title: "活动目标", bullets: ["收集社区居民最关心的议题", "把想法整理成可以在一个月内推进的项目", "明确每个行动的负责人和检查日期"] },
    { layout: "metrics", title: "活动规模", metrics: [{ label: "参与人数", value: "30 人" }, { label: "讨论主题", value: "3 个" }, { label: "活动时长", value: "120 分钟" }] },
    { layout: "columns", title: "活动当天", left: ["认识彼此与梳理提案", "按主题分组讨论"], right: ["形成行动清单", "约定下次检查点"] },
  ],
};
