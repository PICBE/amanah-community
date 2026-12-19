/* Sonda de maquetación: mide desbordes horizontales y textos recortados.
 *
 * Uso:
 *   CHROME=/opt/hefesto/navegador/chromium-1259/chrome-linux-arm64/chrome \
 *   node tests/e2e/sonda-maquetacion.mjs [url]
 *
 * No es una prueba de regresión con aserciones duras: solo informa. Sirve para
 * revisar la vista de invitado (public/index.html) en anchos de móvil reales.
 */
import puppeteer from 'puppeteer-core';

const URL_OBJETIVO = process.argv[2] || 'file:///projects/amanah-Community/public/index.html';
const CHROME = process.env.CHROME;
if (!CHROME) {
  console.error('Setel CHROME=/path/ke/chrome');
  process.exit(2);
}

const ANCHOS = [320, 360, 390, 414, 768, 1280];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

try {
  for (const ancho of ANCHOS) {
    const page = await browser.newPage();
    await page.setViewport({ width: ancho, height: 844 });
    await page.goto(URL_OBJETIVO, { waitUntil: 'networkidle2' });

    const r = await page.evaluate(() => {
      const fuera = [];
      const recortados = [];
      for (const el of document.querySelectorAll('body *')) {
        const b = el.getBoundingClientRect();
        if (b.width === 0 || b.height === 0) continue;
        if (b.right > window.innerWidth + 0.5 || b.left < -0.5) {
          fuera.push({
            el: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '.' + String(el.className).split(' ')[0]),
            left: +b.left.toFixed(1),
            right: +b.right.toFixed(1)
          });
        }
        // El span .visually-hidden se recorta a propósito (solo lo lee el lector
        // de pantalla): contarlo sería un falso positivo en cada medición.
        if (el.closest('.visually-hidden')) continue;
        const st = getComputedStyle(el);
        const esTexto = el.children.length === 0 && (el.textContent || '').trim().length > 0;
        if (esTexto && (st.overflow === 'hidden' || st.textOverflow === 'ellipsis')) {
          if (el.scrollWidth > el.clientWidth + 1) {
            recortados.push({ el: el.tagName.toLowerCase(), texto: el.textContent.trim().slice(0, 40) });
          }
        }
      }
      return {
        scrollW: document.documentElement.scrollWidth,
        hayScrollX: document.documentElement.scrollWidth > window.innerWidth + 0.5,
        fuera: fuera.slice(0, 10),
        recortados: recortados.slice(0, 10)
      };
    });

    const veredicto = r.hayScrollX || r.fuera.length ? 'REVISAR' : 'ok';
    console.log(`\n[${ancho}px] ${veredicto} scrollWidth=${r.scrollW}`);
    if (r.fuera.length) console.log('  fuera:', JSON.stringify(r.fuera));
    if (r.recortados.length) console.log('  recortados:', JSON.stringify(r.recortados));
    await page.close();
  }
} finally {
  await browser.close();
}
