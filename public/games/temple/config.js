/**
 * Chùa Linh Ứng Online — tunables.
 *
 * Design pillars:
 *   representation   one devotee per viewer, keyed on uniqueId, never nickname
 *   reward latency   a gift starts its offering at once; likes strike the wooden
 *                    fish on the same frame
 *   entry threshold  ANY event seats you in the hall — a comment is enough
 *   merit            earned by every action, shown on a leaderboard; the top six
 *                    kneel on the front cushions
 *
 * Business rules (which action earns how much) are specified in
 * docs/business/chua-online/README.md. This file is where they are encoded, so
 * change the two together.
 *
 * @module games/temple/config
 */

/** Seat placement is geometry measured against assets/stage.png at 1080×1920. */
const HALL = {
	rows: 5,
	cols: 4,
	/** Feet line of the farthest and nearest rows. */
	yFar: 1290,
	yNear: 1645,
	scaleFar: 0.76,
	scaleNear: 1.04,
	leftOuter: 48,
	rightOuter: 1032,
	/** Inner edge of each wing in the far row; it widens toward the viewer. */
	leftInnerFar: 335,
	rightInnerFar: 745,
	innerSpread: 48,
	/** Sprite box before row scaling. */
	w: 92,
	h: 120,
};

/**
 * The hall in crowd mode: a denser grid, 126 places instead of forty. With
 * the jitter and enlargement of `crowdSeats` they overlap, which is the point.
 */
const CROWD_HALL = {
	rows: 9,
	cols: 7,
	yFar: 1235,
	yNear: 1670,
	scaleFar: 0.62,
	scaleNear: 1.0,
	leftOuter: 40,
	rightOuter: 1040,
	leftInnerFar: 335,
	rightInnerFar: 745,
	innerSpread: 48,
	w: 92,
	h: 120,
};

const CUSHIONS = [
	{ x: 140, y: 1188 },
	{ x: 268, y: 1188 },
	{ x: 392, y: 1188 },
	{ x: 688, y: 1188 },
	{ x: 812, y: 1188 },
	{ x: 940, y: 1188 },
];

/** Hall seats that carry a name tag, in the order viewers fill them. */
const LABELED_HALL_ORDER = [3, 4, 11, 12, 19, 20, 27, 28, 35, 36, 2, 5, 10, 13, 18, 21, 26, 29];

/**
 * Every seat, best first: six cushions, then hall seats nearest the carpet.
 * A viewer's merit rank is simply their index here.
 *
 * @param {{hall?: typeof HALL, cushions?: typeof CUSHIONS, labeledHallOrder?: number[], labeledSeats?: number}} [src]
 * @returns {{kind: "cushion"|"hall", x: number, y: number, scale: number, w: number, h: number, labeled: boolean}[]}
 */
export function buildSeats(src = {}) {
	const h = src.hall ?? HALL;
	const cushions = src.cushions ?? CUSHIONS;
	const order = src.labeledHallOrder ?? LABELED_HALL_ORDER;
	const labeledCount = src.labeledSeats ?? order.length;

	const grid = [];
	for (let r = 0; r < h.rows; r++) {
		const p = h.rows === 1 ? 1 : r / (h.rows - 1);
		const y = Math.round(h.yFar + p * (h.yNear - h.yFar));
		const scale = +(h.scaleFar + p * (h.scaleNear - h.scaleFar)).toFixed(2);
		const leftInner = Math.round(h.leftInnerFar - p * h.innerSpread);
		const rightInner = Math.round(h.rightInnerFar + p * h.innerSpread);
		for (let c = 0; c < h.cols; c++) {
			const t = h.cols === 1 ? 0 : c / (h.cols - 1);
			grid.push({ x: Math.round(h.leftOuter + t * (leftInner - h.leftOuter)), y, scale });
		}
		for (let c = 0; c < h.cols; c++) {
			const t = h.cols === 1 ? 0 : c / (h.cols - 1);
			grid.push({ x: Math.round(rightInner + t * (h.rightOuter - rightInner)), y, scale });
		}
	}

	// Labeled seats first (they are the ones a viewer can find themselves in),
	// then the rest by distance from the carpet.
	const rest = grid
		.map((s, i) => ({ s, i }))
		.filter(({ i }) => !order.includes(i))
		.sort((a, b) => Math.abs(a.s.x - 540) - Math.abs(b.s.x - 540) || b.s.y - a.s.y)
		.map(({ i }) => i);
	const hallOrder = [...order, ...rest].filter((i) => grid[i]);

	return [
		...cushions.map((c) => ({
			kind: "cushion",
			x: c.x,
			y: c.y,
			scale: 1,
			w: 102,
			h: 132,
			labeled: true,
		})),
		...hallOrder.map((gi, n) => ({
			kind: "hall",
			x: grid[gi].x,
			y: grid[gi].y,
			scale: grid[gi].scale,
			w: h.w,
			h: h.h,
			labeled: n < labeledCount,
		})),
	];
}

/**
 * The same seats, crowded: each hall devotee nudged off the grid, a little
 * larger, so neighbours overlap. Deterministic (no Math.random) so a seat looks
 * the same on every load and the result can be tested. Cushions stay put: the
 * front row is the ranking, and it should still read as one.
 *
 * @param {ReturnType<typeof buildSeats>} seats
 * @param {{jitterX: number, jitterY: number, scaleBoost: number, scaleJitter: number, minFromCarpet: number}} cw
 */
export function crowdSeats(seats, cw) {
	const rnd = (i, k) => {
		const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
		return x - Math.floor(x);
	};
	return seats.map((s, i) => {
		if (s.kind !== "hall") return { ...s };
		const side = Math.sign(s.x - 540) || 1;
		let x = s.x + (rnd(i, 1) - 0.5) * 2 * cw.jitterX;
		// Crowded, not on the carpet: never closer to the aisle than this.
		x = 540 + side * Math.max(cw.minFromCarpet, Math.abs(x - 540));
		x = Math.min(1050, Math.max(30, x));
		return {
			...s,
			x: Math.round(x),
			y: Math.round(s.y + (rnd(i, 2) - 0.5) * 2 * cw.jitterY),
			scale: +(s.scale * cw.scaleBoost * (1 + (rnd(i, 3) - 0.5) * cw.scaleJitter)).toFixed(3),
		};
	});
}

export const CONFIG = {
	/** Logical stage size. Portrait only: the artwork is 9:16. */
	stage: { width: 1080, height: 1920 },
	layout: "portrait",

	/**
	 * `stage` draws the sanctuary artwork — this overlay IS the whole 9:16 frame,
	 * there is no camera behind it. `none` draws only devotees and effects, for a
	 * streamer who wants to composite over their own video (`?bg=none`).
	 */
	background: "stage",

	/** Where the offering ritual happens, in stage coordinates. */
	altar: {
		/** Incense burner: where the sticks stand and the actor kneels. */
		burner: { x: 540, y: 895 },
		/** Light shaft behind the burner. */
		beam: { x: 540, y: 485, w: 110, h: 435 },
		/** Centre of the halo behind the Buddha, and the glow in his hands. */
		halo: { x: 540, y: 260, size: 720 },
		handGlow: { x: 540, y: 502, w: 190, h: 150 },
		/** Where the bell's sound rings spread from. */
		bell: { x: 540, y: 510 },
		/** Smoke stops rising here — the Buddha's lap. */
		smokeCeiling: 495,
		/** Labels of the three instruments, beside the altar. */
		labels: {
			bell: { x: 34, y: 955, side: "left" },
			strike: { x: 34, y: 955, side: "right" },
			fortune: { x: 34, y: 895, side: "right" },
		},
	},

	/** The walking path of whoever performs a ritual. */
	carpet: {
		x: 540,
		/** Feet line where the actor starts walking, below the visible hall. */
		entryY: 1670,
		/** Feet line where the actor kneels, between cushions 3 and 4. */
		kneelY: 1180,
		entryScale: 1.06,
	},

	seats: buildSeats(),

	/**
	 * How the hall looks and how rituals play out. `orderly`: seats in neat rows,
	 * one ritual on the carpet at a time, the rest queue. `crowd`: seats jostled
	 * and overlapping, and everyone who lights incense walks up at once, side by
	 * side, each in their own lane at their own pace. Overridden by `?hall=`.
	 */
	hallMode: "orderly",

	crowd: {
		jitterX: 26,
		jitterY: 20,
		scaleBoost: 1.1,
		scaleJitter: 0.16,
		/** Hall seats stay at least this far from the carpet's centre line. */
		minFromCarpet: 190,
		/** Hall seats are `CROWD_HALL`: more rows and columns than the neat hall. */
		/** Ritual walkers on the carpet at once. */
		maxWalkers: 8,
		/** Half-width of the lane a walker climbs in, and of where they kneel. */
		laneWalk: 150,
		laneKneel: 85,
		/** How far behind the front kneeling line they may stop. */
		depth: 46,
		/** Per walker, so some overtake others. */
		speedMin: 0.85,
		speedMax: 1.25,
		/** Side-to-side wobble while walking, px. */
		sway: 12,
		/** Kneeling time after the bows before they leave. */
		lingerMs: 3500,
	},

	/**
	 * Hard cap on devotees on screen: one per seat. A viewer beyond it is still
	 * counted and can still earn merit; they just have no body until someone
	 * leaves. 46 in neat rows; the crowd hall (`seatSets.crowd`) holds 132.
	 */
	get maxDevotees() {
		return this.seats.length;
	},

	/**
	 * Hall seats not taken by a viewer are filled with anonymous devotees, so a
	 * new streamer's first stream does not open on an empty hall. They have no
	 * name tag and are never counted.
	 */
	ambientDevotees: true,

	/**
	 * How long a viewer keeps their seat after their last event. Deliberately
	 * long: a viewer who lurks for twenty minutes should still find themselves.
	 * Leaving does NOT erase merit; it is restored on their next event.
	 */
	activeTTL: 20 * 60 * 1000,

	/** How often the caller should ask the engine to sweep. */
	sweepIntervalMs: 5_000,

	/**
	 * Registry records in the browser: those with no gifts are not persisted by
	 * the server, so they are only worth keeping while the viewer might still be
	 * around. A record is dropped after this long unseen, and the oldest go first
	 * past the cap — the same obligation docs/state.md puts on every collection.
	 */
	registryIdleMs: 60 * 60 * 1000,
	maxRegistry: 2000,

	/**
	 * Lifetime gift coins → tier. Cumulative and persisted by the server.
	 * Ordered high to low; the first match wins. Tier only decorates a devotee
	 * (a glow, a gold tag); the ranking that decides the seat is merit.
	 */
	tiers: [
		// ⚠️ 10000 is a placeholder. Recalibrate once a real VN stream is recorded.
		{ name: "bodhi", minCoins: 10000, scale: 1, speed: 1, glow: true, aura: true },
		{ name: "golden_lotus", minCoins: 1000, scale: 1, speed: 1, glow: true },
		{ name: "lotus", minCoins: 100, scale: 1, speed: 1 },
		{ name: "bud", minCoins: 10, scale: 1, speed: 1 },
		{ name: "sprout", minCoins: 0, scale: 1, speed: 1 },
	],

	/**
	 * Merit ("công đức") per action. Mirrors the table in
	 * docs/business/chua-online/README.md — keep them in step.
	 */
	merit: {
		/** First sighting in a session only; TikTok repeats join for one viewer. */
		join: 1,
		/** Per heart, and the most one like burst may count for. */
		likePerHit: 1,
		likeMaxPerEvent: 15,
		share: 10,
		/** Per incense stick lit. */
		stickPoints: 5,
		prayer: 10,
		bell: 10,
		fortune: 10,
		/** Hits struck by saying "gõ mõ". */
		strikeComment: 3,
		/**
		 * A returning viewer's standing is rebuilt from their persisted gift
		 * total at this rate — the smallest gift multiplier below, so coming back
		 * never ranks someone above what the same gift would have earned live.
		 */
		restorePerCoin: 20,
	},

	/** Sticks lit by each action, and how long a stick burns before it goes out. */
	incense: {
		keyword: 3,
		plain: 1,
		gift: 3,
		/** Never fewer standing at the burner than this. */
		minimum: 3,
		maximum: 36,
		burnMs: 5 * 60 * 1000,
		/** Most sticks drawn, however many are lit. */
		drawMax: 27,
	},

	/**
	 * What a gift becomes, from its TOTAL coins. Ordered high to low; the first
	 * match wins. `multiplier` is merit per coin.
	 *
	 * The contract's `tier` is deliberately coarse and ends at 100; this table is
	 * the scene's own reading of the total.
	 */
	offerings: [
		{ minCoins: 100, type: "dragon", label: "Đại Lễ Kim Long Chầu Phật", multiplier: 50, grand: true },
		{ minCoins: 20, type: "fruit", label: "Mâm Ngũ Quả Cát Tường", multiplier: 30 },
		{ minCoins: 5, type: "lamp", label: "Đèn Lưu Ly Trí Tuệ", multiplier: 30 },
		{ minCoins: 0, type: "lotus", label: "Đài Hoa Sen Vàng", multiplier: 20 },
	],

	/** A gift's seat is protected from eviction for this long. */
	giftProtectMs: 5 * 60 * 1000,

	/**
	 * Comment → ritual, tried in order; the first rule that matches wins.
	 *
	 * `phrases` match with or without Vietnamese accents ("xin xam" works).
	 * `words` are single words that collide with common ones once the accents
	 * are dropped ("cầu" vs "câu"/"cậu", "quẻ" vs "quê", "chuông" vs
	 * "chương"), so they match only when written with the accents, or when the
	 * whole comment is typed without any.
	 *
	 * A comment that matches nothing is still a small act of worship (`plain`).
	 */
	intents: [
		{ kind: "fortune", phrases: ["xin xăm", "gieo quẻ", "rút quẻ", "xin quẻ"], words: ["quẻ"] },
		{ kind: "bell", phrases: ["thỉnh chuông"], words: ["chuông"] },
		{ kind: "strike", phrases: ["gõ mõ", "tụng kinh"], words: [] },
		{
			kind: "incense",
			phrases: ["thắp hương", "dâng hương", "bái phật", "lạy phật"],
			words: [],
			// A comment that opens with "cầu" ("cầu bình an", "cầu cho cả nhà") lights
			// incense, the wish riding along as the prayer text. Same accent rule as
			// `words`. "cầu" later in a sentence is still a prayer scroll, below.
			starts: ["cầu"],
		},
		{
			kind: "prayer",
			phrases: ["nam mô", "mô phật", "a di đà", "bình an", "tài lộc"],
			words: ["cầu", "nguyện", "chúc"],
		},
	],

	/** Comments shorter than this (after folding accents) earn nothing. */
	minCommentChars: 3,

	/**
	 * Per-viewer cooldown between ritual comments. Not about fairness: a viewer
	 * who spams "thắp hương" would otherwise own the altar. Their comment still
	 * shows as a bubble; it just earns and performs nothing.
	 */
	cooldownMs: { default: 3500, fortune: 60_000 },

	/** A prayer's text on the scroll, in characters. */
	wishMaxChars: 80,

	/** Chat bubble lifetime above a devotee. */
	bubbleMs: 4000,

	/** Likes emit rising lotus petals. Capped so a like-spammer cannot flood. */
	maxPetalsPerLike: 5,

	/**
	 * The ritual actor walks up the carpet, kneels and bows. One at a time; the
	 * rest queue, and a long queue speeds everyone up rather than making the
	 * last viewer wait a minute.
	 */
	ritual: {
		walkMs: 2050,
		stepMs: 185,
		bowsStartMs: 2370,
		bowGapMs: 1500,
		bows: 3,
		finishMs: 7400,
		/** The actor stays kneeling this long after finishing, then fades. */
		lingerMs: 25_000,
		queueMax: 3,
		/** Playback speed per queued ritual, up to 2 of them. */
		queueSpeedup: 0.5,
	},

	/** The hall bows in a wave on every wooden-fish strike and bell ring. */
	wave: { everyNthSeat: 4, staggerMs: 80 },

	fortune: { shakeMs: 1600, holdMs: 12_000, fadeMs: 180, queueMax: 3 },

	/** Prayer scrolls floating up the stage. */
	scroll: { riseMs: 9500, maxVisible: 5, width: 260 },

	/** The grand ceremony: a gift of 100 coins or more. */
	grand: { bannerMs: 6800, petals: 16, burst: 36 },

	/** Floating "+n Công Đức" text. */
	floatText: { max: 8 },

	/** The status bars drawn on the stage. `?hud=0` hides them. */
	hud: {
		enabled: true,
		/** Rows shown on the "Bảng công đức" board. */
		boardRows: 10,
		cards: [
			{ tag: "1 COIN / CMT", icon: "🔥", title: "Dâng hương" },
			{ tag: "5 COINS / TIM", icon: "🏮", title: "Cầu phúc" },
			{ tag: "10+ COINS", icon: "🪷", title: "Hoa sen" },
		],
	},

	/**
	 * Beats per minute for the scene's pulse, overridable with `?bpm=`.
	 * 0 means no beat, on purpose. Unused by this scene's drawing today; kept so
	 * the shared renderer base keeps one configuration surface.
	 */
	bpm: 0,

	/** Highlight on a newly seated devotee, so a viewer can find themselves. */
	welcome: { ms: 4500, max: 4 },

	/** A rotating line telling viewers what they are looking at. */
	hints: {
		enabled: true,
		holdMs: 8000,
		gapMs: 2000,
		fadeMs: 700,
		lines: [
			"🙏 Mỗi Phật tử là một người đang xem — bạn cũng có một chỗ quỳ",
			"💬 Gõ “thắp hương”, “xin xăm” hay “cầu bình an” để hành lễ",
			"🪷 Tặng quà để dâng lễ — công đức cao nhất ngồi đệm quỳ phía trước",
		],
	},
};

/**
 * Seats per hall mode. `orderly` is `CONFIG.seats`; `crowd` is the dense grid,
 * already jostled. Both start with the same six cushions, so rank 1–6 is the same
 * place in either. The engine and the renderer both read this, so they cannot
 * disagree about how many people fit.
 */
CONFIG.seatSets = {
	orderly: CONFIG.seats,
	crowd: crowdSeats(buildSeats({ hall: CROWD_HALL, labeledHallOrder: [], labeledSeats: 18 }), CONFIG.crowd),
};

/**
 * Build a config. Kept as the one entry point the page calls; the layout is
 * always portrait, so the argument is accepted and ignored.
 * @param {string} [_name]
 * @param {typeof CONFIG} [base]
 * @returns {typeof CONFIG}
 */
export function buildConfig(_name, base = CONFIG) {
	// A shallow copy per page: main.js writes `hints` for `?hints=0`.
	return { ...base };
}

/**
 * Resolve a tier from lifetime gift coins.
 * @param {number} coins
 * @param {typeof CONFIG} [cfg]
 * @returns {{name: string, minCoins: number, scale: number, speed: number, glow?: boolean, aura?: boolean}}
 */
export function tierForCoins(coins, cfg = CONFIG) {
	return cfg.tiers.find((t) => coins >= t.minCoins) ?? cfg.tiers[cfg.tiers.length - 1];
}

/**
 * What a gift of this many TOTAL coins becomes.
 * @param {number} coins
 * @param {typeof CONFIG} [cfg]
 * @returns {{minCoins: number, type: string, label: string, multiplier: number, grand?: boolean}}
 */
export function offeringForCoins(coins, cfg = CONFIG) {
	const list = cfg.offerings;
	return list.find((o) => coins >= o.minCoins) ?? list[list.length - 1];
}

/**
 * Which hint line is showing, and how opaque, at a given moment.
 * Pure so the timing can be tested without a canvas.
 * @param {number} elapsedMs - Milliseconds since the scene started
 * @param {typeof CONFIG} [cfg]
 * @returns {{text: string, alpha: number} | null} null while in the gap
 */
export function hintAt(elapsedMs, cfg = CONFIG) {
	const h = cfg.hints;
	if (!h?.enabled || !h.lines?.length) return null;
	if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return null;

	const cycle = h.holdMs + h.gapMs;
	const inCycle = elapsedMs % cycle;
	if (inCycle >= h.holdMs) return null;

	const text = h.lines[Math.floor(elapsedMs / cycle) % h.lines.length];

	const fade = Math.min(h.fadeMs, h.holdMs / 2);
	let alpha = 1;
	if (inCycle < fade) alpha = inCycle / fade;
	else if (inCycle > h.holdMs - fade) alpha = (h.holdMs - inCycle) / fade;

	return { text, alpha: Math.max(0, Math.min(1, alpha)) };
}
