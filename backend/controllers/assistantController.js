import * as chatModel from '../models/chatModel.js';
import { chatWithAssistant } from '../services/aiClient.js';
import { mapRows, toCamel } from '../utils/case.js';
import { httpError } from '../utils/httpError.js';

export async function listConversations(req, res) {
  const conversations = await chatModel.listConversations(req.user.id, req.workspace.id);
  res.json({ conversations: mapRows(conversations) });
}

export async function getConversation(req, res) {
  const conversation = await chatModel.findConversation(req.params.id, req.user.id, req.workspace.id);
  if (!conversation) throw httpError(404, 'Conversation not found.');
  const messages = await chatModel.listMessages(conversation.id, req.user.id);
  res.json({
    conversation: toCamel(conversation),
    messages: mapRows(messages),
  });
}

export async function chat(req, res) {
  const message = String(req.body.message ?? '').trim();
  if (!message) throw httpError(400, 'Enter a message.');
  if (message.length > 2000) throw httpError(400, 'Messages are limited to 2000 characters.');

  let conversationId = req.body.conversationId || null;
  let createdNow = false;

  if (conversationId) {
    const existing = await chatModel.findConversation(conversationId, req.user.id, req.workspace.id);
    if (!existing) throw httpError(404, 'Conversation not found.');
  } else {
    const title = message.length > 72 ? `${message.slice(0, 72)}…` : message;
    const created = await chatModel.createConversation(req.user.id, title, {
      workspaceId: req.workspace.id,
      projectId: req.body.projectId || null,
      meetingId: req.body.meetingId || null,
    });
    conversationId = created.id;
    createdNow = true;
  }

  const historyRows = await chatModel.recentMessages(conversationId, req.user.id, 8);

  try {
    const result = await chatWithAssistant({
      userId: req.user.id,
      message,
      history: historyRows.map((row) => ({ role: row.role, content: row.message })),
    });

    const answer = String(result.answer || '').trim();
    if (!answer) throw httpError(502, 'The assistant returned an empty answer.');

    const sources = Array.isArray(result.sources) ? result.sources.slice(0, 8) : [];
    await chatModel.appendExchange({
      userId: req.user.id,
      conversationId,
      userMessage: message,
      assistantMessage: answer,
      sources,
    });

    const messages = await chatModel.listMessages(conversationId, req.user.id);
    res.json({
      conversationId,
      answer,
      sources,
      messages: mapRows(messages),
    });
  } catch (error) {
    if (createdNow) await chatModel.deleteConversation(conversationId, req.user.id);
    throw error;
  }
}
