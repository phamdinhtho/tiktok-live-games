/**
 * server.js
 * Main entry point - Express + Socket.io Server
 *
 * MULTI-TENANT ARCHITECTURE:
 * - Each streamer = 1 isolated Socket.io Room
 * - Room ID = TikTok username
 * - Data isolation: Streamer A cannot see Streamer B's data
 *
 * @module server
 */

import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import tiktokService from "./services/TikTokService.js";
import { closeAllDumps } from "./lib/eventDump.js";
import * as registryStore from "./storage/registryStore.js";
import {
  OverlaySettingsStore,
  normalizeRoom,
  sanitizeSettings,
  settingsPayload,
} from "./lib/overlaySettings.js";

// ES Module equivalent of __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ==========================================
// SERVER INITIALIZATION
// ==========================================
const app = express();
const server = createServer(app);

// Socket.io with CORS enabled for development
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

const PORT = process.env.PORT || 3000;

// ==========================================
// MIDDLEWARE & STATIC FILES
// ==========================================

// Serve static files from public directory
app.use(express.static(join(__dirname, "../public")));

// Parse JSON body
app.use(express.json());

// ==========================================
// API ROUTES
// ==========================================

/**
 * Health check endpoint
 * @route GET /api/health
 */
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    stats: tiktokService.getStats(),
  });
});

/**
 * Get connection statistics
 * @route GET /api/stats
 */
app.get("/api/stats", (req, res) => {
  res.json(tiktokService.getStats());
});

/**
 * Fire a hand-built event into a mock room.
 * Only reachable when MOCK=1 — this is a dev affordance for testing a specific
 * gift effect on demand, not a production endpoint.
 *
 * @route POST /api/mock/fire
 * @body {{room: string, event: string, data: Object}}
 */
app.post("/api/mock/fire", (req, res) => {
  if (process.env.MOCK !== "1") {
    return res.status(403).json({ error: "Mock mode is off (set MOCK=1)" });
  }

  const { room, event, data } = req.body ?? {};
  if (!room || !event) {
    return res.status(400).json({ error: "room and event are required" });
  }

  const connection = tiktokService.getConnection(String(room).toLowerCase());
  if (!connection?.fire) {
    return res.status(404).json({ error: `No mock source in room "${room}"` });
  }

  connection.fire(event, data ?? {});
  res.json({ ok: true, room, event });
});

/**
 * Overlay settings: what a streamer chose in a control panel, per room.
 * See docs/contract.md (`overlay_settings`). In memory only; no authentication,
 * like the rest of this API.
 * @route GET /api/overlay-settings?room=<username>
 * @route PUT /api/overlay-settings  body: {room, settings}
 */
const overlaySettings = new OverlaySettingsStore();

app.get("/api/overlay-settings", (req, res) => {
  const room = normalizeRoom(req.query.room);
  if (!room) return res.status(400).json({ error: "room is required" });
  res.json({ room, settings: overlaySettings.get(room) });
});

app.put("/api/overlay-settings", (req, res) => {
  const room = normalizeRoom(req.body?.room);
  if (!room) return res.status(400).json({ error: "room is required" });

  const { settings, rejected } = sanitizeSettings(req.body?.settings);
  overlaySettings.set(room, settings);
  // Room-scoped, like every other event: one streamer's choices never reach another's overlay.
  io.to(room).emit("overlay_settings", settingsPayload(settings));
  res.json({ ok: true, room, settings, rejected });
});

// ==========================================
// SOCKET.IO - REALTIME CONNECTION HANDLING
// ==========================================

io.on("connection", (socket) => {
  console.log(`[Socket] Client connected: ${socket.id}`);

  /**
   * JOIN ROOM HANDLER
   *
   * IMPORTANT - DATA ISOLATION:
   * - Each client joins a room based on streamer's username
   * - Client only receives events from their subscribed streamer
   * - Ensures data isolation between different streamers
   */
  socket.on("join-room", async (username) => {
    // Validate username
    if (!username || typeof username !== "string") {
      socket.emit("error", { message: "Invalid username" });
      return;
    }

    // Normalize username (lowercase, trimmed)
    const normalizedUsername = username.toLowerCase().trim();

    // Store username in socket instance for disconnect handling
    socket.tiktokUsername = normalizedUsername;

    // Join Socket.io room
    socket.join(normalizedUsername);
    console.log(`[Socket] ${socket.id} joined room: ${normalizedUsername}`);

    // Update room client tracking
    tiktokService.addClientToRoom(normalizedUsername);

    // Saved control-panel choices go first, and do not wait for the TikTok
    // connection: a room that is not live yet still gets its settings.
    const saved = overlaySettings.get(normalizedUsername);
    if (Object.keys(saved).length) socket.emit("overlay_settings", settingsPayload(saved));

    // Connect to TikTok Live (reuses existing connection if available)
    try {
      const connected = await tiktokService.connect(normalizedUsername, io);
      if (connected) {
        socket.emit("room-joined", {
          room: normalizedUsername,
          message: `Joined room: ${normalizedUsername}`,
        });
        // Send earned history before any live event, so a scene can restore
        // standing before the first viewer of this session shows up.
        socket.emit("overlay_registry", registryStore.snapshot(normalizedUsername));
      } else {
        socket.emit("connection-error", {
          message: `Cannot connect to ${normalizedUsername}'s live. Make sure they are currently streaming!`,
        });
      }
    } catch (error) {
      console.error(`[Socket] Error connecting to TikTok: ${error.message}`);
      socket.emit("connection-error", {
        message: error.message,
      });
    }
  });

  /**
   * LEAVE ROOM HANDLER
   */
  socket.on("leave-room", (username) => {
    if (username) {
      const normalizedUsername = username.toLowerCase().trim();
      socket.leave(normalizedUsername);
      tiktokService.removeClientFromRoom(normalizedUsername);
      console.log(`[Socket] ${socket.id} left room: ${normalizedUsername}`);
    }
  });

  /**
   * DISCONNECT HANDLER
   *
   * When client disconnects, update room count.
   * If room is empty for too long, TikTokService will auto-disconnect.
   */
  socket.on("disconnect", () => {
    console.log(`[Socket] Client disconnected: ${socket.id}`);

    if (socket.tiktokUsername) {
      tiktokService.removeClientFromRoom(socket.tiktokUsername);
    }
  });

  /**
   * Debug: Ping-pong for connection testing
   */
  socket.on("ping", () => {
    socket.emit("pong", { timestamp: Date.now() });
  });
});

// ==========================================
// START SERVER
// ==========================================

server.listen(PORT, () => {
  console.log(`
    TikTok Live Games - Open Source Platform
    Server running at: → http://localhost:${PORT}
    `);
});

// Graceful shutdown handler
process.on("SIGINT", () => {
  console.log("\n[Server] Shutting down...");

  // Disconnect all TikTok connections
  const stats = tiktokService.getStats();
  stats.connections.forEach((username) => {
    tiktokService.disconnect(username);
  });
  closeAllDumps();
  registryStore.close();

  server.close(() => {
    console.log("[Server] Goodbye!");
    process.exit(0);
  });
});
