/**
 * temple-render.js
 * Draws the sanctuary: the stage artwork, a hall of devotees, the ritual actor
 * walking the carpet, incense smoke, prayer scrolls, the fortune card and the
 * status bars. Owns no rules — it executes the commands `TempleEngine` returns.
 *
 * Everything that does not change per frame is drawn once into an offscreen
 * canvas and blitted: the halo, the status bars, name badges, the actor's tag,
 * scrolls, the fortune card. Per frame only sprites and particles are drawn.
 * No `shadowBlur` and no gradient is created inside the frame loop.
 *
 * All motion is scaled by elapsed time (docs/conventions.frontend.md): OBS caps
 * a browser source at 30fps, so a per-frame step would play at half speed.
 *
 * @module games/temple/temple-render
 */

import { GameRendererBase } from "../../lib/game-renderer-base.js";
import { CONFIG, hintAt } from "./config.js";
import { poseAt, ritualTimeline, wavePoseAt } from "./rituals.js";

const TWO_PI = Math.PI * 2;
/** Particle constants below were tuned per tick at 30fps. */
const TICK_MS = 1000 / 30;

const GOLD_BRIGHT = "#ffe89e";
const GOLD = "#f4c150";
const IVORY = "#fff8eb";
const MUTED = "#d8be92";
const SANS = '"Be Vietnam Pro", "Segoe UI", system-ui, -apple-system, sans-serif';
const SERIF = '"Noto Serif", "Times New Roman", Cambria, serif';

const AMBIENT_PETALS = 9;

/** The ranking panel, top-left. */
const BOARD_W = 270;
/** Height of one row; the panel is as tall as the rows it has. */
const BOARD_ROW = 22;
/** Notice and gift cards, stacked down the right edge. */
const GUIDE_W = 168;
/** Gap from the frame edge to the board (left) and to the stats pill and guide (right). */
const HUD_INSET = 56;
/**
 * The panels hang above the two flower vases in assets/stage.png: their bottom
 * edge rests on this line, just over the top of the blossoms (y≈510 at 1080×1920).
 */
const HUD_BOTTOM = 500;
/** Height of the guide column: notice, then three cards. Matches `_renderGuide`. */
const GUIDE_H = 268;
/** The stats pill, and the gap between it and the guide below it. */
const STATS_H = 36;
const STATS_GAP = 10;

const asset = (name) => new URL(`assets/${name}`, import.meta.url).href;

const FRAME_FILES = {
	walk1: "devotee_walk.png",
	walk2: "devotee_walk_2.png",
	kneelDown: "devotee_kneel_down.png",
	kneel: "devotee.png",
	forehead: "devotee_bow.png",
	bowMid: "devotee_bow_mid.png",
	prostrate: "devotee_prostrate.png",
	prostrateDeep: "devotee_prostrate_deep.png",
};

/** Which rituals take the stage, and which wins when the queue is full. */
const ACTOR_PRIORITY = { grand: 3, offering: 2, fortune: 2, incense: 1, prayer: 1, bell: 1 };

const DEFAULT_WISH = {
	incense: "Thành tâm dâng hương bái Phật, cầu bình an cát tường",
	prayer: "Cầu cho quốc thái dân an, gia đình mạnh khỏe hạnh phúc",
	bell: "Hữu duyên tương ngộ nơi cửa Phật, cầu bình an may mắn",
	offering: "Dâng cúng lễ vật lên Tam Bảo",
	grand: "Dâng cúng lễ vật lên Tam Bảo",
	fortune: "Thành tâm xin quẻ",
};

// ==========================================
// SMALL DRAWING HELPERS
// ==========================================

function makeCanvas(w, h) {
	const c = document.createElement("canvas");
	c.width = Math.max(1, Math.ceil(w));
	c.height = Math.max(1, Math.ceil(h));
	return c;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function pillPath(ctx, x, y, w, h, r = h / 2) {
	ctx.beginPath();
	ctx.roundRect(x, y, w, h, r);
}

/**
 * Greedy word wrap that also breaks a word too long for one line (a viewer's
 * name or wish may be one unbroken string). Ends the last line with an
 * ellipsis when the text does not fit in `maxLines`.
 */
function wrapText(ctx, text, maxWidth, maxLines = 99) {
	const words = String(text ?? "").split(/\s+/).filter(Boolean);
	const lines = [];
	let line = "";

	const push = (s) => {
		lines.push(s);
		line = "";
	};

	for (const word of words) {
		const trial = line ? `${line} ${word}` : word;
		if (ctx.measureText(trial).width <= maxWidth) {
			line = trial;
			continue;
		}
		if (line) push(line);
		if (ctx.measureText(word).width <= maxWidth) {
			line = word;
			continue;
		}
		for (const ch of word) {
			if (ctx.measureText(line + ch).width > maxWidth && line) push(line);
			line += ch;
		}
	}
	if (line) lines.push(line);

	if (lines.length > maxLines) {
		lines.length = maxLines;
		let last = lines[maxLines - 1];
		while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
		lines[maxLines - 1] = `${last}…`;
	}
	return lines;
}

/** Shorten one line to fit, with an ellipsis. */
function fitText(ctx, text, maxWidth) {
	let s = String(text ?? "");
	if (ctx.measureText(s).width <= maxWidth) return s;
	while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
	return `${s}…`;
}

const fmt = (n) => Number(n || 0).toLocaleString("vi-VN");

export class TempleRenderer extends GameRendererBase {
	/**
	 * @param {HTMLElement} mount
	 * @param {typeof CONFIG} [config]
	 * @param {{background?: string, bpm?: number, hud?: boolean, onCue?: (cue: {type: string, intensity?: number, count?: number}) => void}} [opts]
	 *   `onCue` is told when a sound would belong — the renderer plays none itself.
	 */
	constructor(mount, config = CONFIG, opts = {}) {
		// The base builds the canvas and calls _buildEntitySprites(); it must
		// not be handed an area to scatter ambient entities into.
		super(mount, { ...config, ambientLanterns: 0, courtyard: undefined }, opts);

		this.cfg = config;
		this.showStage = this.background !== "none";
		this.showHud = (opts.hud ?? config.hud.enabled) !== false;
		this.onCue = typeof opts.onCue === "function" ? opts.onCue : null;

		/** Seat index → the entity sitting there, so empty seats can be filled. */
		this.slotOwner = new Array(Math.max(config.seatSets.orderly.length, config.seatSets.crowd.length)).fill(null);
		/** Seat indices in paint order: far rows first. */
		this._orderly = config.seatSets.orderly;
		this._crowded = config.seatSets.crowd;
		this.hallMode = "orderly";
		/** Seat geometry for the current mode; everything below reads this, not cfg.seats. */
		this.seatPos = this._orderly;
		this.paintOrder = [];
		this._rebuildPaintOrder();
		/** `waveDelay`: which hall seats bow in the wave, and when. Built per hall. */
		this.waveAt = -1e9;

		this.board = { top: [], totals: { incense: 0, merit: 0, strikes: 0 } };
		this.notice = null;
		this.stickCount = config.incense.minimum;
		this.sticks = [];
		this._layoutSticks();

		/** @type {{c: Object, start: number, tl: ReturnType<typeof ritualTimeline>, speed: number, ended: boolean, endedAt: number, tag: HTMLCanvasElement, bubble: HTMLCanvasElement|null}|null} */
		this.actor = null;
		this.queue = [];
		/** Crowd mode: everyone on the carpet at once. */
		this.walkers = [];
		/** @type {{at: number, fn: () => void}[]} deferred work, run from the frame loop */
		this.timers = [];

		this.fortune = null;
		this.fortuneQueue = [];
		this.shakeUntil = 0;
		this.scrolls = [];
		this.banner = null;

		this.flareUntil = 0;
		this.beamUntil = 0;
		this.flare = 0;
		this.beam = 0;

		// Particles
		this.smoke = [];
		this.petals = [];
		this.sparks = [];
		this.waves = [];
		this.bursts = [];
		this.floats = [];
		this._time = 0;
		this._seedAmbientParticles();

		this._hudDirty = true;
		this._hudTop = makeCanvas(config.stage.width, HUD_BOTTOM + 20);
		this._labels = { bell: null, strike: null, fortune: null, strikeText: "" };
		this._buildLabels();
		this._scrim = null;

		this.setHallMode(opts.hallMode ?? config.hallMode);
	}

	/**
	 * Switch between neat rows and a jostling crowd, live. Seated devotees glide
	 * (or reappear, if far) to their new spot; any ritual already on the carpet
	 * finishes as it was.
	 * @param {"orderly"|"crowd"|string} mode
	 */
	setHallMode(mode) {
		this.hallMode = mode === "crowd" ? "crowd" : "orderly";
		this.seatPos = this.hallMode === "crowd" ? this._crowded : this._orderly;
		this._rebuildPaintOrder();
		for (const e of this.entities.values()) {
			// A slot past the new hall's end belongs to someone the engine is
			// about to remove; it has nowhere to go.
			if (e.slot >= 0 && e.slot < this.seatPos.length && e.placed) this._moveTo(e, this.seatPos[e.slot]);
		}
	}

	/** @param {"stage"|"none"|string} mode */
	setBackground(mode) {
		this.background = mode === "none" ? "none" : "stage";
		this.showStage = this.background !== "none";
	}

	/** @param {boolean} on */
	setHud(on) {
		this.showHud = !!on;
	}

	_rebuildPaintOrder() {
		const p = this.seatPos;
		this.paintOrder = p.map((_, i) => i).sort((a, b) => p[a].y - p[b].y || p[a].x - p[b].x);

		const wave = this.cfg.wave;
		this.waveDelay = new Map();
		let hallN = 0;
		p.forEach((s, i) => {
			if (s.kind !== "hall") return;
			if (hallN % wave.everyNthSeat === 0) this.waveDelay.set(i, (hallN % 5) * wave.staggerMs);
			hallN++;
		});
	}

	/** Send a seated devotee to a seat position: glide if near, reappear if far. */
	_moveTo(e, seat) {
		e.tx = seat.x;
		e.ty = seat.y;
		if (Math.hypot(seat.x - e.x, seat.y - e.y) > 220) {
			// Seats are on either side of the carpet; a straight slide between
			// them walks through the aisle and the other devotees. Reappear instead.
			e.x = seat.x;
			e.y = seat.y;
			e.alpha = 0;
		}
	}

	// ==========================================
	// ASSETS (called from the base constructor)
	// ==========================================

	_buildEntitySprites() {
		this.poses = {};
		for (const [key, file] of Object.entries(FRAME_FILES)) {
			const img = new Image();
			img.src = asset(file);
			this.poses[key] = img;
		}

		this.stageImg = new Image();
		this.stageImg.src = asset("stage.png");

		this._buildHaloSprites();
		this._buildLightSprites();
		this._buildParticleSprites();
	}

	/** Required by the base; the temple colours by tier only for the name tag. */
	get TIER_COLORS() {
		return { sprout: MUTED, bud: MUTED, lotus: GOLD, golden_lotus: GOLD_BRIGHT, bodhi: "#fff3b0" };
	}

	get ENTITY_SPEC() {
		return {};
	}

	_drawEntity() {}
	_drawBackground() {}
	_drawSpecialPosition() {}
	_drawEffect() {}

	/** Rays and wheels behind the Buddha, with the face cut out so it stays sharp. */
	_buildHaloSprites() {
		const size = this.cfg.altar.halo.size;
		const mid = size / 2;

		const mask = (ctx) => {
			// CSS used `circle at 50% 50%`, so stops are fractions of the
			// farthest-corner distance, not of the radius.
			const reach = Math.hypot(mid, mid);
			const g = ctx.createRadialGradient(mid, mid, 0, mid, mid, reach);
			g.addColorStop(0, "rgba(0,0,0,0)");
			g.addColorStop(0.16, "rgba(0,0,0,0)");
			g.addColorStop(0.25, "rgba(0,0,0,0.75)");
			g.addColorStop(0.45, "rgba(0,0,0,1)");
			g.addColorStop(0.62, "rgba(0,0,0,0.4)");
			g.addColorStop(0.72, "rgba(0,0,0,0)");
			g.addColorStop(1, "rgba(0,0,0,0)");
			ctx.globalCompositeOperation = "destination-in";
			ctx.fillStyle = g;
			ctx.fillRect(0, 0, size, size);
			ctx.globalCompositeOperation = "source-over";
		};

		// Rays: a 24° pattern repeated round the circle.
		const rays = makeCanvas(size, size);
		const r = rays.getContext("2d");
		const pattern = [
			[0, 5, "rgba(255,236,150,0.38)"],
			[5, 12, "rgba(255,195,70,0.04)"],
			[12, 16, "rgba(255,245,190,0.28)"],
			[16, 24, "rgba(255,180,50,0.02)"],
		];
		for (let k = 0; k < 15; k++) {
			for (const [a, b, color] of pattern) {
				r.fillStyle = color;
				r.beginPath();
				r.moveTo(mid, mid);
				r.arc(mid, mid, mid, ((k * 24 + a) * Math.PI) / 180, ((k * 24 + b) * Math.PI) / 180);
				r.closePath();
				r.fill();
			}
		}
		mask(r);
		this._rays = rays;

		const ring = (specs, color) => {
			const c = makeCanvas(size, size);
			const g = c.getContext("2d");
			g.strokeStyle = color;
			for (const [radius, width, dash, alpha] of specs) {
				g.globalAlpha = alpha;
				g.lineWidth = width;
				g.setLineDash(dash);
				g.beginPath();
				g.arc(mid, mid, radius, 0, TWO_PI);
				g.stroke();
			}
			g.globalAlpha = 1;
			g.setLineDash([]);
			mask(g);
			return c;
		};
		this._wheelOuter = ring(
			[
				[295, 2.2, [14, 10], 0.78],
				[252, 1.8, [6, 8], 0.65],
				[210, 2.5, [], 0.7],
			],
			"#fff2a6",
		);
		this._wheelInner = ring(
			[
				[168, 2.2, [20, 12], 0.85],
				[134, 1.6, [], 0.65],
			],
			"#ffe47a",
		);
	}

	_buildLightSprites() {
		const { beam, handGlow } = this.cfg.altar;

		// A vertical ellipse of light: a unit-circle gradient stretched by scale().
		const b = makeCanvas(beam.w, beam.h);
		const bg = b.getContext("2d");
		bg.translate(beam.w / 2, beam.h * 0.55);
		bg.scale(beam.w / 2, beam.h / 2);
		const bgrad = bg.createRadialGradient(0, 0, 0, 0, 0, 1);
		bgrad.addColorStop(0, "rgba(255,246,200,0.55)");
		bgrad.addColorStop(0.55, "rgba(255,220,120,0.22)");
		bgrad.addColorStop(1, "rgba(255,210,100,0)");
		bg.fillStyle = bgrad;
		bg.fillRect(-1.2, -1.2, 2.4, 2.4);
		this._beam = b;

		const h = makeCanvas(handGlow.w, handGlow.h);
		const hg = h.getContext("2d");
		hg.translate(handGlow.w / 2, handGlow.h / 2);
		hg.scale(handGlow.w / 2, handGlow.h / 2);
		const hgrad = hg.createRadialGradient(0, 0, 0, 0, 0, 1.25);
		hgrad.addColorStop(0, "rgba(255,250,210,0.72)");
		hgrad.addColorStop(0.45, "rgba(255,210,85,0.32)");
		hgrad.addColorStop(0.75, "rgba(255,165,30,0)");
		hgrad.addColorStop(1, "rgba(255,165,30,0)");
		hg.fillStyle = hgrad;
		hg.fillRect(-1.3, -1.3, 2.6, 2.6);
		this._handGlow = h;
	}

	_buildParticleSprites() {
		const smoke = makeCanvas(64, 64);
		const s = smoke.getContext("2d");
		const sg = s.createRadialGradient(32, 32, 2, 32, 32, 30);
		sg.addColorStop(0, "rgba(255,246,218,0.85)");
		sg.addColorStop(0.5, "rgba(238,222,185,0.4)");
		sg.addColorStop(1, "rgba(220,200,160,0)");
		s.fillStyle = sg;
		s.beginPath();
		s.arc(32, 32, 30, 0, TWO_PI);
		s.fill();
		this._smokeSprite = smoke;

		const spark = makeCanvas(16, 16);
		const k = spark.getContext("2d");
		const kg = k.createRadialGradient(8, 8, 1, 8, 8, 7);
		kg.addColorStop(0, "rgba(255,245,190,1)");
		kg.addColorStop(0.5, "rgba(255,210,90,0.6)");
		kg.addColorStop(1, "rgba(255,190,50,0)");
		k.fillStyle = kg;
		k.beginPath();
		k.arc(8, 8, 7, 0, TWO_PI);
		k.fill();
		this._sparkSprite = spark;

		const petal = (fill) => {
			const c = makeCanvas(28, 28);
			const g = c.getContext("2d");
			const sz = 11;
			g.translate(14, 14);
			g.beginPath();
			g.moveTo(0, -sz);
			g.bezierCurveTo(sz * 0.85, -sz * 0.4, sz * 0.75, sz * 0.75, 0, sz);
			g.bezierCurveTo(-sz * 0.75, sz * 0.75, -sz * 0.85, -sz * 0.4, 0, -sz);
			g.fillStyle = fill;
			g.fill();
			return c;
		};
		const stick = makeCanvas(4, 100);
		const st = stick.getContext("2d");
		const sg2 = st.createLinearGradient(0, 0, 0, 100);
		sg2.addColorStop(0, "#e0d6cc");
		sg2.addColorStop(0.35, "#d4a359");
		sg2.addColorStop(0.8, "#8c1d18");
		st.fillStyle = sg2;
		st.fillRect(0, 0, 4, 100);
		this._stickSprite = stick;

		this._petalPink = petal("rgba(248,165,194,0.82)");
		this._petalGold = petal("rgba(255,218,110,0.82)");
	}

	_seedAmbientParticles() {
		const { width, height } = this.cfg.stage;
		for (let i = 0; i < 20; i++) {
			this.sparks.push({
				x: Math.random() * width,
				y: Math.random() * height,
				size: 8 + Math.random() * 8,
				vy: -(0.6 + Math.random() * 1.1),
				vx: (Math.random() - 0.5) * 0.5,
				phase: Math.random() * TWO_PI,
				alpha: 0.35 + Math.random() * 0.55,
			});
		}
		for (let i = 0; i < AMBIENT_PETALS; i++) this.petals.push(this._newPetal(true));
	}

	_newPetal(randomY = false) {
		const { width, height } = this.cfg.stage;
		return {
			x: Math.random() * width,
			y: randomY ? Math.random() * height : -30 - Math.random() * 100,
			scale: 0.7 + Math.random() * 0.55,
			vy: 1.2 + Math.random() * 1.5,
			vx: (Math.random() - 0.5) * 0.9,
			rot: Math.random() * TWO_PI,
			vrot: (Math.random() - 0.5) * 0.035,
			sway: Math.random() * TWO_PI,
			gold: Math.random() > 0.6,
		};
	}

	// ==========================================
	// COMMANDS
	// ==========================================

	/**
	 * @param {{op: string, [k: string]: any}[]} cmds
	 */
	run(cmds) {
		for (const c of cmds) {
			switch (c.op) {
				case "seat":
					this._seat(c);
					break;
				case "ritual":
					this._ritual(c);
					break;
				case "board":
					this.board = { top: c.top, totals: c.totals };
					this._hudDirty = true;
					break;
				case "incense":
					this.stickCount = c.count;
					this._layoutSticks();
					break;
				case "despawn":
					this._release(c.id);
					super.run([c]);
					break;
				default:
					super.run([c]);
			}
		}
	}

	_now() {
		return performance.now();
	}

	/** A viewer just appeared. Their body waits for a seat command. */
	_spawn(data) {
		if (this.entities.has(data.id)) return;
		const now = this._now();
		this.entities.set(data.id, {
			...data,
			placed: false,
			alpha: 0,
			tx: data.x,
			ty: data.y,
			bowAt: -1e9,
			phase: Math.random() * TWO_PI,
			bubbleText: "",
			bubbleUntil: 0,
			bubbleFor: "",
			bubbleShown: "",
			activeUntil: now + 8000,
			glowUntil: data.returning ? now + 2500 : 0,
			welcomeUntil: now + (this.cfg.welcome?.ms ?? 0),
			image: this._avatar(data.avatar),
			badge: null,
			badgeKey: null,
		});
		this._capWelcomes(now);
	}

	_seat(c) {
		const e = this.entities.get(c.id);
		const seat = this.seatPos[c.slot];
		if (!e || !seat) return;

		if (e.slot >= 0 && this.slotOwner[e.slot] === e) this.slotOwner[e.slot] = null;
		e.slot = c.slot;
		this.slotOwner[c.slot] = e;
		if (e.placed) this._moveTo(e, seat);
		else {
			e.tx = seat.x;
			e.ty = seat.y;
		}
		if (!e.placed) {
			// Arrivals appear in place with a ring of light rather than walking
			// through the hall: a line across the carpet crosses other devotees.
			e.placed = true;
			e.x = seat.x;
			e.y = seat.y;
			this._petalBurst(seat.x, seat.y - seat.h * seat.scale * 0.5, 4);
		}
	}

	_release(id) {
		const e = this.entities.get(id);
		if (!e) return;
		if (e.slot >= 0 && this.slotOwner[e.slot] === e) this.slotOwner[e.slot] = null;
		e.badge = null;
		e.image = null;
	}

	_relabel(c) {
		super._relabel(c);
		this._hudDirty = true;
	}

	_promote(c) {
		const e = this.entities.get(c.id);
		if (!e) return;
		e.tier = c.to;
		e.coins = c.coins;
		e.glowUntil = this._now() + 4000;
		const seat = this.seatPos[e.slot];
		if (seat) this._burst(e.x, e.y - seat.h * seat.scale * 0.5, 14);
	}

	/** Likes lift lotus petals off the devotee who sent them. */
	_rise(c) {
		const e = this.entities.get(c.id);
		const seat = e && this.seatPos[e.slot];
		if (!seat) return;
		this._petalBurst(e.x, e.y - seat.h * seat.scale * 0.6, c.count);
	}

	_petalBurst(x, y, n) {
		for (let i = 0; i < n && this.petals.length < 60; i++) {
			const p = this._newPetal(false);
			p.x = x + (Math.random() - 0.5) * 30;
			p.y = y;
			p.vy = -(1.5 + Math.random() * 1.5);
			p.life = 28 + Math.random() * 14;
			this.petals.push(p);
		}
	}

	// ==========================================
	// RITUALS
	// ==========================================

	_ritual(c) {
		const now = this._now();
		const e = this.entities.get(c.id);
		if (e) e.activeUntil = now + 8000;

		if (c.kind === "plain") {
			if (e) e.bowAt = now;
			return;
		}
		if (c.kind === "strike") {
			this._strike(c, now);
			return;
		}
		this._enqueue(c, now);
	}

	/** The wooden fish: no walk, the whole hall bows. */
	_strike(c, now) {
		this.cue("woodfish", { count: c.count });
		if (now - this.waveAt > 400) this.waveAt = now;
		const { y } = this.cfg.altar.labels.strike;
		this._floatText(`+${c.merit} Công Đức`, this.cfg.stage.width - 190, y - 20, "#ffd54f");
	}

	_enqueue(c, now) {
		if (this.hallMode === "crowd") {
			this._crowdBegin(c, now);
			return;
		}
		if (!this.actor || (this.actor.ended && !this.queue.length)) {
			this._begin(c, now);
			return;
		}
		if (!this.actor.ended && this.queue.length >= this.cfg.ritual.queueMax) {
			// Full: the weakest waiting ritual makes way for a stronger one.
			let weakest = 0;
			for (let i = 1; i < this.queue.length; i++) {
				if (ACTOR_PRIORITY[this.queue[i].kind] < ACTOR_PRIORITY[this.queue[weakest].kind]) weakest = i;
			}
			if (ACTOR_PRIORITY[c.kind] <= ACTOR_PRIORITY[this.queue[weakest].kind]) return;
			this.queue.splice(weakest, 1);
		}
		this.queue.push(c);
	}

	_begin(c, now) {
		const tl = ritualTimeline({ walk: c.kind !== "bell" }, this.cfg);
		const speed = 1 + this.cfg.ritual.queueSpeedup * Math.min(2, this.queue.length);

		this.actor = {
			c,
			start: now,
			tl,
			speed,
			ended: false,
			endedAt: 0,
			tagText: this._tagText(c),
			tag: null,
			bubble: this._wishBubble(c),
			laneWalk: 0,
			laneKneel: 0,
			depth: 0,
			sway: 0,
			phase: 0,
			linger: this.cfg.ritual.lingerMs,
		};
		this.actor.tag = this._actorTag(c, this.actor.tagText);

		this._after(700, () => {
			if (this.actor && this.actor.c === c) this.actor.tag = this._actorTag(c, this.actor.tagText);
		});

		this._startEffects(c, now);
	}

	/**
	 * Crowd mode: this ritual walks up now, alongside whoever is already on the
	 * carpet, in a random lane at a random pace. When the carpet is full the
	 * weakest ritual makes way for a stronger one, as the queue does in orderly mode.
	 */
	_crowdBegin(c, now) {
		const cw = this.cfg.crowd;
		if (this.walkers.length >= cw.maxWalkers) {
			let weakest = 0;
			for (let i = 1; i < this.walkers.length; i++) {
				if (ACTOR_PRIORITY[this.walkers[i].c.kind] < ACTOR_PRIORITY[this.walkers[weakest].c.kind]) weakest = i;
			}
			if (ACTOR_PRIORITY[c.kind] <= ACTOR_PRIORITY[this.walkers[weakest].c.kind]) {
				// No room on the carpet: the viewer still earned it, and the
				// effects (sound, scroll, banner) still play.
				this._startEffects(c, now);
				return;
			}
			this.walkers.splice(weakest, 1);
		}

		const rnd = Math.random;
		const w = {
			c,
			start: now,
			tl: ritualTimeline({ walk: c.kind !== "bell" }, this.cfg),
			speed: cw.speedMin + rnd() * (cw.speedMax - cw.speedMin),
			ended: false,
			endedAt: 0,
			tagText: this._tagText(c),
			tag: null,
			bubble: null,
			laneWalk: (rnd() * 2 - 1) * cw.laneWalk,
			laneKneel: (rnd() * 2 - 1) * cw.laneKneel,
			depth: rnd() * cw.depth,
			sway: cw.sway,
			phase: rnd() * TWO_PI,
			linger: cw.lingerMs,
		};
		w.tag = this._actorTag(c, w.tagText);
		// A bubble per walker would bury the carpet in text: only the newest speaks.
		for (const o of this.walkers) o.bubble = null;
		w.bubble = this._wishBubble(c);
		this.walkers.push(w);

		this._after(700, () => {
			if (this.walkers.includes(w)) w.tag = this._actorTag(c, w.tagText);
		});
		this._startEffects(c, now);
	}

	/** What a ritual does on the altar itself: light, sound, particles, scroll, banner. */
	_startEffects(c, now) {
		this.notice = { name: c.name, total: c.total };
		this._hudDirty = true;

		this.flareUntil = now + 3600;
		this.beamUntil = now + 4500;
		const b = this.cfg.altar.bell;
		this._waves(b.x, 260, 2);

		const burner = this.cfg.altar.burner;
		const mid = this.cfg.carpet.x;
		const float = (y, color) => this._floatText(`+${c.merit} Công Đức`, mid, y, color);

		switch (c.kind) {
			case "incense":
				this.cue("chime");
				this._burst(burner.x, burner.y, 18);
				float(860, "#ffe082");
				break;
			case "prayer":
				this.cue("chime");
				this._addScroll(c, now);
				float(920, "#ffb74d");
				break;
			case "offering":
				this.cue("chime");
				this.cue("bell", { intensity: 0.85 });
				this._burst(burner.x, burner.y, 18);
				float(840, "#fff3b0");
				break;
			case "grand":
				this.cue("bell", { intensity: 1.2 });
				this._after(900, () => this.cue("bell", { intensity: 1.1 }));
				this._grand(c, now);
				float(840, "#fff3b0");
				break;
			case "bell":
				this.cue("bell", { intensity: 1 });
				this.waveAt = now;
				this._waves(b.x, b.y, 4);
				this._floatText(`+${c.merit} Công Đức`, 190, 935, "#fff3b0");
				break;
			case "fortune":
				this.cue("shake");
				this.shakeUntil = now + this.cfg.fortune.shakeMs;
				this._after(this.cfg.fortune.shakeMs, () => this._showFortune(c));
				break;
		}
	}

	_after(ms, fn) {
		this.timers.push({ at: this._now() + ms, fn });
	}

	_tagText(c) {
		switch (c.kind) {
			case "incense":
				return `🔥 Dâng ${c.sticks} nén hương (+${c.merit} CĐ)`;
			case "prayer":
				return `🏮 Cầu phúc (+${c.merit} CĐ)`;
			case "bell":
				return `🔔 Thỉnh Đại Hồng Chung (+${c.merit} CĐ)`;
			case "offering":
				return `🪷 Dâng ${c.giftName} (+${c.merit} CĐ)`;
			case "grand":
				return `🐉 ${c.giftName} (+${c.merit} CĐ)`;
			case "fortune":
				return "🎋 Đang xin xăm…";
			default:
				return "✨ Dâng hương cầu an";
		}
	}

	/** Name tag under the actor: avatar, name, and what they are doing. */
	_actorTag(c, sub) {
		const probe = makeCanvas(4, 4).getContext("2d");
		probe.font = `800 14.5px ${SANS}`;
		const name = fitText(probe, c.name, 135);
		const nameW = probe.measureText(name).width;
		probe.font = `700 11.5px ${SANS}`;
		const subText = fitText(probe, sub, 230);
		const subW = probe.measureText(subText).width;

		const textW = Math.max(nameW, subW);
		const w = 6 + 30 + 8 + textW + 15;
		const h = 42;
		const canvas = makeCanvas(w + 4, h + 4);
		const ctx = canvas.getContext("2d");

		pillPath(ctx, 2, 2, w, h);
		ctx.fillStyle = "rgba(16,6,4,0.94)";
		ctx.fill();
		ctx.strokeStyle = GOLD_BRIGHT;
		ctx.lineWidth = 2;
		ctx.stroke();

		this._avatarCircle(ctx, c.avatar, c.name, 2 + 6 + 15, 2 + h / 2, 15);

		ctx.textBaseline = "alphabetic";
		ctx.textAlign = "left";
		ctx.fillStyle = "#ffffff";
		ctx.font = `800 14.5px ${SANS}`;
		ctx.fillText(name, 2 + 6 + 30 + 8, 2 + 18);
		ctx.fillStyle = GOLD_BRIGHT;
		ctx.font = `700 11.5px ${SANS}`;
		ctx.fillText(subText, 2 + 6 + 30 + 8, 2 + 33);
		return canvas;
	}

	_wishBubble(c) {
		const text = `“${c.text || DEFAULT_WISH[c.kind] || ""}”`;
		const probe = makeCanvas(4, 4).getContext("2d");
		probe.font = `600 14.5px ${SANS}`;
		const shown = fitText(probe, text, 312);
		const w = probe.measureText(shown).width + 28;
		const h = 30;
		const canvas = makeCanvas(w + 4, h + 4);
		const ctx = canvas.getContext("2d");
		pillPath(ctx, 2, 2, w, h, 14);
		ctx.fillStyle = "rgba(18,4,3,0.92)";
		ctx.fill();
		ctx.strokeStyle = GOLD;
		ctx.lineWidth = 1.5;
		ctx.stroke();
		ctx.fillStyle = GOLD_BRIGHT;
		ctx.font = `600 14.5px ${SANS}`;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(shown, 2 + w / 2, 2 + h / 2 + 1);
		return canvas;
	}

	/** A circular avatar, or the viewer's initial when there is no picture yet. */
	_avatarCircle(ctx, url, name, cx, cy, r) {
		const img = this._avatar(url);
		ctx.save();
		ctx.beginPath();
		ctx.arc(cx, cy, r, 0, TWO_PI);
		ctx.closePath();
		ctx.clip();
		if (img && img.complete && img.naturalWidth > 0) {
			ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
		} else {
			ctx.fillStyle = "#4f100a";
			ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
			ctx.fillStyle = GOLD_BRIGHT;
			ctx.font = `800 ${Math.round(r * 0.95)}px ${SANS}`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillText(String(name || "🙏").trim().slice(0, 1).toUpperCase(), cx, cy + 1);
		}
		ctx.restore();
		ctx.strokeStyle = GOLD_BRIGHT;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.arc(cx, cy, r, 0, TWO_PI);
		ctx.stroke();
	}

	// ==========================================
	// SCROLLS, FORTUNE, GRAND CEREMONY
	// ==========================================

	_addScroll(c, now) {
		const s = this.cfg.scroll;
		const w = s.width;
		const probe = makeCanvas(4, 4).getContext("2d");
		probe.font = `500 15px ${SANS}`;
		const lines = wrapText(probe, `“${c.text || DEFAULT_WISH.prayer}”`, w - 30, 2);
		const h = 12 + 16 + 4 + 20 + 4 + lines.length * 20 + 14;

		const canvas = makeCanvas(w + 4, h + 4);
		const ctx = canvas.getContext("2d");
		pillPath(ctx, 2, 2, w, h, 16);
		ctx.fillStyle = "rgba(98,18,12,0.94)";
		ctx.fill();
		ctx.strokeStyle = GOLD_BRIGHT;
		ctx.lineWidth = 2;
		ctx.stroke();

		ctx.textAlign = "left";
		ctx.textBaseline = "alphabetic";
		ctx.fillStyle = GOLD_BRIGHT;
		ctx.font = `800 13px ${SANS}`;
		ctx.fillText("🏮 SỚ CẦU AN", 2 + 15, 2 + 12 + 13);
		ctx.fillStyle = "#fff";
		ctx.font = `800 17px ${SANS}`;
		ctx.fillText(fitText(ctx, `🙏 ${c.name}`, w - 30), 2 + 15, 2 + 12 + 13 + 4 + 18);
		ctx.fillStyle = "#ffe8a3";
		ctx.font = `500 15px ${SANS}`;
		lines.forEach((l, i) => ctx.fillText(l, 2 + 15, 2 + 12 + 13 + 4 + 18 + 6 + (i + 1) * 20 - 4));

		this.scrolls.push({
			canvas,
			x: 80 + Math.random() * (this.cfg.stage.width - 80 - w - 80 + 1),
			born: now,
			ms: s.riseMs,
			h,
		});
		if (this.scrolls.length > s.maxVisible) this.scrolls.shift();
	}

	_showFortune(c) {
		if (this.fortune) {
			if (this.fortuneQueue.length < this.cfg.fortune.queueMax) this.fortuneQueue.push(c);
			return;
		}
		const now = this._now();
		this.fortune = { c, canvas: this._fortuneCard(c), start: now };
		this.cue("chime");
		const who = this.actor?.c === c ? this.actor : this.walkers.find((w) => w.c === c);
		if (who) {
			who.tagText = `🎋 Quẻ số ${c.fortune.number} (${c.fortune.rank})`;
			who.tag = this._actorTag(c, who.tagText);
		}
	}

	/** The paper card, 780px wide, as the sample's "tờ giải quẻ". */
	_fortuneCard(c) {
		const f = c.fortune;
		const W = 780;
		const padX = 42;
		const inner = W - padX * 2;
		const probe = makeCanvas(4, 4).getContext("2d");

		probe.font = `900 35px ${SERIF}`;
		const title = wrapText(probe, `Quẻ Số ${f.number} — ${f.title}`, inner, 3);
		probe.font = `700 26px ${SERIF}`;
		const poem = f.poem.split("\n").flatMap((l) => wrapText(probe, l, inner - 40, 2));
		probe.font = `600 21px ${SANS}`;
		const meaning = wrapText(probe, `Lời bàn: ${f.meaning}`, inner, 5);

		const badgeH = 40;
		const titleH = title.length * 42;
		const devoteeH = 30;
		const poemH = poem.length * 40 + 36;
		const meaningH = meaning.length * 31;
		const H = 34 + badgeH + 14 + titleH + 8 + devoteeH + 18 + poemH + 18 + meaningH + 34;

		const canvas = makeCanvas(W + 16, H + 16);
		const ctx = canvas.getContext("2d");
		const o = 8;

		// Gold outline, red border, paper.
		pillPath(ctx, o - 3, o - 3, W + 6, H + 6, 27);
		ctx.strokeStyle = GOLD;
		ctx.lineWidth = 3;
		ctx.stroke();
		pillPath(ctx, o, o, W, H, 24);
		const paper = ctx.createLinearGradient(0, o, 0, o + H);
		paper.addColorStop(0, "#fff5dc");
		paper.addColorStop(1, "#f5deb3");
		ctx.fillStyle = paper;
		ctx.fill();
		ctx.strokeStyle = "#8c1812";
		ctx.lineWidth = 6;
		ctx.stroke();

		ctx.textAlign = "center";
		ctx.textBaseline = "alphabetic";
		let y = o + 34;

		// Rank badge
		ctx.font = `800 22px ${SANS}`;
		const rank = f.rank.toUpperCase();
		const bw = ctx.measureText(rank).width + 48;
		pillPath(ctx, o + W / 2 - bw / 2, y, bw, badgeH);
		ctx.fillStyle = "#8c1812";
		ctx.fill();
		ctx.fillStyle = GOLD_BRIGHT;
		ctx.fillText(rank, o + W / 2, y + 28);
		y += badgeH + 14;

		ctx.font = `900 35px ${SERIF}`;
		ctx.fillStyle = "#6b0f0a";
		for (const l of title) {
			y += 36;
			ctx.fillText(l, o + W / 2, y);
			y += 6;
		}
		y += 8;

		ctx.font = `700 22px ${SANS}`;
		ctx.fillStyle = "#8c2d19";
		ctx.fillText(fitText(ctx, `Thí chủ cầu quẻ: ${c.name}`, inner), o + W / 2, y + 22);
		y += devoteeH + 18;

		// Poem: tinted band with dashed rules.
		ctx.fillStyle = "rgba(140,24,18,0.08)";
		ctx.fillRect(o + padX - 20, y, inner + 40, poemH);
		ctx.strokeStyle = "rgba(140,24,18,0.35)";
		ctx.lineWidth = 2;
		ctx.setLineDash([6, 5]);
		ctx.beginPath();
		ctx.moveTo(o + padX - 20, y);
		ctx.lineTo(o + padX + inner + 20, y);
		ctx.moveTo(o + padX - 20, y + poemH);
		ctx.lineTo(o + padX + inner + 20, y + poemH);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.font = `700 26px ${SERIF}`;
		ctx.fillStyle = "#2b0705";
		poem.forEach((l, i) => ctx.fillText(l, o + W / 2, y + 18 + 28 + i * 40 - 4));
		y += poemH + 18;

		ctx.font = `600 21px ${SANS}`;
		ctx.fillStyle = "#3d120d";
		meaning.forEach((l, i) => ctx.fillText(l, o + W / 2, y + 22 + i * 31));

		return canvas;
	}

	_grand(c, now) {
		const g = this.cfg.grand;
		for (let i = 0; i < g.petals && this.petals.length < 80; i++) this.petals.push(this._newPetal(false));
		const b = this.cfg.altar.bell;
		for (let i = 0; i < g.burst && this.bursts.length < 200; i++) {
			const angle = (TWO_PI * i) / g.burst;
			const speed = 3.5 + Math.random() * 7.5;
			this.bursts.push({
				x: b.x,
				y: b.y,
				vx: Math.cos(angle) * speed,
				vy: Math.sin(angle) * speed,
				r: 3 + Math.random() * 3.5,
				alpha: 1,
				decay: 0.022 + Math.random() * 0.015,
				color: i % 3 === 0 ? "#fff3b0" : i % 3 === 1 ? "#ffb703" : "#ff7aa2",
			});
		}
		this.waveAt = now;

		// Banner, pre-rendered once.
		const W = 860;
		const H = 128;
		const canvas = makeCanvas(W + 8, H + 8);
		const ctx = canvas.getContext("2d");
		pillPath(ctx, 4, 4, W, H, 24);
		const grad = ctx.createLinearGradient(4, 4, W, H);
		grad.addColorStop(0, "#6e0f0a");
		grad.addColorStop(0.5, "#a31c14");
		grad.addColorStop(1, "#520906");
		ctx.fillStyle = grad;
		ctx.fill();
		ctx.strokeStyle = "#fff099";
		ctx.lineWidth = 4;
		ctx.stroke();

		ctx.textAlign = "center";
		ctx.textBaseline = "alphabetic";
		ctx.fillStyle = "#fff3b0";
		ctx.font = `900 36px ${SERIF}`;
		ctx.fillText(fitText(ctx, `🐉 ${String(c.giftName).toUpperCase()} 🐉`, W - 60), 4 + W / 2, 4 + 52);
		ctx.fillStyle = "#ffffff";
		ctx.font = `700 24px ${SANS}`;
		ctx.fillText(fitText(ctx, `Đại Thí Chủ ${c.name} • Công Đức Vô Lượng (+${fmt(c.merit)} CĐ)`, W - 60), 4 + W / 2, 4 + 94);

		this.banner = { canvas, start: now, ms: g.bannerMs };
	}

	/** @param {string} type @param {Object} [extra] */
	cue(type, extra = {}) {
		if (this.onCue) {
			try {
				this.onCue({ type, ...extra });
			} catch (e) {
				console.warn("[temple] cue handler failed", e);
			}
		}
	}

	// ==========================================
	// PARTICLES
	// ==========================================

	_burst(x, y, n) {
		for (let i = 0; i < n && this.bursts.length < 200; i++) {
			const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.1;
			const speed = 2.5 + Math.random() * 5;
			this.bursts.push({
				x,
				y,
				vx: Math.cos(angle) * speed,
				vy: Math.sin(angle) * speed,
				r: 2.5 + Math.random() * 3,
				alpha: 1,
				decay: 0.035 + Math.random() * 0.02,
				color: i % 2 === 0 ? "#ffdf85" : "#ff9e44",
			});
		}
	}

	_waves(x, y, count) {
		for (let i = 0; i < Math.min(count, 2) && this.waves.length < 8; i++) {
			this.waves.push({ x, y, radius: 34 + i * 24, max: 420 + i * 50, alpha: 0.72 - i * 0.16, width: 3 - i * 0.6 });
		}
	}

	_floatText(text, x, y, color) {
		if (this.floats.length >= this.cfg.floatText.max) this.floats.shift();
		this.floats.push({ text, x: x + (Math.random() - 0.5) * 36, y, alpha: 1, color });
	}

	/** Incense sticks: where each stands, and where its tip is for the smoke. */
	_layoutSticks() {
		const { burner } = this.cfg.altar;
		const n = Math.max(3, Math.min(this.cfg.incense.drawMax, this.stickCount));
		this.sticks = [];
		for (let i = 0; i < n; i++) {
			const spread = n === 1 ? 0 : (i / (n - 1) - 0.5) * 2;
			const baseX = burner.x + spread * 28 + Math.sin(i * 2.1) * 2;
			const len = 76 + (i % 3) * 6;
			const angle = ((spread * 12 + Math.cos(i * 1.5) * 1.5) * Math.PI) / 180;
			this.sticks.push({
				x: baseX,
				y: burner.y,
				tipX: baseX + Math.sin(angle) * len,
				tipY: burner.y - Math.cos(angle) * len,
				angle,
				len,
			});
		}
	}

	// ==========================================
	// UPDATE
	// ==========================================

	_update(t) {
		const dt = this._lastT === undefined ? TICK_MS : t - this._lastT;
		this._lastT = t;
		// Particle constants are per 30fps tick; clamp so a stall resumes
		// instead of teleporting everything.
		const k = clamp(dt / TICK_MS, 0, 4);
		if (!this._startedAt) this._startedAt = t;
		this._time += 0.035 * k;
		const now = this._now();

		// Deferred work (a second bell, the fortune card).
		for (let i = this.timers.length - 1; i >= 0; i--) {
			if (this.timers[i].at <= now) {
				const { fn } = this.timers.splice(i, 1)[0];
				fn();
			}
		}

		this.flare += ((this.flareUntil > now ? 1 : 0) - this.flare) * Math.min(1, 0.12 * k);
		this.beam += ((this.beamUntil > now ? 1 : 0) - this.beam) * Math.min(1, 0.12 * k);

		this._updateEntities(k, now);
		this._updateActor(now);
		this._updateWalkers(now);
		this._updateFortune(now);
		this._updateParticles(k);

		this.scrolls = this.scrolls.filter((s) => now - s.born < s.ms);
		if (this.banner && now - this.banner.start >= this.banner.ms) this.banner = null;
		this._capWelcomes(now);
	}

	_updateEntities(k, now) {
		const glide = Math.min(1, 0.18 * k);
		for (const e of this.entities.values()) {
			if (!e.placed) continue;
			e.x += (e.tx - e.x) * glide;
			e.y += (e.ty - e.y) * glide;
			if (Math.abs(e.tx - e.x) < 0.3) e.x = e.tx;
			if (Math.abs(e.ty - e.y) < 0.3) e.y = e.ty;
			if (e.alpha < 1) e.alpha = Math.min(1, e.alpha + 0.06 * k);
		}
	}

	_updateActor(now) {
		const a = this.actor;
		if (!a) return;

		const elapsed = (now - a.start) * a.speed;
		if (!a.ended && elapsed >= a.tl.durationMs) {
			a.ended = true;
			a.endedAt = now;
		}

		if (a.ended) {
			// Next in line takes over at once; otherwise linger, then fade away.
			if (this.queue.length) {
				this._begin(this.queue.shift(), now);
			} else if (now - a.endedAt > this.cfg.ritual.lingerMs + 600) {
				this.actor = null;
			}
		}
	}

	_updateWalkers(now) {
		for (let i = this.walkers.length - 1; i >= 0; i--) {
			const w = this.walkers[i];
			if (!w.ended && (now - w.start) * w.speed >= w.tl.durationMs) {
				w.ended = true;
				w.endedAt = now;
			}
			if (w.ended && now - w.endedAt > w.linger + 600) this.walkers.splice(i, 1);
		}
	}

	_updateFortune(now) {
		const f = this.fortune;
		if (!f) return;
		const { holdMs, fadeMs } = this.cfg.fortune;
		if (now - f.start < holdMs + fadeMs * 2) return;
		this.fortune = null;
		const next = this.fortuneQueue.shift();
		if (next) this._showFortune(next);
	}

	_updateParticles(k) {
		const { width, height } = this.cfg.stage;
		const ceiling = this.cfg.altar.smokeCeiling;

		if (this.showStage) {
			for (const sp of this.sparks) {
				sp.y += sp.vy * k;
				sp.x += (sp.vx + Math.sin(this._time + sp.phase) * 0.4) * k;
				if (sp.y < -20) {
					sp.y = height + 15;
					sp.x = Math.random() * width;
				}
			}
		}

		// Smoke rises from the tips of lit sticks.
		if (this.sticks.length && this.smoke.length < 22 && Math.random() < 0.45 * Math.min(1, k)) {
			const tip = this.sticks[Math.floor(Math.random() * this.sticks.length)];
			this.smoke.push({
				x: tip.tipX + (Math.random() - 0.5) * 6,
				y: tip.tipY,
				vx: (Math.random() - 0.5) * 0.25,
				vy: -(2.4 + Math.random()),
				r0: 8 + Math.random() * 5,
				r1: 28 + Math.random() * 16,
				alpha: 0.24 + Math.random() * 0.1,
				age: 0,
				maxAge: 68 + Math.random() * 25,
				seed: Math.random() * 50,
			});
		}
		for (let i = this.smoke.length - 1; i >= 0; i--) {
			const p = this.smoke[i];
			p.age += k;
			if (p.age >= p.maxAge || p.y < ceiling) {
				this.smoke.splice(i, 1);
				continue;
			}
			const progress = p.age / p.maxAge;
			const curl = Math.sin(this._time * 1.5 + p.seed + p.y * 0.014) * 0.55;
			p.x += (p.vx + curl * (0.3 + progress * 0.5)) * k;
			p.y += p.vy * k;
		}

		for (let i = this.petals.length - 1; i >= 0; i--) {
			const p = this.petals[i];
			if (p.life !== undefined) {
				// A petal lifted by a like: rises, slows, then falls like the rest.
				p.life -= k;
				p.vy += 0.09 * k;
				if (p.life <= 0) delete p.life;
			}
			p.y += p.vy * k;
			p.x += (p.vx + Math.sin(this._time + p.sway) * 0.7) * k;
			p.rot += p.vrot * k;
			if (p.y > height + 35) {
				// Ambient petals recycle at the top; extras (likes, grand) are dropped.
				if (i >= AMBIENT_PETALS) this.petals.splice(i, 1);
				else Object.assign(p, this._newPetal(false));
			}
		}

		for (let i = this.waves.length - 1; i >= 0; i--) {
			const w = this.waves[i];
			w.radius += 10.5 * k;
			w.alpha *= 0.94 ** k;
			if (w.radius >= w.max || w.alpha < 0.03) this.waves.splice(i, 1);
		}

		for (let i = this.bursts.length - 1; i >= 0; i--) {
			const b = this.bursts[i];
			b.x += b.vx * k;
			b.y += b.vy * k;
			b.vy += 0.08 * k;
			b.alpha -= b.decay * k;
			if (b.alpha <= 0) this.bursts.splice(i, 1);
		}

		for (let i = this.floats.length - 1; i >= 0; i--) {
			const f = this.floats[i];
			f.y -= 3.2 * k;
			f.alpha -= 0.032 * k;
			if (f.alpha <= 0) this.floats.splice(i, 1);
		}
	}

	// ==========================================
	// DRAW
	// ==========================================

	_draw(t) {
		const { ctx } = this;
		const now = this._now();
		const { width, height } = this.cfg.stage;
		ctx.clearRect(0, 0, width, height);

		if (this.showStage) {
			this._drawStage(t);
			this._drawBurner(t);
		}
		this._drawLabels(now);
		this._drawHall(now);
		this._drawActors(now);
		this._drawScrolls(now);
		this._drawParticles();
		if (this.showHud) this._drawHud();
		this._drawBanner(now);
		this._drawHint(t);
		this._drawFortune(now);
	}

	_drawStage(t) {
		const { ctx } = this;
		const { width, height } = this.cfg.stage;
		const { halo, beam, handGlow } = this.cfg.altar;

		if (this.stageImg.complete && this.stageImg.naturalWidth > 0) {
			ctx.drawImage(this.stageImg, 0, 0, width, height);
		} else {
			ctx.fillStyle = "#120403";
			ctx.fillRect(0, 0, width, height);
		}

		// Halo: rays and two wheels turning against each other. Slow, so the
		// rotation is cheap to hold at 30fps.
		const flare = this.flare;
		ctx.save();
		ctx.translate(halo.x, halo.y);
		ctx.scale(1 + 0.06 * flare, 1 + 0.06 * flare);
		ctx.globalAlpha = 0.78 + 0.22 * flare;
		const s = halo.size / 2;
		ctx.save();
		ctx.rotate((t / 60000) * TWO_PI);
		ctx.drawImage(this._rays, -s, -s);
		ctx.restore();
		ctx.save();
		ctx.rotate((t / 72000) * TWO_PI);
		ctx.drawImage(this._wheelOuter, -s, -s);
		ctx.restore();
		ctx.save();
		ctx.rotate(-(t / 48000) * TWO_PI);
		ctx.drawImage(this._wheelInner, -s, -s);
		ctx.restore();
		ctx.restore();

		ctx.save();
		ctx.globalAlpha = 0.8 + 0.2 * flare;
		const gs = 1 + 0.4 * flare;
		ctx.drawImage(this._handGlow, handGlow.x - (handGlow.w * gs) / 2, handGlow.y - (handGlow.h * gs) / 2, handGlow.w * gs, handGlow.h * gs);
		ctx.restore();

		ctx.save();
		ctx.globalAlpha = 0.65 + 0.35 * this.beam;
		const bw = beam.w * (1 + 0.35 * this.beam);
		ctx.drawImage(this._beam, beam.x - bw / 2, beam.y, bw, beam.h);
		ctx.restore();

		// Ambient gold dust.
		for (const sp of this.sparks) {
			ctx.globalAlpha = sp.alpha * (0.55 + 0.45 * Math.sin(this._time * 2 + sp.phase));
			ctx.drawImage(this._sparkSprite, sp.x - sp.size / 2, sp.y - sp.size / 2, sp.size, sp.size);
		}
		ctx.globalAlpha = 1;
	}

	_drawBurner(t) {
		const { ctx } = this;
		for (const s of this.sticks) {
			ctx.save();
			ctx.translate(s.x, s.y);
			ctx.rotate(s.angle);
			ctx.drawImage(this._stickSprite, -1.75, -s.len, 3.5, s.len);
			ctx.restore();
		}
		for (let i = 0; i < this.sticks.length; i++) {
			const s = this.sticks[i];
			ctx.globalAlpha = 0.65 + 0.35 * Math.sin(t * 0.006 + i * 1.3);
			ctx.fillStyle = "#ff6d00";
			ctx.strokeStyle = "#ffe082";
			ctx.lineWidth = 1.5;
			ctx.beginPath();
			ctx.arc(s.tipX, s.tipY, 3.5, 0, TWO_PI);
			ctx.fill();
			ctx.stroke();
		}
		ctx.globalAlpha = 1;
	}

	/** The three instruments, as small tags beside the altar. */
	_buildLabels() {
		const pill = (text) => {
			const probe = makeCanvas(4, 4).getContext("2d");
			probe.font = `700 14px ${SANS}`;
			const w = probe.measureText(text).width + 26;
			const h = 32;
			const c = makeCanvas(w + 4, h + 4);
			const ctx = c.getContext("2d");
			pillPath(ctx, 2, 2, w, h);
			ctx.fillStyle = "rgba(20,5,3,0.88)";
			ctx.fill();
			ctx.strokeStyle = "rgba(244,193,80,0.65)";
			ctx.lineWidth = 1.5;
			ctx.stroke();
			ctx.fillStyle = GOLD_BRIGHT;
			ctx.font = `700 14px ${SANS}`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillText(text, 2 + w / 2, 2 + h / 2 + 1);
			return c;
		};
		this._pill = pill;
		this._labels.bell = pill("🔔 Thỉnh Chuông");
		this._labels.fortune = pill("🎋 Xin Xăm");
		this._labels.strikeText = `🪵 Gõ Mõ (${fmt(this.board.totals.strikes)})`;
		this._labels.strike = pill(this._labels.strikeText);
	}

	_drawLabels(now) {
		const text = `🪵 Gõ Mõ (${fmt(this.board.totals.strikes)})`;
		if (text !== this._labels.strikeText) {
			this._labels.strikeText = text;
			this._labels.strike = this._pill(text);
		}

		const { ctx } = this;
		const { labels } = this.cfg.altar;
		const W = this.cfg.stage.width;
		const bell = this._labels.bell;
		const strike = this._labels.strike;
		const fortune = this._labels.fortune;

		ctx.drawImage(bell, labels.bell.x - 2, labels.bell.y - 2);
		ctx.drawImage(strike, W - labels.strike.x - strike.width + 2, labels.strike.y - 2);

		ctx.save();
		const cx = W - labels.fortune.x - fortune.width / 2 + 2;
		const cy = labels.fortune.y + fortune.height / 2 - 2;
		ctx.translate(cx, cy);
		if (this.shakeUntil > now) ctx.rotate(Math.sin(now * 0.05) * 0.1);
		ctx.drawImage(fortune, -fortune.width / 2, -fortune.height / 2);
		ctx.restore();
	}

	// ----- hall ---------------------------------------------------------

	_drawHall(now) {
		const { ctx } = this;
		const seats = this.seatPos;
		const crowd = this.hallMode === "crowd";
		const ambient = this.showStage && this.cfg.ambientDevotees;

		for (const i of this.paintOrder) {
			const seat = seats[i];
			const e = this.slotOwner[i];

			if (e && e.placed) {
				this._drawViewer(ctx, e, seat, i, now);
			} else if (ambient && seat.kind === "hall") {
				const pose = this._wavePose(i, now);
				const sway = crowd ? Math.sin(now * 0.0016 + i * 1.7) * 3 : 0;
				this._drawSprite(ctx, pose, seat.x + sway, seat.y - 12, seat.w * seat.scale, seat.h * seat.scale, 1, Math.sin(now * 0.0012 + i * 0.9) * (crowd ? 0.022 : 0.012));
			}
		}
	}

	_wavePose(slot, now) {
		if (now - this.waveAt > 1200) return "kneel";
		const delay = this.waveDelay.get(slot);
		if (delay === undefined) return "kneel";
		return wavePoseAt(now - this.waveAt - delay);
	}

	_drawViewer(ctx, e, seat, slot, now) {
		const w = seat.w * seat.scale;
		const h = seat.h * seat.scale;
		const feet = e.y - 12;

		const ownBow = now - e.bowAt < 800 ? wavePoseAt(now - e.bowAt) : "kneel";
		const pose = ownBow !== "kneel" ? ownBow : this._wavePose(slot, now);
		const tier = this.tierForCoins(e.coins ?? 0);

		if (tier.glow || tier.aura || e.glowUntil > now) {
			const s = 170 * seat.scale;
			ctx.globalAlpha = e.alpha * (e.glowUntil > now ? 1 : 0.7);
			ctx.drawImage(this._glow, e.x - s / 2, feet - h * 0.55 - s / 2, s, s);
		}

		const crowd = this.hallMode === "crowd";
		const sway = crowd ? Math.sin(now * 0.0016 + e.phase * 3) * 3 : 0;
		this._drawSprite(ctx, pose, e.x + sway, feet, w, h, e.alpha, Math.sin(now * 0.0012 + e.phase) * (crowd ? 0.022 : 0.012));

		if (e.welcomeUntil > now) {
			ctx.save();
			ctx.translate(e.x, feet - h * 0.5);
			ctx.globalAlpha = e.alpha;
			this._drawWelcome(e, seat.scale * 1.4, now);
			ctx.restore();
		}

		const showTag = seat.labeled || e.welcomeUntil > now || e.activeUntil > now;
		if (showTag) {
			const badge = this._badgeFor(e, seat, slot, now);
			ctx.globalAlpha = e.alpha;
			ctx.drawImage(badge, e.x - badge.width / 2, feet - badge.height / 2);
		}

		if (e.bubbleUntil > now) this._drawChatBubble(ctx, e, feet - h - 6);
		ctx.globalAlpha = 1;
	}

	/** Draw one sprite frame, contained in a w×h box and anchored at its feet. */
	_drawSprite(ctx, pose, cx, feet, w, h, alpha = 1, breathe = 0) {
		const img = this.poses[pose] ?? this.poses.kneel;
		if (!img || !img.complete || !img.naturalWidth) return;
		const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
		const dw = img.naturalWidth * s;
		const dh = img.naturalHeight * s;
		ctx.globalAlpha = alpha;
		ctx.save();
		ctx.translate(cx, feet);
		if (breathe) ctx.scale(1, 1 + breathe);
		ctx.drawImage(img, -dw / 2, -dh, dw, dh);
		ctx.restore();
		ctx.globalAlpha = 1;
	}

	/**
	 * The name tag under a viewer. Rebuilt only when one of its inputs changes;
	 * otherwise the same canvas is blitted, so 46 tags cost 46 drawImage calls.
	 */
	_badgeFor(e, seat, slot, now) {
		const cushion = seat.kind === "cushion";
		const rank = cushion ? slot + 1 : 0;
		const hot = e.welcomeUntil > now;
		const tier = this.tierForCoins(e.coins ?? 0);
		const gold = !!(tier.glow || tier.aura);
		const img = e.image;
		const imgOk = !!(img && img.complete && img.naturalWidth > 0);

		const b = e.badgeKey;
		if (e.badge && b && b.name === e.name && b.rank === rank && b.hot === hot && b.gold === gold && b.imgOk === imgOk) {
			return e.badge;
		}

		e.badgeKey = { name: e.name, rank, hot, gold, imgOk };
		e.badge = this._makeBadge(e, cushion, rank, hot, gold);
		return e.badge;
	}

	_makeBadge(e, cushion, rank, hot, gold) {
		const probe = makeCanvas(4, 4).getContext("2d");
		const fontSize = cushion ? 13 : 11.5;
		const weight = cushion ? 800 : 700;
		probe.font = `${weight} ${fontSize}px ${SANS}`;
		const name = fitText(probe, e.name, cushion ? 92 : 78);
		const nameW = probe.measureText(name).width;

		const lead = cushion ? 20 : 19; // rank disc or avatar
		const padL = cushion ? 4 : 3;
		const padR = cushion ? 10 : 8;
		const gap = cushion ? 5 : 5;
		const w = padL + lead + gap + nameW + padR;
		const h = cushion ? 28 : 24;

		const canvas = makeCanvas(w + 6, h + 6);
		const ctx = canvas.getContext("2d");
		const o = 3;

		pillPath(ctx, o, o, w, h);
		ctx.fillStyle = hot ? "rgba(104,68,8,0.94)" : cushion ? "rgba(14,5,4,0.94)" : "rgba(12,4,3,0.92)";
		ctx.fill();
		ctx.strokeStyle = hot || gold ? GOLD_BRIGHT : cushion ? GOLD : "rgba(244,193,80,0.68)";
		ctx.lineWidth = hot || gold ? 2 : cushion ? 1.5 : 1;
		ctx.stroke();

		const cx = o + padL + lead / 2;
		const cy = o + h / 2;
		if (cushion) {
			ctx.fillStyle = "#e6ac35";
			ctx.beginPath();
			ctx.arc(cx, cy, lead / 2, 0, TWO_PI);
			ctx.fill();
			ctx.fillStyle = "#1b0503";
			ctx.font = `900 12px ${SANS}`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillText(String(rank), cx, cy + 1);
		} else {
			this._avatarCircle(ctx, e.avatar, e.name, cx, cy, lead / 2);
		}

		ctx.fillStyle = cushion ? "#fff" : "#fff6e5";
		ctx.font = `${weight} ${fontSize}px ${SANS}`;
		ctx.textAlign = "left";
		ctx.textBaseline = "middle";
		ctx.fillText(name, o + padL + lead + gap, cy + 1);
		return canvas;
	}

	/** Chat bubble above a devotee, in the temple's red and gold. */
	_drawChatBubble(ctx, e, y) {
		if (e.bubbleFor !== e.bubbleText) {
			const probe = makeCanvas(4, 4).getContext("2d");
			probe.font = `600 14.5px ${SANS}`;
			e.bubbleFor = e.bubbleText;
			e.bubbleShown = fitText(probe, e.bubbleText, 300);
			e.bubbleW = probe.measureText(e.bubbleShown).width + 28;
		}
		// Keep the bubble on the stage: devotees stand at the very edges.
		const half = e.bubbleW / 2;
		const x = clamp(e.x, half + 8, this.cfg.stage.width - half - 8);

		ctx.globalAlpha = e.alpha;
		pillPath(ctx, x - half, y - 30, e.bubbleW, 30, 14);
		ctx.fillStyle = "rgba(18,4,3,0.92)";
		ctx.fill();
		ctx.strokeStyle = GOLD;
		ctx.lineWidth = 1.5;
		ctx.stroke();
		ctx.fillStyle = GOLD_BRIGHT;
		ctx.font = `600 14.5px ${SANS}`;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(e.bubbleShown, x, y - 14);
		ctx.globalAlpha = 1;
	}

	// ----- ritual actor ---------------------------------------------------

	_drawActors(now) {
		if (this.actor) this._drawWalker(this.actor, now);
		if (this.walkers.length) {
			// Far ones first, so a nearer walker overlaps the one behind.
			const order = [...this.walkers].sort((a, b) => this._walkerY(a, now) - this._walkerY(b, now));
			for (const w of order) this._drawWalker(w, now);
		}
	}

	_walkerY(a, now) {
		const c = this.cfg.carpet;
		const elapsed = (now - a.start) * a.speed;
		if (a.ended || a.tl.walkMs <= 0 || elapsed >= a.tl.walkMs) return c.kneelY + a.depth;
		return c.entryY + (c.kneelY + a.depth - c.entryY) * (elapsed / a.tl.walkMs);
	}

	/** One person on the carpet: walking up, kneeling, bowing, lingering, leaving. */
	_drawWalker(a, now) {
		const { ctx } = this;
		const c = this.cfg.carpet;

		const elapsed = (now - a.start) * a.speed;
		let pose;
		let x = c.x + a.laneKneel;
		let y = c.kneelY + a.depth;
		let scale = 1;
		if (a.ended) {
			pose = "kneel";
		} else {
			pose = poseAt(a.tl.steps, elapsed);
			if (a.tl.walkMs > 0 && elapsed < a.tl.walkMs) {
				const p = elapsed / a.tl.walkMs;
				y = c.entryY + (c.kneelY + a.depth - c.entryY) * p;
				scale = c.entryScale + (1 - c.entryScale) * p;
				// Drift from the walking lane to the kneeling spot, wobbling as they go.
				x = c.x + a.laneWalk * (1 - p) + a.laneKneel * p + Math.sin(now * 0.004 + a.phase) * a.sway * (1 - p);
			}
		}

		let alpha = 1;
		if (a.ended) {
			const fadeStart = a.endedAt + a.linger;
			if (now > fadeStart) alpha = clamp(1 - (now - fadeStart) / 600, 0, 1);
		}
		if (alpha <= 0) return;

		const walking = pose === "walk1" || pose === "walk2";
		const w = (walking ? 102 : 126) * scale;
		const h = (walking ? 176 : 162) * scale;

		ctx.globalAlpha = alpha;
		this._drawSprite(ctx, pose, x, y, w, h, alpha);

		const tag = a.tag;
		ctx.globalAlpha = alpha;
		ctx.drawImage(tag, x - tag.width / 2, y - 12 + 4);
		if (a.bubble) ctx.drawImage(a.bubble, x - a.bubble.width / 2, y - 176 * scale - a.bubble.height - 2);
		ctx.globalAlpha = 1;
	}

	// ----- scrolls, particles ------------------------------------------------

	_drawScrolls(now) {
		const { ctx } = this;
		for (const s of this.scrolls) {
			const p = (now - s.born) / s.ms;
			// Rises 1180px, fading in over the first 12% and out at the end.
			const a = p < 0.12 ? p / 0.12 : p > 0.86 ? 0.95 * (1 - (p - 0.86) / 0.14) : 1;
			const sc = p < 0.12 ? 0.85 + (p / 0.12) * 0.15 : 1 - (p - 0.12) * 0.1;
			const bottom = this.cfg.stage.height - 360 + 60 * (1 - Math.min(1, p / 0.12)) - 1180 * Math.max(0, (p - 0.12) / 0.88);
			ctx.save();
			ctx.globalAlpha = clamp(a, 0, 1);
			ctx.translate(s.x + s.canvas.width / 2, bottom);
			ctx.scale(sc, sc);
			ctx.drawImage(s.canvas, -s.canvas.width / 2, -s.canvas.height);
			ctx.restore();
		}
	}

	_drawParticles() {
		const { ctx } = this;

		for (const p of this.smoke) {
			const progress = p.age / p.maxAge;
			const r = p.r0 + (p.r1 - p.r0) * progress;
			ctx.globalAlpha = Math.max(0, Math.sin(progress * Math.PI) * p.alpha * (1 - progress * 0.6));
			ctx.drawImage(this._smokeSprite, p.x - r, p.y - r, r * 2, r * 2);
		}

		ctx.globalAlpha = 1;
		for (let i = 0; i < this.petals.length; i++) {
			// The first nine are the ambient shower. Over a camera feed that is
			// decoration nobody asked for; petals from likes and gifts still draw.
			if (i < AMBIENT_PETALS && !this.showStage) continue;
			const p = this.petals[i];
			ctx.save();
			ctx.translate(p.x, p.y);
			ctx.rotate(p.rot);
			const sz = 28 * p.scale;
			ctx.drawImage(p.gold ? this._petalGold : this._petalPink, -sz / 2, -sz / 2, sz, sz);
			ctx.restore();
		}

		ctx.strokeStyle = "#ffd666";
		for (const w of this.waves) {
			ctx.globalAlpha = w.alpha;
			ctx.lineWidth = w.width;
			ctx.beginPath();
			ctx.arc(w.x, w.y, w.radius, 0, TWO_PI);
			ctx.stroke();
		}

		for (const b of this.bursts) {
			ctx.globalAlpha = Math.max(0, b.alpha);
			ctx.fillStyle = b.color;
			ctx.beginPath();
			ctx.arc(b.x, b.y, b.r, 0, TWO_PI);
			ctx.fill();
		}

		if (this.floats.length) {
			ctx.font = `800 27px ${SANS}`;
			ctx.textAlign = "center";
			ctx.textBaseline = "alphabetic";
			ctx.lineWidth = 4;
			ctx.strokeStyle = "rgba(15,4,2,0.9)";
			for (const f of this.floats) {
				ctx.globalAlpha = Math.max(0, f.alpha);
				ctx.strokeText(f.text, f.x, f.y);
				ctx.fillStyle = f.color;
				ctx.fillText(f.text, f.x, f.y);
			}
		}
		ctx.globalAlpha = 1;
	}

	// ----- HUD ------------------------------------------------------------------

	_drawHud() {
		if (this._hudDirty) {
			this._renderHud();
			this._hudDirty = false;
		}
		const { ctx } = this;
		ctx.drawImage(this._hudTop, 0, 0);
	}

	_renderHud() {
		this._renderTopBar();
	}

	_hudPill(ctx, x, y, w, h, fill, stroke, lw = 1.5, r = h / 2) {
		pillPath(ctx, x, y, w, h, r);
		ctx.fillStyle = fill;
		ctx.fill();
		ctx.strokeStyle = stroke;
		ctx.lineWidth = lw;
		ctx.stroke();
	}

	_renderTopBar() {
		const c = this._hudTop;
		const ctx = c.getContext("2d");
		ctx.clearRect(0, 0, c.width, c.height);
		const guideY = HUD_BOTTOM - GUIDE_H;
		const y = guideY - STATS_GAP - STATS_H;
		const h = STATS_H;

		ctx.font = `600 17px ${SANS}`;
		ctx.textBaseline = "middle";
		ctx.textAlign = "left";

		const t = this.board.totals;
		const stats = `🔥 ${fmt(t.incense)} hương • ✨ ${fmt(t.merit)} CĐ`;
		const sw = ctx.measureText(stats).width + 32;
		this._hudPill(ctx, c.width - HUD_INSET - sw, y, sw, h, "rgba(16,4,3,0.92)", "rgba(244,193,80,0.6)");
		ctx.fillStyle = IVORY;
		ctx.fillText(stats, c.width - HUD_INSET - sw + 16, y + h / 2 + 1);

		// The board grows downward with its rows; sized for a full one, so its
		// lowest possible edge is the same line the guide column rests on.
		const boardMaxH = 12 + 19 + 8 + 6 + this.cfg.hud.boardRows * BOARD_ROW + 12;
		this._renderBoard(ctx, HUD_INSET, HUD_BOTTOM - boardMaxH, BOARD_W);
		this._renderGuide(ctx, c.width - HUD_INSET - GUIDE_W, guideY, GUIDE_W);
	}

	/**
	 * Who just performed a ritual, and the three ways to give. A narrow column
	 * down the right edge, over the pillar and lantern, clear of the Buddha.
	 */
	_renderGuide(ctx, x, y, w) {
		const gold = "rgba(244,193,80,0.65)";

		const noticeH = 58;
		this._hudPill(ctx, x, y, w, noticeH, "rgba(34,10,6,0.94)", gold, 1.5, 14);
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		const n = this.notice;
		if (n) {
			ctx.fillStyle = GOLD_BRIGHT;
			ctx.font = `700 15px ${SANS}`;
			ctx.fillText(fitText(ctx, `💮 ${n.name}`, w - 20), x + w / 2, y + 19);
			ctx.fillStyle = IVORY;
			ctx.font = `800 15px ${SANS}`;
			ctx.fillText(`✨ ${fmt(n.total)} CĐ`, x + w / 2, y + 40);
		} else {
			ctx.fillStyle = GOLD_BRIGHT;
			ctx.font = `600 13px ${SANS}`;
			ctx.fillText("🙏 Bình luận để hành lễ", x + w / 2, y + noticeH / 2 + 1);
		}

		const cardH = 62;
		let cy = y + noticeH + 8;
		for (const card of this.cfg.hud.cards) {
			this._hudPill(ctx, x, cy, w, cardH, "rgba(24,8,5,0.94)", "rgba(244,193,80,0.55)", 1.5, 14);
			ctx.textAlign = "left";
			ctx.textBaseline = "top";
			ctx.fillStyle = MUTED;
			ctx.font = `800 11px ${SANS}`;
			ctx.fillText(card.tag, x + 10, cy + 8);
			ctx.textBaseline = "middle";
			ctx.fillStyle = "#fff";
			ctx.font = `26px ${SANS}`;
			ctx.fillText(card.icon, x + 10, cy + cardH - 22);
			ctx.fillStyle = GOLD_BRIGHT;
			ctx.font = `800 16px ${SANS}`;
			ctx.fillText(fitText(ctx, card.title, w - 10 - 36 - 8), x + 10 + 36, cy + cardH - 21);
			cy += cardH + 8;
		}
	}

	/** "Bảng công đức": the top of the ranking, at the top of the frame. */
	_renderBoard(ctx, x, y, w) {
		const rows = Math.min(this.board.top.length, this.cfg.hud.boardRows);
		// Nothing to rank yet: draw nothing rather than an empty panel over the halo.
		if (!rows) return;
		const step = BOARD_ROW;
		const h = 12 + 19 + 8 + 6 + rows * step + 12;
		this._hudPill(ctx, x, y, w, h, "rgba(22,7,4,0.94)", "rgba(244,193,80,0.65)", 1.5, 16);
		ctx.textAlign = "center";
		ctx.textBaseline = "alphabetic";
		ctx.fillStyle = GOLD_BRIGHT;
		ctx.font = `900 19px ${SERIF}`;
		ctx.fillText("BẢNG CÔNG ĐỨC", x + w / 2, y + 12 + 19);
		ctx.strokeStyle = "rgba(244,193,80,0.3)";
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(x + 16, y + 12 + 19 + 8);
		ctx.lineTo(x + w - 16, y + 12 + 19 + 8);
		ctx.stroke();

		const listTop = y + 12 + 19 + 8 + 6;
		// Ten rows are tight: shrink type and rank discs with the row height.
		const fs = Math.min(16, Math.max(12, Math.round(step * 0.62)));
		const disc = Math.min(11, step * 0.4);
		for (let i = 0; i < rows; i++) {
			const row = this.board.top[i];
			if (!row) continue;
			const cy = listTop + step * i + step / 2;

			ctx.fillStyle = "rgba(244,193,80,0.25)";
			ctx.beginPath();
			ctx.arc(x + 16 + 11, cy, disc, 0, TWO_PI);
			ctx.fill();
			ctx.strokeStyle = GOLD;
			ctx.lineWidth = 1;
			ctx.stroke();
			ctx.fillStyle = GOLD_BRIGHT;
			ctx.font = `800 ${fs - 3}px ${SANS}`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillText(String(i + 1), x + 16 + 11, cy + 1);

			const merit = fmt(row.merit);
			ctx.font = `800 ${fs}px ${SANS}`;
			const mw = ctx.measureText(merit).width;
			ctx.textAlign = "right";
			ctx.fillStyle = GOLD_BRIGHT;
			ctx.fillText(merit, x + w - 16, cy + 1);

			ctx.textAlign = "left";
			ctx.font = `700 ${fs}px ${SANS}`;
			ctx.fillStyle = IVORY;
			ctx.fillText(fitText(ctx, row.name, w - 32 - 30 - mw - 16), x + 16 + 22 + 8, cy + 1);
		}
	}

	_drawBanner(now) {
		const b = this.banner;
		if (!b) return;
		const { ctx } = this;
		const p = (now - b.start) / b.ms;
		const edge = 300 / b.ms;
		const a = p < edge ? p / edge : p > 1 - edge ? (1 - p) / edge : 1;
		const sc = 0.9 + 0.1 * clamp(a, 0, 1);
		ctx.save();
		ctx.globalAlpha = clamp(a, 0, 1);
		ctx.translate(this.cfg.stage.width / 2, 790 + b.canvas.height / 2);
		ctx.scale(sc, sc);
		ctx.drawImage(b.canvas, -b.canvas.width / 2, -b.canvas.height / 2);
		ctx.restore();
	}

	/** The rotating explainer line, under the status bar. */
	_drawHint(t) {
		const hint = hintAt(t - this._startedAt, this.cfg);
		if (!hint) return;
		const { ctx } = this;

		let m = this._hintMetrics.get(hint.text);
		if (!m) {
			let size = 26;
			let width = 0;
			while (size > 14) {
				ctx.font = `600 ${size}px ${SANS}`;
				width = ctx.measureText(hint.text).width;
				if (width <= this.cfg.stage.width - 120) break;
				size -= 1;
			}
			m = { font: `600 ${size}px ${SANS}`, width, size };
			this._hintMetrics.set(hint.text, m);
		}

		const cx = this.cfg.stage.width / 2;
		const cy = this.cfg.stage.height - 64;
		const boxH = m.size + 22;
		const boxW = m.width + 44;

		ctx.save();
		ctx.globalAlpha = hint.alpha;
		pillPath(ctx, cx - boxW / 2, cy - boxH / 2, boxW, boxH);
		ctx.fillStyle = "rgba(16,4,3,0.82)";
		ctx.fill();
		ctx.strokeStyle = "rgba(244,193,80,0.45)";
		ctx.lineWidth = 1.5;
		ctx.stroke();
		ctx.fillStyle = IVORY;
		ctx.font = m.font;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(hint.text, cx, cy + 1);
		ctx.restore();
	}

	_drawFortune(now) {
		const f = this.fortune;
		if (!f) return;
		const { ctx } = this;
		const { holdMs, fadeMs } = this.cfg.fortune;
		const age = now - f.start;
		let a = 1;
		if (age < fadeMs) a = age / fadeMs;
		else if (age > holdMs + fadeMs) a = 1 - (age - holdMs - fadeMs) / fadeMs;
		a = clamp(a, 0, 1);

		const { width, height } = this.cfg.stage;
		ctx.save();
		ctx.globalAlpha = a * (this.showStage ? 0.82 : 0.5);
		ctx.fillStyle = "rgb(10,2,1)";
		ctx.fillRect(0, 0, width, height);
		ctx.globalAlpha = a;
		const card = f.canvas;
		ctx.drawImage(card, (width - card.width) / 2, (height - card.height) / 2);
		ctx.restore();
	}

	// ==========================================
	// HOOKS
	// ==========================================

	hintAt(elapsedMs) {
		return hintAt(elapsedMs, this.cfg);
	}

	tierForCoins(coins) {
		return this.cfg.tiers.find((t) => coins >= t.minCoins) ?? this.cfg.tiers[this.cfg.tiers.length - 1];
	}
}
