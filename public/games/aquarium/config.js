/**
 * Aquarium overlay — tunables.
 *
 * The numbers here encode the four design decisions this scene is built
 * around. Change them knowingly:
 *
 *   representation  one fish per viewer, keyed on uniqueId
 *   reward latency  a gift changes the pond immediately, never on a timer
 *   entry threshold ANY event puts you in the pond — a comment is enough
 *   persistence     tier is earned across sessions, not reset per stream
 *
 * @module games/aquarium/config
 */

export const CONFIG = {
	/** Logical stage size. CSS scales it; OBS sets the source dimensions. */
	stage: { width: 1920, height: 1080 },

	/**
	 * Swimmable area. Insets leave room for surface shimmer at the top and
	 * plants/gravel at the bottom without fish clipping into them.
	 */
	water: { top: 120, bottom: 980, left: 60, right: 1860 },

	/**
	 * Background mode, overridable with `?bg=`.
	 *
	 * `none` is the default because this is an OBS overlay before it is a
	 * picture of a fish tank: the streamer's camera or gameplay shows through
	 * and the fish swim over it. Opening the page in a plain browser therefore
	 * looks empty — that is correct, not a bug.
	 *
	 *   none   fully transparent. Fish over whatever OBS has underneath.
	 *   water  translucent blue wash. Reads as water, video still visible.
	 *   tank   opaque tank with gravel and glass. Use as a full-screen scene.
	 */
	background: "none",

	/**
	 * Hard cap on fish on screen.
	 *
	 * Measured, not guessed — desktop Chrome, `npm run dev:mock:stress`
	 * (50 events/sec, 400-viewer pool, so every fish is active and labelled):
	 *
	 *   150 fish  32 fps   worst case, at the OBS target with no margin
	 *   120 fish  ~40 fps  chosen: headroom for OBS's older, slower CEF
	 *
	 * Realistic traffic is far cheaper — 57 fish at 5 events/sec held 60 fps —
	 * because idle fish draw no label. Raise this if you measure your own
	 * machine and want a busier pond.
	 */
	maxFish: 120,

	/**
	 * How long a viewer keeps swimming after their last event.
	 *
	 * Deliberately long. A short TTL would contradict the whole point of the
	 * scene — a viewer who lurks for twenty minutes should still see their own
	 * fish. Leaving the pond does NOT erase the record: tier is restored on
	 * their next event, this stream or next week.
	 */
	activeTTL: 20 * 60 * 1000,

	/** How often the caller should ask the engine to sweep expired fish. */
	sweepIntervalMs: 5_000,

	/**
	 * Lifetime coins → tier. Cumulative and persistent: this is the ladder a
	 * regular viewer climbs across sessions, and the reason to come back.
	 *
	 * Ordered high to low; the first match wins.
	 */
	tiers: [
		// ⚠️ 10000 is a guess. It should come from what Vietnamese audiences
		// actually give — recalibrate once a real stream has been recorded.
		{ name: "leviathan", minCoins: 10000, scale: 2.8, speed: 0.45, glow: true, trail: true },
		{ name: "dragon", minCoins: 1000, scale: 2.2, speed: 0.55, glow: true },
		{ name: "koi", minCoins: 100, scale: 1.6, speed: 0.7 },
		{ name: "gold", minCoins: 10, scale: 1.25, speed: 0.85 },
		{ name: "fry", minCoins: 0, scale: 1.0, speed: 1.0 },
	],

	/**
	 * Immediate feedback for one gift, on top of any tier promotion.
	 *
	 * Keyed on the gift's TOTAL coins rather than the contract's three-way
	 * `tier`, because the contract is deliberately coarse — it hands over the
	 * raw total and lets each scene draw its own lines. Without this, a 100-coin
	 * gift and a 10,000-coin gift produce identical feedback, which leaves the
	 * people who matter most economically with nothing left to reach for.
	 *
	 * Ordered high to low; the first match wins.
	 *
	 * Durations stay short — see "reward latency". `surge` is the exception, and
	 * even it makes ONE fish prominent rather than taking the pond away from
	 * everyone else.
	 */
	giftEffects: [
		{ minCoins: 1000, type: "surge", duration: 5000 },
		{ minCoins: 100, type: "spotlight", duration: 4000 },
		{ minCoins: 10, type: "ripple", duration: 2500 },
		{ minCoins: 0, type: "sparkle", duration: 1200 },
	],

	/** How hard a `surge` pushes nearby fish aside, and how far it reaches. */
	surge: { radius: 420, strength: 130 },

	/**
	 * The throne: a lit band at the top of the water that only the crowned fish
	 * swims in.
	 *
	 * A badge does not work. A crown drawn on an avatar is a few pixels on a
	 * phone screen, lost among 120 fish — and a prize nobody can see is a prize
	 * nobody competes for.
	 *
	 * Position carries it instead: the king swims alone, above everyone, under a
	 * beam of light. Emptiness around a subject is the strongest emphasis there
	 * is, which is why commoners are pushed OUT of this band rather than
	 * gathered around it — a crowd would bury the king again.
	 */
	throne: {
		// Not flush with the surface: a crowned leviathan's crown reaches about
		// 190px above its centre, and clipping the crown off the top of the
		// canvas would defeat the point of having one.
		top: 210,
		bottom: 380,
		/** How firmly commoners are kept below. Gentle — a drift, not a wall. */
		clearance: 0.05,
	},

	/**
	 * Lowest lifetime total that can wear the crown.
	 *
	 * The crown is the scarcity layer, and it exists because thresholds alone
	 * cannot stay scarce: a stress run filled the pond with 18 dragons out of
	 * 120, at which point being a dragon signalled nothing. Any absolute number
	 * gets outgrown on a stream with big spenders — raise it to 50,000 and a
	 * whale clears it in a week.
	 *
	 * So the ladder stays absolute and permanent (you never lose what you
	 * earned), and exactly ONE fish at a time also wears a crown: whoever
	 * currently in the pond has given the most. Scarcity of one, regardless of
	 * how rich the audience is.
	 *
	 * 1 rather than something grand, so a quiet stream still has a king and
	 * taking the crown is within reach — which is the point of a contest.
	 */
	crownMinCoins: 1,

	/**
	 * Beats per minute for the scene's pulse, overridable with `?bpm=`.
	 *
	 * 0 means no beat, and that is the default on purpose: a pulse on the wrong
	 * tempo reads as broken, and worse than none. Set it to the BPM of whatever
	 * the streamer is playing through OBS.
	 *
	 * The overlay never plays audio itself — see docs/upstream.md. This is the
	 * visual half of stopping a scroller, and it is the half with no copyright
	 * exposure.
	 *
	 * Accepted range is 40–220; anything else is treated as no beat.
	 */
	bpm: 0,

	/** Chat bubble lifetime. Long enough to read, short enough not to clutter. */
	bubbleMs: 4000,

	/** Likes emit rising bubbles. Capped so a like-spammer cannot flood the pond. */
	maxBubblesPerLike: 5,

	/**
	 * Ambient fish with no viewer behind them.
	 *
	 * A persistent pond is empty on a new streamer's first stream, which is
	 * exactly when the scene most needs to look alive. These fill the gap and
	 * are never counted against maxFish.
	 */
	ambientFish: 8,

	/**
	 * A rotating line of text telling viewers what they are looking at.
	 *
	 * The whole appeal of this scene is the moment a viewer realises one of
	 * those fish is them, and nothing on screen said so. The first real
	 * stream drew 41 viewers, 0 comments and about a minute of watch time:
	 * people saw a fish tank, not themselves in it.
	 *
	 * Written the way someone would say it out loud. Edit freely: they are
	 * plain strings, and the renderer shrinks the font to fit the tank.
	 */
	hints: {
		enabled: true,
		/** How long one line stays fully readable. */
		holdMs: 8000,
		/** Blank gap between lines, so it reads as a pause not a flicker. */
		gapMs: 2000,
		/** Fade at each edge of the hold. */
		fadeMs: 700,
		lines: [
			"🐟 Cá trong bể là người đang xem — bạn cũng có một con",
			"💬 Gõ chữ đi, cá của bạn nói theo",
			"👑 Tặng quà cá to lên, to nhất được đội vương miện",
		],
	},

	/**
	 * Picking a newly arrived fish out of the crowd.
	 *
	 * A fish drops in with a splash already, which is invisible among ninety
	 * others. The arrival is the one moment a viewer is actively looking for
	 * themselves, so it is the moment worth spending emphasis on.
	 */
	welcome: {
		/** How long the highlight lasts. Long enough to find, short enough to leave. */
		ms: 4500,
		/**
		 * At most this many highlighted at once.
		 *
		 * A busy room admits people faster than anyone can look, and lighting up
		 * forty fish at once is the same as lighting up none. When the cap is
		 * reached the oldest highlight yields: whoever just walked in is the one
		 * scanning the tank for themselves right now.
		 */
		max: 4,
	},
};

/**
 * Resolve a tier from lifetime coins.
 * @param {number} coins
 * @param {typeof CONFIG} [cfg]
 * @returns {{name: string, minCoins: number, scale: number, speed: number, glow?: boolean}}
 */
/**
 * Screen shapes.
 *
 * TikTok is watched on a phone held upright. A 16:9 stream shows there as a
 * narrow strip across the middle with black above and below — the wrong shape
 * for a scene whose entire job is stopping someone mid-scroll. Portrait is the
 * right default for the platform; landscape stays for PC-style streams and for
 * developing on a desktop monitor.
 *
 * A portrait canvas has the same pixel count as a landscape one, so this costs
 * nothing in fill rate. It is narrower, though, and things sized for 1920 of
 * width look enormous across 1080 — hence `entityScale`, and a lower cap.
 */
export const LAYOUTS = {
	landscape: {
		stage: { width: 1920, height: 1080 },
		water: { top: 120, bottom: 980, left: 60, right: 1860 },
		throne: { top: 210, bottom: 380, clearance: 0.05 },
		maxFish: 120,
		entityScale: 1,
	},
	portrait: {
		stage: { width: 1080, height: 1920 },
		water: { top: 170, bottom: 1830, left: 50, right: 1030 },
		// Proportionally the same slice of the water as in landscape, but with
		// more headroom: a crowned leviathan's crown reaches ~190px above it.
		throne: { top: 280, bottom: 520, clearance: 0.05 },
		// Narrower, so fewer fish fit side by side before it reads as soup.
		maxFish: 90,
		// A leviathan is ~500px long. Across 1080 of width that is half the
		// screen; scaled down it stays impressive without swallowing the tank.
		entityScale: 0.78,
	},
};

/**
 * Build a config for a screen shape.
 *
 * @param {"portrait"|"landscape"|string} [name]
 * @param {typeof CONFIG} [base]
 * @returns {typeof CONFIG}
 */
export function buildConfig(name, base = CONFIG) {
	const layout = LAYOUTS[name] ?? LAYOUTS.landscape;
	return { ...base, ...layout, layout: LAYOUTS[name] ? name : "landscape" };
}

export function tierForCoins(coins, cfg = CONFIG) {
	return cfg.tiers.find((t) => coins >= t.minCoins) ?? cfg.tiers[cfg.tiers.length - 1];
}

/**
 * Resolve the immediate effect for one gift from its total coins.
 * @param {number} coins
 * @param {typeof CONFIG} [cfg]
 * @returns {{minCoins: number, type: string, duration: number}}
 */
export function effectForCoins(coins, cfg = CONFIG) {
	const list = cfg.giftEffects;
	return list.find((e) => coins >= e.minCoins) ?? list[list.length - 1];
}


/**
 * Which hint line is showing, and how opaque, at a given moment.
 *
 * Pure so the timing can be tested without a canvas: the renderer draws
 * whatever this returns and decides nothing itself.
 *
 * @param {number} elapsedMs - Milliseconds since the scene started
 * @param {typeof CONFIG} [cfg]
 * @returns {{text: string, alpha: number} | null} null while in the gap
 */
export function hintAt(elapsedMs, cfg = CONFIG) {
	const h = cfg.hints;
	if (!h?.enabled || !h.lines?.length) return null;
	// Not `!(elapsedMs >= 0)`: `null >= 0` is true in JavaScript, so that form
	// waves through null and numeric strings while looking like a range check.
	if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return null;

	const cycle = h.holdMs + h.gapMs;
	const inCycle = elapsedMs % cycle;
	if (inCycle >= h.holdMs) return null;

	const text = h.lines[Math.floor(elapsedMs / cycle) % h.lines.length];

	// A fade may never eat more than half the hold, or a short holdMs would
	// leave the line never reaching full opacity at all.
	const fade = Math.min(h.fadeMs, h.holdMs / 2);
	let alpha = 1;
	if (inCycle < fade) alpha = inCycle / fade;
	else if (inCycle > h.holdMs - fade) alpha = (h.holdMs - inCycle) / fade;

	return { text, alpha: Math.max(0, Math.min(1, alpha)) };
}