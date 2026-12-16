const fetch = require("./fetch")

module.exports = (key, db, ip) => {
    return new Promise(async resolve => {
        let ipcache = await db.get(`vpncheckcache-${ip}`)
        let vpncheck = null
        if (!ipcache) {
            vpncheck = await(await fetch(`https://proxycheck.io/v2/${encodeURIComponent(ip)}?key=${encodeURIComponent(key)}&vpn=1`)).json().catch(() => { })
        }
        if (ipcache || (vpncheck && vpncheck[ip])) {
            if (!ipcache) ipcache = vpncheck[ip].proxy
            await db.set(`vpncheckcache-${ip}`, ipcache, 172800000)
            return resolve(ipcache === "yes")
        } else return resolve(false)
    })
}
