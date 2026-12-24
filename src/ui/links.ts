// Programs that go out as a link, and those that come in with one.

import type { SourceFile } from '../engine/source.ts';
import { exerciseOf } from '../fixed.ts';
import { addShared, hasProgram, LinkProblem, LONG_LINK, MAX_LINK, readLink, writeLink, type Shared } from '../store/share.ts';
import type { FileKind, Workspace } from '../store/workspace.ts';
import { h } from './dom.ts';
import { showToast } from './overlay.ts';

export interface LinksHost {
  workspace: Workspace;
  /** All files that compile together with this one. */
  sources(file: string): SourceFile[];
  /** Those of them that it needs. */
  needs(files: SourceFile[], file: string): Promise<string[]>;
  /** The file of a project that somebody wants to see first. */
  firstFile(project: string): string | undefined;
  hasRows(project: string): Promise<boolean>;
  download(project: string): void;
  open(file: string): void;
  remove(project: string): void;
}

export class Links {
  private readonly host: LinksHost;

  constructor(host: LinksHost) {
    this.host = host;
    addEventListener('hashchange', () => void this.receive());
  }

  /** A link to a program: the file and what it needs. */
  async shareFile(id: string): Promise<void> {
    const { workspace } = this.host;
    const item = workspace.get(id)!;
    const all = this.host.sources(id);
    // A script reads tables by their names, which nobody can see from outside.
    const needs = new Set(item.kind === 'sql' ? all.filter((f) => f.kind === 'table' || f.kind === 'enum' || f.kind === 'label').map((f) => f.id) : await this.host.needs(all, id));
    needs.delete(id);
    const files = [all.find((f) => f.id === id)!, ...all.filter((f) => needs.has(f.id))].map((f) => ({
      name: exerciseOf(workspace.get(f.id))?.name ?? workspace.get(f.id)?.copyAs ?? f.name, kind: (f.kind ?? 'class') as FileKind, text: f.text,
    }));
    await this.share({ name: files[0].name, files }, item.fixed || item.task ? undefined : workspace.projectOf(id)!.id);
  }

  async shareProject(project: string): Promise<void> {
    const { workspace } = this.host;
    const first = this.host.firstFile(project);
    if (!first) return showToast('There is no file in this project yet');
    const files = workspace.files(project).sort((a, b) => Number(b.id === first) - Number(a.id === first));
    await this.share({ name: workspace.get(project)!.name, files: files.map((f) => ({ name: f.name, kind: f.kind as FileKind, text: f.text ?? '' })) }, project);
  }

  private async share(shared: Shared, project?: string): Promise<void> {
    const link = location.origin + location.pathname + (await writeLink(shared));
    const zip = project === undefined ? undefined : { label: 'Download as .zip', run: () => this.host.download(project) };
    if (link.length > MAX_LINK) return showToast(`${shared.name} is too long for a link. Send it as a .zip file`, zip);
    // On a phone, the system knows the programs that can send it.
    if (matchMedia('(hover: none)').matches && 'share' in navigator) {
      try {
        return await navigator.share({ title: shared.name, url: link });
      } catch (e) {
        if ((e as DOMException).name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      return this.show(shared.name, link);
    }
    const others = shared.files.length - 1;
    const what = `Copied a link to ${shared.name}${others ? ` with ${others === 1 ? 'one other file' : `${others} other files`} that it needs` : ''}`;
    if (link.length > LONG_LINK) showToast(`${what}. It is long, and some programs for messages cut long links off`, zip);
    else showToast(`${what}. The code is inside the link${project !== undefined && (await this.host.hasRows(project)) ? ', but not the rows of the tables' : ''}`);
  }

  /** When the page may not use the clipboard. */
  private show(name: string, link: string): void {
    const field = h('textarea', { readOnly: true, rows: 4, 'aria-label': 'Link' }, link);
    const dialog = h(
      'dialog',
      { class: 'dialog', 'aria-label': `Link to ${name}` },
      h('form', { method: 'dialog' }, h('h2', {}, `Link to ${name}`), h('p', {}, 'Copy it and send it to somebody.'), field, h('div', { class: 'dialog-buttons' }, h('button', { class: 'key strong' }, 'Done'))),
    );
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    field.focus();
    field.select();
  }

  /** Puts the program of the address into the files. It does not start by itself. */
  async receive(): Promise<void> {
    const { hash } = location;
    if (!hasProgram(hash)) return;
    // The next reload must not bring it again.
    history.replaceState(null, '', location.pathname + location.search);
    try {
      const { project, open, isNew } = addShared(this.host.workspace, await readLink(hash));
      this.host.open(open.id);
      if (!isNew) return showToast(`You have this program already, in ${project.name}`);
      showToast(`${project.name} came with the link and is in your files now. Look at it, then press Run`, { label: 'Remove it', run: () => this.host.remove(project.id) });
    } catch (e) {
      if (!(e instanceof LinkProblem)) throw e;
      showToast(e.message);
    }
  }
}
