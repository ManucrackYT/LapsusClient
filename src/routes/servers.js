const { readSettings } = require("../lib/settings");
const settings = require("../../settings.json");
const fetch = require("../lib/fetch");
const indexjs = require("../../index.js");
const adminjs = require("./admin.js");
const getPteroUser = require('../lib/getPteroUser')
const Queue = require('../lib/Queue')
const log = require('../lib/log')

if (settings.pterodactyl) if (settings.pterodactyl.domain) {
  if (settings.pterodactyl.domain.slice(-1) == "/") settings.pterodactyl.domain = settings.pterodactyl.domain.slice(0, -1);
};

module.exports.load = async function (app, db) {
  app.get("/updateinfo", async (req, res) => {
    if (!req.session.pterodactyl) return res.redirect("/login");
    const cacheaccount = await getPteroUser(req.session.userinfo.id, db)
      .catch(() => {
        return res.send("An error has occured while attempting to update your account information and server list.");
      })
    if (!cacheaccount) return
    req.session.pterodactyl = cacheaccount.attributes;
    if (typeof req.query.redirect == "string" && req.query.redirect) {
      const target = req.query.redirect.startsWith("/") ? req.query.redirect : "/" + req.query.redirect;
      if (!target.startsWith("//") && !target.startsWith("/\\") && !/[\r\n]/.test(target)) return res.redirect(target);
    }
    res.redirect("/profile");
  });

  const queue = new Queue()
  app.get("/create", async (req, res) => {
    if (!req.session.pterodactyl) return res.redirect("/login");

    let theme = indexjs.get(req);

    let newsettings = readSettings();
    if (newsettings.api.client.allow.server.create == true) {
      queue.addJob(async (cb) => {
        let redirectlink = theme.settings.redirect.failedcreateserver ?? "/"; // fail redirect link

        const cacheaccount = await getPteroUser(req.session.userinfo.id, db)
          .catch(() => {
            cb()
            return res.send("An error has occured while attempting to update your account information and server list.");
          })
        if (!cacheaccount) {
          cb()
          return res.send('Lapsus Client was unnable to find an account on the configured panel, try relogging')
        }
        req.session.pterodactyl = cacheaccount.attributes;

        if (req.query.name && req.query.ram && req.query.disk && req.query.cpu && req.query.egg && req.query.location) {
          try {
            decodeURIComponent(req.query.name)
          } catch (err) {
            cb()
            return res.redirect(`${redirectlink}?err=COULDNOTDECODENAME`);
          }

          let packagename = await db.get("package-" + req.session.userinfo.id);
          let package = newsettings.api.client.packages.list[packagename ? packagename : newsettings.api.client.packages.default];

          let extra =
            await db.get("extra-" + req.session.userinfo.id) ||
            {
              ram: 0,
              disk: 0,
              cpu: 0,
              servers: 0
            };

          let ram2 = 0;
          let disk2 = 0;
          let cpu2 = 0;
          let servers2 = req.session.pterodactyl.relationships.servers.data.length;
          for (let i = 0, len = req.session.pterodactyl.relationships.servers.data.length; i < len; i++) {
            ram2 = ram2 + req.session.pterodactyl.relationships.servers.data[i].attributes.limits.memory;
            disk2 = disk2 + req.session.pterodactyl.relationships.servers.data[i].attributes.limits.disk;
            cpu2 = cpu2 + req.session.pterodactyl.relationships.servers.data[i].attributes.limits.cpu;
          };

          if (servers2 >= package.servers + extra.servers) {
            cb()
            return res.redirect(`${redirectlink}?err=TOOMUCHSERVERS`);
          }

          let name = decodeURIComponent(req.query.name);
          if (name.length < 1) { 
            cb()
            return res.redirect(`${redirectlink}?err=LITTLESERVERNAME`);
          }
          if (name.length > 191) {
            cb()
            return res.redirect(`${redirectlink}?err=BIGSERVERNAME`);
          }

          let location = req.query.location;

          if (Object.entries(newsettings.api.client.locations).filter(vname => vname[0] == location).length !== 1) {
            cb()
            return res.redirect(`${redirectlink}?err=INVALIDLOCATION`);
          }

          let requiredpackage = Object.entries(newsettings.api.client.locations).filter(vname => vname[0] == location)[0][1].package;
          if (requiredpackage) if (!requiredpackage.includes(packagename ? packagename : newsettings.api.client.packages.default)) {
            cb()
            return res.redirect(`${redirectlink}?err=PREMIUMLOCATION`);
          }


          let egg = req.query.egg;

          const eggs = newsettings.api.client.eggs;
          if (typeof egg !== "string" || !eggs || typeof eggs !== "object" || !Object.prototype.hasOwnProperty.call(eggs, egg)) {
            cb()
            return res.redirect(`${redirectlink}?err=INVALIDEGG`);
          }
          let egginfo = eggs[egg];
          if (!egginfo || typeof egginfo.info !== "object" || egginfo.info === null) {
            cb()
            return res.redirect(`${redirectlink}?err=INVALIDEGG`);
          }
          let ram = parseFloat(req.query.ram);
          let disk = parseFloat(req.query.disk);
          let cpu = parseFloat(req.query.cpu);
          if (Number.isFinite(ram) && Number.isFinite(disk) && Number.isFinite(cpu) && ram > 0 && disk > 0 && cpu > 0) {
            if (ram2 + ram > package.ram + extra.ram) {
              cb()
              return res.redirect(`${redirectlink}?err=EXCEEDRAM&num=${package.ram + extra.ram - ram2}`);
            }
            if (disk2 + disk > package.disk + extra.disk) {
              cb()
              return res.redirect(`${redirectlink}?err=EXCEEDDISK&num=${package.disk + extra.disk - disk2}`);
            }
            if (cpu2 + cpu > package.cpu + extra.cpu) {
              cb()
              return res.redirect(`${redirectlink}?err=EXCEEDCPU&num=${package.cpu + extra.cpu - cpu2}`);
            }
            if (egginfo.minimum) {
              if (egginfo.minimum.ram) if (ram < egginfo.minimum.ram) {
                cb()
                return res.redirect(`${redirectlink}?err=TOOLITTLERAM&num=${egginfo.minimum.ram}`);
              }
              if (egginfo.minimum.disk) if (disk < egginfo.minimum.disk) {
                cb()
                return res.redirect(`${redirectlink}?err=TOOLITTLEDISK&num=${egginfo.minimum.disk}`);
              }
              if (egginfo.minimum.cpu) if (cpu < egginfo.minimum.cpu) {
                cb()
                return res.redirect(`${redirectlink}?err=TOOLITTLECPU&num=${egginfo.minimum.cpu}`);
              }
            }
            if (egginfo.maximum) {
              if (egginfo.maximum.ram) if (ram > egginfo.maximum.ram) {
                cb()
                return res.redirect(`${redirectlink}?err=TOOMUCHRAM&num=${egginfo.maximum.ram}`);
              }
              if (egginfo.maximum.disk) if (disk > egginfo.maximum.disk) {
                cb()
                return res.redirect(`${redirectlink}?err=TOOMUCHDISK&num=${egginfo.maximum.disk}`);
              }
              if (egginfo.maximum.cpu) if (cpu > egginfo.maximum.cpu) {
                cb()
                return res.redirect(`${redirectlink}?err=TOOMUCHCPU&num=${egginfo.maximum.cpu}`)
              }
            }

            let specs = JSON.parse(JSON.stringify(egginfo.info));
            specs["user"] = (await db.get("users-" + req.session.userinfo.id));
            if (!specs["limits"]) specs["limits"] = {
              swap: 0,
              io: 500,
              backups: 0
            };
            specs.name = name;
            specs.limits.swap = 0;
            specs.limits.memory = ram;
            specs.limits.disk = disk;
            specs.limits.cpu = cpu;
            if (!specs["deploy"]) specs.deploy = {
              locations: [],
              dedicated_ip: false,
              port_range: [],
              tags: []
            };
            specs.deploy.locations = [location];
            specs.deploy.tags = [];
            
            // Make sure user has enough coins
            const createdServer = await db.get(`createdserver-${req.session.userinfo.id}`)
            const createdStatus = createdServer ?? false
            const coins = await db.get("coins-" + req.session.userinfo.id) ?? 0;
            const cost = settings.servercreation.cost
            if (createdStatus && coins < cost) {
              cb()
              return res.redirect(`/servers/new?err=TOOLITTLECOINS`)
            }

            let serverinfo = await fetch(
              settings.pterodactyl.domain + "/api/application/servers",
              {
                method: "post",
                headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}`, "Accept": "application/json" },
                body: JSON.stringify(await specs)
              }
            );
            if (serverinfo.status !== 201) {
              console.log(await serverinfo.text());
              cb()
              return res.redirect(`${redirectlink}?err=ERRORONCREATE`);
            }
            let serverinfotext = await serverinfo.json();
            let newpterodactylinfo = req.session.pterodactyl;
            newpterodactylinfo.relationships.servers.data.push(serverinfotext);
            req.session.pterodactyl = newpterodactylinfo;
            
            // Bill user if they have created a server before
            if (createdStatus) {
              await db.set("coins-" + req.session.userinfo.id, coins - cost)
            }

            await db.set(`lastrenewal-${serverinfotext.attributes.id}`, Date.now())
            await db.set(`createdserver-${req.session.userinfo.id}`, true)

            cb()
            log('create server', `${req.session.userinfo.username}#${req.session.userinfo.discriminator} created a new server named \`${name}\` with the following specs:\n\`\`\`Memory: ${ram} MB\nCPU: ${cpu}%\nDisk: ${disk}\`\`\``)
            return res.redirect("/servers?err=CREATEDSERVER");
          } else {
            cb()
            res.redirect(`${redirectlink}?err=NOTANUMBER`);
          }
        } else {
          cb()
          res.redirect(`${redirectlink}?err=MISSINGVARIABLE`);
        }
      })
    } else {
      res.redirect(theme.settings.redirect.createserverdisabled ? theme.settings.redirect.createserverdisabled : "/");
    }
  });

  app.get("/modify", async (req, res) => {
    if (!req.session.pterodactyl) return res.redirect("/login");

    let theme = indexjs.get(req);

    let newsettings = readSettings();
    if (newsettings.api.client.allow.server.modify == true) {
      if (!req.query.id) return res.send("Missing server id.");

      const cacheaccount = await getPteroUser(req.session.userinfo.id, db)
        .catch(() => {
          return res.send("An error has occured while attempting to update your account information and server list.");
        })
      if (!cacheaccount) return
      req.session.pterodactyl = cacheaccount.attributes;

      let redirectlink = theme.settings.redirect.failedmodifyserver ? theme.settings.redirect.failedmodifyserver : "/"; // fail redirect link

      let checkexist = req.session.pterodactyl.relationships.servers.data.filter(name => name.attributes.id == req.query.id);
      if (checkexist.length !== 1) return res.send("Invalid server id.");

      let ram = req.query.ram ? parseFloat(req.query.ram) : undefined;
      let disk = req.query.disk ? parseFloat(req.query.disk) : undefined;
      let cpu = req.query.cpu ? parseFloat(req.query.cpu) : undefined;
      let name = typeof req.query.name === "string" ? req.query.name : undefined;

      if ((ram !== undefined && (!Number.isFinite(ram) || ram <= 0)) ||
          (disk !== undefined && (!Number.isFinite(disk) || disk <= 0)) ||
          (cpu !== undefined && (!Number.isFinite(cpu) || cpu <= 0))) {
        return res.redirect(`${redirectlink}?id=${req.query.id}&err=NOTANUMBER`);
      }

      if (name !== undefined) {
        if (name.length < 1) return res.redirect(`${redirectlink}?id=${req.query.id}&err=LITTLESERVERNAME`);
        if (name.length > 191) return res.redirect(`${redirectlink}?id=${req.query.id}&err=BIGSERVERNAME`);
      }

      let namechanged = name !== undefined && name !== checkexist[0].attributes.name;

      if (ram || disk || cpu || namechanged) {
        if (namechanged) {
          let detailsinfo = await fetch(
            settings.pterodactyl.domain + "/api/application/servers/" + req.query.id + "/details",
            {
              method: "PATCH",
              headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}`, "Accept": "application/json" },
              body: JSON.stringify({
                name: name,
                user: checkexist[0].attributes.user,
                description: checkexist[0].attributes.description
              })
            }
          );
          if (detailsinfo.status !== 200) return res.redirect(`${redirectlink}?id=${req.query.id}&err=ERRORONMODIFY`);
          checkexist[0].attributes.name = name;
          let sessionindex = req.session.pterodactyl.relationships.servers.data.findIndex(server => String(server.attributes.id) === String(req.query.id));
          if (sessionindex !== -1) req.session.pterodactyl.relationships.servers.data[sessionindex].attributes.name = name;
          log(`modify server`, `${req.session.userinfo.username}#${req.session.userinfo.discriminator} renamed the server with id \`${req.query.id}\` to \`${name}\``);
        }

        if (ram || disk || cpu) {
        let newsettings = readSettings();

        let packagename = await db.get("package-" + req.session.userinfo.id);
        let package = newsettings.api.client.packages.list[packagename ? packagename : newsettings.api.client.packages.default];

        let pterorelationshipsserverdata = req.session.pterodactyl.relationships.servers.data.filter(name => name.attributes.id.toString() !== req.query.id);

        let ram2 = 0;
        let disk2 = 0;
        let cpu2 = 0;
        for (let i = 0, len = pterorelationshipsserverdata.length; i < len; i++) {
          ram2 = ram2 + pterorelationshipsserverdata[i].attributes.limits.memory;
          disk2 = disk2 + pterorelationshipsserverdata[i].attributes.limits.disk;
          cpu2 = cpu2 + pterorelationshipsserverdata[i].attributes.limits.cpu;
        }
        let attemptegg = null;

        for (let [name, value] of Object.entries(newsettings.api.client.eggs)) {
          if (value.info.egg == checkexist[0].attributes.egg) {
            attemptegg = newsettings.api.client.eggs[name];
          };
        };
        let egginfo = attemptegg ? attemptegg : null;

        if (!egginfo) return res.redirect(`${redirectlink}?id=${req.query.id}&err=MISSINGEGG`);

        let extra =
          await db.get("extra-" + req.session.userinfo.id) ?
            await db.get("extra-" + req.session.userinfo.id) :
            {
              ram: 0,
              disk: 0,
              cpu: 0,
              servers: 0
            };

        if (ram2 + ram > package.ram + extra.ram) return res.redirect(`${redirectlink}?id=${req.query.id}&err=EXCEEDRAM&num=${package.ram + extra.ram - ram2}`);
        if (disk2 + disk > package.disk + extra.disk) return res.redirect(`${redirectlink}?id=${req.query.id}&err=EXCEEDDISK&num=${package.disk + extra.disk - disk2}`);
        if (cpu2 + cpu > package.cpu + extra.cpu) return res.redirect(`${redirectlink}?id=${req.query.id}&err=EXCEEDCPU&num=${package.cpu + extra.cpu - cpu2}`);
        if (egginfo.minimum.ram) if (ram < egginfo.minimum.ram) return res.redirect(`${redirectlink}?id=${req.query.id}&err=TOOLITTLERAM&num=${egginfo.minimum.ram}`);
        if (egginfo.minimum.disk) if (disk < egginfo.minimum.disk) return res.redirect(`${redirectlink}?id=${req.query.id}&err=TOOLITTLEDISK&num=${egginfo.minimum.disk}`);
        if (egginfo.minimum.cpu) if (cpu < egginfo.minimum.cpu) return res.redirect(`${redirectlink}?id=${req.query.id}&err=TOOLITTLECPU&num=${egginfo.minimum.cpu}`);
        if (egginfo.maximum) {
          if (egginfo.maximum.ram) if (ram > egginfo.maximum.ram) return res.redirect(`${redirectlink}?id=${req.query.id}&err=TOOMUCHRAM&num=${egginfo.maximum.ram}`);
          if (egginfo.maximum.disk) if (disk > egginfo.maximum.disk) return res.redirect(`${redirectlink}?id=${req.query.id}&err=TOOMUCHDISK&num=${egginfo.maximum.disk}`);
          if (egginfo.maximum.cpu) if (cpu > egginfo.maximum.cpu) return res.redirect(`${redirectlink}?id=${req.query.id}&err=TOOMUCHCPU&num=${egginfo.maximum.cpu}`);
        };

        let limits = {
          memory: ram ? ram : checkexist[0].attributes.limits.memory,
          disk: disk ? disk : checkexist[0].attributes.limits.disk,
          cpu: cpu ? cpu : checkexist[0].attributes.limits.cpu,
          swap: egginfo ? checkexist[0].attributes.limits.swap : 0,
          io: egginfo ? checkexist[0].attributes.limits.io : 500
        };

        let serverinfo = await fetch(
          settings.pterodactyl.domain + "/api/application/servers/" + req.query.id + "/build",
          {
            method: "PATCH",
            headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}`, "Accept": "application/json" },
            body: JSON.stringify({
              limits: limits,
              feature_limits: checkexist[0].attributes.feature_limits,
              allocation: checkexist[0].attributes.allocation
            })
          }
        );
        if (serverinfo.status !== 200) return res.redirect(`${redirectlink}?id=${req.query.id}&err=ERRORONMODIFY`);
        let text = JSON.parse(await serverinfo.text());
        log(`modify server`, `${req.session.userinfo.username}#${req.session.userinfo.discriminator} modified the server called \`${text.attributes.name}\` to have the following specs:\n\`\`\`Memory: ${ram} MB\nCPU: ${cpu}%\nDisk: ${disk}\`\`\``)
        if (name !== undefined) text.attributes.name = name;
        pterorelationshipsserverdata.push(text);
        req.session.pterodactyl.relationships.servers.data = pterorelationshipsserverdata;
        }

        adminjs.suspend(req.session.userinfo.id);
        res.redirect("/servers?err=MODIFYSERVER");
      } else {
        res.redirect(`${redirectlink}?id=${req.query.id}&err=MISSINGVARIABLE`);
      }
    } else {
      res.redirect(theme.settings.redirect.modifyserverdisabled ? theme.settings.redirect.modifyserverdisabled : "/");
    }
  });

  app.get("/delete", async (req, res) => {
    if (!req.session.pterodactyl) return res.redirect("/login");

    if (!req.query.id) return res.send("Missing id.");

    let theme = indexjs.get(req);

    let newsettings = readSettings();
    if (newsettings.api.client.allow.server.delete == true) {
      const cacheaccount = await getPteroUser(req.session.userinfo.id, db).catch(() => null);
      if (!cacheaccount) return res.send("An error has occured while attempting to update your account information and server list.");
      req.session.pterodactyl = cacheaccount.attributes;
      if (req.session.pterodactyl.relationships.servers.data.filter(server => server.attributes.id == req.query.id).length == 0) return res.send("Could not find server with that ID.");
      const server = req.session.pterodactyl.relationships.servers.data.find(server => server.attributes.id == req.query.id);
      if (server.attributes.suspended) {
          return res.send("You have tried to delete a suspended server on the panel, which is not possible. This is due to the prevention of users trying to abuse suspended servers. Contact support if you think this is an error.");
      }
      let deletionresults = await fetch(
        settings.pterodactyl.domain + "/api/application/servers/" + req.query.id,
        {
          method: "delete",
          headers: {
            'Content-Type': 'application/json',
            "Authorization": `Bearer ${settings.pterodactyl.key}`
          }
        }
      );
      if (deletionresults.ok !== true) return res.send("An error has occur while attempting to delete the server.");
      let pterodactylinfo = req.session.pterodactyl;
      pterodactylinfo.relationships.servers.data = pterodactylinfo.relationships.servers.data.filter(server => server.attributes.id.toString() !== req.query.id);
      req.session.pterodactyl = pterodactylinfo;

      await db.delete(`lastrenewal-${req.query.id}`)

      adminjs.suspend(req.session.userinfo.id);

      return res.redirect('/servers?err=DELETEDSERVER');
    } else {
      res.redirect(theme.settings.redirect.deleteserverdisabled ? theme.settings.redirect.deleteserverdisabled : "/");
    }
  });

  app.get(`/api/createdServer`, async (req, res) => {
    if (!req.session.pterodactyl) return res.json({ error: true, message: `You must be logged in.` });

    const createdServer = await db.get(`createdserver-${req.session.userinfo.id}`)
    return res.json({ created: createdServer ?? false, cost: settings.servercreation.cost })
  })

  app.get("/api/servers/status", async (req, res) => {
    if (!req.session.pterodactyl || !req.session.userinfo || !req.session.pterodactyl.relationships || !req.session.pterodactyl.relationships.servers) {
      return res.status(401).json({ status: "unknown" });
    }

    const id = req.query.id;
    if (typeof id !== "string" || !id) return res.status(400).json({ status: "unknown" });

    const ownsServer = req.session.pterodactyl.relationships.servers.data.some(s => s && s.attributes && s.attributes.identifier === id);
    if (!ownsServer) return res.status(403).json({ status: "unknown" });

    try {
      const response = await fetch(`${settings.pterodactyl.domain}/api/client/servers/${encodeURIComponent(id)}/resources`, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json",
          "Authorization": `Bearer ${settings.pterodactyl.account_key}`
        }
      });

      if (!response.ok) return res.json({ status: "unknown" });

      const data = JSON.parse(await response.text());
      const state = data && data.attributes && data.attributes.current_state ? String(data.attributes.current_state).toLowerCase() : "unknown";
      let status = "Offline";
      if (state === "running") status = "Online";
      else if (state === "starting") status = "Starting";
      else if (state === "offline" || state === "stopping") status = "Offline";

      return res.json({ status });
    } catch (e) {
      return res.json({ status: "unknown" });
    }
  });
};