const { readSettings } = require("../lib/settings");
const indexjs = require("../../index.js");
const adminjs = require("./admin.js");
const crypto = require("crypto");
const fetch = require("../lib/fetch");
const NodeCache = require("node-cache");
const Queue = require("../lib/Queue.js");
const sharedQueue = Queue.shared;
const myCache = new NodeCache({ deleteOnExpire: true, stdTTL: 59 });
const log = require('../lib/log')

module.exports.load = async function (app, db) {
  app.get("/api", async (req, res) => {
    let settings = await check(req, res);
    if (!settings) return;
    res.send(
      {
        "status": true
      }
    );
  });

  app.get("/api/userinfo", async (req, res) => {
    let settings = await check(req, res);
    if (!settings) return;

    if (!req.query.id) return res.send({ status: "missing id" });

    if (!(await db.get("users-" + req.query.id))) return res.send({ status: "invalid id" });

    let newsettings = readSettings();

    if (newsettings.api.client.oauth2.link.slice(-1) == "/")
      newsettings.api.client.oauth2.link = newsettings.api.client.oauth2.link.slice(0, -1);

    if (newsettings.api.client.oauth2.callbackpath.slice(0, 1) !== "/")
      newsettings.api.client.oauth2.callbackpath = "/" + newsettings.api.client.oauth2.callbackpath;

    if (newsettings.pterodactyl.domain.slice(-1) == "/")
      newsettings.pterodactyl.domain = newsettings.pterodactyl.domain.slice(0, -1);

    let packagename = await db.get("package-" + req.query.id);
    let package = newsettings.api.client.packages.list[packagename ? packagename : newsettings.api.client.packages.default];
    if (!package) package = {	
      ram: 0,	
      disk: 0,	
      cpu: 0,	
      servers: 0	
    };
    package["name"] = packagename;

    let pterodactylid = await db.get("users-" + req.query.id);
    let userinforeq = await fetch(
      newsettings.pterodactyl.domain + "/api/application/users/" + pterodactylid + "?include=servers",
      {
        method: "get",
        headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${newsettings.pterodactyl.key}` }
      }
    );
    if (userinforeq.status === 404) {
      console.log("[WEBSITE] An error has occured while attempting to get a user's information");
      console.log("- Discord ID: " + req.query.id);
      console.log("- Pterodactyl Panel ID: " + pterodactylid);
      return res.send({ status: "could not find user on panel" });
    }
    let userinfo = await userinforeq.json();

    res.send({
      status: "success",
      package: package,
      extra: await db.get("extra-" + req.query.id) ? await db.get("extra-" + req.query.id) : {
        ram: 0,
        disk: 0,
        cpu: 0,
        servers: 0
      },
      userinfo: userinfo,	
      coins: newsettings.api.client.coins.enabled == true ? (await db.get("coins-" + req.query.id) ? await db.get("coins-" + req.query.id) : 0) : null
    });
  });
    
  app.post("/api/setcoins", async (req, res) => {	
    let settings = await check(req, res);	
    if (!settings) return;	
    if (typeof req.body !== "object") return res.send({status: "body must be an object"});	
    if (Array.isArray(req.body)) return res.send({status: "body cannot be an array"});	
    let id = req.body.id;	
    let coins = req.body.coins;	
    if (typeof id !== "string") return res.send({status: "id must be a string"});	
    if (!(await db.get("users-" + id))) return res.send({status: "invalid id"});	
    if (typeof coins !== "number" || !Number.isFinite(coins)) return res.send({status: "coins must be number"});	
    if (coins < 0 || coins > 999999999999999) return res.send({status: "too small or big coins"});	
    if (coins == 0) {	
      await db.delete("coins-" + id)	
    } else {	
      await db.set("coins-" + id, coins);	
    }	
    res.send({status: "success"});	
  });

 app.post("/api/addcoins", async (req, res) => {
    let settings = await check(req, res);
    if (!settings) return;

    if (typeof req.body !== "object") return res.send({status: "body must be an object"});
    if (Array.isArray(req.body)) return res.send({status: "body cannot be an array"});

    let id = req.body.id;
    let coins = req.body.coins;

    if (typeof id !== "string") return res.send({status: "id must be valid"});

    if (!(await db.get("users-" + id))) return res.send({status: "invalid id"});

    if (typeof coins !== "number" || !Number.isFinite(coins)) return res.send({status: "coins must be number"});

    let currentcoins = Number(await db.get("coins-" + id)) || 0;

    coins = coins + currentcoins;

    if (coins < 0 || coins > 999999999999999) return res.send({status: "too small or big coins"});

    if (coins == 0) {
      await db.delete("coins-" + id);
    } else {
      await db.set("coins-" + id, coins);
    }

    res.send({status: "success"});
  });
    
  app.get("/api/updateCoins", async (req, res) => {
    if (!req.session.pterodactyl) return res.redirect("/login");
    const userinfo = req.session.userinfo
    let coins = Number(await db.get(`coins-${userinfo.id}`)) || 0
    if (myCache.get(`coins_${userinfo.id}`) == true) return res.send({coins});
    myCache.set(`coins_${userinfo.id}`, true, 59);
    if (await db.get(`coins-${userinfo.id}`) == null) {
      await db.set(`coins-${userinfo.id}`, 0)
    }
    res.send({coins})
  })

app.post("/api/createcoupon", async (req, res) => {
    let settings = await check(req, res);
    if (!settings) return;

    if (typeof req.body !== "object") return res.send({status: "body must be an object"});
    if (Array.isArray(req.body)) return res.send({status: "body cannot be an array"});

    let code = typeof req.body.code == "string" ? req.body.code.slice(0, 200) : crypto.randomBytes(12).toString("hex");

    if (!code.match(/^[a-z0-9]+$/i)) return res.json({ status: "illegal characters" });

    let coins = typeof req.body.coins == "number" ? req.body.coins : 0;
    let ram = typeof req.body.ram == "number" ? req.body.ram : 0;
    let disk = typeof req.body.disk == "number" ? req.body.disk : 0;
    let cpu = typeof req.body.cpu == "number" ? req.body.cpu : 0;
    let servers = typeof req.body.servers == "number" ? req.body.servers : 0;

    const max = 999999999999999;
    if (!Number.isFinite(coins) || coins < 0 || coins > max) return res.json({ status: "invalid coins" });
    if (!Number.isFinite(ram) || ram < 0 || ram > max) return res.json({ status: "invalid ram" });
    if (!Number.isFinite(disk) || disk < 0 || disk > max) return res.json({ status: "invalid disk" });
    if (!Number.isFinite(cpu) || cpu < 0 || cpu > max) return res.json({ status: "invalid cpu" });
    if (!Number.isFinite(servers) || servers < 0 || servers > max) return res.json({ status: "invalid servers" });

    if (!coins && !ram && !disk && !cpu && !servers) return res.json({ status: "cannot create empty coupon" });

    let now = Date.now();

    await db.set("coupon-" + code, {
      coins: coins,
      ram: ram,
      disk: disk,
      cpu: cpu,
      servers: servers,
      maxUses: 1,
      uses: 0,
      expiresAt: null,
      active: true,
      createdAt: now,
      updatedAt: now
    });

    return res.json({ status: "success", code: code });
  });

  app.post("/api/revokecoupon", async (req, res) => {
    let settings = await check(req, res);
    if (!settings) return;

    if (typeof req.body !== "object") return res.send({status: "body must be an object"});
    if (Array.isArray(req.body)) return res.send({status: "body cannot be an array"});

    let code = req.body.code;

    if (typeof code !== "string" || !code) return res.json({ status: "missing code" });

    if (!code.match(/^[a-z0-9]+$/i)) return res.json({ status: "invalid code" });

    let couponinfo = await db.get("coupon-" + code);

    if (!couponinfo) return res.json({ status: "invalid code" });

    couponinfo.active = false;
    couponinfo.updatedAt = Date.now();

    await db.set("coupon-" + code, couponinfo);

    res.json({ status: "success" })
});


  app.post("/api/setplan", async (req, res) => {
    let settings = await check(req, res);
    if (!settings) return;

    if (!req.body) return res.send({ status: "missing body" });

    if (typeof req.body.id !== "string") return res.send({ status: "missing id" });

    if (!(await db.get("users-" + req.body.id))) return res.send({ status: "invalid id" });

    if (typeof req.body.package !== "string") {
      await db.delete("package-" + req.body.id);
      adminjs.suspend(req.body.id);
      return res.send({ status: "success" });
    } else {
      let newsettings = readSettings();
      if (!newsettings.api.client.packages.list[req.body.package]) return res.send({ status: "invalid package" });
      await db.set("package-" + req.body.id, req.body.package);
      adminjs.suspend(req.body.id);
      return res.send({ status: "success" });
    }
  });

  app.post("/api/setresources", async (req, res) => {
    let settings = await check(req, res);
    if (!settings) return;

    if (!req.body) return res.send({ status: "missing body" });

    if (typeof req.body.id !== "string") return res.send({ status: "missing id" });

    if (!(await db.get("users-" + req.body.id))) return res.send({ status: "invalid id" });

    if (typeof req.body.ram == "number" || typeof req.body.disk == "number" || typeof req.body.cpu == "number" || typeof req.body.servers == "number") {
      let ram = req.body.ram;
      let disk = req.body.disk;
      let cpu = req.body.cpu;
      let servers = req.body.servers;

      let currentextra = await db.get("extra-" + req.body.id);
      let extra;

      if (typeof currentextra == "object") {
        extra = currentextra;
      } else {
        extra = {
          ram: 0,
          disk: 0,
          cpu: 0,
          servers: 0
        }
      }

      if (typeof ram == "number") {
        if (!Number.isFinite(ram) || ram < 0 || ram > 999999999999999) {
          return res.send({ status: "ram size" });
        }
        extra.ram = ram;
      }

      if (typeof disk == "number") {
        if (!Number.isFinite(disk) || disk < 0 || disk > 999999999999999) {
          return res.send({ status: "disk size" });
        }
        extra.disk = disk;
      }

      if (typeof cpu == "number") {
        if (!Number.isFinite(cpu) || cpu < 0 || cpu > 999999999999999) {
          return res.send({ status: "cpu size" });
        }
        extra.cpu = cpu;
      }

      if (typeof servers == "number") {
        if (!Number.isFinite(servers) || servers < 0 || servers > 999999999999999) {
          return res.send({ status: "server size" });
        }
        extra.servers = servers;
      }

      if (extra.ram == 0 && extra.disk == 0 && extra.cpu == 0 && extra.servers == 0) {
        await db.delete("extra-" + req.body.id);
      } else {
        await db.set("extra-" + req.body.id, extra);
      }

      adminjs.suspend(req.body.id);
      return res.send({ status: "success" });
    } else {
      res.send({ status: "missing variables" });
    }
  });

  const queue = sharedQueue
  app.get("/giftcoins", async (req, res) => {
    if (!req.session.pterodactyl || !req.session.userinfo) return res.redirect(`/`);
  
    const coins = Number(req.query.coins)
    if (!req.query.id || typeof req.query.id !== "string" || !/^\d+$/.test(String(req.query.coins)) || !Number.isSafeInteger(coins)) return res.redirect(`/transfer?err=MISSINGFIELDS`);
    if (req.query.id === `${req.session.userinfo.id}`) return res.redirect(`/transfer?err=CANNOTGIFTYOURSELF`)
  
    if (coins < 1 || coins > 999999999999999) return res.redirect(`/transfer?err=TOOLOWCOINS`)
  
    queue.addJob(async (cb) => {
      // First check if the user exists
      const userExists = await db.get(`users-${req.query.id}`)
      if (!userExists) {
        cb()
        return res.redirect(`/transfer?err=USERDOESNTEXIST`)
      }
  
      const usercoins = Number(await db.get(`coins-${req.session.userinfo.id}`)) || 0
      const othercoins = Number(await db.get(`coins-${req.query.id}`)) || 0
      
      if (usercoins < coins) {
        cb()
        return res.redirect(`/transfer?err=CANTAFFORD`)
      }
  
      await db.set(`coins-${req.query.id}`, Math.min(othercoins + coins, 999999999999999))
      await db.set(`coins-${req.session.userinfo.id}`, usercoins - coins)
  
      log('gifted coins', `${req.session.userinfo.username}#${req.session.userinfo.discriminator} sent ${coins} coins to the user with the ID \`${req.query.id}\`.`)
      cb()
      return res.redirect(`/transfer?success=true`);
    })
  });

  app.get("/giftres", async (req, res) => {
    if (!req.session.pterodactyl || !req.session.userinfo) return res.send("Not logged in.");
    if (typeof req.query.id !== "string" || !req.query.id) return res.redirect(`/gift-resources?err=MISSINGID`);
    const targetId = req.query.id;

    let theme = indexjs.get(req);
    let failredirect = theme.settings.redirect.failedgiftresources ? theme.settings.redirect.failedgiftresources : "/";

    queue.addJob(async (cb) => {
      try {
        if (!(await db.get("users-" + targetId))) return res.redirect(`/gift-resources?err=INVALIDID`);

        const ramstring = req.query.ram;
        const diskstring = req.query.disk;
        const cpustring = req.query.cpu;
        const serversstring = req.query.servers;
        if (!ramstring && !diskstring && !cpustring && !serversstring) return res.redirect(`/gift-resources?err=MISSINGFIELDS`);

        let usr1 = await db.get("extra-" + req.session.userinfo.id)
        let usr2 = await db.get("extra-" + targetId)
        let extra1 = typeof usr1 == "object" && usr1 !== null ? usr1 : { ram: 0, disk: 0, cpu: 0, servers: 0 }
        let extra2 = typeof usr2 == "object" && usr2 !== null ? usr2 : { ram: 0, disk: 0, cpu: 0, servers: 0 }

        function parseAmount(value) {
          if (value === undefined || value === "") return null;
          if (typeof value !== "string" || !/^\d+$/.test(value)) return NaN;
          const number = Number(value);
          return Number.isSafeInteger(number) ? number : NaN;
        }

        const max = 999999999999999;
        const ram = parseAmount(ramstring);
        const disk = parseAmount(diskstring);
        const cpu = parseAmount(cpustring);
        const servers = parseAmount(serversstring);

        if (ram !== null && (Number.isNaN(ram) || ram < 100 || ram > max)) return res.redirect(`/gift-resources?err=RAMSIZE`);
        if (disk !== null && (Number.isNaN(disk) || disk < 100 || disk > max)) return res.redirect(`/gift-resources?err=DISKSIZE`);
        if (cpu !== null && (Number.isNaN(cpu) || cpu < 10 || cpu > max)) return res.redirect(`/gift-resources?err=CPUSIZE`);
        if (servers !== null && (Number.isNaN(servers) || servers < 1 || servers > max)) return res.redirect(`/gift-resources?err=SERVERSIZE`);

        if (ram !== null && ram > extra1.ram) return res.redirect(`/gift-resources?err=TOMUCHRAM`);
        if (disk !== null && disk > extra1.disk) return res.redirect(`/gift-resources?err=TOMUCHDISK`);
        if (cpu !== null && cpu > extra1.cpu) return res.redirect(`/gift-resources?err=TOMUCHCPU`);
        if (servers !== null && servers > extra1.servers) return res.redirect(`/gift-resources?err=TOMUCHSERVERS`);

        if (ram !== null) { extra1.ram -= ram; extra2.ram += ram; }
        if (disk !== null) { extra1.disk -= disk; extra2.disk += disk; }
        if (cpu !== null) { extra1.cpu -= cpu; extra2.cpu += cpu; }
        if (servers !== null) { extra1.servers -= servers; extra2.servers += servers; }

        await db.set("extra-" + req.session.userinfo.id, extra1)
        await db.set("extra-" + targetId, extra2)

        return res.redirect(`/gift-resources?err=none`);
      } catch (err) {
        console.error("Failed to gift resources:", err);
        return res.redirect(`${failredirect}?err=GIFTRESOURCESFAILED`);
      } finally {
        cb();
      }
    });
  });

  async function check(req, res) {
    let settings = readSettings();
    const apiConfig = settings.api.client.api;
    const configuredCode = apiConfig && typeof apiConfig.code === "string" ? apiConfig.code : "";
    if (apiConfig && apiConfig.enabled == true && configuredCode && configuredCode !== "lapsus") {
      const auth = req.headers["authorization"] || "";
      const expected = "Bearer " + configuredCode;
      const authBuffer = Buffer.from(auth);
      const expectedBuffer = Buffer.from(expected);
      if (authBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(authBuffer, expectedBuffer)) {
        return settings;
      }
    }
    // Block browser access to /api
    res.status(403).send("Access denied. This endpoint is for API use only.");
    return null;
  }

};