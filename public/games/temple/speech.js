/**
 * speech.js
 * The temple's voice: the browser's own speech synthesis, reading names, prayers
 * and fortunes aloud. OFF unless the page is opened with `?voice=1` (or a control
 * panel turns it on).
 *
 * Why the browser's synth and not a recorded or generated voice file: nothing is
 * shipped, so there is nothing to claim (docs/upstream.md), and it needs no
 * extra process. The cost is that it depends on the machine: a Vietnamese voice
 * must be installed. This module never speaks Vietnamese with a non-Vietnamese
 * voice, which sounds like noise; with none it stays silent and `status()` says why.
 *
 * Like audio, browsers hold speech until the page has been clicked once.
 *
 * The queue is short on purpose. A busy room produces rituals faster than a
 * voice can read them; a backlog would be talking about people who left a minute
 * ago. Past `maxQueue` the least important line is dropped, and a line that
 * waited too long is not read at all.
 *
 * @module games/temple/speech
 */

export class TempleVoice {
	/**
	 * @param {Object} [opts]
	 * @param {number} [opts.volume]    0–1
	 * @param {number} [opts.rate]      Speaking speed; 1 is normal, a little slower suits prayer.
	 * @param {string} [opts.lang]
	 * @param {number} [opts.maxQueue]
	 * @param {number} [opts.maxAgeMs]  A waiting line older than this is dropped.
	 * @param {number} [opts.maxSpeakMs] If a line has not ended by now, move on (browsers sometimes never fire `end`).
	 * @param {SpeechSynthesis} [opts.synth]           Injectable for tests.
	 * @param {typeof SpeechSynthesisUtterance} [opts.Utterance]
	 */
	constructor({
		volume = 0.9,
		rate = 0.95,
		lang = "vi-VN",
		maxQueue = 3,
		maxAgeMs = 20_000,
		maxSpeakMs = 25_000,
		synth = globalThis.speechSynthesis,
		Utterance = globalThis.SpeechSynthesisUtterance,
	} = {}) {
		this.volume = clamp01(volume, 0.9);
		this.rate = rate;
		this.lang = lang;
		this.maxQueue = maxQueue;
		this.maxAgeMs = maxAgeMs;
		this.maxSpeakMs = maxSpeakMs;
		this.synth = synth ?? null;
		this.Utterance = Utterance ?? null;

		/** @type {{text: string, priority: number, at: number}[]} */
		this.queue = [];
		this.speaking = false;
		/** The browser refused to speak before the page was touched. */
		this.blocked = false;
		this._voice = null;
		this._timer = null;

		if (this.synth) this.synth.onvoiceschanged = () => (this._voice = null);
	}

	/** Whether this browser has speech synthesis at all. */
	get available() {
		return !!(this.synth && this.Utterance);
	}

	/** The voice to use: Vietnamese only, a neural one if there is a choice. */
	voice() {
		if (this._voice) return this._voice;
		if (!this.synth) return null;
		const prefix = this.lang.slice(0, 2).toLowerCase();
		const all = (this.synth.getVoices?.() ?? []).filter((v) => v.lang?.toLowerCase().startsWith(prefix));
		this._voice = all.find((v) => /natural|neural/i.test(v.name)) ?? all[0] ?? null;
		return this._voice;
	}

	/**
	 * @returns {{state: "unavailable"|"no-voice"|"blocked"|"ok", voice: string|null, queued: number}}
	 */
	status() {
		const queued = this.queue.length;
		if (!this.available) return { state: "unavailable", voice: null, queued };
		const v = this.voice();
		if (!v) return { state: "no-voice", voice: null, queued };
		return { state: this.blocked ? "blocked" : "ok", voice: v.name, queued };
	}

	/** @param {number} v 0–1 */
	setVolume(v) {
		this.volume = clamp01(v, this.volume);
	}

	/**
	 * Call from a click or key press. Speaking an empty line inside a gesture is
	 * what lets later lines, which have no gesture of their own, be heard.
	 */
	unlock() {
		if (!this.available) return;
		if (this.blocked || !this._unlocked) {
			try {
				const u = new this.Utterance("");
				u.volume = 0;
				this.synth.speak(u);
			} catch {
				/* the next real line will say if it is still blocked */
			}
			this._unlocked = true;
		}
		if (this.blocked) {
			this.blocked = false;
			this._pump();
		}
	}

	/**
	 * Queue a line. Returns false when it will never be read (no speech, no
	 * Vietnamese voice, empty text, or dropped for being least important).
	 *
	 * @param {string} text
	 * @param {number} [priority] Higher wins when the queue is full.
	 * @param {number} [now]
	 */
	say(text, priority = 1, now = Date.now()) {
		const t = String(text ?? "").trim();
		if (!t || !this.available || !this.voice()) return false;

		const item = { text: t, priority, at: now };
		this.queue.push(item);

		if (this.queue.length > this.maxQueue) {
			// Drop the least important; among equals, the oldest.
			let worst = 0;
			for (let i = 1; i < this.queue.length; i++) {
				const a = this.queue[i];
				const b = this.queue[worst];
				if (a.priority < b.priority || (a.priority === b.priority && a.at < b.at)) worst = i;
			}
			const [dropped] = this.queue.splice(worst, 1);
			if (dropped === item) return false;
		}

		this._pump(now);
		return true;
	}

	/** Stop talking and forget everything waiting. */
	clear() {
		this.queue.length = 0;
		this._finish();
		try {
			this.synth?.cancel();
		} catch {
			/* nothing to cancel */
		}
	}

	_pump(now = Date.now()) {
		if (this.speaking || this.blocked || !this.available) return;

		// Lines that waited too long are about people who have gone.
		this.queue = this.queue.filter((q) => now - q.at <= this.maxAgeMs);
		if (!this.queue.length) return;

		// Most important first; oldest first among equals.
		let next = 0;
		for (let i = 1; i < this.queue.length; i++) {
			const a = this.queue[i];
			const b = this.queue[next];
			if (a.priority > b.priority || (a.priority === b.priority && a.at < b.at)) next = i;
		}
		const [item] = this.queue.splice(next, 1);

		const u = new this.Utterance(item.text);
		u.lang = this.lang;
		u.voice = this.voice();
		u.volume = this.volume;
		u.rate = this.rate;
		u.onend = () => {
			this._finish();
			this._pump();
		};
		u.onerror = (e) => {
			this._finish();
			// "not-allowed": nobody has touched the page yet. Hold the queue
			// until `unlock()`. Anything else (interrupted, cancelled) just moves on.
			if (e?.error === "not-allowed") {
				this.blocked = true;
				this.queue.unshift(item);
			} else {
				this._pump();
			}
		};

		this.speaking = true;
		this._timer = setTimeout(() => {
			// `end` never came. Cut this line and carry on.
			try {
				this.synth.cancel();
			} catch {
				/* already gone */
			}
			this._finish();
			this._pump();
		}, this.maxSpeakMs);
		// Node only (a browser timer is a number): a watchdog must never be the
		// reason a process stays alive.
		this._timer.unref?.();

		try {
			this.synth.speak(u);
		} catch {
			this._finish();
		}
	}

	_finish() {
		this.speaking = false;
		if (this._timer) {
			clearTimeout(this._timer);
			this._timer = null;
		}
	}
}

function clamp01(v, fallback) {
	const n = Number(v);
	return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
}
