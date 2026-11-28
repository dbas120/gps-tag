// expo-nearby-connections overwrites NSBonjourServices with a single entry; this runs after it
// and merges in every service the app needs (Multipeer tcp/udp + the LAN game service).
const { withInfoPlist } = require('expo/config-plugins');

module.exports = function withBonjourServices(config, { services = [] } = {}) {
  return withInfoPlist(config, (c) => {
    const existing = Array.isArray(c.modResults.NSBonjourServices) ? c.modResults.NSBonjourServices : [];
    c.modResults.NSBonjourServices = [...new Set([...existing, ...services])];
    return c;
  });
};
