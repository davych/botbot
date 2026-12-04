import type { ChatModel, UnavailableModel } from "@/shared/contracts/config";
import type { ChannelBot } from "../channels";
import { findBotMentions } from "@/shared/contracts/channels";
import type { DraftMention } from "./conversation-inputs";

const demoName = "确定性演示模型";
const reasons: Record<UnavailableModel["reason"], string> = {
  model_disabled: "模型已停用", provider_disabled: "模型连接已停用",
  chat_unsupported: "模型已失去文本聊天或流式回复能力", unconfigured: "模型配置不完整",
};

export function messageModels({ models, unavailable, preference, targets, demo }: {
  models: ChatModel[]; unavailable: UnavailableModel[]; preference?: { id: string; name: string };
  targets: { id: string | null; name: string; modelId?: string | null }[]; demo: boolean;
}) {
  const selected = models.find(model => model.id === preference?.id);
  const routes = targets.map(target => {
    const model = selected ?? models.find(model => model.id === target.modelId);
    return { target, model, demo: !model && target.modelId === null && demo };
  });
  const defaults = targets.map(target => models.find(model => model.id === target.modelId)?.name
    ?? (target.modelId === null && demo ? demoName : undefined));
  const defaultNames = [...new Set(defaults.filter(Boolean))].join("、");
  const unconfigured = routes.find(route => !route.model && !route.demo);
  const noImages = routes.find(route => route.model && !route.model.image);
  const canSelectImages = !unconfigured && !noImages;
  const imageHint = unconfigured ? "请先为 Bot 选择可用模型，再添加图片。"
    : noImages ? `${noImages.model!.name} 不支持图片输入。`
    : !routes.length ? "图片将随消息发给频道成员。选择 @Bot 后会检查模型的图片输入能力。"
    : routes.some(route => route.demo) ? "演示模型可使用图片制作产物。"
    : "当前模型支持图片输入。";
  const blocker = unconfigured ? `「${unconfigured.target.name}」的默认模型不可用。请选择其他模型。` : undefined;
  const reason = unavailable.find(model => model.id === preference?.id);
  const fallback = preference && !selected ? `「${preference.name}」${reason ? reasons[reason.reason] : "已从可用模型中移除"}。${
    !targets.length ? "选择 @Bot 后将使用该 Bot 的默认模型。"
      : unconfigured ? "下一条暂无法发送给 Bot。" : `下一条将使用 Bot 默认模型 ${defaultNames}。`}` : undefined;
  return { selected, routes, defaultName: defaultNames || undefined, fallback, blocker, canSelectImages, imageHint };
}

export function mentionedBots(bots: ChannelBot[], ids: string[], text: string, confirmed?: DraftMention[]) {
  const selected = confirmed?.filter(item => text.slice(item.start, item.start + item.token.length) === item.token
    && bots.some(bot => bot.id === item.id && item.token === "@" + bot.name)).map(item => item.id);
  const typed = new Set(findBotMentions(text, bots, selected ?? ids).map(bot => bot.id));
  return bots.filter(bot => ids.includes(bot.id) || (typed.has(bot.id) && (!selected || selected.includes(bot.id))));
}
