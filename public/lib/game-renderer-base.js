/**
 * game-renderer-base.js
 * Base Canvas 2D renderer for all game overlays.
 *
 * Subclasses must provide:
 *   - _drawEntity(ctx, entity, scale, t) — draw the entity (fish/lantern) at origin facing +x
 *   - _drawBackground(t) — draw background (water/mist/none)
 *   - _drawSpecialPosition(t) — draw crown/altar indicator
 *   - _buildEntitySprites() — pre-render entity sprites for cached tiers
 *   - _drawEffect(e, t) — draw gift effects (sparkle/ripple/blessing)
 *   - TIER_COLORS — color map per tier
 *   - ENTITY_SPEC — bounding box per cached tier for sprite baking
 *
 * Optional overrides:
 *   - _drawAvatar(entity, scale) — custom avatar rendering
 *   - _drawName(entity, scale, t, absY) — custom name label
 *   - _drawBubble(entity, scale, absY) — custom chat bubble
 *   - _drawWelcome(entity, scale, t) — arrival highlight
 *   - _capWelcomes(now) — limit simultaneous arrival highlights
 *   - _shockwave(cx, cy) — push entities from a point (for surge/blessing)
 *
 * @module lib/game-renderer-base
 */

const FRAME_MS = 1000 / 60;
const BODY_FRAMES = 16;
const BODY_SPRITE_SS = 2;
const TWO_PI = Math.PI * 2;
const TOP_MARGIN = 26;
const OUTLINE = "#0d2233";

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

function shade(hex, amount) {
	const n = Number.parseInt(hex.slice(1), 16);
	const mix = (c) =>
		Math.max(0, Math.min(255, Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount)));
	const r = mix((n >> 16) & 255);
	const g = mix((n >> 8) & 255);
	const b = mix(n & 255);
	return `rgb(${r},${g},${b})`;
}

export class GameRendererBase {
	/**
	 * @param {HTMLElement} mount
	 * @param {Object} config
	 * @param {{background?: string, bpm?: number}} opts
	 */
	constructor(mount, config, opts = {}) {
		this.cfg = config;
		this.mount = mount;
		this.background = opts.background ?? config.background ?? "none";

		this.beatMs = clampBpm(opts.bpm ?? config.bpm) > 0
			? 60000 / clampBpm(opts.bpm ?? config.bpm)
			: 0;
		this.bpm = this.beatMs ? Math.round(60000 / this.beatMs) : 0;
		this.pulse = 0;

		this.canvas = document.createElement("canvas");
		this.canvas.width = config.stage.width;
		this.canvas.height = config.stage.height;
		mount.appendChild(this.canvas);
		this.ctx = this.canvas.getContext("2d");

		/** @type {Map<string, Object>} id → rendered entity */
		this.entities = new Map();
		/** @type {Object[]} transient visual effects */
		this.fx = [];
		/** @type {Map<string, Object>} hint text metrics cache */
		this._hintMetrics = new Map();
		/** rAF stamp of first frame */
		this._startedAt = 0;
		/** @type {Map<string, HTMLImageElement|null>} url → image */
		this.avatars = new Map();
		/** Ambient entities, not backed by any viewer */
		this.ambient = [];

		this.frames = 0;
		this.fps = 0;
		this._lastFpsAt = 0;
		this._raf = null;

		this._seedAmbient();
		this._buildGlowSprite();
		this._buildEntitySprites();
	}

	// ==========================================
	// ABSTRACT METHODS (must be implemented by subclass)
	// ==========================================

	/**
	 * Draw the entity body at origin facing +x. Caller handles position, scale, facing.
	 * @param {CanvasRenderingContext2D} ctx
	 * @param {Object} entity
	 * @param {number} scale
	 * @param {number} t - rAF timestamp
	 */
	_drawEntity(ctx, entity, scale, t) {
		throw new Error("_drawEntity() must be implemented by subclass");
	}

	/**
	 * Draw background (water/mist/none).
	 * @param {number} t
	 */
	_drawBackground(t) {
		throw new Error("_drawBackground() must be implemented by subclass");
	}

	/**
	 * Draw special position indicator (crown/altar).
	 * @param {number} t
	 */
	_drawSpecialPosition(t) {
		throw new Error("_drawSpecialPosition() must be implemented by subclass");
	}

	/**
	 * Pre-render entity sprites for cached tiers.
	 */
	_buildEntitySprites() {
		throw new Error("_buildEntitySprites() must be implemented by subclass");
	}

	/**
	 * Draw a gift effect.
	 * @param {Object} e
	 * @param {number} t
	 */
	_drawEffect(e, t) {
		throw new Error("_drawEffect() must be implemented by subclass");
	}

	// ==========================================
	// TIER COLORS & ENTITY SPEC (must be defined by subclass)
	// ==========================================

	/** @type {Record<string, string>} */
	get TIER_COLORS() {
		throw new Error("TIER_COLORS getter must be implemented by subclass");
	}

	/** @type {Record<string, {w: number, h: number, ox: number, oy: number}>} */
	get ENTITY_SPEC() {
		throw new Error("ENTITY_SPEC getter must be implemented by subclass");
	}

	// ==========================================
	// COMMANDS
	// ==========================================

	/**
	 * Execute commands from engine.
	 * @param {{op: string, [k: string]: any}[]} cmds
	 */
	run(cmds) {
		for (const c of cmds) {
			const target = this.entities.get(c.id ?? c.viewerId);
			if (target) target.activeUntil = performance.now() + 8000;

			switch (c.op) {
				case "spawn":
					this._spawn(c.entity);
					break;
				case "despawn":
					this.entities.delete(c.id);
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

	_spawn(data) {
		if (this.entities.has(data.id)) return;
		this.entities.set(data.id, {
			...data,
			y: -60 - Math.random() * 140,
			entering: true,
			vy: 0,
			targetX: data.x,
			targetY: data.y,
			wobble: data.phase ?? 0,
			bubbleText: "",
			bubbleUntil: 0,
			activeUntil: performance.now() + 8000,
			glowUntil: data.returning ? performance.now() + 2500 : 0,
			welcomeUntil: performance.now() + (this.cfg.welcome?.ms ?? 0),
			image: this._avatar(data.avatar),
		});
		this._capWelcomes(performance.now());
	}

	_relabel(c) {
		const e = this.entities.get(c.id);
		if (!e) return;
		e.name = c.name;
		if (c.avatar && c.avatar !== e.avatar) {
			e.avatar = c.avatar;
			e.image = this._avatar(c.avatar);
		}
	}

	_crown(c) {
		const old = c.previous ? this.entities.get(c.previous) : null;
		if (old) old.atSpecialPosition = false;

		const next = c.id ? this.entities.get(c.id) : null;
		if (!next) return;
		next.atSpecialPosition = true;
		next.glowUntil = performance.now() + 3000;
		this.fx.push({ kind: "burst", x: next.x, y: next.y, born: performance.now(), ms: 1200 });

		const sp = this.cfg.specialPosition ?? this.cfg.throne ?? this.cfg.altar;
		next.targetY = sp.top + Math.random() * (sp.bottom - sp.top);
		next.targetX = this.canvas.width / 2 + (Math.random() - 0.5) * 400;
	}

	_bubble(c) {
		const e = this.entities.get(c.id);
		if (!e) return;
		e.bubbleText = c.text;
		e.bubbleUntil = performance.now() + c.ms;
	}

	_promote(c) {
		const e = this.entities.get(c.id);
		if (!e) return;
		e.tier = c.to;
		e.coins = c.coins;
		e.glowUntil = performance.now() + 4000;
		this.fx.push({ kind: "burst", x: e.x, y: e.y, born: performance.now(), ms: 1400 });
	}

	_effect(c) {
		const e = this.entities.get(c.id);
		if (!e) return;

		this.fx.push({
			kind: c.preset.type,
			x: e.x,
			y: e.y,
			follow: c.id,
			label: c.count > 1 ? `${c.giftName} x${c.count}` : c.giftName,
			born: performance.now(),
			ms: c.preset.duration,
		});

		if (c.preset.type === "surge" || c.preset.type === "blessing") this._shockwave(e.x, e.y);
	}

	_shockwave(cx, cy) {
		const { radius, strength } = this.cfg.surge ?? this.cfg.blessing ?? { radius: 400, strength: 120 };
		for (const other of this.entities.values()) {
			const dx = other.x - cx;
			const dy = other.y - cy;
			const dist = Math.hypot(dx, dy);
			if (dist > radius) continue;
			const nx = dist < 1 ? Math.random() - 0.5 : dx / dist;
			const ny = dist < 1 ? Math.random() - 0.5 : dy / dist;
			const falloff = 1 - dist / radius;
			other.pushX = (other.pushX ?? 0) + nx * strength * falloff;
			other.pushY = (other.pushY ?? 0) + ny * strength * falloff;
		}
	}

	_rise(c) {
		const e = this.entities.get(c.id);
		if (!e) return;
		for (let i = 0; i < c.count; i++) {
			this.fx.push({
				kind: "bubbleUp",
				x: e.x + (Math.random() - 0.5) * 30,
				y: e.y,
				born: performance.now() + i * 120,
				ms: 1800,
			});
		}
	}

	// ==========================================
	// AVATARS
	// ==========================================

	_avatar(url) {
		if (!url) return null;
		if (this.avatars.has(url)) return this.avatars.get(url);

		const img = new Image();
		img.referrerPolicy = "no-referrer";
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
		const area = this.cfg.courtyard ?? this.cfg.water;
		if (!area) return;
		for (let i = 0; i < (this.cfg.ambientLanterns ?? this.cfg.ambientFish ?? 0); i++) {
			this.ambient.push({
				x: area.left + Math.random() * (area.right - area.left),
				y: area.top + Math.random() * (area.bottom - area.top),
				targetX: area.left + Math.random() * (area.right - area.left),
				targetY: area.top + Math.random() * (area.bottom - area.top),
				dir: Math.random() < 0.5 ? 1 : -1,
				wobble: Math.random() * Math.PI * 2,
				scale: 0.5 + Math.random() * 0.3,
			});
		}
	}

	_update(t) {
		const area = this.cfg.courtyard ?? this.cfg.water;
		if (!area) return;

		const k = Math.min(4, (t - (this._lastT ?? t - FRAME_MS)) / FRAME_MS) || 1;
		this._lastT = t;
		if (!this._startedAt) this._startedAt = t;

		this.pulse = this.beatMs ? (1 - ((t % this.beatMs) / this.beatMs)) ** 3 : 0;

		const sp = this.cfg.specialPosition ?? this.cfg.throne ?? this.cfg.altar;

		const swim = (ent, speed, role = "ambient") => {
			const dx = ent.targetX - ent.x;
			const dy = ent.targetY - ent.y;
			if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
				ent.targetX = area.left + Math.random() * (area.right - area.left);
				ent.targetY = role === "special"
					? sp.top + Math.random() * (sp.bottom - sp.top)
					: sp.bottom + Math.random() * (area.bottom - sp.bottom);
			}

			if (role === "special" && ent.targetY > sp.bottom) {
				ent.targetY = sp.top + Math.random() * (sp.bottom - sp.top);
			}

			const eff = role === "special" && ent.y > sp.bottom ? Math.max(speed, 2.2) : speed;

			ent.x += dx * 0.004 * eff * k;
			ent.y += dy * 0.004 * eff * k;

			if (role !== "special" && ent.y < sp.bottom) {
				ent.y += (sp.bottom - ent.y) * (sp.clearance ?? 0.05) * k;
			}

			ent.dir = dx >= 0 ? 1 : -1;
			ent.wobble += 0.05 * eff * k;
		};

		for (const e of this.ambient) swim(e, 0.8);
		for (const e of this.entities.values()) {
			const tier = this.tierForCoins(e.coins);
			if (e.entering) {
				e.vy += 1.15 * k;
				e.y += e.vy * k;
				e.wobble += 0.12 * k;
				if (e.y >= area.top) {
					e.entering = false;
					e.vy = 0;
					e.y = area.top;
					this.fx.push({ kind: "splash", x: e.x, y: area.top, born: t, ms: 900 });
				}
				continue;
			}

			swim(e, tier.speed, e.atSpecialPosition ? "special" : "commoner");

			if (e.pushX || e.pushY) {
				const decay = 0.94 ** k;
				e.pushX *= decay;
				e.pushY *= decay;
				if (Math.abs(e.pushX) < 0.5) e.pushX = 0;
				if (Math.abs(e.pushY) < 0.5) e.pushY = 0;
			}

			if (tier.trail) {
				e.trail = e.trail ?? [];
				e.trail.push({
					x: clamp(e.x + (e.pushX ?? 0), area.left, area.right),
					y: clamp(e.y + (e.pushY ?? 0), area.top, area.bottom),
				});
				if (e.trail.length > 14) e.trail.shift();
			} else if (e.trail) {
				delete e.trail;
			}
		}

		this.fx = this.fx.filter((e) => t - e.born < e.ms);
		this._capWelcomes(t);
	}

	_capWelcomes(now) {
		const max = this.cfg.welcome?.max ?? 4;
		const lit = [];
		for (const e of this.entities.values()) if (e.welcomeUntil > now) lit.push(e);
		if (lit.length <= max) return;
		lit.sort((a, b) => a.welcomeUntil - b.welcomeUntil);
		for (let i = 0; i < lit.length - max; i++) lit[i].welcomeUntil = 0;
	}

	_drawWelcome(e, scale, t) {
		const ms = this.cfg.welcome?.ms ?? 0;
		if (!ms) return;
		const { ctx } = this;
		const age = clamp(1 - (e.welcomeUntil - t) / ms, 0, 1);

		ctx.save();
		ctx.strokeStyle = "#ffe58a";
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

	_draw(t) {
		const { ctx } = this;
		ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

		this._drawBackground(t);
		this._drawSpecialPosition(t);

		for (const e of this.ambient) this._drawAmbient(e);

		for (const e of this._drawOrder()) this._drawEntityWrapper(e, t);

		for (const e of this.fx) this._drawEffect(e, t);

		this._drawHint(t);
	}

	_drawEntityWrapper(e, t) {
		const { ctx } = this;
		const tier = this.tierForCoins(e.coins);
		const tail = Math.sin(e.wobble) * 6;

		const beat = this.pulse * (0.72 + 0.28 * Math.sin(e.phase ?? 0));
		const es = this.cfg.entityScale ?? 1;
		const beatMul = 1 + beat * 0.05;
		const scale = tier.scale * beatMul * es;
		const lift = beat * 7 * tier.scale * es;

		const area = this.cfg.courtyard ?? this.cfg.water;
		const px = clamp(e.x + (e.pushX ?? 0), area.left, area.right);
		const py = clamp(e.y + (e.pushY ?? 0), area.top, area.bottom);

		if (e.trail) this._drawTrail(e, scale);

		ctx.save();
		ctx.translate(px, py - lift);

		if (tier.glow || tier.aura || e.glowUntil > t) {
			const s = 150 * scale;
			ctx.globalAlpha = (e.glowUntil > t ? 1 : 0.75) * (0.8 + beat * 0.35);
			ctx.drawImage(this._glow, -s / 2, -s / 2, s, s);
			ctx.globalAlpha = 1;
		}

		if (e.welcomeUntil > t) this._drawWelcome(e, scale, t);

		const sprite = this._bodySprites.get(e.tier);
		ctx.save();
		if (e.entering) ctx.rotate(Math.min(e.vy / 26, 1) * 1.15 * e.dir);
		if (sprite) {
			ctx.scale(e.dir * beatMul * es, beatMul * es);
			const i = Math.floor((((e.wobble % TWO_PI) + TWO_PI) % TWO_PI) / TWO_PI * BODY_FRAMES);
			ctx.drawImage(sprite.frames[i], -sprite.ox, -sprite.oy, sprite.w, sprite.h);
		} else {
			ctx.scale(e.dir * scale, scale);
			this._drawEntity(ctx, e, scale, t);
		}
		ctx.restore();

		this._drawAvatar(e, scale);
		if (e.atSpecialPosition) this._drawSpecialPositionMarker(e, scale, t);
		this._drawName(e, scale, t, py - lift);
		if (e.bubbleUntil > t) this._drawBubble(e, scale, py - lift);

		ctx.restore();
	}

	_drawOrder() {
		return [...this.entities.values()].sort((a, b) => {
			if (a.atSpecialPosition !== b.atSpecialPosition) return a.atSpecialPosition ? 1 : -1;
			const rank = this._tierRank(a) - this._tierRank(b);
			if (rank !== 0) return rank;
			return a.y - b.y;
		});
	}

	_tierRank(e) {
		if (!this._rankByTier) {
			this._rankByTier = new Map();
			const n = this.cfg.tiers.length;
			this.cfg.tiers.forEach((t, i) => this._rankByTier.set(t.name, n - 1 - i));
		}
		return this._rankByTier.get(e.tier) ?? 0;
	}

	_drawAmbient(e) {
		const { ctx } = this;
		ctx.save();
		ctx.translate(e.x, e.y);
		const es = this.cfg.entityScale ?? 1;
		ctx.scale(e.dir * e.scale * es, e.scale * es);
		ctx.globalAlpha = 0.35;
		this._drawEntity(ctx, { tier: "sprout", tier: "fry" }, 1, 0); // fallback to base tier
		ctx.restore();
	}

	_drawTrail(e, scale) {
		const { ctx } = this;
		const n = e.trail.length;
		ctx.save();
		ctx.fillStyle = this.TIER_COLORS[e.tier] ?? this.TIER_COLORS.fry ?? this.TIER_COLORS.sprout;
		for (let i = 0; i < n; i++) {
			const p = e.trail[i];
			const age = i / n;
			ctx.globalAlpha = age * 0.16;
			ctx.beginPath();
			ctx.ellipse(p.x, p.y, 26 * scale * age, 13 * scale * age, 0, 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.restore();
	}

	_drawAvatar(e, scale) {
		const { ctx } = this;
		const r = 19 * scale;
		const ax = 8 * scale * e.dir;
		const ay = -2 * scale;

		ctx.save();
		ctx.beginPath();
		ctx.arc(ax, ay, r, 0, Math.PI * 2);
		ctx.closePath();
		ctx.clip();

		const img = e.image;
		if (img && img.complete && img.naturalWidth > 0) {
			ctx.drawImage(img, ax - r, ay - r, r * 2, r * 2);
		} else {
			ctx.fillStyle = "#20364a";
			ctx.fillRect(ax - r, ay - r, r * 2, r * 2);
			ctx.fillStyle = "#cfe8ff";
			ctx.font = `${Math.round(r * 1.1)}px sans-serif`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillText((e.name || "?").slice(0, 1), ax, ay);
		}
		ctx.restore();

		ctx.strokeStyle = "rgba(255,255,255,0.85)";
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.arc(ax, ay, r, 0, Math.PI * 2);
		ctx.stroke();
	}

	_drawSpecialPositionMarker(e, scale, t) {
		// Override in subclass for crown/altar specific marker
	}

	_drawName(e, scale, t, absY = Number.POSITIVE_INFINITY) {
		const { ctx } = this;
		const active = e.activeUntil > t;
		const welcoming = e.welcomeUntil > t;
		const prominent = e.atSpecialPosition || welcoming || this._tierRank(e) >= 2;

		if (!active && !prominent && (e.tier === "fry" || e.tier === "sprout")) return;
		const alpha = active || prominent ? 1 : 0.45;

		ctx.save();
		ctx.globalAlpha = alpha;
		ctx.font = "600 15px system-ui, sans-serif";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";

		const y = e.atSpecialPosition
			? 42 * scale
			: Math.max(-34 * scale, TOP_MARGIN - absY);

		if (e.nameWidth === undefined || e.nameWidthFor !== e.name) {
			e.nameWidth = Math.min(ctx.measureText(e.name).width, 190) + 14;
			e.nameWidthFor = e.name;
		}
		const w = e.nameWidth;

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
		ctx.fillText(e.name, 0, y + 1, 186);
		ctx.restore();
	}

	_drawBubble(e, scale, absY = Number.POSITIVE_INFINITY) {
		const { ctx } = this;
		ctx.save();
		ctx.font = "16px system-ui, sans-serif";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";

		const text = e.bubbleText;
		if (e.bubbleWidthFor !== text) {
			e.bubbleWidth = Math.min(ctx.measureText(text).width, 360) + 22;
			e.bubbleWidthFor = text;
		}
		const w = e.bubbleWidth;
		const y = Math.max((e.atSpecialPosition ? -96 : -62) * scale, TOP_MARGIN + 26 - absY);

		ctx.fillStyle = "rgba(255,255,255,0.95)";
		ctx.beginPath();
		ctx.roundRect(-w / 2, y - 15, w, 30, 12);
		ctx.fill();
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

	_drawHint(t) {
		const hint = this.hintAt(t - this._startedAt);
		if (!hint) return;

		const { ctx } = this;
		const area = this.cfg.courtyard ?? this.cfg.water;
		const sp = this.cfg.specialPosition ?? this.cfg.throne ?? this.cfg.altar;
		const maxWidth = (area.right - area.left) * 0.92;

		let m = this._hintMetrics.get(hint.text);
		if (!m) {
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

		const cx = (area.left + area.right) / 2;
		const cy = (area.top + sp.top) / 2;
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

	_countFps(t) {
		this.frames++;
		if (t - this._lastFpsAt >= 1000) {
			this.fps = this.frames;
			this.frames = 0;
			this._lastFpsAt = t;
		}
	}

	// ==========================================
	// HOOKS FOR SUBCLASS (optional override)
	// ==========================================

	/** Override to provide custom hint lines */
	hintAt(elapsedMs) {
		const h = this.cfg.hints;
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

	/** Override for tier resolver used in renderer */
	tierForCoins(coins) {
		return this.cfg.tiers.find((t) => coins >= t.minCoins) ?? this.cfg.tiers[this.cfg.tiers.length - 1];
	}
}