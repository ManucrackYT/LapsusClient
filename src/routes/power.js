const settings = require("../../settings.json");
const fetch = require("../lib/fetch");

const POWER_ACTIONS = ["start", "restart", "stop"];

module.exports.load = async function (app, db) {
    async function handlePower(action, req, res) {
        if (!req.session.pterodactyl || !req.session.userinfo || !req.session.pterodactyl.relationships || !req.session.pterodactyl.relationships.servers) return res.redirect("/login");

        const id = req.query.id;
        const user = req.query.user;

        if (typeof id !== "string" || typeof user !== "string" || !id || !user) {
            return res.status(400).json({ "success": false, "message": "Missing or invalid parameters" });
        }

        let check = req.session.pterodactyl.relationships.servers.data.filter(a => a.attributes.identifier == id) || [];
        if (check.length == 0) return res.json({ "success": false, "message": "Unauthorized request" });
        if (user != req.session.userinfo.id) {
            return res.json({ "success": false, "message": "Unauthorized request" });
        }

        try {
            const response = await fetch(`${settings.pterodactyl.domain}/api/client/servers/${id}/power`, {
                method: "POST",
                headers: {
                    "Accept": "application/json",
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${settings.pterodactyl.account_key}`
                },
                body: JSON.stringify({ signal: action })
            });

            if (!response.ok) {
                return res.json({ "success": false, "message": `Failed to ${action} server` });
            }

            return res.json({ "success": true, "message": "Operation success!" });
        } catch (error) {
            return res.json({ "success": false, "message": "Internal server error" });
        }
    }

    for (const action of POWER_ACTIONS) {
        app.get(`/api/servers/${action}`, (req, res) => handlePower(action, req, res));
    }
}
