import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// The approved main documents include the inline links. Ignore layout whitespace
// and navigation targets only. Review any wording change before updating these.
it.each([
  [
    'privacy',
    'b9616dbcae058b830a80c1ffb6988364a6447c99a7b3d1fa3c35dc998d59c400',
  ],
  ['terms', '66641700548d2461734ce0a56c4d3521964b057806273f9867522adceea035a6'],
])(
  'preserves the approved %s document and links each heading',
  (page, digest) => {
    const html = readFileSync(
      new URL('../public/' + page + '.html', import.meta.url),
      'utf8',
    );
    const main = html.split('<main>')[1]!.split('</main>')[0]!;
    const content = main
      .replace(/ id="section-\d+"/g, '')
      .trim()
      .replace(/\s+/g, ' ');
    expect(createHash('sha256').update(content).digest('hex')).toBe(digest);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelectorAll('main h1')).toHaveLength(1);
    for (const heading of doc.querySelectorAll('main h2')) {
      expect(
        doc.querySelector('details a[href="#' + heading.id + '"]')?.textContent,
      ).toBe(heading.textContent);
    }
  },
);
