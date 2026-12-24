import { TOTAL_TOKENS_SYSTEM_LINE } from "./total-tokens.js";
import type { ContextSection } from "./types.js";
import { estimateTokens } from "./utils.js";

const COMMUNICATION_PROMPT = "沿用现有代码的命名、写法和注释风格，不改无关内容。";
const ACTION_CAUTION_PROMPT =
  "删除或覆盖前先检查目标。不可逆操作或对外发布须先确认，除非用户已明确授权该操作。发送到外部服务也可能公开内容。不得把一次授权扩大到其他操作。";

const CONTEXT_MANAGEMENT_PROMPT =
  "# Context management\n长对话会自动压缩。沿用已核实的事实和用户决定，较新的原文优先于摘要。";
const FINISHING_WORK_PROMPT =
  "# Finishing work\n信息足够就直接完成任务。遇到故障先定位，能安全解决就继续；不得绕过拒绝、权限或安全限制。若确实受阻，说明原因。简报结果、验证依据和未完成项。";
const MEMORY_NOTES_PROMPT =
  "# Memory, notes and feedback\n仅在有记忆目录时保存会影响后续工作的长期偏好和必要环境信息。不记录凭据、临时进度或仓库已有内容。旧授权不代替本次确认。除非用户要求，不生成额外的计划或分析文件。";

export function buildSessionGuidanceSection(
  toolNames: readonly string[],
  hasSkills = false,
): ContextSection | null {
  if (!hasSkills || !toolNames.includes("Skill")) return null;
  return createDynamicSection(
    "Session-specific guidance",
    "session_guidance",
    "# Session-specific guidance\n - When the user types `/<skill-name>`, invoke it via Skill. Only use skills listed in the user-invocable skills section — don't guess.",
  );
}

export function buildDynamicBehaviorSection(): ContextSection {
  return createDynamicSection(
    "Dynamic Behavior",
    "dynamic_behavior",
    [COMMUNICATION_PROMPT, ACTION_CAUTION_PROMPT].join("\n\n"),
  );
}

export function buildContextManagementSection(): ContextSection {
  return createDynamicSection("Context Management", "context_management", CONTEXT_MANAGEMENT_PROMPT);
}

export function buildFinishingWorkSection(): ContextSection {
  return createDynamicSection("Finishing Work", "finishing_work", FINISHING_WORK_PROMPT);
}

export function buildMemoryNotesSection(): ContextSection {
  return createDynamicSection("Memory Notes", "memory_notes", MEMORY_NOTES_PROMPT);
}

/** 固定的 token 预算行，是 system 的最后一段；倒数由每次请求的提醒附件表达。开关关闭时不产出。 */
export function buildTotalTokensSection(enabled: boolean): ContextSection | null {
  if (!enabled) return null;
  return createDynamicSection("Total Tokens", "total_tokens", TOTAL_TOKENS_SYSTEM_LINE);
}

function createDynamicSection(
  name: string,
  source: ContextSection["source"],
  content: string,
): ContextSection {
  return {
    name,
    source,
    injectionTarget: "system",
    cacheHint: "dynamic",
    chars: content.length,
    tokens: estimateTokens(content),
    content,
    preview: content.slice(0, 100),
  };
}
