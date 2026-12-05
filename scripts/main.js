import * as S from "./store.js";
import { MOD, dragData } from "./util.js";
import { activeCharacter } from "./actors.js";
import { openApps } from "./apps/base.js";
import { QuestLog } from "./apps/log.js";
import { QuestDetail, showSplash } from "./apps/detail.js";
import { QuestEditor } from "./apps/editor.js";
import { NotesEditor } from "./apps/notes.js";
import { GiverWindow } from "./apps/giver.js";
import * as M from "./markers.js";

let timer = null;
function refresh() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    for (const app of openApps()) {
      if (app instanceof QuestDetail && !app.allowed()) app.close();
      else if (app instanceof NotesEditor) {
        // 작성 중인 내용은 보존하되, 수령하지 않은 캐릭터를 조종하는 동안에는 숨김
        const q = S.get(app.questId);
        const hide = !game.user.isGM && !(q && q.assigneeIds.includes(activeCharacter()?.id));
        if (app.element) app.element.style.display = hide ? "none" : "";
      } else if (app.constructor.live && app.rendered) app.render();
    }
    M.refreshMarkers();
  }, 80);
}

Hooks.once("init", () => {
  const reg = (key, data) => game.settings.register(MOD, key, data);
  reg("quests", { scope: "world", config: false, type: Object, default: {}, onChange: refresh });
  reg("chatNotify", { name: "퀘스트 채팅 알림", hint: "수령·완료·실패를 관련 플레이어에게 귓속말로 알립니다.", scope: "world", config: true, type: Boolean, default: true });
  reg("markerFallback", { name: "토큰 미선택 시에도 제공자 표시", hint: "끄면(기본) 캐릭터 토큰을 선택해 조종 중일 때만 !/✓가 보입니다. 켜면 아무 토큰도 선택하지 않았을 때 지정 캐릭터 기준으로 표시합니다.", scope: "client", config: true, type: Boolean, default: false, onChange: refresh });
  reg("levelPath", { name: "레벨 데이터 경로 (선택)", hint: "비우면 자동 감지합니다. 예: system.details.level.value", scope: "world", config: true, type: String, default: "", onChange: refresh });
  reg("xpPath", { name: "XP 데이터 경로 (선택)", hint: "dnd5e와 pf2e는 비워두세요. 다른 시스템 예: system.details.xp.value", scope: "world", config: true, type: String, default: "" });
  reg("hideBonusDetail", { name: "플레이어의 상세 창에서도 부가 목표 숨기기", hint: "수주 창에는 항상 표시되지 않습니다. 켜면 수령 후 상세 창에서도 숨기며, 달성해 받을 수 있게 된 추가 보상만 완료 후 표시합니다.", scope: "world", config: true, type: Boolean, default: false, onChange: refresh });
  game.keybindings.register(MOD, "openLog", { name: "퀘스트 로그 열기", editable: [{ key: "KeyL", modifiers: ["Shift"] }], onDown: () => { QuestLog.open(); return true; } });
});

Hooks.on("getSceneControlButtons", controls => {
  const tool = { name: "fqj-log", title: "퀘스트 로그", icon: "fa-solid fa-scroll", button: true, visible: true, order: 100, onChange: () => QuestLog.open() };
  if (Array.isArray(controls)) controls.find(c => c.name === "token")?.tools.push({ ...tool, onClick: tool.onChange });
  else if (controls.tokens) controls.tokens.tools[tool.name] = tool;
});

Hooks.on("renderJournalDirectory", (app, html) => {
  const root = html.jquery ? html[0] : html;
  if (root.querySelector(".fqj-open")) return;
  const button = Object.assign(document.createElement("button"), { type: "button", className: "fqj-open", innerHTML: '<i class="fa-solid fa-scroll"></i> 퀘스트 로그' });
  button.addEventListener("click", () => QuestLog.open());
  (root.querySelector(".header-actions") ?? root.querySelector(".directory-header") ?? root).append(button);
});

for (const hook of ["renderActorSheet", "renderActorSheetV2", "renderItemSheet", "renderItemSheetV2", "renderJournalSheet", "renderJournalEntrySheet"]) {
  Hooks.on(hook, app => setTimeout(() => M.decorateSheet(app), 0));
}
for (const hook of ["renderActorDirectory", "renderItemDirectory", "renderJournalDirectory"]) {
  Hooks.on(hook, (app, html) => M.decorateDirectory(app, html));
}

for (const hook of ["controlToken", "canvasReady", "createItem", "updateItem", "deleteItem", "createActor", "updateActor", "deleteActor", "createActiveEffect", "deleteActiveEffect",
  "createToken", "updateToken", "deleteToken", "createTile", "updateTile", "deleteTile", "createNote", "updateNote", "deleteNote"]) {
  Hooks.on(hook, refresh);
}
// 토큰 이동 직후 새로 그려진 객체에도 표시가 따라가도록 함
Hooks.on("drawToken", refresh);
Hooks.on("updateUser", user => { if (user.id === game.user.id) refresh(); });
Hooks.on("canvasTearDown", () => M.clearCanvasMarkers());
Hooks.on("sightRefresh", refresh);

/* 보상 아이템을 캔버스의 캐릭터 토큰에 놓기 / 제공자 아이템을 맵에 배치하기 */
Hooks.on("dropCanvasData", (cv, data) => {
  if (data.type === "FqjReward") {
    const token = [...cv.tokens.placeables].reverse().find(t => t.visible && t.actor?.isOwner
      && data.x >= t.document.x && data.x <= t.document.x + t.w && data.y >= t.document.y && data.y <= t.document.y + t.h);
    if (token) S.request("claim", { questId: data.questId, rewardId: data.rewardId, actorId: token.actor.id });
    return false;
  }
  // Item Piles가 켜져 있으면 해당 모듈이 아이템 배치를 담당
  if (data.type !== "Item" || !data.uuid || !game.user.isGM || game.modules.get("item-piles")?.active) return;
  const quest = Object.values(S.all()).find(q => q.giver.type === "Item" && q.giver.uuid === data.uuid);
  if (!quest) return;
  const size = cv.grid.size, v14 = game.release.generation >= 14;
  const left = Math.floor(data.x / size) * size, top = Math.floor(data.y / size) * size;
  cv.scene.createEmbeddedDocuments("Tile", [{
    texture: { src: quest.giver.img }, width: size, height: size,
    x: v14 ? left + size / 2 : left, y: v14 ? top + size / 2 : top,
    flags: { [MOD]: { giverUuid: quest.giver.uuid } }
  }]).then(() => ui.notifications.info("퀘스트 제공자 아이템을 타일로 배치했습니다."));
  return false;
});

/* 시스템과 무관하게 캐릭터 시트에 보상을 끌어다 놓을 수 있도록 먼저 가로챔 */
function sheetDrop(event) {
  const data = dragData(event);
  if (data?.type !== "FqjReward") return;
  const el = event.target.closest?.(".application, .window-app");
  if (!el) return;
  const app = foundry.applications.instances.get(el.id) ?? ui.windows?.[el.dataset.appid];
  const actor = app?.document ?? app?.actor ?? app?.object;
  event.preventDefault();
  event.stopPropagation();
  if (actor?.documentName !== "Actor") return ui.notifications.warn("캐릭터 시트에 놓아 주세요.");
  S.request("claim", { questId: data.questId, rewardId: data.rewardId, actorId: actor.id });
}

Hooks.once("ready", () => {
  S.listen(msg => { if (msg.type === "splash" && msg.users.includes(game.user.id)) showSplash(msg); });
  document.addEventListener("drop", sheetDrop, true);
  M.startTactics();
  game.modules.get(MOD).api = {
    open: () => QuestLog.open(),
    openQuest: id => QuestDetail.open(id),
    openEditor: id => QuestEditor.open(id),
    openGiver: uuid => GiverWindow.open(uuid),
    getQuests: () => S.all()
  };
  refresh();
});
