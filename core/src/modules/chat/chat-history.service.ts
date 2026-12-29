import { convertToModelMessages, type ToolSet, type UIMessage } from 'ai';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { chatHistoryState, chatMessages, db } from '@/db';
import { logger } from '@/lib/logger';
import type { ChatUIMessage } from './chat.types';

export const MAX_CHAT_MESSAGES = 15;

type ChatMessageRole = 'user' | 'assistant' | 'system';

type TurnRow = {
  id: string;
  role: ChatMessageRole;
  turnId: string | null;
  createdAt: Date;
};

type TurnGroup = {
  key: string;
  rows: TurnRow[];
};

function extractText(parts: UIMessage['parts']): string {
  return parts
    .filter(
      (part): part is Extract<UIMessage['parts'][number], { type: 'text' }> => part.type === 'text',
    )
    .map(part => part.text)
    .join('');
}

function parseParts(raw: string | null, content: string): UIMessage['parts'] {
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed as UIMessage['parts'];
      }
    } catch {
      // Fall through to legacy text content.
    }
  }

  return content ? [{ type: 'text', text: content }] : [];
}

function readChanges(result: unknown): number {
  if (typeof result !== 'object' || result === null || !('meta' in result)) return 0;
  const meta = result.meta;
  if (typeof meta !== 'object' || meta === null || !('changes' in meta)) return 0;
  return typeof meta.changes === 'number' ? meta.changes : 0;
}

export class ChatHistoryService {
  private toUIMessage(row: {
    id: string;
    role: ChatMessageRole;
    content: string;
    parts: string | null;
  }): ChatUIMessage {
    return {
      id: row.id,
      role: row.role,
      parts: parseParts(row.parts, row.content),
    };
  }

  async getGeneration(userId: string): Promise<number> {
    const [state] = await db
      .select({ generation: chatHistoryState.generation })
      .from(chatHistoryState)
      .where(eq(chatHistoryState.userId, userId))
      .limit(1);
    return state?.generation ?? 0;
  }

  async getMessages(userId: string): Promise<ChatUIMessage[]> {
    const rows = await db
      .select({
        id: chatMessages.id,
        role: chatMessages.role,
        content: chatMessages.content,
        parts: chatMessages.parts,
      })
      .from(chatMessages)
      .where(eq(chatMessages.userId, userId))
      .orderBy(asc(chatMessages.createdAt), sql`rowid asc`);

    return rows.map(row => this.toUIMessage(row));
  }

  async clearMessages(userId: string) {
    await db.batch([
      db.delete(chatMessages).where(eq(chatMessages.userId, userId)),
      db
        .insert(chatHistoryState)
        .values({ userId, generation: 1 })
        .onConflictDoUpdate({
          target: chatHistoryState.userId,
          set: { generation: sql`${chatHistoryState.generation} + 1` },
        }),
    ]);

    return { success: true, message: 'Chat history cleared successfully.' };
  }

  async startTurn(
    userId: string,
    generation: number,
    messageText: string,
  ): Promise<{ turnId: string; messageId: string; persisted: boolean }> {
    const turnId = crypto.randomUUID();
    const messageId = crypto.randomUUID();
    const parts: UIMessage['parts'] = [{ type: 'text', text: messageText }];
    const persisted = await this.conditionalInsert({
      id: messageId,
      userId,
      role: 'user',
      content: messageText,
      parts,
      turnId,
      generation,
    });

    if (persisted) {
      await this.pruneOldTurns(userId);
    }

    return { turnId, messageId, persisted };
  }

  async prepareRetryTurn(
    userId: string,
    generation: number,
    messageText: string,
  ): Promise<{ turnId: string; messageId: string; persisted: boolean } | null> {
    const [latestUser] = await db
      .select({
        id: chatMessages.id,
        content: chatMessages.content,
        turnId: chatMessages.turnId,
      })
      .from(chatMessages)
      .where(and(eq(chatMessages.userId, userId), eq(chatMessages.role, 'user')))
      .orderBy(desc(chatMessages.createdAt), desc(sql`rowid`))
      .limit(1);

    if (!latestUser || latestUser.content !== messageText) {
      return null;
    }

    const turnId = latestUser.turnId ?? latestUser.id;
    await db.run(sql`
      DELETE FROM chat_messages
      WHERE user_id = ${userId}
        AND role = 'assistant'
        AND turn_id = ${turnId}
        AND COALESCE(
          (SELECT generation FROM chat_history_state WHERE user_id = ${userId}),
          0
        ) = ${generation}
    `);

    const persisted = (await this.getGeneration(userId)) === generation;
    return {
      turnId,
      messageId: latestUser.id,
      persisted,
    };
  }

  async stopTurnWithPartial(
    userId: string,
    messageText: string,
    rawParts: unknown[],
  ): Promise<{ success: true; persisted: boolean }> {
    const [latestUser] = await db
      .select({
        id: chatMessages.id,
        content: chatMessages.content,
        turnId: chatMessages.turnId,
      })
      .from(chatMessages)
      .where(and(eq(chatMessages.userId, userId), eq(chatMessages.role, 'user')))
      .orderBy(desc(chatMessages.createdAt), desc(sql`rowid`))
      .limit(1);

    if (!latestUser || latestUser.content !== messageText) {
      return { success: true, persisted: false };
    }

    const turnId = latestUser.turnId ?? latestUser.id;
    const [state] = await db
      .insert(chatHistoryState)
      .values({ userId, generation: 1 })
      .onConflictDoUpdate({
        target: chatHistoryState.userId,
        set: { generation: sql`${chatHistoryState.generation} + 1` },
      })
      .returning({ generation: chatHistoryState.generation });
    const generation = state?.generation ?? (await this.getGeneration(userId));

    await db
      .delete(chatMessages)
      .where(
        and(
          eq(chatMessages.userId, userId),
          eq(chatMessages.role, 'assistant'),
          eq(chatMessages.turnId, turnId),
        ),
      );

    const parts = rawParts.filter(
      (part): part is UIMessage['parts'][number] =>
        typeof part === 'object' &&
        part !== null &&
        'type' in part &&
        typeof part.type === 'string',
    );
    const meaningful = parts.some(part => {
      if (part.type === 'text' || part.type === 'reasoning') {
        return part.text.trim().length > 0;
      }
      return part.type !== 'step-start';
    });

    if (meaningful) {
      await this.saveAssistantTurn(userId, generation, turnId, { parts });
    }

    return { success: true, persisted: meaningful };
  }

  async getModelMessagesBeforeTurn(
    userId: string,
    excludedTurnId: string,
    excludedMessageId: string,
    tools?: ToolSet,
  ) {
    const rows = await db
      .select({
        id: chatMessages.id,
        role: chatMessages.role,
        content: chatMessages.content,
        parts: chatMessages.parts,
        turnId: chatMessages.turnId,
      })
      .from(chatMessages)
      .where(eq(chatMessages.userId, userId))
      .orderBy(asc(chatMessages.createdAt), sql`rowid asc`);

    const messages = rows
      .filter(row => row.id !== excludedMessageId && row.turnId !== excludedTurnId)
      .map(row => this.toUIMessage(row));

    return convertToModelMessages(messages, {
      tools,
      ignoreIncompleteToolCalls: true,
    });
  }

  async saveAssistantTurn(
    userId: string,
    generation: number,
    turnId: string,
    assistant: { id?: string; parts: UIMessage['parts'] },
    options: { prune?: boolean } = {},
  ): Promise<boolean> {
    if (assistant.parts.length === 0) return false;

    const persisted = await this.conditionalInsert({
      id: assistant.id ?? crypto.randomUUID(),
      userId,
      role: 'assistant',
      content: extractText(assistant.parts),
      parts: assistant.parts,
      turnId,
      generation,
      upsert: true,
    });

    if (persisted && options.prune !== false) {
      await this.pruneOldTurns(userId);
    }

    return persisted;
  }

  /**
   * Compatibility helper used by non-chat callers and retention tests.
   */
  async saveMessage(
    userId: string,
    role: ChatMessageRole,
    content: string,
    _toolCalls?: string,
  ): Promise<void> {
    const generation = await this.getGeneration(userId);
    if (role === 'user') {
      await this.startTurn(userId, generation, content);
      return;
    }

    const [last] = await db
      .select({ role: chatMessages.role, turnId: chatMessages.turnId })
      .from(chatMessages)
      .where(eq(chatMessages.userId, userId))
      .orderBy(desc(chatMessages.createdAt), desc(sql`rowid`))
      .limit(1);
    const turnId = last?.role === 'user' && last.turnId ? last.turnId : crypto.randomUUID();
    const persisted = await this.conditionalInsert({
      id: crypto.randomUUID(),
      userId,
      role,
      content,
      parts: content ? [{ type: 'text', text: content }] : [],
      turnId,
      generation,
    });
    if (persisted) {
      await this.pruneOldTurns(userId);
    }
  }

  async pruneOldTurns(userId: string): Promise<number> {
    const rows = await db
      .select({
        id: chatMessages.id,
        role: chatMessages.role,
        turnId: chatMessages.turnId,
        createdAt: chatMessages.createdAt,
      })
      .from(chatMessages)
      .where(eq(chatMessages.userId, userId))
      .orderBy(asc(chatMessages.createdAt), sql`rowid asc`);

    if (rows.length <= MAX_CHAT_MESSAGES) return 0;

    const groups: TurnGroup[] = [];
    for (const row of rows) {
      const last = groups[groups.length - 1];
      if (row.turnId) {
        const key = `turn:${row.turnId}`;
        if (last?.key === key) {
          last.rows.push(row);
        } else {
          groups.push({ key, rows: [row] });
        }
        continue;
      }

      const key = `legacy:${row.id}`;
      if (row.role === 'user' || !last || !last.key.startsWith('legacy:')) {
        groups.push({ key, rows: [row] });
      } else {
        last.rows.push(row);
      }
    }

    let remaining = rows.length;
    const deleteIds: string[] = [];

    for (let i = 0; i < groups.length && remaining > MAX_CHAT_MESSAGES; i++) {
      if (i === groups.length - 1) break;
      const group = groups[i];
      deleteIds.push(...group.rows.map(row => row.id));
      remaining -= group.rows.length;
    }

    if (deleteIds.length === 0) return 0;

    const uniqueIds = [...new Set(deleteIds)];
    await db.delete(chatMessages).where(inArray(chatMessages.id, uniqueIds));

    logger.info(
      { event: 'chat_history_pruned', userId, removedMessages: uniqueIds.length },
      'pruned oldest complete chat turns',
    );
    return uniqueIds.length;
  }

  async getModelMessages(userId: string, tools?: ToolSet) {
    const messages = await this.getMessages(userId);
    return convertToModelMessages(messages, {
      tools,
      ignoreIncompleteToolCalls: true,
    });
  }

  private async conditionalInsert(params: {
    id: string;
    userId: string;
    role: ChatMessageRole;
    content: string;
    parts: UIMessage['parts'];
    turnId: string;
    generation: number;
    upsert?: boolean;
  }): Promise<boolean> {
    const partsJson = JSON.stringify(params.parts);
    const conflictClause = params.upsert
      ? sql`
          ON CONFLICT(id) DO UPDATE SET
            content = excluded.content,
            parts = excluded.parts,
            turn_id = excluded.turn_id
        `
      : sql``;
    const result = await db.run(sql`
      INSERT INTO chat_messages (id, user_id, role, content, parts, turn_id)
      SELECT ${params.id}, ${params.userId}, ${params.role}, ${params.content}, ${partsJson}, ${params.turnId}
      WHERE COALESCE(
        (SELECT generation FROM chat_history_state WHERE user_id = ${params.userId}),
        0
      ) = ${params.generation}
      ${conflictClause}
    `);
    return readChanges(result) > 0;
  }
}

export const chatHistoryService = new ChatHistoryService();
