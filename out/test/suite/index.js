"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.run = run;
const assert = __importStar(require("node:assert"));
const vscode = __importStar(require("vscode"));
const node_fs_1 = require("node:fs");
const promises_1 = require("node:fs/promises");
const node_os_1 = require("node:os");
const path = __importStar(require("node:path"));
const serveManager_1 = require("../../bridge/serveManager");
const opencodeServeClient_1 = require("../../bridge/opencodeServeClient");
const extension_1 = require("../../extension");
const inlineDiff_1 = require("../../inlineDiff");
const editorContext_1 = require("../../editorContext");
const resourceConfiguration_1 = require("../../resourceConfiguration");
const SidebarProvider_1 = require("../../webview/SidebarProvider");
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
async function run() {
    try {
        await runExtensionSmoke();
    }
    finally {
        await (0, serveManager_1.disposeServeManager)();
    }
}
async function runExtensionSmoke() {
    const extension = vscode.extensions.getExtension('tiyuhujiao.opencode-ui-vscode');
    assert.ok(extension, '应能找到扩展 tiyuhujiao.opencode-ui-vscode');
    await extension?.activate();
    assert.ok(extension?.isActive, '扩展应能成功激活');
    await verifyServeWorkspaceDirectory();
    if (process.platform === 'darwin') {
        assert.equal((0, extension_1.resolveHostKind)(undefined, 'darwin'), 'local-macos', 'macOS 扩展宿主应被识别为受支持的本机环境');
        const runtime = await (0, serveManager_1.ensureServeRunning)();
        assert.ok(runtime.port > 0, 'macOS 扩展宿主应能启动并连接 opencode serve');
        assert.match(runtime.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/, 'macOS serve 应仅监听本机回环地址');
    }
    await assert.doesNotReject(async () => {
        await vscode.commands.executeCommand('opencodeUI.openSidebar');
        await delay(300);
        await vscode.commands.executeCommand('opencodeUI.refresh');
        await delay(100);
    }, 'smoke test 应可执行 openSidebar 与 refresh 命令且不抛错');
    const commands = await vscode.commands.getCommands(true);
    for (const command of [
        'opencodeUI.inlineDiff.acceptHunk',
        'opencodeUI.inlineDiff.rejectHunk',
        'opencodeUI.inlineDiff.acceptFile',
        'opencodeUI.inlineDiff.rejectFile',
        'opencodeUI.inlineDiff.viewDiff'
    ]) {
        assert.ok(commands.includes(command), `应注册命令 ${command}`);
    }
    await verifyNativeInlineDiff();
    await verifyEditorContext();
    await verifyResourceConfiguration(extension.extensionUri);
    await verifyPlanWorkflow(extension.extensionUri);
}
async function verifyPlanWorkflow(extensionUri) {
    assert.equal(vscode.workspace.isTrusted, true, 'plan smoke requires a trusted workspace');
    const workspace = await (0, promises_1.mkdtemp)(path.join((0, node_os_1.tmpdir)(), 'opencode-ui-plan-smoke-'));
    const sessionId = 'session-plan-smoke';
    const messageId = 'message-plan-smoke';
    const sourceTitle = '  Fixture\nPlan  ';
    const firstText = '# Fixture plan\n\nScope: update only the fixture.';
    const secondText = 'Steps:\n1. Update the fixture.\n2. Run the local checks.\n';
    const canonicalText = `${firstText}\n\n${secondText}`;
    const options = { model: 'fixture/model', agent: 'build', sessionMode: 'new' };
    const sidebar = new SidebarProvider_1.SidebarProvider(extensionUri, { get: () => undefined, update: async () => { }, keys: () => [] }, (0, extension_1.resolveHostKind)(vscode.env.remoteName, process.platform), vscode.env.remoteName);
    const provider = sidebar;
    let issuedPlanId;
    let sourceReads = 0;
    const runtimeRequests = [];
    provider.getDefaultCwd = () => workspace;
    provider.getSessionInfoForRead = async (id) => {
        assert.equal(id, sessionId);
        return { id: sessionId, directory: workspace, title: sourceTitle, revert: null };
    };
    provider.getSessionMessagesForRead = async (id, signal) => {
        assert.equal(id, sessionId);
        assert.equal(signal.aborted, false);
        sourceReads += 1;
        return [{
                info: { id: messageId, sessionID: sessionId, role: 'assistant', finish: 'stop', time: { created: 100, completed: 200 } },
                parts: [
                    { id: 'plan-text-1', type: 'text', text: firstText },
                    { id: 'plan-synthetic', type: 'text', text: 'Synthetic text must not be saved.', synthetic: true },
                    { id: 'plan-reasoning', type: 'reasoning', text: 'Private reasoning must not be saved.' },
                    { id: 'plan-tool', type: 'tool', tool: 'bash', state: { status: 'completed', output: 'Tool output must not be saved.' } },
                    { id: 'plan-text-2', type: 'text', text: secondText }
                ]
            }];
    };
    provider.validatePlanExecutionOptions = async (value, plan) => {
        assert.deepEqual(value, options);
        assert.equal(plan.id, issuedPlanId);
        assert.equal(plan.sourceSessionId, sessionId);
        assert.equal(plan.sourceMessageId, messageId);
    };
    provider.requestServeJson = async (pathname) => {
        runtimeRequests.push(pathname);
        throw new Error(`Unexpected plan smoke runtime request: ${pathname}`);
    };
    provider.requestServeNoContent = async (pathname) => {
        runtimeRequests.push(pathname);
        throw new Error(`Unexpected plan smoke runtime request: ${pathname}`);
    };
    const posted = [];
    const webview = {
        postMessage: async (message) => { posted.push(message); return true; }
    };
    const response = (type, requestId) => {
        const found = posted.find((message) => message.type === type && message.requestId === requestId);
        assert.ok(found, `plan smoke expected ${type} for ${requestId}`);
        posted.length = 0;
        return found;
    };
    const ownedPaths = new Set();
    const tabsFor = (filePath) => vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => {
        const input = tab.input;
        const key = normalizeDirectory(filePath);
        return input instanceof vscode.TabInputText
            ? normalizeDirectory(input.uri.fsPath) === key
            : input instanceof vscode.TabInputTextDiff
                && [input.original, input.modified].some((uri) => normalizeDirectory(uri.fsPath) === key);
    });
    const documentState = (document) => ({
        file: path.basename(document.uri.fsPath),
        isClosed: document.isClosed,
        isDirty: document.isDirty,
        version: document.version,
        listed: vscode.workspace.textDocuments.includes(document),
        ownedTabCount: tabsFor(document.uri.fsPath).length,
        ownedTabColumns: tabsFor(document.uri.fsPath).map((tab) => tab.group.viewColumn)
    });
    const waitForTabs = async (filePath, present) => {
        for (let attempt = 0; attempt < 120 && (tabsFor(filePath).length > 0) !== present; attempt += 1)
            await delay(25);
        assert.equal(tabsFor(filePath).length > 0, present, `owned plan tabs should be ${present ? 'open' : 'closed'}`);
    };
    const closeDocument = async (document, stage) => {
        console.info(`[plan smoke] ${stage} before close: ${JSON.stringify(documentState(document))}`);
        if (!document.isClosed && document.isDirty) {
            await vscode.window.showTextDocument(document, {
                preview: false, preserveFocus: false,
                viewColumn: tabsFor(document.uri.fsPath)[0]?.group.viewColumn
            });
            assert.equal(normalizeDirectory(vscode.window.activeTextEditor?.document.uri.fsPath), normalizeDirectory(document.uri.fsPath));
            await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
            for (let attempt = 0; attempt < 120 && !document.isClosed && document.isDirty; attempt += 1)
                await delay(25);
        }
        const remainingTabs = tabsFor(document.uri.fsPath);
        if (remainingTabs.length > 0) {
            assert.equal(remainingTabs.some((tab) => tab.isDirty), false, 'owned dirty tabs should be reverted without a save prompt');
            assert.equal(await vscode.window.tabGroups.close(remainingTabs, true), true, 'all owned plan tabs should close');
        }
        await waitForTabs(document.uri.fsPath, false);
        console.info(`[plan smoke] ${stage} after close: ${JSON.stringify(documentState(document))}`);
    };
    const failures = [];
    try {
        console.info('[plan smoke] reviewing canonical response text');
        await provider.handlePlansListRequest(webview, 'plans-empty');
        const empty = response('plans.list.response', 'plans-empty').payload.snapshot;
        assert.equal(empty.workspaceAvailable, true);
        assert.equal(empty.canCreate, true);
        assert.deepEqual(empty.plans, []);
        await provider.handlePlansSourceRequest(webview, 'plans-source', sessionId, messageId);
        const source = response('plans.source.response', 'plans-source').payload;
        assert.equal(source.sessionId, sessionId);
        assert.equal(source.messageId, messageId);
        assert.equal(source.title, 'Fixture Plan');
        assert.equal(source.text, canonicalText, 'only canonical assistant text may become the plan');
        assert.match(source.sourceId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
        assert.ok(source.expiresAt > Date.now());
        await provider.handlePlansCreateRequest(webview, 'plans-create', source.sourceId, 'Reviewed fixture plan');
        const plan = response('plans.create.response', 'plans-create').payload.plan;
        issuedPlanId = plan.id;
        ownedPaths.add(normalizeDirectory(plan.path));
        assert.match(plan.id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
        assert.equal(plan.title, 'Reviewed fixture plan');
        assert.equal(plan.sourceSessionId, sessionId);
        assert.equal(plan.sourceMessageId, messageId);
        assert.equal(normalizeDirectory(path.dirname(plan.path)), normalizeDirectory(path.join(workspace, '.opencode', 'ui-plans')));
        assert.equal(path.basename(plan.path), `${plan.id}.md`);
        assert.equal(await (0, promises_1.readFile)(plan.path, 'utf8'), canonicalText);
        assert.equal(sourceReads, 2, 'saving must reread the reviewed source');
        await provider.handlePlansCreateRequest(webview, 'plans-duplicate', source.sourceId, 'Duplicate fixture plan');
        response('webview.error', 'plans-duplicate');
        await provider.handlePlansListRequest(webview, 'plans-list');
        const listed = response('plans.list.response', 'plans-list').payload.snapshot.plans;
        assert.equal(listed.length, 1, 'a source token may create only one plan');
        assert.equal(listed[0].id, plan.id);
        assert.equal(listed[0].title, plan.title);
        assert.equal(listed[0].sourceSessionId, sessionId);
        assert.equal(listed[0].sourceMessageId, messageId);
        assert.equal(listed[0].lastRun, undefined, 'reviewing and saving must not run a model task');
        const unknownId = '00000000-0000-4000-8000-000000000000';
        await provider.handlePlansSourceRequest(webview, 'plans-unknown-message', sessionId, unknownId);
        response('webview.error', 'plans-unknown-message');
        await provider.handlePlansCreateRequest(webview, 'plans-unknown-source', unknownId, 'Unknown source');
        response('webview.error', 'plans-unknown-source');
        await provider.handlePlansOpenRequest(webview, 'plans-unknown-open', unknownId);
        response('webview.error', 'plans-unknown-open');
        await provider.handlePlansPrepareRequest(webview, 'plans-unknown-prepare', unknownId, options);
        response('webview.error', 'plans-unknown-prepare');
        await provider.handlePlansExecuteRequest(webview, 'plans-unknown-execute', unknownId);
        response('webview.error', 'plans-unknown-execute');
        console.info('[plan smoke] reviewing unsaved editor changes');
        await provider.handlePlansOpenRequest(webview, 'plans-open', plan.id);
        const opened = response('plans.open.response', 'plans-open').payload;
        assert.equal(opened.id, plan.id);
        assert.equal(normalizeDirectory(opened.path), normalizeDirectory(plan.path));
        const editor = vscode.window.activeTextEditor;
        assert.ok(editor);
        assert.equal(normalizeDirectory(editor.document.uri.fsPath), normalizeDirectory(plan.path));
        assert.equal(editor.document.getText(), canonicalText);
        const unsavedText = `${canonicalText}\nAcceptance:\n- Confirm the observed local check output.\n`;
        assert.equal(await editor.edit((edit) => edit.replace(new vscode.Range(new vscode.Position(0, 0), editor.document.positionAt(editor.document.getText().length)), unsavedText)), true);
        await provider.handlePlansPrepareRequest(webview, 'plans-prepare-dirty', plan.id, options);
        const dirty = response('plans.prepare.response', 'plans-prepare-dirty').payload;
        assert.equal(dirty.text, unsavedText, 'review must preserve the exact unsaved editor buffer');
        assert.equal(dirty.dirty, true);
        assert.equal(dirty.plan.id, plan.id);
        assert.deepEqual(dirty.options, options);
        assert.match(dirty.revision, /^[a-f0-9]{64}$/);
        assert.equal(await (0, promises_1.readFile)(plan.path, 'utf8'), canonicalText, 'review must not save the editor buffer');
        const approvedDirty = provider.planWorkflow.takePreparation(dirty.id);
        await assert.doesNotReject(() => approvedDirty.verify());
        assert.throws(() => provider.planWorkflow.takePreparation(dirty.id), /expired/i, 'approval tokens are single-use');
        assert.equal(await editor.edit((edit) => edit.insert(editor.document.positionAt(editor.document.getText().length), '\nChanged after approval.\n')), true);
        await assert.rejects(() => approvedDirty.verify(), /changed after approval/i);
        assert.equal(await (0, promises_1.readFile)(plan.path, 'utf8'), canonicalText);
        console.info('[plan smoke] invalidating approval after close and reopen');
        await closeDocument(editor.document, 'dirty reset');
        await provider.handlePlansOpenRequest(webview, 'plans-open-clean', plan.id);
        response('plans.open.response', 'plans-open-clean');
        const cleanDocument = vscode.window.activeTextEditor?.document;
        assert.ok(cleanDocument);
        await waitForTabs(plan.path, true);
        assert.equal(cleanDocument.getText(), canonicalText);
        assert.equal(cleanDocument.isDirty, false);
        await provider.handlePlansPrepareRequest(webview, 'plans-prepare-clean', plan.id, options);
        const clean = response('plans.prepare.response', 'plans-prepare-clean').payload;
        assert.equal(clean.text, canonicalText);
        assert.equal(clean.dirty, false);
        const approvedClean = provider.planWorkflow.takePreparation(clean.id);
        await assert.doesNotReject(() => approvedClean.verify());
        const approvedVersion = cleanDocument.version;
        await closeDocument(cleanDocument, 'clean approval');
        await provider.handlePlansOpenRequest(webview, 'plans-reopen', plan.id);
        response('plans.open.response', 'plans-reopen');
        const reopenedDocument = vscode.window.activeTextEditor?.document;
        assert.ok(reopenedDocument);
        await waitForTabs(plan.path, true);
        assert.equal(reopenedDocument.getText(), clean.text, 'reopened text is identical to the old approval');
        console.info(`[plan smoke] reopened approval state: ${JSON.stringify({
            sameDocument: reopenedDocument === cleanDocument,
            approvedVersion,
            approvedDocument: documentState(cleanDocument),
            reopenedDocument: documentState(reopenedDocument)
        })}`);
        await assert.rejects(() => approvedClean.verify(), /changed after approval/i, 'closing all owned tabs and reopening identical text must invalidate approval, even if VS Code caches the same document');
        console.info('[plan smoke] old approval rejected after native tab close and reopen');
        assert.equal(await (0, promises_1.readFile)(plan.path, 'utf8'), canonicalText);
        assert.deepEqual(runtimeRequests, [], 'plan smoke must not send runtime or model requests');
    }
    catch (error) {
        failures.push(error);
        console.error('[plan smoke] primary failure:', error);
    }
    finally {
        try {
            sidebar.dispose();
            const ownedDocuments = vscode.workspace.textDocuments.filter((document) => !document.isClosed && ownedPaths.has(normalizeDirectory(document.uri.fsPath)));
            for (const document of ownedDocuments)
                await closeDocument(document, 'cleanup');
            const target = path.resolve(node_fs_1.realpathSync.native(workspace));
            const canonicalTemp = path.resolve(node_fs_1.realpathSync.native((0, node_os_1.tmpdir)()));
            assert.equal(normalizeDirectory(path.dirname(target)), normalizeDirectory(canonicalTemp));
            assert.match(path.basename(target), /^opencode-ui-plan-smoke-/);
            await (0, promises_1.rm)(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
        }
        catch (error) {
            failures.push(error);
            console.error(`[plan smoke] cleanup failure for ${workspace}:`, error);
        }
    }
    if (failures.length > 0)
        throw failures[0];
}
async function verifyResourceConfiguration(extensionUri) {
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(workspaceFolder, 'resource configuration smoke requires a workspace');
    assert.equal(vscode.workspace.isTrusted, true);
    const home = await (0, promises_1.mkdtemp)(path.join((0, node_os_1.tmpdir)(), 'opencode-ui-resource-smoke-'));
    const options = {
        workspaceFolder: workspaceFolder.uri.fsPath,
        homeDir: home,
        env: {},
        canCreate: true
    };
    const sidebar = new SidebarProvider_1.SidebarProvider(extensionUri, { get: () => undefined, update: async () => { }, keys: () => [] }, (0, extension_1.resolveHostKind)(vscode.env.remoteName, process.platform), vscode.env.remoteName);
    const provider = sidebar;
    provider.getResourceConfigurationPathContext = () => options;
    provider.readResourceConfigurationSnapshot = (kind) => (0, resourceConfiguration_1.listResourceConfiguration)(kind, options);
    const posted = [];
    const webview = {
        postMessage: async (message) => { posted.push(message); return true; }
    };
    const response = (type) => {
        const found = posted.find((message) => message.type === type);
        assert.ok(found, `resource smoke expected ${type}`);
        posted.length = 0;
        return found;
    };
    const createdPaths = new Set();
    try {
        console.info('[resource smoke] creating isolated global JSONC');
        await provider.handleResourceConfigurationCreateRequest(webview, 'config-create', 'config', 'global');
        const config = response('resources.config.create.response').payload.source;
        assert.ok(config.path);
        createdPaths.add(normalizeDirectory(config.path));
        const editor = vscode.window.activeTextEditor;
        assert.ok(editor);
        assert.equal(normalizeDirectory(editor.document.uri.fsPath), normalizeDirectory(config.path));
        await provider.handleResourceConfigurationListRequest(webview, 'config-list', 'mcp');
        response('resources.config.list.response');
        await editor.edit((edit) => edit.replace(new vscode.Range(new vscode.Position(0, 0), editor.document.positionAt(editor.document.getText().length)), '{\n  "mcp":\n}\n'));
        assert.equal(editor.document.isDirty, true);
        await provider.handleResourceConfigurationValidateRequest(webview, 'config-validate', 'mcp', config.id);
        const validation = response('resources.config.validate.response').payload;
        assert.equal(validation.dirty, true, 'syntax checking must use the unsaved IDE buffer');
        assert.ok(validation.diagnostics.length > 0);
        const diagnostic = validation.diagnostics[0];
        await provider.handleResourceConfigurationOpenRequest(webview, 'config-open', 'mcp', config.id, diagnostic.line, diagnostic.column);
        response('resources.config.open.response');
        assert.equal(vscode.window.activeTextEditor?.selection.active.line, diagnostic.line - 1);
        await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
        for (const kind of ['agent', 'skill']) {
            console.info(`[resource smoke] creating project ${kind}`);
            await provider.handleResourceConfigurationCreateRequest(webview, `create-${kind}`, kind, 'workspace', `smoke-${kind}`);
            const source = response('resources.config.create.response').payload.source;
            assert.ok(source.path);
            createdPaths.add(normalizeDirectory(source.path));
            assert.equal(normalizeDirectory(vscode.window.activeTextEditor?.document.uri.fsPath), normalizeDirectory(source.path));
        }
        await provider.handleResourceConfigurationCreateRequest(webview, 'duplicate-agent', 'agent', 'workspace', 'smoke-agent');
        assert.equal(response('webview.error').requestId, 'duplicate-agent', 'same-name creation must not overwrite a file');
    }
    finally {
        const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => tab.input instanceof vscode.TabInputText && createdPaths.has(normalizeDirectory(tab.input.uri.fsPath)));
        if (tabs.length > 0)
            await vscode.window.tabGroups.close(tabs, true);
        sidebar.dispose();
        const target = path.resolve(home);
        assert.equal(path.dirname(target), path.resolve((0, node_os_1.tmpdir)()));
        assert.match(path.basename(target), /^opencode-ui-resource-smoke-/);
        await (0, promises_1.rm)(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
}
async function verifyEditorContext() {
    const document = await vscode.workspace.openTextDocument({ language: 'plaintext', content: 'const answer: number = "wrong";\n' });
    const editor = await vscode.window.showTextDocument(document);
    await editor.edit((edit) => edit.insert(new vscode.Position(1, 0), '// unsaved context\n'));
    editor.selection = new vscode.Selection(0, 0, 1, 0);
    const diagnostic = new vscode.Diagnostic(new vscode.Range(0, 6, 0, 12), 'Smoke diagnostic', vscode.DiagnosticSeverity.Error);
    diagnostic.source = 'opencode-ui-smoke';
    diagnostic.code = 2322;
    const collection = vscode.languages.createDiagnosticCollection('opencode-ui-editor-smoke');
    collection.set(document.uri, [diagnostic]);
    try {
        console.info('[editor smoke] checking unsaved snapshot');
        const draft = (0, editorContext_1.buildEditorTaskDraft)('fix', document, editor.selection, [diagnostic]);
        assert.match(draft.context, /unsaved changes/);
        assert.match(draft.context, /const answer: number = "wrong"/);
        assert.match(draft.context, /opencode-ui-smoke 2322/);
        const actions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', document.uri, diagnostic.range, vscode.CodeActionKind.QuickFix.value);
        const action = actions?.find((candidate) => candidate.command?.command === 'opencodeUI.fixProblems');
        assert.ok(action, 'Problems quick fix should offer OpenCode UI');
        assert.equal(action.command?.arguments?.[1]?.message, diagnostic.message);
        console.info('[editor smoke] executing diagnostic quick fix');
        await vscode.commands.executeCommand(action.command.command, ...action.command.arguments);
        for (const command of ['opencodeUI.explainSelection', 'opencodeUI.generateSelectionTests', 'opencodeUI.fixProblems']) {
            await vscode.window.showTextDocument(document);
            editor.selection = new vscode.Selection(0, 0, 1, 0);
            console.info(`[editor smoke] executing ${command}`);
            await vscode.commands.executeCommand(command);
        }
    }
    finally {
        collection.dispose();
        console.info('[editor smoke] closing test document');
        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    }
}
async function verifyServeWorkspaceDirectory() {
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(workspaceFolder, '工作目录 smoke test 需要已打开的测试工作区');
    const cwd = workspaceFolder.uri.fsPath;
    assert.match(cwd, /\u4e2d\u6587/u, '扩展宿主必须在仓库外的中文路径中验证');
    const pathResponse = await (0, serveManager_1.requestServeJson)('/path', cwd);
    assert.equal(normalizeDirectory(pathResponse.directory), normalizeDirectory(cwd), '/path 应解析为当前 VS Code 工作区');
    const serveClient = new opencodeServeClient_1.OpencodeServeClient({
        ensureRuntime: (requestedCwd) => (0, serveManager_1.ensureServeRunning)(requestedCwd ?? cwd),
        getDefaultCwd: () => cwd
    });
    let sessionId;
    try {
        const session = await serveClient.requestJson('/session', {
            method: 'POST',
            cwd,
            body: JSON.stringify({ title: 'OpenCode UI workspace smoke test' }),
        });
        sessionId = session.id;
        assert.ok(sessionId, 'OpenCode 应返回 workspace smoke session ID');
        assert.equal(normalizeDirectory(session.directory), normalizeDirectory(cwd), `新 session 应绑定当前 VS Code 工作区（session=${String(session.directory)}，workspace=${cwd}）`);
    }
    finally {
        if (sessionId) {
            await serveClient.requestNoContent(`/session/${encodeURIComponent(sessionId)}`, {
                method: 'DELETE',
                cwd,
            });
        }
    }
}
function normalizeDirectory(directory) {
    if (!directory) {
        return undefined;
    }
    let canonical = directory;
    try {
        canonical = node_fs_1.realpathSync.native(directory);
    }
    catch {
        // Keep the reported path when the directory is no longer available.
    }
    const normalized = path.normalize(canonical);
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}
async function verifyNativeInlineDiff() {
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(workspaceFolder, 'inline diff smoke test 需要已打开的测试工作区');
    const fileName = `.opencode-inline-diff-smoke-${String(Date.now())}.txt`;
    const fileUri = vscode.Uri.joinPath(workspaceFolder.uri, fileName);
    const baselineText = 'alpha\nremoved line\nomega\n';
    const currentText = 'alpha\nadded line\nomega\n';
    const promptText = 'replace the middle line';
    const startedAt = Date.now();
    await vscode.workspace.fs.writeFile(fileUri, new TextEncoder().encode(baselineText));
    const controller = (0, inlineDiff_1.createInlineDiffController)({
        virtualDocumentScheme: 'opencode-inline-diff-smoke',
        commandPrefix: 'opencodeUI.smoke.inlineDiff',
        requestServeJson: async (pathname) => {
            if (pathname.includes('/message')) {
                return [{
                        info: { role: 'user', id: 'msg-smoke', time: { created: startedAt } },
                        parts: [{ type: 'text', text: promptText }]
                    }];
            }
            if (pathname.includes('/diff')) {
                return [{
                        file: fileName,
                        patch: [
                            `Index: ${fileName}`,
                            '===================================================================',
                            `--- ${fileName}`,
                            `+++ ${fileName}`,
                            '@@ -1,3 +1,3 @@',
                            ' alpha',
                            '-removed line',
                            '+added line',
                            ' omega',
                            ''
                        ].join('\n')
                    }];
            }
            throw new Error(`Unexpected inline diff smoke request: ${pathname}`);
        }
    });
    try {
        const run = controller.beginRun({
            runId: 'run-inline-diff-smoke',
            sessionId: 'session-inline-diff-smoke',
            cwd: workspaceFolder.uri.fsPath,
            startedAt,
            promptText
        });
        const toolPart = (status) => ({
            type: 'part',
            part: {
                type: 'tool',
                toolName: 'edit',
                status,
                raw: {
                    part: {
                        id: 'tool-inline-diff-smoke',
                        state: {
                            status,
                            input: {
                                filePath: fileName,
                                oldString: 'removed line',
                                newString: 'added line'
                            }
                        }
                    }
                }
            }
        });
        run.observe(toolPart('running'));
        await delay(60);
        await vscode.workspace.fs.writeFile(fileUri, new TextEncoder().encode(currentText));
        run.observe(toolPart('completed'));
        for (let attempt = 0; attempt < 80 && controller.getSnapshot().files.length === 0; attempt += 1) {
            await delay(25);
        }
        const liveSnapshot = controller.getSnapshot();
        assert.equal(liveSnapshot.activeRun, true, '编辑工具完成后应在整轮结束前发布文件审阅');
        assert.equal(liveSnapshot.files.length, 1, '单个已完成文件应立即生成审阅');
        for (let attempt = 0; attempt < 80 && !(vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTextDiff); attempt += 1) {
            await delay(25);
        }
        assert.ok(vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTextDiff, '首个完成文件应在整轮结束前打开原生 Diff Editor');
        await run.finish('done');
        const snapshot = controller.getSnapshot();
        assert.equal(snapshot.activeRun, false, 'inline diff run 完成后不应仍处于 active 状态');
        assert.equal(snapshot.files.length, 1, '权威 patch 应生成一个可审阅文件');
        assert.deepEqual({ additions: snapshot.files[0]?.additions, deletions: snapshot.files[0]?.deletions, status: snapshot.files[0]?.status }, { additions: 1, deletions: 1, status: 'pending' }, '替换应同时保留一条绿色新增和一条红色删除');
        const tabInput = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
        assert.ok(tabInput instanceof vscode.TabInputTextDiff, 'run 完成后应自动打开 VS Code 原生 Diff Editor');
        assert.equal(tabInput.original.scheme, 'opencode-inline-diff-smoke', 'Diff 左侧应使用重建的虚拟 baseline');
        assert.equal(tabInput.modified.toString(), fileUri.toString(), 'Diff 右侧应指向真实源文件');
        const originalDocument = await vscode.workspace.openTextDocument(tabInput.original);
        const modifiedDocument = await vscode.workspace.openTextDocument(tabInput.modified);
        assert.equal(originalDocument.getText(), baselineText, 'Diff 左侧应显示被删除的原始内容');
        assert.equal(modifiedDocument.getText(), currentText, 'Diff 右侧应显示新增后的当前内容');
    }
    finally {
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
        controller.dispose();
        await vscode.workspace.fs.delete(fileUri, { useTrash: false });
    }
}
//# sourceMappingURL=index.js.map