/* Toma capturas de una página en varios anchos (para revisar a ojo).
 *
 * Uso:
 *   CHROME=... node tests/e2e/capturas-anchos.mjs [url] [prefijo]
 */
import puppeteer from 'puppeteer-core';

const URL_OBJETIVO = process.argv[2] || 'file:///projects/amanah-Community/public/index.html';
const PREFIJO = process.argv[3] || '.hefesto/capturas/ancho';
const CHROME = process.env.CHROME;
if (!CHROME) {
  console.error('Setel CHROME=/path/ke/chrome');
  process.exit(2);
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

try {
  for (const ancho of [320, 360, 390]) {
    const page = await browser.newPage();
    await page.setViewport({ width: ancho, height: 700 });
    await page.goto(URL_OBJETIVO, { waitUntil: 'networkidle2' });
    const ruta = `${PREFIJO}-${ancho}.png`;
    await page.screenshot({ path: ruta });
    console.log('->', ruta);
    await page.close();
  }
} finally {
  await browser.close();
}
