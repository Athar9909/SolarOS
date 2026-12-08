// Generates fictional files the presenter uploads during the client demo (npm run demo-files).
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../lib/config.js';
import { minimalPdf, samplePng } from './samplefiles.js';

const dir = path.join(REPO_ROOT, 'demo-files');
fs.mkdirSync(dir, { recursive: true });

fs.writeFileSync(
  path.join(dir, 'sample-electricity-bill.pdf'),
  minimalPdf('Electricity Bill - SAMPLE', [
    'Distribution company: Demo Power Distribution Ltd (fictional)',
    'Consumer name: Demo Customer A',
    'Consumer no: DEMO-0000-1234',
    'Billing month: November 2026',
    'Units consumed: 412 kWh',
    'Sanctioned load: 3 kW',
    'Amount payable: Rs. 3,480.00',
    '',
    'This bill is entirely fictional and generated for a software demo.',
  ]),
);
fs.writeFileSync(
  path.join(dir, 'sample-installation-certificate.pdf'),
  minimalPdf('Installation Completion Certificate - SAMPLE', [
    'Customer: Demo Customer A',
    'System: 3 kW on-grid rooftop (demo)',
    'Panels: 6 x 545 Wp mono PERC (demo spec)',
    'Inverter: 3 kW on-grid string inverter',
    'Commissioned and tested: Yes',
    'Customer acknowledgement: Signed (sample)',
    '',
    'Fictional document generated for a software demo.',
  ]),
);
fs.writeFileSync(path.join(dir, 'sample-rooftop-photo.png'), samplePng());
fs.writeFileSync(path.join(dir, 'sample-payment-proof.pdf'), minimalPdf('Payment Advice - SAMPLE', ['UPI transfer: Rs. 54,000.00', 'Reference: UPI-DEMO-0001', 'Fictional document for a software demo.']));
fs.writeFileSync(path.join(dir, 'blocked-example.exe'), 'MZ this is not a real executable — used to demonstrate upload rejection');

console.log(`Demo files written to ${dir}`);
