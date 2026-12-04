import * as vscode from 'vscode';
import { ReaderView } from './webview';

export function activate(context: vscode.ExtensionContext) {
  const reader = new ReaderView(context);
  context.subscriptions.push(
    reader,
    vscode.window.registerWebviewViewProvider('devrealm.reader',reader),
    vscode.commands.registerCommand('devrealm.open', () => vscode.commands.executeCommand('devrealm.reader.focus')),
  );
}
