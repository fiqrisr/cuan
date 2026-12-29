import type { UIMessage } from 'ai';

export type ChatUIMessage = UIMessage;
export type ChatPart = UIMessage['parts'][number];
export type ChatToolPart = Extract<ChatPart, { toolCallId: string }>;

export function isChatToolPart(part: ChatPart): part is ChatToolPart {
  return 'toolCallId' in part && typeof part.toolCallId === 'string';
}

export function getChatToolName(part: ChatToolPart): string {
  if ('toolName' in part && typeof part.toolName === 'string') {
    return part.toolName;
  }
  return part.type.startsWith('tool-') ? part.type.slice('tool-'.length) : part.type;
}
