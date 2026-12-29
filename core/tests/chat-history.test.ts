import { beforeEach, describe, expect, it } from 'bun:test';
import { db } from '@/db';
import { account, chatHistoryState, chatMessages, session, user, verification } from '@/db/schema';
import { auth } from '@/modules/auth';
import { buildChatTools } from '@/modules/chat/chat.tools';
import type { ChatUIMessage } from '@/modules/chat/chat.types';
import { chatHistoryService } from '@/modules/chat/chat-history.service';

async function clearDatabase() {
  await db.delete(chatMessages);
  await db.delete(chatHistoryState);
  await db.delete(session);
  await db.delete(account);
  await db.delete(verification);
  await db.delete(user);
}

async function createUser(email: string): Promise<string> {
  const res = await auth.handler(
    new Request('http://localhost/api/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'password123', name: 'History Test' }),
    }),
  );
  if (!res.ok) throw new Error(`Sign up failed: ${res.status}`);
  const dbUser = await db.query.user.findFirst({ where: (u, { eq }) => eq(u.email, email) });
  if (!dbUser) throw new Error('User not found');
  return dbUser.id;
}

function textOf(message: ChatUIMessage): string {
  return message.parts
    .filter(part => part.type === 'text')
    .map(part => part.text)
    .join('');
}

describe('ChatHistoryService', () => {
  beforeEach(clearDatabase);

  it('maps legacy text-only rows to text parts', async () => {
    const userId = await createUser('history-legacy@example.com');
    await db.insert(chatMessages).values([
      { id: 'legacy-user', userId, role: 'user', content: 'Hello assistant' },
      {
        id: 'legacy-assistant',
        userId,
        role: 'assistant',
        content: 'Hello! How can I help?',
      },
    ]);

    const messages = await chatHistoryService.getMessages(userId);

    expect(messages.map(m => m.role)).toEqual(['user', 'assistant']);
    expect(messages[0].parts).toEqual([{ type: 'text', text: 'Hello assistant' }]);
    expect(textOf(messages[1])).toBe('Hello! How can I help?');
  });

  it('prunes whole turns and preserves newer same-timestamp rows', async () => {
    const userId = await createUser('history-prune@example.com');
    const timestamp = new Date('2026-06-01T00:00:00.000Z');
    const rows = [];
    for (let turn = 1; turn <= 8; turn++) {
      rows.push({
        id: `turn-${turn}-user`,
        userId,
        role: 'user' as const,
        content: `User ${turn}`,
        turnId: `turn-${turn}`,
        createdAt: timestamp,
      });
      rows.push({
        id: `turn-${turn}-assistant`,
        userId,
        role: 'assistant' as const,
        content: `Assistant ${turn}`,
        turnId: `turn-${turn}`,
        createdAt: timestamp,
      });
    }
    await db.insert(chatMessages).values(rows);

    const removed = await chatHistoryService.pruneOldTurns(userId);
    const remaining = await chatHistoryService.getMessages(userId);

    expect(removed).toBe(2);
    expect(remaining.length).toBe(14);
    const remainingTexts = remaining.map(textOf);
    expect(remainingTexts[0]).toBe('User 2');
    expect(remainingTexts).not.toContain('User 1');
    expect(remainingTexts).not.toContain('Assistant 1');
  });

  it('groups legacy adjacent rows into turns when pruning', async () => {
    const userId = await createUser('history-legacy-prune@example.com');
    const timestamp = new Date('2026-06-01T00:00:00.000Z');
    const rows = [];
    for (let turn = 1; turn <= 9; turn++) {
      rows.push({
        id: `legacy-${turn}-u`,
        userId,
        role: 'user' as const,
        content: `Legacy user ${turn}`,
        createdAt: timestamp,
      });
      rows.push({
        id: `legacy-${turn}-a`,
        userId,
        role: 'assistant' as const,
        content: `Legacy assistant ${turn}`,
        createdAt: timestamp,
      });
    }
    await db.insert(chatMessages).values(rows);

    await chatHistoryService.pruneOldTurns(userId);
    const remaining = await chatHistoryService.getMessages(userId);

    expect(remaining.length).toBe(14);
    expect(remaining[0].role).toBe('user');
    expect(textOf(remaining[0])).toBe('Legacy user 3');
    expect(remaining[1].role).toBe('assistant');
    expect(textOf(remaining[1])).toBe('Legacy assistant 3');
  });

  it('rejects saves from a stream started before chat was cleared', async () => {
    const userId = await createUser('history-generation@example.com');
    const generation = await chatHistoryService.getGeneration(userId);
    const turn = await chatHistoryService.startTurn(userId, generation, 'Message before clear');
    expect(turn.persisted).toBe(true);

    await chatHistoryService.clearMessages(userId);

    const saved = await chatHistoryService.saveAssistantTurn(userId, generation, turn.turnId, {
      id: 'late-assistant',
      parts: [{ type: 'text', text: 'Late answer' }],
    });
    expect(saved).toBe(false);

    const rejectedUser = await chatHistoryService.startTurn(
      userId,
      generation,
      'Another late message',
    );
    expect(rejectedUser.persisted).toBe(false);
    expect(await chatHistoryService.getMessages(userId)).toEqual([]);
  });

  it('clears only the target user and increments generation', async () => {
    const userId = await createUser('history-clear-a@example.com');
    const otherUserId = await createUser('history-clear-b@example.com');
    await chatHistoryService.saveMessage(userId, 'user', 'Mine');
    await chatHistoryService.saveMessage(otherUserId, 'user', 'Theirs');
    const before = await chatHistoryService.getGeneration(userId);

    await chatHistoryService.clearMessages(userId);

    expect(await chatHistoryService.getMessages(userId)).toEqual([]);
    expect(await chatHistoryService.getGeneration(userId)).toBe(before + 1);
    const otherMessages = await chatHistoryService.getMessages(otherUserId);
    expect(otherMessages.map(textOf)).toEqual(['Theirs']);
  });

  it('replays persisted tool calls and outputs into model messages', async () => {
    const userId = await createUser('history-tool-replay@example.com');
    const generation = await chatHistoryService.getGeneration(userId);
    const turn = await chatHistoryService.startTurn(userId, generation, 'Catat kopi 20k');
    const assistantParts: ChatUIMessage['parts'] = [
      { type: 'step-start' },
      {
        type: 'tool-add_transaction',
        toolCallId: 'call-1',
        state: 'output-available',
        input: { transactions: [] },
        output: { savedTransactions: [{ id: 'tx-1', amount: 20000 }] },
      } as ChatUIMessage['parts'][number],
      { type: 'text', text: 'Tercatat.' },
    ];
    await chatHistoryService.saveAssistantTurn(userId, generation, turn.turnId, {
      id: 'assistant-1',
      parts: assistantParts,
    });

    const tools = buildChatTools(userId);
    const modelMessages = await chatHistoryService.getModelMessages(userId, tools);
    const serialized = JSON.stringify(modelMessages);

    expect(serialized).toContain('call-1');
    expect(serialized).toContain('tx-1');
    expect(serialized).toContain('Catat kopi 20k');
  });
});
