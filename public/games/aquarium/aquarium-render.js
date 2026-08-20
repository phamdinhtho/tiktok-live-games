/**
 * aquarium-render.js
 * Canvas 2D renderer. Executes engine commands and owns nothing else.
 *
 * Canvas 2D rather than WebGL until a measurement says otherwise — run
 * `npm run dev:mock:stress` and watch the FPS counter before reaching for a
 * dependency that has to be vendored into public/ by hand.
 *
 * @module games/aquarium/aquarium-render
 */

import { CONFIG, hintAt, tierForCoins } from "./config.js";

/**
 * The frame every motion constant in this file is written against. Real
 * elapsed time is divided by it to get a scale factor, so the scene swims at
 * the same speed whether it is running at 60fps in Chrome or 30fps in OBS.
 */
const FRAME_MS = 1000 / 60;

/** Hoisted so the strings are identical every frame and never rebuilt. */
const NAME_FONT = "600 15px system-ui, sans-serif";
const BUBBLE_FONT = "16px system-ui, sans-serif";

/**
 * Accept only a plausible musical tempo. Anything outside this is a typo or a
 * junk query string, and a pulse at 5000 BPM is a strobe — not something to
 * put on someone's broadcast.
 *
 * @param {unknown} value
 * @returns {number} a usable BPM, or 0 for "no beat"
 */
/**
 * @param {number} v
 * @param {number} lo
 * @param {number} hi
 * @returns {number}
 */
function clamp(v, lo, hi) {
	return v < lo ? lo : v > hi ? hi : v;
}

function clampBpm(value) {
	const n = Number(value);
	if (!Number.isFinite(n) || n < 40 || n > 220) return 0;
	return n;
}

/** Body colour per tier. Dragon also gets a glow, handled separately. */
const TIER_COLORS = {
	fry: "#7fb2d9",
	gold: "#f2c14e",
	koi: "#f28f4b",
	dragon: "#e0533d",
	leviathan: "#b06be0",
};

/** Every body is outlined in this. It is what makes the flat fills read as
 *  drawn rather than as blobs, and it separates fish from live video. */
const OUTLINE = "#0d2233";

/** Sway frames pre-rendered per cached tier. 16 is smooth at any swim speed. */
const BODY_FRAMES = 16;
/** Supersampling for cached bodies, so the beat's slight upscale stays sharp. */
const BODY_SPRITE_SS = 2;
const TWO_PI = Math.PI * 2;
/** Labels are never drawn closer than this to the top of the canvas. */
const TOP_MARGIN = 26;

/**
 * Lighten or darken a hex colour. Used for fins, so they sit apart from the
 * body without needing a second palette entry per tier.
 *
 * @param {string} hex - "#rrggbb"
 * @param {number} amount - -1..1, negative darkens
 * @returns {string}
 */
function shade(hex, amount) {
	const n = Number.parseInt(hex.slice(1), 16);
	const mix = (c) =>
		Math.max(0, Math.min(255, Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount)));
	const r = mix((n >> 16) & 255);
	const g = mix((n >> 8) & 255);
	const b = mix(n & 255);
	return `rgb(${r},${g},${b})`;
}

export class AquariumRenderer {
	/**
	 * @param {HTMLElement} mount
	 * @param {typeof CONFIG} [config]
	 * @param {{background?: "none"|"water"|"tank", bpm?: number}} [opts]
	 */
	constructor(mount, config = CONFIG, opts = {}) {
		this.cfg = config;
		this.mount = mount;
		this.background = opts.background ?? config.background ?? "none";

		/**
		 * Beat length in ms, or 0 for no beat.
		 *
		 * The overlay never plays audio — see docs/upstream.md. This only makes
		 * the scene *move* in time with whatever the streamer is playing through
		 * OBS, which is the half of "stop the scroller" that carries no
		 * copyright exposure.
		 *
		 * Off unless a BPM is given, because a pulse on the wrong tempo reads as
		 * broken and is worse than no pulse at all.
		 */
		this.beatMs = clampBpm(opts.bpm ?? config.bpm) > 0
			? 60000 / clampBpm(opts.bpm ?? config.bpm)
			: 0;
		this.bpm = this.beatMs ? Math.round(60000 / this.beatMs) : 0;

		/** 0..1 envelope, spiking on each beat and decaying. */
		this.pulse = 0;

		this.canvas = document.createElement("canvas");
		this.canvas.width = config.stage.width;
		this.canvas.height = config.stage.height;
		mount.appendChild(this.canvas);
		this.ctx = this.canvas.getContext("2d");

		/** @type {Map<string, Object>} id → sprite */
		this.fish = new Map();
		/** @type {Object[]} transient visual effects */
		this.fx = [];
		/** Hint text measured once per string: measureText is a layout call. */
		this._hintMetrics = new Map();
		/** rAF stamp of the first frame, so hints cycle from scene start. */
		this._startedAt = 0;
		/** @type {Map<string, HTMLImageElement|null>} url → image, null while failed */
		this.avatars = new Map();
		/** Ambient fish, not backed by any viewer and never capped. */
		this.ambient = [];

		this.frames = 0;
		this.fps = 0;
		this._lastFpsAt = 0;
		this._raf = null;

		this._seedAmbient();
		this._buildGlowSprite();
		this._buildBodySprites();
	}

	// ==========================================
	// COMMANDS
	// ==========================================

	/**
	 * @param {{op: string, [k: string]: any}[]} cmds
	 */
	run(cmds) {
		for (const c of cmds) {
			// Any command aimed at a fish counts as that viewer being active.
			// Names fade when idle, so this is what keeps a talker's label
			// legible in a crowd.
			const target = this.fish.get(c.id ?? c.viewerId);
			if (target) target.activeUntil = performance.now() + 8000;

			switch (c.op) {
				case "spawn":
					this._spawn(c.fish);
					break;
				case "despawn":
					this.fish.delete(c.id);
					break;
				case "relabel":
					this._relabel(c);
					break;
				case "crown":
					this._crown(c);
					break;
				case "bubble":
					this._bubble(c);
					break;
				case "promote":
					this._promote(c);
					break;
				case "effect":
					this._effect(c);
					break;
				case "rise":
					this._rise(c);
					break;
			}
		}
	}

	/**
	 * Hold the number of simultaneous arrival highlights down to the cap.
	 *
	 * Recomputed from `this.fish` rather than tracked in its own list: a list
	 * would be one more collection to prune when a fish despawns, and at
	 * ninety fish the scan costs nothing.
	 *
	 * @param {number} now - performance.now()
	 */
	_capWelcomes(now) {
		const max = this.cfg.welcome?.max ?? 4;
		const lit = [];
		for (const f of this.fish.values()) if (f.welcomeUntil > now) lit.push(f);
		if (lit.length <= max) return;

		// Oldest highlight yields to the newest arrival.
		lit.sort((a, b) => a.welcomeUntil - b.welcomeUntil);
		for (let i = 0; i < lit.length - max; i++) lit[i].welcomeUntil = 0;
	}

	/**
	 * Two rings expanding out of a fish that has just arrived.
	 *
	 * Rings rather than a brighter body: the tiers already own colour and
	 * size, so anything that changed those would read as a promotion.
	 *
	 * @param {Object} f
	 * @param {number} scale
	 * @param {number} t - rAF timestamp
	 */
	_drawWelcome(f, scale, t) {
		const ms = this.cfg.welcome?.ms ?? 0;
		if (!ms) return;
		const { ctx } = this;
		// 0 at the moment of arrival, 1 as the highlight ends.
		const age = clamp(1 - (f.welcomeUntil - t) / ms, 0, 1);

		ctx.save();
		ctx.strokeStyle = "#ffe58a";
		// Two rings half a period apart, so it pulses as a beacon rather than
		// blinking once and stopping.
		for (const phase of [0, 0.5]) {
			const p = ((age * 2.4) + phase) % 1;
			ctx.globalAlpha = (1 - p) * (1 - age) * 0.85;
			ctx.lineWidth = 3 * scale;
			ctx.beginPath();
			ctx.arc(0, 0, (24 + p * 56) * scale, 0, TWO_PI);
			ctx.stroke();
		}
		ctx.restore();
	}

	_spawn(data) {
		if (this.fish.has(data.id)) return;
		this.fish.set(data.id, {
			...data,
			// Dropped in from above rather than faded in on the spot. Appearing
			// out of nowhere reads as a rendering artifact; falling in and
			// splashing reads as somebody arriving, which is what the event
			// actually is.
			y: -60 - Math.random() * 140,
			entering: true,
			vy: 0,
			// Motion state lives here, not in the engine: it is presentation.
			targetX: data.x,
			targetY: data.y,
			wobble: data.phase ?? 0,
			bubbleText: "",
			bubbleUntil: 0,
			activeUntil: performance.now() + 8000,
			glowUntil: data.returning ? performance.now() + 2500 : 0,
			// The arrival highlight. Capped right after, so a flood of joins cannot
			// light up the whole tank.
			welcomeUntil: performance.now() + (this.cfg.welcome?.ms ?? 0),
			image: this._avatar(data.avatar),
		});
		this._capWelcomes(performance.now());
	}

	_relabel(c) {
		const f = this.fish.get(c.id);
		if (!f) return;
		f.name = c.name;
		if (c.avatar && c.avatar !== f.avatar) {
			f.avatar = c.avatar;
			f.image = this._avatar(c.avatar);
		}
	}

	/**
	 * Move the crown. Only one fish ever wears it, so the previous holder is
	 * cleared explicitly rather than trusting a redraw to notice.
	 * @param {{id: string|null, previous: string|null}} c
	 */
	_crown(c) {
		const old = c.previous ? this.fish.get(c.previous) : null;
		if (old) old.crowned = false;

		const next = c.id ? this.fish.get(c.id) : null;
		if (!next) return;
		next.crowned = true;
		// A takeover deserves a moment of its own — without one, the crown
		// simply teleports and nobody sees it change hands.
		next.glowUntil = performance.now() + 3000;
		this.fx.push({ kind: "burst", x: next.x, y: next.y, born: performance.now(), ms: 1200 });

		// Send them up to the throne now. The rise is the coronation — waiting
		// for the current swim target to be reached would hide it entirely.
		const th = this.cfg.throne;
		next.targetY = th.top + Math.random() * (th.bottom - th.top);
		next.targetX = this.canvas.width / 2 + (Math.random() - 0.5) * 400;
	}

	_bubble(c) {
		const f = this.fish.get(c.id);
		if (!f) return;
		f.bubbleText = c.text;
		f.bubbleUntil = performance.now() + c.ms;
	}

	_promote(c) {
		const f = this.fish.get(c.id);
		if (!f) return;
		f.tier = c.to;
		f.coins = c.coins;
		f.glowUntil = performance.now() + 4000;
		this.fx.push({ kind: "burst", x: f.x, y: f.y, born: performance.now(), ms: 1400 });
	}

	_effect(c) {
		const f = this.fish.get(c.id);
		if (!f) return;

		this.fx.push({
			kind: c.preset.type,
			x: f.x,
			y: f.y,
			follow: c.id,
			label: c.count > 1 ? `${c.giftName} x${c.count}` : c.giftName,
			born: performance.now(),
			ms: c.preset.duration,
		});

		// A surge shoves the neighbours aside once, as an impulse, rather than
		// holding them away for the duration. They drift back on their own, and
		// nobody is removed from the pond — the giver becomes prominent, the
		// scene does not become theirs alone.
		if (c.preset.type === "surge") this._shockwave(f.x, f.y);
	}

	/**
	 * Push every fish within reach away from a point, hardest at the centre.
	 * @param {number} cx
	 * @param {number} cy
	 */
	_shockwave(cx, cy) {
		const { radius, strength } = this.cfg.surge;
		for (const other of this.fish.values()) {
			const dx = other.x - cx;
			const dy = other.y - cy;
			const dist = Math.hypot(dx, dy);
			if (dist > radius) continue;
			// Guard the exact-centre case, where the direction is undefined.
			const nx = dist < 1 ? Math.random() - 0.5 : dx / dist;
			const ny = dist < 1 ? Math.random() - 0.5 : dy / dist;
			const falloff = 1 - dist / radius;
			other.pushX = (other.pushX ?? 0) + nx * strength * falloff;
			other.pushY = (other.pushY ?? 0) + ny * strength * falloff;
		}
	}

	_rise(c) {
		const f = this.fish.get(c.id);
		if (!f) return;
		for (let i = 0; i < c.count; i++) {
			this.fx.push({
				kind: "bubbleUp",
				x: f.x + (Math.random() - 0.5) * 30,
				y: f.y,
				born: performance.now() + i * 120,
				ms: 1800,
			});
		}
	}

	// ==========================================
	// AVATARS
	// ==========================================

	/**
	 * Cache by URL and cap the cache. 150 fish re-fetching an avatar on every
	 * spawn is 150 HTTP requests nobody asked for.
	 *
	 * Never read pixels back from these — a cross-origin image taints the
	 * canvas and every later read throws.
	 *
	 * @param {string} url
	 * @returns {HTMLImageElement|null}
	 */
	_avatar(url) {
		if (!url) return null;
		if (this.avatars.has(url)) return this.avatars.get(url);

		const img = new Image();
		// Deliberately NOT crossOrigin="anonymous". Avatar CDNs — TikTok's
		// included — send no Access-Control-Allow-Origin header, so requesting
		// CORS gets the image blocked outright rather than merely tainting the
		// canvas. Tainting costs us nothing here because nothing ever reads
		// pixels back; blocking costs us every avatar on screen.
		img.referrerPolicy = "no-referrer";
		// A TikTok CDN URL can expire mid-stream. Failure is normal, not an error.
		img.onerror = () => this.avatars.set(url, null);
		img.src = url;

		this.avatars.set(url, img);
		if (this.avatars.size > 400) {
			this.avatars.delete(this.avatars.keys().next().value);
		}
		return img;
	}

	// ==========================================
	// LOOP
	// ==========================================

	start() {
		const loop = (t) => {
			this._update(t);
			this._draw(t);
			this._countFps(t);
			this._raf = requestAnimationFrame(loop);
		};
		this._raf = requestAnimationFrame(loop);
	}

	stop() {
		if (this._raf) cancelAnimationFrame(this._raf);
		this._raf = null;
	}

	/**
	 * Pre-render the glow once into an offscreen canvas.
	 *
	 * `ctx.shadowBlur` is the single most expensive thing a Canvas 2D overlay
	 * can do per frame — it re-blurs on every draw. With ten dragons on screen
	 * it dominated the frame budget. A blurred sprite blitted with drawImage is
	 * visually equivalent and effectively free.
	 */
	_buildGlowSprite() {
		const size = 220;
		const c = document.createElement("canvas");
		c.width = c.height = size;
		const g = c.getContext("2d");
		const grad = g.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
		grad.addColorStop(0, "rgba(255,217,138,0.55)");
		grad.addColorStop(0.5, "rgba(255,217,138,0.18)");
		grad.addColorStop(1, "rgba(255,217,138,0)");
		g.fillStyle = grad;
		g.fillRect(0, 0, size, size);
		this._glow = c;
	}

	/**
	 * Pre-render the crowded tiers, outline and all, into offscreen sway frames.
	 *
	 * Measured: at 120 fish the new bodies ran at 19 fps, and disabling the
	 * outline alone took it to 36. `ctx.stroke()` has to build stroke geometry
	 * every call, and the outline is what makes the whole look work — so it gets
	 * baked once instead of being dropped.
	 *
	 * Only the numerous tiers are cached. Dragons and leviathans are a handful
	 * at most and keep their live paths, which stay crisp at any size and cost
	 * nothing at that count.
	 */
	_buildBodySprites() {
		/** Logical bounding box and origin per cached tier. */
		const SPEC = {
			fry: { w: 110, h: 84, ox: 60, oy: 42 },
			gold: { w: 150, h: 104, ox: 80, oy: 52 },
			koi: { w: 200, h: 116, ox: 108, oy: 58 },
		};

		this._bodySprites = new Map();

		for (const [tier, box] of Object.entries(SPEC)) {
			const tierCfg = this.cfg.tiers.find((t) => t.name === tier);
			if (!tierCfg) continue;
			// Bake the tier's own scale in, and supersample so the beat's small
			// upscale never softens the outline.
			const res = tierCfg.scale * BODY_SPRITE_SS;

			const frames = [];
			for (let i = 0; i < BODY_FRAMES; i++) {
				const wobble = (i / BODY_FRAMES) * Math.PI * 2;
				const c = document.createElement("canvas");
				c.width = Math.ceil(box.w * res);
				c.height = Math.ceil(box.h * res);
				const g = c.getContext("2d");
				g.translate(box.ox * res, box.oy * res);
				g.scale(res, res);
				this._fishBody(g, tier, TIER_COLORS[tier], Math.sin(wobble) * 6, wobble);
				frames.push(c);
			}

			this._bodySprites.set(tier, {
				frames,
				// Drawn at the tier's scale, so the caller applies only mirroring
				// and the beat.
				w: box.w * tierCfg.scale,
				h: box.h * tierCfg.scale,
				ox: box.ox * tierCfg.scale,
				oy: box.oy * tierCfg.scale,
			});
		}
	}

	_seedAmbient() {
		const w = this.cfg.water;
		for (let i = 0; i < this.cfg.ambientFish; i++) {
			this.ambient.push({
				x: w.left + Math.random() * (w.right - w.left),
				y: w.top + Math.random() * (w.bottom - w.top),
				targetX: w.left + Math.random() * (w.right - w.left),
				targetY: w.top + Math.random() * (w.bottom - w.top),
				dir: Math.random() < 0.5 ? 1 : -1,
				wobble: Math.random() * Math.PI * 2,
				scale: 0.5 + Math.random() * 0.3,
			});
		}
	}

	_update(t) {
		const w = this.cfg.water;

		/*
		 * Motion is expressed per 60fps frame and scaled to real elapsed time.
		 * Without this the whole scene runs at whatever speed the frame rate
		 * happens to be — and OBS caps a browser source at 30fps, so a scene
		 * tuned in Chrome would swim at half speed on the actual broadcast.
		 *
		 * Clamped at 4 (~15fps) so a stall — a scene switch, a GC pause, the
		 * streamer dragging a window — resumes the animation instead of
		 * teleporting every fish across the tank in one frame.
		 */
		const k = Math.min(4, (t - (this._lastT ?? t - FRAME_MS)) / FRAME_MS) || 1;
		this._lastT = t;
		if (!this._startedAt) this._startedAt = t;

		// Sharp attack, quick decay — the shape of a drum hit. A sine would
		// give a slow swell that reads as drifting rather than as a beat.
		this.pulse = this.beatMs ? (1 - ((t % this.beatMs) / this.beatMs)) ** 3 : 0;

		const th = this.cfg.throne;

		/**
		 * @param {Object} f
		 * @param {number} speed
		 * @param {"king"|"commoner"|"ambient"} role
		 */
		const swim = (f, speed, role = "ambient") => {
			const dx = f.targetX - f.x;
			const dy = f.targetY - f.y;
			if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
				f.targetX = w.left + Math.random() * (w.right - w.left);
				// The king patrols the throne band; everyone else picks a spot
				// below it, so the band stays empty for whoever holds it.
				f.targetY =
					role === "king"
						? th.top + Math.random() * (th.bottom - th.top)
						: th.bottom + Math.random() * (w.bottom - th.bottom);
			}

			// A king still heading somewhere below the band would take the rest
			// of its journey to get up there. Redirect immediately.
			if (role === "king" && f.targetY > th.bottom) {
				f.targetY = th.top + Math.random() * (th.bottom - th.top);
			}
			// Rising to the throne is an event; patrolling it is a state. The top
			// tiers are the slowest by design, which would turn a coronation
			// into a half-minute crawl — so the climb gets its own pace and the
			// fish settles back to stately once it arrives.
			const eff = role === "king" && f.y > th.bottom ? Math.max(speed, 2.2) : speed;

			f.x += dx * 0.004 * eff * k;
			f.y += dy * 0.004 * eff * k;

			// Anyone but the king who is still inside the band drifts down out
			// of it, rather than being teleported — includes fish that were
			// already up there when the crown changed hands.
			if (role !== "king" && f.y < th.bottom) {
				f.y += (th.bottom - f.y) * th.clearance * k;
			}

			f.dir = dx >= 0 ? 1 : -1;
			f.wobble += 0.05 * eff * k;
		};

		for (const f of this.ambient) swim(f, 0.8);
		for (const f of this.fish.values()) {
			const tier = tierForCoins(f.coins, this.cfg);

			// Falling in. Skips the swim entirely — a fish in mid-air should not
			// be steering, and the throne clearance must not shove it sideways
			// before it has even landed.
			if (f.entering) {
				f.vy += 1.15 * k;
				f.y += f.vy * k;
				f.wobble += 0.12 * k;
				if (f.y >= w.top) {
					f.entering = false;
					f.vy = 0;
					f.y = w.top;
					this.fx.push({
						kind: "splash",
						x: f.x,
						y: w.top,
						born: t,
						ms: 900,
					});
				}
				continue;
			}

			swim(f, tier.speed, f.crowned ? "king" : "commoner");

			// Shockwave displacement lives beside the swim target rather than
			// replacing it, so a push never fights the pathfinding or strands a
			// fish outside the water. It simply decays back to zero.
			if (f.pushX || f.pushY) {
				// Exponential decay, so the per-frame factor is raised to k
				// rather than multiplied by it.
				const decay = 0.94 ** k;
				f.pushX *= decay;
				f.pushY *= decay;
				if (Math.abs(f.pushX) < 0.5) f.pushX = 0;
				if (Math.abs(f.pushY) < 0.5) f.pushY = 0;
			}

			// Only the top tier leaves a wake, and there are very few of them —
			// this history would be wasteful on 120 fry.
			if (tier.trail) {
				f.trail = f.trail ?? [];
				f.trail.push({
					x: clamp(f.x + (f.pushX ?? 0), w.left, w.right),
					y: clamp(f.y + (f.pushY ?? 0), w.top, w.bottom),
				});
				if (f.trail.length > 14) f.trail.shift();
			} else if (f.trail) {
				delete f.trail;
			}
		}

		// Effects are removed once expired, not left to accumulate — this is
		// the array that quietly grows for three hours if nobody prunes it.
		this.fx = this.fx.filter((e) => t - e.born < e.ms);
	}

	/**
	 * The line telling viewers that the fish are them.
	 *
	 * Sits between the water surface and the throne, the one horizontal band
	 * no fish occupies: commoners are held below the lower throne edge, and
	 * the king patrols inside it.
	 *
	 * @param {number} t - rAF timestamp
	 */
	_drawHint(t) {
		const hint = hintAt(t - this._startedAt, this.cfg);
		if (!hint) return;

		const { ctx } = this;
		const w = this.cfg.water;
		const maxWidth = (w.right - w.left) * 0.92;

		let m = this._hintMetrics.get(hint.text);
		if (!m) {
			// Shrunk to fit once, then remembered. These lines are edited by hand
			// in config.js, so one that is too long must not run off the tank.
			let size = 30;
			let width = 0;
			while (size > 15) {
				ctx.font = `600 ${size}px system-ui, sans-serif`;
				width = ctx.measureText(hint.text).width;
				if (width <= maxWidth) break;
				size -= 1;
			}
			m = { font: `600 ${size}px system-ui, sans-serif`, width, size };
			this._hintMetrics.set(hint.text, m);
		}

		const cx = (w.left + w.right) / 2;
		const cy = (w.top + this.cfg.throne.top) / 2;
		const boxH = m.size + 24;
		const boxW = m.width + 48;

		ctx.save();
		ctx.globalAlpha = hint.alpha;
		ctx.fillStyle = "rgba(4, 22, 38, 0.58)";
		ctx.beginPath();
		ctx.roundRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH, boxH / 2);
		ctx.fill();
		ctx.fillStyle = "#eaf7ff";
		ctx.font = m.font;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(hint.text, cx, cy);
		ctx.restore();
	}

	_draw(t) {
		const { ctx } = this;
		ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

		this._drawBackground(t);
		this._drawThrone(t);

		for (const f of this.ambient) this._drawAmbient(f);

		for (const f of this._drawOrder()) this._drawFish(f, t);

		for (const e of this.fx) this._drawEffect(e, t);

		this._drawHint(t);
	}

	/**
	 * Draw the water, if any.
	 *
	 * `none` draws nothing at all. That is the default and it is correct: OBS
	 * composites this page over live video, so an opaque background would paint
	 * a rectangle over the streamer. It also means opening the page in a plain
	 * browser tab shows fish on white — which looks broken but is not.
	 *
	 * @param {number} t
	 */
	_drawBackground(t) {
		if (this.background === "none") return;

		const { ctx } = this;
		const h = this.canvas.height;
		const wd = this.canvas.width;
		const opaque = this.background === "tank";

		// Gradient is built once. Creating one per frame is a classic canvas
		// cost that only shows up as a mystery FPS drop later.
		if (!this._waterGradient) {
			const g = ctx.createLinearGradient(0, 0, 0, h);
			g.addColorStop(0, "#1d6b8f");
			g.addColorStop(0.55, "#12455f");
			g.addColorStop(1, "#08222f");
			this._waterGradient = g;
		}

		ctx.save();
		ctx.globalAlpha = opaque ? 1 : 0.4;
		ctx.fillStyle = this._waterGradient;
		ctx.fillRect(0, 0, wd, h);
		ctx.restore();

		this._drawCaustics(t);
		if (opaque) this._drawTankFurniture();
	}

	/**
	 * Painter's order for the pond: **rank before depth**.
	 *
	 * Sorting purely by y is the textbook depth trick, and here it was actively
	 * wrong — a worthless fry one pixel lower than a leviathan was drawn over
	 * it, so the viewers who paid the most were the ones buried under everyone
	 * else. The scene's whole premise is that prominence is paid.
	 *
	 * It also happens to be better perspective. A bigger fish reads as nearer,
	 * and nearer things occlude farther ones — the y-sort was fighting the size
	 * cue rather than supporting it.
	 *
	 * The king is last of all, so nothing ever covers the crown.
	 *
	 * @returns {Object[]} back to front
	 */
	_drawOrder() {
		return [...this.fish.values()].sort((a, b) => {
			if (a.crowned !== b.crowned) return a.crowned ? 1 : -1;
			const rank = this._tierRank(a) - this._tierRank(b);
			if (rank !== 0) return rank;
			return a.y - b.y;
		});
	}

	/**
	 * Rank a tier, low to high. Derived from the config order rather than a
	 * second hardcoded list, so adding a tier cannot silently leave it at the
	 * bottom of the draw order.
	 *
	 * @param {Object} f
	 * @returns {number}
	 */
	_tierRank(f) {
		if (!this._rankByTier) {
			this._rankByTier = new Map();
			// cfg.tiers runs high to low, so reverse the index.
			const n = this.cfg.tiers.length;
			this.cfg.tiers.forEach((t, i) => this._rankByTier.set(t.name, n - 1 - i));
		}
		return this._rankByTier.get(f.tier) ?? 0;
	}

	/**
	 * The throne: a shaft of light from the surface onto the band where the
	 * king swims, following them across the tank.
	 *
	 * Drawn under every fish so it lights the water rather than washing anyone
	 * out, and only when the crown is actually held — an empty spotlight would
	 * advertise a prize that is not there.
	 *
	 * @param {number} t
	 */
	_drawThrone(t) {
		const king = [...this.fish.values()].find((f) => f.crowned);
		if (!king) return;

		const { ctx } = this;
		const th = this.cfg.throne;
		const x = king.x + (king.pushX ?? 0);
		const sway = Math.sin(t / 1400) * 18;

		ctx.save();

		// The beam: a wedge widening from the surface down past the band.
		const beam = ctx.createLinearGradient(0, 0, 0, th.bottom + 140);
		beam.addColorStop(0, "rgba(255,224,150,0.30)");
		beam.addColorStop(0.55, "rgba(255,224,150,0.13)");
		beam.addColorStop(1, "rgba(255,224,150,0)");
		ctx.fillStyle = beam;
		ctx.beginPath();
		ctx.moveTo(x - 70 + sway * 0.3, 0);
		ctx.lineTo(x + 70 + sway * 0.3, 0);
		ctx.lineTo(x + 240 + sway, th.bottom + 140);
		ctx.lineTo(x - 240 + sway, th.bottom + 140);
		ctx.closePath();
		ctx.fill();

		// A pool of light where the king actually is, so the eye lands there
		// and not on the ceiling.
		const pool = ctx.createRadialGradient(x, king.y, 10, x, king.y, 230);
		pool.addColorStop(0, "rgba(255,224,150,0.22)");
		pool.addColorStop(1, "rgba(255,224,150,0)");
		ctx.fillStyle = pool;
		ctx.beginPath();
		ctx.arc(x, king.y, 230, 0, Math.PI * 2);
		ctx.fill();

		ctx.restore();
	}

	/** Slow drifting light bands. Cheap, and stops the water reading as flat. */
	_drawCaustics(t) {
		const { ctx } = this;
		const h = this.canvas.height;

		ctx.save();
		// The light in the water brightens on the beat. Subtler than moving the
		// fish, and it is what carries the rhythm when the pond is quiet.
		ctx.globalAlpha = 0.07 + this.pulse * 0.05;
		ctx.fillStyle = "#bfe6ff";
		for (let i = 0; i < 7; i++) {
			const y = (t / 55 + i * 150) % (h + 200) - 100;
			const skew = Math.sin(t / 900 + i) * 60;
			ctx.beginPath();
			ctx.moveTo(0, y);
			ctx.lineTo(this.canvas.width, y + skew);
			ctx.lineTo(this.canvas.width, y + skew + 26);
			ctx.lineTo(0, y + 26);
			ctx.closePath();
			ctx.fill();
		}

		// Surface shimmer, so the top edge reads as a waterline.
		ctx.globalAlpha = 0.13;
		for (let i = 0; i < 3; i++) {
			const y = 18 + i * 14 + Math.sin(t / 500 + i) * 4;
			ctx.fillRect(0, y, this.canvas.width, 3);
		}
		ctx.restore();
	}

	/** Gravel and plant silhouettes. Only for the opaque `tank` background. */
	_drawTankFurniture() {
		const { ctx } = this;
		const h = this.canvas.height;
		const wd = this.canvas.width;

		if (!this._furniture) {
			// Fixed layout, generated once — plants that jitter every frame
			// read as noise rather than scenery.
			this._furniture = Array.from({ length: 26 }, (_, i) => ({
				x: (i * 97 + 40) % wd,
				height: 90 + ((i * 53) % 190),
				width: 12 + ((i * 17) % 14),
				lean: (((i * 31) % 20) - 10) / 10,
			}));
		}

		ctx.save();

		ctx.fillStyle = "#0a2b1f";
		for (const p of this._furniture) {
			ctx.beginPath();
			ctx.moveTo(p.x, h - 60);
			ctx.quadraticCurveTo(p.x + p.lean * 40, h - 60 - p.height / 2, p.x + p.lean * 70, h - 60 - p.height);
			ctx.lineTo(p.x + p.lean * 70 + p.width, h - 60 - p.height);
			ctx.quadraticCurveTo(p.x + p.lean * 40 + p.width, h - 60 - p.height / 2, p.x + p.width, h - 60);
			ctx.closePath();
			ctx.fill();
		}

		ctx.fillStyle = "#123243";
		ctx.fillRect(0, h - 66, wd, 66);

		// Glass vignette — darkens the edges so the tank has corners.
		const v = ctx.createRadialGradient(wd / 2, h / 2, h * 0.35, wd / 2, h / 2, h * 0.95);
		v.addColorStop(0, "rgba(0,0,0,0)");
		v.addColorStop(1, "rgba(0,0,0,0.45)");
		ctx.fillStyle = v;
		ctx.fillRect(0, 0, wd, h);

		ctx.restore();
	}

	_drawAmbient(f) {
		const { ctx } = this;
		ctx.save();
		ctx.translate(f.x, f.y);
		const es = this.cfg.entityScale ?? 1;
		ctx.scale(f.dir * f.scale * es, f.scale * es);
		ctx.globalAlpha = 0.35;
		// Ambient fish are always the plain shape: they are scenery, and giving
		// them fins would make them compete with the viewers who earned them.
		this._fishBody(ctx, "fry", "#9fd0e8", Math.sin(f.wobble) * 4, f.wobble);
		ctx.restore();
	}

	_drawFish(f, t) {
		const { ctx } = this;
		const tier = tierForCoins(f.coins, this.cfg);
		const tail = Math.sin(f.wobble) * 6;

		// Beat response, kept deliberately small. A hard bounce every beat reads
		// as a glitch on a broadcast; the goal is a scene that breathes with the
		// music, not one that jumps at it.
		//
		// `f.phase` staggers each fish slightly, so the pond looks like a crowd
		// moving to a beat rather than a single rigid animation.
		const beat = this.pulse * (0.72 + 0.28 * Math.sin(f.phase ?? 0));
		// entityScale shrinks everything for the narrower portrait canvas, where
		// a full-size leviathan would span half the screen.
		const es = this.cfg.entityScale ?? 1;
		const beatMul = 1 + beat * 0.05;
		const scale = tier.scale * beatMul * es;
		const lift = beat * 7 * tier.scale * es;

		// Clamped to the water: a fish near the edge can be shoved a full
		// surge-strength outward, and swimming off the canvas mid-broadcast is
		// worse than the wave looking slightly compressed at the rim.
		const w = this.cfg.water;
		const px = clamp(f.x + (f.pushX ?? 0), w.left, w.right);
		const py = clamp(f.y + (f.pushY ?? 0), w.top, w.bottom);

		if (f.trail) this._drawTrail(f, scale);

		ctx.save();
		ctx.translate(px, py - lift);

		if (tier.glow || f.glowUntil > t) {
			const s = 150 * scale;
			ctx.globalAlpha = (f.glowUntil > t ? 1 : 0.75) * (0.8 + beat * 0.35);
			ctx.drawImage(this._glow, -s / 2, -s / 2, s, s);
			ctx.globalAlpha = 1;
		}

		if (f.welcomeUntil > t) this._drawWelcome(f, scale, t);

		const sprite = this._bodySprites.get(f.tier);
		ctx.save();
		// Nose down while falling, steepening with speed. A fish drifting in
		// horizontally does not look like it is falling.
		if (f.entering) ctx.rotate(Math.min(f.vy / 26, 1) * 1.15 * f.dir);
		if (sprite) {
			// The tier's scale is already baked into the sprite; only mirroring,
			// the beat and the layout's entity scale are applied here.
			ctx.scale(f.dir * beatMul * es, beatMul * es);
			const i = Math.floor((((f.wobble % TWO_PI) + TWO_PI) % TWO_PI) / TWO_PI * BODY_FRAMES);
			ctx.drawImage(sprite.frames[i], -sprite.ox, -sprite.oy, sprite.w, sprite.h);
		} else {
			ctx.scale(f.dir * scale, scale);
			this._fishBody(ctx, f.tier, TIER_COLORS[f.tier] ?? TIER_COLORS.fry, tail, f.wobble);
		}
		ctx.restore();

		this._drawAvatar(f, scale);
		if (f.crowned) this._drawCrown(f, scale, t);
		// The stack above a crowned leviathan is over 300px tall, and the king
		// swims near the surface — so labels are clamped against the top of the
		// canvas rather than sliding off it.
		this._drawName(f, scale, t, py - lift);
		if (f.bubbleUntil > t) this._drawBubble(f, scale, py - lift);

		ctx.restore();
	}

	/**
	 * The crown, worn by exactly one fish at a time.
	 *
	 * Sits on the avatar rather than above the name, so it reads as belonging
	 * to the person and not to the label — and so it survives the name fading
	 * out when that viewer goes quiet. A king who stops talking is still king.
	 *
	 * @param {Object} f
	 * @param {number} scale
	 * @param {number} t
	 */
	_drawCrown(f, scale, t) {
		const { ctx } = this;
		const r = 19 * scale;
		const ax = 8 * scale * f.dir;
		// Sized against the avatar, not against the tier: the crown has to read
		// on a phone, and at the old 15px it was a gold speck.
		const w = 30 * scale;
		const h = 22 * scale;
		const ay = -2 * scale - r - h - 4 * scale;
		// A slow bob, independent of the beat, so the crown reads as its own
		// thing rather than as part of the body animation.
		const float = Math.sin(t / 420) * 2.5 * scale;

		ctx.save();
		ctx.translate(ax, ay + float);

		// Its own halo, so it stays visible against a busy tank.
		const halo = 3.1 * w;
		ctx.globalAlpha = 0.75;
		ctx.drawImage(this._glow, -halo / 2, -halo / 2, halo, halo);
		ctx.globalAlpha = 1;

		// Gold dust orbiting the crown. Motion is what the eye catches first in
		// a scene where everything else is already moving steadily.
		ctx.fillStyle = "#fff0b8";
		for (let i = 0; i < 5; i++) {
			const a = t / 620 + (i / 5) * Math.PI * 2;
			const rad = w * 1.5 + Math.sin(t / 380 + i) * w * 0.22;
			ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t / 300 + i * 1.7);
			ctx.beginPath();
			ctx.arc(Math.cos(a) * rad, Math.sin(a) * rad * 0.55, 2.6 * scale, 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.globalAlpha = 1;

		ctx.beginPath();
		ctx.moveTo(-w, h);
		ctx.lineTo(-w, -h * 0.35);
		ctx.lineTo(-w * 0.5, h * 0.2);
		ctx.lineTo(0, -h);
		ctx.lineTo(w * 0.5, h * 0.2);
		ctx.lineTo(w, -h * 0.35);
		ctx.lineTo(w, h);
		ctx.closePath();

		ctx.fillStyle = "#ffd24a";
		ctx.fill();
		ctx.lineWidth = 3;
		ctx.strokeStyle = OUTLINE;
		ctx.stroke();

		// Jewels along the band.
		ctx.fillStyle = "#e0533d";
		for (const jx of [-w * 0.55, 0, w * 0.55]) {
			ctx.beginPath();
			ctx.arc(jx, h * 0.45, 3.4 * scale, 0, Math.PI * 2);
			ctx.fill();
		}

		ctx.restore();
	}

	/**
	 * A fading wake behind the top tier. Drawn in stage coordinates, before the
	 * fish, so the body always sits on top of its own trail.
	 *
	 * @param {Object} f
	 * @param {number} scale
	 */
	_drawTrail(f, scale) {
		const { ctx } = this;
		const n = f.trail.length;
		ctx.save();
		ctx.fillStyle = TIER_COLORS[f.tier] ?? TIER_COLORS.dragon;
		for (let i = 0; i < n; i++) {
			const p = f.trail[i];
			const age = i / n; // 0 = oldest
			ctx.globalAlpha = age * 0.16;
			ctx.beginPath();
			ctx.ellipse(p.x, p.y, 26 * scale * age, 13 * scale * age, 0, 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.restore();
	}

	/**
	 * Draw a tier's body around the origin, facing +x. The caller owns position,
	 * scale and facing, so every shape here is authored the same way.
	 *
	 * REALISTIC FORM, CARTOON RENDERING — and the split is not a compromise.
	 *
	 * The *silhouettes* come from real references — koi fins, an Asian dragon's
	 * whiskers, a sea serpent's segmented body — because that is what makes a
	 * promotion legible at a glance. A viewer recognises "it became a dragon"
	 * instantly; they cannot see "it got 37% bigger".
	 *
	 * The *rendering* is flat fills with a heavy outline, because the head of
	 * every fish is a photograph of a real person. Shading and scale texture
	 * next to a real face lands somewhere uncanny; bold flat shapes read as
	 * "your face on a character", which is the appeal. Flat is also far cheaper
	 * per frame, and this runs 120 times.
	 *
	 * @param {CanvasRenderingContext2D} ctx
	 * @param {string} tierName
	 * @param {string} color
	 * @param {number} tail   - tail sway, already computed from the swim wobble
	 * @param {number} wobble - raw phase, for bodies that undulate along their length
	 */
	_fishBody(ctx, tierName, color, tail, wobble) {
		ctx.lineJoin = "round";
		ctx.lineWidth = 3;
		ctx.strokeStyle = OUTLINE;

		switch (tierName) {
			case "leviathan":
				this._bodyLeviathan(ctx, color, tail, wobble);
				break;
			case "dragon":
				this._bodyDragon(ctx, color, tail);
				break;
			case "koi":
				this._bodyKoi(ctx, color, tail);
				break;
			case "gold":
				this._bodyGold(ctx, color, tail);
				break;
			default:
				this._bodyFry(ctx, color, tail);
		}
	}

	/** Fill and outline in one step — the cartoon look depends on the outline. */
	_ink(ctx, color) {
		ctx.fillStyle = color;
		ctx.fill();
		ctx.stroke();
	}

	/** Baseline: a small oval and a single tail. Deliberately plain — this is
	 *  what every other tier is recognised *against*. */
	_bodyFry(ctx, color, tail) {
		ctx.beginPath();
		ctx.moveTo(-26, 0);
		ctx.lineTo(-44, tail - 12);
		ctx.lineTo(-44, tail + 12);
		ctx.closePath();
		this._ink(ctx, shade(color, -0.15));

		ctx.beginPath();
		ctx.ellipse(0, 0, 30, 18, 0, 0, Math.PI * 2);
		this._ink(ctx, color);
	}

	/** First real fish: a forked tail and fins. The step that says "not a fry". */
	_bodyGold(ctx, color, tail) {
		const fin = shade(color, -0.18);

		// Forked tail — two lobes with a notch, the classic fish read.
		ctx.beginPath();
		ctx.moveTo(-28, 0);
		ctx.lineTo(-56, tail - 22);
		ctx.lineTo(-46, tail);
		ctx.lineTo(-56, tail + 22);
		ctx.closePath();
		this._ink(ctx, fin);

		// Dorsal.
		ctx.beginPath();
		ctx.moveTo(-6, -16);
		ctx.lineTo(8, -34);
		ctx.lineTo(16, -12);
		ctx.closePath();
		this._ink(ctx, fin);

		ctx.beginPath();
		ctx.ellipse(0, 0, 32, 19, 0, 0, Math.PI * 2);
		this._ink(ctx, color);

		// Pectoral, on top of the body so it reads as nearer the viewer.
		ctx.beginPath();
		ctx.moveTo(6, 8);
		ctx.lineTo(-8, 24 + tail * 0.3);
		ctx.lineTo(14, 14);
		ctx.closePath();
		this._ink(ctx, fin);
	}

	/** Koi: longer body, trailing silk fins that lag behind the sway. */
	_bodyKoi(ctx, color, tail) {
		const fin = shade(color, -0.12);

		// Flowing tail — curves rather than triangles, and it trails the body.
		ctx.beginPath();
		ctx.moveTo(-32, 0);
		ctx.quadraticCurveTo(-54, tail - 10, -70, tail - 30);
		ctx.quadraticCurveTo(-56, tail - 4, -52, tail);
		ctx.quadraticCurveTo(-56, tail + 4, -70, tail + 30);
		ctx.quadraticCurveTo(-54, tail + 10, -32, 0);
		ctx.closePath();
		this._ink(ctx, fin);

		// Dorsal ribbon running most of the back.
		ctx.beginPath();
		ctx.moveTo(-16, -14);
		ctx.quadraticCurveTo(0, -38, 20, -14);
		ctx.closePath();
		this._ink(ctx, fin);

		ctx.beginPath();
		ctx.ellipse(0, 0, 38, 19, 0, 0, Math.PI * 2);
		this._ink(ctx, color);

		// Silk pectorals, swaying opposite the tail so the fish looks alive.
		for (const side of [1, -1]) {
			ctx.beginPath();
			ctx.moveTo(8, 6 * side);
			ctx.quadraticCurveTo(-10, (26 - tail * 0.4) * side, -24, (18 - tail * 0.4) * side);
			ctx.quadraticCurveTo(-8, 14 * side, 8, 6 * side);
			ctx.closePath();
			this._ink(ctx, fin);
		}
	}

	/** Asian dragon: whiskers, a spined ridge, a flame tail. */
	_bodyDragon(ctx, color, tail) {
		const fin = shade(color, -0.2);

		// Flame tail — three tongues rather than a fin.
		ctx.beginPath();
		ctx.moveTo(-30, 0);
		ctx.quadraticCurveTo(-52, tail - 16, -74, tail - 26);
		ctx.quadraticCurveTo(-56, tail, -74, tail + 4);
		ctx.quadraticCurveTo(-58, tail + 12, -66, tail + 30);
		ctx.quadraticCurveTo(-44, tail + 12, -30, 0);
		ctx.closePath();
		this._ink(ctx, fin);

		// Spined ridge along the back — the silhouette cue that reads as dragon
		// even at thumbnail size.
		ctx.beginPath();
		ctx.moveTo(-24, -12);
		for (let i = 0; i < 5; i++) {
			const x = -24 + i * 12;
			ctx.lineTo(x + 4, -32 + i * 2);
			ctx.lineTo(x + 12, -14);
		}
		ctx.closePath();
		this._ink(ctx, fin);

		ctx.beginPath();
		ctx.ellipse(0, 0, 38, 21, 0, 0, Math.PI * 2);
		this._ink(ctx, color);

		// Whiskers, curling forward past the head.
		ctx.lineWidth = 3.5;
		for (const side of [1, -1]) {
			ctx.beginPath();
			ctx.moveTo(30, 4 * side);
			ctx.quadraticCurveTo(56, (10 + tail * 0.5) * side, 70, (-6 + tail) * side);
			ctx.stroke();
		}
		ctx.lineWidth = 3;
	}

	/**
	 * Leviathan: a segmented serpent undulating along its own length.
	 *
	 * The only tier that is not "a fish shape". At a glance it is a different
	 * animal, which is the whole point of a top rung — and there are only ever
	 * one or two on screen, so the extra path work costs nothing.
	 */
	_bodyLeviathan(ctx, color, tail, wobble) {
		const fin = shade(color, -0.2);
		const SEGMENTS = 7;

		// Tail fin at the far end of the body.
		const endX = -34 - SEGMENTS * 17;
		const endY = Math.sin(wobble - SEGMENTS * 0.55) * 16;
		ctx.beginPath();
		ctx.moveTo(endX + 10, endY);
		ctx.quadraticCurveTo(endX - 18, endY - 8, endX - 30, endY - 30);
		ctx.quadraticCurveTo(endX - 14, endY, endX - 30, endY + 30);
		ctx.quadraticCurveTo(endX - 18, endY + 8, endX + 10, endY);
		ctx.closePath();
		this._ink(ctx, fin);

		// Body segments, tapering and swaying with a phase lag so the wave
		// travels down the body instead of the whole thing wagging.
		for (let i = SEGMENTS; i >= 1; i--) {
			const x = -34 - (i - 1) * 17;
			const y = Math.sin(wobble - i * 0.55) * 16;
			const r = 19 - i * 1.6;
			ctx.beginPath();
			ctx.ellipse(x, y, r + 3, r, 0, 0, Math.PI * 2);
			this._ink(ctx, i % 2 ? color : shade(color, -0.08));
		}

		// Head.
		ctx.beginPath();
		ctx.ellipse(0, 0, 36, 22, 0, 0, Math.PI * 2);
		this._ink(ctx, color);

		// Horns.
		for (const side of [1, -1]) {
			ctx.beginPath();
			ctx.moveTo(6, -14 * side);
			ctx.lineTo(20, -34 * side);
			ctx.lineTo(24, -12 * side);
			ctx.closePath();
			this._ink(ctx, fin);
		}

		// Long whiskers.
		ctx.lineWidth = 4;
		for (const side of [1, -1]) {
			ctx.beginPath();
			ctx.moveTo(30, 4 * side);
			ctx.quadraticCurveTo(64, (14 + tail * 0.6) * side, 84, (-10 + tail * 1.2) * side);
			ctx.stroke();
		}
		ctx.lineWidth = 3;
	}

	_drawAvatar(f, scale) {
		const { ctx } = this;
		const r = 19 * scale;
		// Mirror with the body: the avatar belongs on the head, and the head
		// swaps sides when the fish turns around.
		const ax = 8 * scale * f.dir;
		const ay = -2 * scale;

		ctx.save();
		ctx.beginPath();
		ctx.arc(ax, ay, r, 0, Math.PI * 2);
		ctx.closePath();
		ctx.clip();

		const img = f.image;
		if (img && img.complete && img.naturalWidth > 0) {
			ctx.drawImage(img, ax - r, ay - r, r * 2, r * 2);
		} else {
			// Fallback: an initial. TikTok CDN URLs expire mid-stream, so this
			// is a normal state, not an error state.
			ctx.fillStyle = "#20364a";
			ctx.fillRect(ax - r, ay - r, r * 2, r * 2);
			ctx.fillStyle = "#cfe8ff";
			ctx.font = `${Math.round(r * 1.1)}px sans-serif`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillText((f.name || "?").slice(0, 1), ax, ay);
		}
		ctx.restore();

		ctx.strokeStyle = "rgba(255,255,255,0.85)";
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.arc(ax, ay, r, 0, Math.PI * 2);
		ctx.stroke();
	}

	/**
	 * Names are the scene's biggest legibility problem: 50 fish means 50
	 * labels, and in a crowd they stack into noise.
	 *
	 * A solid plate behind the text keeps an overlap legible rather than two
	 * fonts fighting. Beyond that the label follows the scene's own rule —
	 * prominence is paid:
	 *
	 *   koi / dragon   always named
	 *   gold           named, faded while idle
	 *   fry, idle      no label at all
	 *
	 * Fry are the overwhelming majority, so dropping their idle labels is what
	 * actually clears the water. They are not hidden — the moment they comment
	 * their name comes back at full strength alongside the bubble, which is
	 * exactly the "that one is me" moment worth protecting.
	 *
	 * @param {Object} f
	 * @param {number} scale
	 * @param {number} t
	 * @param {number} absY - the fish's y on the canvas, for clamping
	 */
	_drawName(f, scale, t, absY = Number.POSITIVE_INFINITY) {
		const { ctx } = this;
		const active = f.activeUntil > t;
		// Derived from the ladder rather than a hardcoded list of names, which
		// silently left `leviathan` out when that tier was added and faded the
		// most valuable fish in the pond.
		// A just-arrived fry must keep its name whatever its tier: the name is
		// the only thing a viewer can actually recognise themselves by.
		const welcoming = f.welcomeUntil > t;
		const prominent = f.crowned || welcoming || this._tierRank(f) >= 2;

		if (!active && !prominent && f.tier === "fry") return;
		const alpha = active || prominent ? 1 : 0.45;

		ctx.save();
		ctx.globalAlpha = alpha;
		ctx.font = NAME_FONT;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";

		// The king's name goes BELOW the body. Above it would have to clear the
		// crown, which on a leviathan puts it 230px up — off the top of the
		// canvas, since the king swims near the surface by design. Crown above,
		// caption below: no stack, nothing to clip, nothing to clamp.
		//
		// Safe precisely where the king is, because the throne band is kept
		// clear of other fish.
		const y = f.crowned
			? 42 * scale
			: Math.max(-34 * scale, TOP_MARGIN - absY);
		// measureText is a layout call. Doing it for 150 fish every frame was
		// the second-largest cost in the frame after shadowBlur; the width only
		// changes when the name does.
		if (f.nameWidth === undefined || f.nameWidthFor !== f.name) {
			f.nameWidth = Math.min(ctx.measureText(f.name).width, 190) + 14;
			f.nameWidthFor = f.name;
		}
		const w = f.nameWidth;

		// Gold among forty grey plates is what makes one findable at a glance.
		ctx.fillStyle = welcoming ? "rgba(104,68,8,0.88)" : "rgba(6,20,30,0.62)";
		ctx.beginPath();
		ctx.roundRect(-w / 2, y - 11, w, 22, 11);
		ctx.fill();
		if (welcoming) {
			ctx.strokeStyle = "#ffe58a";
			ctx.lineWidth = 2;
			ctx.stroke();
		}

		ctx.fillStyle = "#ffffff";
		ctx.fillText(f.name, 0, y + 1, 186);
		ctx.restore();
	}

	/**
	 * @param {Object} f
	 * @param {number} scale
	 * @param {number} absY - the fish's y on the canvas, for clamping
	 */
	_drawBubble(f, scale, absY = Number.POSITIVE_INFINITY) {
		const { ctx } = this;
		ctx.save();
		ctx.font = BUBBLE_FONT;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";

		const text = f.bubbleText;
		if (f.bubbleWidthFor !== text) {
			f.bubbleWidth = Math.min(ctx.measureText(text).width, 360) + 22;
			f.bubbleWidthFor = text;
		}
		const w = f.bubbleWidth;
		// The king's name sits below the body, so the bubble keeps its usual
		// place above — it only has to clear the crown, not the name too.
		const y = Math.max((f.crowned ? -96 : -62) * scale, TOP_MARGIN + 26 - absY);

		ctx.fillStyle = "rgba(255,255,255,0.95)";
		ctx.beginPath();
		ctx.roundRect(-w / 2, y - 15, w, 30, 12);
		ctx.fill();
		// Tail on the speech bubble, so it reads as speech rather than a badge.
		ctx.beginPath();
		ctx.moveTo(-6, y + 14);
		ctx.lineTo(0, y + 23);
		ctx.lineTo(6, y + 14);
		ctx.closePath();
		ctx.fill();

		ctx.fillStyle = "#12212e";
		ctx.fillText(text, 0, y, 356);
		ctx.restore();
	}

	_drawEffect(e, t) {
		const { ctx } = this;
		const age = (t - e.born) / e.ms;
		if (age < 0 || age > 1) return;

		// Effects anchored to a fish follow it rather than hanging in the water.
		// A surge is the exception: it stays where it was set off, because a
		// wavefront that chases its own source is not a wavefront.
		const host = e.follow && e.kind !== "surge" ? this.fish.get(e.follow) : null;
		const x = host ? host.x + (host.pushX ?? 0) : e.x;
		const y = host ? host.y + (host.pushY ?? 0) : e.y;

		ctx.save();
		ctx.globalAlpha = 1 - age;

		switch (e.kind) {
			case "sparkle":
				ctx.fillStyle = "#ffe9a8";
				for (let i = 0; i < 6; i++) {
					const a = (i / 6) * Math.PI * 2 + age * 3;
					ctx.beginPath();
					ctx.arc(x + Math.cos(a) * 40 * age, y + Math.sin(a) * 40 * age, 3, 0, Math.PI * 2);
					ctx.fill();
				}
				break;

			case "ripple":
				ctx.strokeStyle = "#bfe6ff";
				ctx.lineWidth = 3;
				for (const mul of [1, 0.6]) {
					ctx.beginPath();
					ctx.arc(x, y, 20 + age * 120 * mul, 0, Math.PI * 2);
					ctx.stroke();
				}
				break;

			case "spotlight":
				ctx.fillStyle = "rgba(255,220,150,0.16)";
				ctx.beginPath();
				ctx.moveTo(x - 90, this.cfg.water.top - 120);
				ctx.lineTo(x + 90, this.cfg.water.top - 120);
				ctx.lineTo(x + 190, y + 90);
				ctx.lineTo(x - 190, y + 90);
				ctx.closePath();
				ctx.fill();
				break;

			case "burst":
				ctx.strokeStyle = "#ffd98a";
				ctx.lineWidth = 4;
				ctx.beginPath();
				ctx.arc(x, y, 10 + age * 90, 0, Math.PI * 2);
				ctx.stroke();
				break;

			case "surge": {
				// The push itself already happened as an impulse; this is the
				// wave you see travelling out with it. Three rings staggered in
				// time read as a wavefront rather than one expanding circle.
				ctx.strokeStyle = "#cfe4ff";
				for (let i = 0; i < 3; i++) {
					const ringAge = age * 1.5 - i * 0.16;
					if (ringAge <= 0 || ringAge >= 1) continue;
					ctx.globalAlpha = (1 - ringAge) * 0.75;
					ctx.lineWidth = 6 * (1 - ringAge);
					ctx.beginPath();
					ctx.arc(x, y, 30 + ringAge * this.cfg.surge.radius, 0, Math.PI * 2);
					ctx.stroke();
				}
				ctx.globalAlpha = 1 - age;
				ctx.fillStyle = "rgba(207,228,255,0.10)";
				ctx.beginPath();
				ctx.arc(x, y, 30 + Math.min(age * 1.5, 1) * this.cfg.surge.radius, 0, Math.PI * 2);
				ctx.fill();
				break;
			}

			case "bubbleUp":
				ctx.fillStyle = "rgba(210,240,255,0.8)";
				ctx.beginPath();
				ctx.arc(x, y - age * 160, 4 + age * 3, 0, Math.PI * 2);
				ctx.fill();
				break;

			case "splash": {
				// Rings flattened against the surface, plus droplets thrown up
				// and pulled back down. Without the droplets it reads as a
				// ripple rather than an impact.
				ctx.strokeStyle = "#dff1ff";
				ctx.lineWidth = 4 * (1 - age);
				for (const mul of [1, 0.62]) {
					ctx.globalAlpha = (1 - age) * 0.85;
					ctx.beginPath();
					ctx.ellipse(x, y, (14 + age * 90) * mul, (5 + age * 22) * mul, 0, 0, Math.PI * 2);
					ctx.stroke();
				}

				ctx.fillStyle = "#eaf7ff";
				for (let i = 0; i < 7; i++) {
					const dir = i % 2 ? 1 : -1;
					const spread = (0.35 + (i % 4) * 0.3) * dir;
					// A parabola: up fast, then down. age*age is the fall.
					const dx = spread * 110 * age;
					const dy = -70 * age + 150 * age * age;
					ctx.globalAlpha = 1 - age;
					ctx.beginPath();
					ctx.arc(x + dx, y + dy, 3.6 * (1 - age * 0.5), 0, Math.PI * 2);
					ctx.fill();
				}
				break;
			}
		}

		if (e.label && age < 0.7) {
			ctx.font = "bold 20px sans-serif";
			ctx.textAlign = "center";
			ctx.lineWidth = 4;
			ctx.strokeStyle = "rgba(0,0,0,0.7)";
			ctx.fillStyle = "#ffe9a8";
			ctx.strokeText(e.label, x, y - 60 - age * 30);
			ctx.fillText(e.label, x, y - 60 - age * 30);
		}

		ctx.restore();
	}

	_countFps(t) {
		this.frames++;
		if (t - this._lastFpsAt >= 1000) {
			this.fps = this.frames;
			this.frames = 0;
			this._lastFpsAt = t;
		}
	}
}
