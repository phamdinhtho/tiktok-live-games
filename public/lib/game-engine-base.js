/**
 * game-engine-base.js
 * Base class for all game engines. Pure state machine — no DOM, no canvas, no timers.
 *
 * Subclasses must provide:
 *   - CONFIG (with tiers, maxEntities, activeTTL, sweepIntervalMs, specialPosition config)
 *   - _spawnPoint() — where new entities appear
 *   - _makeRoom(now) — eviction logic when at capacity
 *   - _gift(viewer, event, now) — gift handling & tier promotion
 *   - _recomputeSpecialPosition() — crown/altar logic
 *   - tierForCoins(coins) — tier resolver
 *   - effectForCoins(coins) — immediate gift effect resolver
 *
 * @module lib/game-engine-base
 */

export class GameEngineBase {
	/**
	 * @param {Object} config - Game-specific config (tiers, maxEntities, activeTTL, etc.)
	 */
	constructor(config) {
		this.cfg = config;

		/** @type {Map<string, Object>} currently active entities, id → entity */
		this.active = new Map();

		/** @type {Map<string, Object>} lifetime registry, id → { id, name, avatar, coins, visits, lastSeen } */
		this.registry = new Map();

		/** @type {string|null} entity currently at special position (crown/altar) */
		this.specialPositionId = null;

		/** Deterministic spawn placement without Math.random in tests. */
		this._spawnSeed = 0;
	}

	// ==========================================
	// ABSTRACT METHODS (must be implemented by subclass)
	// ==========================================

	/**
	 * Where a new entity spawns. Must return {x, y, dir, phase}.
	 * @param {Object} viewer
	 * @returns {{x: number, y: number, dir: number, phase: number}}
	 */
	_spawnPoint(viewer) {
		throw new Error("_spawnPoint() must be implemented by subclass");
	}

	/**
	 * Evict one entity if at capacity. Return evicted id or null.
	 * @param {number} now
	 * @returns {string|null}
	 */
	_makeRoom(now) {
		throw new Error("_makeRoom() must be implemented by subclass");
	}

	/**
	 * Handle a gift event. Return commands array.
	 * @param {Object} viewer
	 * @param {Object} event
	 * @param {number} now
	 * @returns {Object[]}
	 */
	_gift(viewer, event, now) {
		throw new Error("_gift() must be implemented by subclass");
	}

	/**
	 * Recompute who holds the special position (crown/altar).
	 * Return commands array (at most one crown command).
	 * @returns {Object[]}
	 */
	_recomputeSpecialPosition() {
		throw new Error("_recomputeSpecialPosition() must be implemented by subclass");
	}

	/**
	 * Resolve tier from lifetime coins.
	 * @param {number} coins
	 * @returns {Object} tier config
	 */
	tierForCoins(coins) {
		throw new Error("tierForCoins() must be implemented by subclass");
	}

	/**
	 * Resolve immediate gift effect from total coins.
	 * @param {number} coins
	 * @returns {Object} effect config
	 */
	effectForCoins(coins) {
		throw new Error("effectForCoins() must be implemented by subclass");
	}

	// ==========================================
	// EVENT INTAKE
	// ==========================================

	/**
	 * Apply one contract event. Returns commands for the renderer.
	 * @param {{type: string, user: Object, [k: string]: any}} event
	 * @param {number} [now]
	 * @returns {Object[]}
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
						ms: this.cfg.bubbleMs ?? 4000,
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
					// The contract names this burst `likeCount`; `count` is kept for older callers.
					count: Math.min(event.likeCount ?? event.count ?? 1, this.cfg.maxPetalsPerLike ?? this.cfg.maxBubblesPerLike ?? 5),
				});
				break;
		}

		cmds.push(...this._recomputeSpecialPosition());
		return cmds;
	}

	// ==========================================
	// PRESENCE
	// ==========================================

	/**
	 * Ensure the viewer has an entity, creating or reviving as needed.
	 * @param {Object} viewer
	 * @param {number} now
	 * @returns {Object[]}
	 */
	_touch(viewer, now) {
		const cmds = [];
		const id = viewer.uniqueId;

		// Registry first: it survives, so update on every sighting.
		let record = this.registry.get(id);
		if (!record) {
			record = { id, name: viewer.nickname, avatar: viewer.profilePictureUrl, coins: 0, visits: 0, lastSeen: now };
			this.registry.set(id, record);
		}
		record.name = viewer.nickname;
		if (viewer.profilePictureUrl) record.avatar = viewer.profilePictureUrl;

		const existing = this.active.get(id);
		if (existing) {
			existing.lastSeen = now;
			record.lastSeen = now;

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

		const tier = this.tierForCoins(record.coins);
		const entity = {
			id,
			name: record.name,
			avatar: record.avatar,
			coins: record.coins,
			tier: tier.name,
			visits: record.visits,
			returning: record.visits > 1,
			atSpecialPosition: false,
			lastSeen: now,
			protectedUntil: 0,
			...this._spawnPoint(viewer),
		};

		this.active.set(id, entity);
		cmds.push({ op: "spawn", entity });
		return cmds;
	}

	// ==========================================
	// MAINTENANCE
	// ==========================================

	/**
	 * Remove entities whose viewer has been silent past the TTL.
	 * Call on a timer. Registry is untouched.
	 * @param {number} [now]
	 * @returns {Object[]}
	 */
	sweep(now = Date.now()) {
		const cmds = [];
		for (const [id, entity] of this.active) {
			if (now - entity.lastSeen > this.cfg.activeTTL) {
				this.active.delete(id);
				cmds.push({ op: "despawn", id, reason: "idle" });
			}
		}
		if (cmds.length) cmds.push(...this._recomputeSpecialPosition());
		return cmds;
	}

	// ==========================================
	// PERSISTENCE SEAM
	// ==========================================

	/**
	 * Serialize earned state. Only the registry.
	 * @returns {{version: number, fish: Object[]}}
	 */
	toJSON() {
		return { version: 1, fish: [...this.registry.values()] };
	}

	/**
	 * Restore earned state from a previous session.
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
	 * Drop everything known about one viewer.
	 * @param {string} id
	 * @returns {Object[]}
	 */
	forget(id) {
		const cmds = [];
		if (this.active.delete(id)) {
			cmds.push({ op: "despawn", id, reason: "forgotten" });
			cmds.push(...this._recomputeSpecialPosition());
		}
		this.registry.delete(id);
		return cmds;
	}

	/** @returns {{active: number, known: number, specialPosition: string|null, byTier: Record<string, number>}} */
	stats() {
		const byTier = {};
		for (const entity of this.active.values()) {
			byTier[entity.tier] = (byTier[entity.tier] ?? 0) + 1;
		}
		return {
			active: this.active.size,
			known: this.registry.size,
			specialPosition: this.specialPositionId,
			byTier,
		};
	}
}