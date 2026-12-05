export const MOD = "fvtt-quest-journal";

export const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const clone = v => foundry.utils.deepClone(v);
export const setting = k => game.settings.get(MOD, k);

/** 플레이어가 작성한 HTML에서 실행 가능한 요소 제거 */
export function sanitize(html) {
  const doc = new DOMParser().parseFromString(`<body>${html ?? ""}</body>`, "text/html");
  doc.querySelectorAll("script,style,iframe,object,embed,link,meta,base,form,input,button,textarea,select,svg,math,template").forEach(e => e.remove());
  for (const el of doc.body.querySelectorAll("*")) {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      const v = a.value.replace(/[\u0000- ]/g, "").toLowerCase();
      const badUrl = ["href", "src", "xlink:href", "action", "formaction", "srcdoc"].includes(n)
        && (v.startsWith("javascript:") || v.startsWith("vbscript:") || v.startsWith("data:text"));
      // data-action 등은 시스템의 클릭 처리기를 실행시킬 수 있으므로, 문서 링크용 속성만 허용
      const badData = n.startsWith("data-") && !["data-uuid", "data-link", "data-id", "data-type", "data-pack", "data-tooltip"].includes(n);
      if (n.startsWith("on") || n === "srcdoc" || badUrl || badData) el.removeAttribute(a.name);
    }
  }
  return doc.body.innerHTML;
}

export async function enrich(html) {
  const TE = foundry.applications.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
  try { return await TE.enrichHTML(html ?? "", { secrets: game.user.isGM }); }
  catch (e) { console.warn(`${MOD} | enrich 실패`, e); return sanitize(html); }
}

export function dragData(event) {
  try { return JSON.parse(event.dataTransfer.getData("text/plain")); } catch { return null; }
}

export async function confirm(title, content) {
  return foundry.applications.api.DialogV2.confirm({ classes: ["fqj-dialog", "themed", "theme-dark"], window: { title }, content: `<p>${esc(content)}</p>`, rejectClose: false });
}

export function pickFile(current, callback, type = "image") {
  const FP = foundry.applications.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
  new FP({ type, current: current || "", callback }).render(true);
}
