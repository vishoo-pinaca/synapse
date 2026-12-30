-- WhatsApp replies update the task from the message they quote. On the bot, people
-- also reply to its "Added: ..." confirmation, whose id is kept in reply_meta.
CREATE INDEX raw_messages_confirm_id ON raw_messages (workspace_id, (reply_meta->>'confirm_message_id'))
  WHERE reply_meta ? 'confirm_message_id';
