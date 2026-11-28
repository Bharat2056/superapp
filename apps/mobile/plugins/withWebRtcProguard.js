const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

module.exports = function withWebRtcProguard(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const proguardPath = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'proguard-rules.pro',
      );
      const rule = [
        '-keep class org.webrtc.** { *; }',
        '-dontwarn org.webrtc.Dav1dDecoder**',
      ].join('\n');

      fs.mkdirSync(path.dirname(proguardPath), { recursive: true });
      const existing = fs.existsSync(proguardPath)
        ? fs.readFileSync(proguardPath, 'utf8')
        : '';
      if (!existing.includes('org.webrtc.Dav1dDecoder')) {
        fs.writeFileSync(proguardPath, `${existing}\n${rule}\n`, 'utf8');
      }
      return cfg;
    },
  ]);
};