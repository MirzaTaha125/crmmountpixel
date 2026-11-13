import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(__dirname, 'assets');

/**
 * Mount Pixels: the company everybody on the payroll actually works for.
 *
 * Clients are billed under whichever brand sold the work, so an invoice takes
 * its identity from the invoice's own brand snapshot. Staff documents do not
 * work that way — there is one employer, and a payslip that changed its
 * letterhead depending on which brand record happened to be first in the list
 * would be wrong rather than merely inconsistent.
 *
 * These are the details from the old app's payslip, which is the version
 * people have been receiving.
 */
export const HOUSE = {
  name: 'Mount Pixels',
  tagline: 'CREATIVE  |  MARKETING  |  SOLUTIONS',
  accent: '#EF275A',
  website: 'www.mountpixels.com',
  email: 'contact@mountpixels.com',
  phones: '+92 21 34544556  ·  +92 21 34539767',
  address: 'No. 206, Marine Faisal, Block 6, Nursery, Shahra-e-Faisal, Karachi, Pakistan',
};

/** The logo as a file pdfkit can embed, or null if it has gone missing. */
export function houseLogo() {
  const file = path.join(ASSETS, 'mountpixels.png');
  try {
    return fs.existsSync(file) ? file : null;
  } catch {
    return null;
  }
}

/** The standing footer lines for a staff document. */
export const houseContact = () => [
  `${HOUSE.website}   ·   ${HOUSE.phones}   ·   ${HOUSE.email}`,
  HOUSE.address,
];
