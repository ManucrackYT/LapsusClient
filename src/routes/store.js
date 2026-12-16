const { readSettings } = require("../lib/settings");
const indexjs = require("../../index.js");
const adminjs = require("./admin.js");
const settings = require("../../settings.json");
const ejs = require("ejs");
const log = require('../lib/log')
const Queue = require("../lib/Queue.js");
const sharedQueue = Queue.shared;

function serializedPurchase(req, res, next) {
  sharedQueue.addJob(cb => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      cb();
    };
    res.once("finish", done);
    res.once("close", done);
    next();
  });
}

module.exports.load = async function(app, db) {
  // Middleware to check if user is logged in
  function requireLogin(req, res, next) {
    if (!req.session.userinfo || !req.session.userinfo.id) {
      let theme = indexjs.get(req);
      return res.redirect(theme.settings.redirect.notloggedin || "/login");
    }
    next();
  }

  app.get("/buyram", requireLogin, serializedPurchase, async (req, res) => {
    let newsettings = await enabledCheck(req, res);
    if (newsettings) {
      let amount = req.query.amount;
      
      if (!amount) return res.send("missing amount");

      amount = parseFloat(amount);

      if (isNaN(amount)) return res.send("amount is not a number");

      if (amount < 1 || amount > 10) return res.send("amount must be 1-10");
      
      let theme = indexjs.get(req);
      let failedcallback = theme.settings.redirect.failedpurchaseram ? theme.settings.redirect.failedpurchaseram : "/";

      let usercoins = await db.get("coins-" + req.session.userinfo.id);
      usercoins = Number.isFinite(usercoins) ? usercoins : 0;
        
      let ramcap = await db.get("ram-" + req.session.userinfo.id);
      ramcap = Number.isFinite(ramcap) ? ramcap : 0;

      let per = newsettings.api.client.coins.store.ram.per * amount;
      let cost = newsettings.api.client.coins.store.ram.cost * amount;

      let extra = await db.get("extra-" + req.session.userinfo.id);
      extra = extra && typeof extra == "object" ? extra : { ram: 0, disk: 0, cpu: 0, servers: 0 };
      extra.ram = Number.isFinite(extra.ram) ? extra.ram : 0;

      if (extra.ram + per > settings.storelimits.ram) return res.redirect(failedcallback + "?err=MAXRAMEXCEETED");

      if (usercoins < cost) return res.redirect(failedcallback + "?err=CANNOTAFFORD");

      let newusercoins = usercoins - cost;
      let newram = ramcap + amount;
      if (newusercoins == 0) {
        await db.delete("coins-" + req.session.userinfo.id);
        await db.set("ram-" + req.session.userinfo.id, newram);
      } else {
        await db.set("coins-" + req.session.userinfo.id, newusercoins);
        await db.set("ram-" + req.session.userinfo.id, newram);
      }

      extra.ram = extra.ram + per;

      if (extra.ram == 0 && extra.disk == 0 && extra.cpu == 0 && extra.servers == 0) {
        await db.delete("extra-" + req.session.userinfo.id);
      } else {
        await db.set("extra-" + req.session.userinfo.id, extra);
      }

      adminjs.suspend(req.session.userinfo.id);

      log('buy ram', `${req.session.userinfo.username}#${req.session.userinfo.discriminator} bought ${per}MB ram from the store for \`${cost}\` Credits.`)

      res.redirect((theme.settings.redirect.purchaseram ? theme.settings.redirect.purchaseram : "/") + "?err=none");
    }
  });

  app.get("/buydisk", requireLogin, serializedPurchase, async (req, res) => {
    let newsettings = await enabledCheck(req, res);
    if (newsettings) {
      let amount = req.query.amount;

      if (!amount) return res.send("missing amount");

      amount = parseFloat(amount);

      if (isNaN(amount)) return res.send("amount is not a number");

      if (amount < 1 || amount > 10) return res.send("amount must be 1-10");
      
      let theme = indexjs.get(req);
      let failedcallback = theme.settings.redirect.failedpurchasedisk ? theme.settings.redirect.failedpurchasedisk : "/";

      let usercoins = await db.get("coins-" + req.session.userinfo.id);
      usercoins = Number.isFinite(usercoins) ? usercoins : 0;
        
      let diskcap = await db.get("disk-" + req.session.userinfo.id);
      diskcap = Number.isFinite(diskcap) ? diskcap : 0;

      let per = newsettings.api.client.coins.store.disk.per * amount;
      let cost = newsettings.api.client.coins.store.disk.cost * amount;

      let extra = await db.get("extra-" + req.session.userinfo.id);
      extra = extra && typeof extra == "object" ? extra : { ram: 0, disk: 0, cpu: 0, servers: 0 };
      extra.disk = Number.isFinite(extra.disk) ? extra.disk : 0;

      if (extra.disk + per > settings.storelimits.disk) return res.redirect(failedcallback + "?err=MAXDISKEXCEETED");

      if (usercoins < cost) return res.redirect(failedcallback + "?err=CANNOTAFFORD");

      let newusercoins = usercoins - cost;
      let newdisk = diskcap + amount;
      if (newusercoins == 0) {
        await db.delete("coins-" + req.session.userinfo.id);
        await db.set("disk-" + req.session.userinfo.id, newdisk);
      } else {
        await db.set("coins-" + req.session.userinfo.id, newusercoins);
        await db.set("disk-" + req.session.userinfo.id, newdisk);
      }

      extra.disk = extra.disk + per;

      if (extra.ram == 0 && extra.disk == 0 && extra.cpu == 0 && extra.servers == 0) {
        await db.delete("extra-" + req.session.userinfo.id);
      } else {
        await db.set("extra-" + req.session.userinfo.id, extra);
      }

      adminjs.suspend(req.session.userinfo.id);

      log('buy disk', `${req.session.userinfo.username}#${req.session.userinfo.discriminator} bought ${per}MB disk from the store for \`${cost}\` Credits.`)

      res.redirect((theme.settings.redirect.purchasedisk ? theme.settings.redirect.purchasedisk : "/") + "?err=none");
    }
  });

  app.get("/buycpu", requireLogin, serializedPurchase, async (req, res) => {
    let newsettings = await enabledCheck(req, res);
    if (newsettings) {
      let amount = req.query.amount;

      if (!amount) return res.send("missing amount");

      amount = parseFloat(amount);

      if (isNaN(amount)) return res.send("amount is not a number");

      if (amount < 1 || amount > 10) return res.send("amount must be 1-10");
      
      let theme = indexjs.get(req);
      let failedcallback = theme.settings.redirect.failedpurchasecpu ? theme.settings.redirect.failedpurchasecpu : "/";

      let usercoins = await db.get("coins-" + req.session.userinfo.id);
      usercoins = Number.isFinite(usercoins) ? usercoins : 0;
        
      let cpucap = await db.get("cpu-" + req.session.userinfo.id);
      cpucap = Number.isFinite(cpucap) ? cpucap : 0;

      let per = newsettings.api.client.coins.store.cpu.per * amount;
      let cost = newsettings.api.client.coins.store.cpu.cost * amount;

      let extra = await db.get("extra-" + req.session.userinfo.id);
      extra = extra && typeof extra == "object" ? extra : { ram: 0, disk: 0, cpu: 0, servers: 0 };
      extra.cpu = Number.isFinite(extra.cpu) ? extra.cpu : 0;

      if (extra.cpu + per > settings.storelimits.cpu) return res.redirect(failedcallback + "?err=MAXCPUEXCEETED");

      if (usercoins < cost) return res.redirect(failedcallback + "?err=CANNOTAFFORD");

      let newusercoins = usercoins - cost;
      let newcpu = cpucap + amount;
      if (newusercoins == 0) {
        await db.delete("coins-" + req.session.userinfo.id);
        await db.set("cpu-" + req.session.userinfo.id, newcpu);
      } else {
        await db.set("coins-" + req.session.userinfo.id, newusercoins);
        await db.set("cpu-" + req.session.userinfo.id, newcpu);
      }

      extra.cpu = extra.cpu + per;

      if (extra.ram == 0 && extra.disk == 0 && extra.cpu == 0 && extra.servers == 0) {
        await db.delete("extra-" + req.session.userinfo.id);
      } else {
        await db.set("extra-" + req.session.userinfo.id, extra);
      }

      adminjs.suspend(req.session.userinfo.id);

      log('buy cpu', `${req.session.userinfo.username}#${req.session.userinfo.discriminator} bought ${per}% CPU from the store for \`${cost}\` Credits.`)

      res.redirect((theme.settings.redirect.purchasecpu ? theme.settings.redirect.purchasecpu : "/") + "?err=none");
    }
  });

  app.get("/buyservers", requireLogin, serializedPurchase, async (req, res) => {
    let newsettings = await enabledCheck(req, res);
    if (newsettings) {
      let amount = req.query.amount;

      if (!amount) return res.send("missing amount");

      amount = parseFloat(amount);

      if (isNaN(amount)) return res.send("amount is not a number");

      if (amount < 1 || amount > 10) return res.send("amount must be 1-10");
      
      let theme = indexjs.get(req);
      let failedcallback = theme.settings.redirect.failedpurchaseservers ? theme.settings.redirect.failedpurchaseservers : "/";

      let usercoins = await db.get("coins-" + req.session.userinfo.id);
      usercoins = Number.isFinite(usercoins) ? usercoins : 0;
        
      let serverscap = await db.get("servers-" + req.session.userinfo.id);
      serverscap = Number.isFinite(serverscap) ? serverscap : 0;

      let per = newsettings.api.client.coins.store.servers.per * amount;
      let cost = newsettings.api.client.coins.store.servers.cost * amount;

      let extra = await db.get("extra-" + req.session.userinfo.id);
      extra = extra && typeof extra == "object" ? extra : { ram: 0, disk: 0, cpu: 0, servers: 0 };
      extra.servers = Number.isFinite(extra.servers) ? extra.servers : 0;

      if (extra.servers + per > settings.storelimits.servers) return res.redirect(failedcallback + "?err=MAXSERVERSEXCEETED");

      if (usercoins < cost) return res.redirect(failedcallback + "?err=CANNOTAFFORD");

      let newusercoins = usercoins - cost;
      let newservers = serverscap + amount;
      if (newusercoins == 0) {
        await db.delete("coins-" + req.session.userinfo.id);
        await db.set("servers-" + req.session.userinfo.id, newservers);
      } else {
        await db.set("coins-" + req.session.userinfo.id, newusercoins);
        await db.set("servers-" + req.session.userinfo.id, newservers);
      }

      extra.servers = extra.servers + per;

      if (extra.ram == 0 && extra.disk == 0 && extra.cpu == 0 && extra.servers == 0) {
        await db.delete("extra-" + req.session.userinfo.id);
      } else {
        await db.set("extra-" + req.session.userinfo.id, extra);
      }

      adminjs.suspend(req.session.userinfo.id);

      log('buy servers', `${req.session.userinfo.username}#${req.session.userinfo.discriminator} bought ${per} Slots from the store for \`${cost}\` Credits.`)

      res.redirect((theme.settings.redirect.purchaseservers ? theme.settings.redirect.purchaseservers : "/") + "?err=none");
    }
  });

  async function enabledCheck(req, res) {
    let newsettings = readSettings();
    if (newsettings.api.client.coins.store.enabled == true) return newsettings;
    let theme = indexjs.get(req);
    ejs.renderFile(
      `./themes/${theme.name}/${theme.settings.notfound}`, 
      await eval(indexjs.renderdataeval),
      null,
    function (err, str) {
      delete req.session.newaccount;
      if (err) {
        console.log(`[WEBSITE] An error has occured on path ${req._parsedUrl.pathname}:`);
        console.log(err);
        return res.send("An error has occured while attempting to load this page. Please contact an administrator to fix this.");
      };
      res.status(200);
      res.send(str);
    });
    return null;
  }
}