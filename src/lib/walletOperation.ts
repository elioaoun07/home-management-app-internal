/** Keep the same command through a lost response or reload. Only a digest and
 * a random operation ID are saved. A successful command releases the slot,
 * so two intentional purchases with identical details remain possible. */
export async function pendingWalletOperation(
  actor: string,
  action: string,
  payload: object,
) {
  const bytes = new TextEncoder().encode(
    JSON.stringify(payload, (_key, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).sort(([a], [b]) =>
              a < b ? -1 : a > b ? 1 : 0,
            ),
          )
        : value,
    ),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const key = `wallet-operation:${actor}:${action}:${hash}`;
  const id = localStorage.getItem(key) ?? crypto.randomUUID();
  localStorage.setItem(key, id);
  return {
    id,
    finish: () => {
      if (localStorage.getItem(key) === id) localStorage.removeItem(key);
    },
  };
}
