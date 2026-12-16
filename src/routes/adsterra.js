const indexjs = require("../../index.js");
const fs = require("fs");

const currentlyonpage = {};
const MAX_COINS = 999999999999999;

function getConfig() {
  try {
    return JSON.parse(fs.readFileSync("./settings.json", "utf8"));
  } catch (error) {
    return {};
  }
}

function getAfkPath(config) {
  const afk = config.api && config.api.adsterra && config.api.adsterra.afk_page;
  if (!afk || typeof afk.path !== "string") return null;
  const path = afk.path.trim();
  return /^[A-Za-z0-9_-]+$/.test(path) ? path : null;
}

function getAfkConfig(config) {
  const adsterra = config.api && config.api.adsterra;
  const afk = adsterra && adsterra.afk_page;
  if (!adsterra || !afk || adsterra.enabled !== true || afk.enabled !== true) return null;

  const every = Number(afk.every);
  const coins = Number(afk.coins);
  if (!Number.isFinite(every) || every < 1 || every > 3600) return null;
  if (!Number.isFinite(coins) || coins <= 0) return null;

  return { every, coins: Math.min(coins, MAX_COINS) };
}

module.exports.load = async function(app, db) {
  app.get("/adsterra-error", async (req, res) => {
    if (!req.session.pterodactyl) return res.redirect("/login");
    let theme = indexjs.get(req);
    res.redirect(theme.settings.redirect.adsterraerror + (req.query.err ? ("?adsterraerr=" + encodeURIComponent(String(req.query.err))) : ""));
  });

  const startupPath = getAfkPath(getConfig());
  if (!startupPath) return;

  app.ws("/" + startupPath, async (ws, req) => {
    let coinloop = null;
    let closed = false;

    const stop = () => {
      if (closed) return;
      closed = true;
      if (coinloop) clearInterval(coinloop);
      if (req.session && req.session.userinfo) delete currentlyonpage[req.session.userinfo.id];
    };

    try {
      if (!req.session || !req.session.adsterrasessiontoken) return ws.close();
      if (!req.session.pterodactyl || !req.session.userinfo) return ws.close();

      const token = req.headers["sec-websocket-protocol"];
      if (typeof token !== "string" || token !== req.session.adsterrasessiontoken) return ws.close();

      const afk = getAfkConfig(getConfig());
      if (!afk) return ws.close();

      const userId = req.session.userinfo.id;
      if (currentlyonpage[userId]) return ws.close();

      currentlyonpage[userId] = true;

      coinloop = setInterval(async () => {
        if (closed) return;
        try {
          const current = Number(await db.get("coins-" + userId)) || 0;
          const updated = Math.min(current + afk.coins, MAX_COINS);
          await db.set("coins-" + userId, updated);
          if (updated >= MAX_COINS) {
            ws.close();
            stop();
          }
        } catch (error) {
          console.error("Adsterra coin update failed:", error);
          try { ws.close(); } catch (closeError) {}
          stop();
        }
      }, afk.every * 1000);

      ws.on("close", stop);
      ws.on("error", stop);
    } catch (error) {
      console.error("Adsterra websocket error:", error);
      try { ws.close(); } catch (closeError) {}
      stop();
    }
  });
};
