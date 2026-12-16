const indexjs = require("../../index.js");
const Queue = require("../lib/Queue.js");
const sharedQueue = Queue.shared;

module.exports.load = async function(app, db) {
  app.get("/coupon_redeem", async (req, res) => {
    if (!req.session.pterodactyl || !req.session.userinfo) return res.redirect("/login");

    let theme = indexjs.get(req);

    let code = req.query.code;

    if (typeof code !== "string" || !code || code.length > 200 || !/^[A-Za-z0-9]+$/.test(code)) {
      return res.redirect(theme.settings.redirect.missingorinvalidcouponcode + "?err=MISSINGCOUPONCODE");
    }

    sharedQueue.addJob(async (cb) => {
      try {
        let couponinfo = await db.get("coupon-" + code);

        if (!couponinfo) return res.redirect(theme.settings.redirect.missingorinvalidcouponcode + "?err=INVALIDCOUPONCODE");

        let maxUses = couponInteger(couponinfo.maxUses, 1);
        if (maxUses < 1) maxUses = 1;

        let uses = couponInteger(couponinfo.uses, 0);
        if (uses < 0) uses = 0;

        let expiresAt = couponTimestamp(couponinfo.expiresAt);

        if (couponinfo.active === false) return res.redirect(theme.settings.redirect.missingorinvalidcouponcode + "?err=INVALIDCOUPONCODE");
        if (expiresAt !== null && Date.now() >= expiresAt) return res.redirect(theme.settings.redirect.missingorinvalidcouponcode + "?err=INVALIDCOUPONCODE");
        if (uses >= maxUses) return res.redirect(theme.settings.redirect.missingorinvalidcouponcode + "?err=INVALIDCOUPONCODE");

        couponinfo.maxUses = maxUses;
        couponinfo.uses = uses + 1;
        couponinfo.expiresAt = expiresAt;
        couponinfo.active = couponinfo.active !== false;
        couponinfo.createdAt = couponTimestamp(couponinfo.createdAt) || Date.now();
        couponinfo.updatedAt = Date.now();

        const max = 999999999999999;
        const amount = (value) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;

        let extra = await db.get("extra-" + req.session.userinfo.id) || {
          ram: 0,
          disk: 0,
          cpu: 0,
          servers: 0
        };

        extra.ram = (Number.isFinite(extra.ram) ? extra.ram : 0) + amount(couponinfo.ram);
        extra.disk = (Number.isFinite(extra.disk) ? extra.disk : 0) + amount(couponinfo.disk);
        extra.cpu = (Number.isFinite(extra.cpu) ? extra.cpu : 0) + amount(couponinfo.cpu);
        extra.servers = (Number.isFinite(extra.servers) ? extra.servers : 0) + amount(couponinfo.servers);

        if (extra.ram > max) extra.ram = max;
        if (extra.disk > max) extra.disk = max;
        if (extra.cpu > max) extra.cpu = max;
        if (extra.servers > max) extra.servers = max;

        await db.set("extra-" + req.session.userinfo.id, extra);

        //

        let coins = await db.get("coins-" + req.session.userinfo.id) || 0;
        coins = (Number.isFinite(coins) ? coins : 0) + amount(couponinfo.coins);
        if (coins > max) coins = max;
        await db.set("coins-" + req.session.userinfo.id, coins);

        await db.set("coupon-" + code, couponinfo);

        return res.redirect(theme.settings.redirect.successfullyredeemedcoupon + "?err=SUCCESSCOUPONCODE");
      } catch (err) {
        console.error("Failed to redeem coupon:", err);
        return res.redirect(theme.settings.redirect.missingorinvalidcouponcode + "?err=INVALIDCOUPONCODE");
      } finally {
        cb();
      }
    });
  });
}

function couponInteger(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  let number = Number(value);
  return Number.isFinite(number) && Number.isInteger(number) ? number : fallback;
}

function couponTimestamp(value) {
  if (value === undefined || value === null || value === "") return null;
  let number = Number(value);
  return Number.isFinite(number) ? Math.floor(number) : null;
}
