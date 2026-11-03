/**
 * control.js
 * A test bench for the temple overlay: the real overlay in an iframe, and
 * buttons that feed it events. Not part of the broadcast; never put it in OBS.
 *
 * Two ways to deliver an event:
 *
 *   direct   straight into the page's engine (`__temple.fire`). Instant, and it
 *            clears the per-viewer cooldown so a button can be pressed twice.
 *            Skips the socket, the filter and the normalizer.
 *   server   POST /api/mock/fire with a raw v2-shaped payload, so the event goes
 *            through the normalizer and the comment filter like a real one.
 *            Needs `npm run dev:mock`. The cooldown applies.
 *
 * @module games/temple/control
 */

import { detectIntent } from "./rituals.js";

const $ = (id) => document.getElementById(id);
const frame = $("stage");

const GIFT_PRESETS = {
	lotus: { name: "Hoa hồng", coins: 3 },
	lamp: { name: "Đèn lưu ly", coins: 10 },
	fruit: { name: "Mâm ngũ quả", coins: 30 },
	grand: { name: "Kim Long", coins: 199 },
};

const POOL = [
	"Minh Anh", "Tuấn Kiệt", "Bảo Ngọc", "Hoàng Long", "Thu Hà", "Đức Duy", "Phương Linh",
	"Gia Bảo", "Khánh Vy", "Trọng Nhân", "🌸 Hương 🌸", "Bé Na", "Mai Chi", "Quốc Việt",
	"Ngọc Trâm", "Thanh Tùng", "Lan Anh", "Hải Đăng", "Kim Ngân", "Văn Hậu",
];

const AUTO_COMMENTS = [
	"hay quá", "chào cả nhà", "ủng hộ nhé", "thắp hương", "xin xăm", "cầu bình an cho cả nhà",
	"nam mô a di đà phật", "thỉnh chuông", "gõ mõ", "chúc mọi người bình an", "dâng hương",
];

/** @param {string} s */
const slug = (s) =>
	s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/[^a-z0-9]+/g, "") || "khach";

/** A stable numeric id for the raw payload, from the name. */
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1_000_000, 7);

/** @param {string} name */
const viewerOf = (name) => ({ uniqueId: `ctl_${slug(name)}`, nickname: name.trim() || "Khách", profilePictureUrl: "" });

/** The same viewer as upstream would send them. */
const rawUser = (v) => ({
	id: String(900000 + hash(v.uniqueId)),
	uniqueId: v.uniqueId,
	nickname: v.nickname,
	avatarThumb: { urlList: [] },
});

// ==========================================
// STATE
// ==========================================

const opt = {
	audio: false,
	stage: true,
	vol: 0.6,
	mode: "direct",
	room: "demo",
	hall: "orderly",
	hud: true,
	hints: true,
};

/** Remember the room between visits. Private windows may refuse storage. */
const ROOM_KEY = "temple.control.room";
try {
	opt.room = localStorage.getItem(ROOM_KEY) || opt.room;
} catch {
	/* fine: the default stands */
}
$("room").value = opt.room;

function frameUrl() {
	// `hints=0` keeps the preview clean unless the box is ticked (default).
	const p = new URLSearchParams({ debug: "1" });
	if (opt.mode === "server") p.set("id", opt.room.trim().toLowerCase() || "demo");
	if (opt.audio) {
		p.set("audio", "1");
		p.set("vol", String(opt.vol));
	}
	if (!opt.stage) p.set("bg", "none");
	if (opt.hall === "crowd") p.set("hall", "crowd");
	if (!opt.hud) p.set("hud", "0");
	if (!opt.hints) p.set("hints", "0");
	return `index.html?${p}`;
}

function reload() {
	frame.src = frameUrl();
}

/** The overlay's debug handle, once its module has run. */
const scene = () => frame.contentWindow?.__temple ?? null;

// ==========================================
// LOG
// ==========================================

function log(text, isError = false) {
	const li = document.createElement("li");
	if (isError) li.className = "err";
	const t = document.createElement("time");
	t.textContent = new Date().toLocaleTimeString("vi-VN");
	li.append(t, text);
	const ul = $("log");
	ul.prepend(li);
	while (ul.children.length > 30) ul.lastChild.remove();
}

// ==========================================
// SENDING
// ==========================================

/**
 * @param {"chat"|"like"|"gift"|"share"|"join"} kind
 * @param {ReturnType<typeof viewerOf>} v
 * @param {Object} [data]
 */
async function send(kind, v, data = {}) {
	if (opt.mode === "direct") return sendDirect(kind, v, data);
	return sendServer(kind, v, data);
}

function sendDirect(kind, v, data) {
	const t = scene();
	if (!t) {
		log("Overlay chưa sẵn sàng, đợi một chút rồi bấm lại.", true);
		return false;
	}

	// Let the same button be pressed twice: drop this viewer's cooldown.
	const ent = t.engine.active.get(v.uniqueId);
	if (ent) {
		ent.nextRitualAt = 0;
		ent.nextFortuneAt = 0;
	}

	const base = { user: v, timestamp: Date.now() };
	switch (kind) {
		case "chat":
			return t.fire({ ...base, type: "chat", comment: data.comment });
		case "like":
			return t.fire({ ...base, type: "like", likeCount: data.count, totalLikeCount: 1000 });
		case "share":
			return t.fire({ ...base, type: "share" });
		case "join":
			return t.fire({ ...base, type: "join" });
		case "gift":
			return t.fire({
				...base,
				type: "gift",
				giftId: 1,
				giftName: data.name,
				count: 1,
				unitCoins: data.coins,
				coins: data.coins,
				tier: data.coins >= 100 ? "large" : data.coins >= 10 ? "medium" : "small",
			});
	}
}

/** Raw upstream shapes (connector v2), so the normalizer and filter do their work. */
async function sendServer(kind, v, data) {
	const user = rawUser(v);
	const map = {
		chat: ["chat", { user, content: data.comment }],
		like: ["like", { user, count: data.count, total: 1000 }],
		share: ["share", { user }],
		join: ["member", { user }],
		gift: [
			"gift",
			{
				user,
				giftId: 1,
				repeatCount: 1,
				repeatEnd: 1,
				gift: { name: data.name, type: 0, diamondCount: data.coins },
			},
		],
	};
	const [event, payload] = map[kind];
	try {
		const res = await fetch("/api/mock/fire", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ room: opt.room.trim().toLowerCase() || "demo", event, data: payload }),
		});
		if (res.ok) return true;
		const body = await res.json().catch(() => ({}));
		log(`Server từ chối (${res.status}): ${body.error ?? "không rõ"}`, true);
	} catch (e) {
		log(`Không gọi được server: ${e.message}`, true);
	}
	return false;
}

// ==========================================
// BUTTONS
// ==========================================

const who = () => viewerOf($("name").value);
const wish = () => $("wish").value.trim() || "Cầu bình an";

const ACTIONS = {
	incense: () => ["thắp hương", send("chat", who(), { comment: `thắp hương, ${wish()}` })],
	prayer: () => {
		const w = wish();
		// A prayer must contain a prayer word, or it is only a plain comment.
		const comment = detectIntent(w).kind === "prayer" ? w : `cầu ${w}`;
		return ["thả sớ cầu nguyện", send("chat", who(), { comment })];
	},
	strike: () => ["gõ mõ 5 nhịp", send("like", who(), { count: 5 })],
	bell: () => ["thỉnh chuông", send("chat", who(), { comment: "thỉnh chuông" })],
	fortune: () => ["xin xăm", send("chat", who(), { comment: "xin xăm" })],
	share: () => ["chia sẻ", send("share", who())],
	join: () => ["vào phòng", send("join", who())],
	plain: () => ["bình luận thường", send("chat", who(), { comment: "hay quá" })],
	lotus: () => giftAction("lotus"),
	lamp: () => giftAction("lamp"),
	fruit: () => giftAction("fruit"),
	grand: () => giftAction("grand"),
	reset: () => {
		reload();
		return ["làm lại cảnh", null];
	},
};

function giftAction(key) {
	const g = GIFT_PRESETS[key];
	return [`${g.name} (${g.coins} xu)`, send("gift", who(), g)];
}

document.querySelectorAll("[data-act]").forEach((btn) => {
	btn.addEventListener("click", async () => {
		// A click is the gesture the browser wants before it lets the page make sound.
		scene()?.audio?.unlock();
		const act = ACTIONS[btn.dataset.act];
		if (!act) return;
		const [label, pending] = act();
		const ok = pending ? await pending : true;
		if (ok !== false) log(`${who().nickname}: ${label}`);
	});
});

$("freeForm").addEventListener("submit", async (e) => {
	e.preventDefault();
	const text = $("free").value.trim();
	if (!text) return;
	scene()?.audio?.unlock();
	const kind = detectIntent(text).kind;
	const ok = await send("chat", who(), { comment: text });
	if (ok !== false) log(`${who().nickname}: “${text}” → ${kind}`);
	$("free").value = "";
});

// ==========================================
// OPTIONS
// ==========================================

$("optAudio").addEventListener("change", (e) => {
	opt.audio = e.target.checked;
	reload();
	log(opt.audio ? "Bật âm thanh (nhớ bấm một nút để trình duyệt cho phép phát)" : "Tắt âm thanh");
});

$("optStage").addEventListener("change", (e) => {
	opt.stage = e.target.checked;
	reload();
});

$("optVol").addEventListener("input", (e) => {
	opt.vol = Number(e.target.value) / 100;
	$("volLabel").textContent = `${e.target.value}%`;
	scene()?.audio?.setVolume(opt.vol);
});

// Live: no reload, so the scene keeps whoever is already seated.
document.querySelectorAll('input[name="hall"]').forEach((r) =>
	r.addEventListener("change", (e) => {
		opt.hall = e.target.value;
		scene()?.setHall(opt.hall);
		log(opt.hall === "crowd" ? "Chế độ chen chúc" : "Chế độ ngay hàng");
	}),
);

document.querySelectorAll('input[name="mode"]').forEach((r) =>
	r.addEventListener("change", (e) => {
		opt.mode = e.target.value;
		reload();
		log(opt.mode === "direct" ? "Gửi trực tiếp vào cảnh" : `Gửi qua server, phòng "${opt.room}"`);
	}),
);

$("room").addEventListener("change", (e) => {
	opt.room = e.target.value;
	try {
		localStorage.setItem(ROOM_KEY, opt.room);
	} catch {
		/* not worth telling anyone */
	}
	if (opt.mode === "server") reload();
	loadSaved();
});

$("optHud").addEventListener("change", (e) => {
	opt.hud = e.target.checked;
	scene()?.renderer.setHud(opt.hud);
});

$("optHints").addEventListener("change", (e) => {
	opt.hints = e.target.checked;
	reload();
});

// ==========================================
// SAVE TO THE REAL OVERLAY
// ==========================================

const roomName = () => opt.room.trim().toLowerCase().replace(/^@/, "");

function status(text, kind = "") {
	const el = $("saveStatus");
	el.textContent = text;
	el.className = `status ${kind}`;
}

/** What the panel's controls say right now, in the shape the server stores. */
function currentSettings() {
	return {
		hall: opt.hall,
		bg: opt.stage ? "stage" : "none",
		audio: opt.audio,
		vol: opt.vol,
		hud: opt.hud,
		hints: opt.hints,
	};
}

const describe = (s) =>
	Object.keys(s).length === 0
		? "chưa lưu gì (overlay dùng tham số trên link)"
		: `${s.hall === "crowd" ? "chen chúc" : "ngay hàng"}, ${s.bg === "none" ? "nền trong suốt" : "có chính điện"}, ${s.audio ? `có tiếng ${Math.round((s.vol ?? 0.6) * 100)}%` : "không tiếng"}`;

async function putSettings(settings) {
	const room = roomName();
	if (!room) return status("Nhập tên phòng (username TikTok) trước.", "err");
	try {
		const res = await fetch("/api/overlay-settings", {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ room, settings }),
		});
		const body = await res.json().catch(() => ({}));
		if (!res.ok) {
			status(`Server từ chối (${res.status}): ${body.error ?? "không rõ"}`, "err");
			return log(`Không lưu được: ${body.error ?? res.status}`, true);
		}
		const note = body.rejected?.length ? ` (bỏ qua: ${body.rejected.join(", ")})` : "";
		status(`Đã lưu cho "${room}": ${describe(body.settings)}${note}`, "ok");
		log(`Lưu và áp dụng cho "${room}": ${describe(body.settings)}`);
	} catch (e) {
		status(`Không gọi được server: ${e.message}`, "err");
		log(`Không gọi được server: ${e.message}`, true);
	}
}

$("save").addEventListener("click", () => putSettings(currentSettings()));
$("clear").addEventListener("click", () => putSettings({}));

/** Show what the room already has saved, and load it into the controls. */
async function loadSaved() {
	const room = roomName();
	if (!room) return;
	try {
		const res = await fetch(`/api/overlay-settings?room=${encodeURIComponent(room)}`);
		if (!res.ok) return;
		const { settings: s } = await res.json();
		status(`Phòng "${room}": ${describe(s)}`);
		if (Object.keys(s).length === 0) return;

		if (s.hall) {
			opt.hall = s.hall;
			document.querySelector(`input[name="hall"][value="${s.hall}"]`).checked = true;
		}
		if (s.bg) $("optStage").checked = opt.stage = s.bg !== "none";
		if (typeof s.audio === "boolean") $("optAudio").checked = opt.audio = s.audio;
		if (typeof s.vol === "number") {
			opt.vol = s.vol;
			$("optVol").value = String(Math.round(s.vol * 100));
			$("volLabel").textContent = `${Math.round(s.vol * 100)}%`;
		}
		if (typeof s.hud === "boolean") $("optHud").checked = opt.hud = s.hud;
		if (typeof s.hints === "boolean") $("optHints").checked = opt.hints = s.hints;
		reload();
	} catch {
		/* the server may be down; the panel still works for the preview */
	}
}

// ==========================================
// AUTO CROWD
// ==========================================

let timer = null;

const pick = (a) => a[Math.floor(Math.random() * a.length)];

function crowdTick() {
	const v = viewerOf(pick(POOL));
	const r = Math.random();
	if (r < 0.4) send("like", v, { count: 1 + Math.floor(Math.random() * 10) });
	else if (r < 0.75) send("chat", v, { comment: pick(AUTO_COMMENTS) });
	else if (r < 0.88) send("join", v);
	else if (r < 0.95) send("share", v);
	else {
		const g = pick([GIFT_PRESETS.lotus, GIFT_PRESETS.lamp, GIFT_PRESETS.fruit]);
		send("gift", v, g);
	}
}

$("auto").addEventListener("click", (e) => {
	scene()?.audio?.unlock();
	if (timer) {
		clearInterval(timer);
		timer = null;
	} else {
		crowdTick();
		timer = setInterval(crowdTick, 1300);
	}
	e.target.textContent = timer ? "Tự động: BẬT" : "Tự động: TẮT";
	e.target.classList.toggle("on", !!timer);
	log(timer ? "Bật giả lập người xem" : "Tắt giả lập người xem");
});

reload();
loadSaved();
