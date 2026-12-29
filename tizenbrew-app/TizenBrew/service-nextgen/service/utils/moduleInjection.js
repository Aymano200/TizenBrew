'use strict';

// Preload the exact revision before acknowledging navigation. Keep the normal
// Runtime injection path for modules (including TizenTube) that do not request
// document-start injection.
module.exports = function createInjection(client, fetchAsset, immutable) {
    const cache = new Map();
    let active = null;
    let registered = null;

    client.on('Runtime.executionContextCreated', msg => {
        if (!active || active.documentStart || !msg.context) return;
        if (msg.context.auxData && msg.context.auxData.isDefault === false) return;
        const script = active;
        const contextId = msg.context.id;
        if (script.contexts.has(contextId)) return;
        script.contexts.add(contextId);
        function failed(error) {
            const message = 'TizenBrew: failed to execute ' + script.name + ': ' + error.message;
            console.error(message);
            client.Runtime.evaluate({expression: 'alert(' + JSON.stringify(message) + ')', contextId}).catch(() => {});
        }
        client.Runtime.evaluate({expression: script.code, contextId}).then(result => {
            if (result && (result.exceptionDetails || result.wasThrown)) {
                failed(new Error((result.exceptionDetails && result.exceptionDetails.text) || 'JavaScript exception'));
            }
        }).catch(failed);
    });
    client.on('Runtime.executionContextDestroyed', msg => {
        if (active) active.contexts.delete(msg.executionContextId);
    });
    client.on('Runtime.executionContextsCleared', () => {
        if (active) active.contexts.clear();
    });
    const ready = Promise.all([client.Runtime.enable(), client.Debugger.enable()]);

    function prepare(mdl) {
        return ready.then(() => {
            active = null;
            if (!registered) return;
            return client.Page.removeScriptToEvaluateOnNewDocument({identifier: registered}).then(() => {
                registered = null;
            });
        }).then(() => {
            if (mdl.packageType !== 'mods') return;
            if (!mdl.mainFile) throw new Error('Missing module main script: ' + mdl.fullName);
            const source = mdl.resolvedSource || mdl.fullName;
            const key = source + '/' + mdl.mainFile;
            const pinned = immutable(source);
            const cached = pinned && cache.get(key);
            return (cached ? Promise.resolve(cached) : Promise.resolve().then(() => fetchAsset(source, mdl.mainFile)).then(res => res.text())).then(code => {
                if (!code || !code.trim()) throw new Error('Empty module script: ' + mdl.fullName);
                if (pinned && !cached) {
                    if (cache.size >= 16) cache.delete(cache.keys().next().value);
                    cache.set(key, code);
                }
                if (mdl.evaluateScriptOnDocumentStart) {
                    return client.Page.addScriptToEvaluateOnNewDocument({source: code}).then(result => {
                        if (!result || !result.identifier) throw new Error('Debugger did not register module script');
                        registered = result.identifier;
                    });
                }
                active = {name: mdl.fullName, code, documentStart: false, contexts: new Set()};
            });
        });
    }
    return {ready, prepare};
};
