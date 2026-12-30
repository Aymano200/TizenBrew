const Events = {
    Ready: -1,
    AppControlData: 0,
    GetDebugStatus: 1,
    CanLaunchInDebug: 2,
    ReLaunchInDebug: 3,
    GetModules: 4,
    LaunchModule: 5,
    StartService: 6,
    GetServiceStatuses: 7,
    Error: 8,
    CanLaunchModules: 9,
    ModuleAction: 10,
    PrepareModule: 11
};

class Client {
    constructor(context) {
        this.context = context;
        this.socket = new WebSocket('ws://localhost:8081');
        this.socket.onopen = this.onOpen.bind(this);
        this.socket.onmessage = this.onMessage.bind(this);
        this.socket.onerror = () => location.reload();
        this.pendingEvents = [];
        this.modulesLoaded = false;
        this.modules = [];
        this.preparingModule = false;
        this.pendingLaunch = null;
    }

    onOpen() {
        const data = tizen.application.getCurrentApplication().getRequestedAppControl().appControl.data;
        if (data.length > 0 && data[0].value.length > 0) {
            // TizenBrew allows other apps to launch a specific module outside of the TizenBrew app.
            try {
                const parsedData = JSON.parse(data[0].value[0]);
                const moduleName = parsedData.moduleName;
                const moduleType = parsedData.moduleType;
                const args = parsedData.args;

                if (!moduleName || !moduleType) {
                    return this.send({
                        type: Events.GetDebugStatus
                    });
                }

                this.send({
                    type: Events.AppControlData,
                    payload: {
                        package: `${moduleType}/${moduleName}`,
                        args
                    }
                });
            } catch (e) {
                this.send({
                    type: Events.GetDebugStatus
                });
            }
        } else {
            this.send({
                type: Events.GetDebugStatus
            });
        }
    }

    onMessage(event) {
        const data = JSON.parse(event.data);
        const { type, payload } = data;

        switch (type) {
            case Events.AppControlData: {
                this.send({
                    type: Events.GetDebugStatus
                });
                break;
            }

            case Events.GetDebugStatus: {
                const state = this.context.state;
                state.sharedData.debugStatus = payload;
                this.context.dispatch({
                    type: 'SET_SHARED_DATA',
                    payload: state.sharedData
                });

                if (!payload.rwiDebug && !payload.appDebug && !payload.tizenDebug) {
                    this.send({
                        type: Events.CanLaunchInDebug
                    });
                } else {
                    this.send({
                        type: Events.GetModules
                    });
                }

                break;
            }

            case Events.CanLaunchInDebug: {
                if (payload) {
                    const tvIP = webapis.network.getIp();
                    this.send({
                        type: Events.ReLaunchInDebug,
                        payload: {
                            tvIP
                        }
                    });

                    tizen.application.getCurrentApplication().exit();
                } else if (payload === null) {
                    this.send({
                        type: Events.CanLaunchInDebug
                    });
                }
                else {
                    this.context.dispatch({
                        type: 'SET_ERROR',
                        payload: {
                            message: 'errors.debuggingNotEnabled',
                            disappear: false
                        }
                    });
                }

                break;
            }

            case Events.GetModules: {
                if (payload === null) {
                    return setTimeout(() => this.send({ type: Events.GetModules }), 500);
                }

                this.context.dispatch({
                    type: 'SET_MODULES',
                    payload
                });

                this.modules = payload;
                this.modulesLoaded = true;

                this.send({
                    type: Events.Ready
                });

                this.processPendingEvents();

                break;
            }

            case Events.CanLaunchModules: {
                this.context.dispatch({
                    type: 'SET_STATE',
                    payload: 'service.connected'
                });

                if (!this.modulesLoaded) {
                    this.pendingEvents.push({ type, payload });
                } else {
                    this.handleCanLaunchModules(payload);
                }

                break;
            }

            case Events.PrepareModule: {
                this.preparingModule = false;
                if (!payload) {
                    alert('Unable to refresh this module. Try again.');
                    break;
                }
                const module = payload;
                this.modules = this.modules.map(old => old.fullName === module.fullName ? module : old);
                this.context.dispatch({ type: 'SET_MODULES', payload: this.modules });
                this.launchPrepared(module);
                break;
            }

            case Events.LaunchModule: {
                const pending = this.pendingLaunch;
                if (!pending || pending.module.fullName !== payload) break;
                this.pendingLaunch = null;
                const module = pending.module;
                for (const key of module.keys) {
                    tizen.tvinputdevice.registerKey(key);
                }
                // Only Yoru uses the signed native AVPlay host. Mods such as
                // TizenTube retain the upstream navigation and injection path.
                const target = pending.args
                    ? module.appPath + (module.appPath.includes('?') ? '&' : '?') + pending.args
                    : module.appPath;
                if (module.packageType === 'app' && /^gh\/Aymano200\/Yoru(?:@[\w.-]+)?$/i.test(module.fullName)) {
                    location.href = 'yoru-native.html?module=' + encodeURIComponent(target);
                } else {
                    location.href = target;
                }
                break;
            }
            case Events.Error: {
                if (this.pendingLaunch || this.preparingModule) {
                    this.pendingLaunch = null;
                    this.preparingModule = false;
                    alert(payload);
                }
                break;
            }
        }
    }

    handleCanLaunchModules(payload) {
        const debugStatus = this.context.state.sharedData.debugStatus;
        debugStatus.webDebug = true;
        this.context.dispatch({
            type: 'SET_DEBUG_STATUS',
            payload: debugStatus
        });

        if (payload) {
            if (payload.type === 'autolaunch' && !window.shouldDisableAutoLaunch) {
                const module = this.modules.find(mdl => mdl.fullName === payload.module);
                if (!module) {
                    this.context.dispatch({
                        type: 'SET_ERROR',
                        payload: {
                            message: 'errors.moduleNotFound',
                            args: {
                                moduleName: payload.module
                            },
                            disappear: true
                        }
                    });
                    return;
                }
                this.launchPrepared(module);
            }
            else if (payload.type === 'appControl') {
                const module = this.modules.find(m => m.fullName === payload.module.fullName) || payload.module;
                this.launchPrepared(module, payload.args);
            }
        }
    }

    launchPrepared(module, args) {
        if (this.pendingLaunch) return;
        this.pendingLaunch = {module, args};
        this.send({ type: Events.LaunchModule, payload: module });
        // Navigation happens only after the service acknowledges preparation.
    }

    processPendingEvents() {
        while (this.pendingEvents.length > 0) {
            const event = this.pendingEvents.shift();
            if (event.type === Events.CanLaunchModules) {
                this.handleCanLaunchModules(event.payload);
            }
        }
    }

    send(data) {
        if (data.type === Events.PrepareModule) {
            if (this.preparingModule || this.pendingLaunch) return;
            this.preparingModule = true;
        }
        this.socket.send(JSON.stringify(data));
    }
}

export { Events };
export default Client;