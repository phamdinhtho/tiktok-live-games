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

/** Body colour per tier. Dragon also gets a glow, handled separately. */
const TIER_COLORS = {
	fry: "#7fb2d9",
	gold: "#f2c14e",
	koi: "#f28f4b",
	dragon: "#e0533d",
};

export class AquariumRenderer {
	/**
	 * @param {HTMLElement} mount
	 * @param {typeof CONFIG} [config]
	 */
	constructor(mount, config = CONFIG) {
		this.cfg = config;
		this.mount = mount;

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
		img.crossOrigin = "anonymous";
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
			swim(f, tierForCoins(f.coins, this.cfg).speed);
		}

		// Effects are removed once expired, not left to accumulate — this is
		// the array that quietly grows for three hours if nobody prunes it.
		this.fx = this.fx.filter((e) => t - e.born < e.ms);
	}

	_draw(t) {
		const { ctx } = this;
		ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

		this._drawWater(t);

		for (const f of this.ambient) this._drawAmbient(f);

		// Draw back-to-front so lower fish overlap higher ones — cheap depth.
		const ordered = [...this.fish.values()].sort((a, b) => a.y - b.y);
		for (const f of ordered) this._drawFish(f, t);

		for (const e of this.fx) this._drawEffect(e, t);
	}

	_drawWater(t) {
		const { ctx } = this;
		const w = this.cfg.water;

		// Faint caustic bands. Cheap, and stops the water reading as flat.
		ctx.save();
		ctx.globalAlpha = 0.06;
		ctx.fillStyle = "#bfe6ff";
		for (let i = 0; i < 6; i++) {
			const y = w.top + ((t / 60 + i * 140) % (w.bottom - w.top));
			ctx.fillRect(w.left, y, w.right - w.left, 22);
		}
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
		const scale = tier.scale;
		const tail = Math.sin(f.wobble) * 6;

		ctx.save();
		ctx.translate(f.x, f.y);

		if (tier.glow || f.glowUntil > t) {
			ctx.shadowColor = tier.glow ? "#ffd98a" : "#8ce0ff";
			ctx.shadowBlur = 28;
		}

		ctx.save();
		ctx.scale(f.dir * scale, scale);
		this._fishBody(ctx, TIER_COLORS[f.tier] ?? TIER_COLORS.fry, tail);
		ctx.restore();

		ctx.shadowBlur = 0;
		this._drawAvatar(f, scale);
		this._drawName(f, scale);
		if (f.bubbleUntil > t) this._drawBubble(f, scale);

		ctx.restore();
	}

	/** Body drawn around the origin so callers control position and facing. */
	_fishBody(ctx, color, tail) {
		ctx.fillStyle = color;
		ctx.beginPath();
		ctx.ellipse(0, 0, 26, 15, 0, 0, Math.PI * 2);
		ctx.fill();

		ctx.beginPath();
		ctx.moveTo(-24, 0);
		ctx.lineTo(-42, tail - 12);
		ctx.lineTo(-42, tail + 12);
		ctx.closePath();
		ctx.fill();
	}

	_drawAvatar(f, scale) {
		const { ctx } = this;
		const r = 15 * scale;
		ctx.save();
		ctx.beginPath();
		ctx.arc(6 * scale, -2 * scale, r, 0, Math.PI * 2);
		ctx.closePath();
		ctx.clip();

		const img = f.image;
		if (img && img.complete && img.naturalWidth > 0) {
			ctx.drawImage(img, 6 * scale - r, -2 * scale - r, r * 2, r * 2);
		} else {
			// Fallback: an initial. TikTok CDN URLs expire, so this is a normal
			// state, not an error state.
			ctx.fillStyle = "#20364a";
			ctx.fillRect(6 * scale - r, -2 * scale - r, r * 2, r * 2);
			ctx.fillStyle = "#cfe8ff";
			ctx.font = `${Math.round(r)}px sans-serif`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillText((f.name || "?").slice(0, 1), 6 * scale, -2 * scale);
		}
		ctx.restore();

		ctx.strokeStyle = "rgba(255,255,255,0.85)";
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.arc(6 * scale, -2 * scale, r, 0, Math.PI * 2);
		ctx.stroke();
	}

	_drawName(f, scale) {
		const { ctx } = this;
		ctx.font = "16px sans-serif";
		ctx.textAlign = "center";
		ctx.textBaseline = "alphabetic";
		ctx.lineWidth = 4;
		ctx.strokeStyle = "rgba(0,0,0,0.75)";
		ctx.fillStyle = "#ffffff";
		const y = -26 * scale;
		ctx.strokeText(f.name, 0, y);
		ctx.fillText(f.name, 0, y);
	}

	_drawBubble(f, scale) {
		const { ctx } = this;
		ctx.font = "17px sans-serif";
		ctx.textAlign = "center";
		const text = f.bubbleText;
		const w = Math.min(ctx.measureText(text).width + 20, 420);
		const y = -50 * scale;

		ctx.fillStyle = "rgba(255,255,255,0.92)";
		ctx.beginPath();
		ctx.roundRect(-w / 2, y - 22, w, 30, 10);
		ctx.fill();

		ctx.fillStyle = "#12212e";
		ctx.textBaseline = "middle";
		ctx.fillText(text, 0, y - 7, 400);
	}

	_drawEffect(e, t) {
		const { ctx } = this;
		const age = (t - e.born) / e.ms;
		if (age < 0 || age > 1) return;

		// Effects anchored to a fish follow it rather than hanging in the water.
		const host = e.follow ? this.fish.get(e.follow) : null;
		const x = host ? host.x : e.x;
		const y = host ? host.y : e.y;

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
