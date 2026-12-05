import * as L from "../logic.js";
import * as S from "../store.js";
import { esc, enrich } from "../util.js";
import { activeCharacter, markerCharacter, factsFor } from "../actors.js";
import { FqjApp } from "./base.js";
import { QuestDetail } from "./detail.js";
import { rewardIcon } from "./common.js";

export class GiverWindow extends FqjApp {
  static DEFAULT_OPTIONS = { position: { width: 820, height: 660 }, window: { icon: "fa-solid fa-circle-exclamation" } };

  constructor(giverUuid) {
    super({ id: `fqj-giver-${giverUuid.replaceAll(".", "-")}` });
    this.giverUuid = giverUuid;
  }
  static open(giverUuid) {
    const id = `fqj-giver-${giverUuid.replaceAll(".", "-")}`;
    (foundry.applications.instances.get(id) ?? new this(giverUuid)).render({ force: true });
  }
  get title() { return Object.values(S.all()).find(q => q.giver.uuid === this.giverUuid)?.giver.name ?? "퀘스트 제공자"; }
  actor() { return markerCharacter() ?? activeCharacter(); }

  /** 좌측에 보여줄 제공자 초상화 (액터는 현재 초상화를 사용) */
  async portrait() {
    let doc = null;
    try { doc = await fromUuid(this.giverUuid); } catch { doc = null; }
    const saved = Object.values(S.all()).find(q => q.giver.uuid === this.giverUuid)?.giver ?? {};
    return { img: doc?.img || saved.img || "icons/svg/mystery-man.svg", name: saved.name || doc?.name || "퀘스트 제공자" };
  }

  async html() {
    const actor = this.actor(), facts = actor ? factsFor(actor) : null;
    if (!facts) return '<p class="fqj-empty">캐릭터 토큰을 선택한 뒤 확인하세요.</p>';
    const giver = await this.portrait();
    const quests = S.all();
    const cards = [];
    for (const q of Object.values(quests).filter(q => q.giver.uuid === this.giverUuid)) {
      const held = L.visibleQuests({ x: q }, actor.id, false).length > 0;
      const available = L.canAccept(q, facts, quests).ok;
      const ready = L.isReady(q, facts, quests);
      // 수령 조건을 갖추지 못한 퀘스트와 이미 끝난 퀘스트는 노출하지 않음
      if (!available && !(held && q.status === "active")) continue;
      let action;
      if (available) action = q.pending.accept.includes(actor.id) ? "<span>수령 승인 대기 중</span>"
        : '<button type="button" data-act="accept" data-id="' + q.id + '"><strong>!</strong> 퀘스트 수령</button>';
      else if (q.pending.turnIn.includes(actor.id)) action = "<span>완료 승인 대기 중</span>";
      else if (ready && q.options.turnIn !== "gm") action = `<button type="button" data-act="turnIn" data-id="${q.id}">✓ 완료 보고</button>`;
      else action = `<span>${ready ? "✓ 완료 가능 (GM이 완료 처리)" : "진행 중"}</span>`;
      const objectives = L.mainObjectives(q).filter(o => !o.hidden && o.text).map(o => `<li>${esc(o.text)}</li>`).join("");
      const rewards = L.mainRewards(q).filter(r => !r.hidden).map(r => {
        const amount = r.type === "item" && r.quantity > 1 ? ` ×${r.quantity}`
          : r.type === "currency" ? ` — ${L.isSplit(r) ? "총 " : ""}${L.coinText(r.coins)}`
          : r.type === "custom" && r.xp > 0 ? ` — ${L.isSplit(r) ? "총 " : ""}${Number(r.xp)} XP` : "";
        return `<li><img src="${esc(rewardIcon(r))}" alt=""><span>${esc(r.name + amount)}</span></li>`;
      }).join("");
      cards.push(`<article class="fqj-card">
        ${q.splash ? `<div class="fqj-splash"><img src="${esc(q.splash)}" alt=""></div>` : ""}
        <h2>${esc(q.title)}</h2>
        <div class="fqj-rich">${await enrich(q.description)}</div>
        ${objectives ? `<h3>목표</h3><ul>${objectives}</ul>` : ""}
        ${rewards ? `<h3>보상</h3><ul class="fqj-lines">${rewards}</ul>` : ""}
        <div class="fqj-bar">${held ? `<button type="button" data-act="view" data-id="${q.id}">상세 보기</button>` : ""}<span class="fqj-grow"></span>${action}</div>
      </article>`);
    }
    return `<div class="fqj-giver">
      <aside class="fqj-portrait"><figure><img src="${esc(giver.img)}" alt="${esc(giver.name)}"></figure><div class="fqj-portrait-name">${esc(giver.name)}</div></aside>
      <div class="fqj-giver-main"><header class="fqj-bar"><span>현재 캐릭터: <strong>${esc(actor.name)}</strong></span></header>
        <div class="fqj-scroll">${cards.join("") || '<p class="fqj-empty">지금 이 캐릭터에게 해당하는 퀘스트가 없습니다.</p>'}</div></div></div>`;
  }
  act_accept({ id }) { return S.request("accept", { questId: id, actorId: this.actor()?.id }); }
  act_turnIn({ id }) { return S.request("turnIn", { questId: id, actorId: this.actor()?.id }); }
  act_view({ id }) { QuestDetail.open(id); }
}
