// TizenBrew Plus: revision-aware module loading, modified 2026-12-29.
// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const fetch = require('node-fetch');
const CDN = 'https://cdn.jsdelivr.net/';
const options = { timeout: 12000, headers: { 'Cache-Control': 'no-cache', 'User-Agent': 'TizenBrew-Plus/1.0', 'Pragma': 'no-cache' } };
function parse(id) {
    const gh = /^gh\/([\w.-]+)\/([\w.-]+)(?:@([\w./-]+))?$/.exec(id);
    if (gh && gh[1] !== '.' && gh[1] !== '..' && gh[2] !== '.' && gh[2] !== '..') {
        return { type: 'gh', name: gh[1] + '/' + gh[2], ref: gh[3] || 'HEAD' };
    }
    const npm = /^npm\/((?:@[\w.-]+\/)?[\w.-]+)(?:@([\w.*+~^<>=| -]+))?$/.exec(id);
    if (npm && npm[1].split('/').every(p => p !== '.' && p !== '..')) {
        return { type: 'npm', name: npm[1], ref: npm[2] || 'latest' };
    }
    throw new Error('Invalid module identifier: ' + id);
}
function checked(url, request) {
    return (request || fetch)(url, options).then(res => {
        if (!res.ok) {
            const error = new Error('HTTP ' + res.status + ': ' + url);
            error.status = res.status;
            throw error;
        }
        return res;
    });
}
function resolveSource(id, request) {
    const p = parse(id);
    if (p.type === 'gh') {
        if (/^[a-f0-9]{40}$/i.test(p.ref)) return Promise.resolve('gh/' + p.name + '@' + p.ref);
        return checked('https://api.github.com/repos/' + p.name + '/commits/' + encodeURIComponent(p.ref), request)
            .then(res => res.json()).then(data => {
                if (!/^[a-f0-9]{40}$/i.test(data.sha || '')) throw new Error('Invalid GitHub revision');
                return 'gh/' + p.name + '@' + data.sha;
            });
    }
    const exact = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
    if (exact.test(p.ref)) return Promise.resolve('npm/' + p.name + '@' + p.ref);
    // Registry dist-tags are authoritative; semver ranges use jsDelivr's resolver.
    const tag = /^[\w][\w.-]*$/.test(p.ref) && !/^[0-9]/.test(p.ref);
    const endpoint = tag
        ? 'https://registry.npmjs.org/' + encodeURIComponent(p.name) + '/' + encodeURIComponent(p.ref)
        : 'https://data.jsdelivr.com/v1/package/resolve/npm/' + p.name + '@' + encodeURIComponent(p.ref);
    return checked(endpoint, request).then(res => res.json()).then(data => {
        if (!exact.test(data.version || '')) throw new Error('Invalid npm revision');
        return 'npm/' + p.name + '@' + data.version;
    });
}
function assetURL(source, file) {
    const p = parse(source);
    const pathname = file.split('?')[0];
    if (!pathname || pathname.split('/').some(part => {
        const decoded = decodeURIComponent(part);
        return decoded === '..' || /[\\/\x00-\x1f]/.test(decoded);
    })) throw new Error('Invalid module path');
    const encodedPath = pathname.split('/').map(part => encodeURIComponent(decodeURIComponent(part))).join('/');
    // Pinned GitHub snapshots use raw GitHub; npm versions use jsDelivr.
    if (p.type === 'gh' && /^[a-f0-9]{40}$/i.test(p.ref)) {
        return 'https://raw.githubusercontent.com/' + p.name + '/' + p.ref + '/' + encodedPath;
    }
    const suffix = source.slice((p.type + '/' + p.name).length);
    return CDN + p.type + '/' + p.name + (suffix ? '@' + encodeURIComponent(p.ref) : '') + '/' + encodedPath;
}
function fetchAsset(source, file, request) {
    return checked(assetURL(source, file), request);
}
function immutable(source) {
    if (!source) return false;
    const p = parse(source);
    return p.type === 'gh' ? /^[a-f0-9]{40}$/i.test(p.ref) : /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(p.ref);
}
module.exports = { parse, resolveSource, assetURL, fetchAsset, immutable };
