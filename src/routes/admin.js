const { readSettings } = require("../lib/settings");
const settings = require("../../settings.json");

if (settings.pterodactyl) if (settings.pterodactyl.domain) {
    if (settings.pterodactyl.domain.slice(-1) == "/") settings.pterodactyl.domain = settings.pterodactyl.domain.slice(0, -1);
};

const fetch = require("../lib/fetch");
const crypto = require("crypto");
const fs = require("fs");
const indexjs = require("../../index.js");
const adminjs = require("./admin.js");
const ejs = require("ejs");
const path = require('path');
const chalk = require('chalk');
const updater = require("../lib/updater");

module.exports.load = async function(app, db) {
    async function requireRootAdmin(req, res) {
        if (!req.session.pterodactyl || !req.session.userinfo) {
            res.status(401).json({ status: "error", message: "Your session has expired. Reload the page and sign in again." });
            return null;
        }

        let cacheaccount;
        try {
            cacheaccount = await fetch(
                settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
                {
                    method: "get",
                    headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
                }
            );
        } catch (err) {
            res.status(502).json({ status: "error", message: "The panel could not be reached." });
            return null;
        }

        if (cacheaccount.status === 404) {
            res.status(401).json({ status: "error", message: "Your panel account could not be found." });
            return null;
        }

        let cacheaccountinfo;
        try {
            cacheaccountinfo = JSON.parse(await cacheaccount.text());
        } catch (err) {
            res.status(502).json({ status: "error", message: "The panel returned an invalid response." });
            return null;
        }

        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (!cacheaccountinfo.attributes || cacheaccountinfo.attributes.root_admin !== true) {
            res.status(403).json({ status: "error", message: "You do not have permission to perform this action." });
            return null;
        }

        return cacheaccountinfo;
    }

    function isSessionAdmin(req) {
        return !!(req.session && req.session.userinfo && req.session.pterodactyl && req.session.pterodactyl.root_admin === true);
    }

    app.get("/admin/updater/check", async (req, res) => {
        if (!isSessionAdmin(req)) return res.status(403).json({ status: "error", message: "You do not have permission to perform this action." });

        try {
            const currentVersion = updater.getCurrentVersion();
            const release = await updater.fetchLatestRelease();
            const comparison = updater.compareVersions(currentVersion, release.version);

            res.json({
                status: "success",
                currentVersion: currentVersion,
                latestVersion: release.version,
                tag: release.tag,
                updateAvailable: comparison < 0,
                experimental: comparison > 0,
                upToDate: comparison === 0,
                publishedAt: release.publishedAt,
                htmlUrl: release.htmlUrl
            });
        } catch (error) {
            console.log("[UPDATE] Could not check for updates: " + (error && error.message ? error.message : error));
            res.status(502).json({ status: "error", message: "Could not check for updates right now." });
        }
    });

    app.get("/admin/updater/status", async (req, res) => {
        if (!isSessionAdmin(req)) return res.status(403).json({ status: "error", message: "You do not have permission to perform this action." });
        res.json({ status: "success", update: updater.getUpdateStatus() });
    });

    app.post("/admin/updater/install", async (req, res) => {
        if (!isSameOriginRequest(req)) return res.status(403).json({ status: "error", message: "Invalid request origin." });
        if (!await requireRootAdmin(req, res)) return;

        try {
            const update = updater.startUpdate();
            res.status(202).json({ status: "success", message: "Update started.", update: update });
        } catch (error) {
            const message = error && error.message ? error.message : "Could not start the update.";
            const status = error && error.code === "UPDATE_RUNNING" ? 409 : 500;
            res.status(status).json({ status: "error", message: message });
        }
    });

    app.get("/setcoins", async (req, res) => {
        let theme = indexjs.get(req);

        if (!req.session.pterodactyl) return four0four(req, res, theme);

        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
            method: "get",
            headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());

        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);

        let failredirect = theme.settings.redirect.failedsetcoins || "/";

        let rawId = req.query.id;
        let coins = req.query.coins;

        if (!rawId) return res.redirect(failredirect + "?err=MISSINGID");
        let resolved = await resolveUser(db, rawId);
        if (!resolved) return res.redirect(`${failredirect}?err=INVALIDID`);
        let id = resolved.id;
        
        if (!coins) return res.redirect(failredirect + "?err=MISSINGCOINS");

        coins = parseFloat(coins);

        if (isNaN(coins)) return res.redirect(failredirect + "?err=INVALIDCOINNUMBER");

        if (coins < 0 || coins > 999999999999999) return res.redirect(`${failredirect}?err=COINSIZE`);

        if (coins == 0) {
            await db.delete("coins-" + id)
        } else {
            await db.set("coins-" + id, coins);
        }

        let successredirect = theme.settings.redirect.setcoins || "/";
        res.redirect(successredirect + "?err=none");

        let newsettings = readSettings();

        if(newsettings.api.client.webhook.auditlogs.enabled && !newsettings.api.client.webhook.auditlogs.disabled.includes("ADMIN")) {
            let username = cacheaccountinfo.attributes.username;
            let tag = `${cacheaccountinfo.attributes.first_name}${cacheaccountinfo.attributes.last_name}`
            let params = JSON.stringify({
                embeds: [
                    {
                        title: "Coins Set",
                        description: `**__User:__** ${userReference(id)}\n**__Admin:__** ${tag} (<@${req.session.userinfo.id}>)\n\n**Coins:** ${coins}`,
                        color: hexToDecimal("#ffff00")
                    }
                ]
            })
            fetch(`${newsettings.api.client.webhook.webhook_url}`, {
                method: "POST",
                headers: {
                    'Content-type': 'application/json',
                },
                body: params
            }).catch(e => console.warn(chalk.red("[WEBSITE] There was an error sending to the webhook: " + e)));
        }
    });

    app.get("/addcoins", async (req, res) => {
        let theme = indexjs.get(req);

        if (!req.session.pterodactyl) return four0four(req, res, theme);

        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
            method: "get",
            headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());

        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);

        let failredirect = theme.settings.redirect.failedsetcoins || "/";

        let rawId = req.query.id;
        let coins = req.query.coins;

        if (!rawId) return res.redirect(failredirect + "?err=MISSINGID");
        let resolved = await resolveUser(db, rawId);
        if (!resolved) return res.redirect(`${failredirect}?err=INVALIDID`);
        let id = resolved.id;
        
        if (!coins) return res.redirect(failredirect + "?err=MISSINGCOINS");

        let currentcoins = await db.get("coins-" + id) || 0;

        coins = currentcoins + parseFloat(coins);

        if (isNaN(coins)) return res.redirect(failredirect + "?err=INVALIDCOINNUMBER");

        if (coins < 0 || coins > 999999999999999) return res.redirect(`${failredirect}?err=COINSIZE`);

        if (coins == 0) {
            await db.delete("coins-" + id)
        } else {
            await db.set("coins-" + id, coins);
        }

        let successredirect = theme.settings.redirect.setcoins || "/";
        res.redirect(successredirect + "?err=none");
    });

    app.get("/removecoins", async (req, res) => {
        let theme = indexjs.get(req);
    
        if (!req.session.pterodactyl) return four0four(req, res, theme);
    
        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
                method: "get",
                headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());
    
        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);
    
        let failredirect = theme.settings.redirect.failedsetcoins || "/";
    
        let rawId = req.query.id;
        let coins = req.query.coins;

        if (!rawId) return res.redirect(failredirect + "?err=MISSINGID");
        let resolved = await resolveUser(db, rawId);
        if (!resolved) return res.redirect(`${failredirect}?err=INVALIDID`);
        let id = resolved.id;
        
        if (!coins) return res.redirect(failredirect + "?err=MISSINGCOINS");
    
        let currentcoins = await db.get("coins-" + id) || 0;
    
        coins = currentcoins - parseFloat(coins); // Subtract coins instead of adding
    
        if (isNaN(coins)) return res.redirect(failredirect + "?err=INVALIDCOINNUMBER");
    
        if (coins < 0 || coins > 999999999999999) return res.redirect(`${failredirect}?err=COINSIZE`);
    
        if (coins <= 0) {
            await db.delete("coins-" + id); // Remove coins if balance is 0 or less
        } else {
            await db.set("coins-" + id, coins);
        }
    
        let successredirect = theme.settings.redirect.setcoins || "/";
        res.redirect(successredirect + "?err=none");
    });    

    app.get("/setresources", async (req, res) => {
        let theme = indexjs.get(req);
    
        if (!req.session.pterodactyl) return four0four(req, res, theme);
        
        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
              method: "get",
              headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());
    
        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);
    
        let failredirect = theme.settings.redirect.failedsetresources || "/";
    
        if (!req.query.id) return res.redirect(`${failredirect}?err=MISSINGID`);
    
        let resolved = await resolveUser(db, req.query.id);
        if (!resolved) return res.redirect(`${failredirect}?err=INVALIDID`);
        let id = resolved.id;
    
        let successredirect = theme.settings.redirect.setresources || "/";
    
        if (req.query.ram || req.query.disk || req.query.cpu || req.query.servers) {
            let ramstring = req.query.ram;
            let diskstring = req.query.disk;
            let cpustring = req.query.cpu;
            let serversstring = req.query.servers;

            let currentextra = await db.get("extra-" + id);
            let extra;

            if (currentextra && typeof currentextra == "object") {
                extra = currentextra;
            } else {
                extra = {
                    ram: 0,
                    disk: 0,
                    cpu: 0,
                    servers: 0
                }
            }

            if (ramstring) {
                let ram = parseFloat(ramstring);
                if (ram < 0 || ram > 999999999999999) {
                    return res.redirect(`${failredirect}?err=RAMSIZE`);
                }
                extra.ram = ram;
            }
            
            if (diskstring) {
                let disk = parseFloat(diskstring);
                if (disk < 0 || disk > 999999999999999) {
                    return res.redirect(`${failredirect}?err=DISKSIZE`);
                }
                extra.disk = disk;
            }
            
            if (cpustring) {
                let cpu = parseFloat(cpustring);
                if (cpu < 0 || cpu > 999999999999999) {
                    return res.redirect(`${failredirect}?err=CPUSIZE`);
                }
                extra.cpu = cpu;
            }

            if (serversstring) {
                let servers = parseFloat(serversstring);
                if (servers < 0 || servers > 999999999999999) {
                    return res.redirect(`${failredirect}?err=SERVERSIZE`);
                }
                extra.servers = servers;
            }
            
            if (extra.ram == 0 && extra.disk == 0 && extra.cpu == 0 && extra.servers == 0) {
                await db.delete("extra-" + id);
            } else {
                await db.set("extra-" + id, extra);
            }

            adminjs.suspend(id);

            // Just copy this and put it in the other endpoints
            let username = cacheaccountinfo.attributes.username;
            let tag = `${cacheaccountinfo.attributes.first_name}${cacheaccountinfo.attributes.last_name}`

            let newsettings = readSettings();

            if(newsettings.api.client.webhook.auditlogs.enabled && !newsettings.api.client.webhook.auditlogs.disabled.includes("ADMIN")) {
                let params = JSON.stringify({
                    embeds: [
                        {
                            title: "Resources Added",
                            description: `**__User:__** ${userReference(id)}\n**__Admin:__** ${tag} (<@${req.session.userinfo.id}>)\n\n**Quantity:**\n- ${ramstring}MB RAM\n- ${diskstring}MB Disk\n- ${serversstring} Servers\n- ${cpustring}% CPU`,
                            color: hexToDecimal("#ffff00")
                        }
                    ]
                })
                fetch(`${newsettings.api.client.webhook.webhook_url}`, {
                    method: "POST",
                    headers: {
                        'Content-type': 'application/json',
                    },
                    body: params
                }).catch(e => console.warn(chalk.red("[WEBHOOK] There was an error sending a message to the webhook:\n" + e)))
            }
            return res.redirect(successredirect + "?err=none");
        } else {
            res.redirect(`${failredirect}?err=MISSINGVARIABLES`);
        }
    });

app.get("/addresources", async (req, res) => {
        let theme = indexjs.get(req);
    
        if (!req.session.pterodactyl) return four0four(req, res, theme);
        
        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
              method: "get",
              headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());
    
        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);
    
        let failredirect = theme.settings.redirect.failedsetresources ? theme.settings.redirect.failedsetresources : "/";
    
        if (!req.query.id) return res.redirect(`${failredirect}?err=MISSINGID`);
    
        let resolved = await resolveUser(db, req.query.id);
        if (!resolved) return res.redirect(`${failredirect}?err=INVALIDID`);
        let id = resolved.id;
    
        let successredirect = theme.settings.redirect.setresources ? theme.settings.redirect.setresources : "/";
    
        if (req.query.ram || req.query.disk || req.query.cpu || req.query.servers) {
            let ramstring = req.query.ram;
            let diskstring = req.query.disk;
            let cpustring = req.query.cpu;
            let serversstring = req.query.servers;

            let currentextra = await db.get("extra-" + id);
            let extra;

            if (currentextra && typeof currentextra == "object") {
                extra = currentextra;
            } else {
                extra = {
                    ram: 0,
                    disk: 0,
                    cpu: 0,
                    servers: 0
                }
            }

            if (ramstring) {
                let ram = parseFloat(ramstring);
                if (ram < 0 || ram > 999999999999999) {
                    return res.redirect(`${failredirect}?err=RAMSIZE`);
                }
                extra.ram = extra.ram + ram;
            }
            
            if (diskstring) {
                let disk = parseFloat(diskstring);
                if (disk < 0 || disk > 999999999999999) {
                    return res.redirect(`${failredirect}?err=DISKSIZE`);
                }
                extra.disk = extra.disk + disk;
            }
            
            if (cpustring) {
                let cpu = parseFloat(cpustring);
                if (cpu < 0 || cpu > 999999999999999) {
                    return res.redirect(`${failredirect}?err=CPUSIZE`);
                }
                extra.cpu = extra.cpu + cpu;
            }

            if (serversstring) {
                let servers = parseFloat(serversstring);
                if (servers < 0 || servers > 999999999999999) {
                    return res.redirect(`${failredirect}?err=SERVERSIZE`);
                }
                extra.servers = extra.servers + servers;
            }
            
            if (extra.ram == 0 && extra.disk == 0 && extra.cpu == 0 && extra.servers == 0) {
                await db.delete("extra-" + id);
            } else {
                await db.set("extra-" + id, extra);
            }

            adminjs.suspend(id);
            return res.redirect(successredirect + "?err=none");
        } else {
            res.redirect(`${failredirect}?err=MISSINGVARIABLES`);
        }
    });

    app.get("/removeresources", async (req, res) => {
        let theme = indexjs.get(req);
    
        if (!req.session.pterodactyl) return four0four(req, res, theme);
        
        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
                method: "get",
                headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());
    
        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);
    
        let failredirect = theme.settings.redirect.failedsetresources ? theme.settings.redirect.failedsetresources : "/";
    
        if (!req.query.id) return res.redirect(`${failredirect}?err=MISSINGID`);
        
        let resolved = await resolveUser(db, req.query.id);
        if (!resolved) return res.redirect(`${failredirect}?err=INVALIDID`);
        let id = resolved.id;
    
        let successredirect = theme.settings.redirect.setresources ? theme.settings.redirect.setresources : "/";
    
        if (req.query.remove) {
            let currentextra = await db.get("extra-" + id);
            if (currentextra && typeof currentextra === "object") {
                let extra = {
                    ram: 0,
                    disk: 0,
                    cpu: 0,
                    servers: 0
                };
    
                await db.set("extra-" + id, extra);
                adminjs.suspend(id);
                return res.redirect(successredirect + "?err=none");
            } else {
                return res.redirect(`${failredirect}?err=NORESOURCES`);
            }
        }
    
        if (req.query.ram || req.query.disk || req.query.cpu || req.query.servers) {
            let ramstring = req.query.ram;
            let diskstring = req.query.disk;
            let cpustring = req.query.cpu;
            let serversstring = req.query.servers;
    
            let currentextra = await db.get("extra-" + id);
            let extra;
    
            if (currentextra && typeof currentextra == "object") {
                extra = currentextra;
            } else {
                extra = {
                    ram: 0,
                    disk: 0,
                    cpu: 0,
                    servers: 0
                };
            }
    
            if (ramstring) {
                let ram = parseFloat(ramstring);
                if (ram < 0 || ram > 999999999999999) {
                    return res.redirect(`${failredirect}?err=RAMSIZE`);
                }
                extra.ram = extra.ram - ram;
            }
    
            if (diskstring) {
                let disk = parseFloat(diskstring);
                if (disk < 0 || disk > 999999999999999) {
                    return res.redirect(`${failredirect}?err=DISKSIZE`);
                }
                extra.disk = extra.disk - disk;
            }
    
            if (cpustring) {
                let cpu = parseFloat(cpustring);
                if (cpu < 0 || cpu > 999999999999999) {
                    return res.redirect(`${failredirect}?err=CPUSIZE`);
                }
                extra.cpu = extra.cpu - cpu;
            }
    
            if (serversstring) {
                let servers = parseFloat(serversstring);
                if (servers < 0 || servers > 999999999999999) {
                    return res.redirect(`${failredirect}?err=SERVERSIZE`);
                }
                extra.servers = extra.servers - servers;
            }
    
            if (extra.ram == 0 && extra.disk == 0 && extra.cpu == 0 && extra.servers == 0) {
                await db.delete("extra-" + id);
            } else {
                await db.set("extra-" + id, extra);
            }
    
            adminjs.suspend(id);
            return res.redirect(successredirect + "?err=none");
        } else {
            res.redirect(`${failredirect}?err=MISSINGVARIABLES`);
        }
    });
 
    app.get("/setplan", async (req, res) => {
        let theme = indexjs.get(req);

        if (!req.session.pterodactyl) return four0four(req, res, theme);
        
        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
            method: "get",
            headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());

        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);

        let failredirect = theme.settings.redirect.failedsetplan || "/";

        if (!req.query.id) return res.redirect(`${failredirect}?err=MISSINGID`);

        let resolved = await resolveUser(db, req.query.id);
        if (!resolved) return res.redirect(`${failredirect}?err=INVALIDID`);
        let id = resolved.id;

        let successredirect = theme.settings.redirect.setplan || "/";

        if (!req.query.package) {
            await db.delete("package-" + id);
            adminjs.suspend(id);
            let newsettings = readSettings();

            if(newsettings.api.client.webhook.auditlogs.enabled === true && !newsettings.api.client.webhook.auditlogs.disabled.includes("ADMIN")) {
                let username = cacheaccountinfo.attributes.username;
                let tag = `${cacheaccountinfo.attributes.first_name}${cacheaccountinfo.attributes.last_name}`
                let params = JSON.stringify({
                    embeds: [
                        {
                            title: "Package Changed",
                            description: `**__User:__** ${userReference(id)}\n**__Admin:__** ${tag} (<@${req.session.userinfo.id}>)\n\n**Package:** ${req.query.package}`,
                            color: hexToDecimal("#ffff00")
                        }
                    ]
                })
                fetch(`${newsettings.api.client.webhook.webhook_url}`, {
                    method: "POST",
                    headers: {
                        'Content-type': 'application/json',
                    },
                    body: params
                }).catch(e => console.warn(chalk.red("[WEBHOOK] There was an error sending a message to the webhook:\n" + e)));
            }

            return res.redirect(successredirect + "?err=none");
        } else {
            let newsettings = readSettings();
            if (!newsettings.api.client.packages.list[req.query.package]) return res.redirect(`${failredirect}?err=INVALIDPACKAGE`);
            await db.set("package-" + id, req.query.package);
            adminjs.suspend(id);
            
            if(newsettings.api.client.webhook.auditlogs.enabled === true && !newsettings.api.client.webhook.auditlogs.disabled.includes("ADMIN")) {
                let username = cacheaccountinfo.attributes.username;
                let tag = `${cacheaccountinfo.attributes.first_name}${cacheaccountinfo.attributes.last_name}`
                let params = JSON.stringify({
                    embeds: [
                        {
                            title: "Package Changed",
                            description: `**__User:__** ${userReference(id)}\n**__Admin:__** ${tag} (<@${req.session.userinfo.id}>)\n\n**Package:** ${req.query.package}`,
                            color: hexToDecimal("#ffff00")
                        }
                    ]
                })
                fetch(`${newsettings.api.client.webhook.webhook_url}`, {
                    method: "POST",
                    headers: {
                        'Content-type': 'application/json',
                    },
                    body: params
                }).catch(e => console.warn(chalk.red("[WEBHOOK] There was an error sending a message to the webhook:\n" + e)));
            }
            return res.redirect(successredirect + "?err=none");
        }
    });
    
    app.get("/getip", async (req, res) => {
        let theme = indexjs.get(req);

        if (!req.session.pterodactyl) return four0four(req, res, theme);

        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
            method: "get",
            headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());

        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);

        let failredirect = theme.settings.redirect.failedgetip || "/";
        let successredirect = theme.settings.redirect.getip || "/";
        if (!req.query.id) return res.redirect(`${failredirect}?err=MISSINGID`);

        let resolved = await resolveUser(db, req.query.id);
        if (!resolved) return res.redirect(`${failredirect}?err=INVALIDID`);
        let id = resolved.id;

        if (!(await db.get("ip-" + id))) return res.redirect(`${failredirect}?err=NOIP`);
        let ip = await db.get("ip-" + id);
        return res.redirect(successredirect + "?err=NONE&ip=" + ip)
    });

    app.get("/create_coupon", async (req, res) => {
        let theme = indexjs.get(req);

        if (!req.session.pterodactyl) return four0four(req, res, theme);
        
        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
            method: "get",
            headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());

        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);

        let code = typeof req.query.code === "string" && req.query.code ? req.query.code.slice(0, 200) : crypto.randomBytes(12).toString("hex");

        if (!code.match(/^[a-z0-9]+$/i)) return res.redirect(theme.settings.redirect.couponcreationfailed + "?err=CREATECOUPONINVALIDCHARACTERS");

        if (await db.get("coupon-" + code)) return res.redirect(theme.settings.redirect.couponcreationfailed + "?err=CREATECOUPONALREADYEXISTS");

        let coins = req.query.coins || 0;
        let ram = req.query.ram || 0;
        let disk = req.query.disk || 0;
        let cpu = req.query.cpu || 0;
        let servers = req.query.servers || 0;

        coins = parseFloat(coins);
        ram = parseFloat(ram);
        disk = parseFloat(disk);
        cpu = parseFloat(cpu);
        servers = parseFloat(servers);

        const max = 999999999999999;
        if (!Number.isFinite(coins) || coins < 0 || coins > max) return res.redirect(theme.settings.redirect.couponcreationfailed + "?err=CREATECOUPONLESSTHANONE");
        if (!Number.isFinite(ram) || ram < 0 || ram > max) return res.redirect(theme.settings.redirect.couponcreationfailed + "?err=CREATECOUPONLESSTHANONE");
        if (!Number.isFinite(disk) || disk < 0 || disk > max) return res.redirect(theme.settings.redirect.couponcreationfailed + "?err=CREATECOUPONLESSTHANONE");
        if (!Number.isFinite(cpu) || cpu < 0 || cpu > max) return res.redirect(theme.settings.redirect.couponcreationfailed + "?err=CREATECOUPONLESSTHANONE");
        if (!Number.isFinite(servers) || servers < 0 || servers > max) return res.redirect(theme.settings.redirect.couponcreationfailed + "?err=CREATECOUPONLESSTHANONE");

        if (!coins && !ram && !disk && !cpu && !servers) return res.redirect(theme.settings.redirect.couponcreationfailed + "?err=CREATECOUPONEMPTY");

        let maxUses = parseCouponInteger(req.query.maxUses, 1);
        if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000000) return res.redirect(theme.settings.redirect.couponcreationfailed + "?err=CREATECOUPONINVALIDMAXUSES");

        let expiresAt = parseCouponExpiration(req.query.expiresAt);
        if (expiresAt.error) return res.redirect(theme.settings.redirect.couponcreationfailed + "?err=CREATECOUPONINVALIDEXPIRATION");

        let now = Date.now();

        await db.set("coupon-" + code, {
            coins: coins,
            ram: ram,
            disk: disk,
            cpu: cpu,
            servers: servers,
            maxUses: maxUses,
            uses: 0,
            expiresAt: expiresAt.value,
            active: true,
            createdAt: now,
            updatedAt: now
        });

        res.redirect(theme.settings.redirect.couponcreationsuccess + "?code=" + code)

        let newsettings = readSettings();

        if(newsettings.api.client.webhook.auditlogs.enabled && !newsettings.api.client.webhook.auditlogs.disabled.includes("ADMIN")) {
            let username = cacheaccountinfo.attributes.username;
            let tag = `${cacheaccountinfo.attributes.first_name}${cacheaccountinfo.attributes.last_name}`
            let params = JSON.stringify({
                embeds: [
                    {
                        title: "Created Coupon",
                        description: `**__Admin:__** ${tag} (<@${req.session.userinfo.id}>)\n__**Code:**__ ${code}\n\n**Coins:** ${coins} coin${coins == 1 ? "": "s"}\n**RAM:** ${ram}MB\n**Disk:** ${disk}MB\n**CPU:** ${cpu}%\n**Servers:** ${servers} server${servers == 1 ? "": "s"}\n**Max uses:** ${maxUses}\n**Expires:** ${expiresAt.value ? new Date(expiresAt.value).toISOString() : "Never"}`,
                        color: hexToDecimal("#ffff00")
                    }
                ]
            })
            fetch(`${newsettings.api.client.webhook.webhook_url}`, {
                method: "POST",
                headers: {
                    'Content-type': 'application/json',
                },
                body: params
            }).catch(e => console.warn(chalk.red("[WEBSITE] There was an error sending to the webhook: " + e)));
        }
    });

    app.get("/revoke_coupon", async (req, res) => {
        let theme = indexjs.get(req);

        if (!req.session.pterodactyl) return four0four(req, res, theme);
        
        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
            method: "get",
            headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());

        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);

        let code = typeof req.query.code === "string" ? req.query.code.trim() : "";

        if (!code.match(/^[a-z0-9]+$/i)) return res.redirect(theme.settings.redirect.couponrevokefailed + "?err=REVOKECOUPONCANNOTFINDCODE");

        let couponinfo = await db.get("coupon-" + code);

        if (!couponinfo) return res.redirect(theme.settings.redirect.couponrevokefailed + "?err=REVOKECOUPONCANNOTFINDCODE");

        couponinfo.active = false;
        couponinfo.updatedAt = Date.now();

        await db.set("coupon-" + code, couponinfo);

        res.redirect(theme.settings.redirect.couponrevokesuccess + "?revokedcode=true");
        
        let newsettings = readSettings();

        if(newsettings.api.client.webhook.auditlogs.enabled && !newsettings.api.client.webhook.auditlogs.disabled.includes("ADMIN")) {
            let username = cacheaccountinfo.attributes.username;
            let tag = `${cacheaccountinfo.attributes.first_name}${cacheaccountinfo.attributes.last_name}`
            let params = JSON.stringify({
                embeds: [
                    {
                        title: "Revoked Coupon",
                        description: `**__Admin:__** ${tag} (<@${req.session.userinfo.id}>)\n__**Code:**__ ${code}`,
                        color: hexToDecimal("#ffff00")
                    }
                ]
            })
            fetch(`${newsettings.api.client.webhook.webhook_url}`, {
                method: "POST",
                headers: {
                    'Content-type': 'application/json',
                },
                body: params
            }).catch(e => console.warn(chalk.red("[WEBSITE] There was an error sending to the webhook: " + e)));
        }
    });

    app.get("/admin/coupons/details", async (req, res) => {
        if (!await requireRootAdmin(req, res)) return;

        let code = req.query.code === undefined || req.query.code === null ? "" : String(req.query.code).trim();

        if (!/^[A-Za-z0-9]{1,200}$/.test(code)) {
            return res.status(400).json({ status: "error", message: "Enter a valid coupon code." });
        }

        let couponinfo = await db.get("coupon-" + code);

        if (!couponinfo) {
            return res.status(404).json({ status: "error", message: "Coupon not found." });
        }

        res.json({ status: "success", coupon: normalizeCoupon(code, couponinfo) });
    });

    app.post("/admin/coupons/update", async (req, res) => {
        if (!isSameOriginRequest(req)) return res.status(403).json({ status: "error", message: "Invalid request origin." });
        if (!await requireRootAdmin(req, res)) return;

        let body = req.body || {};
        let code = body.code === undefined || body.code === null ? "" : String(body.code).trim();

        if (!/^[A-Za-z0-9]{1,200}$/.test(code)) {
            return res.status(400).json({ status: "error", message: "Enter a valid coupon code." });
        }

        let couponinfo = await db.get("coupon-" + code);

        if (!couponinfo) {
            return res.status(404).json({ status: "error", message: "Coupon not found." });
        }

        const max = 999999999999999;
        let amounts = {
            coins: parseFloat(body.coins || 0),
            ram: parseFloat(body.ram || 0),
            disk: parseFloat(body.disk || 0),
            cpu: parseFloat(body.cpu || 0),
            servers: parseFloat(body.servers || 0)
        };

        let amountKeys = Object.keys(amounts);
        for (let i = 0; i < amountKeys.length; i++) {
            let value = amounts[amountKeys[i]];
            if (!Number.isFinite(value) || value < 0 || value > max) {
                return res.status(400).json({ status: "error", message: "Resources must be valid positive numbers." });
            }
        }

        if (!amounts.coins && !amounts.ram && !amounts.disk && !amounts.cpu && !amounts.servers) {
            return res.status(400).json({ status: "error", message: "A coupon must give at least one reward." });
        }

        let maxUses = parseCouponInteger(body.maxUses, 1);
        if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000000) {
            return res.status(400).json({ status: "error", message: "Max uses must be a whole number between 1 and 1,000,000." });
        }

        let uses = parseCouponInteger(body.uses, 0);
        if (!Number.isInteger(uses) || uses < 0 || uses > maxUses) {
            return res.status(400).json({ status: "error", message: "Uses so far must be between 0 and the max uses." });
        }

        let expiresAt = parseCouponExpiration(body.expiresAt);
        if (expiresAt.error) {
            return res.status(400).json({ status: "error", message: expiresAt.error });
        }

        let active = body.active === undefined
            ? couponinfo.active !== false
            : body.active === true || body.active === "true" || body.active === 1 || body.active === "1";

        let normalized = normalizeCoupon(code, couponinfo);
        let updated = {
            coins: amounts.coins,
            ram: amounts.ram,
            disk: amounts.disk,
            cpu: amounts.cpu,
            servers: amounts.servers,
            maxUses: maxUses,
            uses: uses,
            expiresAt: expiresAt.value,
            active: active,
            createdAt: normalized.createdAt || Date.now(),
            updatedAt: Date.now()
        };

        await db.set("coupon-" + code, updated);

        res.json({ status: "success", message: "Coupon updated.", coupon: normalizeCoupon(code, updated) });
    });

    app.get("/remove_account", async (req, res) => {
        let theme = indexjs.get(req);

        if (!req.session.pterodactyl) return four0four(req, res, theme);
        
        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
                method: "get",
                headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());

        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);

        // This doesn't delete the account and doesn't touch the renewal system.

        if (!req.query.id) return res.redirect(theme.settings.redirect.removeaccountfailed + "?err=REMOVEACCOUNTMISSINGID");

        let resolved = await resolveUser(db, req.query.id);
        if (!resolved) return res.redirect(theme.settings.redirect.removeaccountfailed + "?err=INVALIDID");
        let discordid = resolved.id;
        let pteroid = resolved.pterodactylId;

        // Remove IP.

        let selected_ip = await db.get("ip-" + discordid);

        if (selected_ip) {
        let allips = await db.get("ips") || [];
        allips = allips.filter(ip => ip !== selected_ip);

        if (allips.length == 0) {
            await db.delete("ips");
        } else {
            await db.set("ips", allips);
        }

        await db.delete("ip-" + discordid);
        }

        // Remove user.

        let userids = await db.get("users") || [];
        userids = userids.filter(user => user !== pteroid);

        if (userids.length == 0) {
        await db.delete("users");
        } else {
        await db.set("users", userids);
        }

        await db.delete("users-" + discordid);

        // Remove coins/resources.

        await db.delete("coins-" + discordid);
        await db.delete("extra-" + discordid);
        await db.delete("package-" + discordid);

        res.redirect(theme.settings.redirect.removeaccountsuccess + "?success=REMOVEACCOUNT");

        let newsettings = readSettings();

        if(newsettings.api.client.webhook.auditlogs.enabled && !newsettings.api.client.webhook.auditlogs.disabled.includes("ADMIN")) {
            let username = cacheaccountinfo.attributes.username;
            let tag = `${cacheaccountinfo.attributes.first_name}${cacheaccountinfo.attributes.last_name}`
            let params = JSON.stringify({
                embeds: [
                    {
                        title: "Removed Account",
                        description: `**__User__:** ${userReference(discordid)}\n**__Admin:__** ${tag} (<@${req.session.userinfo.id}>)\n\n**Pterodactyl Panel ID**: ${pteroid}`,
                        color: hexToDecimal("#ffff00")
                    }
                ]
            })
            fetch(`${newsettings.api.client.webhook.webhook_url}`, {
                method: "POST",
                headers: {
                    'Content-type': 'application/json',
                },
                body: params
            }).catch(e => console.warn(chalk.red("[WEBSITE] There was an error sending to the webhook: " + e)));
        }
    });

    app.post("/admin/locations/save", async (req, res) => {
        if (!isSameOriginRequest(req)) return res.status(403).json({ status: "error", message: "Invalid request origin." });
        if (!await requireRootAdmin(req, res)) return;

        let body = req.body || {};
        let originalId = body.originalId === undefined || body.originalId === null ? "" : String(body.originalId).trim();
        let id = body.id === undefined || body.id === null ? "" : String(body.id).trim();
        let name = body.name === undefined || body.name === null ? "" : String(body.name).trim();
        let city = body.city === undefined || body.city === null ? "" : String(body.city).trim();
        let iso = body.ISO === undefined || body.ISO === null ? "" : String(body.ISO).trim().toLowerCase();
        let packageValue = body.package === undefined || body.package === null ? "" : body.package;

        if (!/^[0-9]{1,10}$/.test(id)) return res.status(400).json({ status: "error", message: "Location ID must be a number." });
        if (!name || name.length > 80) return res.status(400).json({ status: "error", message: "Name must be between 1 and 80 characters." });
        if (!city || city.length > 80) return res.status(400).json({ status: "error", message: "City must be between 1 and 80 characters." });
        if (!/^[a-z]{2}$/.test(iso)) return res.status(400).json({ status: "error", message: "Country code must be two letters." });
        if (typeof packageValue === "object") return res.status(400).json({ status: "error", message: "Invalid package selection." });
        packageValue = String(packageValue).trim();

        let newsettings;
        try {
            newsettings = readSettings();
        } catch (err) {
            return res.status(500).json({ status: "error", message: "The settings file could not be read." });
        }

        if (!newsettings.api || !newsettings.api.client) {
            return res.status(500).json({ status: "error", message: "The settings file is missing API client settings." });
        }

        if (!newsettings.api.client.locations || typeof newsettings.api.client.locations !== "object" || Array.isArray(newsettings.api.client.locations)) {
            newsettings.api.client.locations = {};
        }

        let locations = newsettings.api.client.locations;
        let packageList = newsettings.api.client.packages && newsettings.api.client.packages.list && typeof newsettings.api.client.packages.list === "object" ? newsettings.api.client.packages.list : {};

        if (originalId) {
            if (!hasOwn(locations, originalId)) return res.status(404).json({ status: "error", message: "That location no longer exists." });
            if (originalId !== id && hasOwn(locations, id)) return res.status(409).json({ status: "error", message: "A location with that ID already exists." });
        } else if (hasOwn(locations, id)) {
            return res.status(409).json({ status: "error", message: "A location with that ID already exists." });
        }

        if (packageValue === "__keep__") {
            if (!originalId || !hasOwn(locations, originalId)) return res.status(400).json({ status: "error", message: "There is no existing package restriction to keep." });
            packageValue = locations[originalId].package;
        } else if (!packageValue) {
            packageValue = null;
        }

        if (packageValue !== null) {
            let packageNames = Array.isArray(packageValue) ? packageValue : [packageValue];
            let validPackage = packageNames.every(function (packagename) {
                return typeof packagename === "string" && hasOwn(packageList, packagename);
            });
            if (!validPackage) return res.status(400).json({ status: "error", message: "The selected package does not exist." });
        }

        let location = {
            name: name,
            city: city,
            ISO: iso,
            package: packageValue
        };

        if (originalId && originalId !== id) delete locations[originalId];
        locations[id] = location;

        try {
            saveSettings(newsettings);
        } catch (err) {
            console.log("[WEBSITE] Could not save locations: " + err);
            return res.status(500).json({ status: "error", message: "The settings file could not be saved." });
        }

        res.json({ status: "success", message: originalId ? "Location updated." : "Location added." });
    });

    app.post("/admin/locations/delete", async (req, res) => {
        if (!isSameOriginRequest(req)) return res.status(403).json({ status: "error", message: "Invalid request origin." });
        if (!await requireRootAdmin(req, res)) return;

        let body = req.body || {};
        let id = body.id === undefined || body.id === null ? "" : String(body.id).trim();

        if (!/^[0-9]{1,10}$/.test(id)) return res.status(400).json({ status: "error", message: "Location ID must be a number." });

        let newsettings;
        try {
            newsettings = readSettings();
        } catch (err) {
            return res.status(500).json({ status: "error", message: "The settings file could not be read." });
        }

        if (!newsettings.api || !newsettings.api.client || !newsettings.api.client.locations || typeof newsettings.api.client.locations !== "object" || Array.isArray(newsettings.api.client.locations)) {
            return res.status(404).json({ status: "error", message: "That location no longer exists." });
        }

        if (!hasOwn(newsettings.api.client.locations, id)) {
            return res.status(404).json({ status: "error", message: "That location no longer exists." });
        }

        delete newsettings.api.client.locations[id];

        try {
            saveSettings(newsettings);
        } catch (err) {
            console.log("[WEBSITE] Could not delete location: " + err);
            return res.status(500).json({ status: "error", message: "The settings file could not be saved." });
        }

        res.json({ status: "success", message: "Location deleted." });
    });

    app.post("/admin/software/save", async (req, res) => {
        if (!isSameOriginRequest(req)) return res.status(403).json({ status: "error", message: "Invalid request origin." });
        if (!await requireRootAdmin(req, res)) return;

        let body = req.body || {};
        let originalId = body.originalId === undefined || body.originalId === null ? "" : String(body.originalId).trim();
        let id = body.id === undefined || body.id === null ? "" : String(body.id).trim();
        let display = body.display === undefined || body.display === null ? "" : String(body.display).trim();
        let icon = body.icon === undefined || body.icon === null ? "" : String(body.icon).trim();
        let dockerImage = body.docker_image === undefined || body.docker_image === null ? "" : String(body.docker_image).trim();
        let startup = body.startup === undefined || body.startup === null ? "" : String(body.startup);
        let eggId = parseOptionalInteger(body.egg);
        let minValues = {
            ram: parseOptionalNumber(body.minRam),
            disk: parseOptionalNumber(body.minDisk),
            cpu: parseOptionalNumber(body.minCpu)
        };
        let maxValues = {
            ram: parseOptionalNumber(body.maxRam),
            disk: parseOptionalNumber(body.maxDisk),
            cpu: parseOptionalNumber(body.maxCpu)
        };
        let featureValues = {
            databases: parseOptionalInteger(body.databases),
            backups: parseOptionalInteger(body.backups),
            allocations: parseOptionalInteger(body.allocations)
        };

        if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return res.status(400).json({ status: "error", message: "Software ID can only contain letters, numbers, dashes, and underscores." });
        if (!display || display.length > 80) return res.status(400).json({ status: "error", message: "Display name must be between 1 and 80 characters." });
        if (icon.length > 1000) return res.status(400).json({ status: "error", message: "Icon URL is too long." });
        if (eggId === null || eggId === undefined || eggId < 1) return res.status(400).json({ status: "error", message: "Pterodactyl egg ID must be a positive whole number." });
        if (!dockerImage || dockerImage.length > 200) return res.status(400).json({ status: "error", message: "Docker image must be between 1 and 200 characters." });
        if (!startup.trim() || startup.length > 4000) return res.status(400).json({ status: "error", message: "Startup command must be between 1 and 4000 characters." });

        if (Object.keys(minValues).some(function (key) { return minValues[key] === undefined; })) {
            return res.status(400).json({ status: "error", message: "Minimum resources must be numbers." });
        }
        if (Object.keys(maxValues).some(function (key) { return maxValues[key] === undefined; })) {
            return res.status(400).json({ status: "error", message: "Maximum resources must be numbers." });
        }
        if (Object.keys(featureValues).some(function (key) { return featureValues[key] === undefined; })) {
            return res.status(400).json({ status: "error", message: "Feature limits must be whole numbers." });
        }
        if (Object.keys(minValues).some(function (key) { return minValues[key] !== null && minValues[key] < 0; })) {
            return res.status(400).json({ status: "error", message: "Minimum resources cannot be negative." });
        }
        if (Object.keys(maxValues).some(function (key) { return maxValues[key] !== null && maxValues[key] < 0; })) {
            return res.status(400).json({ status: "error", message: "Maximum resources cannot be negative." });
        }
        if (Object.keys(featureValues).some(function (key) { return featureValues[key] !== null && featureValues[key] < 0; })) {
            return res.status(400).json({ status: "error", message: "Feature limits cannot be negative." });
        }
        if (Object.keys(minValues).some(function (key) { return minValues[key] !== null && maxValues[key] !== null && maxValues[key] < minValues[key]; })) {
            return res.status(400).json({ status: "error", message: "Maximum resources cannot be lower than minimum resources." });
        }

        let environment = body.environment;
        if (environment === undefined || environment === null || environment === "") {
            environment = {};
        } else if (typeof environment === "string") {
            try {
                environment = JSON.parse(environment);
            } catch (err) {
                return res.status(400).json({ status: "error", message: "Environment variables must be a valid JSON object." });
            }
        }
        if (!environment || typeof environment !== "object" || Array.isArray(environment)) {
            return res.status(400).json({ status: "error", message: "Environment variables must be a JSON object." });
        }

        let environmentKeys = Object.keys(environment);
        if (environmentKeys.length > 200) return res.status(400).json({ status: "error", message: "Too many environment variables." });

        let sanitizedEnvironment = {};
        for (let i = 0; i < environmentKeys.length; i++) {
            let key = String(environmentKeys[i]).trim();
            let value = environment[environmentKeys[i]];
            if (!key || key.length > 100 || key === "__proto__" || key === "constructor" || key === "prototype") {
                return res.status(400).json({ status: "error", message: "Environment variable names must be between 1 and 100 characters." });
            }
            if (value === null || value === undefined || typeof value === "object") {
                return res.status(400).json({ status: "error", message: "Environment variable values must be text, numbers, or booleans." });
            }
            sanitizedEnvironment[key] = String(value);
        }

        let newsettings;
        try {
            newsettings = readSettings();
        } catch (err) {
            return res.status(500).json({ status: "error", message: "The settings file could not be read." });
        }

        if (!newsettings.api || !newsettings.api.client) {
            return res.status(500).json({ status: "error", message: "The settings file is missing API client settings." });
        }

        if (!newsettings.api.client.eggs || typeof newsettings.api.client.eggs !== "object" || Array.isArray(newsettings.api.client.eggs)) {
            newsettings.api.client.eggs = {};
        }

        let eggs = newsettings.api.client.eggs;
        if (originalId) {
            if (!hasOwn(eggs, originalId)) return res.status(404).json({ status: "error", message: "That software no longer exists." });
            if (originalId !== id && hasOwn(eggs, id)) return res.status(409).json({ status: "error", message: "Software with that ID already exists." });
        } else if (hasOwn(eggs, id)) {
            return res.status(409).json({ status: "error", message: "Software with that ID already exists." });
        }

        let existing = originalId ? eggs[originalId] : null;
        let existingInfo = existing && existing.info && typeof existing.info === "object" && !Array.isArray(existing.info) ? existing.info : {};
        let existingFeatures = existingInfo.feature_limits && typeof existingInfo.feature_limits === "object" && !Array.isArray(existingInfo.feature_limits) ? existingInfo.feature_limits : {};
        let featureLimits = Object.assign({}, existingFeatures);

        Object.keys(featureValues).forEach(function (key) {
            if (featureValues[key] === null) {
                delete featureLimits[key];
            } else {
                featureLimits[key] = featureValues[key];
            }
        });

        let info = Object.assign({}, existingInfo, {
            egg: eggId,
            docker_image: dockerImage,
            startup: startup,
            environment: sanitizedEnvironment
        });
        if (Object.keys(featureLimits).length) {
            info.feature_limits = featureLimits;
        } else {
            delete info.feature_limits;
        }

        let minimum = Object.assign({}, existing && existing.minimum && typeof existing.minimum === "object" && !Array.isArray(existing.minimum) ? existing.minimum : {}, minValues);
        let maximum = Object.assign({}, existing && existing.maximum && typeof existing.maximum === "object" && !Array.isArray(existing.maximum) ? existing.maximum : {}, maxValues);

        let software = Object.assign({}, existing && typeof existing === "object" && !Array.isArray(existing) ? existing : {}, {
            display: display,
            icon: icon,
            minimum: minimum,
            maximum: maximum,
            info: info
        });

        if (originalId && originalId !== id) delete eggs[originalId];
        eggs[id] = software;

        try {
            saveSettings(newsettings);
        } catch (err) {
            console.log("[WEBSITE] Could not save software: " + err);
            return res.status(500).json({ status: "error", message: "The settings file could not be saved." });
        }

        res.json({ status: "success", message: originalId ? "Software updated." : "Software added." });
    });

    app.post("/admin/software/delete", async (req, res) => {
        if (!isSameOriginRequest(req)) return res.status(403).json({ status: "error", message: "Invalid request origin." });
        if (!await requireRootAdmin(req, res)) return;

        let body = req.body || {};
        let id = body.id === undefined || body.id === null ? "" : String(body.id).trim();
        if (!id) return res.status(400).json({ status: "error", message: "Software ID is required." });

        let newsettings;
        try {
            newsettings = readSettings();
        } catch (err) {
            return res.status(500).json({ status: "error", message: "The settings file could not be read." });
        }

        if (!newsettings.api || !newsettings.api.client || !newsettings.api.client.eggs || typeof newsettings.api.client.eggs !== "object" || Array.isArray(newsettings.api.client.eggs)) {
            return res.status(404).json({ status: "error", message: "That software no longer exists." });
        }

        if (!hasOwn(newsettings.api.client.eggs, id)) {
            return res.status(404).json({ status: "error", message: "That software no longer exists." });
        }

        delete newsettings.api.client.eggs[id];

        try {
            saveSettings(newsettings);
        } catch (err) {
            console.log("[WEBSITE] Could not delete software: " + err);
            return res.status(500).json({ status: "error", message: "The settings file could not be saved." });
        }

        res.json({ status: "success", message: "Software deleted." });
    });

    const NEWS_ITEM_IDS = {
        new1: "new1",
        new2: "new2"
    };

    const NEWS_FIELD_LIMITS = {
        type: 40,
        title: 120,
        message: 1000,
        button_text: 60,
        button_link: 1000
    };

    app.post("/admin/news/save", async (req, res) => {
        if (!isSameOriginRequest(req)) return res.status(403).json({ status: "error", message: "Invalid request origin." });
        if (!await requireRootAdmin(req, res)) return;

        let body = req.body || {};
        let id = body.id === undefined || body.id === null ? "" : String(body.id).trim();

        if (!hasOwn(NEWS_ITEM_IDS, id)) {
            return res.status(400).json({ status: "error", message: "Choose a valid news item." });
        }

        let newsettings;
        try {
            newsettings = readSettings();
        } catch (err) {
            return res.status(500).json({ status: "error", message: "The settings file could not be read." });
        }

        if (!newsettings.news || typeof newsettings.news !== "object" || Array.isArray(newsettings.news)) {
            newsettings.news = {};
        }

        let news = newsettings.news;
        let fieldNames = Object.keys(NEWS_FIELD_LIMITS);

        for (let i = 0; i < fieldNames.length; i++) {
            let field = fieldNames[i];
            if (body[field] === undefined) continue;

            if (body[field] !== null && typeof body[field] === "object") {
                return res.status(400).json({ status: "error", message: "News fields must be text." });
            }

            let value = body[field] === null ? "" : String(body[field]).trim();

            if (value.length > NEWS_FIELD_LIMITS[field]) {
                return res.status(400).json({ status: "error", message: "The " + field.replace("_", " ") + " field is too long." });
            }

            if (field === "button_link" && value && !/^(https?:\/\/|\/|mailto:)/i.test(value)) {
                return res.status(400).json({ status: "error", message: "Button link must start with http://, https://, or /." });
            }

            news[id + "_" + field] = value;
        }

        if (body.hidden !== undefined) {
            news[id + "_hidden"] = body.hidden === true || body.hidden === "true" || body.hidden === 1 || body.hidden === "1";
        }

        try {
            saveSettings(newsettings);
        } catch (err) {
            console.log("[WEBSITE] Could not save news: " + err);
            return res.status(500).json({ status: "error", message: "The settings file could not be saved." });
        }

        res.json({ status: "success", message: "News updated.", hidden: news[id + "_hidden"] === true });
    });

    app.get("/userinfo", async (req, res) => {
        let theme = indexjs.get(req);

        if (!req.session.pterodactyl) return four0four(req, res, theme);
        
        let cacheaccount = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
            {
                method: "get",
                headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (cacheaccount.status === 404) return four0four(req, res, theme);
        let cacheaccountinfo = JSON.parse(await cacheaccount.text());

        req.session.pterodactyl = cacheaccountinfo.attributes;
        if (cacheaccountinfo.attributes.root_admin !== true) return four0four(req, res, theme);
        
        if (!req.query.id) return res.send({status: "missing id"});

        let resolved = await resolveUser(db, req.query.id);
        if (!resolved) return res.send({status: "invalid id"});
        let id = resolved.id;
    
        let newsettings = readSettings();
    
        if (newsettings.api.client.oauth2.link.slice(-1) == "/")
          newsettings.api.client.oauth2.link = newsettings.api.client.oauth2.link.slice(0, -1);
      
        if (newsettings.api.client.oauth2.callbackpath.slice(0, 1) !== "/")
          newsettings.api.client.oauth2.callbackpath = "/" + newsettings.api.client.oauth2.callbackpath;
        
        if (newsettings.pterodactyl.domain.slice(-1) == "/")
          newsettings.pterodactyl.domain = newsettings.pterodactyl.domain.slice(0, -1);
        
        let packagename = await db.get("package-" + id);
        let package = newsettings.api.client.packages.list[packagename ? packagename : newsettings.api.client.packages.default];
        if (!package) package = {
          ram: 0,
          disk: 0,
          cpu: 0,
          servers: 0
        };
    
        package["name"] = packagename;
    
        let pterodactylid = await db.get("users-" + id);
        let userinforeq = await fetch(
          newsettings.pterodactyl.domain + "/api/application/users/" + pterodactylid + "?include=servers",
            {
              method: "get",
              headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${newsettings.pterodactyl.key}` }
            }
          );
        if (userinforeq.status === 404) {
            console.log("[WEBSITE] An error has occured while attempting to get a user's information");
            console.log("- User ID: " + id);
            console.log("- Pterodactyl Panel ID: " + pterodactylid);
            return res.send({ status: "could not find user on panel" });
        }
        let userinfo = await userinforeq.json();
    
        res.send({
          status: "success",
          package: package,
          coins: newsettings.api.client.coins.enabled == true ? (await db.get("coins-" + id) ? await db.get("coins-" + id) : 0) : null,
          extra: await db.get("extra-" + id) ? await db.get("extra-" + id) : {
            ram: 0,
            disk: 0,
            cpu: 0,
            servers: 0
          },
          userinfo: userinfo,
          
        });
    });

    async function four0four(req, res, theme) {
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
            res.status(404);
            res.send(str);
        });
    }

    module.exports.suspend = async function(discordid) {
        let newsettings = readSettings();
        if (newsettings.api.client.allow.overresourcessuspend !== true) return;

        let canpass = await indexjs.islimited();
        if (canpass == false) {
            setTimeout(
                async function() {
                    adminjs.suspend(discordid);
                }, 1
            )
            return;
        };

        indexjs.ratelimits(1);
        let pterodactylid = await db.get("users-" + discordid);
        let userinforeq = await fetch(
            settings.pterodactyl.domain + "/api/application/users/" + pterodactylid + "?include=servers",
            {
              method: "get",
              headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
          );
        if (userinforeq.status === 404) {
            console.log("[WEBSITE] An error has occured while attempting to check if a user's server should be suspended.");
            console.log("- User ID: " + discordid);
            console.log("- Pterodactyl Panel ID: " + pterodactylid);
            return;
        }
        let userinfo = JSON.parse(await userinforeq.text());

        let packagename = await db.get("package-" + discordid);
        let package = newsettings.api.client.packages.list[packagename || newsettings.api.client.packages.default];

        let extra = 
            await db.get("extra-" + discordid) ||
            {
                ram: 0,
                disk: 0,
                cpu: 0,
                servers: 0
            };

        let plan = {
            ram: package.ram + extra.ram,
            disk: package.disk + extra.disk,
            cpu: package.cpu + extra.cpu,
            servers: package.servers + extra.servers
        }

        let current = {
            ram: 0,
            disk: 0,
            cpu: 0,
            servers: userinfo.attributes.relationships.servers.data.length
        }
        for (let i = 0, len = userinfo.attributes.relationships.servers.data.length; i < len; i++) {
            current.ram = current.ram + userinfo.attributes.relationships.servers.data[i].attributes.limits.memory;
            current.disk = current.disk + userinfo.attributes.relationships.servers.data[i].attributes.limits.disk;
            current.cpu = current.cpu + userinfo.attributes.relationships.servers.data[i].attributes.limits.cpu;
        };

        indexjs.ratelimits(userinfo.attributes.relationships.servers.data.length);
        if (current.ram > plan.ram || current.disk > plan.disk || current.cpu > plan.cpu || current.servers > plan.servers) {
            for (let i = 0, len = userinfo.attributes.relationships.servers.data.length; i < len; i++) {
                let suspendid = userinfo.attributes.relationships.servers.data[i].attributes.id;
                await fetch(
                    settings.pterodactyl.domain + "/api/application/servers/" + suspendid + "/suspend",
                    {
                      method: "post",
                      headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
                    }
                  );
            }
        } else {
            if (settings.api.client.allow.renewsuspendsystem.enabled == true) return;
            for (let i = 0, len = userinfo.attributes.relationships.servers.data.length; i < len; i++) {
                let suspendid = userinfo.attributes.relationships.servers.data[i].attributes.id;
                await fetch(
                    settings.pterodactyl.domain + "/api/application/servers/" + suspendid + "/unsuspend",
                    {
                      method: "post",
                      headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
                    }
                  );
            }
        };
    }
};

function saveSettings(newsettings) {
    const settingsPath = path.join(__dirname, "..", "..", "settings.json");
    const tempPath = settingsPath + ".tmp";
    fs.copyFileSync(settingsPath, settingsPath + ".bak-settings");
    try {
        fs.writeFileSync(tempPath, JSON.stringify(newsettings, null, 4) + "\n", "utf8");
        fs.renameSync(tempPath, settingsPath);
    } catch (err) {
        try {
            if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
        } catch (cleanupErr) { }
        throw err;
    }
    settings.api.client.locations = newsettings.api.client.locations;
    settings.api.client.eggs = newsettings.api.client.eggs;
    settings.news = newsettings.news;
}

function parseOptionalNumber(value) {
    if (value === undefined || value === null || String(value).trim() === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
}

function parseOptionalInteger(value) {
    if (value === undefined || value === null || String(value).trim() === "") return null;
    const number = Number(value);
    return Number.isInteger(number) ? number : undefined;
}

function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
}

function isSameOriginRequest(req) {
    const fetchSite = req.headers["sec-fetch-site"];
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;

    const origin = req.headers.origin;
    if (origin && !matchesRequestHost(origin, req.headers.host)) return false;

    const referer = req.headers.referer;
    if (referer && !matchesRequestHost(referer, req.headers.host)) return false;

    return true;
}

function matchesRequestHost(value, host) {
    if (!value || !host) return false;
    try {
        return new URL(value).host === host;
    } catch (err) {
        return false;
    }
}

function parseCouponInteger(value, fallback) {
    if (value === undefined || value === null || value === "") return fallback;
    let number = Number(value);
    if (!Number.isFinite(number) || !Number.isInteger(number)) return NaN;
    return number;
}

function parseCouponExpiration(value) {
    if (value === undefined || value === null || value === "") return { value: null };

    let parsed = typeof value === "number" ? value : Date.parse(String(value));
    if (!Number.isFinite(parsed)) return { error: "Expiration date is invalid." };

    return { value: Math.floor(parsed) };
}

function couponTimestamp(value) {
    if (value === undefined || value === null || value === "") return null;
    let number = Number(value);
    return Number.isFinite(number) ? Math.floor(number) : null;
}

function normalizeCoupon(code, couponinfo) {
    couponinfo = couponinfo || {};

    let amount = function (value) {
        let number = Number(value);
        return Number.isFinite(number) && number > 0 ? number : 0;
    };

    let maxUses = parseCouponInteger(couponinfo.maxUses, 1);
    if (!Number.isInteger(maxUses) || maxUses < 1) maxUses = 1;

    let uses = parseCouponInteger(couponinfo.uses, 0);
    if (!Number.isInteger(uses) || uses < 0) uses = 0;

    let expiresAt = couponTimestamp(couponinfo.expiresAt);
    let active = couponinfo.active !== false;
    let now = Date.now();
    let expired = expiresAt !== null && now >= expiresAt;
    let exhausted = uses >= maxUses;

    return {
        code: code,
        coins: amount(couponinfo.coins),
        ram: amount(couponinfo.ram),
        disk: amount(couponinfo.disk),
        cpu: amount(couponinfo.cpu),
        servers: amount(couponinfo.servers),
        maxUses: maxUses,
        uses: uses,
        remainingUses: Math.max(0, maxUses - uses),
        expiresAt: expiresAt,
        active: active,
        expired: expired,
        exhausted: exhausted,
        effectiveActive: active && !expired && !exhausted,
        createdAt: couponTimestamp(couponinfo.createdAt),
        updatedAt: couponTimestamp(couponinfo.updatedAt)
    };
}

function hexToDecimal(hex) {
    return parseInt(hex.replace("#",""), 16)
  }

function userReference(id) {
    return /^\d{17,20}$/.test(String(id)) ? `<@${id}>` : String(id);
}

async function findPanelUserByEmail(email) {
    try {
        let response = await fetch(
            settings.pterodactyl.domain + "/api/application/users?filter[email]=" + encodeURIComponent(email),
            {
                method: "get",
                headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
            }
        );
        if (response.status !== 200) return null;

        let data = await response.json();
        if (!data || !Array.isArray(data.data)) return null;

        let target = String(email).trim().toLowerCase();
        let account = data.data.find(item => {
            return item.attributes && String(item.attributes.email || "").trim().toLowerCase() === target;
        });

        return account ? account.attributes : null;
    } catch (err) {
        return null;
    }
}

async function findMappedUserIdByPanelId(db, panelId) {
    if (typeof db.iterator !== "function") return null;

    for await (let [key, value] of db.iterator()) {
        if (String(key).startsWith("users-") && String(value) === String(panelId)) {
            return String(key).slice("users-".length);
        }
    }

    return null;
}

async function resolveUser(db, value) {
    if (value === undefined || value === null) return null;

    let input = String(value).trim();
    if (!input) return null;

    let direct = await db.get("users-" + input);
    if (direct) return { id: input, pterodactylId: direct };

    if (input.includes("@")) {
        let panelUser = await findPanelUserByEmail(input);
        if (!panelUser) return null;

        let mapped = panelUser.username ? await db.get("users-" + panelUser.username) : null;
        if (mapped && String(mapped) === String(panelUser.id)) {
            return { id: panelUser.username, pterodactylId: mapped, attributes: panelUser };
        }

        let key = await findMappedUserIdByPanelId(db, panelUser.id);
        if (key) return { id: key, pterodactylId: panelUser.id, attributes: panelUser };
    }

    return null;
}