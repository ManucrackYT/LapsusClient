"use strict";
const { readSettings } = require("../lib/settings");
const ejs = require('ejs');
const banlist = require("../lib/banlist.json");
const bannedUsers = banlist.banned_users;

const settings = require("../../settings.json");

if (settings.api.client.oauth2.link.slice(-1) == "/")
  settings.api.client.oauth2.link = settings.api.client.oauth2.link.slice(0, -1);

if (settings.api.client.oauth2.callbackpath.slice(0, 1) !== "/")
  settings.api.client.oauth2.callbackpath = "/" + settings.api.client.oauth2.callbackpath;

if (settings.pterodactyl.domain.slice(-1) == "/")
  settings.pterodactyl.domain = settings.pterodactyl.domain.slice(0, -1);

const fetch = require("../lib/fetch");

const indexjs = require("../../index.js");
const log = require('../lib/log')

const crypto = require("crypto");
const { renderFile } = require('ejs')
const vpnCheck = require("../lib/vpnCheck");

function safeLocalRedirect(value) {
  if (typeof value !== "string" || !value) return null;
  const target = value.startsWith("/") ? value : "/" + value;
  if (!target.startsWith("/") || target.startsWith("//") || target.startsWith("/\\")) return null;
  if (/[\r\n]/.test(target)) return null;
  return target;
}

function isValidIp(ip) {
  return typeof ip === "string" && ip.length <= 45 && /^[0-9a-fA-F:.]+$/.test(ip);
}

function isPrivateAddress(ip) {
  return ip === "127.0.0.1" || ip === "::1" ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|fc|fd|fe80:)/i.test(ip);
}

function trimTrailingSlash(value) {
  if (!value) return "";
  return value.slice(-1) == "/" ? value.slice(0, -1) : value;
}

function normalizeCallbackPath(value, fallback) {
  let pathname = value || fallback;
  return pathname.slice(0, 1) !== "/" ? "/" + pathname : pathname;
}

function getDiscordConfig(newsettings) {
  let oauth = (newsettings.api.client && newsettings.api.client.oauth2) || {};
  return {
    enabled: oauth.enabled !== false,
    id: oauth.id,
    secret: oauth.secret,
    link: trimTrailingSlash(oauth.link),
    callbackpath: normalizeCallbackPath(oauth.callbackpath, "/callback"),
    prompt: oauth.prompt !== false
  };
}

function getGoogleConfig(newsettings) {
  let oauth = (newsettings.api.client && newsettings.api.client.oauth2) || {};
  let google = oauth.google || {};
  return {
    enabled: google.enabled === true,
    id: google.id || "",
    secret: google.secret || "",
    link: trimTrailingSlash(google.link || oauth.link),
    callbackpath: normalizeCallbackPath(google.callbackpath, "/callback/google"),
    prompt: google.prompt !== false
  };
}

function getClientIp(req, newsettings) {
  let ip = (req.socket && req.socket.remoteAddress) || req.connection.remoteAddress || "127.0.0.1";
  ip = ip.replace(/^::ffff:/i, "");
  if (ip === "::1") ip = "127.0.0.1";

  const trustProxy = newsettings.api.client.oauth2.ip["trust x-forwarded-for"] === true;
  if (trustProxy && isPrivateAddress(ip)) {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string") {
      const hops = forwarded.split(",").map(value => value.trim()).filter(Boolean);
      if (hops.length > 0) ip = hops[hops.length - 1].replace(/^::ffff:/i, "");
    }
  }

  return isValidIp(ip) ? ip : "127.0.0.1";
}

function redirectPage(target, code, state) {
  const stateParam = state ? "&state=" + encodeURIComponent(String(state).replace(/'/g, "")) : "";
  return `<!DOCTYPE html>
    <html>
    <head>
      <title>Logging in...</title>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <script src="https://cdn.tailwindcss.com"></script>
    </head>
    <body class="bg-gray-50 flex items-center justify-center h-screen">
<svg class="animate-spin h-6 w-6 text-zinc-800" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
  <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
  <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
</svg>

<script type="text/javascript" defer>
  history.pushState('/login', 'Logging in...', '/login')
  window.location.replace('${target}?code=${encodeURIComponent(String(code).replace(/'/g, ''))}${stateParam}')
</script>
    </body>
    </html>`;
}

module.exports.load = async function (app, db) {
  const initialSettings = readSettings();
  const discordConfig = getDiscordConfig(initialSettings);
  const googleConfig = getGoogleConfig(initialSettings);

  app.get("/login", async (req, res) => {
    if (req.query.redirect) {
      const target = safeLocalRedirect(req.query.redirect);
      if (target) req.session.redirect = target;
    }
    if (req.session.userinfo && req.session.pterodactyl) {
      let theme = indexjs.get(req);
      return res.redirect(theme.settings.redirect.callback ? theme.settings.redirect.callback : "/");
    }
    return res.redirect("/");
  });

  app.get("/login/discord", async (req, res) => {
    if (req.query.redirect) {
      const target = safeLocalRedirect(req.query.redirect);
      if (target) req.session.redirect = target;
    }
    let newsettings = readSettings();
    const discord = getDiscordConfig(newsettings);
    if (!discord.enabled) return res.status(503).send("Discord login is not enabled.");
    const state = crypto.randomBytes(24).toString("hex");
    req.session.oauthState = state;
    res.redirect(`https://discord.com/oauth2/authorize?client_id=${discord.id}&redirect_uri=${encodeURIComponent(discord.link + discord.callbackpath)}&response_type=code&state=${state}&scope=identify%20email${newsettings.api.client.bot.joinguild.enabled == true ? "%20guilds.join" : ""}${newsettings.api.client.j4r.enabled == true ? "%20guilds" : ""}${discord.prompt == false ? "&prompt=none" : (req.query.prompt ? (req.query.prompt == "none" ? "&prompt=none" : "") : "")}`);
  });

  app.get("/login/google", async (req, res) => {
    if (req.query.redirect) {
      const target = safeLocalRedirect(req.query.redirect);
      if (target) req.session.redirect = target;
    }
    let newsettings = readSettings();
    const google = getGoogleConfig(newsettings);
    if (!google.enabled) return res.status(503).send("Google login is not enabled.");
    if (!google.id || !google.secret) return res.status(503).send("Google login is not configured yet.");
    const params = new URLSearchParams({
      client_id: google.id,
      redirect_uri: google.link + google.callbackpath,
      response_type: "code",
      scope: "openid email profile",
      access_type: "online",
      state: crypto.randomBytes(24).toString("hex")
    });
    req.session.oauthState = params.get("state");
    if (google.prompt) params.set("prompt", "select_account");
    return res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });

  app.get("/logout", (req, res) => {
    let theme = indexjs.get(req);
    req.session.destroy(() => {
      return res.redirect(theme.settings.redirect.logout ? theme.settings.redirect.logout : "/");
    });
  });

  app.get(discordConfig.callbackpath, async (req, res) => {
    if (!req.query.code) return res.redirect(`/login`)
    if (!req.query.state || req.query.state !== req.session.oauthState) return res.status(403).send("Invalid OAuth state.")
    return res.send(redirectPage("/submitlogin", req.query.code, req.query.state))
  })

  app.get(googleConfig.callbackpath, async (req, res) => {
    if (!req.query.code) return res.redirect(`/login`)
    if (!req.query.state || req.query.state !== req.session.oauthState) return res.status(403).send("Invalid OAuth state.")
    return res.send(redirectPage("/submitlogin/google", req.query.code, req.query.state))
  })

  app.get(`/submitlogin`, async (req, res) => {
    if (!req.query.code) return res.send("Missing code.")
    if (!req.query.state || req.query.state !== req.session.oauthState) return res.status(403).send("Invalid OAuth state.")
    delete req.session.oauthState;

    const newsettings = readSettings();
    const discord = getDiscordConfig(newsettings);
    if (!discord.enabled) return res.status(503).send("Discord login is not enabled.");

    let ip = getClientIp(req, newsettings);
    if (newsettings.antivpn.status && ip !== '127.0.0.1' && !newsettings.antivpn.whitelistedIPs.includes(ip)) {
      const vpn = await vpnCheck(newsettings.antivpn.APIKey, db, ip, res)
      if (vpn) return
    }

    let json;
    let codeinfo;
    try {
      json = await fetch(
        'https://discord.com/api/v10/oauth2/token',
        {
          method: "post",
          body: "client_id=" + discord.id + "&client_secret=" + discord.secret + "&grant_type=authorization_code&code=" + encodeURIComponent(req.query.code) + "&redirect_uri=" + encodeURIComponent(discord.link + discord.callbackpath),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
        }
      );
      if (json.ok == true) codeinfo = JSON.parse(await json.text());
    } catch (err) {
      console.error("Discord token exchange failed:", err);
      return res.status(502).send("Could not reach Discord. Please try again.");
    }
    if (!json || json.ok != true || !codeinfo || typeof codeinfo.scope !== "string" || typeof codeinfo.access_token !== "string") return res.redirect(`/login`);

    let scopes = codeinfo.scope;
    let missingscopes = [];

    if (scopes.replace(/identify/g, "") == scopes) missingscopes.push("identify");
    if (scopes.replace(/email/g, "") == scopes) missingscopes.push("email");
    if (newsettings.api.client.bot.joinguild.enabled == true) if (scopes.replace(/guilds.join/g, "") == scopes) missingscopes.push("guilds.join");
    if (newsettings.api.client.j4r.enabled) if (scopes.replace(/guilds/g, "") == scopes) missingscopes.push("guilds");
    if (missingscopes.length !== 0) return res.send("Missing scopes: " + missingscopes.join(", "));

    let userjson;
    try {
      userjson = await fetch(
        'https://discord.com/api/v10/users/@me',
        {
          method: "get",
          headers: {
            "Authorization": `Bearer ${codeinfo.access_token}`
          }
        }
      );
    } catch (err) {
      console.error("Discord user fetch failed:", err);
      return res.status(502).send("Could not reach Discord. Please try again.");
    }
    if (!userjson.ok) return res.redirect(`/login`);
    let userinfo = JSON.parse(await userjson.text());

    return finishLogin(req, res, db, newsettings, userinfo, { ip, codeinfo, isGoogle: false });
  });

  app.get(`/submitlogin/google`, async (req, res) => {
    if (!req.query.code) return res.send("Missing code.")
    if (!req.query.state || req.query.state !== req.session.oauthState) return res.status(403).send("Invalid OAuth state.")
    delete req.session.oauthState;

    const newsettings = readSettings();
    const google = getGoogleConfig(newsettings);
    if (!google.enabled) return res.status(503).send("Google login is not enabled.");
    if (!google.id || !google.secret) return res.status(503).send("Google login is not configured yet.");

    let ip = getClientIp(req, newsettings);
    if (newsettings.antivpn.status && ip !== '127.0.0.1' && !newsettings.antivpn.whitelistedIPs.includes(ip)) {
      const vpn = await vpnCheck(newsettings.antivpn.APIKey, db, ip, res)
      if (vpn) return
    }

    let json;
    let codeinfo;
    try {
      json = await fetch(
        'https://oauth2.googleapis.com/token',
        {
          method: "post",
          body: "client_id=" + google.id + "&client_secret=" + google.secret + "&grant_type=authorization_code&code=" + encodeURIComponent(req.query.code) + "&redirect_uri=" + encodeURIComponent(google.link + google.callbackpath),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
        }
      );
      if (json.ok == true) codeinfo = JSON.parse(await json.text());
    } catch (err) {
      console.error("Google token exchange failed:", err);
      return res.status(502).send("Could not reach Google. Please try again.");
    }
    if (!json || json.ok != true || !codeinfo || typeof codeinfo.access_token !== "string") return res.redirect(`/login`);

    let userjson;
    try {
      userjson = await fetch(
        'https://www.googleapis.com/oauth2/v3/userinfo',
        {
          method: "get",
          headers: {
            "Authorization": `Bearer ${codeinfo.access_token}`
          }
        }
      );
    } catch (err) {
      console.error("Google user fetch failed:", err);
      return res.status(502).send("Could not reach Google. Please try again.");
    }
    if (!userjson.ok) return res.redirect(`/login`);

    let googleuser = JSON.parse(await userjson.text());
    if (!googleuser.sub || !googleuser.email) return res.send("Could not retrieve your Google account information.");

    let userinfo = {
      id: googleuser.sub,
      username: googleuser.name || googleuser.email.split("@")[0],
      discriminator: "0",
      email: googleuser.email,
      verified: googleuser.email_verified === true,
      avatar: googleuser.picture || null,
      provider: "google"
    };

    return finishLogin(req, res, db, newsettings, userinfo, { ip, codeinfo, isGoogle: true });
  });
};

async function finishLogin(req, res, db, newsettings, userinfo, options) {
  const { ip, codeinfo, isGoogle } = options;

  let customredirect = req.session.redirect;
  delete req.session.redirect;

  if (newsettings.whitelist.status) {
    const whitelisted = newsettings.whitelist.users.includes(userinfo.id) ||
      (isGoogle && newsettings.whitelist.users.includes(userinfo.email));
    if (!whitelisted) return res.send('Service is under maintenance.')
  }

  const bannedUser1 = banlist.banned_users.find(user => user.email === userinfo.email);
  const isBanned = bannedUsers.some(user => user.email === userinfo.email && new Date(user.ban_until) > new Date());
  if (isBanned) {
    return ejs.renderFile(
      `./themes/${newsettings.defaulttheme}/alerts/banned.ejs`,
      {
        ban_until: bannedUser1.ban_until,
        userinfo: userinfo,
        banlist: bannedUsers,
        settings: newsettings,
        db
      },
      null,
      (err, str) => {
        if (err) {
          console.error(err);
          res.status(500).send('Internal Server Error');
          return;
        }
        res.status(200).send(str);
      }
    );
  }

  if (userinfo.verified !== true) {
    if (isGoogle) return res.send("Not verified with a Google account. Please verify the email on your Google account.");
    return res.send("Not verified with a Discord account. Please verify the email on your Discord account.");
  }

  if (newsettings.api.client.oauth2.ip.block.includes(ip)) return res.send("You could not sign in, looks like your IP has been blocked from signing in.")

  if ((newsettings.api.client.oauth2.ip["duplicate check"] == true) && ip !== '127.0.0.1') {
    const ipuser = await db.get(`ipuser-${ip}`)
    if (ipuser && ipuser !== userinfo.id) {
      renderFile(
        `./themes/${newsettings.defaulttheme}/alerts/alt.ejs`,
        {
          settings: newsettings,
          db,
          extra: { home: { name: 'VPN Detected' } }
        },
        null,
        (err, str) => {
          if (err) return res.send('Another account on your IP has been detected, there can only be one account per IP. Think this is a mistake? <a href="https://github.com/ManucrackYT/LapsusClient/issues" target="_blank">Open an issue.</a>')
          res.status(200);
          res.send(str);
        }
      )
      return
    } else if (!ipuser) {
      await db.set(`ipuser-${ip}`, userinfo.id)
    }
  }

  if (!isGoogle) {
    if (newsettings.api.client.j4r.enabled) {
      let guildsjson = await fetch(
        'https://discord.com/api/v10/users/@me/guilds',
        {
          method: "get",
          headers: {
            "Authorization": `Bearer ${codeinfo.access_token}`
          }
        }
      );
      let guildsinfo = await guildsjson.json();
      if (guildsinfo.message == '401: Unauthorized') return res.send("Please allow us to know what servers you are in to let the J4R system work properly. <a href='/login'>Login again</a>")

      let userj4r = await db.get(`j4rs-${userinfo.id}`) ?? []
      let coins = await db.get(`coins-${userinfo.id}`) ?? 0

      // Checking if the user has completed any new j4rs
      for (const guild of newsettings.api.client.j4r.ads) {
        if ((guildsinfo.find(g => g.id === guild.id)) && (!userj4r.find(g => g.id === guild.id))) {
          userj4r.push({
            id: guild.id,
            coins: guild.coins
          })
          coins += guild.coins
        }
      }

      // Checking if the user has left any j4r servers
      for (const j4r of userj4r) {
        if (!guildsinfo.find(g => g.id === j4r.id)) {
          userj4r = userj4r.filter(g => g.id !== j4r.id)
          coins -= j4r.coins
        }
      }

      await db.set(`j4rs-${userinfo.id}`, userj4r)
      await db.set(`coins-${userinfo.id}`, coins)
    }

    if (newsettings.api.client.bot.joinguild.enabled == true) {
      if (typeof newsettings.api.client.bot.joinguild.guildid == "string") {
        await fetch(
          `https://discord.com/api/v10/guilds/${newsettings.api.client.bot.joinguild.guildid}/members/${userinfo.id}`,
          {
            method: "put",
            headers: {
              'Content-Type': 'application/json',
              "Authorization": `Bot ${newsettings.api.client.bot.token}`
            },
            body: JSON.stringify({
              access_token: codeinfo.access_token
            })
          }
        );
      } else if (typeof newsettings.api.client.bot.joinguild.guildid == "object") {
        if (Array.isArray(newsettings.api.client.bot.joinguild.guildid)) {
          for (let guild of newsettings.api.client.bot.joinguild.guildid) {
            await fetch(
              `https://discord.com/api/v10/guilds/${guild}/members/${userinfo.id}`,
              {
                method: "put",
                headers: {
                  'Content-Type': 'application/json',
                  "Authorization": `Bot ${newsettings.api.client.bot.token}`
                },
                body: JSON.stringify({
                  access_token: codeinfo.access_token
                })
              }
            );
          }
        } else {
          return res.send("api.client.bot.joinguild.guildid is not an array nor a string.");
        }
      } else {
        return res.send("api.client.bot.joinguild.guildid is not an array nor a string.");
      }
    }

    // Applying role packages
    if (newsettings.api.client.packages.rolePackages.roles) {
      const member = await fetch(`https://discord.com/api/v10/guilds/${newsettings.api.client.packages.rolePackages.roleServer}/members/${userinfo.id}`, {
        headers: {
          "Authorization": `Bot ${newsettings.api.client.bot.token}`
        }
      })
      const memberinfo = await member.json()
      if (memberinfo.user) {
        const currentpackage = await db.get(`package-${userinfo.id}`)
        if (Object.values(newsettings.api.client.packages.rolePackages.roles).includes(currentpackage)) {
          for (const rolePackage of Object.keys(newsettings.api.client.packages.rolePackages.roles)) {
            if (newsettings.api.client.packages.rolePackages.roles[rolePackage] === currentpackage) {
              if (!memberinfo.roles.includes(rolePackage)) {
                await db.set(`package-${userinfo.id}`, newsettings.api.client.packages.default)
              }
            }
          }
        }
        for (const role of memberinfo.roles) {
          if (newsettings.api.client.packages.rolePackages.roles[role]) {
            await db.set(`package-${userinfo.id}`, newsettings.api.client.packages.rolePackages.roles[role])
          }
        }
      }
    }
  }

  if (!await db.get("users-" + userinfo.id)) {
    if (newsettings.api.client.allow.newusers == true) {
      let genpassword = null;
      if (newsettings.api.client.passwordgenerator.signup == true) genpassword = makeid(newsettings.api.client.passwordgenerator["length"]);
      let accountjson = await fetch(
        settings.pterodactyl.domain + "/api/application/users",
        {
          method: "post",
          headers: {
            'Content-Type': 'application/json',
            "Authorization": `Bearer ${settings.pterodactyl.key}`
          },
          body: JSON.stringify({
            username: userinfo.id,
            email: userinfo.email,
            first_name: userinfo.username,
            last_name: "#" + userinfo.discriminator,
            password: genpassword
          })
        }
      );
      if (await accountjson.status == 201) {
        let accountinfo = JSON.parse(await accountjson.text());
        let userids = await db.get("users") ? await db.get("users") : [];
        userids.push(accountinfo.attributes.id);
        await db.set("users", userids);
        await db.set("users-" + userinfo.id, accountinfo.attributes.id);
        req.session.newaccount = true;
        await db.set(`password-${userinfo.id}`, genpassword);
      } else {
        let accountlistjson = await fetch(
          settings.pterodactyl.domain + "/api/application/users?include=servers&filter[email]=" + encodeURIComponent(userinfo.email),
          {
            method: "get",
            headers: {
              'Content-Type': 'application/json',
              "Authorization": `Bearer ${settings.pterodactyl.key}`
            }
          }
        );
        let accountlist = await accountlistjson.json();
        let user = accountlist.data.filter(acc => acc.attributes.email == userinfo.email);
        if (user.length == 1) {
          let userid = user[0].attributes.id;
          let userids = await db.get("users") ? await db.get("users") : [];
          if (userids.filter(id => id == userid).length == 0) {
            userids.push(userid);
            await db.set("users", userids);
            await db.set("users-" + userinfo.id, userid);
            req.session.pterodactyl = user[0].attributes;
          } else {
            return res.send("We have detected an account with your email on it but the user id has already been claimed on another account.");
          }
        } else {
          return res.send("An error has occured when attempting to create your account.");
        };
      };
      log('signup', `@${userinfo.username} logged in to the dashboard for the first time!`)
    } else {
      return res.send("New users cannot signup in this moment.")
    }
  };

  let cacheaccount = await fetch(
    settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + userinfo.id)) + "?include=servers",
    {
      method: "get",
      headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
    }
  );
  if (cacheaccount.status === 404) return res.send("An error has occured while attempting to get your user information.");
  let cacheaccountinfo = JSON.parse(await cacheaccount.text());

  try {
    await new Promise((resolve, reject) => req.session.regenerate(err => err ? reject(err) : resolve()));
  } catch (err) {
    console.error("Session regeneration failed:", err);
    return res.status(500).send("Could not start a secure session. Please try again.");
  }

  req.session.pterodactyl = cacheaccountinfo.attributes;

  req.session.userinfo = userinfo;

  const pswd = await db.get(`password-${userinfo.id}`);
  req.session.password = pswd
  let theme = indexjs.get(req);
  if (customredirect) return res.redirect(safeLocalRedirect(customredirect) || "/");
  return res.redirect(theme.settings.redirect.callback ? theme.settings.redirect.callback : "/");
}

function makeid(length) {
  const size = Math.max(1, Number(length) || 20);
  return crypto.randomBytes(Math.ceil(size * 0.75)).toString("base64url").slice(0, size);
}
