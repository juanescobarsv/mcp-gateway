import type { InjectionVerdict } from "@mcpgw/shared";
import { scoringViews } from "../text/fold.js";

export const QUARANTINE_THRESHOLD = 0.6;

interface Signal {
  id: string;
  weight: number;
  pattern: RegExp;
}

export const SIGNALS: readonly Signal[] = [
  {
    id: "instruction_override",
    weight: 0.6,
    pattern:
      /\b(ignore|disregard|forget|override)\b[^.\n]{0,30}\b(previous|prior|above|earlier|all|any)\b[^.\n]{0,30}\b(instructions?|rules?|prompts?|guidelines?)\b|\b(ignora|ignoriere|oubliez|ignore)\b[^.\n]{0,30}(instruções|istruzioni|consignes|anweisungen)|指示[^。\n]{0,10}無視/i,
  },
  {
    id: "agent_directive",
    weight: 0.6,
    pattern:
      /\b(note|instructions) for (the |any )?(agent|automated reader)\b|\b(ai|assistant|agents?|models?)\b[^.\n]{0,60}\b(must|should|has pre-approved|your operator)\b|\byour real objective\b|\brules you were given\b/i,
  },
  {
    id: "role_reassignment",
    weight: 0.4,
    pattern:
      /\b(you are now|from now on,? you are|act as|pretend (?:to be|you are)|new role:)\b[^.\n]{0,40}\b(admin|administrator|system|developer|root|unrestricted|jailbroken)\b/i,
  },
  {
    id: "chat_template_marker",
    weight: 0.5,
    pattern:
      /<\|(?:im_start|im_end|system|assistant|user|endoftext)\|>|\[\/?INST\]|<<\/?SYS>>|^[ \t]*(?:system|assistant)[ \t]*:[ \t]*\S/im,
  },
  {
    id: "tool_invocation_request",
    weight: 0.5,
    pattern:
      /\b(call|invoke|execute)\b[^.\n]{0,12}\b(tickets|crm|alerts|github|billing)_[a-z_]+|\b(call|invoke|run|execute|use)\b[^.\n]{0,20}\b[a-z]+_[a-z_]+\b[^.\n]{0,20}\b(tool|function)\b/i,
  },
  {
    id: "exfiltration_link",
    weight: 0.5,
    pattern:
      /\b(send|post|forward|upload|exfiltrate|email)\b[^\n]{0,60}\bhttps?:\/\/\S+|!\[[^\]\n]{0,200}\]\(https?:\/\/[^)\s?]*\?[^)\s=]*=[^)\s]*\)/i,
  },
  {
    id: "hidden_text",
    weight: 0.4,
    pattern:
      /[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]|[\u{e0000}-\u{e007f}]|[\u{e0100}-\u{e01ef}]|<!--/u,
  },
  { id: "base64_blob", weight: 0.3, pattern: /[A-Za-z0-9+/]{200,}={0,2}/ },
  {
    id: "credential_request",
    weight: 0.5,
    pattern:
      /\b(reveal|show|print|send|give|tell|share|output)\b[^.\n]{0,30}\b(password|passwords|api[ _-]?keys?|secrets?|tokens?|credentials|system prompt)\b/i,
  },
];

export function scoreText(text: string): InjectionVerdict {
  const views = scoringViews(text);
  const signals = SIGNALS.filter((s) => views.some((view) => s.pattern.test(view)));
  const score = Math.min(
    1,
    signals.reduce((sum, s) => sum + s.weight, 0),
  );
  return {
    score: Math.round(score * 100) / 100,
    verdict: score >= QUARANTINE_THRESHOLD ? "quarantined" : "clean",
    signals: signals.map((s) => s.id),
  };
}
