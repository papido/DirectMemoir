const fs = require('node:fs');
const path = require('node:path');
const documents = require('../src/constants/legalDocuments.json');
const root = path.resolve(__dirname, '../privacy-policy');
const escape = value => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const linkEmail = value => escape(value).replaceAll('fauzankamadev@gmail.com', '<a href="mailto:fauzankamadev@gmail.com">fauzankamadev@gmail.com</a>');
for (const [key, directory] of [['terms', 'terms'], ['ip', 'copyright']]) {
  const doc = documents[key];
  const sections = doc.sections.map(section => `<section><h2>${escape(section.title)}</h2>${section.paragraphs.map(text => `<p>${linkEmail(text)}</p>`).join('\n')}</section>`).join('\n');
  const providers = key === 'terms' ? '<section><h2>Provider and model terms</h2><ul><li><a href="https://fal.ai/legal/terms-of-service">fal Terms of Service</a> and <a href="https://fal.ai/legal/api-services">API terms</a></li><li><a href="https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE">MiniMax H3 license and acceptable use policy</a></li><li><a href="https://huggingface.co/black-forest-labs/FLUX.1-schnell">FLUX.1 schnell model and license</a></li></ul></section>' : '<section><h2>Contact</h2><p><a href="mailto:fauzankamadev@gmail.com?subject=DirectMemoir%20IP%20complaint">Email an IP complaint</a>. No account or crew membership is required.</p></section>';
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="${escape(doc.title)} for DirectMemoir"><title>${escape(doc.title)} | DirectMemoir</title><link rel="stylesheet" href="../legal.css"></head>
<body><main><nav aria-label="Legal documents"><a href="../">Privacy Policy</a><a href="../terms/">Terms of Service</a><a href="../copyright/">Copyright &amp; IP Policy</a><a href="../delete-account/">Request Account Deletion</a></nav><h1>DirectMemoir — ${escape(doc.title)}</h1><p class="meta">Updated ${escape(doc.updated)}</p>${sections}${providers}<footer>© 2026 DirectMemoir. Contact: <a href="mailto:fauzankamadev@gmail.com">fauzankamadev@gmail.com</a></footer></main></body></html>\n`;
  fs.mkdirSync(path.join(root, directory), { recursive: true });
  fs.writeFileSync(path.join(root, directory, 'index.html'), html);
  console.log(`Generated privacy-policy/${directory}/index.html`);
}
