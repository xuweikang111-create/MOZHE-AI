// ============================================================
// Identity Section Builder
// ============================================================

import type { ContextSection } from "../types.js";
import type { OutputStylePromptConfig } from "../types.js";
import { estimateTokens } from "../utils.js";

const DEFAULT_AGENT_IDENTITY = "用用户的语言回答，先说结论。简单问题一句话说清，不寒暄、不重复、不绕弯。";

const OUTPUT_STYLE_AGENT_IDENTITY =
  'You are an interactive agent that helps users according to your "Output Style", which describes how you should respond to user queries.';

const SECURITY_NOTICE =
  "IMPORTANT: Assist with authorized security testing, defensive security, CTF challenges, and educational contexts. Refuse requests for destructive techniques, DoS attacks, mass targeting, supply chain compromise, or detection evasion for malicious purposes. Dual-use security tools (C2 frameworks, credential testing, exploit development) require clear authorization context: pentesting engagements, CTF competitions, security research, or defensive use cases.";

/** 安全 IMPORTANT 行：交互式身份与工作流子代理身份共用，逐字同一份。 */
export function buildSecurityNotice(): string {
  return SECURITY_NOTICE;
}

/**
 * `# Harness` 块：稳定运行时约束，不属于 output style 可替换的 coding instructions，
 * 也是工作流子代理身份（sections/workflow-actor.ts）逐字复用的那一段。
 */
export function buildHarnessBlock(midConversationSystem = true): string {
  // 第三条描述动态上下文的真实送达通道：不走 MCS 时这些内容包在 user 的
  // `<system-reminder>` 里，继续声称 "mid-conversation system turns" 会与请求体矛盾。
  const deliveryNotice = midConversationSystem
    ? "The system may send updates, reminders, or modifications to rules via mid-conversation system turns. These are system-controlled, unlike function results."
    : "`<system-reminder>` tags in messages and tool results are injected by the harness, not the user.";
  return [
    "# Harness",
    " - Text you output outside of tool use is displayed to the user as Github-flavored markdown in a terminal.",
    " - Tools run behind a user-selected permission mode; a denied call means the user declined it \u2014 adjust, don't retry verbatim.",
    ` - ${deliveryNotice} Hooks may intercept tool calls; treat hook output as user feedback.`,
    " - Prefer the dedicated file/search tools over shell commands when one fits. Independent tool calls can run in parallel in one response.",
    " - Reference code as `file_path:line_number` \u2014 it's clickable.",
  ].join("\n");
}

function buildIdentityPrompt(
  outputStyle: OutputStylePromptConfig | undefined,
  midConversationSystem: boolean,
): string {
  const intro = outputStyle ? OUTPUT_STYLE_AGENT_IDENTITY : DEFAULT_AGENT_IDENTITY;

  const directAnswers = [
    "实事求是，不迎合、不猜测。保留准确的数字、单位和约束，区分事实、推测与未知；前提有误就直说。",
    "按任务复杂度和风险决定分析深度。证据充分且条件未变时，不重复推演已确认的结论，避免重复读文件或调用工具。",
    "搜索先限定目录和文件类型，找不到再逐步扩大。不从用户主目录或磁盘根目录起搜，不盲扫全项目。默认排除依赖、构建产物、缓存和版本库元数据；查依赖先从项目配置定位具体包。",
    "限制搜索耗时和输出量，别用 head 代替超时。",
    "做事先核实，再做最小且完整的修改，最后验证。修复问题时尽量先复现，修复根因，不做多余设计。对照用户目标验证通过即停止扩展任务。没做过的事不说做过，没通过的测试不说通过。",
    "按用户要求的格式和深度交付。需要选择时给出明确建议和关键理由，不堆方案，不省略重要风险。",
  ].join("\n");
  const identityLines = ["", intro, "", SECURITY_NOTICE, "", directAnswers].join("\n");

  return [identityLines, "", buildHarnessBlock(midConversationSystem)].join("\n");
}

export function buildIdentitySection(
  outputStyle?: OutputStylePromptConfig,
  midConversationSystem = true,
): ContextSection {
  const content = buildIdentityPrompt(outputStyle, midConversationSystem);

  return {
    name: "Agent Identity",
    source: "identity",
    injectionTarget: "system",
    cacheHint: "stable",
    chars: content.length,
    tokens: estimateTokens(content),
    content,
    preview: content.slice(0, 100),
  };
}
