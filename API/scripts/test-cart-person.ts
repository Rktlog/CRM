// Checks that a cart email greets the person, not the business. Uses made-up names and a fake database answer.
import { prisma } from '../src/lib/prisma';
import { cartPersonName, looksLikeBusiness, firstNames } from '../src/lib/emailTemplates';
let pass = 0, fail = 0;
const ok = (n: string, c: boolean, d = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + d}`); };
async function main() {
  ok('business name is spotted', looksLikeBusiness('J Brown Investment Group Pty Ltd') && looksLikeBusiness('Olive & Fern Kids Pty Ltd'));
  ok('person name is not a business', !looksLikeBusiness('Roneth Jaro') && !looksLikeBusiness('Mia Chen'));
  ok('old behaviour was wrong: business gives "J"', firstNames('J Brown Investment Group Pty Ltd')[0] === 'J');
  let answer: { contact_name: string | null }[] = [{ contact_name: 'Roneth Jaro' }];
  (prisma as any).$queryRaw = async () => answer;
  ok('account contact wins over the cart contact', (await cartPersonName('a@b.test', ['J Brown Investment Group Pty Ltd'])).join() === 'Roneth');
  answer = [];
  ok('no account: business cart contact is not used', (await cartPersonName('a@b.test', ['J Brown Investment Group Pty Ltd'])).length === 0);
  ok('no account: a person cart contact is used', (await cartPersonName('a@b.test', ['Mia Chen'])).join() === 'Mia');
  ok('two people on the account', (await (async () => { answer = [{ contact_name: 'Mia Chen & Tom Hall' }]; return cartPersonName('a@b.test', []); })()).join() === 'Mia,Tom');
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
}
main();
