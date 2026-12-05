import { setting } from "./util.js";

export function actorLevel(actor) {
  const path = setting("levelPath");
  const candidates = path ? [foundry.utils.getProperty(actor, path)]
    : [actor.system?.details?.level?.value, actor.system?.details?.level, actor.system?.level?.value, actor.system?.level, actor.level, actor.system?.attributes?.level?.value];
  for (const v of candidates) if (v !== null && v !== "" && v !== undefined && !Number.isNaN(Number(v))) return Number(v);
  return null;
}

export function itemMatches(item, ref) {
  if (!ref) return false;
  if (ref.uuid) {
    const ids = [item.uuid, item._stats?.compendiumSource, item._stats?.duplicateSource, item.flags?.core?.sourceId,
      item.flags?.["fvtt-quest-journal"]?.sourceUuid];
    if (ids.includes(ref.uuid)) return true;
  }
  return !!ref.name && item.name?.trim().toLowerCase() === ref.name.trim().toLowerCase();
}

export const itemQuantity = item => {
  const q = item.system?.quantity?.value ?? item.system?.quantity;
  return Number.isFinite(Number(q)) && q !== null && q !== undefined ? Number(q) : 1;
};

export function countItem(actor, ref) {
  let n = 0;
  for (const i of actor?.items ?? []) if (itemMatches(i, ref)) n += itemQuantity(i);
  return n;
}

export function factsFor(actorOrId) {
  const actor = typeof actorOrId === "string" ? game.actors.get(actorOrId) : actorOrId;
  if (!actor) return null;
  return {
    id: actor.id,
    level: actorLevel(actor),
    countItem: ref => countItem(actor, ref),
    countFor: (id, ref) => countItem(game.actors.get(id), ref),
    get: path => foundry.utils.getProperty(actor, path)
  };
}

const isPC = a => !!a && a.hasPlayerOwner;

/** 플레이어가 맵에서 선택해 조종 중인 자신의 캐릭터 */
export function controlledCharacter() {
  const tokens = canvas?.ready ? canvas.tokens.controlled : [];
  for (let i = tokens.length - 1; i >= 0; i--) {
    const a = tokens[i].actor;
    // 비연동 토큰(소환물·전리품 등)은 캐릭터로 취급하지 않음
    if (a && !a.isToken && a.isOwner && isPC(a)) return a;
  }
  return null;
}

/** 로그 창의 '활성 캐릭터': 선택 중인 토큰 → 없으면 유저에게 지정된 캐릭터 */
export function activeCharacter() {
  const tokens = canvas?.ready ? canvas.tokens.controlled : [];
  const c = controlledCharacter();
  if (c) return c;
  // 캐릭터가 아닌 토큰만 조종 중이면, 퀘스트를 수령하지 않은 대상으로 취급
  if (tokens.length) {
    const a = tokens[tokens.length - 1].actor;
    if (a?.isOwner) return a;
  }
  return game.user.character ?? null;
}

/** 마커 판정에 쓰는 캐릭터 */
export function markerCharacter() {
  return controlledCharacter() ?? (setting("markerFallback") && !(canvas?.ready && canvas.tokens.controlled.length) ? game.user.character : null);
}

export function playerCharacters() {
  return game.actors.filter(isPC).sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

export function ownersOf(actorIds) {
  const actors = actorIds.map(i => game.actors.get(i)).filter(Boolean);
  return game.users.filter(u => u.isGM || actors.some(a => a.testUserPermission(u, "OWNER"))).map(u => u.id);
}
