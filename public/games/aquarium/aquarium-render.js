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

import { CONFIG, tierForCoins } from "./config.js";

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

	_spawn(data) {
		if (this.fish.has(data.id)) return;
		this.fish.set(data.id, {
			...data,
			// Motion state lives here, not in the engine: it is presentation.
			targetX: data.x,
			targetY: data.y,
			wobble: data.phase ?? 0,
			bubbleText: "",
			bubbleUntil: 0,
			activeUntil: performance.now() + 8000,
			glowUntil: data.returning ? performance.now() + 2500 : 0,
			image: this._avatar(data.avatar),
		});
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

		// Sharp attack, quick decay — the shape of a drum hit. A sine would
		// give a slow swell that reads as drifting rather than as a beat.
		this.pulse = this.beatMs ? (1 - ((t % this.beatMs) / this.beatMs)) ** 3 : 0;

		const swim = (f, speed) => {
			const dx = f.targetX - f.x;
			const dy = f.targetY - f.y;
			if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
				f.targetX = w.left + Math.random() * (w.right - w.left);
				f.targetY = w.top + Math.random() * (w.bottom - w.top);
			}
			f.x += dx * 0.004 * speed;
			f.y += dy * 0.004 * speed;
			f.dir = dx >= 0 ? 1 : -1;
			f.wobble += 0.05 * speed;
		};

		for (const f of this.ambient) swim(f, 0.8);
		for (const f of this.fish.values()) {
			const tier = tierForCoins(f.coins, this.cfg);
			swim(f, tier.speed);

			// Shockwave displacement lives beside the swim target rather than
			// replacing it, so a push never fights the pathfinding or strands a
			// fish outside the water. It simply decays back to zero.
			if (f.pushX || f.pushY) {
				f.pushX *= 0.94;
				f.pushY *= 0.94;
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

	_draw(t) {
		const { ctx } = this;
		ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

		this._drawBackground(t);

		for (const f of this.ambient) this._drawAmbient(f);

		// Draw back-to-front so lower fish overlap higher ones — cheap depth.
		const ordered = [...this.fish.values()].sort((a, b) => a.y - b.y);
		for (const f of ordered) this._drawFish(f, t);

		for (const e of this.fx) this._drawEffect(e, t);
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
		ctx.scale(f.dir * f.scale, f.scale);
		ctx.globalAlpha = 0.35;
		this._fishBody(ctx, "#9fd0e8", Math.sin(f.wobble) * 4);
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
		const scale = tier.scale * (1 + beat * 0.05);
		const lift = beat * 7 * tier.scale;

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

		ctx.save();
		ctx.scale(f.dir * scale, scale);
		this._fishBody(ctx, TIER_COLORS[f.tier] ?? TIER_COLORS.fry, tail);
		ctx.restore();

		this._drawAvatar(f, scale);
		this._drawName(f, scale, t);
		if (f.bubbleUntil > t) this._drawBubble(f, scale);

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

	/** Body drawn around the origin so callers control position and facing. */
	_fishBody(ctx, color, tail) {
		ctx.fillStyle = color;
		ctx.beginPath();
		ctx.ellipse(0, 0, 34, 20, 0, 0, Math.PI * 2);
		ctx.fill();

		ctx.beginPath();
		ctx.moveTo(-31, 0);
		ctx.lineTo(-54, tail - 15);
		ctx.lineTo(-54, tail + 15);
		ctx.closePath();
		ctx.fill();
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
	 */
	_drawName(f, scale, t) {
		const { ctx } = this;
		const active = f.activeUntil > t;
		const prominent = f.tier === "koi" || f.tier === "dragon";

		if (!active && !prominent && f.tier === "fry") return;
		const alpha = active || prominent ? 1 : 0.45;

		ctx.save();
		ctx.globalAlpha = alpha;
		ctx.font = NAME_FONT;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";

		const y = -34 * scale;
		// measureText is a layout call. Doing it for 150 fish every frame was
		// the second-largest cost in the frame after shadowBlur; the width only
		// changes when the name does.
		if (f.nameWidth === undefined || f.nameWidthFor !== f.name) {
			f.nameWidth = Math.min(ctx.measureText(f.name).width, 190) + 14;
			f.nameWidthFor = f.name;
		}
		const w = f.nameWidth;

		ctx.fillStyle = "rgba(6,20,30,0.62)";
		ctx.beginPath();
		ctx.roundRect(-w / 2, y - 11, w, 22, 11);
		ctx.fill();

		ctx.fillStyle = "#ffffff";
		ctx.fillText(f.name, 0, y + 1, 186);
		ctx.restore();
	}

	_drawBubble(f, scale) {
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
		const y = -62 * scale;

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
