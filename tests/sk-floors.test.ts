/**
 * Gate 2 decision 3: openai's floor is the first 4.x that numbers its retries. Fail-open goes direct only on a
 * request's first attempt (x-stainless-retry-count absent or 0); an openai that does not send the header makes every
 * retry look like a first attempt. openai-node's CHANGELOG: "## 4.63.0 (2024-09-20) ... **client:** send retry count
 * header ([#1087](https://github.com/openai/openai-node/issues/1087)) ([7bcebc0](...))".
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pkg = require('../package.json');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const lock = require('../package-lock.json');

const floor = (range: string) => range.replace(/^[\^~>=\s]+/, '').split('.').map(Number);
const atLeast = (v: number[], w: number[]) => {
  for (let i = 0; i < 3; i++) if ((v[i] ?? 0) !== w[i]) return (v[i] ?? 0) > w[i];
  return true;
};

test('package.json asks for openai 4.63.0 or later, within 4.x, and the lock says the same', () => {
  const range: string = pkg.dependencies.openai;
  expect(range.startsWith('^4.')).toBe(true);
  expect(atLeast(floor(range), [4, 63, 0])).toBe(true);
  expect(lock.packages[''].dependencies.openai).toBe(range);
  expect(atLeast(lock.packages['node_modules/openai'].version.split('.').map(Number), [4, 63, 0])).toBe(true);
});
