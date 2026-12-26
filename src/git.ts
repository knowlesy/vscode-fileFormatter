// The files Git lists as changed, from VS Code's own Git extension. This extension never runs Git itself.

import * as vscode from 'vscode';

// The parts used here of https://github.com/microsoft/vscode/blob/main/extensions/git/src/api/git.d.ts
interface Change { readonly uri: vscode.Uri }
interface Repository {
  readonly state: { readonly indexChanges: Change[]; readonly workingTreeChanges: Change[]; readonly mergeChanges: Change[]; readonly untrackedChanges?: Change[] };
  status(): Promise<void>;
}
interface GitApi { readonly state: 'uninitialized' | 'initialized'; readonly onDidChangeState: vscode.Event<unknown>; readonly repositories: Repository[] }
interface GitExtension { readonly enabled: boolean; getAPI(version: 1): GitApi }

const START_MS = 10_000;

/** Changed and new files, without those that have merge conflicts. Undefined if VS Code's Git support is off. */
export async function changedFiles(): Promise<vscode.Uri[] | undefined> {
  const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
  const git = extension && await extension.activate();
  if (!git?.enabled) { return undefined; }
  const api = git.getAPI(1);
  await started(api);
  const files = new Map<string, vscode.Uri>();
  for (const repository of api.repositories) {
    await repository.status();
    const { indexChanges, workingTreeChanges, untrackedChanges = [], mergeChanges } = repository.state;
    for (const { uri } of [...indexChanges, ...workingTreeChanges, ...untrackedChanges]) { files.set(uri.toString(), uri); }
    for (const { uri } of mergeChanges) { files.delete(uri.toString()); }
  }
  return [...files.values()];
}

/** Waits for Git to finish looking for repositories, but not for ever. */
function started(api: GitApi): Promise<void> {
  if (api.state === 'initialized') { return Promise.resolve(); }
  return new Promise(resolve => {
    const done = (): void => { clearTimeout(timer); listener.dispose(); resolve(); };
    const timer = setTimeout(done, START_MS), listener = api.onDidChangeState(done);
  });
}
