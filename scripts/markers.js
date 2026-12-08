import * as L from "./logic.js";
import * as S from "./store.js";
import { MOD } from "./util.js";
import { markerCharacter, factsFor } from "./actors.js";
import { GiverWindow } from "./apps/giver.js";

const ART = (kind, state) => `modules/${MOD}/assets/${kind}-${state}.png`;
/** 마커는 틀(glyph)·룬 링(ring)·기호(sym) 3겹으로 구성 */
const PARTS = ["ring", "glyph", "sym"];
const TITLE = { available: "수령할 수 있는 퀘스트", ready: "완료할 수 있는 퀘스트" };

/* ───────── 제공자 판별 ───────── */
export function actorIsGiver(actor, g) {
  if (!actor || g.type !== "Actor") return false;
  if (actor.uuid === g.uuid) return true;
  // 비연동 토큰 자체를 제공자로 지정한 경우, 같은 원본의 다른 토큰은 제외
  if (g.uuid.startsWith("Scene.")) return false;
  return `Actor.${actor.id}` === g.uuid || actor._stats?.compendiumSource === g.uuid || actor.flags?.core?.sourceId === g.uuid;
}
export function itemIsGiver(item, g) {
  if (!item || g.type !== "Item") return false;
  return [item.uuid, item.flags?.[MOD]?.sourceUuid, item._stats?.compendiumSource, item._stats?.duplicateSource, item.flags?.core?.sourceId].includes(g.uuid);
}
export function journalIsGiver(doc, g) {
  if (!doc || !String(g.type).startsWith("Journal")) return false;
  return doc.uuid === g.uuid || g.uuid.startsWith(`${doc.uuid}.`);
}

/** 현재 캐릭터 기준으로 제공자별 상태를 계산 */
export function computeGivers() {
  const actor = markerCharacter();
  if (!actor) return [];
  const quests = S.all(), facts = factsFor(actor), groups = new Map();
  for (const q of Object.values(quests)) {
    if (!q.giver.uuid) continue;
    if (!groups.has(q.giver.uuid)) groups.set(q.giver.uuid, []);
    groups.get(q.giver.uuid).push(q);
  }
  return [...groups.values()].map(list => ({ giver: list[0].giver, state: L.markerState(list, facts, quests) })).filter(e => e.state);
}

/** 여러 제공자가 한 대상에 겹치면 완료(✓)를 우선 */
const best = entries => entries.find(e => e.state === "ready") ?? entries[0] ?? null;

const isLootHolder = actor => !!actor && (actor.flags?.["item-piles"]?.data?.enabled || actor.type === "loot");

function tokenEntry(token, givers) {
  const flag = token.document.flags?.[MOD]?.giverUuid;
  return best(givers.filter(({ giver }) => flag === giver.uuid || actorIsGiver(token.actor, giver)
    || (isLootHolder(token.actor) && token.actor.items.some(i => itemIsGiver(i, giver)))));
}

/* ───────── 맵 위 표시 ───────── */
let layer = null;
let marks = [];

const LAYERS = ["available", "ready"];
const textures = {};
let loading = null;
const texKeys = LAYERS.flatMap(k => PARTS.map(p => `${p}-${k}`));
/** 아이콘 텍스처를 먼저 불러와야 크기가 올바르게 적용됨 */
function ensureTextures() {
  if (texKeys.every(k => textures[k])) return true;
  const load = foundry.canvas?.loadTexture ?? globalThis.loadTexture;
  loading ??= Promise.all(texKeys.map(async k => { const [p, st] = k.split("-"); textures[k] = await load(ART(p, st)); }))
    .then(() => drawCanvasMarkers())
    .catch(e => console.warn(`${MOD} | 마커 아이콘을 불러오지 못했습니다.`, e))
    .finally(() => { loading = null; });
  return false;
}

function makeMark(entry, size) {
  const c = new PIXI.Container();
  const part = (kind, scale = 1) => {
    const sp = new PIXI.Sprite(textures[`${kind}-${entry.state}`]);
    sp.anchor.set(0.5);
    sp.width = sp.height = size * scale;
    c.addChild(sp);
    return sp;
  };
  c.fqj = { ring: part("ring"), glyph: part("glyph"), sym: part("sym"), size, seed: Math.random() * 6.28 };
  c.eventMode = "static";
  c.cursor = "pointer";
  // 주변의 빛 번짐은 클릭 영역에서 제외
  c.hitArea = new PIXI.Circle(0, 0, size * 0.26);
  c.on("pointerdown", ev => { ev.stopPropagation(); GiverWindow.open(entry.giver.uuid); });
  return c;
}

/** 모션: 룬 링은 천천히 회전, 틀은 숨 쉬듯 확대·축소, 기호는 위로 튀었다 내려앉음 */
function animate(node, now) {
  const f = node.fqj;
  if (!f) return;
  const t = now / 1000 + f.seed;
  f.ring.rotation = t * 0.35;
  f.ring.alpha = 0.7 + 0.3 * Math.sin(t * 1.6);
  const breathe = 1 + 0.035 * Math.sin(t * 2.2);
  f.glyph.scale.set(breathe * f.size / f.glyph.texture.width);
  // 1.8초 주기: 0~0.35 점프, 0.35~0.55 착지 찌그러짐, 나머지 정지
  const k = (t % 1.8) / 1.8;
  let y = 0, sx = 1, sy = 1;
  if (k < 0.2) { const u = k / 0.2; y = -Math.sin(u * Math.PI) * f.size * 0.07; sy = 1 + 0.08 * Math.sin(u * Math.PI); sx = 1 - 0.04 * Math.sin(u * Math.PI); }
  else if (k < 0.3) { const u = (k - 0.2) / 0.1; sy = 1 - 0.12 * Math.sin(u * Math.PI); sx = 1 + 0.08 * Math.sin(u * Math.PI); }
  f.sym.y = y;
  f.sym.scale.set(sx * f.size / f.sym.texture.width, sy * f.size / f.sym.texture.height);
}

const canSee = point => game.user.isGM || canvas.visibility.testVisibility(point, { tolerance: 2 });

/** 타일의 위쪽 중앙 좌표. v14부터 x,y는 텍스처 기준점 위치 */
function tileTop(doc) {
  if (game.release.generation >= 14) {
    const ax = doc.texture?.anchorX ?? 0.5, ay = doc.texture?.anchorY ?? 0.5;
    return { x: doc.x + (0.5 - ax) * doc.width, y: doc.y - ay * doc.height, h: doc.height };
  }
  return { x: doc.x + doc.width / 2, y: doc.y, h: doc.height };
}

/** 현재 장면에서 표시 대상(토큰·타일·노트)과 위치를 수집 */
function sceneTargets(givers) {
  const out = [];
  if (!canvas?.ready || !givers.length) return out;
  const add = (entry, locate) => { if (entry) out.push({ entry, locate }); };
  for (const t of canvas.tokens.placeables) {
    add(tokenEntry(t, givers), () => t.destroyed ? null : { x: t.position.x + t.w / 2, y: t.position.y, show: t.visible && (game.user.isGM || !t.document.hidden) });
  }
  for (const tile of canvas.tiles.placeables) {
    const flag = tile.document.flags?.[MOD]?.giverUuid;
    if (!flag) continue;
    add(best(givers.filter(e => e.giver.uuid === flag)), () => {
      if (tile.destroyed) return null;
      const p = tileTop(tile.document);
      return { x: p.x, y: p.y, show: (game.user.isGM || !tile.document.hidden) && canSee({ x: p.x, y: p.y + p.h / 2 }) };
    });
  }
  for (const note of canvas.notes.placeables) {
    const { entryId, pageId } = note.document;
    add(best(givers.filter(({ giver }) => String(giver.type).startsWith("Journal")
      && (giver.uuid === `JournalEntry.${entryId}` || (pageId && giver.uuid === `JournalEntry.${entryId}.JournalEntryPage.${pageId}`)))),
    () => note.destroyed ? null : { x: note.document.x, y: note.document.y - (note.document.iconSize ?? 40) / 2, show: note.visible });
  }
  return out;
}

export function drawCanvasMarkers() {
  clearCanvasMarkers();
  if (!canvas?.ready) return;
  const targets = sceneTargets(computeGivers());
  if (!targets.length || !ensureTextures()) return;
  layer = canvas.controls.addChild(new PIXI.Container());
  layer.eventMode = "passive";
  const size = Math.max(64, canvas.grid.size * 0.8);
  for (const { entry, locate } of targets) marks.push({ node: layer.addChild(makeMark(entry, size)), locate });
  tick();
  canvas.app.ticker.add(tick);
}

function tick() {
  if (!layer || layer.destroyed) return;
  const now = performance.now();
  const bob = Math.sin(now / 520) * 3;
  for (const { node, locate } of marks) {
    const p = locate();
    node.visible = !!p?.show;
    animate(node, now);
    if (p) node.position.set(p.x, p.y - node.hitArea.radius - 4 + bob);
  }
}

export function clearCanvasMarkers() {
  canvas?.app?.ticker?.remove(tick);
  if (layer && !layer.destroyed) layer.destroy({ children: true });
  layer = null;
  marks = [];
}

/* ───────── 시트·사이드바 표시 ───────── */
function badge(entry, extraClass) {
  const b = document.createElement("a");
  b.className = `fqj-badge ${entry.state} ${extraClass}`;
  b.append(Object.assign(document.createElement("img"), { src: ART("badge", entry.state), alt: TITLE[entry.state] }));
  b.dataset.tooltip = TITLE[entry.state];
  b.title = TITLE[entry.state];
  b.addEventListener("pointerdown", ev => ev.stopPropagation());
  b.addEventListener("dblclick", ev => ev.stopPropagation());
  b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); GiverWindow.open(entry.giver.uuid); });
  return b;
}

export function decorateSheet(app, givers = computeGivers()) {
  const doc = app.document ?? app.object;
  if (!["Actor", "Item", "JournalEntry"].includes(doc?.documentName)) return;
  const raw = app.element?.jquery ? app.element[0] : app.element;
  if (!raw?.querySelector) return;
  const root = raw.closest?.(".application, .window-app") ?? raw;
  root.querySelectorAll(".fqj-badge").forEach(e => e.remove());
  const test = { Actor: actorIsGiver, Item: itemIsGiver, JournalEntry: journalIsGiver }[doc.documentName];
  const entry = best(givers.filter(e => test(doc, e.giver)));
  const header = root.querySelector(".window-header");
  if (entry && header) header.prepend(badge(entry, "in-header"));
  if (doc.documentName !== "Actor") return;
  for (const row of root.querySelectorAll("[data-item-id]")) {
    const item = doc.items.get(row.dataset.itemId);
    const e = item && best(givers.filter(e => itemIsGiver(item, e.giver)));
    // 행 안의 버튼에도 data-item-id가 붙는 시트가 있어 가장 바깥 행에만 표시
    if (e && !row.parentElement.closest("[data-item-id]")) row.prepend(badge(e, "in-row"));
  }
}

export function decorateDirectory(app, html, givers = computeGivers()) {
  const root = html?.jquery ? html[0] : html;
  const name = app.constructor.documentName ?? app.collection?.documentName ?? app.documentName;
  const collection = { Actor: game.actors, Item: game.items, JournalEntry: game.journal }[name];
  if (!root?.querySelectorAll || !collection) return;
  root.querySelectorAll(".fqj-badge").forEach(e => e.remove());
  const test = { Actor: actorIsGiver, Item: itemIsGiver, JournalEntry: journalIsGiver }[name];
  for (const li of root.querySelectorAll("[data-entry-id], [data-document-id]")) {
    const doc = collection.get(li.dataset.entryId ?? li.dataset.documentId);
    const entry = doc && best(givers.filter(e => test(doc, e.giver)));
    if (entry) li.prepend(badge(entry, "in-row"));
  }
}

/* ───────── Rutz's Tactics View (3D) ─────────
 * 택틱스 뷰는 2D 캔버스 대신 자체 3D 화면을 그리므로, 그 화면 위에 HTML 마커를 얹습니다.
 * 위치는 택틱스 뷰의 api.tokenTipPoint(토큰 id)가 알려주는 "토큰 머리 위 화면 좌표"를 매 프레임 따라갑니다. */
const dioramaApi = () => { const m = game.modules.get("rutz-diorama"); return m?.active ? m.api ?? null : null; };
let tacticsEntries = [];
let tacticsLayer = null;
const tacticsNodes = new Map();
let tacticsRaf = 0;

function setTacticsEntries(givers) {
  tacticsEntries = [];
  if (!givers.length || !canvas?.ready) return;
  for (const t of canvas.tokens.placeables) {
    const entry = tokenEntry(t, givers);
    if (entry) tacticsEntries.push({ id: t.id, entry });
  }
}

function dropTacticsLayer() {
  tacticsLayer?.remove();
  tacticsLayer = null;
  tacticsNodes.clear();
}

function tacticsMark(id, entry) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `fqj-tac-mark ${entry.state}`;
  b.dataset.state = entry.state;
  b.title = `${entry.giver.name || "퀘스트"} — ${TITLE[entry.state]}`;
  for (const kind of PARTS) b.append(Object.assign(document.createElement("img"), { className: `fqj-part-${kind}`, src: ART(kind, entry.state), alt: kind === "sym" ? TITLE[entry.state] : "", draggable: false }));
  // 아래의 택틱스 뷰가 클릭을 토큰 선택·이동으로 처리하지 않도록 막음
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "contextmenu"]) b.addEventListener(type, ev => ev.stopPropagation());
  b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); GiverWindow.open(entry.giver.uuid); });
  return b;
}

/* 카메라 이동 감지: 이동 중에는 마커를 숨기고, 멈춘 뒤 잠시 후 서서히 나타냄 */
const CAM_SETTLE_MS = 220;
let camSig = "", camMovedAt = 0;
function cameraState(api) {
  const v = api.view;
  if (!v?.cam) return { moving: false, sig: "" };
  const c = v.cam, t = v.camTarget ?? c;
  const sig = [c.x, c.z, c.zoom, c.yaw, c.pitch].map(n => Number(n).toFixed(4)).join(",");
  const eased = typeof v.cameraMoving === "function" ? !!v.cameraMoving() : sig !== [t.x, t.z, t.zoom, t.yaw, t.pitch].map(n => Number(n).toFixed(4)).join(",");
  return { moving: eased, sig };
}
function cameraBusy(api, now) {
  const { moving, sig } = cameraState(api);
  if (moving || sig !== camSig) camMovedAt = now;
  camSig = sig;
  return now - camMovedAt < CAM_SETTLE_MS;
}

function tacticsFrame() {
  tacticsRaf = requestAnimationFrame(tacticsFrame);
  try {
    const api = dioramaApi();
    const host = document.getElementById("rutz-diorama");
    if (!api?.isOpen || !host || !tacticsEntries.length || typeof api.tokenTipPoint !== "function") return dropTacticsLayer();
    if (!tacticsLayer || tacticsLayer.parentElement !== host) {
      dropTacticsLayer();
      tacticsLayer = Object.assign(document.createElement("div"), { id: "fqj-tactics" });
      host.append(tacticsLayer);
    }
    const busy = cameraBusy(api, performance.now());
    tacticsLayer.classList.toggle("moving", busy);
    const box = tacticsLayer.getBoundingClientRect();
    const seen = new Set();
    for (const { id, entry } of tacticsEntries) {
      const token = canvas.tokens?.get(id);
      if (!token || token.destroyed || !token.visible || (token.document.hidden && !game.user.isGM)) continue;
      const p = api.tokenTipPoint(id);
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      let node = tacticsNodes.get(id);
      if (node && node.dataset.state !== entry.state) { node.remove(); node = null; }
      if (!node) { node = tacticsMark(id, entry); tacticsNodes.set(id, node); tacticsLayer.append(node); }
      node.style.transform = `translate(${(p.x - box.left).toFixed(1)}px, ${(p.y - box.top).toFixed(1)}px) translate(-50%, -88%)`;
      seen.add(id);
    }
    for (const [id, node] of tacticsNodes) if (!seen.has(id)) { node.remove(); tacticsNodes.delete(id); }
  } catch (e) {
    console.warn(`${MOD} | 택틱스 뷰 마커 오류`, e);
  }
}

export function startTactics() {
  if (!tacticsRaf) tacticsRaf = requestAnimationFrame(tacticsFrame);
}

export function refreshMarkers() {
  drawCanvasMarkers();
  const givers = computeGivers();
  setTacticsEntries(givers);
  for (const app of [...foundry.applications.instances.values(), ...Object.values(ui.windows ?? {})]) decorateSheet(app, givers);
  for (const dir of [ui.actors, ui.items, ui.journal]) if (dir?.element) decorateDirectory(dir, dir.element, givers);
}
