import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { clientSchema, type ViewMessage } from '../../protocol';
import { Session } from './session';
import { Copilot } from './copilot';

export class ReaderView implements vscode.WebviewViewProvider, vscode.Disposable {
  private view?: vscode.WebviewView;
  private readonly session: Session;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.session = new Session(context, message => this.post(message), new Copilot(vscode));
  }

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    const dist = vscode.Uri.joinPath(this.context.extensionUri,'dist','webview');
    view.webview.options = {enableScripts:true,localResourceRoots:[dist]};
    const messages = view.webview.onDidReceiveMessage((value: unknown) => {
      const result = clientSchema.safeParse(value);
      if (result.success) void this.session.receive(result.data);
      else this.post({type:'failed',message:'这次操作无法读取，请检查输入后重试。'});
    });
    view.onDidDispose(() => {
      messages.dispose();
      if (this.view === view) this.view = undefined;
    });
    view.webview.html = html(view.webview,dist);
  }

  dispose() { this.session.dispose(); }

  private post(message: ViewMessage) {
    void this.view?.webview.postMessage(message);
  }
}

function html(webview: vscode.Webview, dist: vscode.Uri) {
  const resource = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(dist,'assets',file));
  const nonce = randomBytes(18).toString('base64');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
    <link rel="stylesheet" href="${resource('reader.css')}">
    <title>摸鱼仙途</title></head><body><div id="root"></div>
    <script type="module" nonce="${nonce}" src="${resource('reader.js')}"></script></body></html>`;
}
