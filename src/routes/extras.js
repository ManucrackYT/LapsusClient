const settings = require("../../settings.json");
const crypto = require('crypto');
const fetch = require("../lib/fetch");
const { readSettings } = require("../lib/settings");

module.exports.load = async function(app, db) {
  app.get("/panel", async (req, res) => {
    res.redirect(settings.pterodactyl.domain);
  });

  app.get("/regen", async (req, res) => {
    if (!req.session.pterodactyl || !req.session.userinfo) return res.redirect("/login");
    
    let newsettings = readSettings();

    if (newsettings.api.client.allow.regen !== true) return res.send("You cannot regenerate your password currently.");

    let newpassword = makeid(Math.max(8, Number(newsettings.api.client.passwordgenerator["length"]) || 16));

    const response = await fetch(
      settings.pterodactyl.domain + "/api/application/users/" + req.session.pterodactyl.id,
      {
        method: "PATCH",
        headers: {
          'Content-Type': 'application/json',
          "Accept": "application/json",
          "Authorization": `Bearer ${settings.pterodactyl.key}`
        },
        body: JSON.stringify({
          username: req.session.pterodactyl.username,
          email: req.session.pterodactyl.email,
          ...(req.session.pterodactyl.first_name ? { first_name: req.session.pterodactyl.first_name } : {}),
          ...(req.session.pterodactyl.last_name ? { last_name: req.session.pterodactyl.last_name } : {}),
          password: newpassword
        })
      }
    );

    if (!response.ok) {
      console.log("[WEBSITE] Failed to reset a user's panel password:", response.status, await response.text());
      return res.send("Failed to reset your password. Please try again later.");
    }

    req.session.password = newpassword;
    await db.set(`password-${req.session.userinfo.id}`, newpassword);

    res.redirect("/settings?reset=true")
  });
};

function makeid(length) {
  return crypto.randomBytes(Math.ceil(length * 0.75)).toString("base64url").slice(0, length);
}