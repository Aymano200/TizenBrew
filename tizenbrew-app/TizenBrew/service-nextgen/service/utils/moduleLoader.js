const { readConfig } = require('./configuration.js');
const { resolveSource, fetchAsset } = require('./moduleSource.js');
const lastGood = new Map();

function loadModules(only) {
    const config = readConfig();
    const modules = config.modules.filter(module => !only || module === only);
    for (const key of lastGood.keys()) { if (config.modules.indexOf(key) === -1) lastGood.delete(key); }

    const modulePromises = modules.map(module => {
        let source;
        return Promise.resolve().then(() => resolveSource(module)).catch(error => {
            console.warn("Revision resolution failed for " + module + ": " + error.message);
            if (lastGood.has(module)) throw error;
            return module; // compatibility fallback for an initial offline/limited resolution
        }).then(resolved => {
            source = resolved;
            return fetchAsset(source, "package.json");
        }).then(res => res.json())
            .then(moduleJson => {
                let moduleData;
                const splitData = [
                    module.substring(0, module.indexOf('/')),
                    module.substring(module.indexOf('/') + 1)
                ];
                const moduleMetadata = {
                    name: splitData[1],
                    type: splitData[0]
                }
                if (moduleJson.packageType === 'app') {
                    moduleData = {
                        fullName: module,
                        resolvedSource: source,
                        appName: moduleJson.appName,
                        version: moduleJson.version,
                        name: moduleMetadata.name,
                        appPath: `http://127.0.0.1:8081/module/${encodeURIComponent(source)}/${moduleJson.appPath.replace(/^\/+/, "")}`,
                        keys: moduleJson.keys ? moduleJson.keys : [],
                        moduleType: moduleMetadata.type,
                        packageType: moduleJson.packageType,
                        description: moduleJson.description,
                        serviceFile: moduleJson.serviceFile
                    }
                } else if (moduleJson.packageType === 'mods') {
                    moduleData = {
                        fullName: module,
                        resolvedSource: source,
                        appName: moduleJson.appName,
                        version: moduleJson.version,
                        name: moduleMetadata.name,
                        appPath: moduleJson.websiteURL,
                        keys: moduleJson.keys ? moduleJson.keys : [],
                        moduleType: moduleMetadata.type,
                        packageType: moduleJson.packageType,
                        description: moduleJson.description,
                        serviceFile: moduleJson.serviceFile,
                        tizenAppId: moduleJson.tizenAppId,
                        mainFile: moduleJson.main,
                        evaluateScriptOnDocumentStart: moduleJson.evaluateScriptOnDocumentStart
                    }
                } else return {
                    appName: 'Unknown Module',
                    name: moduleMetadata.name,
                    fullName: module,
                    appPath: '',
                    keys: [],
                    moduleType: moduleMetadata.type,
                    packageType: 'app',
                    description: `Unknown module ${module}. Please check the module name and try again.`
                }

                lastGood.set(module, moduleData);
                return moduleData;
            })
            .catch(e => {
                console.error(e);
                if (lastGood.has(module)) return lastGood.get(module);

                const splitData = [
                    module.substring(0, module.indexOf('/')),
                    module.substring(module.indexOf('/') + 1)
                ];

                const moduleMetadata = {
                    name: splitData[1],
                    type: splitData[0]
                }

                return {
                    appName: 'Unknown Module',
                    name: moduleMetadata.name,
                    fullName: module,
                    appPath: '',
                    keys: [],
                    moduleType: moduleMetadata.type,
                    packageType: 'app',
                    description: `Unknown module ${module}. Please check the module name and try again.`
                }
            });
    });

    return Promise.all(modulePromises)
        .then(modules => {
            return modules;
        });
}

module.exports = loadModules;