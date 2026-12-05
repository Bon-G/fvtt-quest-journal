import { MOD, esc, clone, enrich, setting } from "./util.js";
import { itemQuantity, itemMatches } from "./actors.js";

const XP_PATHS = { dnd5e: "system.details.xp.value", pf2e: "system.details.xp.value" };

export async function giveXp(actor, amount) {
  const path = setting("xpPath") || XP_PATHS[game.system.id];
  const value = path ? foundry.utils.getProperty(actor, path) : undefined;
  if (!path || value === undefined || Number.isNaN(Number(value))) {
    throw new Error(`${actor.name}: XP 데이터 경로를 찾을 수 없습니다. 모듈 설정의 'XP 데이터 경로'를 지정하세요.`);
  }
  await actor.update({ [path]: Number(value) + amount });
}

async function sourceDocument(reward) {
  let doc = null;
  if (reward.uuid) { try { doc = await fromUuid(reward.uuid); } catch { doc = null; } }
  if (doc) return doc.toObject();
  if (reward.data) return clone(reward.data);
  throw new Error(`보상 「${reward.name}」의 원본을 찾을 수 없습니다.`);
}

async function giveItem(actor, reward) {
  const data = await sourceDocument(reward);
  delete data._id;
  delete data.folder;
  delete data.ownership;
  foundry.utils.setProperty(data, `flags.${MOD}.sourceUuid`, reward.uuid);
  // 보상 아이템이 퀘스트 제공자이기도 한 경우를 위해 원본 정보만 남김
  const qty = Math.max(1, Number(reward.quantity) || 1);
  const q = data.system?.quantity;
  if (typeof q === "number") { data.system.quantity = qty * Math.max(1, q); await actor.createEmbeddedDocuments("Item", [data]); }
  else if (q && typeof q.value === "number") { q.value = qty * Math.max(1, q.value); await actor.createEmbeddedDocuments("Item", [data]); }
  else await actor.createEmbeddedDocuments("Item", Array.from({ length: qty }, () => clone(data)));
}

/** 액터 보상: 원본은 보존하고 아이템·화폐를 복사 */
async function giveActorContents(actor, reward) {
  const data = await sourceDocument(reward);
  const physical = (data.items ?? []).filter(i => {
    if (game.system.id === "dnd5e") return ["weapon", "equipment", "consumable", "tool", "loot", "container", "backpack"].includes(i.type);
    return i.system && ("quantity" in i.system);
  });
  if (physical.length) {
    // 컨테이너 안의 아이템 관계를 유지하도록 새 ID를 부여
    const ids = new Map(physical.map(i => [i._id, foundry.utils.randomID()]));
    const items = physical.map(i => {
      const c = clone(i);
      c._id = ids.get(i._id);
      if (typeof c.system?.container === "string") c.system.container = ids.get(c.system.container) ?? null;
      if (c.system?.containerId) c.system.containerId = ids.get(c.system.containerId) ?? null;
      return c;
    });
    await actor.createEmbeddedDocuments("Item", items, { keepId: true });
  }
  const from = data.system?.currency, to = actor.system?.currency;
  if (from && to) {
    const update = {};
    for (const [k, v] of Object.entries(from)) {
      if (typeof v === "number" && v && typeof to[k] === "number") update[`system.currency.${k}`] = to[k] + v;
    }
    if (Object.keys(update).length) await actor.update(update);
  }
}

async function createLootCopy(reward, ownership) {
  const data = await sourceDocument(reward);
  delete data._id;
  delete data.folder;
  data.name = `${data.name} (보상)`;
  data.ownership = ownership;
  foundry.utils.setProperty(data, "prototypeToken.actorLink", false);
  foundry.utils.setProperty(data, `flags.${MOD}.rewardCopy`, true);
  return Actor.implementation.create(data);
}

/** 아이템 더미: 장면에 전리품 토큰을 생성 */
async function dropItemPile(recipient, reward) {
  const api = game.itempiles?.API;
  if (!game.modules.get("item-piles")?.active || !api) throw new Error("Item Piles 모듈이 활성화되어 있지 않습니다.");
  const scene = canvas.scene;
  if (!scene) throw new Error("GM이 보고 있는 장면이 없습니다.");
  const near = scene.tokens.find(t => t.actorId === recipient.id);
  if (!near) throw new Error(`GM이 보고 있는 장면에 ${recipient.name}의 토큰이 없습니다.`);
  const copy = await createLootCopy(reward, { default: 0 });
  let token;
  try {
    const td = await copy.getTokenDocument({ x: near.x + scene.grid.size, y: near.y, actorLink: false });
    [token] = await scene.createEmbeddedDocuments("Token", [td.toObject()]);
    await api.turnTokensIntoItemPiles([token.object ?? token]);
  } catch (e) {
    if (token) await token.delete();
    await copy.delete();
    throw e;
  }
}

/** 시트 공유: 복사본의 소유권을 받는 유저에게 부여 (시스템의 전리품 기능 활용) */
async function shareLootSheet(recipients, reward) {
  const ownership = { default: 0 };
  for (const u of game.users) {
    if (!u.isGM && recipients.some(a => a.testUserPermission(u, "OWNER"))) ownership[u.id] = 3;
  }
  const copy = await createLootCopy(reward, ownership);
  await ChatMessage.create({
    content: `<p>보상 전리품이 공유되었습니다: @UUID[${copy.uuid}]{${esc(copy.name)}}</p>`,
    whisper: [...Object.keys(ownership).filter(k => k !== "default"), ...game.users.filter(u => u.isGM).map(u => u.id)]
  });
}

export async function giveCurrency(actor, coins) {
  const add = Object.fromEntries(Object.entries(coins ?? {}).map(([k, v]) => [k, Math.max(0, Math.floor(Number(v) || 0))]).filter(([, v]) => v > 0));
  if (!Object.keys(add).length) return;
  // PF2e: 화폐는 소지품의 동전 아이템 (addCurrency / addCoins)
  const inv = actor.inventory;
  const method = typeof inv?.addCurrency === "function" ? "addCurrency" : typeof inv?.addCoins === "function" ? "addCoins" : null;
  if (method) return inv[method](add);
  // dnd5e 및 system.currency 숫자 필드를 쓰는 시스템
  const update = {};
  for (const [k, v] of Object.entries(add)) {
    const current = actor.system?.currency?.[k];
    const path = typeof current === "number" ? `system.currency.${k}` : typeof current?.value === "number" ? `system.currency.${k}.value` : null;
    if (!path) throw new Error(`${actor.name}: ${k} 화폐 필드를 찾을 수 없어 지급하지 않았습니다.`);
    update[path] = (typeof current === "number" ? current : current.value) + v;
  }
  await actor.update(update);
}

/** 효과 보상: ActiveEffect, 효과 아이템(PF2e effect 등), 또는 효과를 가진 아이템 */
async function giveEffect(actor, reward) {
  const data = await sourceDocument(reward);
  const clean = d => { const c = clone(d); delete c._id; delete c.folder; delete c.ownership; return c; };
  if (reward.docType === "Item" && ["effect", "condition", "affliction"].includes(data.type)) {
    const c = clean(data);
    foundry.utils.setProperty(c, `flags.${MOD}.sourceUuid`, reward.uuid);
    return actor.createEmbeddedDocuments("Item", [c]);
  }
  const list = reward.docType === "Item" ? (data.effects ?? []) : [data];
  if (!list.length) throw new Error(`「${reward.name}」에 적용할 효과가 없습니다.`);
  const effects = list.map(e => {
    const c = clean(e);
    c.disabled = false;
    c.transfer = false;
    if (reward.uuid) c.origin = reward.uuid;
    // 지속시간은 지급 시점부터 시작
    delete c.start;
    for (const k of ["startTime", "startRound", "startTurn", "combat"]) delete c.duration?.[k];
    return c;
  });
  return actor.createEmbeddedDocuments("ActiveEffect", effects);
}

export async function grantToActor(reward, actor, assignees) {
  if (reward.type === "item") await giveItem(actor, reward);
  else if (reward.type === "currency") await giveCurrency(actor, reward.coins);
  else if (reward.type === "effect") await giveEffect(actor, reward);
  else if (reward.type === "actor") {
    if (reward.actorMode === "itempiles") await dropItemPile(actor, reward);
    else if (reward.actorMode === "sheet") await shareLootSheet(reward.distribution === "single" ? assignees : [actor], reward);
    else await giveActorContents(actor, reward);
  } else {
    if (Number(reward.xp) > 0) await giveXp(actor, Math.floor(Number(reward.xp)));
    if (reward.text) await postRewardText(reward, actor);
  }
}

export async function postRewardText(reward, actor = null) {
  // 시스템의 텍스트 강화 버튼([[/award ...]] 등)이 채팅에서 동작하도록 원문을 그대로 전송
  await ChatMessage.create({
    content: `<h3>${esc(reward.name)}${actor ? ` — ${esc(actor.name)}` : ""}</h3>${reward.text}`,
    whisper: game.users.filter(u => u.isGM).map(u => u.id)
  });
}

export async function consumeItems(actors, ref, quantity) {
  let left = quantity;
  for (const actor of actors) {
    for (const item of [...actor.items].filter(i => itemMatches(i, ref))) {
      if (left <= 0) return;
      const have = itemQuantity(item);
      if (have <= left) { left -= have; await item.delete(); }
      else {
        const path = typeof item.system.quantity === "object" ? "system.quantity.value" : "system.quantity";
        await item.update({ [path]: have - left });
        left = 0;
      }
    }
  }
}
export { enrich };
