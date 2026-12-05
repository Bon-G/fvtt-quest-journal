import * as L from "../logic.js";
import * as S from "../store.js";
import { MOD, esc, clone, dragData, pickFile } from "../util.js";
import { playerCharacters } from "../actors.js";
import { FqjApp } from "./base.js";
import { mountEditor } from "./notes.js";
import { rewardIcon, REWARD_KINDS, isEffectItem } from "./common.js";

const OBJ_TYPES = { manual: "일반 (GM 체크/횟수)", item: "아이템 수집", quest: "퀘스트 완료", level: "레벨 달성" };
const COND_TYPES = { level: "레벨", item: "아이템 보유", quest: "퀘스트", attribute: "데이터 속성 (고급)" };

const options = (map, v) => Object.entries(map).map(([k, l]) => `<option value="${esc(k)}" ${String(v) === k ? "selected" : ""}>${esc(l)}</option>`).join("");
const sel = (path, map, v, extra = "") => `<select data-bind="${path}" ${extra}>${options(map, v)}</select>`;
const text = (path, v, ph = "") => `<input type="text" data-bind="${path}" value="${esc(v)}" placeholder="${esc(ph)}">`;
const num = (path, v, min = 0) => `<input type="number" class="fqj-num" data-bind="${path}" value="${Number(v) || 0}" min="${min}">`;
const check = (path, v, label) => `<label class="fqj-check"><input type="checkbox" data-bind="${path}" ${v ? "checked" : ""}> ${label}</label>`;
const field = (label, input) => `<label class="fqj-field"><span>${label}</span>${input}</label>`;

export class QuestEditor extends FqjApp {
  static DEFAULT_OPTIONS = { position: { width: 760, height: 780 }, window: { icon: "fa-solid fa-feather" } };
  static live = false;
  tab = "basic";

  constructor(questId, preset = {}) {
    const existing = questId ? S.get(questId) : null;
    const draft = existing ?? L.newQuest({ status: "inactive", ...preset });
    super({ id: `fqj-editor-${draft.id}` });
    this.isNew = !existing;
    this.original = clone(draft);
    this.draft = clone(draft);
    this.publish = false;
  }
  static open(id, preset) {
    if (!game.user.isGM) return;
    const existing = id && foundry.applications.instances.get(`fqj-editor-${id}`);
    if (existing) return existing.bringToFront();
    new this(id, preset).render({ force: true });
  }
  get title() { return this.isNew ? "퀘스트 생성기" : `퀘스트 편집: ${this.draft.title}`; }

  async html() {
    const d = this.draft, quests = S.all();
    const others = Object.values(quests).filter(q => q.id !== d.id);
    const questMap = { "": "— 없음 —", ...Object.fromEntries(others.map(q => [q.id, q.title])) };
    const pcs = playerCharacters();
    const page = (id, body) => `<div class="fqj-page" data-page="${id}" ${this.tab === id ? "" : "hidden"}>${body}</div>`;
    const drop = (kind, ref, hint, extra = "") => `<div class="fqj-drop" data-drop="${kind}" ${extra}>${ref?.img ? `<img src="${esc(ref.img)}" alt="">` : ""}<span>${esc(ref?.name || hint)}</span></div>`;
    const del = (list, i) => `<button type="button" data-act="remove" data-list="${list}" data-i="${i}" title="삭제"><i class="fa-solid fa-trash"></i></button>`;
    const move = (list, i) => `<button type="button" data-act="move" data-list="${list}" data-i="${i}" data-d="-1" title="위로">▲</button><button type="button" data-act="move" data-list="${list}" data-i="${i}" data-d="1" title="아래로">▼</button>`;

    const basic = `
      ${field("제목", text("title", d.title))}
      <div class="fqj-field"><span>제공자 (액터·아이템·저널을 끌어다 놓기)</span>
        <div class="fqj-inline">${drop("giver", d.giver.uuid ? d.giver : null, "여기에 끌어다 놓기")}
        ${d.giver.uuid ? '<button type="button" data-act="clearGiver">제거</button>' : ""}</div></div>
      <div class="fqj-field"><span>스플래시 아트</span><div class="fqj-inline">${text("splash", d.splash, "이미지 경로")}
        <button type="button" data-act="browse"><i class="fa-solid fa-folder-open"></i> 찾기</button></div>
        ${d.splash ? `<img class="fqj-preview" src="${esc(d.splash)}" alt="">` : ""}</div>
      ${field("상위 퀘스트 (분기)", sel("parentId", questMap, d.parentId, "data-rerender"))}
      <div class="fqj-field"><span>설명</span><div class="fqj-editor-host" data-editor="description"></div></div>
      <div class="fqj-field"><span>GM 노트</span><div class="fqj-editor-host" data-editor="gmNotes"></div></div>`;

    const objectiveCard = (o, i, inner = "") => {
      const p = `objectives.${i}`;
      let extra = "";
      if (o.type === "manual") extra = field("필요 횟수", num(`${p}.count`, o.count, 1));
      if (o.type === "item") extra = `${drop("objItem", o.item.name ? o.item : null, "아이템을 끌어다 놓기", `data-i="${i}"`)}${field("수량", num(`${p}.quantity`, o.quantity, 1))}${check(`${p}.party`, o.party, "수령자 전원의 소지품 합산")}${check(`${p}.consume`, o.consume, "완료 시 아이템 회수")}`;
      if (o.type === "quest") extra = field("대상 퀘스트", sel(`${p}.questId`, questMap, o.questId));
      if (o.type === "level") extra = field("레벨", num(`${p}.level`, o.level, 1));
      return `<div class="fqj-card"><div class="fqj-inline">${sel(`${p}.type`, OBJ_TYPES, o.type, "data-rerender")}${text(`${p}.text`, o.text, "목표 내용 (비우면 자동)")}
        <button type="button" data-act="moveObj" data-i="${i}" data-d="-1" title="위로">▲</button><button type="button" data-act="moveObj" data-i="${i}" data-d="1" title="아래로">▼</button>
        <button type="button" data-act="removeObj" data-i="${i}" title="삭제"><i class="fa-solid fa-trash"></i></button></div>
        <div class="fqj-inline wrap">${extra}${check(`${p}.hidden`, o.hidden, "숨김")}</div>${inner}</div>`;
    };

    const rewardCard = (r, i) => {
      const p = `rewards.${i}`;
      const split = field("분배 방식", sel(`${p}.xpMode`, { split: "총량을 균등 분배 (GM 지급/자동)", each: "1인당 지급" }, r.xpMode));
      let extra = "";
      if (r.type === "item") extra = field("수량", num(`${p}.quantity`, r.quantity, 1));
      if (r.type === "actor") extra = field("분배 방식", sel(`${p}.actorMode`, { direct: "내용물(아이템·화폐) 직접 지급", itempiles: "Item Piles: 장면에 전리품 더미 생성", sheet: "복사한 액터 시트를 공유 (시스템 전리품 기능)" }, r.actorMode));
      if (r.type === "currency") extra = `${field("백금 (pp)", num(`${p}.coins.pp`, r.coins.pp))}${field("금화 (gp)", num(`${p}.coins.gp`, r.coins.gp))}${field("은화 (sp)", num(`${p}.coins.sp`, r.coins.sp))}${field("동화 (cp)", num(`${p}.coins.cp`, r.coins.cp))}${split}`;
      if (r.type === "effect") extra = '<span class="fqj-sub">지급하면 캐릭터에게 효과가 적용됩니다.</span>';
      if (r.type === "custom") extra = `${field("XP (0=없음)", num(`${p}.xp`, r.xp))}${field("XP 방식", sel(`${p}.xpMode`, { split: "총량을 균등 분배 (GM 지급/자동)", each: "1인당 지급" }, r.xpMode))}
        <label class="fqj-field fqj-wide"><span>보상 설명 / 텍스트 강화 (예: [[/award 300xp]], @UUID[...])</span><textarea data-bind="${p}.text" rows="2">${esc(r.text)}</textarea></label>
        <p class="fqj-sub fqj-wide">XP 칸의 숫자는 모듈이 직접 지급합니다. 같은 XP를 [[/award]]로도 적으면 두 번 지급될 수 있습니다.</p>`;
      return `<div class="fqj-card fqj-reward"><div class="fqj-inline"><img src="${esc(rewardIcon(r))}" alt=""><span class="fqj-tag">${REWARD_KINDS[r.type]}</span>${text(`${p}.name`, r.name, "보상 이름")}<button type="button" data-act="remove" data-list="rewards" data-i="${i}" title="삭제"><i class="fa-solid fa-trash"></i></button></div>
        <div class="fqj-inline wrap">${extra}${field("지급 횟수", sel(`${p}.distribution`, { single: "퀘스트당 1회", each: "캐릭터마다 1회" }, r.distribution))}
        ${check(`${p}.playerClaim`, r.playerClaim, "플레이어가 직접 받기 허용")}${check(`${p}.auto`, r.auto, "완료 시 자동 지급")}${check(`${p}.hidden`, r.hidden, "숨김")}</div></div>`;
    };
    const rewardBlock = bonusId => `${d.rewards.map((r, i) => r.bonusId === bonusId ? rewardCard(r, i) : "").join("")}
      <div class="fqj-drop big" data-drop="reward" data-bonus="${bonusId}">아이템 · 액터 · 효과(Effect)를 여기에 끌어다 놓기</div>
      <div class="fqj-inline wrap">${[["xp", "fa-star", "XP"], ["currency", "fa-coins", "금화"], ["custom", "fa-gift", "맞춤 보상"]].map(([k, icon, label]) => `<button type="button" data-act="addReward" data-kind="${k}" data-bonus="${bonusId}"><i class="fa-solid ${icon}"></i> + ${label}</button>`).join("")}</div>`;

    const objectives = d.objectives.map((o, i) => o.optional ? "" : objectiveCard(o, i)).join("");
    const bonus = d.objectives.map((o, i) => o.optional ? objectiveCard(o, i, `<div class="fqj-bonus-rewards"><strong>이 부가 목표의 추가 보상</strong>${rewardBlock(o.id)}</div>`) : "").join("");

    const conditions = group => d[group].conditions.map((c, i) => {
      const p = `${group}.conditions.${i}`;
      let extra = "";
      if (c.type === "level") extra = sel(`${p}.op`, { gte: "이상", lte: "이하", eq: "같음" }, c.op) + num(`${p}.value`, c.value);
      if (c.type === "item") extra = drop("condItem", c.item.name ? c.item : null, "아이템을 끌어다 놓기", `data-i="${i}" data-group="${group}"`) + num(`${p}.quantity`, c.quantity, 1) + check(`${p}.negate`, c.negate, "미보유 조건");
      if (c.type === "quest") extra = sel(`${p}.questId`, questMap, c.questId) + sel(`${p}.state`, L.QUEST_STATES, c.state);
      if (c.type === "attribute") extra = text(`${p}.path`, c.path, "예: system.attributes.hp.max") + sel(`${p}.op`, L.OPS, c.op) + text(`${p}.value`, c.value, "값");
      return `<div class="fqj-card"><div class="fqj-inline wrap">${sel(`${p}.type`, COND_TYPES, c.type, "data-rerender")}${extra}${text(`${p}.label`, c.label, "표시 문구 (선택)")}${del(`${group}.conditions`, i)}</div></div>`;
    }).join("");
    const condBlock = (group, title, help) => `<h3>${title}</h3><p class="fqj-sub">${help}</p>
      ${field("판정", sel(`${group}.mode`, { all: "모두 충족", any: "하나 이상 충족" }, d[group].mode))}${conditions(group)}
      <button type="button" data-act="addCond" data-group="${group}">+ 조건</button>`;

    const checklist = (key, label) => `<div class="fqj-field"><span>${label}</span><div class="fqj-chips">${pcs.map(a => `<label class="fqj-chip"><input type="checkbox" data-actorlist="${key}" value="${a.id}" ${d[key].includes(a.id) ? "checked" : ""}> ${esc(a.name)}</label>`).join("") || '<span class="fqj-sub">플레이어가 소유한 액터가 없습니다.</span>'}</div></div>`;

    const settings = `
      ${check("personal", d.personal, "개인 퀘스트 (지정한 캐릭터만 수령 가능)")}
      ${checklist("allowedActorIds", "개인 퀘스트 대상")}
      ${checklist("assigneeIds", "바로 부여할 캐릭터 (수령 조건 무시)")}
      ${field("최대 수령 인원 (0=제한 없음)", num("options.maxAssignees", d.options.maxAssignees))}
      ${field("완료 처리", sel("options.turnIn", { approve: "플레이어 보고 → GM 승인", auto: "플레이어 보고 시 즉시 완료", gm: "GM만 완료" }, d.options.turnIn))}
      ${check("options.acceptApproval", d.options.acceptApproval, "수령 시 GM 승인 필요")}
      ${check("options.allowAbandon", d.options.allowAbandon, "플레이어의 퀘스트 포기 허용")}
      <h3>분기 설정</h3>
      ${field("이 퀘스트의 하위 분기 방식", sel("options.branchMode", { all: "모두 진행 가능", one: "선택 분기 (하나 완료 시 나머지 실패)" }, d.options.branchMode))}
      ${field("하위 퀘스트일 때: 상위 퀘스트 조건", sel("options.parentRequirement", { active: "수령했고 진행 중", completed: "수령했고 완료함 (후속 퀘스트)", none: "조건 없음" }, d.options.parentRequirement))}
      ${check("options.autoAssign", d.options.autoAssign, "상위 퀘스트 수령 시 함께 부여 (저장 후 '공개' 상태여야 함)")}`;

    const tabs = { basic: "기본", objectives: `주 목표 (${L.mainObjectives(d).length})`, rewards: `보상 (${L.mainRewards(d).length})`, bonus: `부가 목표 (${L.bonusObjectives(d).length})`, conditions: "조건", settings: "설정" };
    return `<nav class="fqj-tabs">${Object.entries(tabs).map(([k, v]) => `<button type="button" data-act="tab" data-tab="${k}" class="${k === this.tab ? "on" : ""}">${v}</button>`).join("")}</nav>
      <div class="fqj-scroll">
        ${page("basic", basic)}
        ${page("objectives", `<p class="fqj-sub">주 목표를 모두 달성해야 퀘스트를 완료할 수 있습니다.</p>${objectives}<button type="button" data-act="addObj">+ 주 목표</button>`)}
        ${page("rewards", `<p class="fqj-sub">퀘스트를 완료하면 받는 기본 보상입니다.</p>${rewardBlock("")}`)}
        ${page("bonus", `<p class="fqj-sub">선택 사항입니다. 부가 목표만으로는 퀘스트를 완료할 수 없으며, 완료 시점에 달성한 부가 목표의 추가 보상만 받을 수 있습니다. 수주 창에는 표시되지 않습니다.</p>${bonus}<button type="button" data-act="addObj" data-bonus="1">+ 부가 목표</button>`)}
        ${page("conditions", condBlock("accept", "퀘스트 수령 조건", "조건이 없으면 누구나 수령할 수 있습니다.") + condBlock("complete", "추가 완료 조건", "필수 목표와 함께 모두 만족해야 체크 표시가 나옵니다. 목표와 조건이 모두 없으면 GM이 '완료 가능으로 표시'해야 합니다."))}
        ${page("settings", settings)}
      </div>
      <footer class="fqj-bar">${this.isNew ? `<label class="fqj-check"><input type="checkbox" data-publish ${this.publish ? "checked" : ""}> 저장 후 바로 공개</label>` : ""}
        <span class="fqj-grow"></span><button type="button" data-act="cancel">취소</button><button type="button" data-act="save" class="primary"><i class="fa-solid fa-floppy-disk"></i> 저장</button></footer>`;
  }

  _onRender() {
    this.editors = {};
    for (const host of this.element.querySelectorAll("[data-editor]")) {
      this.editors[host.dataset.editor] = mountEditor(host, host.dataset.editor, this.draft[host.dataset.editor]);
    }
  }
  /** 다시 그리기 전에 에디터 내용을 초안에 보관 */
  sync() {
    for (const [k, el] of Object.entries(this.editors ?? {})) this.draft[k] = String(el.value ?? "");
  }
  refresh() { this.sync(); this.render(); }

  bind(el) {
    const path = el.dataset.bind.split(".");
    const last = path.pop();
    const target = path.reduce((o, k) => o[k], this.draft);
    target[last] = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value;
  }
  onInput(ev) { if (ev.target.matches("input[data-bind]:not([type=checkbox]), textarea[data-bind]")) this.bind(ev.target); }
  onChange(ev) {
    const t = ev.target;
    if (t.dataset.bind) {
      this.bind(t);
      if (t.hasAttribute("data-rerender") || t.dataset.bind === "splash") this.refresh();
    } else if (t.dataset.actorlist) {
      const key = t.dataset.actorlist;
      this.draft[key] = t.checked ? [...new Set([...this.draft[key], t.value])] : this.draft[key].filter(i => i !== t.value);
    } else if (t.matches("[data-publish]")) this.publish = t.checked;
  }

  async onDrop(zone, ev) {
    const data = dragData(ev);
    if (!data?.uuid) return ui.notifications.warn("사이드바, 도감, 시트에서 문서를 끌어다 놓으세요.");
    const doc = await fromUuid(data.uuid);
    if (!doc) return;
    const kind = zone.dataset.drop;
    const img = doc.img || doc.src || (doc.documentName?.startsWith("Journal") ? "icons/svg/book.svg" : "icons/svg/mystery-man.svg");
    const ref = { uuid: doc.uuid, name: doc.name, img };
    if (kind === "giver") {
      if (!["Actor", "Item", "JournalEntry", "JournalEntryPage"].includes(doc.documentName)) return ui.notifications.warn("액터, 아이템, 저널만 제공자가 될 수 있습니다.");
      // 시트에서 끌어온 복사본도 원본과 연결
      this.draft.giver = { ...ref, type: doc.documentName, sourceUuid: doc._stats?.compendiumSource ?? "" };
    } else if (kind === "reward") {
      if (!["Item", "Actor", "ActiveEffect"].includes(doc.documentName)) return ui.notifications.warn("아이템, 액터, 효과만 보상으로 추가할 수 있습니다.");
      let type = doc.documentName.toLowerCase();
      // 효과 아이템, 또는 사용자가 '효과로 적용'을 원하는 ActiveEffect
      if (doc.documentName === "ActiveEffect" || isEffectItem(doc)) type = "effect";
      const reward = { ...L.newReward(type), ...ref, data: doc.toObject(), bonusId: zone.dataset.bonus ?? "" };
      if (type === "effect") Object.assign(reward, { docType: doc.documentName, distribution: "each", img: doc.img || doc.icon || "" });
      this.draft.rewards.push(reward);
    } else {
      if (doc.documentName !== "Item") return ui.notifications.warn("아이템을 끌어다 놓으세요.");
      const list = kind === "objItem" ? this.draft.objectives : this.draft[zone.dataset.group].conditions;
      list[Number(zone.dataset.i)].item = ref;
    }
    this.refresh();
  }

  list(path) { return path.split(".").reduce((o, k) => o[k], this.draft); }
  act_tab({ tab }) {
    this.tab = tab;
    this.element.querySelectorAll("[data-page]").forEach(p => p.hidden = p.dataset.page !== tab);
    this.element.querySelectorAll(".fqj-tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
  }
  act_addObj({ bonus }) { this.draft.objectives.push({ ...L.newObjective(), optional: !!bonus }); this.refresh(); }
  act_addReward({ kind, bonus }) {
    const preset = { xp: { name: "경험치", xp: 100, playerClaim: false }, currency: { name: "금화", coins: { pp: 0, gp: 10, sp: 0, cp: 0 }, playerClaim: false }, custom: {} }[kind];
    const type = kind === "currency" ? "currency" : "custom";
    this.draft.rewards.push({ ...L.newReward(type), ...preset, bonusId: bonus ?? "" });
    this.refresh();
  }
  act_removeObj({ i }) {
    const [o] = this.draft.objectives.splice(Number(i), 1);
    this.draft.rewards = this.draft.rewards.filter(r => r.bonusId !== o.id);
    this.refresh();
  }
  act_moveObj({ i, d }) {
    const list = this.draft.objectives, a = Number(i);
    // 같은 종류(주/부가) 목표끼리만 순서 변경
    let b = a + Number(d);
    while (list[b] && list[b].optional !== list[a].optional) b += Number(d);
    if (!list[b]) return;
    [list[a], list[b]] = [list[b], list[a]];
    this.refresh();
  }
  act_addCond({ group }) { this.draft[group].conditions.push(L.newCondition()); this.refresh(); }
  act_remove({ list, i }) { this.list(list).splice(Number(i), 1); this.refresh(); }
  act_clearGiver() { this.draft.giver = L.newQuest().giver; this.refresh(); }
  act_browse() { pickFile(this.draft.splash, path => { this.draft.splash = path; this.refresh(); }); }
  act_cancel() { return this.close(); }
  async act_save() {
    this.sync();
    this.draft.title = this.draft.title.trim() || "이름 없는 퀘스트";
    if (L.bonusOnly(this.draft)) {
      this.act_tab({ tab: "objectives" });
      return ui.notifications.warn("부가 목표만 있는 퀘스트는 저장할 수 없습니다. 주 목표를 1개 이상 추가하세요.");
    }
    const draft = clone(this.draft);
    if (this.isNew && this.publish) draft.status = "open";
    // 새로 지정한 캐릭터는 저장 후 정식 부여 절차(하위 퀘스트 자동 부여·알림)를 거침
    const added = draft.assigneeIds.filter(a => !this.original.assigneeIds.includes(a));
    draft.assigneeIds = draft.assigneeIds.filter(a => !added.includes(a));
    await S.GM.save(this.original, draft);
    for (const a of added) await S.GM.assign(draft.id, a);
    await this.close();
  }
}
