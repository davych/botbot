import type { ArtifactContent } from "@/shared/contracts/artifacts";
import type { Expectations } from "@/shared/contracts/slides";
import { fixtureSpec } from "../artifacts/generate";

type Base = ArtifactContent & { versionId: string };

export function demoRevision(text: string) {
  return /修订|(?:上面|刚才|上一版|原版|通知|预算|提案|封面|标题).*(?:改成|改为|补上|更新)|\brevise\b/i.test(text);
}

export function demoArtifact(text: string, assets: string[], base?: Base) {
  const source = text.replace(/^(?:@\S+\s+)+/, "").trim();
  if (!base && /^(?:怎么|如何|什么是|how (?:can|do)|what is)/i.test(source)) return;
  const baseVersionId = base?.versionId;
  if (base?.kind === "slide_deck" || /幻灯片|演示文稿|活动提案|PPT|[一二两三四五六七八九十\d]+\s*页|slide deck/i.test(source)) {
    const pages = /(\d{1,2}|一|二|两|三|四|五|六|七|八|九|十)\s*页/.exec(source)?.[1];
    const chinese = "一二两三四五六七八九十";
    const pageCount = pages && (Number(pages) || [1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10][chinese.indexOf(pages)]);
    const quantities = [...source.matchAll(/(\d+(?:\.\d+)?)[ \t]*(人|分钟|元|小时|%)/g)];
    const numbers = [...new Set(quantities.map(([, value, unit]) => unit === "%" ? value + unit : value))];
    const requirements: Expectations = { ...(pageCount && pageCount <= 12 ? { pageCount } : {}), ...(numbers.length ? { numbers: numbers.slice(0, 12) } : {}) };
    const spec = fixtureSpec(requirements, base?.kind === "slide_deck" ? base.spec : undefined, assets,
      source.startsWith("/fixture-repair") || source.startsWith("/fixture-overflow"));
    const facts = spec.slides.at(-1);
    if (facts?.layout === "body" && facts.bullets?.[0] === numbers.join(" / ") && quantities.length) {
      facts.bullets = [quantities.slice(0, 12).map(([, value, unit]) => value + unit).join(" · ")];
    }
    const heading = /(?:封面|标题)[改换成设为 ]+[：:「“]?\s*([^。，！\n」”]{2,60})/.exec(source)?.[1];
    if (heading) spec.slides[0].title = heading.trim();
    return { name: "create_presentation", input: { baseVersionId, requirements, spec } };
  }
  if (base?.kind === "table" || /表格|清单|CSV|\b(?:table|spreadsheet)\b/i.test(source)) {
    const rows = [...source.matchAll(/([\p{Script=Han}A-Za-z]{1,12})\s*[:：]?\s*(\d+(?:\.\d+)?)(?![\d.])/gu)]
      .map(match => [match[1].replace(/^(?:预算|项目)/, "") || match[1], Number(match[2])]);
    const prior = base?.kind === "table" ? base.spec : undefined;
    const revised = prior && rows.length ? prior.rows.map(row => rows.find(cell => cell[0] === row[0]) ?? row) : undefined;
    return { name: "create_table", input: { baseVersionId, spec: {
      schemaVersion: 1, title: prior?.title ?? (/预算|费用|元/.test(source) ? "活动预算表" : "事项清单"),
      columns: prior?.columns ?? ["项目", "金额（元）"],
      rows: revised ?? prior?.rows ?? (rows.length ? rows.slice(0, 60) : [[source.slice(0, 160), null]]),
    } } };
  }
  if (base?.kind === "document" || /通知|简报|文档|会议纪要|公告|Markdown|发给(?:同事|大家|家长|参与者)|\b(?:document|notice|memo)\b/i.test(source)) {
    const prior = base?.kind === "document" ? base.spec : undefined;
    const title = prior?.title ?? (/通知|公告|发给/.test(source) ? "活动通知" : /纪要/.test(source) ? "会议纪要" : "活动简报");
    const requested = prior ? source.replace(/^[^：:]{0,30}[：:]\s*/, "") : source
      .replace(/^(?:请)?(?:帮我)?(?:写|整理|拟)一份/, "")
      .replace(/(?:[。！，,]\s*)?(?:请)?(?:帮我)?(?:整理一份通知|写好)?发给(?:同事|大家|家长|参与者)[。！!]?$/, "");
    const details = (requested.trim() || source).replace(/\r/g, "").replace(/[<>]/g, "").replace(/\[/g, "\\[").slice(0, 1200);
    const markdown = prior ? prior.markdown + "\n\n## 更新说明\n\n" + details
      : ["## 活动安排", details, "## 参与提醒", "- 请提前确认出席，并告知组织者如有变动。", "- 如时间或地点尚未确定，以后续通知为准。"].join("\n\n");
    return { name: "create_document", input: { baseVersionId, spec: { schemaVersion: 1, title, markdown } } };
  }
}
