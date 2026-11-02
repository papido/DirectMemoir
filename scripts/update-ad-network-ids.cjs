// Refresh attribution IDs from providers, review the diff, then rebuild iOS.
const fs = require('node:fs');
const sources = [
  'https://docs.unity.com/en-us/grow/levelplay/sdk/react/skadnetwork-id-manager',
  'https://developers.google.com/admob/ios/privacy/strategies',
  'https://dev.mintegral.com/skadnetworkids.json',
];
(async () => {
  const responses = await Promise.all(sources.map(async url => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not fetch attribution IDs from ${url}`);
    const ids = [...new Set((await response.text()).match(/\b[a-z0-9]{10}\.skadnetwork\b/g) || [])];
    if (!ids.length) throw new Error(`No attribution IDs found at ${url}`);
    return ids;
  }));
  const ids = [...new Set(responses.flat())].sort();
  fs.writeFileSync('config/levelplay-skadnetwork-ids.json', JSON.stringify({ sources, ids }, null, 2) + '\n');
  console.log(`Saved ${ids.length} attribution IDs.`);
})().catch(error => { console.error(error.message); process.exitCode = 1; });
