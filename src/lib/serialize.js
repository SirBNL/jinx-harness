// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/serialize.js

function chatIdOf(update) {
  return update.message?.chat?.id ?? update.edited_message?.chat?.id ?? update.callback_query?.message?.chat?.id ?? update.guest_message?.chat?.id ?? update.my_chat_member?.chat?.id ?? update.stopped_message_generation?.chat?.id ?? 0;
}
function queueKey(update) {
  // Guest chats can share IDs with unrelated private chats. A long private
  // generation must not delay the guest's single reply.
  return update.guest_message ? `guest:${update.guest_message.from?.id}` : `c${chatIdOf(update)}`;
}
function serialize(env, update, resume) {
  const key = queueKey(update);
  const prev = inflight.get(key);
  const run = (async () => {
    const _cbData = update && update.callback_query ? String(update.callback_query.data || "") : "";
    const _secBypass = _cbData.startsWith("x:appr:") || _cbData.startsWith("x:mode:") || _cbData.startsWith("x:dm:");
    if (prev && !_secBypass) {
      await Promise.race([
        prev.catch(() => {
        }),
        new Promise((resolve) => setTimeout(resolve, CHAIN_WAIT_MS))
      ]);
    }
    const { handleUpdate: handleUpdate2 } = await import("../bot/dispatcher.js");
    return await handleUpdate2(env, update, resume);
  })();
  const tail = run.catch(() => {
  }).then(() => {
    if (inflight.get(key) === tail) inflight.delete(key);
  });
  inflight.set(key, tail);
  return run;
}
var inflight = /* @__PURE__ */ new Map();
var CHAIN_WAIT_MS = 14 * 60 * 1e3;

export {
  chatIdOf,
  queueKey,
  serialize
};
