/**
 * temple-engine.js
 * Chùa Linh Ứng engine — extends GameEngineBase with the temple's rules.
 *
 * Pure state machine: no DOM, no canvas, no timers. `apply(event)` and
 * `sweep()` return commands for the renderer; the clock is always passed in.
 *
 * Who is seated where is NOT stored as a position. It is a rank: viewers are
 * sorted by merit and the Nth gets seat N (`cfg.seats`, best first). A gift or
 * a run of prayers can therefore move someone onto a front cushion without any
 * special case.
 *
 * Commands emitted, beyond the base ones (spawn, despawn, relabel, bubble,
 * promote, rise):
 *
 *   seat    { id, slot }                          viewer moves to a seat
 *   ritual  { kind, id, name, avatar, text, merit, total, ... }
 *             kind: plain | strike | bell | incense | prayer | fortune
 *                   | offering | grand
 *   board   { top: [{id, name, merit}], totals }  leaderboard + counters
 *   incense { count }                             sticks standing at the burner
 *
 * @module games/temple/temple-engine
 */

import { GameEngineBase } from "../../lib/game-engine-base.js";
import { CONFIG, offeringForCoins, tierForCoins } from "./config.js";
import { FORTUNES } from "./fortunes.js";
import { clipWish, detectIntent, strikeForLikes } from "./rituals.js";

export class TempleEngine extends GameEngineBase {
	/**
	 * @param {typeof CONFIG} [config]
	 * @param {{random?: () => number}} [opts] Inject `random` to make a fortune deterministic.
	 */
	constructor(config = CONFIG, { random = Math.random } = {}) {
		super(config);
		this.random = random;

		/**
		 * The seats in use, best first. Starts as the neat hall; `setHallMode`
		 * swaps it. Held here, not written back to the shared config.
		 */
		this.seats = config.seats;

		/** Arrival counter: breaks merit ties so equal viewers do not swap seats. */
		this._seq = 0;

		/** Burn-out time of every lit stick. Bounded by `incense.maximum`. */
		this.sticks = [];

		this.totals = { incense: 0, merit: 0, strikes: 0, bells: 0, prayers: 0, fortunes: 0 };

		this._boardSig = "";
		this._lastStickCount = -1;
	}

	// ==========================================
	// ABSTRACT METHODS
	// ==========================================

	_spawnPoint() {
		// A newcomer starts at the foot of the carpet; the seat command that
		// follows in the same call says where they actually go.
		const c = this.cfg.carpet;
		return { x: c.x, y: c.entryY, dir: 1, phase: (this._spawnSeed++ * 0.618) % 1, slot: -1, seq: ++this._seq };
	}

	/**
	 * At capacity the hall is full: free the seat of whoever has the least merit,
	 * oldest first. A viewer who just gave is protected, so a whale is never
	 * bumped by a stream of lurkers.
	 */
	_makeRoom(now) {
		if (this.active.size < this.seats.length) return null;

		let victim = null;
		for (const e of this.active.values()) {
			if (e.protectedUntil > now) continue;
			if (!victim || e.merit < victim.merit || (e.merit === victim.merit && e.lastSeen < victim.lastSeen)) {
				victim = e;
			}
		}
		if (!victim) return null;

		this.active.delete(victim.id);
		return victim.id;
	}

	_gift(viewer, event, now) {
		const cmds = [];
		const id = viewer.uniqueId;
		const rec = this.registry.get(id);
		const ent = this.active.get(id);
		if (!rec) return cmds;

		const coins = Math.max(0, Number(event.coins) || 0);

		// Lifetime tier — what the server persists. Merit below is separate.
		const before = tierForCoins(rec.coins, this.cfg);
		rec.coins += coins;
		const after = tierForCoins(rec.coins, this.cfg);

		if (ent) {
			ent.coins = rec.coins;
			ent.tier = after.name;
			ent.protectedUntil = now + this.cfg.giftProtectMs;
		}

		if (after.name !== before.name) {
			cmds.push({ op: "promote", id, from: before.name, to: after.name, coins: rec.coins });
		}

		const offering = offeringForCoins(coins, this.cfg);
		const merit = Math.round(coins * offering.multiplier);
		this._addMerit(rec, merit);
		this._lightSticks(this.cfg.incense.gift, now);

		cmds.push({
			op: "ritual",
			kind: offering.grand ? "grand" : "offering",
			...this._who(rec),
			text: clipWish(`Thành tâm dâng ${event.giftName || "lễ vật"} kính lễ Đức Phật A Di Đà`, this.cfg.wishMaxChars),
			merit,
			total: rec.merit,
			giftName: event.giftName || offering.label,
			count: Math.max(1, Number(event.count) || 1),
			coins,
			offering: { type: offering.type, label: offering.label },
		});

		return cmds;
	}

	/** The altar has no single crown holder; the cushions are the ranking. */
	_recomputeSpecialPosition() {
		return [];
	}

	tierForCoins(coins) {
		return tierForCoins(coins, this.cfg);
	}

	effectForCoins(coins) {
		return offeringForCoins(coins, this.cfg);
	}

	// ==========================================
	// EVENT INTAKE
	// ==========================================

	/**
	 * @param {{type: string, user: Object, [k: string]: any}} event
	 * @param {number} [now]
	 * @returns {Object[]}
	 */
	apply(event, now = Date.now()) {
		const viewer = event?.user;
		if (!viewer?.uniqueId) return [];

		const arrived = !this.active.has(viewer.uniqueId);

		// Base handles presence, the chat bubble, gifts (via _gift) and petals.
		const cmds = super.apply(event, now);

		cmds.push(...this._worship(viewer, event, now, arrived));
		cmds.push(...this._reseat());
		cmds.push(...this._stickCmds(now));
		cmds.push(...this._board());
		return cmds;
	}

	/**
	 * Every non-gift event is some small act of worship. Gifts are handled in
	 * `_gift`, which the base calls.
	 */
	_worship(viewer, event, now, arrived) {
		const id = viewer.uniqueId;
		const ent = this.active.get(id);
		const rec = this.registry.get(id);
		if (!ent || !rec) return [];

		const m = this.cfg.merit;
		const ritual = (kind, extra) => {
			this._addMerit(rec, extra.merit);
			return [{ op: "ritual", kind, ...this._who(rec), total: rec.merit, ...extra }];
		};

		switch (event.type) {
			case "join":
				// TikTok repeats join for the same viewer; only the first counts.
				if (arrived) this._addMerit(rec, m.join);
				return [];

			case "like": {
				const { hits, merit } = strikeForLikes(event.likeCount, this.cfg);
				if (hits === 0) return [];
				this.totals.strikes += hits;
				return ritual("strike", { text: "", count: hits, merit });
			}

			case "share":
				this.totals.bells += 1;
				return ritual("bell", { text: "", count: 1, merit: m.share });

			case "chat": {
				const intent = detectIntent(event.comment, this.cfg);
				if (intent.kind === "none") return [];

				const cd = this.cfg.cooldownMs;
				if (now < (ent.nextRitualAt ?? 0)) return [];
				if (intent.kind === "fortune" && now < (ent.nextFortuneAt ?? 0)) return [];
				ent.nextRitualAt = now + cd.default;

				const text = clipWish(event.comment, this.cfg.wishMaxChars);

				switch (intent.kind) {
					case "fortune": {
						ent.nextFortuneAt = now + cd.fortune;
						this.totals.fortunes += 1;
						const f = FORTUNES[Math.min(FORTUNES.length - 1, Math.floor(this.random() * FORTUNES.length))];
						return ritual("fortune", {
							text,
							merit: m.fortune,
							fortune: { number: f.number, rank: f.rank, title: f.title, poem: f.poem, meaning: f.meaning },
						});
					}
					case "bell":
						this.totals.bells += 1;
						return ritual("bell", { text, count: 1, merit: m.bell });
					case "strike": {
						const hits = m.strikeComment;
						this.totals.strikes += hits;
						return ritual("strike", { text: "", count: hits, merit: hits * m.likePerHit });
					}
					case "incense": {
						const sticks = this.cfg.incense.keyword;
						this._lightSticks(sticks, now);
						return ritual("incense", { text, sticks, merit: sticks * m.stickPoints });
					}
					case "prayer":
						this.totals.prayers += 1;
						return ritual("prayer", { text, merit: m.prayer });
					default: {
						// No keyword: still one stick, but no walk up the carpet.
						const sticks = this.cfg.incense.plain;
						this._lightSticks(sticks, now);
						return ritual("plain", { text: "", sticks, merit: sticks * m.stickPoints });
					}
				}
			}
		}
		return [];
	}

	// ==========================================
	// MERIT, SEATING, BOARD
	// ==========================================

	/**
	 * Change how many people the hall holds. The crowd hall has more places, so
	 * switching to it seats no one new by itself; switching back frees the places
	 * that no longer exist, lowest merit first. Those viewers keep their merit
	 * and are seated again the next time they do anything.
	 *
	 * @param {"orderly"|"crowd"|string} mode
	 * @returns {Object[]} despawn, seat and board commands
	 */
	setHallMode(mode) {
		const next = this.cfg.seatSets?.[mode === "crowd" ? "crowd" : "orderly"] ?? this.cfg.seats;
		if (next === this.seats) return [];
		this.seats = next;

		const cmds = [];
		if (this.active.size > next.length) {
			const ranked = this._ranked();
			for (const e of ranked.slice(next.length)) {
				this.active.delete(e.id);
				cmds.push({ op: "despawn", id: e.id, reason: "capacity" });
			}
		}
		cmds.push(...this._reseat());
		cmds.push(...this._board());
		return cmds;
	}

	_touch(viewer, now) {
		const cmds = super._touch(viewer, now);
		const rec = this.registry.get(viewer.uniqueId);
		if (rec && rec.merit === undefined) {
			rec.merit = Math.round((rec.coins || 0) * this.cfg.merit.restorePerCoin);
		}
		const ent = this.active.get(viewer.uniqueId);
		if (ent && rec) ent.merit = rec.merit;
		return cmds;
	}

	_addMerit(rec, amount) {
		const n = Math.max(0, Math.round(Number(amount) || 0));
		if (n === 0) return;
		rec.merit = (rec.merit ?? 0) + n;
		this.totals.merit += n;
		const ent = this.active.get(rec.id);
		if (ent) ent.merit = rec.merit;
	}

	/** What a ritual command says about who performed it. */
	_who(rec) {
		return { id: rec.id, name: rec.name, avatar: rec.avatar };
	}

	_ranked() {
		return [...this.active.values()].sort((a, b) => b.merit - a.merit || a.seq - b.seq);
	}

	/** Rank is seat: move whoever's rank changed. */
	_reseat() {
		const cmds = [];
		this._ranked().forEach((e, i) => {
			if (e.slot === i) return;
			e.slot = i;
			cmds.push({ op: "seat", id: e.id, slot: i });
		});
		return cmds;
	}

	_board() {
		const top = this._ranked().slice(0, this.cfg.hud.boardRows);
		const t = this.totals;
		const sig = `${top.map((e) => `${e.id}:${e.merit}`).join("|")}#${this.sticks.length}:${t.merit}:${t.strikes}:${t.incense}`;
		if (sig === this._boardSig) return [];
		this._boardSig = sig;
		return [
			{
				op: "board",
				top: top.map((e) => ({ id: e.id, name: e.name, merit: e.merit })),
				totals: { ...t },
			},
		];
	}

	// ==========================================
	// INCENSE
	// ==========================================

	_lightSticks(n, now) {
		const cfg = this.cfg.incense;
		this.totals.incense += n;
		for (let i = 0; i < n; i++) this.sticks.push(now + cfg.burnMs);
		if (this.sticks.length > cfg.maximum) this.sticks.splice(0, this.sticks.length - cfg.maximum);
	}

	/** Sticks standing now. Never below the minimum: the burner is never bare. */
	stickCount() {
		return Math.max(this.cfg.incense.minimum, this.sticks.length);
	}

	/** @returns {Object[]} one command, only when the count changed */
	_stickCmds() {
		const count = this.stickCount();
		if (count === this._lastStickCount) return [];
		this._lastStickCount = count;
		return [{ op: "incense", count }];
	}

	// ==========================================
	// MAINTENANCE
	// ==========================================

	/**
	 * Drop viewers silent past the TTL, burn out sticks, and forget stale
	 * registry records. Call on a timer.
	 * @param {number} [now]
	 * @returns {Object[]}
	 */
	sweep(now = Date.now()) {
		const cmds = super.sweep(now);

		this.sticks = this.sticks.filter((until) => until > now);
		this._prune(now);

		cmds.push(...this._reseat());
		cmds.push(...this._stickCmds(now));
		cmds.push(...this._board());
		return cmds;
	}

	/**
	 * The registry is the one collection here that grows with every viewer ever
	 * seen. Records with gifts are the server's to keep; the rest are session
	 * conveniences and go when idle (docs/state.md).
	 */
	_prune(now) {
		const { registryIdleMs, maxRegistry } = this.cfg;

		for (const [id, rec] of this.registry) {
			if (this.active.has(id) || rec.coins > 0) continue;
			if (now - rec.lastSeen > registryIdleMs) this.registry.delete(id);
		}

		if (this.registry.size <= maxRegistry) return;
		const stale = [...this.registry.values()]
			.filter((r) => !this.active.has(r.id) && r.coins === 0)
			.sort((a, b) => a.lastSeen - b.lastSeen);
		for (const r of stale) {
			if (this.registry.size <= maxRegistry) break;
			this.registry.delete(r.id);
		}
	}

	// ==========================================
	// PERSISTENCE SEAM
	// ==========================================

	restore(data) {
		const n = super.restore(data);
		for (const rec of this.registry.values()) {
			if (rec.merit === undefined) rec.merit = Math.round((rec.coins || 0) * this.cfg.merit.restorePerCoin);
		}
		return n;
	}

	forget(id) {
		const cmds = super.forget(id);
		cmds.push(...this._reseat());
		cmds.push(...this._board());
		return cmds;
	}

	stats() {
		return { ...super.stats(), sticks: this.stickCount(), totals: { ...this.totals } };
	}
}
