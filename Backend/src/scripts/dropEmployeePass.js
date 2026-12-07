// One-off: remove the old plain-text "portal password" (`Pass`) from every
// employee record. The field was never used to sign anybody in, and while it
// is in the database it still travels with every populated salary.
//
//   npm run db:drop-employee-pass            — shows how many records have it
//   npm run db:drop-employee-pass -- --yes   — removes it
//
// Safe to run more than once.
import mongoose from 'mongoose';
import dns from 'dns';
import dotenv from 'dotenv';

dns.setServers(['8.8.8.8', '8.8.4.4']);
dotenv.config();

const apply = process.argv.includes('--yes');

try {
  await mongoose.connect(process.env.MONGO_URI, { family: 4 });
  const employees = mongoose.connection.collection('employees');
  const count = await employees.countDocuments({ Pass: { $exists: true } });
  process.stdout.write(`${count} employee record(s) still have a Pass field.\n`);

  if (count > 0 && apply) {
    const res = await employees.updateMany({ Pass: { $exists: true } }, { $unset: { Pass: '' } });
    process.stdout.write(`Removed it from ${res.modifiedCount} record(s).\n`);
  } else if (count > 0) {
    process.stdout.write('Nothing changed. Run again with --yes to remove it.\n');
  }
} catch (err) {
  console.error('Failed:', err.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
