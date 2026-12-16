//
//  Thanks for using Lapsus Client
// 
//  * Leave a like on the repository
//

"use strict";

// Load packages.

const fs = require("fs");
const crypto = require("crypto");
const fetch = require("./src/lib/fetch");
const chalk = require("chalk");
const axios = require("axios");
global.Buffer = global.Buffer || require('buffer').Buffer;

if (typeof btoa === 'undefined') {
  global.btoa = function (str) {
    return Buffer.from(str, 'binary').toString('base64');
  };
}
if (typeof atob === 'undefined') {
  global.atob = function (b64Encoded) {
    return Buffer.from(b64Encoded, 'base64').toString('binary');
  };
}

// Load settings.

const { ensureWebsiteSecret } = require("./src/lib/settings");
const settings = ensureWebsiteSecret();
const printBanner = require("./src/lib/banner");
const startTelemetry = require("./src/lib/telemetry");
const setupLapsus = require("./src/lib/setup");
const checkForUpdates = require("./src/lib/updater");

const defaultthemesettings = {
  index: "index.ejs",
  notfound: "index.ejs",
  redirect: {},
  pages: {},
  mustbeloggedin: [],
  mustbeadmin: [],
  variables: {}
};

module.exports.renderdataeval = `(async () => {
  let newsettings = JSON.parse(require("fs").readFileSync("./settings.json"));

  let renderdata = {
    req: req,
    settings: newsettings,
    userinfo: req.session.userinfo,
    packagename: req.session.userinfo ? (await db.get("package-" + req.session.userinfo.id) ? await db.get("package-" + req.session.userinfo.id) : newsettings.api.client.packages.default) : null,
    extraresources: !req.session.userinfo ? null : ((await db.get("extra-" + req.session.userinfo.id)) ? await db.get("extra-" + req.session.userinfo.id) : {
      ram: 0,
      disk: 0,
      cpu: 0,
      servers: 0
    }),
    packages: req.session.userinfo ? newsettings.api.client.packages.list[await db.get("package-" + req.session.userinfo.id) ? await db.get("package-" + req.session.userinfo.id) : newsettings.api.client.packages.default] : null,
    coins: newsettings.api.client.coins.enabled == true ? (req.session.userinfo ? (await db.get("coins-" + req.session.userinfo.id) ? await db.get("coins-" + req.session.userinfo.id) : 0) : null) : null,
    pterodactyl: req.session.pterodactyl,
    theme: theme.name,
    extra: theme.settings.variables,
    db: db
  };
  
  // Adsterra integration
  const adsterra = newsettings.api.adsterra || {};
  renderdata.adsterra = {
    enabled: adsterra.enabled === true,
    publisher_id: adsterra.publisher_id || "",
    banner_zone_id: adsterra.banner_zone_id || "",
    popunder_zone_id: adsterra.popunder_zone_id || "",
    afk_page: adsterra.afk_page || null
  };

  return renderdata;
})();`;

// Load database

const { Keyv } = require("keyv");
const KeyvSqlite = require("@keyv/sqlite").default;
const db = new Keyv({
  store: new KeyvSqlite(settings.database),
  namespace: "keyv"
});

db.on('error', err => {
  console.log(chalk.red("[ERROR] An error has occured when attempting to access the database."))
});

module.exports.db = db;

// Load websites.

const express = require("express");
const app = express();
require('express-ws')(app);

// Load express addons.

const ejs = require("ejs");
const session = require("express-session");
const indexjs = require("./index.js");

// Load the website.

module.exports.app = app;

if (settings.api.client.oauth2 && settings.api.client.oauth2.ip && settings.api.client.oauth2.ip["trust x-forwarded-for"] === true) {
  app.set("trust proxy", 1);
}

app.use(session({
  secret: settings.website.secret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: "auto"
  }
}));

app.use(express.json({
  inflate: true,
  limit: '500kb',
  reviver: null,
  strict: true,
  type: 'application/json',
  verify: undefined
}));

let resolveIntro;
const introCompleted = new Promise((resolve) => { resolveIntro = resolve; });

const listener = app.listen(settings.website.port, async function() {
  console.clear();
  await printBanner(settings, chalk);
  resolveIntro();
});

var cache = false;
app.use(function(req, res, next) {
  let manager = (JSON.parse(fs.readFileSync("./settings.json").toString())).api.client.ratelimits;
  if (manager[req._parsedUrl.pathname]) {
    if (cache == true) {
      setTimeout(async () => {
        let allqueries = Object.entries(req.query);
        let querystring = "";
        for (let query of allqueries) {
          querystring = querystring + "&" + query[0] + "=" + query[1];
        }
        querystring = "?" + querystring.slice(1);
        res.redirect((req._parsedUrl.pathname.slice(0, 1) == "/" ? req._parsedUrl.pathname : "/" + req._parsedUrl.pathname) + querystring);
      }, 1000);
      return;
    } else {
      cache = true;
      setTimeout(async () => {
        cache = false;
      }, 1000 * manager[req._parsedUrl.pathname]);
    }
  };
  next();
});


// Basic CSRF protection for state-changing routes that are implemented as GET.

const protectedGetPaths = new Set([
  "/create", "/modify", "/delete", "/updateinfo",
  "/buyram", "/buydisk", "/buycpu", "/buyservers",
  "/giftcoins", "/giftres", "/coupon_redeem", "/renew", "/regen",
  "/setcoins", "/addcoins", "/removecoins", "/setresources", "/addresources", "/removeresources", "/setplan",
  "/create_coupon", "/revoke_coupon", "/remove_account", "/api/updateCoins",
  "/getip", "/userinfo"
]);

function isStateChangingGet(req) {
  if (req.method !== "GET") return false;
  if (protectedGetPaths.has(req.path)) return true;
  return req.path.startsWith("/api/servers/") || req.path.startsWith("/lv/redeem/");
}

function matchesRequestHost(value, host) {
  if (!value || !host) return false;
  try {
    return new URL(value).host === host;
  } catch (err) {
    return false;
  }
}

app.use((req, res, next) => {
  if (!isStateChangingGet(req)) return next();

  const fetchSite = req.headers["sec-fetch-site"];
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return res.status(403).send("Request blocked: invalid request origin.");
  }

  const origin = req.headers["origin"];
  if (origin && !matchesRequestHost(origin, req.headers.host)) {
    return res.status(403).send("Request blocked: invalid request origin.");
  }

  const referer = req.headers["referer"];
  if (referer && !matchesRequestHost(referer, req.headers.host)) {
    return res.status(403).send("Request blocked: invalid request origin.");
  }

  next();
});

// Load the API files.

let apifiles = fs.readdirSync('./src/routes').filter(file => file.endsWith('.js'));

apifiles.forEach(file => {
  let apifile = require(`./src/routes/${file}`);
	apifile.load(app, db);
});

app.all("*", async (req, res) => {
  if (req.session.pterodactyl) {
    if (!req.session.userinfo || req.session.pterodactyl.id !== await db.get("users-" + req.session.userinfo.id)) return res.redirect("/login?prompt=none");
  }
  let theme = indexjs.get(req);
let newsettings = JSON.parse(require("fs").readFileSync("./settings.json"));
if (newsettings.api.adsterra && newsettings.api.adsterra.enabled == true && req.session.userinfo && req.session.pterodactyl) req.session.adsterrasessiontoken = crypto.randomBytes(24).toString("hex");
  if (theme.settings.mustbeloggedin.includes(req._parsedUrl.pathname)) if (!req.session.userinfo || !req.session.pterodactyl) return res.redirect("/login" + (req._parsedUrl.pathname.slice(0, 1) == "/" ? "?redirect=" + req._parsedUrl.pathname.slice(1) : ""));
  if (theme.settings.mustbeadmin.includes(req._parsedUrl.pathname)) {
    ejs.renderFile(
      `./themes/${theme.name}/${theme.settings.notfound}`, 
      await eval(indexjs.renderdataeval),
      null,
    async function (err, str) {
      delete req.session.newaccount;
      delete req.session.password;
      if (!req.session.userinfo || !req.session.pterodactyl) {
        if (err) {
          console.log(chalk.red(`[ERROR] An error has occured on path ${req._parsedUrl.pathname}:`));
          console.log(err);
          return res.send("An error has occured while attempting to load this page. Please contact an administrator to fix this.");
        };
        res.status(200);
        return res.send(str);
      };

      let cacheaccount = await fetch(
        settings.pterodactyl.domain + "/api/application/users/" + (await db.get("users-" + req.session.userinfo.id)) + "?include=servers",
        {
          method: "get",
          headers: { 'Content-Type': 'application/json', "Authorization": `Bearer ${settings.pterodactyl.key}` }
        }
      );
      if (await cacheaccount.statusText == "Not Found") {
        if (err) {
          console.log(chalk.red(`[ERROR] An error has occured on path ${req._parsedUrl.pathname}:`));
          console.log(err);
          return res.send("An error has occured while attempting to load this page. Please contact an administrator to fix this.");
        };
        return res.send(str);
      };
      let cacheaccountinfo = JSON.parse(await cacheaccount.text());
    
      req.session.pterodactyl = cacheaccountinfo.attributes;
      if (cacheaccountinfo.attributes.root_admin !== true) {
        if (err) {
          console.log(chalk.red(`[ERROR] An error has occured on path ${req._parsedUrl.pathname}:`));
          console.log(err);
          return res.send("An error has occured while attempting to load this page. Please contact an administrator to fix this.");
        };
        return res.send(str);
      };

      ejs.renderFile(
        `./themes/${theme.name}/${theme.settings.pages[req._parsedUrl.pathname.slice(1)] ? theme.settings.pages[req._parsedUrl.pathname.slice(1)] : theme.settings.notfound}`, 
        await eval(indexjs.renderdataeval),
        null,
      function (err, str) {
        delete req.session.newaccount;
        if (err) {
          console.log(`[ERROR] An error has occured on path ${req._parsedUrl.pathname}:`);
          console.log(err);
          return res.send("An error has occured while attempting to load this page. Please contact an administrator to fix this.");
        };
        res.status(200);
        res.send(str);
      });
    });
    return;
  };
    const data = await eval(indexjs.renderdataeval)
  ejs.renderFile(
    `./themes/${theme.name}/${theme.settings.pages[req._parsedUrl.pathname.slice(1)] ? theme.settings.pages[req._parsedUrl.pathname.slice(1)] : theme.settings.notfound}`, 
    data,
    null,
  function (err, str) {
    delete req.session.newaccount;
    if (err) {
      console.log(chalk.red(`[ERROR] An error has occured on path ${req._parsedUrl.pathname}:`));
      console.log(err);
      return res.send("An error has occured while attempting to load this page. Please contact an administrator to fix this.");
    };
    res.status(200);
    res.send(str);
  });
});

module.exports.get = function(req) {
  let defaulttheme = JSON.parse(fs.readFileSync("./settings.json")).defaulttheme;
  let tname = getCookie(req, "theme");
  if (!tname || !/^[A-Za-z0-9_-]+$/.test(tname)) tname = "";
  let name = (
    tname ?
      fs.existsSync(`./themes/${tname}`) ?
        tname
      : defaulttheme
    : defaulttheme
  )
  return {
    settings: (
      fs.existsSync(`./themes/${name}/pages.json`) ?
        JSON.parse(fs.readFileSync(`./themes/${name}/pages.json`).toString())
      : defaultthemesettings
    ),
    name: name
  };
};

module.exports.islimited = async function() {
  return cache == true ? false : true;
}

module.exports.ratelimits = async function(length) {
  if (cache == true) return setTimeout(
    indexjs.ratelimits
    , 1
  );
  cache = true;
  setTimeout(
    async function() {
      cache = false;
    }, length * 1000
  )
}

/* Copying the 𝕃𝕒𝕡𝕤𝕦𝕤 repository and claiming as yours or your project will have consequences. Think twice before doing it. */

// Get a cookie.
function getCookie(req, cname) {
  let cookies = req.headers.cookie;
  if (!cookies) return null;
  let name = cname + "=";
  let ca = cookies.split(';');
  for (let i = 0; i < ca.length; i++) {
    let c = ca[i];
    while (c.charAt(0) == ' ') {
      c = c.substring(1);
    }
    if (c.indexOf(name) == 0) {
      return decodeURIComponent(c.substring(name.length, c.length));
    }
  }
  return "";
}

app.get('/download-themes', async (req, res) => {
  try {
    // Check if market is accessible
    const response = await axios.head('https://market.lapsusdevs.tech/', {
      timeout: 5000
    });
    
    // If we get here, market is accessible
    res.json({ marketAccessible: true });
  } catch (error) {
    // Market is not accessible
    res.json({ marketAccessible: false });
  }
});

startTelemetry(settings, introCompleted, db);

if (process.argv.includes('lapsus:setup')) {
  setupLapsus();
}

checkForUpdates();