import * as L from "../logic.js";
import * as S from "../store.js";
import { MOD, esc, setting, confirm } from "../util.js";
import { activeCharacter, factsFor } from "../actors.js";
import { FqjApp } from "./base.js";
import { QuestDetail } from "./detail.js";
import { QuestEditor } from "./editor.js";

export class QuestLog extends FqjApp {
  static DEFAULT_OPTIONS = {
    id: "fqj-log", position: { width: 620, height: 640 },
    window: { title: "퀘스트 로그", icon: "fa-solid fa-scroll" }
  };
  tab = "active";
  search = "";
  static singleton;
  static open() {
    this.singleton ??= new this();
    this.singleton.render({ force: true });
    return this.singleton;
  }

  rows() {
    const quests = S.all();
    const gm = game.user.isGM;
    const actor = activeCharacter();
    const list = L.visibleQuests(quests, actor?.id, gm);
    return { quests, gm, actor, list };
  }

  async html() {
    const { quests, gm, actor, list } = this.rows();
    const tabs = ["active", "completed", "failed", ...(gm ? ["open", "inactive"] : [])];
    if (!tabs.includes(this.tab)) this.tab = "active";
    const inTab = list.filter(q => q.status === this.tab);
    const ids = new Set(inTab.map(q => q.id));
    const row = (q, depth, seen) => {
      if (seen.has(q.id)) return "";
      seen.add(q.id);
      const ready = gm ? q.assigneeIds.some(a => L.isReady(q, factsFor(a), quests)) : L.isReady(q, factsFor(actor), quests);
      const pend = gm ? q.pending.accept.length + q.pending.turnIn.length : 0;
      const holders = q.assigneeIds.map(a => game.actors.get(a)).filter(Boolean);
      const children = inTab.filter(c => c.parentId === q.id).map(c => row(c, depth + 1, seen)).join("");
      return `<li data-title="${esc(q.title.toLowerCase())}">
        <div class="fqj-row" style="--depth:${depth}" data-act="view" data-id="${q.id}">
          <img src="${esc(q.giver.img || q.splash || "icons/svg/book.svg")}" alt="">
          <div class="fqj-grow">
            <div class="fqj-name">${depth ? "↳ " : ""}${esc(q.title)}
              ${q.personal ? '<span class="fqj-tag">개인</span>' : ""}
              ${ready ? '<span class="fqj-tag ready">✓ 완료 가능</span>' : ""}
              ${pend ? `<span class="fqj-tag alert">요청 ${pend}</span>` : ""}</div>
            <div class="fqj-sub">${esc(q.giver.name || "제공자 없음")}${gm && holders.length ? ` · ${holders.map(a => esc(a.name)).join(", ")}` : ""}</div>
          </div>
          ${gm ? `${this.quick(q)}<button type="button" data-act="edit" data-id="${q.id}" title="편집"><i class="fa-solid fa-pen"></i></button>
            <button type="button" data-act="del" data-id="${q.id}" title="삭제"><i class="fa-solid fa-trash"></i></button>` : ""}
        </div></li>${children}`;
    };
    const seen = new Set();
    const body = inTab.filter(q => !ids.has(q.parentId)).sort((a, b) => b.createdAt - a.createdAt).map(q => row(q, 0, seen)).join("");
    return `
      <header class="fqj-bar">
        <span class="fqj-grow">${gm ? "GM 보기: 모든 퀘스트" : actor ? `현재 캐릭터: <strong>${esc(actor.name)}</strong>` : "캐릭터 토큰을 선택하거나, 플레이어 설정에서 캐릭터를 지정하세요."}</span>
        ${gm ? `<button type="button" data-act="create"><i class="fa-solid fa-plus"></i> 새 퀘스트</button>
          <button type="button" data-act="export" title="내보내기"><i class="fa-solid fa-file-export"></i></button>
          <button type="button" data-act="import" title="가져오기"><i class="fa-solid fa-file-import"></i></button>` : ""}
      </header>
      <nav class="fqj-tabs">${tabs.map(t => `<button type="button" data-act="tab" data-tab="${t}" class="${t === this.tab ? "on" : ""}">${L.STATUS[t]} <small>${list.filter(q => q.status === t).length}</small></button>`).join("")}</nav>
      <input type="search" class="fqj-search" placeholder="퀘스트 검색" value="${esc(this.search)}">
      <ul class="fqj-list fqj-scroll">${body || '<li class="fqj-empty">표시할 퀘스트가 없습니다.</li>'}</ul>`;
  }

  quick(q) {
    const b = (s, icon, title) => `<button type="button" data-act="status" data-id="${q.id}" data-status="${s}" title="${title}"><i class="fa-solid ${icon}"></i></button>`;
    if (q.status === "inactive") return b("open", "fa-bullhorn", "공개 (수령 가능)");
    if (q.status === "open") return b("inactive", "fa-eye-slash", "비공개");
    if (q.status === "active") return b("completed", "fa-check", "완료") + b("failed", "fa-xmark", "실패");
    return b(q.assigneeIds.length ? "active" : "open", "fa-rotate-left", "되돌리기");
  }

  _onRender() { this.filter(); }
  filter() {
    const s = this.search.trim().toLowerCase();
    this.element.querySelectorAll(".fqj-list li[data-title]").forEach(li => li.hidden = !!s && !li.dataset.title.includes(s));
  }
  onInput(ev) { if (ev.target.matches(".fqj-search")) { this.search = ev.target.value; this.filter(); } }

  act_tab({ tab }) { this.tab = tab; this.render(); }
  act_view({ id }) { QuestDetail.open(id); }
  act_create() { QuestEditor.open(); }
  act_edit({ id }) { QuestEditor.open(id); }
  act_status({ id, status }) { return S.GM.status(id, status); }
  async act_del({ id }) { if (await confirm("퀘스트 삭제", "이 퀘스트를 삭제할까요? 하위 퀘스트는 남습니다.")) await S.GM.remove(id); }
  act_export() {
    const save = foundry.utils.saveDataToFile ?? globalThis.saveDataToFile;
    save(JSON.stringify(Object.values(S.all()), null, 2), "application/json", "quests.json");
  }
  act_import() {
    const input = Object.assign(document.createElement("input"), { type: "file", accept: ".json" });
    input.onchange = async () => {
      try {
        const data = JSON.parse(await input.files[0].text());
        if (!Array.isArray(data)) throw new Error("퀘스트 목록 파일이 아닙니다.");
        await S.GM.importQuests(data);
        ui.notifications.info(`퀘스트 ${data.length}개를 '비공개' 상태로 가져왔습니다.`);
      } catch (e) { ui.notifications.error(`가져오기 실패: ${e.message}`); }
    };
    input.click();
  }
}
