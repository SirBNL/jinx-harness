// Route an update and its checkpoint to the same conversation.
function widgetChat(update) {
  const query = update.widget_query ?? update.shared_widget_query;
  if (!query?.from?.id) return null;
  // A shared query deliberately omits the chat of the forwarded message.
  return (update.widget_query && (query.chat ?? query.message?.chat)) ||
    { id: query.from.id, type: "private", first_name: query.from.first_name };
}

function chatIdOf(update) {
  return update.message?.chat?.id ?? update.edited_message?.chat?.id ??
    update.callback_query?.message?.chat?.id ?? update.guest_message?.chat?.id ??
    update.my_chat_member?.chat?.id ?? update.stopped_message_generation?.chat?.id ??
    widgetChat(update)?.id ?? 0;
}

function queueKey(update) {
  // Guest chats can share IDs with unrelated private chats. A long private
  // generation must not delay the guest's single reply.
  return update.guest_message ? `guest:${update.guest_message.from?.id}` : `c${chatIdOf(update)}`;
}

function isInterrupt(update) {
  if (update.stopped_message_generation || /^x:(appr|mode|dm):/.test(update.callback_query?.data || "")) return true;
  const msg = update.message;
  return !!msg && !msg.from?.is_bot && !msg.via_bot &&
    /^(?:\/(?:stop|cancel)(?:@\w+)?|بایست)$/i.test((msg.text || "").trim());
}

const inflight = new Map();
const CHAIN_WAIT_MS = 14 * 60 * 1000;

function serialize(env, update, resume) {
  const dispatch = async () => {
    const { handleUpdate } = await import("../bot/dispatcher.js");
    return handleUpdate(env, update, resume);
  };
  // A decision or stop must reach the running turn without replacing the
  // promise that keeps subsequent ordinary messages behind that turn.
  if (isInterrupt(update)) return dispatch();
  const key = queueKey(update);
  const prev = inflight.get(key);
  const run = (async () => {
    if (prev) {
      let timer;
      try {
        await Promise.race([prev, new Promise(resolve => { timer = setTimeout(resolve, CHAIN_WAIT_MS); })]);
      } finally {
        clearTimeout(timer);
      }
    }
    return dispatch();
  })();
  const tail = run.catch(() => {}).then(() => {
    if (inflight.get(key) === tail) inflight.delete(key);
  });
  inflight.set(key, tail);
  return run;
}

export { chatIdOf, isInterrupt, queueKey, serialize, widgetChat };
