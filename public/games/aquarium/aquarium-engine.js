/**
 * aquarium-engine.js
 * Pure state machine for the aquarium overlay. No DOM, no canvas, no timers.
 *
 * Takes contract events in, returns a list of commands out. The renderer
 * executes those commands and owns nothing else — which is what makes the cap,
 * the TTL, eviction and the tier ladder testable in Node in milliseconds
 * instead of twenty-minute rounds through OBS.
 *
 * TWO LIFETIMES, and the distinction is the whole scene:
 *
 *   active    fish currently swimming. Bounded by maxFish and activeTTL.
 *   registry  what a viewer has earned. Outlives the swim, and — once the
 *             caller persists it — outlives the stream. A returning viewer
 *             gets their tier back, which is the reason to come back.
 *
 * @module games/aquarium/aquarium-engine
 */

import { CONFIG, effectForCoins, tierForCoins } from "./config.js";

/**
 * @typedef {Object} Viewer
 * @property {string} uniqueId
 * @property {string} nickname
 * @property {string} profilePictureUrl
 */

/**
 * @typedef {Object} Command
 * @property {string} op - spawn | despawn | bubble | promote | effect | rise
 */

export class AquariumEngine {
	/**
	 * @param {typeof CONFIG} [config]
	 */
	constructor(config = CONFIG) {
		this.cfg = config;

		/** @type {Map<string, Object>} currently swimming, id → fish */
		this.active = new Map();

		/** @type {Map<string, Object>} lifetime record, id → { id, name, avatar, coins, visits, lastSeen } */
		this.registry = new Map();

		/**
		 * Who currently wears the crown, or null.
		 *
		 * Separate from the tier ladder on purpose. A tier is earned and never
		 * taken away; the crown is positional and contested. Losing it costs a
		 * viewer nothing they earned — only the position — which is what makes
		 * it safe to contest and worth reclaiming.
		 *
		 * @type {string|null}
		 */
		this.crownId = null;

		/** Deterministic spawn placement without Math.random in tests. */
		this._spawnSeed = 0;
	}

	// ==========================================
	// EVENT INTAKE
	// ==========================================

	/**
	 * Apply one contract event.
	 *
	 * Every event type puts the viewer in the pond — that is the low entry
	 * threshold the scene depends on. Gifts do not grant presence, they grant
	 * prominence.
	 *
	 * @param {{type: string, user: Viewer, [k: string]: any}} event
	 * @param {number} [now]
	 * @returns {Command[]}
	 */
	apply(event, now = Date.now()) {
		const viewer = event?.user;
		if (!viewer?.uniqueId) return [];

		const cmds = this._touch(viewer, now);

		switch (event.type) {
			case "chat":
				if (event.comment) {
					cmds.push({
						op: "bubble",
						id: viewer.uniqueId,
						text: event.comment,
						ms: this.cfg.bubbleMs,
					});
				}
				break;

			case "gift":
				cmds.push(...this._gift(viewer, event, now));
				break;

			case "like":
				cmds.push({
					op: "rise",
					id: viewer.uniqueId,
					count: Math.min(event.count ?? 1, this.cfg.maxBubblesPerLike),
				});
				break;
		}

		cmds.push(...this._recomputeCrown());
		return cmds;
	}

	/**
	 * Decide who wears the crown: the highest lifetime total among fish
	 * currently in the pond.
	 *
	 * **Ties go to the incumbent.** Without that, two viewers on equal totals
	 * would hand the crown back and forth on every event, which reads as a bug
	 * and cheapens the thing being contested. Taking the crown should require
	 * actually going past the holder.
	 *
	 * @returns {Command[]} at most one `crown` command, and only on a change
	 */
	_recomputeCrown() {
		let best = null;
		for (const fish of this.active.values()) {
			if (fish.coins < this.cfg.crownMinCoins) continue;
			if (!best || fish.coins > best.coins) best = fish;
		}

		const holder = this.crownId ? this.active.get(this.crownId) : null;
		if (holder && best && holder.coins >= best.coins) best = holder;

		const nextId = best?.id ?? null;
		if (nextId === this.crownId) return [];

		const previous = this.crownId;
		this.crownId = nextId;

		for (const fish of this.active.values()) fish.crowned = fish.id === nextId;

		return [{ op: "crown", id: nextId, previous, coins: best?.coins ?? 0 }];
	}

	/**
	 * @param {Viewer} viewer
	 * @param {Object} event
	 * @param {number} now
	 * @returns {Command[]}
	 */
	_gift(viewer, event, now) {
		const cmds = [];

		// No streak filtering and no unit-price arithmetic here: the contract
		// guarantees one event per completed gift, with `coins` already the
		// total. Every consumer doing that itself was the same rule in three
		// places, free to drift — and a drift between what the scene shows and
		// what the server banks means a viewer is promoted on screen and demoted
		// again tomorrow.
		const record = this.registry.get(viewer.uniqueId);
		if (!record) return cmds; // _touch always creates one; defensive only

		const before = tierForCoins(record.coins, this.cfg);
		record.coins += event.coins ?? 0;
		const after = tierForCoins(record.coins, this.cfg);

		const fish = this.active.get(viewer.uniqueId);
		if (fish) {
			fish.coins = record.coins;
			fish.tier = after.name;
			// Someone who just gave is not a candidate for eviction, whatever
			// the cap pressure. Losing your fish the moment you pay for it is
			// the worst possible moment to lose it.
			fish.protectedUntil = now + 5 * 60 * 1000;
		}

		if (after.name !== before.name) {
			cmds.push({
				op: "promote",
				id: viewer.uniqueId,
				from: before.name,
				to: after.name,
				coins: record.coins,
			});
		}

		// Chosen from the gift's own total, not the contract's three-way tier.
		// The contract is coarse on purpose; how much a total is worth is this
		// scene's decision, and a 10,000-coin gift should not land like a
		// 100-coin one.
		cmds.push({
			op: "effect",
			id: viewer.uniqueId,
			preset: effectForCoins(event.coins ?? 0, this.cfg),
			giftName: event.giftName,
			count: event.count ?? 1,
			coins: event.coins ?? 0,
		});

		return cmds;
	}

	// ==========================================
	// PRESENCE
	// ==========================================

	/**
	 * Ensure the viewer has a fish, creating or reviving one as needed.
	 * @param {Viewer} viewer
	 * @param {number} now
	 * @returns {Command[]}
	 */
	_touch(viewer, now) {
		const cmds = [];
		const id = viewer.uniqueId;

		// Registry first: it is what survives, so it is what we update on every
		// sighting, whether or not the fish is currently swimming.
		let record = this.registry.get(id);
		if (!record) {
			record = { id, name: viewer.nickname, avatar: viewer.profilePictureUrl, coins: 0, visits: 0, lastSeen: now };
			this.registry.set(id, record);
		}
		// Names and avatars change; keep the record current.
		record.name = viewer.nickname;
		if (viewer.profilePictureUrl) record.avatar = viewer.profilePictureUrl;

		const existing = this.active.get(id);
		if (existing) {
			existing.lastSeen = now;
			record.lastSeen = now;

			// A viewer can rename themselves mid-stream, and an avatar can
			// arrive on a later event after the first one carried none. The
			// swimming fish has to follow, or the pond shows a stale label
			// for as long as that viewer stays.
			if (existing.name !== record.name || existing.avatar !== record.avatar) {
				existing.name = record.name;
				existing.avatar = record.avatar;
				cmds.push({ op: "relabel", id, name: record.name, avatar: record.avatar });
			}
			return cmds;
		}

		record.visits += 1;
		record.lastSeen = now;

		const evicted = this._makeRoom(now);
		if (evicted) cmds.push({ op: "despawn", id: evicted, reason: "capacity" });

		const tier = tierForCoins(record.coins, this.cfg);
		const fish = {
			id,
			name: record.name,
			avatar: record.avatar,
			coins: record.coins,
			tier: tier.name,
			visits: record.visits,
			returning: record.visits > 1,
			crowned: false,
			lastSeen: now,
			protectedUntil: 0,
			...this._spawnPoint(),
		};

		this.active.set(id, fish);
		cmds.push({ op: "spawn", fish });
		return cmds;
	}

	/**
	 * Evict one fish if the pond is full.
	 * @param {number} now
	 * @returns {string|null} evicted id
	 */
	_makeRoom(now) {
		if (this.active.size < this.cfg.maxFish) return null;

		let victim = null;
		for (const fish of this.active.values()) {
			if (fish.protectedUntil > now) continue;
			if (!victim || fish.lastSeen < victim.lastSeen) victim = fish;
		}

		// Everyone is protected — let the pond run one over rather than evict a
		// viewer who just gave. Protection expires; the overflow is transient.
		if (!victim) return null;

		this.active.delete(victim.id);
		return victim.id;
	}

	/**
	 * Spread spawns around the water rather than clustering them.
	 * Sequential rather than random so tests are deterministic.
	 * @returns {{x: number, y: number, dir: number, phase: number}}
	 */
	_spawnPoint() {
		const w = this.cfg.water;
		const n = this._spawnSeed++;
		// Golden-angle stepping: successive points land far apart.
		const gx = (n * 0.618033988749895) % 1;
		const gy = (n * 0.381966011250105) % 1;
		return {
			x: w.left + gx * (w.right - w.left),
			y: w.top + gy * (w.bottom - w.top),
			dir: n % 2 === 0 ? 1 : -1,
			phase: gx * Math.PI * 2,
		};
	}

	// ==========================================
	// MAINTENANCE
	// ==========================================

	/**
	 * Remove fish whose viewer has been silent past the TTL.
	 * Call on a timer, not only on incoming events — a room that goes quiet
	 * must still drain.
	 *
	 * The registry is untouched: the viewer leaves the pond, not the ladder.
	 *
	 * @param {number} [now]
	 * @returns {Command[]}
	 */
	sweep(now = Date.now()) {
		const cmds = [];
		for (const [id, fish] of this.active) {
			if (now - fish.lastSeen > this.cfg.activeTTL) {
				this.active.delete(id);
				cmds.push({ op: "despawn", id, reason: "idle" });
			}
		}
		// The crown belongs to the pond, not to a record: when its holder leaves,
		// it passes to whoever is still here.
		if (cmds.length) cmds.push(...this._recomputeCrown());
		return cmds;
	}

	// ==========================================
	// PERSISTENCE SEAM
	// ==========================================

	/**
	 * Serialize the earned state. Only the registry — swimming positions are
	 * presentation and are regenerated on load.
	 *
	 * Note what this contains: viewer ids, display names and avatar URLs. Once
	 * written to disk it is a personal data store, not a cache. Whoever calls
	 * this owns a retention policy and a deletion path.
	 *
	 * @returns {{version: number, fish: Object[]}}
	 */
	toJSON() {
		return { version: 1, fish: [...this.registry.values()] };
	}

	/**
	 * Restore earned state from a previous session. Spawns nothing — fish
	 * appear when their viewer next does something, carrying the tier they
	 * earned.
	 *
	 * @param {{version: number, fish: Object[]}} data
	 * @returns {number} records restored
	 */
	restore(data) {
		if (data?.version !== 1 || !Array.isArray(data.fish)) return 0;
		for (const r of data.fish) {
			if (!r?.id) continue;
			this.registry.set(r.id, {
				id: r.id,
				name: r.name ?? "Khách",
				avatar: r.avatar ?? "",
				coins: Number(r.coins) || 0,
				visits: Number(r.visits) || 0,
				lastSeen: Number(r.lastSeen) || 0,
			});
		}
		return this.registry.size;
	}

	/**
	 * Drop everything known about one viewer — swimming fish and earned record.
	 * The deletion path a persistent store needs.
	 *
	 * @param {string} id
	 * @returns {Command[]}
	 */
	forget(id) {
		const cmds = [];
		if (this.active.delete(id)) {
			cmds.push({ op: "despawn", id, reason: "forgotten" });
			cmds.push(...this._recomputeCrown());
		}
		this.registry.delete(id);
		return cmds;
	}

	/** @returns {{active: number, known: number, crown: string|null, byTier: Record<string, number>}} */
	stats() {
		const byTier = {};
		for (const fish of this.active.values()) {
			byTier[fish.tier] = (byTier[fish.tier] ?? 0) + 1;
		}
		return {
			active: this.active.size,
			known: this.registry.size,
			crown: this.crownId,
			byTier,
		};
	}
}
