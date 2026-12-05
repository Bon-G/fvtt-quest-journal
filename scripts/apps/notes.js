import * as S from "../store.js";
import { esc } from "../util.js";
import { activeCharacter } from "../actors.js";
import { FqjApp } from "./base.js";

export function mountEditor(host, name, value) {
  const Element = foundry.applications.elements.HTMLProseMirrorElement;
  const el = Element.create({ name, value: value ?? "", toggled: false, compact: false });
  host.replaceChildren(el);
  return el;
}

export class NotesEditor extends FqjApp {
  static DEFAULT_OPTIONS = { position: { width: 560, height: 480 } };
  static live = false;
  constructor(questId, field) {
    super({ id: `fqj-notes-${questId}-${field}` });
    this.questId = questId;
    this.field = field;
    this.actorId = activeCharacter()?.id;
  }
  static open(questId, field) {
    const existing = foundry.applications.instances.get(`fqj-notes-${questId}-${field}`);
    if (existing) return existing.bringToFront();
    new this(questId, field).render({ force: true });
  }
  get title() { return this.field === "gmNotes" ? "GM 노트" : "플레이어 노트"; }
  async html() {
    return `<div class="fqj-editor-host fqj-grow"></div>
      <footer class="fqj-bar"><span class="fqj-grow"></span><button type="button" data-act="save">저장</button></footer>`;
  }
  _onRender() {
    this.editor = mountEditor(this.element.querySelector(".fqj-editor-host"), this.field, S.get(this.questId)?.[this.field]);
  }
  async act_save() {
    const html = String(this.editor.value ?? "");
    if (game.user.isGM) await S.GM.patch(this.questId, q => { q[this.field] = html; });
    else {
      if (!game.users.activeGM) return ui.notifications.warn("GM이 접속해 있어야 저장할 수 있습니다. 창을 닫지 마세요.");
      await S.request("notes", { questId: this.questId, actorId: this.actorId, html });
    }
    await this.close();
  }
}
