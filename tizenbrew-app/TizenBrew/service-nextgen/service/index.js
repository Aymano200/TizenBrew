"use strict";

module.exports.onStart = function () {
    console.log('Service started');
    const adbhost = require('adbhost');
    const express = require('express');
    const fetch = require('node-fetch');
    const path = require('path');
    const { readConfig, writeConfig } = require('./utils/configuration.js');
    const loadModules = require('./utils/moduleLoader.js');
    const { fetchAsset } = require('./utils/moduleSource.js');
    const startDebugging = require('./utils/debugger.js');
    const startService = require('./utils/serviceLauncher.js');
    const { Connection, Events } = require('./utils/wsCommunication.js');
    let WebSocket;
    if (process.version === 'v4.4.3') {
        WebSocket = require('ws-old');
    } else {
        WebSocket = require('ws-new');
    }


    const app = express();
    let deviceIP;
    const isTizen3 = tizen.systeminfo.getCapability('http://tizen.org/feature/platform.version').startsWith('3.0');

    // HTTP Proxy for modules 
    app.all('*', (req, res) => {
        if (req.url.startsWith('/module/')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
            res.setHeader('Access-Control-Allow-Origin', '*');
            Promise.resolve().then(() => {
                const encoded = req.url.split('/')[2];
                const file = req.url.slice(('/module/' + encoded + '/').length);
                const source = decodeURIComponent(encoded);
                res.type(path.extname(file.split('?')[0]) || 'application/octet-stream');
                return fetchAsset(source, file);
            }).then(upstream => {
                res.status(upstream.status);
                upstream.body.on('error', error => {
                    if (!res.headersSent) res.status(502).end('Module stream failed');
                    else res.destroy(error);
                });
                upstream.body.pipe(res);
            }).catch(error => {
                if (!res.headersSent) res.status(error.status >= 400 && error.status <= 599 ? error.status : 502).type('text/plain').end('Module fetch failed: ' + error.message);
                else res.destroy(error);
            });
        } else {
            res.send(deviceIP);
        }
    });

    const wsServer = new WebSocket.Server({ server: app.listen(8081, "127.0.0.1") });

    let adbClient;
    let canLaunchInDebug = null;
    fetch('http://127.0.0.1:8001/api/v2/').then(res => res.json())
        .then(json => {
            canLaunchInDebug = (json.device.developerIP === '127.0.0.1' || json.device.developerIP === '1.0.0.127') && json.device.developerMode === '1';
        });
    const inDebug = {
        tizenDebug: false,
        webDebug: false,
        rwiDebug: false
    };

    const services = new Map();
    const queuedEvents = [];
    let modulesCache = null;
    let pendingRefresh = null;
    function refreshModules() {
        if (!pendingRefresh) pendingRefresh = loadModules().then(modules => {
            modulesCache = modules;
            pendingRefresh = null;
            return modules;
        }, error => { pendingRefresh = null; throw error; });
        return pendingRefresh;
    }

    const currentModule = {
        name: '',
        appPath: '',
        moduleType: '',
        packageType: '',
        serviceFile: ''
    };

    const appControlData = {
        module: null,
        args: null
    };

    refreshModules().then(modules => {
        const serviceModuleList = readConfig().autoLaunchServiceList;
        if (serviceModuleList.length > 0) {
            serviceModuleList.forEach(module => {
                const service = modules.find(m => m.name === module);
                if (service) startService(service, services);
            });
        }
    }).catch(error => console.error(error));


    function createAdbConnection(ip, mdl) {
        deviceIP = ip;
        if (adbClient) {
            if (!adbClient._stream) {
                adbClient._stream.removeAllListeners('connect');
                adbClient._stream.removeAllListeners('error');
                adbClient._stream.removeAllListeners('close');
            }
        }

        adbClient = adbhost.createConnection({ host: '127.0.0.1', port: 26101 });

        adbClient._stream.on('connect', () => {
            console.log('ADB connection established');
            //Launch app
            const tbPackageId = tizen.application.getAppInfo().packageId;
            const shellCmd = adbClient.createStream(`shell:0 debug ${tbPackageId}.TizenBrewStandalone${isTizen3 ? ' 0' : ''}`);
            shellCmd.on('data', function dataIncoming(data) {
                const dataString = data.toString();
                if (dataString.includes('debug')) {
                    const port = Number(dataString.substr(dataString.indexOf(':') + 1, 6).replace(' ', ''));
                    startDebugging(port, queuedEvents, services, ip, mdl, inDebug, appControlData, false);
                    setTimeout(() => adbClient._stream.end(), 1000);
                }
            });
        });

        adbClient._stream.on('error', (e) => {
            console.log('ADB connection error. ' + e);
        });
        adbClient._stream.on('close', () => {
            console.log('ADB connection closed.');
        });
    }


    wsServer.on('connection', (ws) => {
        const wsConn = new Connection(ws);
        for (const event of queuedEvents) {
            wsConn.send(event);
            queuedEvents.splice(queuedEvents.indexOf(event), 1);
        }
        services.set('wsConn', wsConn);
        ws.on('message', (message) => {
            let msg;
            try {
                msg = JSON.parse(message)
            } catch (e) {
                return wsConn.send(wsConn.Event(Events.Error, `Invalid JSON: ${message}`));
            }

            const { type, payload } = msg;

            switch (type) {
                case Events.AppControlData: {
                    refreshModules().then(modules => {
                        const module = modules.find(m => m.fullName === payload.package);
                        if (!module || !module.appPath) {
                            return wsConn.send(wsConn.Event(Events.Error, 'App Control module not found.'));
                        }
                        appControlData.module = module;
                        appControlData.args = payload.args;
                        wsConn.send(wsConn.Event(Events.AppControlData, null));
                    }).catch(error => wsConn.send(wsConn.Event(Events.Error, error.message)));
                    break;
                }
                case Events.GetDebugStatus: {
                    wsConn.send(wsConn.Event(Events.GetDebugStatus, inDebug));
                    break;
                }
                case Events.CanLaunchInDebug: {
                    fetch('http://127.0.0.1:8001/api/v2/').then(res => res.json())
                        .then(json => {
                            canLaunchInDebug = (json.device.developerIP === '127.0.0.1' || json.device.developerIP === '1.0.0.127') && json.device.developerMode === '1';
                        });
                    wsConn.send(wsConn.Event(Events.CanLaunchInDebug, canLaunchInDebug));
                    break;
                }
                case Events.ReLaunchInDebug: {
                    setTimeout(() => {
                        createAdbConnection(payload.tvIP, currentModule);
                    }, 1000);
                    break;
                }
                case Events.GetModules: {
                    wsConn.isReady = true;
                    services.set('wsConn', wsConn);

                    refreshModules().then(modules => {
                        wsConn.send(wsConn.Event(Events.GetModules, modules));
                    }).catch(error => wsConn.send(wsConn.Event(Events.Error, error.message)));
                    break;
                }
                case Events.PrepareModule: {
                    if (typeof payload !== 'string' || !payload) {
                        wsConn.send(wsConn.Event(Events.PrepareModule, null));
                        break;
                    }
                    loadModules(payload).then(modules => {
                        const module = modules[0];
                        if (!module || !module.appPath) {
                            return wsConn.send(wsConn.Event(Events.PrepareModule, null));
                        }
                        wsConn.send(wsConn.Event(Events.PrepareModule, module));
                    }).catch(() => wsConn.send(wsConn.Event(Events.PrepareModule, null)));
                    break;
                }
                case Events.LaunchModule: {
                    const mdl = payload;
                    currentModule.fullName = mdl.fullName;
                    currentModule.resolvedSource = mdl.resolvedSource || mdl.fullName;
                    currentModule.name = mdl.name;
                    currentModule.appPath = mdl.appPath;
                    currentModule.moduleType = mdl.moduleType;
                    currentModule.packageType = mdl.packageType;
                    currentModule.serviceFile = mdl.serviceFile;
                    currentModule.evaluateScriptOnDocumentStart = mdl.evaluateScriptOnDocumentStart;
                    currentModule.mainFile = mdl.mainFile;
                    currentModule.tizenAppId = mdl.tizenAppId;

                    // The UI must never navigate until the script is available
                    // and the debugger has acknowledged its preparation.
                    Promise.resolve().then(() => {
                        if (!mdl.serviceFile) return;
                        const existing = services.get(mdl.fullName);
                        if (!existing || existing.hasCrashed) {
                            services.delete(mdl.fullName);
                            return startService(mdl, services);
                        }
                    }).then(() => {
                        const service = mdl.serviceFile && services.get(mdl.fullName);
                        if (service && service.hasCrashed) throw new Error('Module service failed: ' + (service.error && service.error.message || 'unknown error'));
                        return startDebugging.prepareModule(mdl, inDebug);
                    }).then(() => {
                        if (mdl.packageType === 'app') {
                            inDebug.webDebug = false;
                            inDebug.tizenDebug = false;
                        }
                        wsConn.send(wsConn.Event(Events.LaunchModule, mdl.fullName));
                    }).catch(error => {
                        console.error('Module launch failed: ' + error.message);
                        wsConn.send(wsConn.Event(Events.Error, 'Module launch failed: ' + error.message));
                    });
                    break;
                }
                case Events.StartService: {
                    const mdl = payload;
                    if (payload.serviceFile && services.has(mdl.fullName)) {
                        if (services.get(mdl.fullName).hasCrashed) {
                            services.delete(mdl.fullName);
                            startService(mdl, services);
                        }
                    } else startService(mdl, services);
                    break;
                }
                case Events.GetServiceStatuses: {
                    const serviceList = [];
                    for (const map of services) {
                        serviceList.push({
                            name: map[0],
                            hasCrashed: map[1].hasCrashed,
                            error: map[1].error
                        });
                    }
                    wsConn.send(wsConn.Event(Events.GetServiceStatuses, serviceList));
                    break;
                }
                case Events.ModuleAction: {
                    const { action, module } = payload;

                    const config = readConfig();
                    switch (action) {
                        case 'add': {
                            const index = config.modules.findIndex(m => m === module);
                            if (index === -1) {
                                config.modules.push(module);
                                writeConfig(config);
                            }
                            break;
                        }
                        case 'remove': {
                            const index = config.modules.findIndex(m => m === module);
                            if (index !== -1) {
                                config.modules.splice(index, 1);
                                writeConfig(config);
                            }
                            break;
                        }
                        case 'autolaunch': {
                            config.autoLaunchModule = module;
                            writeConfig(config);
                            break;
                        }
                        case 'autolaunchService': {
                            config.autoLaunchServiceList = module;
                            writeConfig(config);
                            break;
                        }
                    }
                    break;
                }
                case Events.Ready: {
                    wsConn.isReady = true;
                    services.set('wsConn', wsConn);
                    break;
                }
                default: {
                    wsConn.send(wsConn.Event(Events.Error, 'Invalid event type.'));
                    break;
                }
            }
        });
    });
}
