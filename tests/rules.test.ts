// Runs the rule tests of a real project: https://github.com/faizalam70806/D365FO-Vendor-Delivery-Management
// The X++ of that project has not been compiled in Dynamics 365 yet, so this shows that the playground
// understands real files, not that both give the same results. The test only reads the files.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeEnumFile } from '../src/engine/enums.ts';
import { run } from './helpers.ts';

const PROJECT = process.env.VENDOR_PROJECT ?? join(homedir(), 'Projects/D365FO-Vendor-Delivery-Management');
const METADATA = join(PROJECT, 'Metadata');

/** Needs the security of menus, which the playground does not have. */
const LEFT_OUT = 'testResolutionClosureAndAudit';

function read(model: string, kind: string, name: string): string {
  return readFileSync(join(METADATA, model, model, kind, `${name}.xml`), 'utf8');
}

/** Puts the parts of a class file together, as an editor shows them. */
function classText(xml: string): string {
  const text = (part: string): string => /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(part)?.[1] ?? '';
  const declaration = text(/<Declaration>[\s\S]*?<\/Declaration>/.exec(xml)![0]);
  const methods = [...xml.matchAll(/<Method>[\s\S]*?<Name>(\w+)<\/Name>[\s\S]*?<\/Method>/g)].filter((m) => m[1] !== LEFT_OUT).map((m) => text(m[0]));
  return `${declaration.trimEnd().replace(/\}$/, '')}${methods.join('\n')}}\n`;
}

function enumText(xml: string): string {
  const value = (part: string, tag: string): string | undefined => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(part)?.[1];
  const elements = [...xml.matchAll(/<AxEnumValue>[\s\S]*?<\/AxEnumValue>/g)].map(([part], i) => {
    const name = value(part, 'Name')!;
    return { name, label: name, value: Number(value(part, 'Value') ?? i) };
  });
  return writeEnumFile({ extensible: /<IsExtensible>true/i.test(xml), elements });
}

test('the rule tests of the vendor project pass', { skip: existsSync(METADATA) ? false : 'The vendor project is a repository of its own and is not on this computer.' }, () => {
  const main = 'FAZDeliveryManagement';
  const { errors, failure, log } = run(classText(read('FAZDeliveryManagementTests', 'AxClass', 'FAZDeliveryRulesTest')), {
    FAZDeliveryRules: classText(read(main, 'AxClass', 'FAZDeliveryRules')),
    'FAZDeliveryStatus.enum': enumText(read(main, 'AxEnum', 'FAZDeliveryStatus')),
    'FAZDeliverySeverity.enum': enumText(read(main, 'AxEnum', 'FAZDeliverySeverity')),
  });
  assert.deepEqual([errors, failure], [[], undefined]);
  assert.deepEqual(log, [
    'testConfirmedDateWins passed', 'testOpenQuantityAndCutoff passed', 'testSeverityBoundaries passed', 'testMissedPromise passed', 'testPolicy passed',
    'testClosedAndResolvedAreInactive passed', '6 of 6 tests passed',
  ]);
});
