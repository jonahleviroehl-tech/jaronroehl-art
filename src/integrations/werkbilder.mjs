// @ts-check
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';

/**
 * Erzeugt für jedes Werk in artworks.json WebP-Fassungen der Bilder:
 *   public/walk/<id>-s.webp   lange Seite  640 px (Fernsicht, Übersicht)
 *   public/walk/<id>-l.webp   lange Seite 1616 px (vor dem Bild stehend)
 *   public/walk/<id>-d1.webp  weitere Aufnahmen (d1, d2 …), lange Seite 1200 px
 * Vorhandene Dateien bleiben liegen. Bei einem Bildtausch die alte Datei löschen.
 */
const MAIN = { s: [640, 74], l: [1616, 88] };
const DETAIL = [1200, 82];

export async function buildWalkImages(root) {
  const works = JSON.parse(readFileSync(path.join(root, 'src/data/artworks.json'), 'utf8'));
  const out = path.join(root, 'public/walk');
  mkdirSync(out, { recursive: true });

  const list = works.flatMap((work) => [
    ...Object.entries(MAIN).map(([key, size]) => [work, key, work.images[0], size]),
    ...work.images.slice(1).map((image, i) => [work, `d${i + 1}`, image, DETAIL]),
  ]);
  const jobs = list.map(async ([work, key, image, [edge, quality]]) => {
    const target = path.join(out, `${work.id}-${key}.webp`);
    if (existsSync(target)) return 0;
    await sharp(path.join(root, 'public/images', work.folder, image))
      .rotate() // EXIF-Ausrichtung einrechnen
      .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality, effort: 5, smartSubsample: true })
      .toFile(target);
    return 1;
  });
  return (await Promise.all(jobs)).reduce((a, b) => a + b, 0);
}

/** @returns {import('astro').AstroIntegration} */
export default function werkbilder() {
  return {
    name: 'werkbilder',
    hooks: {
      'astro:config:setup': async ({ config, logger }) => {
        const count = await buildWalkImages(fileURLToPath(config.root));
        if (count) logger.info(`${count} Bildfassungen für den Rundgang erzeugt`);
      },
    },
  };
}
