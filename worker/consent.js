/**
 * Location choices for game-hub-api (v34).
 *
 * A player (GREACE or MARISA) is asked once, in the app, whether she is willing to send
 * her location from the chat. This file only records that answer, plus what the
 * browser then said about the permission, so D can see what each of them chose.
 * It never stores a position: coordinates exist only inside a chat message the
 * player herself sent with the 位置 button.
 *
 * GET /location-consent   player: { consent }   D: { players: { greace, marisa }, log }
 * PUT /location-consent   player only: { choice: "allow"|"deny", permission, device? }
 */
export const CONSENT_PLAYERS = Object.freeze(["greace", "marisa", "lisa"]);
const CHOICES = ["allow", "deny"];
const PERMISSIONS = ["granted", "denied", "prompt", "unavailable", "unknown"];
const LOG_PER_PLAYER = 100;
const LOG_RETURNED = 200;

function recOut(row) {
  return { player: row.player, choice: row.choice, permission: row.permission || "unknown", device: row.device || "", updatedAt: row.updated_at };
}

function logOut(row) {
  return { id: row.id, player: row.player, choice: row.choice, permission: row.permission || "unknown", device: row.device || "", at: row.at };
}

function cleanDevice(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f]/g, " ")
    .trim()
    .slice(0, 60);
}

async function handleGet(request, env, h, identity) {
  if (identity === "D") {
    const { results } = await env.DB.prepare("SELECT * FROM location_consent").all();
    const players = {};
    for (const id of CONSENT_PLAYERS) players[id] = null;
    for (const row of results || []) if (CONSENT_PLAYERS.includes(row.player)) players[row.player] = recOut(row);
    const log = await env.DB.prepare("SELECT * FROM location_consent_log ORDER BY at DESC, id DESC LIMIT ?").bind(LOG_RETURNED).all();
    return h.json(request, { players, log: (log.results || []).map(logOut) });
  }
  if (!CONSENT_PLAYERS.includes(identity)) return h.json(request, { error: "沒有權限。" }, 403);
  const row = await env.DB.prepare("SELECT * FROM location_consent WHERE player = ?").bind(identity).first();
  return h.json(request, { consent: row ? recOut(row) : null });
}

async function handlePut(request, env, h, identity) {
  if (!CONSENT_PLAYERS.includes(identity)) return h.json(request, { error: "只有玩家需要選擇。" }, 403);
  const parsed = await h.readJsonBody(request);
  if (parsed.error) return h.json(request, { error: parsed.error }, parsed.status);
  const choice = String(parsed.body?.choice || "");
  if (!CHOICES.includes(choice)) return h.json(request, { error: "請選擇允許或不允許。" }, 400);
  const rawPermission = String(parsed.body?.permission || "unknown");
  const permission = PERMISSIONS.includes(rawPermission) ? rawPermission : "unknown";
  const device = cleanDevice(parsed.body?.device);
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO location_consent (player, choice, permission, device, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(player) DO UPDATE SET choice = excluded.choice, permission = excluded.permission, device = excluded.device, updated_at = excluded.updated_at"
  )
    .bind(identity, choice, permission, device, now)
    .run();
  await env.DB.prepare("INSERT INTO location_consent_log (player, choice, permission, device, at) VALUES (?, ?, ?, ?, ?)").bind(identity, choice, permission, device, now).run();
  await env.DB.prepare(
    "DELETE FROM location_consent_log WHERE player = ? AND id NOT IN (SELECT id FROM location_consent_log WHERE player = ? ORDER BY at DESC, id DESC LIMIT ?)"
  )
    .bind(identity, identity, LOG_PER_PLAYER)
    .run();
  return h.json(request, { ok: true, consent: { player: identity, choice, permission, device, updatedAt: now } });
}

/** Returns a Response, or null when the path is not ours. */
export async function handleConsentRoutes(request, env, ctx, url, h) {
  if (url.pathname !== "/location-consent") return null;
  const who = await h.authenticate(request, env);
  if (who.response) return who.response;
  if (request.method === "GET") return handleGet(request, env, h, who.identity);
  if (request.method === "PUT") return handlePut(request, env, h, who.identity);
  return h.json(request, { error: "找不到。" }, 404);
}
