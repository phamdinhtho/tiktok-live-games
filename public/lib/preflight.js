/**
 * preflight.js
 * Detects a browser too old to run the overlay, and says so on screen.
 *
 * WHY THIS EXISTS
 *
 * When an overlay hits a missing API, it does not degrade — it throws, the
 * animation frame dies, and OBS shows a black rectangle. The streamer sees
 * "the overlay is broken" with no way to tell that from a crashed server, a
 * wrong URL, or a dead TikTok connection. Nobody opens a console inside OBS.
 *
 * The worst case is `<script type="module">`: on a browser without module
 * support the script is silently ignored. No error, no log, nothing at all.
 *
 * A visible banner turns a mystery into a five-second diagnosis.
 *
 * Load as a CLASSIC script, first, before anything else. It cannot use module
 * syntax or any of the features it is testing for.
 *
 * @module lib/preflight
 */
(function () {
	var missing = [];

	// ES modules. main.js is type="module"; without support it never runs and
	// the page stays blank with an empty console.
	if (!("noModule" in document.createElement("script"))) {
		missing.push("ES modules");
	}

	// Optional chaining and nullish coalescing are used throughout the scene.
	// They are syntax, so they cannot be feature-detected — only compiled.
	try {
		// eslint-disable-next-line no-new-func
		new Function("var a = {}; return a?.b ?? 1;")();
	} catch (e) {
		missing.push("optional chaining / nullish coalescing");
	}

	if (!window.requestAnimationFrame) missing.push("requestAnimationFrame");

	var canvas = document.createElement("canvas");
	if (!canvas.getContext || !canvas.getContext("2d")) {
		missing.push("Canvas 2D");
	}

	if (!window.WebSocket) missing.push("WebSocket");

	if (missing.length === 0) return;

	console.error("[preflight] Browser is missing: " + missing.join(", "));

	// Built with the oldest DOM calls available, because whatever is missing,
	// this has to render.
	function show() {
		var box = document.createElement("div");
		box.setAttribute(
			"style",
			"position:fixed;left:0;right:0;top:0;z-index:99999;" +
				"padding:16px 20px;background:#7f1d1d;color:#fff;" +
				"font:15px/1.5 sans-serif;text-align:left",
		);
		box.innerHTML =
			"<strong>Overlay cannot run in this browser.</strong><br>" +
			"Missing: " +
			missing.join(", ") +
			".<br>" +
			"If this is OBS, update it — Help &rarr; Check for Updates. " +
			"OBS 30 or newer is required.";
		document.body.appendChild(box);
	}

	if (document.body) {
		show();
	} else {
		document.addEventListener("DOMContentLoaded", show);
	}
})();
