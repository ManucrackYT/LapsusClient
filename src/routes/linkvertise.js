const settings = require('../../settings.json')
const axios = require('axios');
const crypto = require('crypto');

function isTrustedSiteReferer(value, req) {
    try {
        const referer = new URL(value);
        if (req.headers.host && referer.host === req.headers.host) return true;
        const site = new URL(settings.api.client.oauth2.link || settings.main_web);
        return referer.host === site.host;
    } catch (error) {
        return false;
    }
}

module.exports.load = async function (app, db) {

    const lvcodes = {}
    const cooldowns = {}

    app.get('/lv/gen', async (req, res) => {
        const captcha = req.query['g-recaptcha-response'];
        if (!captcha) return res.send("Please complete the CAPTCHA first.");
    
        const verifyParams = new URLSearchParams({
            secret: settings.recaptcha.secret,
            response: String(captcha)
        });
        const { data } = await axios.post(
            "https://www.google.com/recaptcha/api/siteverify",
            verifyParams.toString(),
            { headers: { "Content-Type": "application/x-www-form-urlencoded" } }
        );
    
        if (!data.success) {
            return res.send("CAPTCHA verification failed. Try again.");
        }
        if (!req.session.pterodactyl) return res.redirect("/login");
    
        const userId = req.session.userinfo.id;
        const now = Date.now();
    
        // Check if cooldown is still active
        if (cooldowns[userId] && cooldowns[userId] > now) {
            return res.redirect(`/lv`);
        } else {
            delete cooldowns[userId];
        }
    
        // Check if daily limit has been reached
        const dailyTotal = await db.get(`dailylinkvertise-${userId}`);
        if (dailyTotal && dailyTotal >= settings.linkvertise.dailyLimit) {
            return res.redirect(`/lv?err=REACHEDDAILYLIMIT`);
        }
    
        // Validate referer
        let referer = req.headers.referer;
        if (!referer || !isTrustedSiteReferer(referer, req)) return res.send('An error occurred with your browser!');
        referer = referer.toLowerCase().split('?')[0];
        if (!referer.endsWith('/lv') && !referer.endsWith('/lv/')) {
            return res.send('An error occurred with your browser!');
        }
        if (!referer.endsWith('/')) referer += '/';
    
        // Generate link and store session code
        const code = makeid(12);
        const lvurl = linkvertise(settings.linkvertise.userid, referer + `redeem/${code}`);
    
        lvcodes[userId] = {
            code,
            user: userId,
            generated: now
        };
    
        return res.redirect(lvurl);
    });
    

    app.get(`/lv/redeem/:code`, async (req, res) => {
        if (!req.session.pterodactyl) return res.redirect("/");

        if (cooldowns[req.session.userinfo.id] && cooldowns[req.session.userinfo.id] > Date.now()) {
            return res.redirect(`/lv`)
        } else if (cooldowns[req.session.userinfo.id]) {
            delete cooldowns[req.session.userinfo.id]
        }


        const code = req.params.code
        if (!code) return res.send('An error occured with your browser!')
        if (!req.headers.referer || !req.headers.referer.includes('linkvertise.com')) return res.send('<p>Hmm... our systems detected something weird! Please make sure you are not using an ad blocker or a linkvertise bypasser.</p> <img src="https://tr.rbxcdn.com/997776fdf5a04f499ccd2b753ea605c3/420/420/Hat/Webp" alt="cat" height="600">')

        const usercode = lvcodes[req.session.userinfo.id]
        if (!usercode) return res.redirect(`/lv`)
        if (usercode.code !== code) return res.redirect(`/lv`)
        delete lvcodes[req.session.userinfo.id]

        // Checking at least the minimum allowed time passed between generation and completion
        if (((Date.now() - usercode.generated) / 1000) < settings.linkvertise.minTimeToComplete) {
            return res.send('<p>Hmm... our systems detected something weird! Please make sure you are not using an ad blocker or a linkvertise bypasser. <a href="/lv">Generate another link</a></p> <img src="https://tr.rbxcdn.com/997776fdf5a04f499ccd2b753ea605c3/420/420/Hat/Webp" alt="cat" height="600">')
        }

        cooldowns[req.session.userinfo.id] = Date.now() + (settings.linkvertise.cooldown * 1000)

        // Adding to daily total
        const dailyTotal = await db.get(`dailylinkvertise-${req.session.userinfo.id}`)
        if (dailyTotal && dailyTotal >= settings.linkvertise.dailyLimit) {
            return res.redirect(`/lv?err=REACHEDDAILYLIMIT`)
        }
        const newDailyTotal = (Number(dailyTotal) || 0) + 1
        await db.set(`dailylinkvertise-${req.session.userinfo.id}`, newDailyTotal)
        if (newDailyTotal >= settings.linkvertise.dailyLimit) {
            await db.set(`lvlimitdate-${req.session.userinfo.id}`, Date.now(), 43200000)
        }

        // Adding coins
        const coins = Number(await db.get(`coins-${req.session.userinfo.id}`)) || 0
        const newCoins = Math.min(coins + (Number(settings.linkvertise.coins) || 0), 999999999999999)
        await db.set(`coins-${req.session.userinfo.id}`, newCoins)

        res.redirect(`/lv?success=true`)
    })
    
    app.get(`/api/lvcooldown`, async (req, res) => {
        if (!req.session.pterodactyl) return res.json({ error: true, message: 'Not logged in' })

        const limitTimestamp = await db.get(`lvlimitdate-${req.session.userinfo.id}`)
        if (limitTimestamp) {
            if ((limitTimestamp + 43200000) < Date.now()) {
                db.delete(`dailylinkvertise-${req.session.userinfo.id}`)
                await db.delete(`lvlimitdate-${req.session.userinfo.id}`)
            } else {
                return res.json({ dailyLimit: true, readable: msToHoursAndMinutes((limitTimestamp + 43200000) - Date.now()) })
            }
        }

        if (cooldowns[req.session.userinfo.id] && cooldowns[req.session.userinfo.id] < Date.now()) {
            delete cooldowns[req.session.userinfo.id]
        }

        return res.json({ cooldown: cooldowns[req.session.userinfo.id] ?? null })
    })

    // Removing codes that have expired and cooldowns that are no longer applicable
    setInterval(() => {
        for (const code of Object.values(lvcodes)) {
            if (((Date.now() - code.generated) / 1000) > settings.linkvertise.timeToExpire) {
                delete lvcodes[code.user]
            }
        }

        for (const user of Object.keys(cooldowns)) {
            const cooldown = cooldowns[user]
            if (cooldown < Date.now()) delete cooldowns[user]
        }
    }, 10000)

}

function linkvertise(userid, link) {
    var base_url = `https://link-to.net/${userid}/${Math.random() * 1000}/dynamic`;
    var href = base_url + "?r=" + btoa(encodeURI(link));
    return href;
}

function btoa(str) {
    var buffer;

    if (str instanceof Buffer) {
        buffer = str;
    } else {
        buffer = Buffer.from(str.toString(), "binary");
    }
    return buffer.toString("base64");
}

function makeid(length) {
    return crypto.randomBytes(Math.ceil(length * 0.75)).toString("base64url").slice(0, length);
}

function msToHoursAndMinutes(ms) {
    const msInHour = 3600000
    const msInMinute = 60000

    const hours = Math.floor(ms / msInHour)
    const minutes = Math.round((ms - (hours * msInHour)) / msInMinute * 100) / 100

    let pluralHours = `s`
    if (hours === 1) {
        pluralHours = ``
    }
    let pluralMinutes = `s`
    if (minutes === 1) {
        pluralMinutes = ``
    }

    return `${hours} hour${pluralHours} and ${minutes} minute${pluralMinutes}`
}
