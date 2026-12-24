// Runs the rule tests of a real project: https://github.com/faizalam70806/D365FO-Vendor-Delivery-Management
// The X++ of that project has not been compiled in Dynamics 365 yet, so this shows that the playground
// understands real files, not that both give the same results. The test only reads the files.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readModel } from '../src/store/fo-files.ts';
import { run } from './helpers.ts';

const PROJECT = process.env.VENDOR_PROJECT ?? join(homedir(), 'Projects/D365FO-Vendor-Delivery-Management');
const METADATA = join(PROJECT, 'Metadata');

/** Needs the security of menus, which the playground does not have. */
const LEFT_OUT = 'testResolutionClosureAndAudit';

/** Brings a file in the way the page does. */
function read(model: string, kind: string, name: string): string {
  const path = join(model, model, kind, `${name}.xml`);
  const xml = readFileSync(join(METADATA, path), 'utf8').replace(new RegExp(`<Method>\\s*<Name>${LEFT_OUT}</Name>[\\s\\S]*?</Method>`), '');
  return readModel([{ path, bytes: new TextEncoder().encode(xml) }]).files[0].text;
}

test('the rule tests of the vendor project pass', { skip: existsSync(METADATA) ? false : 'The vendor project is a repository of its own and is not on this computer.' }, () => {
  const main = 'FAZDeliveryManagement';
  const { errors, failure, log } = run(read('FAZDeliveryManagementTests', 'AxClass', 'FAZDeliveryRulesTest'), {
    FAZDeliveryRules: read(main, 'AxClass', 'FAZDeliveryRules'),
    'FAZDeliveryStatus.enum': read(main, 'AxEnum', 'FAZDeliveryStatus'),
    'FAZDeliverySeverity.enum': read(main, 'AxEnum', 'FAZDeliverySeverity'),
  });
  assert.deepEqual([errors, failure], [[], undefined]);
  assert.deepEqual(log, [
    'testConfirmedDateWins passed', 'testOpenQuantityAndCutoff passed', 'testSeverityBoundaries passed', 'testMissedPromise passed', 'testPolicy passed',
    'testClosedAndResolvedAreInactive passed', '6 of 6 tests passed',
  ]);
});
