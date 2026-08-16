/**
 * MockSource.js
 * A drop-in stand-in for `TikTokLiveConnection`, used to develop and stress the
 * overlay without a live stream.
 *
 * DESIGN NOTE — why this emits *raw* payloads, not normalized ones:
 * MockSource deliberately mimics the shape tiktok-live-connector v2 hands us,
 * so events still flow through `tiktokEventNormalizer` and the real Socket.io
 * emit path. A mock that emitted already-clean events would leave the
 * normalizer, the (upcoming) streak collapser, and the comment filter untested
 * — which is exactly where the bugs live.
 *
 * It exposes the same surface TikTokService uses (`on`, `connect`,
 * `disconnect`), so the service wires handlers identically for real and fake
 * connections. No second code path.
 *
 * @module sources/MockSource
 */

import { EventEmitter } from "node:events";
import fs from "node:fs";
import readline from "node:readline";
import { ControlEvent, WebcastEvent } from "tiktok-live-connector";

/** Vietnamese display names, including the awkward cases: emoji, spaces, long. */
const NAMES = [
	"Minh Anh",
	"Tuấn Kiệt",
	"Bảo Ngọc",
	"Hoàng Long",
	"Thu Hà",
	"Đức Duy",
	"Phương Linh",
	"Gia Bảo",
	"Khánh Vy",
	"Trọng Nhân",
	"🌸 Hương 🌸",
	"ミ★ Bé Na ★彡",
	"nguyenvanaaaaaaaaaaaaaaaaaa",
];

/**
 * Gift presets drawn from docs/GIFT_CATALOG.md.
 * `giftType: 1` means streakable — TikTok fires repeated events for these while
 * the sender holds the button.
 */
const GIFTS = [
	{ id: 5655, name: "Rose", coins: 1, giftType: 1 },
	{ id: 5487, name: "Finger Heart", coins: 5, giftType: 1 },
	{ id: 6247, name: "Perfume", coins: 20, giftType: 1 },
	{ id: 5269, name: "Rose Hand", coins: 199, giftType: 0 },
	{ id: 6246, name: "Galaxy", coins: 1000, giftType: 0 },
	{ id: 5828, name: "Sports Car", coins: 7000, giftType: 0 },
];

/** Comments a Vietnamese live stream actually produces. */
const COMMENTS = [
	"hay quá",
	"chào cả nhà",
	"đẹp trai ghê",
	"1",
	"hihi",
	"ad ơi mở bài kia đi",
	"😍😍😍",
	"ủng hộ nhé",
	"ai ở Hà Nội điểm danh",
	"CHO XIN 1 TYM",
	"stream lúc mấy giờ v ad",
];

/** Comments the Step 9 filter is expected to reject. Harmless stand-ins. */
const SPAMMY_COMMENTS = [
	"lh zalo 0912345678 nhé",
	"vào web abc.xyz nhận quà",
	"contact me at spam@example.com",
	"telegram t . me / abcxyz",
];

const randInt = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[randInt(arr.length)];

export class MockSource extends EventEmitter {
	/**
	 * @param {Object}  [opts]
	 * @param {string}  [opts.username="mock"]     Room this source feeds.
	 * @param {"random"|"stress"|"streak"|"replay"} [opts.mode="random"]
	 * @param {number}  [opts.rate=5]              Events per second in `random` mode.
	 * @param {number}  [opts.stressRate=50]       Events per second in `stress` mode.
	 * @param {string}  [opts.file]                JSONL dump to replay in `replay` mode.
	 * @param {number}  [opts.spamRatio=0.05]      Share of comments drawn from SPAMMY_COMMENTS.
	 */
	constructor({
		username = "mock",
		mode = "random",
		rate = 5,
		stressRate = 50,
		file = null,
		spamRatio = 0.05,
		pool = null,
	} = {}) {
		super();
		this.username = username;
		this.mode = mode;
		this.rate = rate;
		this.stressRate = stressRate;
		this.file = file;
		this.spamRatio = spamRatio;

		/**
		 * How many distinct viewers exist.
		 *
		 * Stress mode needs a pool far larger than any scene's entity cap, or
		 * the cap and its eviction path never run — the test looks clean
		 * because it never got hard enough. 60 distinct viewers cannot fill a
		 * 150-fish pond however many events they send.
		 */
		this.pool = pool ?? (mode === "stress" ? 400 : 60);

		this.timer = null;
		this.pending = new Set(); // outstanding setTimeout ids, cleared on disconnect
		this.stopped = false;

		/** Mirrors TikTokLiveConnection.roomId */
		this.roomId = `mock-room-${username}`;
	}

	/**
	 * Start emitting. Mirrors `TikTokLiveConnection.connect()`.
	 * @returns {Promise<{roomId: string, isConnected: boolean}>}
	 */
	async connect() {
		this.stopped = false;

		// Defer so the caller can finish registering handlers before events land.
		setImmediate(() => {
			if (this.stopped) return;
			this.emit(ControlEvent.CONNECTED, { roomId: this.roomId });
			this._run();
		});

		return { roomId: this.roomId, isConnected: true };
	}

	/** Stop emitting and clear every timer. Mirrors `TikTokLiveConnection.disconnect()`. */
	async disconnect() {
		this.stopped = true;
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		for (const id of this.pending) clearTimeout(id);
		this.pending.clear();
		this.emit(ControlEvent.DISCONNECTED);
	}

	/**
	 * Fire one hand-built event, for testing a specific effect on demand.
	 * @param {string} eventName - A `WebcastEvent` value, e.g. "gift".
	 * @param {Object} payload   - Raw-shaped payload.
	 */
	fire(eventName, payload) {
		if (this.stopped) return false;
		this.emit(eventName, payload);
		return true;
	}

	// ==========================================
	// INTERNALS
	// ==========================================

	_run() {
		switch (this.mode) {
			case "replay":
				this._replay();
				return;
			case "streak":
				// One streak every 4s, nothing else — isolates the Step 8 bug.
				this.timer = setInterval(() => this._streakBurst(), 4000);
				this._streakBurst();
				return;
			case "stress": {
				// Emitted in batches on a 100ms timer rather than one event per
				// 20ms tick: Windows timer granularity is ~15.6ms, so a sub-16ms
				// interval silently delivers only ~2/3 of the requested rate and
				// you end up benchmarking against a load you never applied.
				const perTick = Math.max(1, Math.round(this.stressRate / 10));
				this.timer = setInterval(() => {
					for (let i = 0; i < perTick; i++) this._randomEvent();
				}, 100);
				return;
			}
			default:
				this.timer = setInterval(() => this._randomEvent(), 1000 / this.rate);
		}
	}

	/**
	 * Build a raw-shaped user.
	 * `pool` bounds how many distinct viewers exist — a small pool exercises the
	 * "same person keeps talking" path, a large one exercises spawn/evict churn.
	 */
	_user(pool = this.pool) {
		const n = randInt(pool);
		const i = n % NAMES.length;
		return {
			id: String(100000 + n),
			uniqueId: `mock_user_${n}`,
			nickname: NAMES[i],
			avatarThumb: {
				urlList: [
					`https://i.pravatar.cc/300?u=${n}`,
					`https://i.pravatar.cc/100?u=${n}`,
				],
			},
		};
	}

	/**
	 * Pick one event per tick.
	 *
	 * Rough shape of a busy Vietnamese stream: likes dominate, chat is steady,
	 * people come and go constantly, gifts are rare and shares rarer.
	 *
	 *   like 55% · chat 35% · join 8% · gift 1.5% · share 0.5%
	 *
	 * The gift slice stays small because one streakable gift is a 5–20 message
	 * burst upstream even though the normalizer collapses it to one event.
	 *
	 * These are still a guess. Recalibrate from a real recording — that is what
	 * `scripts/extract-comments.mjs` and the dumps are for.
	 */
	_randomEvent() {
		if (this.stopped) return;
		const r = Math.random();

		if (r < 0.55) {
			this.emit(WebcastEvent.LIKE, {
				user: this._user(),
				likeCount: 1 + randInt(15),
				totalLikeCount: 1000 + randInt(50000),
			});
		} else if (r < 0.9) {
			const spammy = Math.random() < this.spamRatio;
			this.emit(WebcastEvent.CHAT, {
				user: this._user(),
				comment: spammy ? pick(SPAMMY_COMMENTS) : pick(COMMENTS),
			});
		} else if (r < 0.98) {
			// Room entries repeat for the same viewer within a session, which is
			// exactly what consumers have to be idempotent against.
			this.emit(WebcastEvent.MEMBER, { user: this._user() });
		} else if (r < 0.995) {
			this._gift();
		} else {
			this.emit(WebcastEvent.SHARE, { user: this._user() });
		}
	}

	_gift() {
		const g = pick(GIFTS);
		const user = this._user();

		// Streakable gifts always arrive as a burst, never as a lone event —
		// that is the behaviour the collapser has to survive.
		if (g.giftType === 1) {
			this._streakBurst(user, g);
			return;
		}

		this.emit(WebcastEvent.GIFT, this._giftPayload(user, g, 1, true));
	}

	/**
	 * Emit one full streak: N ticks, only the last carrying `repeatEnd: true`.
	 * Correct handling produces exactly ONE effect with the final repeatCount.
	 *
	 * @param {Object} [user] - Reuse a viewer, or invent one.
	 * @param {Object} [gift] - Defaults to a streakable gift.
	 * @param {number} [ticks]
	 */
	_streakBurst(user = this._user(), gift = GIFTS[0], ticks = 5 + randInt(16)) {
		for (let i = 1; i <= ticks; i++) {
			const id = setTimeout(() => {
				this.pending.delete(id);
				if (this.stopped) return;
				this.emit(
					WebcastEvent.GIFT,
					this._giftPayload(user, gift, i, i === ticks),
				);
			}, i * 100);
			this.pending.add(id);
		}
	}

	/** @returns {Object} A raw v2-shaped gift payload. */
	_giftPayload(user, gift, repeatCount, repeatEnd) {
		return {
			user,
			giftId: gift.id,
			repeatCount,
			// v2 sends this as a number over the wire; the normalizer coerces it.
			repeatEnd: repeatEnd ? 1 : 0,
			giftDetails: {
				giftName: gift.name,
				giftType: gift.giftType,
				diamondCount: gift.coins,
			},
		};
	}

	/**
	 * Replay a JSONL dump recorded from a real stream.
	 * Expected line shape: `{"type":"chat","ts":1712345678,"data":{...}}`
	 * — which is what the Step 5 dump writer produces.
	 */
	async _replay() {
		if (!this.file || !fs.existsSync(this.file)) {
			this.emit(ControlEvent.ERROR, {
				message: `Replay file not found: ${this.file}`,
			});
			return;
		}

		const rl = readline.createInterface({
			input: fs.createReadStream(this.file),
			crlfDelay: Infinity,
		});

		let prevTs = null;
		for await (const line of rl) {
			if (this.stopped) break;
			if (!line.trim()) continue;

			let rec;
			try {
				rec = JSON.parse(line);
			} catch {
				continue; // skip a truncated final line rather than dying
			}
			if (!rec?.type || !rec?.data) continue;

			// Preserve real pacing, but never stall longer than 2s on a quiet gap.
			if (prevTs != null) {
				const gap = Math.min(Math.max(rec.ts - prevTs, 0), 2000);
				if (gap > 0) await new Promise((r) => setTimeout(r, gap));
			}
			prevTs = rec.ts;

			if (this.stopped) break;
			this.emit(rec.type, rec.data);
		}

		rl.close();
		if (!this.stopped) {
			console.log(`[MockSource] Replay finished: ${this.file}`);
		}
	}
}

/**
 * Read mock configuration from the environment.
 * @returns {{enabled: boolean, mode: string, rate: number, stressRate: number, file: string|null}}
 */
export function mockConfigFromEnv() {
	return {
		enabled: process.env.MOCK === "1",
		mode: process.env.MOCK_MODE || "random",
		rate: Number(process.env.MOCK_RATE || 5),
		pool: process.env.MOCK_POOL ? Number(process.env.MOCK_POOL) : null,
		stressRate: Number(process.env.MOCK_STRESS_RATE || 50),
		file: process.env.MOCK_FILE || null,
	};
}
