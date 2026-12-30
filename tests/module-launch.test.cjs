const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const createInjection = require('../tizenbrew-app/TizenBrew/service-nextgen/service/utils/moduleInjection');
const source = require('../tizenbrew-app/TizenBrew/service-nextgen/service/utils/moduleSource');
const tube = {
    name: '@foxreis/tizentube',
    fullName: 'npm/@foxreis/tizentube',
    resolvedSource: 'npm/@foxreis/tizentube@1.15.2',
    packageType: 'mods',
    mainFile: 'dist/userScript.js',
    serviceFile: 'dist/service.js',
    appPath: 'https://youtube.com/tv?additionalDataUrl=test',
    keys: ['MediaPlayPause']
};
function mockDebugger() {
    const client = new EventEmitter();
    client.calls = [];
    client.Runtime = {
        enable: () => {
            client.emit('Runtime.executionContextCreated', {context:{id:1}});
            return Promise.resolve();
        },
        evaluate: data => {
            client.calls.push(['evaluate', data]);
            return Promise.resolve({});
        }
    };
    client.Debugger = {enable: () => Promise.resolve()};
    client.Page = {
        addScriptToEvaluateOnNewDocument: data => {
            client.calls.push(['register', data]);
            return Promise.resolve({identifier:'registered'});
        },
        removeScriptToEvaluateOnNewDocument: data => {
            client.calls.push(['remove', data]);
            return Promise.resolve();
        }
    };
    return client;
}
function deferred() {
    let resolve, reject;
    const promise = new Promise((a,b) => {resolve=a;reject=b;});
    return {promise, resolve, reject};
}
function loadUI() {
    const file = path.resolve(__dirname,'../tizenbrew-app/TizenBrew/tizenbrew-ui/src/components/WebSocketClient.js');
    const sent = [], alerts = [], keys = [];
    const location = {href:'launcher'};
    const context = {
        location, alert: message => alerts.push(message),
        WebSocket: class {send(data) { sent.push(JSON.parse(data)); }},
        tizen:{tvinputdevice:{registerKey: key => keys.push(key)}},
        module:{exports:{}}, setTimeout
    };
    vm.runInNewContext(fs.readFileSync(file,'utf8').replace('export { Events };','').replace('export default Client;', 'module.exports = {Client, Events};'),context);
    const {Client, Events} = context.module.exports;
    const ui = new Client({state:{sharedData:{debugStatus:{}}}, dispatch(){}});
    return {ui, Events, sent, alerts, keys, location};
}
test('TizenTube waits for the exact pinned script before navigation and injects on next context', async () => {
    const gate = deferred();
    const client = mockDebugger();
    const calls = [];
    const injection = createInjection(client, (revision,file) => {
        calls.push([revision,file]); return gate.promise;
    }, source.immutable);
    const {ui, Events, sent, location, keys} = loadUI();
    ui.launchPrepared(tube);
    assert.equal(sent[0].type, Events.LaunchModule);
    let acknowledged = false;
    const prepared = injection.prepare(tube).then(() => {
        acknowledged = true;
        ui.onMessage({data:JSON.stringify({type:Events.LaunchModule,payload:tube.fullName})});
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(acknowledged,false);
    assert.equal(location.href,'launcher');
    client.emit('Runtime.executionContextCreated',{context:{id:2}});
    assert.deepEqual(client.calls,[]);
    gate.resolve({text:()=>Promise.resolve('window.testTube = true;')});
    await prepared;
    assert.deepEqual(calls, [[tube.resolvedSource,tube.mainFile]]);
    assert.equal(location.href,tube.appPath);
    assert.deepEqual(keys,tube.keys);
    client.emit('Runtime.executionContextCreated',{context:{id:3,auxData:{isDefault:false}}});
    client.emit('Runtime.executionContextCreated',{context:{id:4,auxData:{isDefault:true}}});
    client.emit('Runtime.executionContextCreated',{context:{id:4,auxData:{isDefault:true}}});
    assert.deepEqual(client.calls,[['evaluate',{expression:'window.testTube = true;',contextId:4}]]);
});
test('a script fetch error is not acknowledged and UI stays in launcher', async () => {
    const client = mockDebugger();
    const injection = createInjection(client, () => Promise.reject(new Error('HTTP 404')),source.immutable);
    const {ui, Events, location, alerts} = loadUI();
    ui.launchPrepared(tube);
    await assert.rejects(injection.prepare(tube), /404/);
    ui.onMessage({data:JSON.stringify({type:Events.Error,payload:'Module launch failed: HTTP 404'})});
    assert.equal(location.href,'launcher');
    assert.equal(ui.pendingLaunch,null);
    assert.match(alerts[0],/404/);
});
test('document-start registers source and waits for debugger confirmation', async () => {
    const client = mockDebugger();
    const gate = deferred();
    client.Page.addScriptToEvaluateOnNewDocument = data => {
        assert.deepEqual(data,{source:'script;'});return gate.promise;
    };
    const injection = createInjection(client, () => Promise.resolve({text:()=>Promise.resolve('script;')}),source.immutable);
    let done = false;
    const preparing = injection.prepare({...tube,evaluateScriptOnDocumentStart:true}).then(()=>{done=true;});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(done,false);
    gate.resolve({identifier:'registered'});
    await preparing;
    assert.equal(done,true);
    await injection.prepare({packageType:'app'});
    assert.deepEqual(client.calls,[['remove',{identifier:'registered'}]]);
});
test('Yoru app uses the packaged AVPlay host and latest prepared URL without mod injection', async () => {
    const client = mockDebugger();
    const injection = createInjection(client, () => {throw new Error('unexpected script fetch');},source.immutable);
    const {ui, Events, sent, location} = loadUI();
    const id = 'gh/Aymano200/Yoru';
    const old = {fullName:id,packageType:'app',keys:[],appPath:'http://127.0.0.1:8081/module/'+encodeURIComponent(id+'@'+'a'.repeat(40))+'/app/v0.3.1/index.html'};
    const fresh = {...old,appPath:'http://127.0.0.1:8081/module/'+encodeURIComponent(id+'@'+'b'.repeat(40))+'/app/v0.3.1/index.html'};
    ui.modules = [old];
    ui.send({type:Events.PrepareModule,payload:id});
    ui.onMessage({data:JSON.stringify({type:Events.PrepareModule,payload:fresh})});
    assert.equal(location.href,'launcher');
    assert.equal(sent[1].payload.appPath,fresh.appPath);
    await injection.prepare(fresh);
    ui.onMessage({data:JSON.stringify({type:Events.LaunchModule,payload:id})});
    assert.equal(location.href,'yoru-native.html?module='+encodeURIComponent(fresh.appPath));
    client.emit('Runtime.executionContextCreated',{context:{id:2}});
    assert.deepEqual(client.calls,[]);
});
test('app-control query args survive acknowledgement', () => {
    const {ui, Events, location} = loadUI();
    ui.launchPrepared(tube,'v=test');
    assert.equal(location.href,'launcher');
    ui.onMessage({data:JSON.stringify({type:Events.LaunchModule,payload:tube.fullName})});
    assert.equal(location.href,tube.appPath+'&v=test');
});
test('new module revision fetches a new script and pinned revision is reused', async () => {
    const client = mockDebugger();
    const calls = [];
    const injection = createInjection(client, (revision) => {
        calls.push(revision);
        return Promise.resolve({text:()=>Promise.resolve('script;')});
    }, source.immutable);
    await injection.prepare(tube);
    await injection.prepare(tube);
    await injection.prepare({...tube,resolvedSource:'npm/@foxreis/tizentube@1.15.3'});
    assert.deepEqual(calls,[tube.resolvedSource,'npm/@foxreis/tizentube@1.15.3']);
});
function mockServiceIndex() {
    const file = path.resolve(__dirname,'../tizenbrew-app/TizenBrew/service-nextgen/service/index.js');
    const server = new EventEmitter(), socket = new EventEmitter();
    const messages = [], calls = [], serviceGate = deferred(), debugGate = deferred();
    socket.send = data => messages.push(JSON.parse(data));
    const {Connection, Events} = require('../tizenbrew-app/TizenBrew/service-nextgen/service/utils/wsCommunication');
    const requires = {
        adbhost:{}, express:()=>({all(){}, listen(){}}),
        'node-fetch':()=>Promise.resolve({json:()=>Promise.resolve({device:{developerIP:'127.0.0.1',developerMode:'1'}})}),
        path:require('node:path'),
        './utils/configuration.js':{readConfig:()=>({autoLaunchServiceList:[]}),writeConfig(){}},
        './utils/moduleLoader.js':()=>Promise.resolve([tube]),
        './utils/moduleSource.js':{fetchAsset(){}},
        './utils/debugger.js':{prepareModule: mdl => {calls.push(['debug',mdl.resolvedSource]);return debugGate.promise;}},
        './utils/serviceLauncher.js':(mdl, services) => {
            calls.push(['service',mdl.resolvedSource,mdl.serviceFile]);
            return serviceGate.promise.then(status=>services.set(mdl.fullName,status));
        },
        './utils/wsCommunication.js':{Connection,Events},
        'ws-new':{Server:class {constructor(){return server;}}}
    };
    const module = {exports:{}};
    vm.runInNewContext(fs.readFileSync(file,'utf8'),{
        module, require:id=>{if (!(id in requires)) throw Error('unexpected dependency '+id);return requires[id];},
        console:{log(){},error(){}},process:{version:'v12.0.0'},
        tizen:{systeminfo:{getCapability:()=> '5.5'}},setTimeout
    });
    module.exports.onStart();
    server.emit('connection',socket);
    socket.emit('message',JSON.stringify({type:Events.LaunchModule,payload:tube}));
    return {Events,messages,calls,serviceGate,debugGate};
}
test('service launch waits for TizenTube service and debugger, then confirms navigation', async () => {
    const {Events,messages,calls,serviceGate,debugGate} = mockServiceIndex();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,[['service',tube.resolvedSource,tube.serviceFile]]);
    assert.deepEqual(messages,[]);
    serviceGate.resolve({hasCrashed:false});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,[['service',tube.resolvedSource,tube.serviceFile],['debug',tube.resolvedSource]]);
    assert.deepEqual(messages,[]);
    debugGate.resolve();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(messages,[{type:Events.LaunchModule,payload:tube.fullName}]);
});
test('crashed TizenTube service reports the error instead of opening unmodified YouTube', async () => {
    const {Events,messages,calls,serviceGate} = mockServiceIndex();
    serviceGate.resolve({hasCrashed:true,error:new Error('service unavailable')});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,[['service',tube.resolvedSource,tube.serviceFile]]);
    assert.equal(messages.length,1);
    assert.equal(messages[0].type,Events.Error);
    assert.match(messages[0].payload,/service unavailable/);
});

test('other app modules still launch directly, without the Yoru host', () => {
    const {ui, Events, location} = loadUI();
    const app = {fullName:'gh/example/other',packageType:'app',keys:[],appPath:'http://127.0.0.1:8081/module/other/index.html'};
    ui.launchPrepared(app);
    ui.onMessage({data:JSON.stringify({type:Events.LaunchModule,payload:app.fullName})});
    assert.equal(location.href,app.appPath);
});
