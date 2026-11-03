/**
 * crowd-sim.js
 * A pretend crowd of viewers, for trying the scene out with nobody watching.
 *
 * Shared by the control panel's "Tự động" button and by the overlay itself under
 * `?demo=1`. No DOM and no timers except `startCrowd`, so the event shapes can
 * be unit-tested in Node.
 *
 * These viewers are not real. Do not leave this on for a broadcast that tells
 * the audience each devotee is somebody watching.
 *
 * @module games/temple/crowd-sim
 */

export const GIFT_PRESETS = {
	lotus: { name: "Hoa hồng", coins: 3 },
	lamp: { name: "Đèn lưu ly", coins: 10 },
	fruit: { name: "Mâm ngũ quả", coins: 30 },
	grand: { name: "Kim Long", coins: 199 },
};

export const POOL = [
	"Minh Anh", "Tuấn Kiệt", "Bảo Ngọc", "Hoàng Long", "Thu Hà", "Đức Duy", "Phương Linh",
	"Gia Bảo", "Khánh Vy", "Trọng Nhân", "🌸 Hương 🌸", "Bé Na", "Mai Chi", "Quốc Việt",
	"Ngọc Trâm", "Thanh Tùng", "Lan Anh", "Hải Đăng", "Kim Ngân", "Văn Hậu",
];

export const AUTO_COMMENTS = [
	"hay quá", "chào cả nhà", "ủng hộ nhé", "thắp hương", "xin xăm", "cầu bình an cho cả nhà",
	"nam mô a di đà phật", "thỉnh chuông", "gõ mõ", "chúc mọi người bình an", "dâng hương",
];

/** @param {string} s */
export const slug = (s) =>
	s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/[^a-z0-9]+/g, "") || "khach";

/** @param {string} name */
export const viewerOf = (name) => ({
	uniqueId: `ctl_${slug(name)}`,
	nickname: name.trim() || "Khách",
	profilePictureUrl: "",
});

const pick = (a, rand) => a[Math.floor(rand() * a.length)];

/**
 * What the next pretend viewer does: mostly hearts and comments, now and then a
 * share or a gift.
 * @param {() => number} [rand] 0 ≤ n < 1
 * @returns {{kind: "chat"|"like"|"join"|"share"|"gift", viewer: ReturnType<typeof viewerOf>, data: Object}}
 */
export function nextAction(rand = Math.random) {
	const viewer = viewerOf(pick(POOL, rand));
	const r = rand();
	if (r < 0.4) return { kind: "like", viewer, data: { count: 1 + Math.floor(rand() * 10) } };
	if (r < 0.75) return { kind: "chat", viewer, data: { comment: pick(AUTO_COMMENTS, rand) } };
	if (r < 0.88) return { kind: "join", viewer, data: {} };
	if (r < 0.95) return { kind: "share", viewer, data: {} };
	return {
		kind: "gift",
		viewer,
		data: pick([GIFT_PRESETS.lotus, GIFT_PRESETS.lamp, GIFT_PRESETS.fruit], rand),
	};
}

/**
 * The contract-shaped event the engine takes (docs/contract.md).
 * @param {"chat"|"like"|"join"|"share"|"gift"} kind
 * @param {ReturnType<typeof viewerOf>} viewer
 * @param {Object} data
 * @param {number} [now]
 */
export function toEvent(kind, viewer, data, now = Date.now()) {
	const base = { user: viewer, timestamp: now };
	switch (kind) {
		case "chat":
			return { ...base, type: "chat", comment: data.comment };
		case "like":
			return { ...base, type: "like", likeCount: data.count, totalLikeCount: 1000 };
		case "share":
			return { ...base, type: "share" };
		case "join":
			return { ...base, type: "join" };
		case "gift":
			return {
				...base,
				type: "gift",
				giftId: 1,
				giftName: data.name,
				count: 1,
				unitCoins: data.coins,
				coins: data.coins,
				tier: data.coins >= 100 ? "large" : data.coins >= 10 ? "medium" : "small",
			};
		default:
			return null;
	}
}

/**
 * Start feeding pretend events, one at once and then one every `everyMs`.
 * @param {(event: Object) => void} fire
 * @param {number} [everyMs]
 * @returns {() => void} stop
 */
export function startCrowd(fire, everyMs = 1300) {
	const tick = () => {
		const { kind, viewer, data } = nextAction();
		fire(toEvent(kind, viewer, data));
	};
	tick();
	const id = setInterval(tick, everyMs);
	return () => clearInterval(id);
}
