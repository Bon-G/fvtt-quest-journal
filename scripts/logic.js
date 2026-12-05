// 순수 판정 로직 (Foundry API에 의존하지 않음)
export const STATUS = {
  inactive: "비공개", open: "수령 대기", active: "진행 중", completed: "완료", failed: "실패"
};

export function randomId() {
  const c = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: 16 }, () => c[Math.floor(Math.random() * c.length)]).join("");
}

export function newQuest(over = {}) {
  const q = {
    id: randomId(), title: "새 퀘스트", parentId: "", status: "inactive",
    description: "", gmNotes: "", playerNotes: "", splash: "",
    giver: { type: "", uuid: "", name: "", img: "", sourceUuid: "" },
    personal: false, allowedActorIds: [], assigneeIds: [],
    objectives: [], rewards: [],
    accept: { mode: "all", conditions: [] },
    complete: { mode: "all", conditions: [] },
    readyOverride: false,
    options: {
      turnIn: "approve", acceptApproval: false, maxAssignees: 0, allowAbandon: false,
      parentRequirement: "active", autoAssign: false, branchMode: "all"
    },
    pending: { accept: [], turnIn: [] },
    createdAt: Date.now(), completedAt: 0
  };
  return { ...q, ...over };
}

export function newObjective(type = "manual") {
  return { id: randomId(), type, text: "", hidden: false, optional: false, done: false, failed: false,
    count: 1, current: 0, item: { uuid: "", name: "", img: "" }, quantity: 1, consume: false, party: true,
    questId: "", level: 1 };
}

export function newReward(type = "custom") {
  return { id: randomId(), type, name: type === "custom" ? "맞춤 보상" : "", img: "", uuid: "", data: null,
    quantity: 1, hidden: false, distribution: "single", playerClaim: type !== "custom", auto: false,
    actorMode: "direct", text: "", xp: 0, xpMode: "split", bonusId: "", docType: "",
    coins: { pp: 0, gp: 0, sp: 0, cp: 0 }, claimedBy: [] };
}

export const COIN_LABELS = { pp: "pp", gp: "gp", sp: "sp", cp: "cp" };
const COIN_VALUE = { pp: 1000, gp: 100, sp: 10, cp: 1 };
export const coinText = coins => Object.keys(COIN_VALUE).filter(k => Number(coins?.[k]) > 0).map(k => `${Math.floor(Number(coins[k]))}${k}`).join(" ");
/** 화폐를 인원수로 균등 분배 (동화 단위로 환산, 나머지는 버림) */
export function splitCoins(coins, n) {
  let left = Math.floor(Object.entries(COIN_VALUE).reduce((s, [k, v]) => s + Math.max(0, Math.floor(Number(coins?.[k]) || 0)) * v, 0) / n);
  const out = { pp: 0, gp: 0, sp: 0, cp: 0 };
  for (const [k, v] of Object.entries(COIN_VALUE)) {
    if (k === "pp" && !(Number(coins?.pp) > 0)) continue;
    out[k] = Math.floor(left / v);
    left -= out[k] * v;
  }
  return out;
}

/** 전원에게 총량을 나눠 주는 보상인지 */
export const isSplit = r => r.xpMode === "split" && (r.type === "currency" || (r.type === "custom" && Number(r.xp) > 0));
export const mainObjectives = q => q.objectives.filter(o => !o.optional);
export const bonusObjectives = q => q.objectives.filter(o => o.optional);
export const mainRewards = q => q.rewards.filter(r => !r.bonusId);
export const bonusRewards = (q, oid) => q.rewards.filter(r => r.bonusId === oid);
/** 추가 보상은 연결된 부가 목표를 달성해야 받을 수 있음 */
export function bonusMet(quest, reward) {
  if (!reward.bonusId) return true;
  const o = quest.objectives.find(o => o.id === reward.bonusId);
  return !!o && o.optional && !o.failed && !!o.done;
}
/** 부가 목표만 있고 주 목표가 없는 구성 */
export const bonusOnly = q => !mainObjectives(q).length && bonusObjectives(q).length > 0;

export function newCondition(type = "level") {
  return { id: randomId(), type, op: "gte", value: 1, item: { uuid: "", name: "", img: "" }, quantity: 1,
    negate: false, questId: "", state: "completed", path: "", label: "" };
}

function compare(a, op, b) {
  if (op === "includes") return Array.isArray(a) ? a.map(String).includes(String(b)) : String(a ?? "").includes(String(b));
  if (a === undefined || a === null || a === "") return op === "ne";
  const na = Number(a), nb = Number(b);
  const numeric = !Number.isNaN(na) && !Number.isNaN(nb) && String(b).trim() !== "";
  const x = numeric ? na : String(a), y = numeric ? nb : String(b);
  switch (op) {
    case "gte": return x >= y;
    case "lte": return x <= y;
    case "eq": return x === y;
    case "ne": return x !== y;
    default: return false;
  }
}
export const OPS = { gte: "이상", lte: "이하", eq: "같음", ne: "다름", includes: "포함" };
export const QUEST_STATES = { has: "수령한 적 있음", active: "진행 중", completed: "완료함", failed: "실패함", none: "수령한 적 없음" };

/** facts: { id, level, countItem(ref), get(path), countFor(actorId, ref) } */
export function checkCondition(c, facts, quests) {
  let ok = false, label = "";
  if (c.type === "level") {
    ok = facts.level !== null && facts.level !== undefined && compare(facts.level, c.op, c.value);
    label = `레벨 ${c.value} ${OPS[c.op] ?? ""}`;
  } else if (c.type === "item") {
    const has = !!(c.item?.uuid || c.item?.name) && facts.countItem(c.item) >= Math.max(1, Number(c.quantity) || 1);
    ok = c.negate ? !has : has;
    label = `아이템 「${c.item?.name || "미지정"}」 ×${c.quantity} ${c.negate ? "미보유" : "보유"}`;
  } else if (c.type === "quest") {
    const q = quests[c.questId];
    if (q) {
      const held = q.assigneeIds.includes(facts.id);
      if (c.state === "none") ok = !held;
      else if (c.state === "has") ok = held;
      else ok = held && q.status === c.state;
    }
    label = `퀘스트 「${q?.title ?? "삭제됨"}」 ${QUEST_STATES[c.state] ?? ""}`;
  } else if (c.type === "attribute") {
    ok = !!c.path && compare(facts.get(c.path), c.op, c.value);
    label = `${c.path} ${c.value} ${OPS[c.op] ?? ""}`;
  }
  return { ok, label: c.label || label };
}

export function checkGroup(group, facts, quests) {
  const results = (group?.conditions ?? []).map(c => checkCondition(c, facts, quests));
  const ok = !results.length || (group.mode === "any" ? results.some(r => r.ok) : results.every(r => r.ok));
  return { ok, results };
}

export function canAccept(quest, facts, quests) {
  const no = (reason, results = []) => ({ ok: false, reason, results });
  if (!facts) return no("선택한 캐릭터가 없습니다.");
  if (!["open", "active"].includes(quest.status)) return no("수령할 수 없는 상태입니다.");
  if (quest.assigneeIds.includes(facts.id)) return no("이미 수령했습니다.");
  if (quest.personal && !quest.allowedActorIds.includes(facts.id)) return no("이 캐릭터의 개인 퀘스트가 아닙니다.");
  const max = Number(quest.options.maxAssignees) || 0;
  if (max > 0 && quest.assigneeIds.length >= max) return no("수령 인원이 가득 찼습니다.");
  const parent = quest.parentId ? quests[quest.parentId] : null;
  if (parent) {
    const req = quest.options.parentRequirement;
    if (req !== "none") {
      if (!parent.assigneeIds.includes(facts.id)) return no("상위 퀘스트를 먼저 수령해야 합니다.");
      if (req === "active" && parent.status !== "active") return no("상위 퀘스트가 진행 중이 아닙니다.");
      if (req === "completed" && parent.status !== "completed") return no("상위 퀘스트를 먼저 완료해야 합니다.");
    }
    if (parent.options.branchMode === "one" &&
        Object.values(quests).some(s => s.parentId === parent.id && s.id !== quest.id && s.status === "completed")) {
      return no("이미 다른 분기를 완료했습니다.");
    }
  }
  const group = checkGroup(quest.accept, facts, quests);
  return group.ok ? { ok: true, reason: "", results: group.results } : no("수령 조건이 부족합니다.", group.results);
}

export function objectiveState(o, quest, facts, quests) {
  if (o.failed) return { done: false, current: 0, target: 1 };
  let current = 0, target = 1;
  if (o.type === "item") {
    target = Math.max(1, Number(o.quantity) || 1);
    if (o.item?.uuid || o.item?.name) {
      if (o.party) current = quest.assigneeIds.reduce((n, id) => n + (facts?.countFor(id, o.item) ?? 0), 0);
      else current = facts?.countItem(o.item) ?? 0;
    }
  } else if (o.type === "quest") {
    current = quests[o.questId]?.status === "completed" ? 1 : 0;
  } else if (o.type === "level") {
    target = Number(o.level) || 1;
    current = Number(facts?.level) || 0;
  } else {
    target = Math.max(1, Number(o.count) || 1);
    current = Number(o.current) || 0;
  }
  // 완료된 퀘스트는 저장된 결과를 유지합니다 (아이템 회수 후에도 체크 상태 보존)
  if (quest.status === "completed" || quest.status === "failed") return { done: o.done, current: o.done ? target : current, target };
  const done = o.done || current >= target;
  return { done, current: done && o.done ? target : Math.min(current, target), target };
}

export function isReady(quest, facts, quests) {
  if (!facts || quest.status !== "active" || !quest.assigneeIds.includes(facts.id)) return false;
  if (quest.readyOverride) return true;
  // 부가 목표만으로는 완료할 수 없음 (추가 완료 조건이 있어도 주 목표가 필요)
  if (bonusOnly(quest)) return false;
  const required = mainObjectives(quest);
  const conds = quest.complete?.conditions ?? [];
  if (!required.length && !conds.length) return false;
  return required.every(o => objectiveState(o, quest, facts, quests).done) && checkGroup(quest.complete, facts, quests).ok;
}

export function visibleQuests(quests, actorId, isGM) {
  const all = Object.values(quests);
  if (isGM) return all;
  if (!actorId) return [];
  return all.filter(q => q.assigneeIds.includes(actorId) && ["active", "completed", "failed"].includes(q.status));
}

/** 제공자 하나에 연결된 퀘스트 목록에서 표시할 기호를 결정 */
export function markerState(list, facts, quests) {
  if (!facts) return null;
  if (list.some(q => isReady(q, facts, quests) && !q.pending.turnIn.includes(facts.id))) return "ready";
  if (list.some(q => canAccept(q, facts, quests).ok && !q.pending.accept.includes(facts.id))) return "available";
  return null;
}

export function addAssignee(quests, questId, actorId, factsFor) {
  const q = quests[questId];
  if (!q) return [];
  const added = [];
  if (!q.assigneeIds.includes(actorId)) { q.assigneeIds.push(actorId); added.push(q.id); }
  q.pending.accept = q.pending.accept.filter(i => i !== actorId);
  if (q.status === "open" || q.status === "inactive") q.status = "active";
  const facts = factsFor?.(actorId);
  if (facts) {
    for (const child of Object.values(quests)) {
      if (child.parentId !== q.id || !child.options.autoAssign || child.assigneeIds.includes(actorId)) continue;
      if (canAccept(child, facts, quests).ok) added.push(...addAssignee(quests, child.id, actorId, factsFor));
    }
  }
  return added;
}

export function removeAssignee(quests, questId, actorId) {
  const q = quests[questId];
  if (!q) return;
  q.assigneeIds = q.assigneeIds.filter(i => i !== actorId);
  q.pending.accept = q.pending.accept.filter(i => i !== actorId);
  q.pending.turnIn = q.pending.turnIn.filter(i => i !== actorId);
  if (!q.assigneeIds.length && q.status === "active") q.status = "open";
}

export function setStatus(quests, questId, status) {
  const q = quests[questId];
  if (!q) return;
  const old = q.status;
  q.status = status;
  q.pending = { accept: [], turnIn: [] };
  if (status !== "active") q.readyOverride = false;
  q.completedAt = status === "completed" ? Date.now() : 0;
  if (status === "completed" && old !== "completed") {
    const parent = q.parentId ? quests[q.parentId] : null;
    if (parent?.options.branchMode === "one") {
      for (const s of Object.values(quests)) {
        if (s.parentId === parent.id && s.id !== q.id && ["open", "active"].includes(s.status)) setStatus(quests, s.id, "failed");
      }
    }
  }
  if (status === "failed") {
    for (const c of Object.values(quests)) {
      if (c.parentId === q.id && c.status === "active" && c.options.parentRequirement === "active") setStatus(quests, c.id, "failed");
    }
  }
}

export function canClaim(quest, reward, actorId) {
  if (quest.status !== "completed" || !quest.assigneeIds.includes(actorId) || reward.hidden) return false;
  if (reward.claimedBy.includes(actorId)) return false;
  if (!bonusMet(quest, reward) || isSplit(reward)) return false;
  return reward.distribution === "each" || reward.claimedBy.length === 0;
}

/** 편집기 저장 시, 편집 중에 바뀐 진행 상황(수령자·수령 기록 등)을 덮어쓰지 않도록 3방향 병합 */
export function mergeEdit(original, draft, current) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const out = structuredClone(draft);
  if (!current) return out;
  for (const k of ["status", "playerNotes", "pending", "completedAt", "readyOverride"]) out[k] = structuredClone(current[k]);
  const addedIds = draft.assigneeIds.filter(i => !original.assigneeIds.includes(i));
  const removed = original.assigneeIds.filter(i => !draft.assigneeIds.includes(i));
  out.assigneeIds = [...new Set([...current.assigneeIds, ...addedIds])].filter(i => !removed.includes(i));
  for (const o of out.objectives) {
    const a = original.objectives.find(x => x.id === o.id), c = current.objectives.find(x => x.id === o.id);
    if (!a || !c) continue;
    for (const k of ["done", "current", "failed", "hidden"]) if (same(o[k], a[k])) o[k] = c[k];
  }
  for (const r of out.rewards) {
    const c = current.rewards.find(x => x.id === r.id);
    if (!c) continue;
    r.claimedBy = [...c.claimedBy];
    const a = original.rewards.find(x => x.id === r.id);
    if (a && same(r.hidden, a.hidden)) r.hidden = c.hidden;
  }
  return out;
}

/** 저장/가져오기 데이터의 누락 필드를 채움 */
export function normalizeQuest(raw) {
  const base = newQuest();
  const q = { ...base, ...raw };
  for (const k of ["giver", "options", "pending", "accept", "complete"]) q[k] = { ...base[k], ...(raw?.[k] ?? {}) };
  q.objectives = (raw?.objectives ?? []).map(o => ({ ...newObjective(o.type), ...o }));
  q.rewards = (raw?.rewards ?? []).map(r => ({ ...newReward(r.type), ...r, coins: { ...newReward().coins, ...(r.coins ?? {}) } }));
  for (const g of ["accept", "complete"]) q[g].conditions = (q[g].conditions ?? []).map(c => ({ ...newCondition(c.type), ...c }));
  return q;
}
