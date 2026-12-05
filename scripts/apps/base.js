import { MOD } from "../util.js";
const { ApplicationV2 } = foundry.applications.api;

/** 문자열 HTML 기반 ApplicationV2. data-act 클릭을 act_이름 메서드로 연결 */
export class FqjApp extends ApplicationV2 {
  static DEFAULT_OPTIONS = { classes: ["fqj", "themed", "theme-dark"], window: { resizable: true } };
  /** 외부 데이터가 바뀌면 다시 그릴지 여부 */
  static live = true;

  async _renderHTML() {
    const html = await this.html();
    const root = document.createElement("div");
    root.className = "fqj-root";
    root.innerHTML = html;
    return root;
  }
  _replaceHTML(result, content) {
    const scroll = content.querySelector(".fqj-scroll")?.scrollTop ?? 0;
    content.replaceChildren(result);
    const s = content.querySelector(".fqj-scroll");
    if (s) s.scrollTop = scroll;
  }
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this.element.addEventListener("click", ev => {
      const el = ev.target.closest("[data-act]");
      if (!el || !this.element.contains(el) || el.disabled) return;
      const fn = this[`act_${el.dataset.act}`];
      if (!fn) return;
      ev.preventDefault();
      ev.stopPropagation();
      Promise.resolve(fn.call(this, el.dataset, el, ev)).catch(e => { console.error(`${MOD} |`, e); ui.notifications.error(e.message); });
    });
    this.element.addEventListener("change", ev => this.onChange?.(ev));
    this.element.addEventListener("input", ev => this.onInput?.(ev));
    this.element.addEventListener("dragstart", ev => this.onDragStart?.(ev));
    this.element.addEventListener("dragover", ev => { if (ev.target.closest("[data-drop]")) ev.preventDefault(); });
    this.element.addEventListener("drop", ev => {
      const zone = ev.target.closest("[data-drop]");
      if (!zone || !this.onDrop) return;
      ev.preventDefault();
      ev.stopPropagation();
      Promise.resolve(this.onDrop(zone, ev)).catch(e => ui.notifications.error(e.message));
    });
  }
}

export function openApps() {
  return [...foundry.applications.instances.values()].filter(a => a instanceof FqjApp);
}
