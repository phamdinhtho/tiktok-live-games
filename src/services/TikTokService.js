/**
 * TikTokService.js
 * Manages TikTok Live connections for multiple streamers (Multi-tenant)
 *
 * IMPORTANT - DATA ISOLATION:
 * - Each streamer has their own Socket.io Room (Room ID = username)
 * - Data from Streamer A will NEVER be sent to Streamer B
 * - Uses io.to(username).emit() to send to the CORRECT room only
 *
 * @module services/TikTokService
 */

import {
	ControlEvent,
	TikTokLiveConnection,
	WebcastEvent,
} from "tiktok-live-connector";
import {
	normalizeChat,
	normalizeGift,
	normalizeJoin,
	normalizeLike,
	normalizeShare,
} from "../lib/tiktokEventNormalizer.js";
import { getDelay, shouldRetry, sleep } from "../lib/tiktokReconnectPolicy.js";
import { closeDump, recordEvent } from "../lib/eventDump.js";
import { getFilterStats } from "../filter/index.js";
import * as registryStore from "../storage/registryStore.js";
import { MockSource, mockConfigFromEnv } from "../sources/MockSource.js";

/**
 * Events captured when DUMP_EVENTS=1.
 * Deliberately wider than the set the service forwards: MEMBER and FOLLOW are
 * not wired to the overlay yet, but the club scene will want them, and a real
 * recording session is the only chance to learn their shape.
 */
const DUMPED_EVENTS = [
	WebcastEvent.CHAT,
	WebcastEvent.LIKE,
	WebcastEvent.GIFT,
	WebcastEvent.SHARE,
	WebcastEvent.MEMBER,
	WebcastEvent.FOLLOW,
	WebcastEvent.SOCIAL,
];

/*
 * Retry policy for a connect that failed because nobody is live yet. A flat
 * 15s — the helper still applies its ±30% jitter — for thirty minutes.
 *
 * Deliberately not the reconnect backoff. That one doubles and gives up
 * after five tries inside a minute, which is the right shape for a flaky
 * link and the wrong shape for waiting on a human to press Go Live.
 */
const AWAIT_STREAM_POLICY = {
	maxRetries: 120,
	baseDelayMs: 15_000,
	maxDelayMs: 15_000,
};

/**
 * Turn whatever the connector throws or emits into a readable line.
 *
 * `String(err)` on a plain object gives "[object Object]", and that is exactly
 * what the ERROR handler logged while a paid-plan signing failure went
 * undiagnosed — the real message was sitting in a nested field the whole time.
 * An error channel that cannot describe its own errors is worse than none.
 *
 * @param {unknown} err
 * @returns {string}
 */
function describeError(err) {
	if (!err) return "unknown error";
	if (typeof err === "string") return err;
	if (err instanceof Error) return err.message;

	// Connector errors arrive as plain objects; dig for anything human-readable
	// before falling back to dumping the shape.
	const nested = err.exception ?? err.error ?? err.cause;
	const message =
		err.message ??
		err.reason ??
		err.description ??
		(nested && (nested.message ?? nested.reason));
	if (message) return String(message);

	try {
		return JSON.stringify(err);
	} catch {
		return Object.prototype.toString.call(err);
	}
}

class TikTokService {
	constructor() {
		// Singleton pattern - ensure only one instance exists
		if (TikTokService.instance) {
			return TikTokService.instance;
		}
		TikTokService.instance = this;

		/**
		 * Map storing active TikTok connections
		 * @type {Map<string, {connection: TikTokLiveConnection, lastActivity: number}>}
		 */
		this.connections = new Map();

		/**
		 * Map tracking client count per room
		 * @type {Map<string, number>}
		 */
		this.roomClients = new Map();

		/**
		 * Track reconnect state per username to avoid overlapping retries
		 * @type {Map<string, {attempting: boolean, attempt: number}>}
		 */
		this.reconnectState = new Map();

		/**
		 * Usernames we are tearing down on purpose. The DISCONNECTED handler
		 * consumes this so a deliberate shutdown never schedules a reconnect.
		 * @type {Set<string>}
		 */
		this.intentionalDisconnects = new Set();

		// Cleanup interval - check for inactive connections every minute
		this.cleanupInterval = setInterval(
			() => this.checkInactiveConnections(),
			60000,
		);
	}

	/**
	 * Connect to a streamer's TikTok Live
	 * IMPORTANT: If connection exists, reuse it. Do NOT create new one.
	 *
	 * @param {string} username - TikTok username (also used as Room ID)
	 * @param {import('socket.io').Server} io - Socket.io server instance
	 * @returns {Promise<boolean>} - Whether connection was successful
	 */
	async connect(username, io) {
		// Check if connection already exists
		if (this.connections.has(username)) {
			console.log(
				`[TikTokService] Reusing existing connection for: ${username}`,
			);
			const existing = this.connections.get(username);
			existing.lastActivity = Date.now();
			return true;
		}

		console.log(`[TikTokService] Creating new connection for: ${username}`);

		try {
			// Create the event source. MockSource mirrors TikTokLiveConnection's
			// surface, so every handler below is wired the same either way.
			const mock = mockConfigFromEnv();
			const connection = mock.enabled
				? new MockSource({ username, ...mock })
				: new TikTokLiveConnection(username, {
						// Skip the backlog TikTok replays on connect. Without this, every
						// OBS scene refresh floods the overlay with hundreds of stale events.
						processInitialData: false,
						// Throws UserOfflineError instead of hanging when nobody is live.
						fetchRoomInfoOnConnect: true,
						/*
						 * MUST stay false. It was carried over from the v1 config
						 * during the v2 upgrade without being questioned, and in v2
						 * it fetches the room gift list from a Euler Stream endpoint
						 * that requires a paid Business plan. The whole connection
						 * then fails to sign:
						 *
						 *   [fetchWebcastSignatureFromEulerRoute] Failed to sign a
						 *   request: This endpoint requires a Business plan.
						 *
						 * Verified as the cause, not a rate limit: with it false the
						 * connection succeeds three times back to back with no delay;
						 * with it true it fails every time.
						 *
						 * Nothing needs it. The normalizer reads `extendedGiftInfo`
						 * only as a fallback behind `giftDetails`, which arrives on
						 * the gift message itself.
						 */
						enableExtendedGiftInfo: false,
					});

			if (mock.enabled) {
				console.log(
					`[TikTokService] MOCK source for ${username} (mode=${mock.mode})`,
				);
			}

			// Recording listeners are registered separately from the business
			// handlers so the two never entangle, and so we can capture events
			// the overlay does not consume yet.
			if (process.env.DUMP_EVENTS === "1") {
				for (const ev of DUMPED_EVENTS) {
					connection.on(ev, (data) => recordEvent(username, ev, data));
				}
			}

			// STREAM_END is a normal ending, not a failure — reconnecting into a
			// room the streamer already closed is pointless and looks like abuse.
			let streamEnded = false;

			// Store in Map
			this.connections.set(username, {
				connection: connection,
				lastActivity: Date.now(),
			});

			// Reset reconnect state on fresh connect
			this.reconnectState.delete(username);
			// Drop any stale teardown marker so it cannot suppress a later,
			// genuine reconnect.
			this.intentionalDisconnects.delete(username);

			// ==========================================
			// TIKTOK EVENT HANDLERS
			// All events use normalizers from tiktokEventNormalizer.js
			// ==========================================

			/** Handle Chat Messages */
			connection.on(WebcastEvent.CHAT, (data) => {
				this.updateActivity(username);
				const payload = normalizeChat(data);
				// null = rejected by the content filter. Never reaches a client.
				if (!payload) return;
				io.to(username).emit("tiktok_chat", payload);
			});

			/** Handle Like Events */
			connection.on(WebcastEvent.LIKE, (data) => {
				this.updateActivity(username);
				const payload = normalizeLike(data);
				io.to(username).emit("tiktok_like", payload);
				console.log(
					`[${username}] Like: ${payload.likeCount} from ${payload.user.nickname}`,
				);
			});

			/**
			 * Handle Share Events.
			 * v2 splits SOCIAL into dedicated SHARE / FOLLOW events, so the old
			 * `displayType === "pm_mt_msg_viewer_share"` sniffing is gone.
			 */
			connection.on(WebcastEvent.SHARE, (data) => {
				this.updateActivity(username);
				const payload = normalizeShare(data);
				io.to(username).emit("tiktok_share", payload);
				console.log(`[${username}] Share from ${payload.user.nickname}`);
			});

			/** Handle Gift Events — single canonical emit, no legacy duplication */
			connection.on(WebcastEvent.GIFT, (data) => {
				this.updateActivity(username);
				const payload = normalizeGift(data);
				// null = a tick of a streak still in progress, already collapsed
				// by the normalizer. Nothing to bank and nothing to emit.
				if (!payload) return;

				// Accumulate earned coins server-side: the browser source is
				// torn down on every OBS scene switch, so it cannot be the
				// thing that remembers.
				registryStore.touch(username, payload.user, payload.coins);

				io.to(username).emit("tiktok_gift", payload);
				console.log(
					`[${username}] Gift: ${payload.giftName} x${payload.count} (${payload.tier}, ${payload.coins}💎)`,
				);
			});

			/**
			 * Handle room entry — the cheapest presence signal there is.
			 * High volume, and repeated for the same viewer within a session,
			 * so consumers must treat it as a touch rather than an arrival.
			 */
			connection.on(WebcastEvent.MEMBER, (data) => {
				this.updateActivity(username);
				io.to(username).emit("tiktok_join", normalizeJoin(data));
			});

			// ==========================================
			// CONNECTION STATUS HANDLERS
			// ==========================================
			connection.on(ControlEvent.CONNECTED, (state) => {
				console.log(`[TikTokService] Connected to live: ${username}`);
				io.to(username).emit("tiktok_connected", {
					roomId: state.roomId,
					timestamp: Date.now(),
				});
			});

			// NOTE: STREAM_END lives on WebcastEvent in v2, not ControlEvent.
			connection.on(WebcastEvent.STREAM_END, () => {
				streamEnded = true;
				console.log(`[TikTokService] Stream ended: ${username}`);
			});

			connection.on(ControlEvent.DISCONNECTED, () => {
				console.log(`[TikTokService] Disconnected from: ${username}`);
				this.connections.delete(username);
				io.to(username).emit("tiktok_disconnected", {
					timestamp: Date.now(),
					reason: streamEnded ? "stream_ended" : "connection_lost",
				});

				// Auto-reconnect only when the drop was unintentional and someone
				// is still watching.
				if (streamEnded) return;
				if (this.intentionalDisconnects.delete(username)) return;
				const clientCount = this.getClientCount(username);
				if (clientCount > 0) {
					this._scheduleReconnect(username, io);
				}
			});

			connection.on(ControlEvent.ERROR, (err) => {
				const message = describeError(err);
				console.error(`[TikTokService] Error for ${username}:`, message);
				io.to(username).emit("tiktok_error", {
					message,
					timestamp: Date.now(),
				});
			});

			// Establish connection
			await connection.connect();
			return true;
		} catch (error) {
			console.error(
				`[TikTokService] Cannot connect to ${username}:`,
				error.message,
			);
			this.connections.delete(username);
			/*
			 * A first connect that fails is usually not a failure at all. OBS and
			 * TikTok LIVE Studio load the overlay when the scene is built, which can
			 * be minutes before the streamer presses Go Live — so TikTok answers
			 * "user isn't online" and, with no retry, the source sits dead for the
			 * whole broadcast. The tank stays empty and nothing on screen says why.
			 *
			 * Observed on a real first stream, 2026-08-18. The room was reachable
			 * the entire time; the only cure was a manual join from outside.
			 */
			if (this.getClientCount(username) > 0) {
				this._scheduleReconnect(username, io, { awaitingStream: true });
			}
			return false;
		}
	}

	/**
	 * Schedule auto-reconnect with exponential backoff.
	 * Skips if a reconnect loop is already running for this username.
	 *
	 * @param {string} username
	 * @param {import('socket.io').Server} io
	 * @private
	 */
	async _scheduleReconnect(username, io, opts = {}) {
		// Guard against overlapping reconnect loops
		const state = this.reconnectState.get(username);
		if (state?.attempting) return;

		const policy = opts.awaitingStream ? AWAIT_STREAM_POLICY : {};
		const what = opts.awaitingStream ? "Waiting for stream" : "Reconnect";

		let attempt = 0;
		this.reconnectState.set(username, { attempting: true, attempt });

		while (shouldRetry(attempt, policy)) {
			// Bail if no clients remain (nobody watching → no point reconnecting)
			if (this.getClientCount(username) === 0) {
				console.log(
					`[TikTokService] Reconnect aborted for ${username}: 0 clients`,
				);
				break;
			}

			// Bail if connection was re-established elsewhere
			if (this.connections.has(username)) {
				console.log(
					`[TikTokService] ${what} aborted for ${username}: already connected`,
				);
				break;
			}

			// disconnect() cancels by deleting this state, but nothing read it after
			// the first guard — so a cancelled loop kept retrying. Harmless across
			// five attempts, not harmless across thirty minutes.
			if (!this.reconnectState.has(username)) {
				console.log(`[TikTokService] ${what} cancelled for ${username}`);
				return;
			}

			const delay = getDelay(attempt, policy);
			console.log(
				`[TikTokService] ${what}: attempt ${attempt + 1} for ${username} in ${delay}ms`,
			);
			io.to(username).emit("tiktok_reconnecting", {
				attempt: attempt + 1,
				delayMs: delay,
				timestamp: Date.now(),
			});

			await sleep(delay);

			// Re-checked after the wait, not only before it. At a fifteen-second
			// interval the last viewer can easily leave mid-sleep, and connecting
			// for nobody spends a TikTok request and opens a session the idle
			// sweep then has to close.
			if (this.getClientCount(username) === 0) {
				console.log(
					`[TikTokService] ${what} aborted for ${username}: 0 clients`,
				);
				break;
			}
			if (!this.reconnectState.has(username)) {
				console.log(`[TikTokService] ${what} cancelled for ${username}`);
				return;
			}

			const ok = await this.connect(username, io);
			if (ok) {
				console.log(
					`[TikTokService] ${what} succeeded for ${username} on attempt ${attempt + 1}`,
				);
				this.reconnectState.delete(username);
				return;
			}

			attempt++;
			this.reconnectState.set(username, { attempting: true, attempt });
		}

		// Leaving the loop is not always a failure. Nobody watching any more, or
		// someone else having connected first, are ordinary outcomes — only a
		// genuine exhaustion of the retries earns an error on the broadcast.
		if (!shouldRetry(attempt, policy)) {
			console.error(
				`[TikTokService] ${what} gave up for ${username} after ${attempt} attempts`,
			);
			io.to(username).emit("tiktok_error", {
				message: opts.awaitingStream
					? `Gave up waiting for ${username} to go live after ${attempt} checks.`
					: `Reconnect failed after ${attempt} attempts. Streamer may have ended the live.`,
				timestamp: Date.now(),
			});
		}
		this.reconnectState.delete(username);
	}

	/**
	 * Disconnect a streamer's TikTok connection
	 * @param {string} username - TikTok username
	 */
	disconnect(username) {
		// Cancel any pending reconnect
		this.reconnectState.delete(username);

		if (this.connections.has(username)) {
			const { connection } = this.connections.get(username);
			// Mark before tearing down: the connection fires DISCONNECTED as it
			// closes, and that handler must not treat this as a dropped link.
			this.intentionalDisconnects.add(username);
			try {
				connection.disconnect();
			} catch (e) {
				// Ignore disconnect errors
			}
			this.connections.delete(username);
			closeDump(username);
			console.log(`[TikTokService] Disconnected: ${username}`);
		}
	}

	/**
	 * Update last activity timestamp for a connection
	 * @param {string} username - TikTok username
	 */
	updateActivity(username) {
		if (this.connections.has(username)) {
			this.connections.get(username).lastActivity = Date.now();
		}
	}

	/**
	 * Add a client to a room's count
	 * @param {string} username - Room ID (username)
	 */
	addClientToRoom(username) {
		const count = this.roomClients.get(username) || 0;
		this.roomClients.set(username, count + 1);
		console.log(`[TikTokService] Room ${username}: ${count + 1} clients`);
	}

	/**
	 * Remove a client from a room's count
	 * @param {string} username - Room ID (username)
	 */
	removeClientFromRoom(username) {
		const count = this.roomClients.get(username) || 0;
		if (count <= 0) return;

		const remaining = count - 1;
		if (remaining === 0) {
			// Drop the key rather than storing a zero. `getClientCount` already
			// reads a missing key as 0, so an empty room needs no entry — and
			// keeping one grows this Map by one per username the process has
			// ever served, which never shrinks.
			this.roomClients.delete(username);
		} else {
			this.roomClients.set(username, remaining);
		}
		console.log(`[TikTokService] Room ${username}: ${remaining} clients`);
	}

	/**
	 * Get client count for a room
	 * @param {string} username - Room ID
	 * @returns {number} Number of clients
	 */
	getClientCount(username) {
		return this.roomClients.get(username) || 0;
	}

	/**
	 * Check and disconnect inactive connections
	 * AUTO-DISCONNECT after 5 minutes with no clients in room
	 * This helps free up server resources
	 */
	checkInactiveConnections() {
		const TIMEOUT = 5 * 60 * 1000; // 5 minutes
		const now = Date.now();

		for (const [username, data] of this.connections.entries()) {
			const clientCount = this.getClientCount(username);
			const timeSinceActivity = now - data.lastActivity;

			if (clientCount === 0 && timeSinceActivity > TIMEOUT) {
				console.log(
					`[TikTokService] Auto-disconnect ${username} (inactive ${Math.round(
						timeSinceActivity / 1000,
					)}s, 0 clients)`,
				);
				this.disconnect(username);
			}
		}
	}

	/**
	 * Get the live connection object for a room, if any.
	 * Used by the mock control endpoint to fire hand-built events.
	 *
	 * @param {string} username - Room ID
	 * @returns {TikTokLiveConnection|MockSource|null}
	 */
	getConnection(username) {
		return this.connections.get(username)?.connection ?? null;
	}

	/**
	 * Get current service statistics.
	 *
	 * `rooms` lists only rooms with at least one client — an emptied room is
	 * removed rather than reported as 0. A username can therefore appear in
	 * `connections` but not in `rooms`: that is a live upstream connection
	 * inside its 5-minute grace period, waiting for OBS to come back.
	 *
	 * @returns {{activeConnections: number, connections: string[], rooms: Object}}
	 */
	getStats() {
		return {
			activeConnections: this.connections.size,
			connections: Array.from(this.connections.keys()),
			rooms: Object.fromEntries(this.roomClients),
			filter: getFilterStats(),
		};
	}
}

// Export singleton instance
export default new TikTokService();
