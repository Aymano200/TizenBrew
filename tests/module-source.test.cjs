const assert = require('node:assert/strict');
const test = require('node:test');
const source = require('../tizenbrew-app/TizenBrew/service-nextgen/service/utils/moduleSource');
const SHA1 = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
const mock = (data, calls) => (url, options) => {
    calls.push(url);
    assert.equal(options.headers['Cache-Control'], 'no-cache');
    return Promise.resolve({ ok: true, json: () => Promise.resolve(data) });
};
test('branch update without a package version change changes every asset URL', async () => {
    const calls = [];
    const a = await source.resolveSource('gh/Aymano200/Yoru@main', mock({sha:SHA1}, calls));
    const b = await source.resolveSource('gh/Aymano200/Yoru@main', mock({sha:SHA2}, calls));
    assert.equal(a, 'gh/Aymano200/Yoru@' + SHA1);
    assert.notEqual(source.assetURL(a, 'app/index.html'), source.assetURL(b, 'app/index.html'));
    assert.notEqual(source.assetURL(a, 'app/style.css'), source.assetURL(b, 'app/style.css'));
    assert.equal(source.assetURL(b, 'app/main.js?cache=1'), 'https://raw.githubusercontent.com/Aymano200/Yoru/'+SHA2+'/app/main.js');
    assert.equal(calls[0], 'https://api.github.com/repos/Aymano200/Yoru/commits/main');
});
test('commit pins do not resolve to a newer revision', async () => {
    const id = 'gh/Aymano200/Yoru@' + SHA1;
    assert.equal(await source.resolveSource(id, () => { throw Error('unexpected fetch'); }), id);
});
test('default GitHub and branch names containing a slash resolve', async () => {
    const calls = [];
    await source.resolveSource('gh/reisxd/TizenBrew', mock({sha:SHA1}, calls));
    await source.resolveSource('gh/reisxd/TizenBrew@feature/test', mock({sha:SHA1}, calls));
    assert.match(calls[0], /commits\/HEAD$/);
    assert.match(calls[1], /commits\/feature%2Ftest$/);
});
test('scoped npm latest and tag resolve through registry', async () => {
    const calls = [];
    const result = await source.resolveSource('npm/@foxreis/tizentube', mock({version:'1.2.3'}, calls));
    assert.equal(result, 'npm/@foxreis/tizentube@1.2.3');
    assert.equal(source.assetURL(result,'dist/index.js'), 'https://cdn.jsdelivr.net/npm/@foxreis/tizentube@1.2.3/dist/index.js');
    assert.match(calls[0], /registry.npmjs.org\/@?%40foxreis%2Ftizentube\/latest$/);
});
test('npm range and exact pin', async () => {
    const calls = [];
    assert.equal(await source.resolveSource('npm/example@^1.0.0', mock({version:'1.5.0'}, calls)), 'npm/example@1.5.0');
    assert.match(calls[0], /data\.jsdelivr\.com/);
    assert.equal(await source.resolveSource('npm/example@1.0.0', () => { throw Error('unexpected fetch'); }), 'npm/example@1.0.0');
});
test('malformed IDs and directory traversal rejected', () => {
    assert.throws(() => source.assetURL('https://example.com','x'));
    assert.throws(() => source.assetURL('gh/foo/bar','../package.json'));
    assert.throws(() => source.assetURL('npm/example','%2e%2e/a'));
    assert.throws(() => source.assetURL('npm/example','a%2fb'));
});
test('HTTP errors reject rather than returning HTML as JavaScript', async () => {
    await assert.rejects(source.fetchAsset('npm/example@1.0.0','index.js', () => Promise.resolve({ok:false,status:404})), /HTTP 404/);
});
test('only immutable resolved identifiers may cache injected script', () => {
    assert.equal(source.immutable('gh/a/b@main'), false);
    assert.equal(source.immutable('gh/a/b@'+SHA1), true);
    assert.equal(source.immutable('npm/@foxreis/tizentube@latest'), false);
    assert.equal(source.immutable('npm/@foxreis/tizentube@1.15.2'), true);
});
