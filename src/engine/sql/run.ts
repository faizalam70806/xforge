// The way into SQL: a script works on the same rows as the programs of the project.

import type { Program } from '../bytecode.ts';
import { transactionEnds, type Data } from '../data/store.ts';
import { Catalog, type ProjectTables } from './catalog.ts';
import { Session, type SqlHost } from './session.ts';
import { ProjectTable, type Journal, type SqlTable } from './tables.ts';
import { notYet } from './values.ts';

/** The tables of the project, as SQL sees them. */
function projectTables(program: Program, data: Data, journal: Journal, isOpen: () => boolean): ProjectTables {
  const codes = program.classes.flatMap((c) => (c.table && c.table.type === 'Regular' && c.name !== 'Common' && !program.broken.includes(c.name.toLowerCase()) ? [c.table] : []));
  const made = new Map<string, SqlTable>();
  return {
    names: codes.map((t) => t.name),
    get(name) {
      const key = name.toLowerCase();
      const code = codes.find((t) => t.name.toLowerCase() === key);
      if (code?.view) notYet(`T-SQL with ${code.name}, a view of X++. Write CREATE VIEW for a view of T-SQL`);
      if (code?.kinds) notYet(`T-SQL with ${code.name}, which belongs to an inheritance of tables. How F&O spreads it over the database differs between versions`);
      if (code && !made.has(key)) made.set(key, new ProjectTable(code, program, data, journal, isOpen));
      return made.get(key);
    },
  };
}

/** The session that belongs to the data of a run. */
export const sessions = new WeakMap<Data, Session>();

/** With isOpen, the session belongs to a program, whose ttsbegin and ttsabort also count for SQL. */
export function openSession(program: Program, data: Data, host: SqlHost, isOpen?: () => boolean): Session {
  const journal: Journal = [];
  const session: Session = new Session(new Catalog(projectTables(program, data, journal, isOpen ?? (() => session.surroundings.tran > 0)), data.sql, journal), host, false, isOpen);
  sessions.set(data, session);
  if (isOpen) {
    transactionEnds.set(data, (isAborted) => {
      const steps = journal.splice(0);
      if (isAborted) for (const step of steps.reverse()) if (!step.isProject) step();
    });
  }
  return session;
}

/** Roughly the bytes of the tables that SQL has made. */
export function ownRowsSize(data: Data): number {
  const catalog = sessions.get(data)?.catalog;
  const tables = catalog ? [...catalog.own.values(), ...catalog.temporary.values()] : [];
  return tables.reduce((sum, t) => sum + t.size * (50 + t.columns.length * 40), 0);
}
