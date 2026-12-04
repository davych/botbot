export function chatErrorText(text: string) {
  // Current and stored task events can come from an older worker.
  switch (text) {
    case "此任务的模型或 Provider 已停用。": return "此任务的模型已不可用。";
    case "Provider 响应未完成，请检查连接或切换 Provider 后重试。": return "模型回复未完成。请重试或切换模型。";
    default: return text;
  }
}
