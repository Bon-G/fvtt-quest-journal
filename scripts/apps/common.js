export const REWARD_KINDS = { item: "아이템", actor: "액터", custom: "맞춤", currency: "금화", effect: "효과" };
const FALLBACK = { currency: "icons/svg/coins.svg", effect: "icons/svg/aura.svg" };
export const rewardIcon = r => r.img || FALLBACK[r.type] || "icons/svg/chest.svg";
export const isEffectItem = doc => doc.documentName === "Item" && ["effect", "condition", "affliction"].includes(doc.type);
