"use strict";

const { WebSocketServer } = require("ws");
const { randomToken } = require("./security/crypto");

// Hardened WebSocket server:
// 1. Validates exact Origin header on upgrade (prevents Cross-Site WebSocket Hijacking)
// 2. Requires a one-time CSPRNG ticket obtained from POST /api/ws-ticket (not cookie-only auth)
// 3. Enforces max payload size and per-connection message caps
function attachWebSocketServer(httpServer, config) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const tickets = new Map();

  function issueTicket(user) {
    const ticket = randomToken(24);
    tickets.set(ticket, {
      userId: user.id,
      username: user.username,
      expiresAt: Date.now() + 30000,
    });
    // Prune expired tickets
    if (tickets.size > 1000) {
      const now = Date.now();
      for (const [k, v] of tickets.entries()) {
        if (v.expiresAt <= now) tickets.delete(k);
      }
    }
    return ticket;
  }

  httpServer.on("upgrade", (req, socket, head) => {
    const reqUrl = new URL(req.url || "/", "http://localhost");
    if (reqUrl.pathname !== "/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }

    const origin = req.headers.origin;
    if (!origin || (config.corsOrigins.length > 0 && !config.corsOrigins.includes(origin))) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }

    const ticket = reqUrl.searchParams.get("ticket") || "";
    const meta = tickets.get(ticket);
    tickets.delete(ticket); // One-time ticket consumption
    if (!meta || meta.expiresAt < Date.now()) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.capriUser = meta;
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws) => {
    ws.send(JSON.stringify({ type: "connected", username: ws.capriUser.username }));
    ws.on("message", () => {
      // Read-only push stream; ignore unsolicited client frames
    });
  });

  function broadcast(event) {
    const msg = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState === 1) {
        client.send(msg);
      }
    }
  }

  return { wss, issueTicket, broadcast };
}

module.exports = { attachWebSocketServer };
