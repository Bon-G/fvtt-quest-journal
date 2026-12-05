import * as L from "./logic.js";
import { MOD, esc, clone, setting, sanitize } from "./util.js";
import { factsFor, ownersOf } from "./actors.js";
import * as R from "./rewards.js";

const SOCKET = `module.${MOD}`;
let queue = Promise.resolve();

export function all() {
  const raw = clone(setting("quests") ?? {});
  for (const id of Object.keys(raw)) raw[id] = L.normalizeQuest(raw[id]);
  return raw;
}
export const get = id => all()[id] ?? null;

/** GM 전용. 모든 변경을 순서대로 처리해 동시 요청이 서로 덮어쓰지 않게 함 */
function serial(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}
async function mutate(fn) {
  if (!game.user.isGM) throw new Error("GM만 퀘스트를 변경할 수 있습니다.");
  const quests = all();
  const result = await fn(quests);
  await game.settings.set(MOD, "quests", quests);
  return result;
}

async function announce(quest, text, actorIds = quest.assigneeIds) {
  if (!setting("chatNotify")) return;
  await ChatMessage.create({
    content: `<div class="fqj-chat"><strong>${esc(text)}</strong><br>${esc(quest.title)}</div>`,
    whisper: ownersOf(actorIds)
  });
}

async function doAccept(id, actorId) {
  const added = await mutate(qs => L.addAssignee(qs, id, actorId, factsFor));
  const q = get(id);
  if (added.length) await announce(q, `${game.actors.get(actorId)?.name ?? "?"} — 퀘스트 수령`, [actorId]);
}

async function doStatus(id, status) {
  const before = all();
  const quest = before[id];
  if (!quest || quest.status === status) return;
  const completing = status === "completed";
  const consumes = [];
  await mutate(qs => {
    const q = qs[id];
    if (completing) {
      const facts = factsFor(q.assigneeIds[0]);
      for (const o of q.objectives) {
        const st = L.objectiveState(o, q, facts, qs);
        // 파티 합산이 아닌 목표는 수령자 중 한 명이라도 달성하면 완료로 기록
        const any = q.assigneeIds.some(a => L.objectiveState(o, q, factsFor(a), qs).done);
        o.done = st.done || any;
        if (o.type === "item" && o.consume && o.done) consumes.push(clone(o));
      }
    }
    L.setStatus(qs, id, status);
  });
  for (const o of consumes) {
    const actors = quest.assigneeIds.map(a => game.actors.get(a)).filter(Boolean);
    await R.consumeItems(actors, o.item, Number(o.quantity) || 1);
  }
  const q = get(id);
  if (["completed", "failed", "active"].includes(status)) await announce(q, `퀘스트 ${L.STATUS[status]}`);
  if (completing) {
    for (const r of q.rewards.filter(r => r.auto && !r.hidden)) {
      try { await doGrantAll(id, r.id, { auto: true }); } catch (e) { ui.notifications.error(e.message); }
    }
  }
}

/** 보상을 한 캐릭터에게 지급. 중복 지급을 막기 위해 기록을 먼저 남기고 실패 시 되돌림 */
async function doGrant(id, rewardId, actorId, { force = false } = {}) {
  const quest = get(id);
  const reward = quest?.rewards.find(r => r.id === rewardId);
  const actor = game.actors.get(actorId);
  if (!reward || !actor) throw new Error("보상 또는 캐릭터를 찾을 수 없습니다.");
  if (!force && !L.canClaim(quest, reward, actorId)) throw new Error("받을 수 없는 보상입니다.");
  const mark = on => mutate(qs => {
    const r = qs[id].rewards.find(r => r.id === rewardId);
    if (on) r.claimedBy.push(actorId);
    else { const i = r.claimedBy.lastIndexOf(actorId); if (i >= 0) r.claimedBy.splice(i, 1); }
  });
  await mark(true);
  try { await R.grantToActor(reward, actor, quest.assigneeIds.map(a => game.actors.get(a)).filter(Boolean)); }
  catch (e) { await mark(false); throw e; }
  ui.notifications.info(`${actor.name}: 「${reward.name}」 지급 완료`);
}

/** 전원 지급 / XP·화폐 균등 분배 */
async function doGrantAll(id, rewardId, { auto = false } = {}) {
  const quest = get(id);
  const reward = quest.rewards.find(r => r.id === rewardId);
  // 자동 지급에서는 달성하지 못한 부가 목표의 보상을 건너뜀
  if (auto && !L.bonusMet(quest, reward)) return;
  const actors = quest.assigneeIds.map(a => game.actors.get(a)).filter(Boolean);
  if (!actors.length) throw new Error("수령한 캐릭터가 없습니다.");
  if (L.isSplit(reward)) {
    if (reward.claimedBy.length) return;
    const xp = Math.floor(Number(reward.xp) / actors.length);
    const coins = L.splitCoins(reward.coins, actors.length);
    const share = reward.type === "currency" ? { ...reward, coins } : { ...reward, xp, text: "" };
    const label = reward.type === "currency" ? L.coinText(coins) || "0" : `${xp} XP`;
    for (const a of actors) {
      const mark = on => mutate(qs => {
        const r = qs[id].rewards.find(r => r.id === rewardId);
        if (on) r.claimedBy.push(a.id); else r.claimedBy = r.claimedBy.filter(i => i !== a.id);
      });
      await mark(true);
      try { await R.grantToActor(share, a, actors); }
      catch (e) { await mark(false); throw e; }
    }
    if (reward.type === "custom" && reward.text) await R.postRewardText(reward);
    ui.notifications.info(`「${reward.name}」: 1인당 ${label} 지급`);
    return;
  }
  const targets = reward.distribution === "each" ? actors.filter(a => !reward.claimedBy.includes(a.id))
    : (reward.claimedBy.length ? [] : [actors[0]]);
  if (reward.distribution !== "each" && actors.length > 1 && !(reward.type === "actor" && reward.actorMode !== "direct")) {
    ui.notifications.warn(`「${reward.name}」은 1회 보상입니다. 받을 캐릭터를 직접 골라 지급하세요.`);
    return;
  }
  for (const a of targets) await doGrant(id, rewardId, a.id, { force: true });
}

/* ───────── 플레이어 요청 (GM 클라이언트에서 검증 후 실행) ───────── */
const handlers = {
  async accept({ questId, actorId }) {
    const qs = all(), q = qs[questId];
    const check = q && L.canAccept(q, factsFor(actorId), qs);
    if (!check?.ok) throw new Error(check?.reason ?? "퀘스트가 없습니다.");
    if (q.options.acceptApproval) {
      await mutate(m => { if (!m[questId].pending.accept.includes(actorId)) m[questId].pending.accept.push(actorId); });
      ui.notifications.info(`수령 승인 요청: ${game.actors.get(actorId).name} → ${q.title} (퀘스트 창에서 승인)`);
      return "GM에게 수령 승인을 요청했습니다.";
    }
    await doAccept(questId, actorId);
    return `「${q.title}」 퀘스트를 수령했습니다.`;
  },
  async turnIn({ questId, actorId }) {
    const qs = all(), q = qs[questId];
    if (!q || !L.isReady(q, factsFor(actorId), qs)) throw new Error("아직 완료 조건이 충족되지 않았습니다.");
    if (q.options.turnIn === "auto") { await doStatus(questId, "completed"); return "퀘스트를 완료했습니다."; }
    await mutate(m => { if (!m[questId].pending.turnIn.includes(actorId)) m[questId].pending.turnIn.push(actorId); });
    ui.notifications.info(`완료 보고: ${game.actors.get(actorId).name} → ${q.title} (퀘스트 창에서 승인)`);
    return "GM에게 완료를 보고했습니다.";
  },
  async claim({ questId, rewardId, actorId }) {
    const r = get(questId)?.rewards.find(r => r.id === rewardId);
    if (!r?.playerClaim) throw new Error("GM이 직접 지급하는 보상입니다.");
    await doGrant(questId, rewardId, actorId);
    return "보상을 받았습니다.";
  },
  async notes({ questId, actorId, html }) {
    const q = get(questId);
    if (!q || !L.visibleQuests({ [q.id]: q }, actorId, false).length) throw new Error("수령한 퀘스트가 아닙니다.");
    await mutate(m => { m[questId].playerNotes = sanitize(String(html).slice(0, 50000)); });
    return "플레이어 노트를 저장했습니다.";
  },
  async abandon({ questId, actorId }) {
    const q = get(questId);
    if (!q?.options.allowAbandon || q.status !== "active" || !q.assigneeIds.includes(actorId)) throw new Error("포기할 수 없는 퀘스트입니다.");
    await mutate(m => L.removeAssignee(m, questId, actorId));
    return "퀘스트를 포기했습니다.";
  }
};

async function execute(action, payload, userId) {
  const user = game.users.get(userId);
  const actor = game.actors.get(payload.actorId);
  if (!Object.hasOwn(handlers, action) || !user || !actor || !actor.testUserPermission(user, "OWNER")) {
    throw new Error("권한이 없는 요청입니다.");
  }
  return serial(() => handlers[action](payload));
}

/** 플레이어(또는 GM)가 캐릭터를 대신해 하는 행동 */
export async function request(action, payload) {
  if (game.user.isGM) {
    try { const msg = await execute(action, payload, game.user.id); ui.notifications.info(msg); }
    catch (e) { console.error(e); ui.notifications.error(e.message); }
    return;
  }
  if (!game.users.activeGM) return ui.notifications.warn("GM이 접속해 있어야 합니다.");
  game.socket.emit(SOCKET, { type: "request", action, payload, userId: game.user.id });
}

export function listen(extra) {
  game.socket.on(SOCKET, async (msg, senderId) => {
    if (msg.type === "request" && game.users.activeGM?.isSelf) {
      const userId = senderId ?? msg.userId;
      let text, ok = true;
      try { text = await execute(msg.action, msg.payload, userId); }
      catch (e) { console.error(e); ok = false; text = e.message; }
      game.socket.emit(SOCKET, { type: "result", to: userId, ok, text });
    } else if (msg.type === "result" && msg.to === game.user.id) {
      ui.notifications[msg.ok ? "info" : "warn"](msg.text);
    } else extra?.(msg);
  });
}
export const broadcast = msg => game.socket.emit(SOCKET, msg);

/* ───────── GM 작업 ───────── */
const gm = task => serial(task).catch(e => { console.error(e); ui.notifications.error(e.message); });

/** 제공자 아이템에 원본 표식을 남겨, 소지품·전리품으로 복사된 뒤에도 식별되게 함 */
async function tagGiverItem(giver) {
  if (giver?.type !== "Item" || !giver.uuid || giver.uuid.startsWith("Compendium.")) return;
  const item = await fromUuid(giver.uuid);
  if (item && !item.flags?.[MOD]?.sourceUuid) await item.update({ [`flags.${MOD}.sourceUuid`]: giver.uuid });
}

export const GM = {
  save: (original, draft) => gm(() => tagGiverItem(draft.giver).catch(e => console.warn(e))).then(() => gm(() => mutate(qs => {
    const merged = L.mergeEdit(original, draft, qs[draft.id]);
    // 상위 퀘스트 순환 방지
    const seen = new Set([merged.id]);
    for (let p = merged.parentId; p; p = qs[p]?.parentId) {
      if (seen.has(p)) { merged.parentId = ""; break; }
      seen.add(p);
    }
    qs[merged.id] = merged;
    if (merged.status === "active" && !merged.assigneeIds.length) merged.status = "open";
    if (merged.status === "open" && merged.assigneeIds.length) merged.status = "active";
  }))),
  remove: id => gm(() => mutate(qs => {
    const parent = qs[id]?.parentId ?? "";
    delete qs[id];
    for (const q of Object.values(qs)) if (q.parentId === id) q.parentId = parent;
  })),
  status: (id, status) => gm(() => doStatus(id, status)),
  assign: (id, actorId) => gm(() => doAccept(id, actorId)),
  unassign: (id, actorId) => gm(() => mutate(qs => L.removeAssignee(qs, id, actorId))),
  reject: (id, kind, actorId) => gm(() => mutate(qs => { qs[id].pending[kind] = qs[id].pending[kind].filter(a => a !== actorId); })),
  patch: (id, fn) => gm(() => mutate(qs => { if (qs[id]) fn(qs[id]); })),
  grant: (id, rewardId, actorId) => gm(() => doGrant(id, rewardId, actorId, { force: true })),
  grantAll: (id, rewardId) => gm(() => doGrantAll(id, rewardId)),
  resetClaim: (id, rewardId) => gm(() => mutate(qs => { qs[id].rewards.find(r => r.id === rewardId).claimedBy = []; })),
  importQuests: list => gm(() => mutate(qs => {
    const ids = new Map(list.map(q => [q.id, L.randomId()]));
    for (const raw of list) {
      const q = L.normalizeQuest(clone(raw));
      q.id = ids.get(raw.id);
      q.parentId = ids.get(q.parentId) ?? "";
      q.assigneeIds = []; q.allowedActorIds = q.allowedActorIds.filter(a => game.actors.get(a));
      q.status = "inactive"; q.pending = { accept: [], turnIn: [] };
      for (const r of q.rewards) r.claimedBy = [];
      for (const o of q.objectives) { o.done = false; o.current = 0; o.failed = false; if (o.questId) o.questId = ids.get(o.questId) ?? o.questId; }
      for (const g of [q.accept, q.complete]) for (const c of g.conditions) if (c.questId) c.questId = ids.get(c.questId) ?? c.questId;
      for (const k of ["description", "gmNotes", "playerNotes"]) q[k] = sanitize(q[k]);
      for (const r of q.rewards) r.text = sanitize(r.text);
      qs[q.id] = q;
    }
  }))
};
