/**
 * audio.js
 * Temple instruments, synthesised with Web Audio. OFF unless the page is opened
 * with `?audio=1`.
 *
 * This is the one deliberate exception to "the overlay never plays audio"
 * (docs/upstream.md, docs/conventions.frontend.md). That rule exists because
 * copyrighted music over a livestream earns the *streamer* a strike. Nothing
 * here is a recording: the wooden fish, the bell and the chime are oscillators,
 * so there is nothing to claim. There is no background music and no speech.
 *
 * Every voice is short-lived, connects through one master gain, and disconnects
 * itself when it ends. Concurrent voices are capped, so a like-spammer cannot
 * stack a hundred oscillators on the streamer's CPU.
 *
 * @module games/temple/audio
 */

const MAX_VOICES = 24;
/** No two wooden-fish strikes closer than this, however many hearts arrive. */
const MIN_STRIKE_GAP_S = 0.07;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class TempleAudio {
	/**
	 * @param {{volume?: number}} [opts] Master volume, 0–1.
	 */
	constructor({ volume = 0.6 } = {}) {
		this.volume = clamp01(Number.isFinite(Number(volume)) ? Number(volume) : 0.6);
		this.ctx = null;
		this.master = null;
		this.voices = 0;
		this._nextStrike = 0;
	}

	/** Change the master volume while playing. @param {number} v 0–1 */
	setVolume(v) {
		this.volume = clamp01(Number.isFinite(Number(v)) ? Number(v) : this.volume);
		if (this.master) this.master.gain.value = this.volume;
	}

	/**
	 * Create or resume the context. Browsers start it suspended until a user
	 * gesture; OBS does not, so this works there with no click.
	 * @returns {AudioContext|null}
	 */
	unlock() {
		try {
			if (!this.ctx) {
				const Ctx = window.AudioContext || window.webkitAudioContext;
				if (!Ctx) return null;
				this.ctx = new Ctx();
				this.master = this.ctx.createGain();
				this.master.gain.value = this.volume;
				this.master.connect(this.ctx.destination);
			}
			if (this.ctx.state === "suspended") this.ctx.resume();
		} catch (e) {
			console.warn("[temple/audio] unavailable:", e);
			this.ctx = null;
		}
		return this.ctx;
	}

	/**
	 * @param {{type: "woodfish"|"bell"|"chime"|"shake", count?: number, intensity?: number}} cue
	 */
	play(cue) {
		const ctx = this.unlock();
		if (!ctx || ctx.state !== "running") return;

		try {
			switch (cue.type) {
				case "woodfish": {
					// A burst of hearts is a short roll, not one hit per heart.
					const hits = Math.max(1, Math.min(3, Number(cue.count) || 1));
					for (let i = 0; i < hits; i++) this._woodfish(1, i * 0.09);
					break;
				}
				case "bell":
					this._bell(Number(cue.intensity) || 1);
					break;
				case "chime":
					this._chime();
					break;
				case "shake":
					for (let i = 0; i < 5; i++) this._woodfish(1.32 + (i % 2) * 0.16, i * 0.12);
					break;
			}
		} catch (e) {
			console.warn("[temple/audio] cue failed:", e);
		}
	}

	/** Start an oscillator on the master bus, tracking it against the cap. */
	_voice(osc, tail) {
		this.voices++;
		osc.onended = () => {
			this.voices--;
			osc.disconnect();
			tail.forEach((n) => n.disconnect());
		};
	}

	_woodfish(pitch, delay) {
		if (this.voices >= MAX_VOICES) return;
		const ctx = this.ctx;
		const t = Math.max(ctx.currentTime + delay, this._nextStrike);
		this._nextStrike = t + MIN_STRIKE_GAP_S;

		const osc = ctx.createOscillator();
		const filter = ctx.createBiquadFilter();
		const gain = ctx.createGain();
		const base = 620 * pitch * (0.98 + Math.random() * 0.04);

		osc.type = "triangle";
		osc.frequency.setValueAtTime(base * 1.4, t);
		osc.frequency.exponentialRampToValueAtTime(base, t + 0.018);
		osc.frequency.exponentialRampToValueAtTime(base * 0.82, t + 0.14);

		filter.type = "bandpass";
		filter.frequency.setValueAtTime(base * 1.15, t);
		filter.Q.setValueAtTime(4, t);

		gain.gain.setValueAtTime(0.001, t);
		gain.gain.linearRampToValueAtTime(0.28, t + 0.006);
		gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);

		osc.connect(filter);
		filter.connect(gain);
		gain.connect(this.master);
		this._voice(osc, [filter, gain]);
		osc.start(t);
		osc.stop(t + 0.16);
	}

	_bell(intensity) {
		if (this.voices >= MAX_VOICES - 4) return;
		const ctx = this.ctx;
		const t = ctx.currentTime;
		const base = 174;
		const partials = [
			{ ratio: 0.5, amp: 0.22, decay: 4.2 },
			{ ratio: 1.0, amp: 0.35, decay: 3.6 },
			{ ratio: 1.506, amp: 0.16, decay: 2.4 },
			{ ratio: 2.0, amp: 0.18, decay: 1.9 },
		];

		const bus = ctx.createGain();
		bus.gain.setValueAtTime(0.28 * Math.min(1, intensity), t);
		bus.connect(this.master);

		let left = partials.length;
		for (const p of partials) {
			const osc = ctx.createOscillator();
			const g = ctx.createGain();
			osc.type = "sine";
			osc.frequency.setValueAtTime(base * p.ratio, t);
			g.gain.setValueAtTime(0.0001, t);
			g.gain.linearRampToValueAtTime(p.amp, t + 0.015);
			g.gain.exponentialRampToValueAtTime(0.0001, t + p.decay);
			osc.connect(g);
			g.connect(bus);
			this._voice(osc, [g]);
			// The shared bus goes when its last partial does.
			const done = osc.onended;
			osc.onended = () => {
				done();
				if (--left === 0) bus.disconnect();
			};
			osc.start(t);
			osc.stop(t + p.decay + 0.05);
		}
	}

	_chime() {
		if (this.voices >= MAX_VOICES) return;
		const ctx = this.ctx;
		const t = ctx.currentTime;
		[528, 660].forEach((freq, i) => {
			const at = t + i * 0.1;
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = "sine";
			osc.frequency.setValueAtTime(freq, at);
			gain.gain.setValueAtTime(0.0001, at);
			gain.gain.linearRampToValueAtTime(0.1, at + 0.015);
			gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.1);
			osc.connect(gain);
			gain.connect(this.master);
			this._voice(osc, [gain]);
			osc.start(at);
			osc.stop(at + 1.15);
		});
	}
}
