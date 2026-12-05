import * as L from "../logic.js";
import * as S from "../store.js";
import { MOD, esc, enrich, sanitize, setting, confirm } from "../util.js";
import { activeCharacter, factsFor, playerCharacters, ownersOf } from "../actors.js";
import { postRewardText } from "../rewards.js";
import { FqjApp } from "./base.js";
import { rewardIcon } from "./common.js";
import { QuestEditor } from "./editor.js";
import { NotesEditor } from "./notes.js";

export class QuestDetail extends FqjApp {
  static DEFAULT_OPTIONS = { position: { width: 640, height: 760 }, window: { icon: "fa-solid fa-scroll" } };
  static byQuest = new Map();

  constructor(questId) {
    super({ id: `fqj-detail-${questId}` });
    this.questId = questId;
  }
  static open(id) {
    let app = this.byQuest.get(id);
    if (!app) this.byQuest.set(id, app = new this(id));
    app.render({ force: true });
    return app;
  }
  get title() { return S.get(this.questId)?.title ?? "퀘스트"; }
  async close(options) { this.constructor.byQuest.delete(this.questId); return super.close(options); }

  /** 플레이어는 활성 캐릭터가 수령한 퀘스트만 열람 가능 */
  allowed() {
    const q = S.get(this.questId);
    if (!q) return false;
    return game.user.isGM || L.visibleQuests({ [q.id]: q }, activeCharacter()?.id, false).length > 0;
  }

  async html() {
    if (!this.allowed()) return '<p class="fqj-empty">현재 캐릭터는 이 퀘스트를 볼 수 없습니다.</p>';
    const quests = S.all(), q = quests[this.questId];
    const gm = game.user.isGM;
    const actor = gm ? null : activeCharacter();
    const facts = actor ? factsFor(actor) : factsFor(q.assigneeIds[0]);
    const name = id => game.actors.get(id)?.name ?? "삭제된 캐릭터";
    const btn = (act, label, extra = "") => `<button type="button" data-act="${act}" ${extra}>${label}</button>`;

    const objectiveRow = o => {
      const st = L.objectiveState(o, q, facts, quests);
      let text = o.text || (o.type === "item" ? `${o.item.name || "아이템"} 모으기` : o.type === "quest" ? `퀘스트 「${quests[o.questId]?.title ?? "?"}」 완료` : o.type === "level" ? `레벨 ${o.level} 달성` : "목표");
      if (o.type === "quest" && !gm && quests[o.questId] && !L.visibleQuests({ x: quests[o.questId] }, actor?.id, false).length && !o.text) text = "연계 퀘스트 완료";
      const progress = st.target > 1 ? ` <span class="fqj-sub">(${st.current}/${st.target})</span>` : "";
      const icon = o.failed ? "fa-square-xmark" : st.done ? "fa-square-check" : "fa-square";
      return `<li class="${o.failed ? "failed" : st.done ? "done" : ""} ${o.hidden ? "ghost" : ""}">
        ${gm ? btn("objDone", `<i class="fa-regular ${icon}"></i>`, `data-oid="${o.id}" class="fqj-icon" title="완료 전환"`) : `<i class="fa-regular ${icon}"></i>`}
        <span class="fqj-grow">${esc(text)}${progress}${o.consume ? ' <span class="fqj-tag">완료 시 회수</span>' : ""}</span>
        ${gm ? `${o.type === "manual" && o.count > 1 ? btn("objCount", "−", `data-oid="${o.id}" data-d="-1"`) + btn("objCount", "+", `data-oid="${o.id}" data-d="1"`) : ""}
          ${btn("objFail", '<i class="fa-solid fa-ban"></i>', `data-oid="${o.id}" title="실패 전환"`)}
          ${btn("objHide", `<i class="fa-solid ${o.hidden ? "fa-eye-slash" : "fa-eye"}"></i>`, `data-oid="${o.id}" title="플레이어에게 숨기기/보이기"`)}` : ""}</li>`;
    };

    const rewardRow = async r => {
      const claimable = actor && L.canClaim(q, r, actor.id) && r.playerClaim;
      const split = L.isSplit(r);
      const who = r.claimedBy.length ? `지급됨: ${r.claimedBy.map(name).map(esc).join(", ")}` : "";
      const dist = split ? "전원 균등 분배" : r.distribution === "each" ? "캐릭터마다 1회" : "퀘스트당 1회";
      const amount = r.type === "currency" ? `${split ? "총 " : ""}${esc(L.coinText(r.coins) || "0")} · ` : r.xp > 0 ? `${split ? "총 " : ""}${Number(r.xp)} XP · ` : "";
      const locked = r.bonusId && q.status === "completed" && !L.bonusMet(q, r) ? ' · <span class="fqj-tag">부가 목표 미달성</span>' : "";
      return `<li class="${r.hidden ? "ghost" : ""}" ${claimable && r.type === "item" ? `draggable="true" data-rid="${r.id}"` : ""}>
        <img src="${esc(rewardIcon(r))}" alt="">
        <div class="fqj-grow">
          <div class="fqj-name">${r.uuid && gm ? `<a data-act="openDoc" data-uuid="${esc(r.uuid)}">${esc(r.name)}</a>` : esc(r.name)}${r.type === "item" && r.quantity > 1 ? ` ×${r.quantity}` : ""}</div>
          <div class="fqj-sub">${amount}${dist}${locked}${who ? ` · ${who}` : ""}</div>
          ${r.text ? `<div class="fqj-rich">${await enrich(gm ? r.text : sanitize(r.text))}</div>` : ""}
        </div>
        ${claimable ? btn("claim", "받기", `data-rid="${r.id}"`) : ""}
        ${gm ? `${q.assigneeIds.length ? `<select data-grant="${r.id}"><option value="">지급…</option>${split ? "" : q.assigneeIds.map(a => `<option value="${a}">${esc(name(a))}</option>`).join("")}<option value="*">${split ? "균등 분배" : "전원/자동"}</option></select>` : ""}
          ${r.text ? btn("postText", '<i class="fa-solid fa-comment"></i>', `data-rid="${r.id}" title="텍스트를 GM 채팅으로"`) : ""}
          ${r.claimedBy.length ? btn("resetClaim", '<i class="fa-solid fa-rotate-left"></i>', `data-rid="${r.id}" title="지급 기록 초기화"`) : ""}
          ${btn("rewardHide", `<i class="fa-solid ${r.hidden ? "fa-eye-slash" : "fa-eye"}"></i>`, `data-rid="${r.id}" title="숨기기/보이기"`)}` : ""}</li>`;
    };
    const rewardList = async list => (await Promise.all(list.filter(r => gm || !r.hidden).map(rewardRow))).join("");

    const objectives = L.mainObjectives(q).filter(o => gm || !o.hidden).map(objectiveRow).join("");
    const rewards = await rewardList(L.mainRewards(q));

    // 부가 목표: 설정으로 숨긴 경우에도, 달성해 받을 수 있게 된 추가 보상은 표시
    const hideBonus = !gm && setting("hideBonusDetail");
    const bonus = [];
    for (const o of L.bonusObjectives(q).filter(o => gm || !o.hidden)) {
      const earned = q.status === "completed" && o.done && !o.failed;
      if (hideBonus && !earned) continue;
      const list = await rewardList(L.bonusRewards(q, o.id));
      bonus.push(`<div class="fqj-card"><ul class="fqj-lines">${objectiveRow(o)}</ul>
        ${list ? `<div class="fqj-sub">추가 보상</div><ul class="fqj-lines fqj-rewards">${list}</ul>` : ""}</div>`);
    }

    const subs = L.visibleQuests(quests, actor?.id, gm).filter(c => c.parentId === q.id);
    const parent = q.parentId && quests[q.parentId];
    const parentShown = parent && (gm || L.visibleQuests({ x: parent }, actor?.id, false).length);

    const pend = (kind, label) => q.pending[kind].map(a => `<li><span class="fqj-grow">${label}: ${esc(name(a))}</span>
      ${btn("approve", "승인", `data-kind="${kind}" data-aid="${a}"`)}${btn("reject", "거절", `data-kind="${kind}" data-aid="${a}"`)}</li>`).join("");

    let footer = "";
    if (actor && q.status === "active") {
      if (q.pending.turnIn.includes(actor.id)) footer += "<span>GM의 완료 승인을 기다리는 중입니다.</span>";
      else if (L.isReady(q, facts, quests) && q.options.turnIn !== "gm") footer += btn("turnIn", "✓ 완료 보고");
      if (q.options.allowAbandon) footer += btn("abandon", "퀘스트 포기");
    }

    return `<div class="fqj-scroll">
      ${q.splash ? `<div class="fqj-splash"><img src="${esc(q.splash)}" alt="" data-act="splash"></div>` : ""}
      <div class="fqj-head">
        ${q.giver.img ? `<img src="${esc(q.giver.img)}" alt="" ${gm ? 'data-act="openGiver"' : ""}>` : ""}
        <div class="fqj-grow"><h2>${esc(q.title)}</h2>
          <div class="fqj-sub">${L.STATUS[q.status]}${q.giver.name ? ` · 제공자: ${esc(q.giver.name)}` : ""}${q.personal ? " · 개인 퀘스트" : ""}</div>
          ${parentShown ? `<div class="fqj-sub">상위 퀘스트: <a data-act="view" data-id="${parent.id}">${esc(parent.title)}</a></div>` : ""}</div>
      </div>
      ${gm ? `<div class="fqj-bar wrap">
        ${btn("edit", '<i class="fa-solid fa-pen"></i> 편집')}
        <select data-status>${Object.entries(L.STATUS).map(([k, v]) => `<option value="${k}" ${k === q.status ? "selected" : ""}>${v}</option>`).join("")}</select>
        ${btn("sub", "+ 하위 퀘스트")}
        ${q.status === "active" ? btn("override", q.readyOverride ? "완료 가능 해제" : "완료 가능으로 표시") : ""}
        ${q.splash ? btn("showSplash", "아트 보여주기") : ""}
      </div>
      ${q.pending.accept.length + q.pending.turnIn.length ? `<ul class="fqj-lines fqj-pending">${pend("accept", "수령 요청")}${pend("turnIn", "완료 보고")}</ul>` : ""}
      <section><h3>수령 캐릭터</h3>
        <div class="fqj-chips">${q.assigneeIds.map(a => `<span class="fqj-chip">${esc(name(a))} ${btn("unassign", "×", `data-aid="${a}"`)}</span>`).join("") || '<span class="fqj-sub">없음</span>'}</div>
        <select data-assign><option value="">+ 캐릭터에게 부여 (조건 무시)</option>${playerCharacters().filter(a => !q.assigneeIds.includes(a.id)).map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select>
      </section>` : ""}
      <section><h3>설명</h3><div class="fqj-rich">${await enrich(q.description)}</div></section>
      <section><h3>목표</h3><ul class="fqj-lines">${objectives || '<li class="fqj-sub">등록된 목표가 없습니다.</li>'}</ul></section>
      <section><h3>보상</h3><ul class="fqj-lines fqj-rewards">${rewards || '<li class="fqj-sub">표시할 보상이 없습니다.</li>'}</ul>
        ${actor && q.status === "completed" ? '<p class="fqj-sub">아이템 보상은 내 캐릭터 시트로 끌어다 놓아 받을 수도 있습니다.</p>' : ""}</section>
      ${bonus.length ? `<section class="fqj-bonus"><h3>부가 목표</h3>${bonus.join("")}</section>` : ""}
      ${subs.length ? `<section><h3>하위 퀘스트 / 분기</h3>${gm && q.options.branchMode === "one" ? '<p class="fqj-sub">선택 분기: 하나를 완료하면 나머지는 실패 처리됩니다.</p>' : ""}
        <ul class="fqj-lines">${subs.map(c => `<li><a class="fqj-grow" data-act="view" data-id="${c.id}">${esc(c.title)}</a><span class="fqj-tag">${L.STATUS[c.status]}</span></li>`).join("")}</ul></section>` : ""}
      <section><h3>플레이어 노트 ${btn("notes", '<i class="fa-solid fa-pen"></i>', 'data-field="playerNotes" title="편집"')}</h3><div class="fqj-rich">${await enrich(sanitize(q.playerNotes))}</div></section>
      ${gm ? `<section class="fqj-gm"><h3>GM 노트 ${btn("notes", '<i class="fa-solid fa-pen"></i>', 'data-field="gmNotes" title="편집"')}</h3><div class="fqj-rich">${await enrich(q.gmNotes)}</div></section>` : ""}
    </div>${footer ? `<footer class="fqj-bar">${footer}</footer>` : ""}`;
  }

  onChange(ev) {
    const t = ev.target;
    if (!game.user.isGM) return;
    if (t.matches("[data-status]")) S.GM.status(this.questId, t.value);
    else if (t.matches("[data-assign]") && t.value) S.GM.assign(this.questId, t.value);
    else if (t.matches("[data-grant]") && t.value) {
      const rid = t.dataset.grant, v = t.value;
      t.value = "";
      if (v === "*") S.GM.grantAll(this.questId, rid);
      else S.GM.grant(this.questId, rid, v);
    }
  }

  onDragStart(ev) {
    const li = ev.target.closest?.("li[data-rid]");
    const actor = activeCharacter();
    if (li && actor) ev.dataTransfer.setData("text/plain", JSON.stringify({ type: "FqjReward", questId: this.questId, rewardId: li.dataset.rid }));
  }

  patchObj(oid, fn) { return S.GM.patch(this.questId, q => { const o = q.objectives.find(o => o.id === oid); if (o) fn(o, q); }); }
  act_objDone({ oid }) {
    return this.patchObj(oid, (o, q) => {
      const done = L.objectiveState(o, q, factsFor(q.assigneeIds[0]), S.all()).done;
      o.done = !done; o.failed = false;
      if (o.type === "manual") o.current = o.done ? Number(o.count) || 1 : 0;
    });
  }
  act_objCount({ oid, d }) {
    return this.patchObj(oid, o => {
      o.current = Math.max(0, Math.min(Number(o.count), Number(o.current) + Number(d)));
      o.done = o.current >= o.count;
    });
  }
  act_objFail({ oid }) { return this.patchObj(oid, o => { o.failed = !o.failed; if (o.failed) o.done = false; }); }
  act_objHide({ oid }) { return this.patchObj(oid, o => { o.hidden = !o.hidden; }); }
  act_rewardHide({ rid }) { return S.GM.patch(this.questId, q => { const r = q.rewards.find(r => r.id === rid); r.hidden = !r.hidden; }); }
  act_resetClaim({ rid }) { return S.GM.resetClaim(this.questId, rid); }
  act_postText({ rid }) { return postRewardText(S.get(this.questId).rewards.find(r => r.id === rid)); }
  act_override() { return S.GM.patch(this.questId, q => { q.readyOverride = !q.readyOverride; }); }
  act_approve({ kind, aid }) { return kind === "accept" ? S.GM.assign(this.questId, aid) : S.GM.status(this.questId, "completed"); }
  act_reject({ kind, aid }) { return S.GM.reject(this.questId, kind, aid); }
  act_unassign({ aid }) { return S.GM.unassign(this.questId, aid); }
  act_edit() { QuestEditor.open(this.questId); }
  act_sub() { QuestEditor.open(null, { parentId: this.questId }); }
  act_view({ id }) { QuestDetail.open(id); }
  act_notes({ field }) { NotesEditor.open(this.questId, field); }
  act_claim({ rid }) { return S.request("claim", { questId: this.questId, rewardId: rid, actorId: activeCharacter()?.id }); }
  act_turnIn() { return S.request("turnIn", { questId: this.questId, actorId: activeCharacter()?.id }); }
  async act_abandon() {
    const actorId = activeCharacter()?.id;
    if (await confirm("퀘스트 포기", "이 퀘스트를 포기할까요?")) await S.request("abandon", { questId: this.questId, actorId });
  }
  async act_openDoc({ uuid }) { (await fromUuid(uuid))?.sheet.render(true); }
  async act_openGiver() { const u = S.get(this.questId).giver.uuid; if (u) (await fromUuid(u))?.sheet.render(true); }
  act_splash() { showSplash(S.get(this.questId)); }
  act_showSplash() {
    const q = S.get(this.questId);
    // 수령자가 없으면 모든 플레이어에게 공개
    const users = q.assigneeIds.length ? ownersOf(q.assigneeIds) : game.users.map(u => u.id);
    S.broadcast({ type: "splash", users, src: q.splash, title: q.title });
    ui.notifications.info("플레이어에게 스플래시 아트를 보여줬습니다.");
  }
}

export function showSplash(q) {
  const src = q.splash ?? q.src;
  if (!src) return;
  const Popout = foundry.applications.apps?.ImagePopout ?? globalThis.ImagePopout;
  new Popout({ src, window: { title: q.title } }).render(true);
}
